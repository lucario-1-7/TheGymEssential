"""Offline tests for reading a paper's design. The traps are sentences that name a design the paper doesn't have."""

import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent.parent))
from study_design import study_design


def read(title="", abstract="", *labels):
    result = study_design(["Journal Article", *labels], title, abstract)
    return result["type"], result["from"]


class StudyDesignTest(unittest.TestCase):
    def check(self, cases, where):
        for want, text in cases:
            with self.subTest(text):
                self.assertEqual(read(**{where: text}), (want, "text" if want else None))

    def test_titles(self):
        self.check([
            ("meta_analysis", "Creatine and strength: a systematic review and meta-analysis of randomized trials"),
            ("systematic_review", "Set volume: an umbrella review"),
            ("other", "Prehabilitation: a systematic scoping review"),
            ("narrative_review", "Protein timing - a narrative review"),
            ("case_report", "Blood flow restriction after surgery: a case report and literature review"),
            ("animal_or_lab", "Ladder climbing in Wistar rats: a randomised controlled trial"),
            ("randomized_trial", "Heavy or light sets? A randomised, placebo\u2010controlled crossover pilot trial"),
            ("non_randomized_trial", "Home training after stroke: a non\u2011randomised controlled trial"),
            ("cross_sectional", "Grip strength in students: a cross-sectional study"),
            ("cohort", "Lifting and falls: a retrospective cohort study"),
            ("other", "Coaches' views on lifting: a qualitative study"),
        ], "title")

    def test_abstracts(self):
        self.check([
            ("randomized_trial", "Forty adults were randomly allocated to two groups."),
            ("randomized_trial", "Twelve men completed three conditions in a randomized, counterbalanced crossover design."),
            ("randomized_trial", "Ten men did four sessions in random order."),
            ("non_randomized_trial", "This single-arm study included 18 adults."),
            ("non_randomized_trial", "All conditions were performed in a fixed, non-randomized order."),
            ("animal_or_lab", "Male C57BL/6J mice were randomly assigned to four groups."),
            ("case_report", "A 61-year-old man was referred for training."),
            ("cross_sectional", "A cross-sectional online survey was conducted with 219 coaches."),
            ("cohort", "Data came from a nationwide Korean cohort."),
        ], "abstract")

    def test_a_protocol_is_not_a_finished_trial(self):
        for title in ("Lifting for older adults: study protocol for a randomized controlled trial",
                      "Protocol for a randomized trial of heavy sets",
                      "The BRIO study: design and methods of a randomized, placebo-controlled trial"):
            self.assertEqual(read(title)[0], "protocol", title)
        self.assertEqual(read(abstract="Participants will be randomly allocated to two groups.")[0], "protocol")
        # Training and ethics protocols are something else.
        self.assertEqual(read("Two resistance training protocols compared")[0], None)
        self.assertEqual(read(abstract="The study protocol was approved. Adults were randomized to two groups.")[0], "randomized_trial")

    def test_designs_of_other_studies_are_ignored(self):
        self.check([(None, text) for text in (
            "We reviewed randomized trials of heavy lifting.",
            "Previous randomized controlled trials have shown that creatine works.",
            "A recent randomized trial found no effect.",
            "Randomized controlled trials show clear gains.",
            "A randomized controlled trial is needed.",
            "A definitive randomized controlled trial should follow.",
            "Interviews were held with people from a randomized controlled trial.",
            "A systematic review found similar effects.",
            "We included 100 randomized trials and 3 quasi-experimental studies.",
        )], "abstract")

    def test_words_that_only_look_like_a_design(self):
        self.check([(None, text) for text in (
            "Participants were randomly selected from a gym.",
            "Muscle fiber cross-sectional area was analyzed.",
            "Random forest models were compared.",
            "Thirty adults were assigned to two groups.",
        )], "abstract")

    def test_a_contradiction_is_unknown(self):
        text = "This quasi-experimental study included 20 adults. They were randomly assigned to two groups."
        self.assertEqual(read(abstract=text), (None, None))

    def test_the_review_wins_over_the_studies_it_covers(self):
        text = "This narrative review covers randomized controlled trials, systematic reviews and meta-analyses."
        self.assertEqual(read(abstract=text)[0], "narrative_review")

    def test_pubmed_label_wins_over_the_text(self):
        trial = "Adults were randomly assigned to two groups."
        self.assertEqual(read("", trial, "Case Reports"), ("case_report", "pubmed"))
        self.assertEqual(read("", trial, "Review"), ("narrative_review", "pubmed"))
        self.assertEqual(read("", trial, "Review", "Systematic Review", "Meta-Analysis"), ("meta_analysis", "pubmed"))

    def test_text_corrects_labels_that_are_too_vague(self):
        title = "Heavy sets: a systematic review and meta-analysis"
        self.assertEqual(read(title, "", "Review"), ("meta_analysis", "text"))
        self.assertEqual(read(title, "", "Systematic Review"), ("meta_analysis", "text"))
        self.assertEqual(read("The Henko trial: rationale and design", "", "Randomized Controlled Trial"), ("protocol", "text"))

    def test_crossover_only_describes_a_trial(self):
        trial = study_design([], "Caffeine and strength: a randomized cross-over trial", "")
        review = study_design(["Review"], "", "We included one randomized crossover trial.")
        self.assertEqual((trial["crossover"], review["crossover"]), (True, False))


if __name__ == "__main__":
    unittest.main()
