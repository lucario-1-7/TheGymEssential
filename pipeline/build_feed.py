"""
Feed builder: turns a folder of report files into the files the app downloads.

It writes one file per month and a small index. Nothing is rewritten unless its reports
changed, so phones only download what is new. The output folder has to be the one that was
published last time, because the files that phones may still ask for are kept from it.

Usage:
    python build_feed.py reports/ feed/
    python build_feed.py reports/ feed/ --order order.json
"""

import argparse
import hashlib
import json
import re
import sys
from datetime import datetime, timezone
from pathlib import Path

from check_report import check_format, dig, items_of, text_of
from files import write_text

FORMAT = 1


class FeedError(Exception):
    """The feed can't be built from these files."""


def read_json(path):
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError, RecursionError) as e:
        raise FeedError(f"{path.name} can't be read: {e}") from None


def load_reports(folder):
    """Read and check every report. One bad report stops the whole feed, and all of them are named."""
    reports, bad = {}, []
    for path in sorted(folder.glob("*.json")):
        try:
            report = read_json(path)
        except FeedError as e:
            bad.append(str(e))
            continue
        problems = check_format(report, wording=False)
        if not problems and report["id"] in reports:
            problems = [f"id: {report['id']} is in another file too"]
        if problems:
            bad.extend(f"{path.name}: {problem}" for problem in problems)
        else:
            reports[report["id"]] = report
    if bad:
        raise FeedError("\n".join(["the feed was not built, because of these problems:", *bad]))
    if not reports:
        raise FeedError(f"the feed was not built, because there are no reports in {folder.name}/")
    return list(reports.values())


def load_order(path):
    """
    A JSON list of PubMed IDs, most important first, such as ["43188244", "43003902"].

    It only decides the order within a day. One list covers every day, and it doesn't have to be complete.
    """
    order = read_json(path)
    if not isinstance(order, list) or not all(isinstance(pmid, str) for pmid in order):
        raise FeedError(f"{path.name} should be a list of PubMed IDs in quotes")
    return order


def in_feed_order(reports, order):
    """Newest day first. Within a day: the given order, then the rest with the highest PubMed ID first."""
    place = {pmid: i for i, pmid in enumerate(order)}

    def importance(report):
        pmid = report["paper"]["pmid"]
        return place.get(pmid, len(place)), -int(pmid)

    reports = sorted(reports, key=importance)
    return sorted(reports, key=lambda r: r["added"], reverse=True)


def to_json(value):
    # Sorted keys, so the same content always gives the same bytes and the same version.
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":"))


def write(path, value):
    """Leave the file alone if it is already right."""
    content = to_json(value)
    if not path.exists() or path.read_bytes() != content.encode("utf-8"):
        write_text(path, content)


def build_feed(reports_folder, output, order=(), now=None):
    """Write the feed and return its index."""
    path = output / "index.json"
    old = old_index(path)
    # A month whose last report was taken back stays, with an empty list. The app only changes months that the index names.
    months = {month: [] for month in months_of(old)}
    for report in in_feed_order(load_reports(reports_folder), order):
        months.setdefault(report["added"][:7], []).append(report)

    output.mkdir(parents=True, exist_ok=True)
    entries = []
    for month, reports in sorted(months.items(), reverse=True):
        version = hashlib.sha256(to_json(reports).encode("utf-8")).hexdigest()[:12]
        # The version is in the name because GitHub can serve an old copy of a file for about 10 minutes.
        file = f"{month}.{version}.json"
        write(output / file, {"format": FORMAT, "month": month, "version": version, "reports": reports})
        entries.append({"month": month, "file": file, "reports": len(reports), "version": version})

    # The index goes last. If anything stops us before this, the app still has an index that worked.
    index = {"format": FORMAT, "generated": old.get("generated"), "months": entries}
    if index == old and isinstance(old["generated"], str):
        return index
    index["generated"] = f"{now or datetime.now(timezone.utc):%Y-%m-%dT%H:%M:%SZ}"
    write(path, index)
    remove_old_files(output, keep=[dig(entry, "file") for entry in entries + items_of(old.get("months"))])
    return index


def old_index(path):
    try:
        old = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError, RecursionError):
        return {}
    return old if isinstance(old, dict) else {}


def months_of(index):
    """The number of reports in each month of an index, which may be damaged."""
    found = {text_of(dig(entry, "month")): dig(entry, "reports") for entry in items_of(index.get("months"))}
    return {month: count for month, count in found.items() if re.fullmatch(r"\d{4}-\d{2}", month) and type(count) is int}


def remove_old_files(output, keep):
    """Phones may still have the index we just replaced, so the files it names have to stay until the next change."""
    for path in output.iterdir():
        if re.fullmatch(r"\d{4}-\d{2}(\.\w+)?\.json(\.tmp)?", path.name) and path.name not in keep:
            path.unlink()


if __name__ == "__main__":
    sys.stdout.reconfigure(errors="backslashreplace")
    parser = argparse.ArgumentParser(description="Build the feed the app downloads.")
    parser.add_argument("reports", type=Path, help="folder with one JSON file per report")
    parser.add_argument("output", type=Path, help="folder for index.json and the month files")
    parser.add_argument("--order", type=Path, help="JSON list of PubMed IDs, most important first")
    args = parser.parse_args()
    try:
        index = build_feed(args.reports, args.output, load_order(args.order) if args.order else ())
    except FeedError as e:
        raise SystemExit(f"Feed failed: {e}")
    for entry in index["months"]:
        print(f"{entry['file']}: {entry['reports']} in all, version {entry['version']}")
