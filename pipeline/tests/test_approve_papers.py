import argparse
import contextlib
import copy
import io
import json
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

import httpx

sys.path.insert(0, str(Path(__file__).parent.parent))

import approve_papers as ap
from build_feed import FeedError
from knowledge_base import KnowledgeBase
from test_compare_research import older
from test_write_report import ANSWER, write

REPORT = write(ANSWER)[0]


def report(pmid, added="2026-12-25", **status):
    new = copy.deepcopy(REPORT)
    new["id"], new["paper"]["pmid"], new["added"], new["updated"] = f"pubmed:{pmid}", pmid, added, added
    new["status"].update(status)
    return new


class ApproveTest(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.folder = Path(folder.name)
        self.path = self.folder / "kb.json"
        KnowledgeBase([older(1), older(2, topic="Protein", title="Protein and lean mass", says="Protein helps.", finding="Lean mass rose.")], {"9"}).save(self.path)
        (self.folder / "reports").mkdir()
        for one in (report("1"), report("9"), report("10", "2026-12-24"), report("11"), report("12", state="retracted", changed="2026-12-25", note="PubMed lists this paper as retracted.")):
            (self.folder / "reports" / f"{one['paper']['pmid']}.json").write_text(json.dumps(one), encoding="utf-8")

    def run_it(self, *typed, **options):
        args = argparse.Namespace(**{"source": self.folder, "list": False, "yes": [], "no": [], "knowledge": self.path, **options})
        out = io.StringIO()
        with mock.patch("builtins.input", side_effect=list(typed)), contextlib.redirect_stdout(out):
            ap.main(args)
        return out.getvalue(), KnowledgeBase.load(self.path)

    def test_asks_about_each_one_and_remembers(self):
        out, knowledge = self.run_it("x", "y", "Heavy sets win for strength.", "e", "n")
        self.assertLess(out.index("\n11  "), out.index("\n10  "))  # the newest first, and only these two
        self.assertEqual((set(knowledge.papers), knowledge.rejected), ({"1", "2", "11"}, {"9", "10"}))
        added = knowledge.papers["11"]
        self.assertEqual((added["says"], added["use"], added["topic"], added["year"]), ("Heavy sets win for strength.", "evidence", "Load and rep range", 2026))
        self.assertIn("0 papers still wait", self.run_it()[0])

    def test_stopping_keeps_what_was_decided(self):
        _, knowledge = self.run_it("y", "", "s", "q")
        self.assertEqual((knowledge.papers["11"]["says"], knowledge.rejected), (REPORT["analysis"]["headline"], {"9"}))
        self.assertIn("1 papers still wait", self.run_it("l")[0])

    def test_without_questions(self):
        before = self.path.read_bytes()
        self.assertIn("11", self.run_it(list=True)[0])
        with self.assertRaisesRegex(SystemExit, "Not waiting for a decision: 9, 404"):
            self.run_it(yes=["11"], no=["9", "404"])
        self.assertEqual(self.path.read_bytes(), before)
        _, knowledge = self.run_it(yes=["11"], no=["10"])
        self.assertEqual((knowledge.papers["11"]["use"], knowledge.rejected), ("support", {"9", "10"}))

    def test_reads_the_feed_of_the_app(self):
        files = {"/x/index.json": {"months": [{"file": "a.json"}, {"file": "b.json"}]}, "/x/a.json": {"reports": [report("10")]}, "/x/b.json": {"reports": [report("11")]}}
        with httpx.Client(transport=httpx.MockTransport(lambda request: httpx.Response(200, json=files[request.url.path]))) as http:
            self.assertEqual([one["paper"]["pmid"] for one in ap.from_site(http, "https://a.b/x")], ["10", "11"])
        for answer in (httpx.Response(404), httpx.Response(200, text="<html>"), httpx.Response(200, json={})):
            with httpx.Client(transport=httpx.MockTransport(lambda request: answer)) as http, self.assertRaisesRegex(FeedError, "online yet"):
                ap.from_site(http, "https://a.b/x")


if __name__ == "__main__":
    unittest.main()
