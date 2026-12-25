"""Offline tests: the feed files are right, stay the same when nothing changed, and are never left broken."""

import json
import sys
import tempfile
import unittest
from datetime import datetime, timezone
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).parent.parent))
import build_feed as bf
from test_check_report import REPORT

SAMPLE_FEED = Path(__file__).parents[2] / "frontend" / "src" / "research" / "sampleFeed"
NOON = datetime(2026, 12, 24, 12, tzinfo=timezone.utc)
LATER = datetime(2026, 12, 25, 12, tzinfo=timezone.utc)


def report(pmid, added, **changes):
    paper = {**REPORT["paper"], "pmid": pmid}
    return {**REPORT, "id": f"pubmed:{pmid}", "paper": paper, "added": added, "updated": added, **changes}


class BuildFeedTest(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.reports, self.output = Path(folder.name) / "reports", Path(folder.name) / "feed"
        self.reports.mkdir()
        for pmid, added in [("9", "2026-12-23"), ("10", "2026-12-24"), ("7", "2026-12-24"), ("8", "2026-11-30")]:
            self.save(report(pmid, added))

    def save(self, content, name=None):
        content = content if isinstance(content, str) else json.dumps(content)
        (self.reports / (name or f"{json.loads(content)['paper']['pmid']}.json")).write_text(content, encoding="utf-8")

    def build(self, now=NOON, **options):
        return bf.build_feed(self.reports, self.output, now=now, **options)

    def read(self, name):
        return json.loads((self.output / name).read_text(encoding="utf-8"))

    def month(self, month):
        """The month file that the index names."""
        return self.read(next(m["file"] for m in self.read("index.json")["months"] if m["month"] == month))

    def files(self):
        return {path.name: (path.read_bytes(), path.stat().st_mtime_ns) for path in self.output.iterdir()}

    def test_writes_a_file_for_each_month_and_an_index(self):
        self.build()
        index, december = self.read("index.json"), self.month("2026-12")
        self.assertEqual((index["format"], index["generated"]), (1, "2026-12-24T12:00:00Z"))
        self.assertEqual([(m["month"], m["reports"]) for m in index["months"]], [("2026-12", 3), ("2026-11", 1)])
        self.assertEqual([m["file"] for m in index["months"]], [f"{m['month']}.{m['version']}.json" for m in index["months"]])
        self.assertEqual(sorted(self.files()), sorted([m["file"] for m in index["months"]] + ["index.json"]))
        self.assertEqual((december["format"], december["month"]), (1, "2026-12"))
        self.assertEqual(december["version"], index["months"][0]["version"])
        self.assertRegex(december["version"], r"^[0-9a-f]{12}$")
        self.assertEqual(december["reports"][0], report("10", "2026-12-24"))

    def test_order_is_newest_first_then_most_important(self):
        def pmids():
            return [r["paper"]["pmid"] for r in self.month("2026-12")["reports"]]

        self.build()
        self.assertEqual(pmids(), ["10", "7", "9"])
        self.build(order=["9", "7", "404"])
        self.assertEqual(pmids(), ["7", "10", "9"])

    def test_nothing_is_rewritten_without_a_change(self):
        self.build()
        before = self.files()
        # The same report with its fields in another order and other spacing.
        self.save(json.dumps(dict(reversed(report("8", "2026-11-30").items())), indent=4))
        self.build(LATER)
        self.assertEqual(self.files(), before)

    def retract(self, day):
        self.save(report("8", "2026-11-30", updated=day, status={"state": "retracted", "changed": day, "note": "The data were wrong."}))

    def test_a_change_only_touches_its_own_month(self):
        self.build()
        before = self.files()
        self.retract("2026-12-25")
        self.build(LATER)
        after = self.files()
        self.assertEqual(len(set(after) - set(before)), 1)
        self.assertEqual({name: after[name] for name in before if name != "index.json"},
                         {name: before[name] for name in before if name != "index.json"})
        self.assertEqual(self.read("index.json")["generated"], "2026-12-25T12:00:00Z")

    def test_files_of_the_index_before_stay_and_older_ones_go(self):
        def named():
            return {m["file"] for m in self.read("index.json")["months"]}

        self.build()
        (self.output / "2026-12.json").write_text("{}", encoding="utf-8")  # an old kind of name
        (self.output / "2026-12.abc.json.tmp").write_text("{", encoding="utf-8")  # left by a crash
        (self.output / "notes.json").write_text("{}", encoding="utf-8")
        first = named()
        self.retract("2026-12-25")
        self.build(LATER)
        second = named()
        self.assertEqual(set(self.files()), first | second | {"index.json", "notes.json"})

        self.build(LATER)  # nothing changed, so phones may still have the first index
        self.assertEqual(set(self.files()), first | second | {"index.json", "notes.json"})

        self.retract("2026-12-26")
        self.build(LATER)
        self.assertEqual(set(self.files()), second | named() | {"index.json", "notes.json"})
        self.assertEqual(len(first - second), 1)
        self.assertFalse((first - second) & set(self.files()))

    def test_a_bad_report_stops_the_feed_and_is_named(self):
        self.build()
        before = self.files()
        self.save(report("11", "2026-12-24", basis="pdf"))
        self.save("{", "12.json")
        self.save(report("10", "2026-12-24"), "copy.json")
        with self.assertRaises(bf.FeedError) as caught:
            self.build(LATER)
        for expected in ("11.json: basis: is 'pdf'", "12.json can't be read", "copy.json: id: pubmed:10 is in another file"):
            self.assertIn(expected, str(caught.exception))
        self.assertEqual(self.files(), before)

    def test_a_stricter_rule_about_wording_does_not_block_old_reports(self):
        analysis = {**REPORT["analysis"], "headline": "Lifting **significantly** helped, see example.com \u2014 " + "a" * 200}
        self.save(report("11", "2026-12-24", analysis=analysis))
        self.build()
        self.assertEqual(self.month("2026-12")["reports"][0]["analysis"], analysis)

    def test_an_empty_folder_does_not_empty_the_feed(self):
        for path in self.reports.iterdir():
            path.unlink()
        with self.assertRaisesRegex(bf.FeedError, "no reports"):
            self.build()

    def test_a_crash_at_any_point_leaves_whole_files_and_a_working_index(self):
        new_reports = [report("20", "2026-12-24"), report("21", "2026-11-30"), report("22", "2026-10-05")]
        real, calls = Path.replace, []

        for crash_at in range(4):  # three months, then the index
            for path in self.reports.glob("2?.json"):
                path.unlink()
            self.output = self.reports.parent / f"feed{crash_at}"
            self.build()
            before = self.files()
            for new_report in new_reports:
                self.save(new_report)
            calls.clear()

            def crash(path, target):
                calls.append(target.name)
                if len(calls) > crash_at:
                    raise OSError("the power went out")
                return real(path, target)

            with mock.patch.object(Path, "replace", crash), self.assertRaises(OSError):
                self.build(LATER)
            after = self.files()
            self.assertEqual({name: after[name] for name in before}, before)
        self.assertEqual(calls[-1], "index.json")

        self.build(LATER)
        new = self.read("index.json")
        self.assertEqual([m["reports"] for m in new["months"]], [4, 2, 1])
        self.assertEqual([self.read(m["file"])["version"] for m in new["months"]], [m["version"] for m in new["months"]])

    def test_a_month_without_reports_stays_so_that_phones_drop_them(self):
        self.build()
        (self.reports / "8.json").unlink()
        for _ in range(2):
            self.build(LATER)
            self.assertEqual(bf.months_of(self.read("index.json")), {"2026-12": 3, "2026-11": 0})
            self.assertEqual(self.month("2026-11")["reports"], [])

    def test_a_broken_index_is_replaced(self):
        self.build()
        for broken in ("", "[]", "null", '{"generated": 5}', '{"months": [5, {"file": []}, {"month": "x", "reports": 1}, {"month": "2026-10", "reports": "1"}]}'):
            (self.output / "index.json").write_text(broken, encoding="utf-8")
            self.build(LATER)
            index = self.read("index.json")
            self.assertEqual((index["generated"], bf.months_of(index)), ("2026-12-25T12:00:00Z", {"2026-12": 3, "2026-11": 1}))

    def test_the_order_file_has_to_be_a_list_of_ids(self):
        path = self.reports.parent / "order.json"
        path.write_text('["10", "7"]', encoding="utf-8")
        self.assertEqual(bf.load_order(path), ["10", "7"])
        for wrong in ('{"10": 1}', "[10]", "["):
            path.write_text(wrong, encoding="utf-8")
            with self.assertRaisesRegex(bf.FeedError, "order.json"):
                bf.load_order(path)

    def test_the_sample_feed_in_the_app_is_up_to_date(self):
        bf.build_feed(SAMPLE_FEED / "reports", self.output)
        committed = json.loads((SAMPLE_FEED / "index.json").read_text(encoding="utf-8"))
        self.assertEqual(self.read("index.json")["months"], committed["months"],
                         "run: python build_feed.py ../frontend/src/research/sampleFeed/reports ../frontend/src/research/sampleFeed")
        for month in committed["months"]:
            self.assertEqual((self.output / month["file"]).read_bytes(), (SAMPLE_FEED / month["file"]).read_bytes())


if __name__ == "__main__":
    unittest.main()
