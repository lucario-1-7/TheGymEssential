import asyncio
import contextlib
import io
import re
import sys
import tempfile
import unittest
from datetime import date, timedelta
from pathlib import Path
from unittest import mock

import httpx

sys.path.insert(0, str(Path(__file__).parent.parent))

import daily
from ask_model import NoAnswer
from build_feed import build_feed
from choose_papers import SEARCHES
from pubmed_fetcher import PubMedError
from registry import Registry
from test_pubmed_fetcher import PAPER, call, found, xml
from test_write_report import ANSWER, INVENTED, FakeModels, paper, source

DAY = date(2026, 12, 25)
GOOD = PAPER.replace("Effects of <i>heavy</i> sets", "Resistance training and muscle hypertrophy {pmid}")


def run(replies, registry, day=DAY):
    out = io.StringIO()
    with contextlib.redirect_stdout(out):
        papers, sent = call(replies, lambda client: daily.find(client, registry, day))
    return [p["pmid"] for p in registry.choose(papers, day)], sent, out.getvalue()


def searches(*pmids):
    """The first search finds these, the others nothing."""
    return [found(*pmids)] + [found()] * (len(SEARCHES) - 1)


class DailyTest(unittest.TestCase):
    def setUp(self):
        self.registry = Registry(Path("unused.json"))

    def test_finds_records_and_chooses(self):
        chosen, sent, out = run(searches("1", "2") + [xml(GOOD.format(pmid="1"), PAPER.format(pmid="2"))], self.registry)
        self.assertEqual(chosen, ["1"])
        self.assertEqual(set(self.registry.papers), {"1", "2"})
        self.assertEqual(self.registry.last_search, DAY)
        self.assertIn("2 new papers", out)

    def test_a_paper_in_two_searches_is_fetched_once(self):
        replies = [found("1"), found("1")] + [found()] * (len(SEARCHES) - 2) + [xml(GOOD.format(pmid="1"))]
        _, sent, _ = run(replies, self.registry)
        self.assertEqual(sent[-1].url.params["id"], "1")

    def test_looks_at_waiting_papers_again_but_not_at_finished_ones(self):
        run(searches("1", "2") + [xml(GOOD.format(pmid="1"), GOOD.format(pmid="2"))], self.registry)
        self.registry.publish("1", DAY)
        chosen, sent, _ = run(searches("1", "2") + [xml(GOOD.format(pmid="2"))], self.registry, DAY + timedelta(1))
        self.assertEqual((chosen, sent[-1].url.params["id"]), (["2"], "2"))

    def test_a_missed_day_is_caught_up(self):
        self.registry.last_search = DAY - timedelta(4)
        _, sent, out = run(searches(), self.registry)
        self.assertEqual(sent[0].url.params["mindate"], f"{DAY - timedelta(4 + daily.OVERLAP):%Y/%m/%d}")
        self.assertNotIn("WARNING", out)

    def test_a_long_break_is_cut_short_and_says_so(self):
        self.registry.last_search = DAY - timedelta(200)
        _, sent, out = run(searches(), self.registry)
        self.assertEqual(sent[0].url.params["mindate"], f"{DAY - timedelta(daily.MAX_CATCH_UP):%Y/%m/%d}")
        self.assertIn("WARNING", out)

    def test_nothing_is_recorded_when_pubmed_fails(self):
        self.registry.last_search = DAY - timedelta(1)
        for replies in ([httpx.Response(500)] * 4, searches("1") + [httpx.Response(500)] * 4):
            with self.assertRaises(PubMedError):
                run(replies, self.registry)
            self.assertEqual((self.registry.papers, self.registry.last_search), ({}, DAY - timedelta(1)))

    def test_says_when_a_search_was_too_big(self):
        with mock.patch.object(daily, "MOST", 1):
            _, _, out = run([found("1", count=9)] + [found()] * (len(SEARCHES) - 1) + [xml(GOOD.format(pmid="1"))], self.registry)
        self.assertTrue(re.search("found 9 papers and only 1", out))


class Writing(unittest.TestCase):
    """Two papers in a folder of their own, and a way to write about them."""

    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.folder = Path(folder.name)
        self.papers = [paper(), {**paper(), "pmid": "124", "title": "Sets of 6 or 12 in resistance training, again"}]
        self.registry = Registry(self.folder / "registry.json")
        self.registry.judge(self.papers, DAY)

    def write(self, *answers, the_source=None, day=DAY):
        """Write about one paper for each source that is given, or else about the first one."""
        sources = [the_source or source()] if not isinstance(the_source, list) else list(the_source)
        chosen = self.papers[:len(sources)]

        async def get_source(client, wanted):
            the_source = sources.pop(0)
            if isinstance(the_source, Exception):
                raise the_source
            return the_source

        models, out = FakeModels(*answers), io.StringIO()
        with mock.patch.object(daily, "get_source", get_source), contextlib.redirect_stdout(out):
            needs_you = asyncio.run(daily.write_all(None, chosen, models, self.registry, self.folder, day))
        self.assertEqual(Registry.load(self.registry.path).papers, self.registry.papers)
        return out.getvalue(), needs_you, self.registry.papers["123"]

    def files(self):
        return sorted(path.relative_to(self.folder).as_posix() for path in self.folder.rglob("*/*.json"))


class WriteTest(Writing):
    """What becomes of a paper in every way that writing about it can end."""

    def test_a_good_report_is_saved_and_can_go_in_the_feed(self):
        out, needs_you, entry = self.write(("a:free", ANSWER))
        self.assertEqual((entry["state"], self.files(), needs_you), ("published", ["reports/123.json"], []))
        self.assertIn("written by a:free from the abstract", out)
        index = build_feed(self.folder / "reports", self.folder / "feed", self.registry.order())
        self.assertEqual(index["months"][0]["reports"], 1)

    def test_a_bad_draft_is_kept_apart_and_the_paper_gets_three_days(self):
        for day, state in ((0, "waiting"), (0, "waiting"), (1, "waiting"), (2, "failed")):
            out, needs_you, entry = self.write(*[("a:free", INVENTED)] * 4, day=DAY + timedelta(day))
            self.assertEqual((entry["state"], self.files(), needs_you), (state, ["drafts/123.json"], []))
        self.assertIn("77 is not printed", out)

    def test_a_good_report_replaces_the_bad_draft(self):
        self.write(*[("a:free", INVENTED)] * 4)
        self.write(("a:free", ANSWER))
        self.assertEqual(self.files(), ["reports/123.json"])

    def test_says_when_reports_have_gone_missing(self):
        self.write(("a:free", ANSWER), ("a:free", ANSWER), the_source=[source(), source()])

        def make_feed():
            with contextlib.redirect_stdout(io.StringIO()):
                return daily.make_feed(self.folder, self.registry)

        self.assertEqual(make_feed(), [])
        (self.folder / "reports" / "124.json").unlink()
        self.assertIn("had 2 reports and now has 1", make_feed()[0])
        self.assertEqual(make_feed(), [])  # said once is enough, because it can be on purpose
        (self.folder / "reports" / "123.json").unlink()
        self.assertIn("no reports", make_feed()[0])
        self.assertEqual(sum(daily.months_of(daily.old_index(self.folder / "feed" / "index.json")).values()), 1)

    def test_busy_models_and_a_missing_full_text_cost_no_try(self):
        for answers, the_source in (([NoAnswer("a: status 429")], None), ([], {**source(), "basis": None, "text": ""})):
            out, needs_you, entry = self.write(*answers, the_source=the_source)
            self.assertEqual((entry["state"], entry["tries"], self.files(), needs_you), ("waiting", 0, [], []))
            self.assertIn("waits", out)

    def test_a_bug_in_one_paper_does_not_stop_the_next(self):
        out, needs_you, entry = self.write(("a:free", ANSWER), the_source=[KeyError("secret"), source()])
        self.assertEqual((entry["state"], entry["tries"], self.files()), ("waiting", 1, ["reports/124.json"]))
        self.assertRegex(needs_you[0], r"^123 ran into a bug: KeyError in test_daily.py, line \d+$")
        self.assertNotIn("secret", out)

    def test_trouble_with_the_older_papers_can_wait(self):
        for result, expected, log in [
                (["1 is now marked as retracted"], ["1 is now marked as retracted"], ""),
                (PubMedError("status 500"), [], "WARNING: the older papers weren't checked for retractions today: status 500\n"),
                (KeyError("secret"), ["Checking the older papers for retractions ran into a bug: KeyError in mock.py"], "")]:
            fake, out = mock.AsyncMock(side_effect=[result]), io.StringIO()
            with mock.patch.object(daily, "recheck", fake), contextlib.redirect_stdout(out):
                needs_you = asyncio.run(daily.recheck_all(None, self.folder, DAY))
            self.assertEqual(([line.split(", line")[0] for line in needs_you], out.getvalue()), (expected, log))

    def test_a_report_that_was_saved_just_before_a_crash_is_kept(self):
        self.write(("a:free", ANSWER))
        after_a_crash = Registry(self.folder / "registry.json")
        after_a_crash.judge(self.papers, DAY)
        reports = self.folder / "reports"
        (reports / "9.json").write_text("{", encoding="utf-8")
        (reports / "8.json").write_text('{"id": "pubmed:8"}', encoding="utf-8")
        with contextlib.redirect_stdout(io.StringIO()):
            for _ in range(2):
                daily.adopt_saved_reports(after_a_crash, reports)
                self.assertEqual(after_a_crash.papers["123"], self.registry.papers["123"])
                self.assertEqual(set(after_a_crash.papers), {"123", "124"})
            empty = Registry(self.folder / "registry.json")
            daily.adopt_saved_reports(empty, reports)
        self.assertEqual((empty.papers["123"]["state"], empty.order()), ("published", ["123"]))

    def test_says_why_a_paper_waits(self):
        self.write(NoAnswer("a: status 429"))
        self.assertEqual(self.registry.papers["123"]["reason"], "no AI model answered")

    def test_a_damaged_report_does_not_hide_the_ones_after_it(self):
        self.write(("a:free", ANSWER))
        (self.folder / "reports" / "1.json").write_text("{", encoding="utf-8")
        empty, out = Registry(self.folder / "registry.json"), io.StringIO()
        with contextlib.redirect_stdout(out):
            daily.adopt_saved_reports(empty, self.folder / "reports")
        self.assertEqual((set(empty.papers), out.getvalue()), ({"123"}, "The report 123.json wasn't in the registry yet, and is now.\n"))


class CompareTest(Writing):
    """The step after writing: every report that has no comparison yet gets one."""

    def setUp(self):
        super().setUp()
        self.write(("a:free", ANSWER), ("a:free", ANSWER), the_source=[source(), source()])

    def compare(self, *results):
        out = io.StringIO()
        with mock.patch.object(daily, "compare_one", mock.AsyncMock(side_effect=results)) as fake, contextlib.redirect_stdout(out):
            needs_you = asyncio.run(daily.compare_all(None, None, self.registry, self.folder, DAY))
        return needs_you, [call.args[1].stem for call in fake.call_args_list], out.getvalue()

    def test_when_nobody_answers_the_rest_waits_too(self):
        needs_you, asked, out = self.compare(NoAnswer("busy"))
        self.assertEqual((needs_you, asked), ([], ["124"]))
        self.assertIn("124  waits for the next day (busy)", out)
        self.assertNotIn("compare_tries", self.registry.papers["124"])

    def test_a_bug_counts_as_a_try_so_that_it_ends(self):
        for tries in range(1, daily.COMPARE_TRIES + 1):
            self.registry.papers["124"].pop("compare_tried", None)  # as if it were the next day
            needs_you, asked, _ = self.compare(KeyError("secret"))
            self.assertRegex(needs_you[0], r"^Comparing 124 ran into a bug: KeyError")
            self.assertEqual((asked, Registry.load(self.registry.path).papers["124"]["compare_tries"]), (["124"], tries))
        self.assertEqual(self.compare("fine")[1], ["123"])

    def test_a_missing_report_or_knowledge_base(self):
        (self.folder / "reports" / "124.json").unlink()
        self.assertEqual(self.compare("fine")[1], ["123"])
        with mock.patch.object(daily.KnowledgeBase, "load", side_effect=daily.KnowledgeBaseError("it is gone")):
            self.assertEqual(self.compare()[:2], (["it is gone"], []))


if __name__ == "__main__":
    unittest.main()
