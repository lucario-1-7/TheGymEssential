"""
Asks PubMed again about every paper that has a report. A report stays in the app for good, but its
paper can be corrected or retracted months later, and then the report has to say so.

A status only ever moves to a stronger warning. When PubMed no longer lists a retraction, its answer
may lack something, or a person marked the report before PubMed knew. Trusting a retracted paper does
more harm than doubting a good one, so only a person takes a warning away.
"""

import json

from build_feed import FeedError, read_json
from check_report import check_format, state_of
from files import write_json
from pubmed_fetcher import fetch_papers
from write_report import NOTES, status_of

STATES = ["active", "corrected", "retracted"]  # from no warning to the strongest


def read_report(path):
    """Raises FeedError for a file that would stop the feed as well."""
    report = read_json(path)
    problems = check_format(report, wording=False)
    if problems:
        raise FeedError(f"{path.name}: {problems[0]}")
    return report


def add_warning(report, paper, today):
    """Give the report PubMed's status if that is a stronger warning. Returns whether it was."""
    state = state_of(paper)
    stronger = STATES.index(state) > STATES.index(report["status"]["state"])
    if not stronger or (by_a_person(report) and state != "retracted"):
        return False
    report.update(status=status_of(paper, today), updated=today)
    if state == "retracted":
        report["analysis"]["takeaway"]["enough_to_change_training"] = False  # the checker allows nothing else
    return True


def by_a_person(report):
    """A note in other words than ours. Whoever wrote it had a reason not to go by PubMed."""
    return report["status"]["note"] not in (None, *NOTES.values())


def left_to_a_person(report, paper):
    """What still differs from PubMed. There is nowhere to keep who was told what, so these lines come
    back every day, and each says how to end it."""
    pmid, status, theirs = paper["pmid"], report["status"], state_of(paper)
    if status["state"] != theirs and not by_a_person(report):
        yield (f"{pmid}: its report says {status['state']}, but PubMed now says {theirs}. "
               "If PubMed is right, change the status by hand. If not, say why in its note.")
    # The format has no state for a concern yet. A retraction already says something worse.
    concern = any(notice["type"] == "concern" for notice in paper["notices"]) and status["state"] != "retracted"
    if concern and "expression of concern" not in json.dumps(report).lower():
        yield (f"{pmid}: its journal warns that something may be wrong with the paper. "
               "Mention the 'expression of concern' in the report, for example in main_caveat.")


async def recheck(client, reports, today):
    """Ask PubMed again about every published paper, and update the reports whose status changed.
    Returns what a person should know, one line each."""
    loaded, lines = {}, []
    for path in sorted(reports.glob("*.json")):
        try:
            loaded[path] = read_report(path)
        except FeedError as e:
            lines.append(f"Not checked again: {e}")
    found, missing = await fetch_papers(client, [report["paper"]["pmid"] for report in loaded.values()])
    if missing:
        # Only for the log. Now and then PubMed drops a record for good, and nobody can do anything about that.
        print(f"PubMed didn't return these papers, so their reports stay as they are: {', '.join(sorted(missing))}")

    papers = {paper["pmid"]: paper for paper in found}
    for path, report in loaded.items():
        paper = papers.get(report["paper"]["pmid"])
        if paper is None:
            continue
        if add_warning(report, paper, today.isoformat()):
            write_json(path, report)
            lines.append(f"{paper['pmid']} is now marked as {report['status']['state']}, and the rest of its report is as it was. "
                         f"Read it again. The headline is: {report['analysis']['headline']}")
        lines += left_to_a_person(report, paper)
    return lines
