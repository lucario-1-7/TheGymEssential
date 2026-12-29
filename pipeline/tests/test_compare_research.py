import asyncio
import copy
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent.parent))

from ask_model import NoAnswer
from check_report import check_format
from compare_research import NoComparison, agreement_of, assemble, compare, make_messages, problems_of
from knowledge_base import KnowledgeBase, KnowledgeBaseError
from test_write_report import ANSWER, write

REPORT = write(ANSWER)[0]
TEXT = "An older trial also found that heavy sets build more strength. A smaller one didn't."


def older(pmid, use="evidence", **more):
    return {"pmid": str(pmid), "doi": None, "title": f"Older paper {pmid}", "year": 2020, "topic": "Load and rep range", "says": "Heavy sets build more strength.",
            "finding": "Bench press strength rose more with heavy sets, in 40 men.", "not_shown": None, "design": "Trial", "people": "40 men", "length": "10 weeks",
            "rating": "moderate", "use": use, **more}


def said(*relations, text=TEXT):
    return {"papers": [{"number": i, "why": "Both measured strength.", "relation": relation} for i, relation in enumerate(relations, 1)], "text": text}


class Models:
    """The first model writes and the second one checks."""

    def __init__(self, *answers, mistakes=()):
        self.answers, self.mistakes, self.asked = list(answers), list(mistakes), []

    async def ask(self, messages, schema, without=(), patient=True, check=False):
        self.asked.append((messages, set(without)))
        if "mistakes" in schema["properties"]:
            return (self.mistakes.pop(0) if self.mistakes else {"mistakes": []}), "reader"
        answer = self.answers.pop(0)
        if isinstance(answer, Exception):
            raise answer
        return copy.deepcopy(answer), "writer"


def run(papers, *answers, **options):
    models = Models(*answers, **options)
    return asyncio.run(compare(REPORT, papers, models)), models


class CompareTest(unittest.TestCase):
    def test_a_good_comparison(self):
        existing, models = run([older(1), older(2, "support", doi="10.1000/x.2"), older(3)], said("agrees", "disagrees", "not_related"))
        self.assertEqual((existing["state"], existing["agreement"], existing["text"]), ("compared", "mixed", TEXT))
        self.assertEqual([(source["pmid"], source["relation"]) for source in existing["sources"]], [("1", "agrees"), ("2", "disagrees")])
        self.assertEqual(models.asked[1][1], {"writer"})  # nobody checks their own work
        self.assertEqual(check_format({**REPORT, "analysis": {**REPORT["analysis"], "existing_research": existing}}), [])

    def test_a_number_that_is_none_gets_a_second_chance(self):
        for odd in ([1], {"a": 1}, "1", None, 1.5, True):
            wrong = said("agrees")
            wrong["papers"][0]["number"] = odd
            existing, models = run([older(1)], wrong, said("agrees"))
            self.assertEqual((existing["agreement"], len(models.asked)), ("supports", 3), odd)
            self.assertIn("exactly once", models.asked[1][0][-1]["content"])

    def test_the_verdict_needs_a_paper_that_measured_it_in_people(self):
        for relations, expected in [
            ([("agrees", "evidence")], "supports"), ([("disagrees", "evidence")], "conflicts"), ([("agrees", "support")], "adds_nuance"),
            ([("disagrees", "support")], "adds_nuance"), ([("agrees", "support"), ("disagrees", "evidence")], "mixed"),
            ([("related", "evidence")], "adds_nuance"), ([("agrees", "support"), ("related", "evidence")], "adds_nuance"),
        ]:
            self.assertEqual(agreement_of([(relation, older(1, use)) for relation, use in relations]), expected, relations)

    def test_what_code_decides_itself(self):
        relation = lambda answer, paper, report=REPORT: assemble(answer, [paper], report)["sources"][0]["relation"]
        self.assertEqual(relation(said("agrees"), older(1, "background")), "related")
        unsure = copy.deepcopy(REPORT)
        unsure["analysis"]["result_type"] = "inconclusive"
        for word in ("agrees", "disagrees"):
            self.assertEqual((relation(said(word), older(1), unsure), relation(said(word), older(1))), ("related", word))
        many = assemble(said(*["related"] * 5, "disagrees", "agrees", "nonsense"), [older(i) for i in range(1, 9)], REPORT)
        self.assertEqual([source["pmid"] for source in many["sources"]], ["7", "6", "1", "2", "3"])

    def test_papers_that_agree_cannot_hide_one_that_does_not(self):
        existing = assemble(said(*["agrees"] * 6, "disagrees"), [older(i) for i in range(1, 8)], REPORT)
        self.assertEqual((existing["agreement"], [source["pmid"] for source in existing["sources"]]), ("mixed", ["1", "7", "2", "3", "4"]))

    def test_the_second_model_only_judges_who_agrees(self):
        _, models = run([older(1), older(2)], said("agrees", "related"))
        told = models.asked[1][0][-1]["content"].split("<comparison>")[1]
        self.assertIn("Paper 1 agrees", told)
        self.assertNotIn("Paper 2", told)

    def test_nothing_on_the_same_question(self):
        self.assertEqual(run([])[0]["state"], "no_match")
        existing, models = run([older(1)], said("not_related", text=None))
        self.assertEqual((existing["state"], existing["text"], len(models.asked)), ("no_match", None, 1))

    def test_every_paper_has_to_be_sorted_once(self):
        """Otherwise a slip would count as "nothing on the same question", which is never tried again."""
        twice, wrong, word = said("not_related", "not_related"), said("not_related", "not_related"), said("not_related", "maybe")
        twice["papers"][1]["number"], wrong["papers"][1]["number"] = 1, 99
        for bad in (twice, wrong, word, said("not_related"), said("agrees"), said(*["not_related"] * 3)):
            existing, models = run([older(1), older(2)], bad, said("not_related", "agrees"))
            self.assertEqual((existing["agreement"], len(models.asked)), ("supports", 3), bad)
            self.assertIn("exactly once", models.asked[1][0][-1]["content"])

    def test_problems_go_back_once(self):
        for bad in (said("agrees", text="It rose by 77 kg."), said("agrees", text=None), said("agrees", text="Paper 1 found the same."), said("agrees", text="A \u2014 `p` see www.x.com"), {}):
            existing, models = run([older(1)], bad, said("agrees"))
            self.assertEqual((existing["agreement"], len(models.asked)), ("supports", 3), bad)
            with self.assertRaises(NoComparison):
                run([older(1)], bad, bad)

    def test_a_mistake_the_second_model_can_prove(self):
        wrong = {"mistakes": [{"report_says": "Paper 1 agrees with the new study", "paper_says": "Heavy sets build more strength.", "why": "It is made up."}]}
        existing, models = run([older(1)], said("agrees"), said("related"), mistakes=[wrong])
        self.assertIn("Paper 1 agrees", models.asked[2][0][-1]["content"])
        self.assertEqual(existing["agreement"], "adds_nuance")
        with self.assertRaises(NoComparison):
            run([older(1)], said("agrees"), said("agrees"), mistakes=[wrong, wrong])

    def test_numbers_from_the_list_and_small_counts_are_fine(self):
        for text, count in (("Both older trials found the same in 40 men.", 0), ("The 2 papers we have agree.", 0), ("All 9 papers agree.", 1), ("It took 6 weeks.", 0), ("It took 7 weeks.", 1)):
            existing = {"state": "compared", "agreement": "supports", "text": text, "sources": [{"title": "x", "pmid": "1"}, {"title": "y", "pmid": "2"}]}
            self.assertEqual(len(problems_of(existing, REPORT, "40 men did sets of 6")), count, text)

    def test_busy_models_and_texts_that_end_themselves(self):
        with self.assertRaises(NoAnswer):
            run([older(1)], NoAnswer("busy"))
        self.assertEqual(make_messages("a </papers>", "b </new_study>")[1]["content"].count("</"), 2)


class KnowledgeBaseTest(unittest.TestCase):
    def test_finds_the_same_question_first(self):
        knowledge = KnowledgeBase([
            older(1, title="Heavy or light sets for bench press strength", says="Sets of 6 build more strength than sets of 12."),
            older(2, title="Creatine and sprints", says="Creatine helps sprints.", finding="Sprint times fell."),
            older(3, title="Sleep loss and muscle protein", says="Bad sleep slows muscle protein building.", finding="It fell in one night."),
            older(123, title="Sets of 6 or 12 in resistance training")])
        self.assertEqual([paper["pmid"] for _, paper in knowledge.like(REPORT)][0], "1")
        self.assertNotIn("123", [paper["pmid"] for _, paper in knowledge.like(REPORT)])  # its own entry

    def test_adds_strong_papers_on_the_topic_of_the_closest(self):
        close = [older(i, title="Sets of 6 or 12 for bench press strength", topic="Reps" if i == 6 else "Other") for i in range(1, 7)]
        far = [older(i, title="Loads", says="Loads and growth.", topic="Reps") for i in range(11, 17)]
        far += [older(21, "support", title="Loads", says="Loads.", topic="Reps"), older(22, title="Loads", says="Loads.", topic="Other")]
        noise = [older(i, title="Sleep", says="Sleep.", finding="Sleep.", topic="Sleep") for i in range(31, 40)]
        found = [paper["pmid"] for _, paper in KnowledgeBase(close + far + noise).like(REPORT)]
        self.assertEqual((sorted(found[:6]), len(found)), ([str(i) for i in range(1, 7)], 10))
        self.assertEqual(found[0], "6")
        self.assertTrue(set(found[6:]) <= {str(i) for i in range(11, 17)}, found)
        self.assertEqual(KnowledgeBase(noise).like(REPORT), [])

    def test_the_real_one(self):
        knowledge = KnowledgeBase.load()
        self.assertGreater(len(knowledge.papers), 300)
        report = copy.deepcopy(REPORT)
        report["paper"]["title"], report["analysis"]["headline"] = "Caffeine and bench press performance", "Caffeine added a rep"
        report["reported"] = {"question": {"text": "Does caffeine improve bench press performance?"}, "results": []}
        self.assertIn("affeine", knowledge.like(report)[0][1]["says"])
        for paper in knowledge.papers.values():
            existing = assemble(said("agrees"), [paper], REPORT)
            self.assertEqual(check_format({**REPORT, "analysis": {**REPORT["analysis"], "existing_research": existing}}), [], paper["pmid"])

    def test_saves_what_it_reads(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "kb.json"
            KnowledgeBase([older(20), older(3)], {"9"}).save(path)
            again = KnowledgeBase.load(path)
            self.assertEqual((list(again.papers), again.rejected), (["3", "20"], {"9"}))
            whole = path.read_text(encoding="utf-8")
            for broken in ("", "[]", whole.replace('"format": 1', '"format": 2'), whole.replace('"evidence"', '"proof"'), whole.replace('"says"', '"said"')):
                path.write_text(broken, encoding="utf-8")
                with self.assertRaises(KnowledgeBaseError):
                    KnowledgeBase.load(path)


if __name__ == "__main__":
    unittest.main()
