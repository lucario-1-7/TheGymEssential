import sys
import tempfile
import unittest
from datetime import date, timedelta
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent.parent))

from choose_papers import PER_DAY, WAIT_DAYS
from daily import MAX_CATCH_UP
from registry import HOLD_DAYS, KEEP_DAYS, MAX_TRIES, Registry, RegistryError
from test_choose_papers import paper

DAY = date(2026, 12, 25)
GROWTH = "Resistance training and muscle hypertrophy"


def later(days):
    return DAY + timedelta(days)


def good(pmid, title=GROWTH, **more):
    return paper(f"{title} {pmid}", "Resistance-trained men trained for 8 weeks.", pmid=pmid, **more)


class RegistryTest(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.path = Path(folder.name) / "registry.json"
        self.registry = Registry.load(self.path, first_run=True)

    def state(self, pmid):
        entry = self.registry.papers[pmid]
        return entry["state"], entry["reason"]

    def choose(self, papers, day=DAY):
        self.registry.drop_overdue(day)
        self.registry.judge(papers, day)
        return [p["pmid"] for p in self.registry.choose(papers, day)]

    def test_records_a_reason_for_every_paper(self):
        self.choose([good("1"), good("2", "Resistance training in cancer patients"), paper(GROWTH, "", pmid="3")])
        self.assertEqual(self.state("1"), ("waiting", "in line"))
        self.assertEqual(self.state("2"), ("rejected", "about an illness, obesity or a treatment"))
        self.assertEqual(self.state("3"), ("waiting", "no abstract"))

    def test_a_published_paper_never_comes_back(self):
        self.assertEqual(self.choose([good("1")]), ["1"])
        self.registry.publish("1", DAY)
        for days in range(1, 40):
            self.assertEqual(self.choose([good("1")], later(days)), [])
        self.assertEqual(self.state("1")[0], "published")

    def test_a_second_version_of_a_published_paper_is_left_out(self):
        self.choose([paper(GROWTH, pmid="1", authors=["Smith J", "Lee K"])])
        self.registry.publish("1", DAY)
        self.assertEqual(self.choose([paper(GROWTH.upper() + ".", pmid="2", authors=["Smith JA"])], later(1)), [])
        self.assertIn("another version of 1", self.state("2")[1])

    def test_another_study_on_the_same_question_is_not_a_repeat(self):
        self.choose([paper(GROWTH, "Men gained muscle.", pmid="1", authors=["Smith J"])])
        self.registry.publish("1", DAY)
        same_title = paper(GROWTH, "Women gained none.", pmid="2", authors=["Garcia M"])
        same_team = paper(f"{GROWTH} in women", "Women gained none.", pmid="3", authors=["Smith J"])
        self.assertEqual(self.choose([same_title, same_team], later(1)), ["3", "2"])

    def test_running_twice_a_day_does_not_go_over_the_limit(self):
        papers = [good(str(i)) for i in range(1, 9)]
        first = self.choose(papers)
        self.assertEqual(len(first), PER_DAY)
        self.registry.publish(first[0], DAY)
        self.assertEqual(self.choose(papers), first[1:])
        for pmid in first[1:]:
            self.registry.publish(pmid, DAY)
        self.assertEqual(self.choose(papers), [])
        self.assertEqual(len(self.choose(papers, later(1))), PER_DAY)

    def test_a_paper_that_misses_out_competes_until_its_time_is_up(self):
        weak = paper("Sumo and Conventional Deadlift Techniques", "Powerlifters.", design=None, pmid="1")
        strong = [good(str(i)) for i in range(10, 10 + 3 * (WAIT_DAYS + 1))]
        for days in range(WAIT_DAYS + 1):
            chosen = self.choose([weak, *strong], later(days))
            self.assertNotIn("1", chosen)
            self.assertEqual(self.state("1")[0], "waiting")
            for pmid in chosen:
                self.registry.publish(pmid, later(days))
        self.assertEqual(self.choose([weak], later(WAIT_DAYS + 1)), [])
        self.assertEqual(self.state("1"), ("rejected", "better papers came first"))

    def test_every_paper_is_looked_at_whatever_comes_before_it(self):
        self.choose([good("1"), paper(GROWTH, "", pmid="2"), good("3")])
        self.registry.publish("3", DAY)
        self.registry.papers["1"]["until"] = later(WAIT_DAYS + 1).isoformat()
        self.registry.papers["4"] = {**self.registry.papers["1"], "until": DAY.isoformat(), "points": 0}
        self.registry.drop_overdue(later(WAIT_DAYS + 1))
        self.assertEqual([self.state(pmid) for pmid in "1234"],
                         [("waiting", "in line"), ("rejected", "no abstract"), ("published", "has a report"), ("rejected", "too few points")])
        self.assertNotIn("until", self.registry.papers["2"])
        self.registry.judge([good("3"), good("5")], later(WAIT_DAYS + 1))
        self.assertEqual(self.state("5"), ("waiting", "in line"))

    def test_the_last_problem_stays_known_while_a_paper_waits(self):
        self.choose([good("1")])
        self.registry.fail("1", "a figure isn't in the paper", DAY)
        self.registry.judge([good("1")], later(1))
        self.assertEqual(self.state("1"), ("waiting", "a figure isn't in the paper"))
        self.assertEqual(self.registry.papers["1"]["until"], later(WAIT_DAYS).isoformat())

    def test_an_abstract_that_arrives_later_counts(self):
        self.assertEqual(self.choose([paper(GROWTH, "", pmid="1")]), [])
        self.assertEqual(self.choose([paper(GROWTH, pmid="1")], later(2)), ["1"])

    def test_a_waiting_paper_that_is_retracted_is_dropped(self):
        self.choose([good("1")])
        self.assertEqual(self.choose([good("1", notices=[{"type": "retraction", "pmid": "5", "source": None}])], later(1)), [])
        self.assertEqual(self.state("1"), ("rejected", "retracted"))

    def test_gives_up_on_a_report_that_keeps_going_wrong(self):
        for days in range(MAX_TRIES):
            self.assertEqual(self.choose([good("1")], later(days)), ["1"])
            self.registry.fail("1", "a figure isn't in the paper", later(days))
        self.assertEqual(self.state("1"), ("failed", "a figure isn't in the paper"))
        self.assertEqual(self.choose([good("1")], later(MAX_TRIES)), [])

    def test_waiting_for_a_model_gives_a_paper_more_time_but_not_forever(self):
        for days in range(HOLD_DAYS + 1):
            self.assertEqual(self.choose([good("1")], later(days)), ["1"])
            self.registry.hold("1", "every model was busy", later(days))
            self.assertEqual(self.state("1"), ("waiting", "every model was busy"))
        self.assertEqual(self.choose([good("1")], later(HOLD_DAYS + 1)), [])
        self.assertEqual(self.state("1"), ("failed", "every model was busy"))

    def test_forgets_what_can_not_come_up_again(self):
        self.choose([good("1"), good("2"), good("3", "Resistance training in cancer patients")])
        self.registry.publish("1", DAY)
        self.registry.forget_old(later(KEEP_DAYS))
        self.assertEqual(set(self.registry.papers), {"1", "2", "3"})
        self.registry.forget_old(later(KEEP_DAYS + 1))
        self.assertEqual(set(self.registry.papers), {"1", "2"})
        self.assertGreater(KEEP_DAYS, MAX_CATCH_UP + WAIT_DAYS)

    def test_counts_the_days_without_a_report(self):
        self.assertEqual(self.registry.days_without_report(DAY), 0)
        self.choose([good("1"), good("2")])
        self.assertEqual(self.registry.days_without_report(later(4)), 4)
        self.registry.publish("1", later(4))
        self.assertEqual(self.registry.days_without_report(later(6)), 2)

    def test_order_has_the_best_of_each_day_first(self):
        self.choose([good("1"), good("2"), good("3")])
        for pmid, day in (("3", DAY), ("1", DAY), ("2", later(1))):
            self.registry.publish(pmid, day)
        self.assertEqual(self.registry.order(), ["3", "1", "2"])

    def test_reads_back_what_it_saved(self):
        self.choose([good("10", "Resistance training für Muskel-hypertrophy"), good("9")])
        self.registry.last_search = DAY
        self.registry.publish("9", DAY)
        self.registry.save()
        again = Registry.load(self.path)
        self.assertEqual((again.papers, again.last_search), (self.registry.papers, DAY))
        lines = self.path.read_text(encoding="utf-8").splitlines()
        self.assertEqual([line[:4] for line in lines[1:3]], ['"9":', '"10"'])
        again.save()
        self.assertEqual(self.path.read_text(encoding="utf-8").splitlines(), lines)

    def test_an_empty_registry_can_be_saved(self):
        self.registry.save()
        self.assertEqual(Registry.load(self.path).papers, {})

    def test_never_starts_over_by_accident(self):
        with self.assertRaisesRegex(RegistryError, "--first-run"):
            Registry.load(self.path)
        for broken in ("", "{", "[]", "null", '{"format": 2, "last_search": null, "papers": {}}', '{"format": 1, "last_search": "soon", "papers": {}}',
                       '{"format": 1, "last_search": null, "papers": []}',
                       '{"format": 1, "last_search": null, "papers": {"1": {"state": "rejected", "reason": "", "found": "soon", "tries": 0, "title": "", "author": null}}}'):
            self.path.write_text(broken, encoding="utf-8")
            with self.assertRaises(RegistryError, msg=broken):
                Registry.load(self.path)
        with self.assertRaisesRegex(RegistryError, "already exists"):
            Registry.load(self.path, first_run=True)


if __name__ == "__main__":
    unittest.main()
