"""
Remembers what happened to every paper, so none is looked at or written up twice.

A paper is in one of four states, always with a reason:
    waiting    could still get a report. It competes again every day until its time is up.
    published  has a report
    rejected   isn't for this app, or better papers came first until its time was up
    failed     no report came of it, although it was chosen
"""

import json
import re
from datetime import date, timedelta

from choose_papers import PER_DAY, QUIET_DAY, WAIT_DAYS, pick, points, why_not
from files import write_text

FORMAT = 1
MAX_TRIES = 3
HOLD_DAYS = 15   # the longest a paper can wait since it was found, so one that never works out doesn't keep its place forever
KEEP_DAYS = 120  # a search never looks back further than daily.MAX_CATCH_UP, so older ones can't come up again
NO_ABSTRACT = "no abstract"  # often added a few days later, so these papers wait too


class RegistryError(Exception):
    """The registry can't be used. Starting over would publish old papers again."""


def _checked(entry):
    """An entry from the file, or an error when something is missing that the code below counts on."""
    more = {"waiting": ["until", "points"], "published": ["published", "place"], "rejected": [], "failed": []}[entry["state"]]
    for name in ["reason", "found", "tries", "title", "author", *more]:
        entry[name]
    for name in {"found", "until", "published"} & entry.keys():
        date.fromisoformat(entry[name])
    return dict(entry)


def _work(entry):
    """Tells an early version and the final one of a paper apart from two studies that happen to
    share a title. A new study on the same question is never a repeat, whatever it finds."""
    title = re.sub(r"\W+", " ", entry["title"]).strip().lower()
    return title, (entry["author"] or "").split(" ")[0].lower()


class Registry:
    def __init__(self, path, papers=None, last_search=None):
        self.path = path
        self.papers = papers or {}
        self.last_search = last_search

    @classmethod
    def load(cls, path, first_run=False):
        """Read the registry. A missing one is an error too, unless this is the very first run."""
        if not path.exists():
            if first_run:
                return cls(path)
            raise RegistryError(f"{path} doesn't exist. Use --first-run if there has never been one.")
        if first_run:
            raise RegistryError(f"{path} already exists, so this isn't the first run.")
        try:
            content = json.loads(path.read_text(encoding="utf-8"))
            if content["format"] != FORMAT:
                raise ValueError(f"format {content['format']} instead of {FORMAT}")
            last_search = content["last_search"] and date.fromisoformat(content["last_search"])
            return cls(path, {pmid: _checked(entry) for pmid, entry in content["papers"].items()}, last_search)
        except (OSError, ValueError, KeyError, TypeError, AttributeError) as e:
            raise RegistryError(f"{path} can't be read: {type(e).__name__}: {e}") from None

    def save(self):
        """One line per paper, so the history shows what changed."""
        lines = [f"{json.dumps(pmid)}: {json.dumps(self.papers[pmid], ensure_ascii=False)}" for pmid in sorted(self.papers, key=int)]
        head = json.dumps({"format": FORMAT, "last_search": self.last_search and self.last_search.isoformat()})
        text = f'{head[:-1]}, "papers": {{\n' + ",\n".join(lines) + "\n}}\n"
        write_text(self.path, text)

    def waiting(self):
        return [pmid for pmid, entry in self.papers.items() if entry["state"] == "waiting"]

    def _set(self, pmid, state, reason, **details):
        entry = self.papers[pmid]
        entry.update(state=state, reason=reason, **details)
        if state != "waiting":
            entry.pop("until", None)

    def adopt(self, report):
        """A report that was saved just before a crash isn't in here yet. True if it had to be added."""
        paper, added = report["paper"], report["added"]
        entry = self.papers.setdefault(paper["pmid"], {"found": added, "tries": 0})
        if entry.get("state") == "published":
            return False
        entry.update(title=paper["title"], author=next(iter(paper["authors"] or []), None))
        self.publish(paper["pmid"], date.fromisoformat(added))
        return True

    def forget_old(self, today):
        """Without this the file would grow by more than ten megabytes a year. Published papers stay."""
        limit = (today - timedelta(KEEP_DAYS)).isoformat()
        self.papers = {pmid: entry for pmid, entry in self.papers.items()
                       if entry["state"] in ("published", "waiting") or entry["found"] >= limit}

    def days_without_report(self, today):
        """Since the last report, or since the start if there has never been one."""
        published = [entry["published"] for entry in self.papers.values() if entry["state"] == "published"]
        start = max(published) if published else min((entry["found"] for entry in self.papers.values()), default=today.isoformat())
        return (today - date.fromisoformat(start)).days

    # ---- Finding and choosing ----

    def drop_overdue(self, today):
        """Reject the papers whose time is up."""
        for pmid in self.waiting():
            entry = self.papers[pmid]
            if date.fromisoformat(entry["until"]) >= today:
                continue
            if entry.get("problem"):
                self._set(pmid, "failed", entry["problem"])
            elif entry["reason"] == NO_ABSTRACT:
                self._set(pmid, "rejected", NO_ABSTRACT)
            elif entry["points"] < QUIET_DAY:
                self._set(pmid, "rejected", "too few points")
            else:
                self._set(pmid, "rejected", "better papers came first")

    def judge(self, papers, today):
        """Record new papers, and look again at waiting ones, because PubMed adds details later.
        Papers that are done stay as they are."""
        reported = {_work(e): pmid for pmid, e in self.papers.items() if e["state"] == "published"}
        for paper in papers:
            pmid = paper["pmid"]
            new = {"state": "waiting", "found": today.isoformat(), "until": (today + timedelta(WAIT_DAYS)).isoformat(), "tries": 0}
            entry = self.papers.setdefault(pmid, new)
            if entry["state"] != "waiting":
                continue
            entry.update(title=paper["title"], author=next(iter(paper["authors"]), None), points=sum(points(paper).values()))
            reason = why_not(paper)
            if _work(entry) in reported:
                self._set(pmid, "rejected", f"another version of {reported[_work(entry)]}, which has a report")
            elif reason and reason != NO_ABSTRACT:
                self._set(pmid, "rejected", reason)
            else:
                # Keeps what went wrong last time, if anything did.
                self._set(pmid, "waiting", reason or entry.get("problem") or "in line")

    def choose(self, papers, today, tried=()):
        """The papers to write a report for now, best first. Running again on the same day only
        fills the places that are left. `tried`: the PMIDs that already had their turn today."""
        done = sum(entry.get("published") == today.isoformat() for entry in self.papers.values())
        # Two versions of a paper can come on the same day. Only the latest one gets a turn.
        over = {_work(entry) for pmid, entry in self.papers.items() if entry["state"] == "published" or pmid in tried}
        ready = {}
        for paper in sorted(papers, key=lambda paper: int(paper["pmid"])):
            entry = self.papers.get(paper["pmid"], {})
            if entry.get("state") == "waiting" and entry["reason"] != NO_ABSTRACT and _work(entry) not in over:
                ready[_work(entry)] = paper
        return pick(list(ready.values()), max(PER_DAY - done, 0))

    # ---- What became of a chosen paper ----

    def publish(self, pmid, today):
        place = 1 + sum(entry.get("published") == today.isoformat() for entry in self.papers.values())
        self._set(pmid, "published", "has a report", published=today.isoformat(), place=place)

    def fail(self, pmid, problem, today):
        """The report was no good. After a few days like that the paper is given up."""
        entry = self.papers[pmid]
        if entry.get("tried") != today.isoformat():  # several runs on one day count once
            entry.update(tried=today.isoformat(), tries=entry["tries"] + 1)
        if entry["tries"] >= MAX_TRIES:
            self._set(pmid, "failed", problem)
        else:
            self.hold(pmid, problem, today)

    def hold(self, pmid, problem, today):
        """Nothing wrong with the paper, for example when every AI model is busy. It gets its waiting
        time again and this doesn't count as a try."""
        latest = date.fromisoformat(self.papers[pmid]["found"]) + timedelta(HOLD_DAYS)
        self._set(pmid, "waiting", problem, problem=problem, until=min(today + timedelta(WAIT_DAYS), latest).isoformat())

    def comparison_failed(self, pmid, today):
        """Several runs on one day count once."""
        entry = self.papers[pmid]
        if entry.get("compare_tried") != today.isoformat():
            entry.update(compare_tried=today.isoformat(), compare_tries=entry.get("compare_tries", 0) + 1)

    def order(self):
        """Published papers with the best of each day first, for build_feed.py --order."""
        published = [(entry["published"], entry["place"], pmid) for pmid, entry in self.papers.items() if entry["state"] == "published"]
        return [pmid for _, _, pmid in sorted(published)]
