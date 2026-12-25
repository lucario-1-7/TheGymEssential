import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent.parent))

from choose_papers import GOOD_ENOUGH, PER_DAY, SEARCHES, pick, points, rank, why_not


def paper(title, abstract="Participants trained.", design="randomized_trial", pmid="1", added="2026-12-20", **more):
    return {
        "pmid": pmid, "title": title, "abstract": abstract, "pubmed_added": added, "notices": [], "is_notice": False, "authors": ["Smith J"],
        "study_design": {"type": design, "from": "pubmed", "crossover": False}, **more,
    }


def score(*args, **kwargs):
    return sum(points(paper(*args, **kwargs)).values())


class Relevant(unittest.TestCase):
    def test_keeps_what_the_app_is_for(self):
        for title in [
            "Effects of Velocity Loss Programming in the Full Squat Exercise on Strength Gains and Muscle Hypertrophy",
            "Longer versus shorter interset rest for strength adaptation during resistance training",
            "Effects of Attachment Type on Electromyographic Amplitude During The Front Lat Pulldown",
            "Presleep Nutrition and Objective Sleep Outcomes in Athletic, Trained, and Physically Active Adults",
            "Do Serum Testosterone Values Potentiate or Predict Muscle Hypertrophy?",
            "Menstrual cycle phase and strength in trained women",
            "Minimal dose resistance training in elderly women",
            "Injury incidence in powerlifting: how to prevent it",
            "Resistance training and mortality",
            "Flywheel Leg Curls and Hamstring-Specific Patient-Reported Outcomes",
        ]:
            self.assertIsNone(why_not(paper(title, "Trained lifters did resistance training.")), title)

    def test_leaves_out_the_groups_the_user_left_out(self):
        for title, reason in [
            ("Resistance training during chemotherapy", "illness"),
            ("Resistance Training and Body Composition in Overweight Women", "obesity"),
            ("Resistance training in 11-12-year-old children", "children"),
            ("Effects of plyometric training in basketball players", "one sport"),
            ("Strength training rehabilitation after a meniscus tear", "injury"),
            ("Aerobic exercise for older adults at risk of falls", "older adults"),
            ("Validity of smartwatches during resistance exercise", "measuring"),
            ("Perceptions of Bodybuilders About Oral Health", "not about training"),
            ("Intrinsic Raman Linewidths of Calcite", "not about training"),
        ]:
            self.assertIn(reason, why_not(paper(title)) or "kept", title)

    def test_leaves_out_what_cannot_be_reported(self):
        title = "Resistance training and muscle hypertrophy"
        self.assertIn("plan", why_not(paper(title, design="protocol")))
        self.assertIn("few people", why_not(paper(title, design="case_report")))
        self.assertIn("animals", why_not(paper(title, design="animal_or_lab")))
        self.assertIn("abstract", why_not(paper(title, abstract="")))
        self.assertIn("notice", why_not(paper(title, is_notice=True)))
        self.assertEqual(why_not(paper(title, notices=[{"type": "retraction", "pmid": "2", "source": None}])), "retracted")
        self.assertIsNone(why_not(paper(title, notices=[{"type": "correction", "pmid": "2", "source": None}])))

    def test_does_not_find_words_inside_other_words(self):
        for title in ["Skill and strength training", "Adrenaline after resistance exercise", "Guidance for strength training",
                      "Skin temperature during resistance exercise", "Delivery of strength training"]:
            self.assertIsNone(why_not(paper(title)), title)


class Ranked(unittest.TestCase):
    def test_muscle_growth_comes_before_strength_before_the_rest(self):
        growth = score("Rest times and muscle hypertrophy", "Resistance training for 8 weeks.")
        strength = score("Rest times in resistance training", "One-repetition maximum after 8 weeks.")
        cardio = score("Interval running and fitness", "Running for 8 weeks.")
        self.assertGreater(growth, strength)
        self.assertGreater(strength, cardio)

    def test_design_and_people_count(self):
        title = "Rest times in resistance training"
        self.assertGreater(score(title), score(title, design="cross_sectional"))
        self.assertGreater(score(title, "Resistance-trained men."), score(title, "Untrained men."))
        self.assertGreater(score(title, "They trained for 8 weeks."), score(f"Acute effects of {title}"))

    def test_what_a_study_found_makes_no_difference(self):
        title = "Creatine and resistance training"
        found = "Resistance-trained men trained for 8 weeks. Creatine greatly increased strength (p < 0.001)."
        nothing = "Resistance-trained men trained for 8 weeks. Creatine had no significant effect on strength (p = 0.8)."
        self.assertEqual(score(title, found), score(title, nothing))

    def test_same_order_whatever_order_they_come_in(self):
        papers = [paper("Squat strength training", pmid=str(i), added=f"2026-12-{10 + i % 3}") for i in range(9)]
        order = [p["pmid"] for p in rank(papers)]
        self.assertEqual(order, [p["pmid"] for p in rank(papers[::-1])])
        self.assertEqual(rank(papers)[0]["pubmed_added"], "2026-12-12")

    def test_picks_the_best_and_no_more_than_the_limit(self):
        good = [paper("Muscle hypertrophy after resistance training", pmid=str(i)) for i in range(5)]
        self.assertEqual(len(pick(good)), PER_DAY)
        self.assertEqual(pick([]), [])

    def test_quiet_day_gets_one_good_paper_but_never_a_weak_one(self):
        fair = [paper("Sumo and Conventional Deadlift Techniques", "Competitive powerlifters.", design=None, pmid=str(i)) for i in range(3)]
        self.assertLess(score(fair[0]["title"], fair[0]["abstract"], design=None), GOOD_ENOUGH)
        self.assertEqual(len(pick(fair)), 1)
        best = paper("Muscle hypertrophy after resistance training", pmid="9")
        self.assertEqual(pick([*fair, best]), [best])
        self.assertEqual(pick([paper("A walk and fitness", design="cross_sectional")]), [])


class Searches(unittest.TestCase):
    def test_are_well_formed(self):
        for name, query in SEARCHES.items():
            self.assertEqual(query.count("("), query.count(")"), name)
            self.assertEqual(query.count('"') % 2, 0, name)
            self.assertTrue(query.endswith("AND english[la]"), name)


if __name__ == "__main__":
    unittest.main()
