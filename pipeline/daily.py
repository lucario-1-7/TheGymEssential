"""
The daily run: finds the new papers, chooses the best ones, has an AI model write a report on
each, checks the reports, compares them with the knowledge base, and builds the files the app
downloads. It also looks whether an older paper was corrected or retracted.

Everything goes next to the registry: reports/ has one file per paper, and feed/ is what the app
gets. Drafts that didn't pass the checks are kept in drafts/, with what was wrong. A draft that no
second model was free to read is in unread/, and gets read on the next day.

It can be stopped at any moment and run again: everything is saved as soon as it is done. It ends
with exit code 1 when a person has to look at something, and says what under NEEDS YOU.

Usage:
    python daily.py --first-run     only once, to start the registry
    python daily.py
    python daily.py --dry-run       only shows the choice, and changes nothing
"""

import argparse
import asyncio
import os
import sys
import traceback
from collections import Counter
from datetime import date, timedelta
from pathlib import Path

import httpx
from dotenv import load_dotenv

from ask_model import Models, NoAnswer, SettingsError, load_models
from build_feed import FeedError, build_feed, months_of, old_index, read_json
from check_report import check_format, check_report, state_of
from choose_papers import SEARCHES, points
from compare_research import NoComparison, compare
from files import write_json
from full_text import get_source
from knowledge_base import KnowledgeBase, KnowledgeBaseError
from pubmed_fetcher import HERE, PubMedClient, PubMedError, fetch_papers, search
from recheck import read_report, recheck
from registry import Registry, RegistryError
from review_report import review_report
from write_report import NotReviewed, refreshed, write_report

FIRST_RUN_DAYS = 7
OVERLAP = 3        # PubMed sometimes shows a paper a day or two after the date it gives it
MAX_CATCH_UP = 30  # after a long break, older papers are skipped
COMPARE_TRIES = 3  # days on which a report's comparison may come out bad before it stays without one
TOO_QUIET = 3      # days without a report before a person should have a look
MOST = 5000        # per search. A month of the widest one gives about 400


def search_from(registry, today):
    if registry.last_search is None:
        return today - timedelta(FIRST_RUN_DAYS)
    since = registry.last_search - timedelta(OVERLAP)
    earliest = today - timedelta(MAX_CATCH_UP)
    if since < earliest:
        print(f"WARNING: the last search was on {registry.last_search}. Papers added before {earliest} are skipped.")
    return max(since, earliest)


def setting(name):
    """A key that was pasted somewhere easily ends with a line break."""
    return (os.getenv(name) or "").strip()


async def find(client, registry, today):
    """Search PubMed and record everything found. Returns the new papers and the ones still in line."""
    since = search_from(registry, today)
    found = {}  # keeps the order and drops doubles
    for name, query in SEARCHES.items():
        pmids, total = await search(client, query, since, today, MOST)
        found.update(dict.fromkeys(pmids))
        if total > len(pmids):
            print(f"WARNING: the search '{name}' found {total} papers and only {len(pmids)} were read.")

    new = [pmid for pmid in found if pmid not in registry.papers]
    registry.drop_overdue(today)
    papers, skipped = await fetch_papers(client, new + registry.waiting())
    for pmid, reason in sorted(skipped.items()):
        print(f"Skipped {pmid}: {reason}")
    registry.judge(papers, today)
    registry.last_search = today

    states = Counter(registry.papers[pmid]["state"] for pmid in new if pmid in registry.papers)
    print(f"Searched from {since} to {today}. {len(new)} new papers: {states['rejected']} rejected, {states['waiting']} in line.")
    return papers


def show(title, papers):
    print(f"\n{title}: {len(papers)}")
    for paper in papers:
        print(f"  {paper['pmid']}  {sum(points(paper).values()):2}  {paper['title']}")


def bug(e):
    """Says where our own code failed. The error's own message is left out, because it can hold anything."""
    place = traceback.extract_tb(e.__traceback__)[-1]
    return f"ran into a bug: {type(e).__name__} in {Path(place.filename).name}, line {place.lineno}"


async def recheck_all(client, reports, today):
    """Returns what a person has to look at. Whatever goes wrong here can wait for tomorrow, and the new reports go on."""
    try:
        return await recheck(client, reports, today)
    except PubMedError as e:
        print(f"WARNING: the older papers weren't checked for retractions today: {e}")
        return []
    except Exception as e:
        return [f"Checking the older papers for retractions {bug(e)}"]


async def read_draft(path, paper, source, models, today):
    """A draft from an earlier day, if there is one and a second model finds nothing wrong with it now."""
    try:
        report = refreshed(read_json(path), paper, today.isoformat()) if path.exists() else None
    except FeedError:
        report = None
    if report is None or check_report(report, paper, source):
        return None  # PubMed may have changed something since, or the rules are newer
    try:
        mistakes, _ = await review_report(report, source, models, {report["made_by"]["model"]})
    except NoAnswer as e:
        raise NotReviewed(str(e), report) from None
    if mistakes:
        path.unlink()
        return None
    return report, []


async def write_one(client, paper, models, registry, folder, today):
    """Write the report on one paper, and record what became of it. Returns a line for the log."""
    pmid = paper["pmid"]
    source = await get_source(client, paper)
    if source["basis"] is None:
        registry.hold(pmid, "the full text couldn't be fetched", today)
        return "waits, because the full text couldn't be fetched"
    unread = folder / "unread" / f"{pmid}.json"
    try:
        report, problems = await read_draft(unread, paper, source, models, today) or await write_report(paper, source, models, today.isoformat())
    except NotReviewed as e:
        write_json(unread, e.report)
        registry.hold(pmid, "no second AI model was free to read the report", today)
        return f"waits, because no second AI model was free to read the report ({e})"
    except NoAnswer as e:
        registry.hold(pmid, "no AI model answered", today)
        return f"waits, because no AI model answered ({e})"
    unread.unlink(missing_ok=True)
    if problems:
        write_json(folder / "drafts" / f"{pmid}.json", {"problems": problems, "report": report})
        registry.fail(pmid, f"the report had problems: {problems[0]}", today)
        return f"didn't pass the checker. {len(problems)} problems, the first is {problems[0]}"
    write_json(folder / "reports" / f"{pmid}.json", report)
    registry.publish(pmid, today)
    (folder / "drafts" / f"{pmid}.json").unlink(missing_ok=True)
    return f"written by {report['made_by']['model']} from the {report['basis'].replace('_', ' ')}"


async def write_all(client, chosen, models, registry, folder, today):
    """Write a report on each. Returns what a person has to look at."""
    needs_you = []
    print("\nWriting:", flush=True)
    for paper in chosen:
        pmid = paper["pmid"]
        try:
            line = await write_one(client, paper, models, registry, folder, today)
        except Exception as e:  # a mistake in our own code must not take the other papers along
            line = bug(e)
            registry.fail(pmid, line, today)
            needs_you.append(f"{pmid} {line}")
        print(f"  {pmid}  {line}", flush=True)
        registry.save()  # after every paper, so stopping halfway doesn't lose or repeat any
    return needs_you


async def compare_one(client, path, knowledge, models, registry, today):
    """Add the comparison to one finished report. Returns a line for the log."""
    report, pmid = read_report(path), path.stem
    papers = [paper for _, paper in knowledge.like(report)]
    if papers:
        records, _ = await fetch_papers(client, [paper["pmid"] for paper in papers])
        retracted = {record["pmid"] for record in records if state_of(record) == "retracted"}
        papers = [paper for paper in papers if paper["pmid"] not in retracted]
    try:
        existing = await compare(report, papers, models)
    except NoComparison as e:
        registry.comparison_failed(pmid, today)
        return f"no good comparison today: {e}"
    report["analysis"]["existing_research"] = existing
    report["updated"] = today.isoformat()
    write_json(path, report)
    return {"no_match": "nothing on the same question"}.get(existing["state"]) or f"compared with {len(existing['sources'])} papers: {existing['agreement']}"


async def compare_all(client, models, registry, folder, today, path=None):
    """
    Compare every report that wasn't compared yet, the newest first. That is its own step, so a report
    never has to wait for it. What doesn't work today is tried again on the next day.
    """
    waiting = [pmid for pmid in reversed(registry.order()) if registry.papers[pmid].get("compare_tries", 0) < COMPARE_TRIES]
    todo = []
    for pmid in waiting:
        report_path = folder / "reports" / f"{pmid}.json"
        try:
            report = read_report(report_path)
        except FeedError:
            continue  # taken back, or building the feed will name it
        if report["analysis"]["existing_research"]["state"] == "none_available" and report["status"]["state"] != "retracted":
            todo.append(report_path)
    if not todo:
        return []
    try:
        knowledge = KnowledgeBase.load(*[path] if path else [])
    except KnowledgeBaseError as e:
        return [str(e)]
    print("\nComparing with the knowledge base:", flush=True)
    for report_path in todo:
        try:
            line = await compare_one(client, report_path, knowledge, models, registry, today)
        except (NoAnswer, PubMedError) as e:
            print(f"  {report_path.stem}  waits for the next day ({e})", flush=True)
            break  # the next one would only wait for the same thing
        except Exception as e:
            registry.comparison_failed(report_path.stem, today)
            registry.save()
            return [f"Comparing {report_path.stem} {bug(e)}"]
        print(f"  {report_path.stem}  {line}", flush=True)
        registry.save()
    return []


def make_feed(folder, registry):
    """Build what the app downloads. Returns what a person has to look at."""
    before = sum(months_of(old_index(folder / "feed" / "index.json")).values())
    if not before and not any((folder / "reports").glob("*.json")):
        return []
    try:
        now = sum(months_of(build_feed(folder / "reports", folder / "feed", registry.order())).values())
    except FeedError as e:
        return [str(e)]
    print(f"\nThe feed has {now} reports.")
    if now < before:
        return [f"The feed had {before} reports and now has {now}. If you didn't take any back, look for the missing files in reports/."]
    return []


def drop_old_drafts(registry, unread):
    """Drafts that nobody read in time, of papers that aren't in line any more."""
    for path in unread.glob("*.json"):
        if registry.papers.get(path.stem, {}).get("state") != "waiting":
            path.unlink()


def adopt_saved_reports(registry, reports):
    """A crash between saving a report and saving the registry would have the paper written up twice."""
    for path in sorted(reports.glob("*.json")):
        try:
            report = read_json(path)
        except FeedError:
            continue  # building the feed will name it
        if not check_format(report, wording=False) and registry.adopt(report):
            (reports.parent / "drafts" / path.name).unlink(missing_ok=True)
            print(f"The report {path.name} wasn't in the registry yet, and is now.")


async def main(args):
    """Returns what a person has to look at."""
    load_dotenv(HERE / ".env")
    keys = {"openrouter": setting("OPENROUTER_API_KEY"), "groq": setting("GROQ_API_KEY")}
    good, backup, checkers, backup_checkers = load_models()
    registry, folder, today = Registry.load(args.registry, args.first_run), args.registry.parent, date.today()
    adopt_saved_reports(registry, folder / "reports")
    async with httpx.AsyncClient(timeout=30) as http:
        client = PubMedClient(http, setting("NCBI_EMAIL"), setting("NCBI_API_KEY"))
        papers = await find(client, registry, today)
        chosen = registry.choose(papers, today)
        show("Chosen today", chosen)
        if args.dry_run:
            return []
        registry.forget_old(today)
        drop_old_drafts(registry, folder / "unread")
        registry.save()
        needs_you = await recheck_all(client, folder / "reports", today)
        models, tried = Models(http, keys, good, backup, checkers=checkers, backup_checkers=backup_checkers), []
        while chosen:
            needs_you += await write_all(client, chosen, models, registry, folder, today)
            tried += [paper["pmid"] for paper in chosen]
            # A paper that has to wait doesn't use up its place, so the next ones get a turn.
            chosen = [] if models.finished else registry.choose(papers, today, tried)
            if chosen:
                show("For the places that are left", chosen)
        needs_you += await compare_all(client, models, registry, folder, today)
        if models.tally:
            print("\nThe models:")
            for model, tally in models.tally.items():
                print(f"  {model}  {', '.join(f'{what}: {times}' for what, times in tally.items())}")
        needs_you += models.needs_you

    needs_you += make_feed(folder, registry)
    quiet = registry.days_without_report(today)
    if quiet >= TOO_QUIET:
        needs_you.append(f"There has been no new report for {quiet} days.")
    return needs_you


if __name__ == "__main__":
    sys.stdout.reconfigure(errors="backslashreplace")
    parser = argparse.ArgumentParser(description="Find new papers, write the best ones up and build the feed.")
    parser.add_argument("--registry", type=Path, default=HERE / "data" / "registry.json")
    parser.add_argument("--first-run", action="store_true", help="start a new registry")
    parser.add_argument("--dry-run", action="store_true", help="show the choice without saving anything")
    try:
        needs_you = asyncio.run(main(parser.parse_args()))
    except (PubMedError, RegistryError, SettingsError) as e:
        raise SystemExit(f"The daily run stopped: {e}")
    if needs_you:
        print("\nNEEDS YOU:")
        for line in needs_you:
            print(f"  {line}")
        sys.exit(1)
