"""
Asks you which papers with a report may join the knowledge base. Nothing gets in any other way.

It takes the reports from the feed that the app downloads. For each paper that isn't in the
knowledge base yet it shows the report and asks. A paper you say no to never comes back. Everything
is saved right away, so you can stop at any moment. Commit knowledge_base.json afterwards, because
the daily run only sees what is on main.

Usage:
    python approve_papers.py                       asks about each paper, the newest first
    python approve_papers.py --list                only shows them
    python approve_papers.py --yes 123 --no 456    without questions, for papers you already decided on
    python approve_papers.py --from data           takes the reports in data/reports instead
"""

import argparse
import sys
from collections import Counter
from pathlib import Path

import httpx

from build_feed import FeedError, read_json
from check_report import check_format, dig, text_of
from knowledge_base import PATH, USES, KnowledgeBase, KnowledgeBaseError

SITE = "https://lucario-1-7.github.io/TheGymEssential"
RATINGS = {"preliminary": "weak", "limited": "limited", "more_persuasive": "moderate"}
ABOUT_USE = """How much can it carry?
  e  evidence     it measured growth or strength over weeks in people, and did it well
  s  support      points the same way, but it is small, short or indirect
  b  background   explains how something works"""


def from_site(http, site=SITE):
    """Every report in the app's feed."""
    try:
        index = http.get(f"{site}/index.json").raise_for_status().json()
        return [report for month in index["months"] for report in http.get(f"{site}/{month['file']}").raise_for_status().json()["reports"]]
    except (httpx.HTTPError, ValueError, KeyError, TypeError) as e:
        raise FeedError(f"The feed at {site} can't be read: {type(e).__name__}. Is it online yet?") from None


def from_folder(folder):
    return [read_json(path) for path in sorted((folder / "reports").glob("*.json"))]


def candidates(reports, knowledge):
    """The ones you haven't decided on, the newest first. Retracted papers don't get a chance."""
    open_ones = [report for report in reports if not check_format(report, wording=False) and report["status"]["state"] != "retracted"
                 and report["paper"]["pmid"] not in knowledge.papers.keys() | knowledge.rejected]
    return sorted(open_ones, key=lambda report: report["added"], reverse=True)


def topic_of(report, knowledge):
    """The topic most of the closest papers have."""
    topics = Counter()
    for alike, paper in knowledge.like(report):
        topics[paper["topic"]] += alike
    return topics.most_common(1)[0][0] if topics else "Other"


def entry_of(report, topic, says=None, use="support"):
    """The paper as the knowledge base holds it, in the report's own words."""
    paper, reported, analysis = report["paper"], report["reported"], report["analysis"]
    return {
        "pmid": paper["pmid"], "doi": paper["doi"], "title": paper["title"], "year": int(paper["published"][:4]) if paper["published"] else None,
        "topic": topic, "design": reported["design"]["text"], "people": reported["people"]["text"], "length": reported["duration"]["text"],
        "says": says or analysis["headline"], "finding": analysis["summary"], "not_shown": analysis["weight"]["main_caveat"],
        "rating": RATINGS[analysis["weight"]["rating"]], "use": use,
    }


def show(report, knowledge):
    paper, analysis = report["paper"], report["analysis"]
    lines = [f"\n{paper['pmid']}  {paper['title']}", f"  {analysis['headline']}", f"  {analysis['summary']}",
             f"  Weight: {analysis['weight']['rating'].replace('_', ' ')}. {analysis['weight']['main_caveat']}",
             f"  Topic: {topic_of(report, knowledge)}", f"  https://pubmed.ncbi.nlm.nih.gov/{paper['pmid']}/"]
    if text_of(dig(analysis, "existing_research", "text")):
        lines.insert(4, f"  Next to older papers: {analysis['existing_research']['text']}")
    print("\n".join(lines))


def ask(question, allowed):
    while True:
        answer = input(f"{question} ").strip().lower()[:1]
        if answer in allowed:
            return answer


def decide(report, knowledge):
    """Ask about one paper. Returns False when you want to stop."""
    show(report, knowledge)
    answer = ask("Add it? y = yes, n = never, l = later, q = stop:", "ynlq")
    if answer == "n":
        knowledge.rejected.add(report["paper"]["pmid"])
    if answer == "y":
        topic = topic_of(report, knowledge)
        says = input(f"What it says, in one sentence. Enter keeps \"{report['analysis']['headline']}\":\n> ").strip()
        print(ABOUT_USE)
        use = {name[0]: name for name in USES}[ask("e, s or b:", "esb")]
        knowledge.papers[report["paper"]["pmid"]] = entry_of(report, topic, says, use)
    return answer != "q"


def main(args):
    knowledge = KnowledgeBase.load(args.knowledge)
    if args.source:
        reports = from_folder(args.source)
    else:
        with httpx.Client(timeout=30, follow_redirects=True) as http:
            reports = from_site(http)
    waiting = candidates(reports, knowledge)
    known = {report["paper"]["pmid"]: report for report in waiting}
    if unknown := [pmid for pmid in args.yes + args.no if pmid not in known]:
        raise SystemExit(f"Not waiting for a decision: {', '.join(unknown)}. Nothing was changed.")
    if args.list:
        for report in waiting:
            show(report, knowledge)
    elif args.yes or args.no:
        for pmid in args.yes:
            knowledge.papers[pmid] = entry_of(known[pmid], topic_of(known[pmid], knowledge))
        knowledge.rejected.update(args.no)
        knowledge.save(args.knowledge)
    else:
        for report in waiting:
            go_on = decide(report, knowledge)
            knowledge.save(args.knowledge)
            if not go_on:
                break
    print(f"\n{len(candidates(reports, knowledge))} papers still wait for a decision. The knowledge base has {len(knowledge.papers)}.")


if __name__ == "__main__":
    sys.stdout.reconfigure(errors="backslashreplace")
    parser = argparse.ArgumentParser(description="Decide which papers with a report may join the knowledge base.")
    parser.add_argument("--from", dest="source", type=Path, metavar="FOLDER", help="a folder that has reports/, instead of the feed")
    parser.add_argument("--list", action="store_true", help="only show the papers")
    parser.add_argument("--yes", nargs="+", default=[], metavar="PMID", help="add these, as support")
    parser.add_argument("--no", nargs="+", default=[], metavar="PMID", help="never show these again")
    parser.add_argument("--knowledge", type=Path, default=PATH, help=argparse.SUPPRESS)
    try:
        main(parser.parse_args())
    except (FeedError, KnowledgeBaseError) as e:
        raise SystemExit(str(e))
