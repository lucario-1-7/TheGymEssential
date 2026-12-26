"""Offline tests: a report follows its paper to a stronger warning, never to a weaker one, and
nothing else is touched."""

import contextlib
import io
import json
import sys
import tempfile
import unittest
from datetime import date
from pathlib import Path
from unittest import mock

import httpx

sys.path.insert(0, str(Path(__file__).parent.parent))

import pubmed_fetcher as pf
from build_feed import build_feed
from check_report import check_format
from recheck import recheck
from test_build_feed import report
from test_pubmed_fetcher import call, xml
from write_report import NOTES

RETRACTED, CORRECTED, CONCERN = "RetractionIn", "ErratumIn", "ExpressionOfConcernIn"


def record(pmid, *links, label="Journal Article"):
    """PubMed's record of a paper, with links to the notices about it."""
    links = "".join(f'<CommentsCorrections RefType="{link}"><PMID>9</PMID></CommentsCorrections>' for link in links)
    return (f"<PubmedArticle><MedlineCitation><PMID>{pmid}</PMID><Article><PublicationTypeList><PublicationType>{label}</PublicationType>"
            f"</PublicationTypeList></Article><CommentsCorrectionsList>{links}</CommentsCorrectionsList></MedlineCitation></PubmedArticle>")


class RecheckTest(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.reports = Path(folder.name) / "reports"
        self.reports.mkdir()

    def save(self, pmid, state="active", note=None, **analysis):
        """The file is on one line. recheck writes many, so its files always look different."""
        old = report(pmid, "2026-12-01", status={"state": state, "changed": note and "2026-12-10", "note": note})
        old["analysis"] = {**old["analysis"], **analysis}
        (self.reports / f"{pmid}.json").write_text(json.dumps(old), encoding="utf-8")
        return old

    def read(self, pmid):
        return json.loads((self.reports / f"{pmid}.json").read_text(encoding="utf-8"))

    def recheck(self, *replies):
        """Returns the lines and the names of the files that were written."""
        def files():
            return {path.name: path.read_bytes() for path in self.reports.iterdir()}

        before, self.log = files(), io.StringIO()
        with contextlib.redirect_stdout(self.log):
            lines, _ = call(replies, lambda client: recheck(client, self.reports, date(2026, 12, 25)))
        after = files()
        self.assertEqual(set(after), set(before))
        return lines, [name for name in after if after[name] != before[name]]

    def test_a_notice_reaches_the_report_once_and_nothing_else_changes(self):
        for state, note, link, label, now in [
            ("active", None, CORRECTED, "Journal Article", "corrected"),
            ("active", None, RETRACTED, "Journal Article", "retracted"),
            ("active", None, "CommentIn", "Retracted Publication", "retracted"),
            ("corrected", "Only a name was wrong.", RETRACTED, "Journal Article", "retracted"),
        ]:
            old, reply = self.save("1", state, note), xml(record("1", link, label=label))
            lines, written = self.recheck(reply)
            new = self.read("1")
            self.assertEqual((len(lines), written), (1, ["1.json"]))
            self.assertIn(f"1 is now marked as {now}", lines[0])
            self.assertEqual(new["status"], {"state": now, "changed": "2026-12-25", "note": NOTES[now]})
            self.assertEqual(new["updated"], "2026-12-25")
            self.assertEqual({**new, "status": old["status"], "updated": old["updated"]}, old)
            self.assertEqual(check_format(new), [])
            self.assertEqual(self.recheck(reply), ([], []))

    def test_a_comparison_with_a_retracted_paper_is_taken_out(self):
        compared = {"state": "compared", "agreement": "supports", "text": "Older trials found the same.",
                    "sources": [{"title": "Older", "pmid": pmid, "relation": "agrees"} for pmid in ("7", "8")]}
        self.save("1", existing_research=compared)
        self.save("2", existing_research={**compared, "sources": compared["sources"][:1]})
        fine = [record("1"), record("2"), record("7")]
        self.assertEqual(self.recheck(xml(*fine, record("8", CORRECTED))), ([], []))
        self.assertEqual(self.recheck(xml(*fine)), ([], []))  # one that PubMed doesn't return
        self.assertNotIn("didn't return", self.log.getvalue())
        self.assertEqual(self.recheck(xml(*fine, record("8", RETRACTED))), ([], ["1.json"]))
        new = self.read("1")
        self.assertEqual((new["analysis"]["existing_research"]["state"], new["status"]["state"], new["updated"]), ("none_available", "active", "2026-12-25"))
        self.assertEqual(check_format(new), [])

    def test_a_retracted_paper_is_not_enough_to_change_training(self):
        for link, enough in ((CORRECTED, True), (RETRACTED, False)):
            self.save("1", takeaway={"text": "Do sets of 10.", "enough_to_change_training": True})
            self.recheck(xml(record("1", link)))
            self.assertEqual(self.read("1")["analysis"]["takeaway"], {"text": "Do sets of 10.", "enough_to_change_training": enough})
            self.assertEqual(check_format(self.read("1")), [])

    def test_only_changed_reports_are_written_and_a_note_by_hand_stays(self):
        self.save("1")
        self.save("2")
        self.save("3", "retracted", "The authors mixed up two groups.")
        self.save("4", "corrected", "Only a name was wrong.")
        lines, written = self.recheck(xml(record("4", CORRECTED), record("3", RETRACTED), record("2", RETRACTED), record("1")))
        self.assertEqual((len(lines), written), (1, ["2.json"]))
        index = build_feed(self.reports, self.reports.parent / "feed")
        self.assertEqual(index["months"][0]["reports"], 4)

    def test_only_a_person_takes_a_warning_away(self):
        for ours, link, theirs in [("retracted", "CommentIn", "active"), ("retracted", CORRECTED, "corrected"), ("corrected", "CommentIn", "active")]:
            self.save("1", ours, NOTES[ours])
            lines, written = self.recheck(xml(record("1", link)))
            self.assertEqual((len(lines), written), (1, []))
            self.assertIn(f"its report says {ours}, but PubMed now says {theirs}", lines[0])
            self.save("1", ours, "The journal's own page says so.")
            self.assertEqual(self.recheck(xml(record("1", link))), ([], []))
        self.save("1", "active", "The correction is only about a name.")
        self.assertEqual(self.recheck(xml(record("1", CORRECTED))), ([], []))
        self.assertEqual(self.recheck(xml(record("1", RETRACTED)))[1], ["1.json"])

    def test_a_concern_comes_back_until_the_report_mentions_it(self):
        self.save("1")
        for _ in range(2):
            lines, written = self.recheck(xml(record("1", CONCERN)))
            self.assertEqual((len(lines), written), (1, []))
            self.assertIn("1: its journal warns", lines[0])
        self.save("1", card_line="The journal has published an Expression of Concern about this paper.")
        self.assertEqual(self.recheck(xml(record("1", CONCERN))), ([], []))

    def test_a_retraction_makes_a_concern_old_news(self):
        for link, told in ((CORRECTED, 2), (RETRACTED, 1)):
            self.save("1")
            self.assertEqual(len(self.recheck(xml(record("1", CONCERN, link)))[0]), told)

    def test_a_paper_that_does_not_come_back_keeps_its_report(self):
        self.save("1")
        self.save("2", "retracted", NOTES["retracted"])
        self.save("3")
        self.assertEqual(self.recheck(xml(record("3"))), ([], []))
        self.assertIn("didn't return these papers, so their reports stay as they are: 1, 2\n", self.log.getvalue())

    def test_nothing_is_written_when_pubmed_fails_halfway(self):
        self.save("1")
        self.save("2")
        for failure in ([httpx.Response(500)] * pf.MAX_ATTEMPTS, [httpx.Response(200, text="<html>busy")] * pf.MAX_ATTEMPTS):
            before = self.read("1")
            with mock.patch.object(pf, "BATCH_SIZE", 1), self.assertRaises(pf.PubMedError):
                self.recheck(xml(record("1", RETRACTED)), *failure)
            self.assertEqual(self.read("1"), before)

    def test_a_broken_file_does_not_stop_the_others(self):
        broken = {"1.json": b"{", "2.json": b"[]", "3.json": json.dumps({**report("3", "2026-12-01"), "status": None}).encode(), "4.json": b"\xff"}
        for name, content in broken.items():
            (self.reports / name).write_bytes(content)
        self.save("5")
        lines, written = self.recheck(xml(record("5", RETRACTED)))
        self.assertEqual((len(lines), written), (5, ["5.json"]))
        for name, line in zip(broken, lines):
            self.assertIn(f"Not checked again: {name}", line)

    def test_a_report_from_before_a_stricter_wording_rule_is_checked_too(self):
        self.save("1", headline="Lifting **significantly** helped")
        self.assertEqual(self.recheck(xml(record("1", RETRACTED)))[1], ["1.json"])

    def test_without_reports_nothing_is_asked(self):
        self.assertEqual(self.recheck(), ([], []))


if __name__ == "__main__":
    unittest.main()
