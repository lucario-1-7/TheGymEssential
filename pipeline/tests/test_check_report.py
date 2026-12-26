"""Offline tests: a good report passes, and one small change at a time is caught."""

import copy
import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

PIPELINE = Path(__file__).parent.parent
sys.path.insert(0, str(PIPELINE))
from check_report import advice, check_format, check_report

# Written the way papers are: number words, separators, minus signs, thin spaces and citations.
TEXT = (
    "Fourteen trained men (24.3 ± 3.1 years) finished a 13-week program [31]. They did sets of 10 or 20 repetitions "
    "thrice weekly. Muscle mass rose by 1.940 kg with sets of 10 and 0.50 kg with sets of 20 (95% CI \u22120.21 to 2.10 kg). "
    "Fat mass changed by \u2212\u20091.2 kg and \u20130.8 kg, and resting heart rate decreased by 4.5 beats. "
    "They lifted 1,940 kg in week one and 12\u2009500 kg in total, and ate 15% more. One hundred and twenty men were screened. "
    "Training volume was cut in the last week of each block, as planned before the trial.\nWeek: 3 | 6 | 13"
)
PAPER = {
    "pmid": "123", "title": "Sets of 10 & sets of 20: a trial.", "authors": ["Ek A", "Bo CD"],
    "journal": "Journal of Tests & Sport", "published": "2026-12", "pubmed_added": "2026-12-14",
    "doi": "10.1000/test.1", "pmcid": "PMC99", "publication_types": ["Journal Article"], "conflicts": None,
    "notices": [],
}
SOURCE = {"basis": "full_text", "licence": "CC BY 4.0", "text": TEXT}


def said(text, **more):
    return {"text": text, "from": "full_text", **more}


REPORT = {
    "id": "pubmed:123",
    "status": {"state": "active", "changed": None, "note": None},
    "added": "2026-12-24", "updated": "2026-12-24", "basis": "full_text", "categories": ["hypertrophy", "nutrition"],
    "paper": {
        "title": "Sets of 10 & sets of 20: a trial", "authors": ["Ek A", "Bo CD"],
        "journal": "Journal of tests and sport", "published": "2026-12", "pubmed_added": "2026-12-14", "pmid": "123",
        "doi": "10.1000/test.1", "pmcid": "PMC99", "licence": "CC BY 4.0", "pubmed_types": ["Journal Article"],
    },
    "reported": {
        "question": said("Do sets of 10 build more muscle than sets of twenty?"),
        "design": said("Randomized trial with two groups.", short="Randomized trial"),
        "people": said("14 trained men, average age 24.3. 120 were screened.", short="14 people", count=14),
        "duration": said("13 weeks, three times a week.", short="13 weeks"),
        "compared": said("Sets of 10 reps against sets of 20 reps."),
        "measured": said("Muscle mass, fat mass and heart rate."),
        "results": [
            {"outcome": "Muscle mass", "unit": "kg", "difference": "inconclusive",
             "groups": [{"label": "Sets of 10", "value": 1.94}, {"label": "Sets of 20", "value": 0.5}],
             "text": "The range of likely differences was -0.21 to 2.1 kg."},
            {"outcome": "Fat mass", "unit": "kg", "difference": "clear",
             "groups": [{"label": "Sets of 10", "value": -1.2}, {"label": "Sets of 20", "value": -0.8}],
             "text": "Both lost fat."},
            {"outcome": "Heart rate", "unit": "beats", "difference": "no_difference", "groups": [],
             "text": "Down by 4.5 beats."},
        ],
        "limitations": {"items": ["Only fourteen men took part."], "from": "full_text"},
        "funding": {"text": None, "missing": "not_reported"},
        "conflicts": said("None declared."),
    },
    "analysis": {
        "headline": "Sets of 10 or 20? This trial couldn't tell",
        "card_line": "Both groups grew. Too few people to pick a winner.",
        "summary": "Fourteen men lifted for 13 weeks. They lifted 1,940 kg in the first week and ate 15% more.",
        "result_type": "inconclusive",
        "existing_research": {"state": "none_available", "agreement": None, "text": None, "sources": []},
        "weight": {
            "rating": "preliminary",
            "main_reason": "A random split is a strong design.",
            "main_caveat": "14 men is very few.",
            "factors": [{"factor": "design", "text": "Strong."}, {"factor": "people", "text": "One small group of men."}],
        },
        "takeaway": {"text": "No reason to change your rep range.", "enough_to_change_training": False},
    },
    "made_by": {"model": "some/model:free", "prompt_version": "1", "date": "2026-12-24"},
}
COMPARED = {"state": "compared", "agreement": "mixed", "text": "Two older trials disagree.",
            "sources": [{"title": "Older", "pmid": "9"}]}
REMOVE = object()


def change(where, value, start=REPORT):
    """A copy with one place in it changed or removed."""
    changed = copy.deepcopy(start)
    *path, last = [int(step) if step.isdigit() else step for step in where.split(".")]
    inner = changed
    for step in path:
        inner = inner[step]
    if value is REMOVE:
        del inner[last]
    else:
        inner[last] = value
    return changed


def check(report, paper=PAPER, source=SOURCE):
    return check_report(report, paper, source)


class CheckReportTest(unittest.TestCase):
    def assert_caught(self, cases):
        """Each case: where to change the good report, the bad value, and what the problem must say."""
        for where, value, expected in cases:
            with self.subTest(where=where, value=str(value)[:60]):
                problems = check(change(where, value))
                self.assertTrue(any(expected in problem for problem in problems), problems or "nothing was found")

    def assert_fine(self, cases):
        for where, value in cases:
            with self.subTest(where=where, value=str(value)[:60]):
                self.assertEqual(check(change(where, value)), [])

    def test_a_good_report_passes(self):
        self.assertEqual(check(REPORT), [])
        self.assertEqual(check_format(REPORT), [])

    def test_missing_wrong_and_unknown_fields(self):
        self.assert_caught([
            ("analysis.takeaway", REMOVE, "analysis.takeaway: is missing"),
            ("reported.results.0.difference", REMOVE, "reported.results[0].difference: is missing"),
            ("reported.design.short", REMOVE, "reported.design.short: is missing"),
            ("analysis.score", 87, "analysis.score: is not part of the format"),
            ("paper.url", "x", "paper.url: is not part of the format"),
            ("paper", [], "paper: should be an object"),
            ("categories", "hypertrophy", "categories: should be a list"),
            ("categories", [], "categories: is an empty list"),
            ("analysis.headline", 5, "analysis.headline: should be text"),
            ("analysis.headline", "  ", "analysis.headline: should be text"),
            ("analysis.headline", None, "analysis.headline: should be text"),
            ("analysis.takeaway.enough_to_change_training", "no", "should be true or false"),
            ("reported.results.0.groups.0.value", "1.94", "should be a normal number"),
            ("reported.results.0.groups.0.value", None, "should be a normal number"),
            ("reported.results.0.groups.0.value", True, "should be a normal number"),
            ("reported.results.0.groups.0.value", float("nan"), "should be a normal number"),
            ("reported.people.count", 14.0, "should be a whole number"),
            ("made_by.date", None, "made_by.date: is null"),
            ("added", "2026-02-30", "added: is '2026-02-30'"),
            ("added", "24 December 2026", "should be a date"),
            ("paper.published", "Dec 2026", "should be a date"),
            *(("paper.doi", wrong, "should look like 10.") for wrong in (
                "https://doi.org/10.1000/test.1", "10.1000/a b", "10.1000/a\u00a0b", "10.1000/../x", "10.1000/a\u200b", "10.12/x")),
        ])

    def test_units(self):
        for good in (None, "%", "kg"):
            problems = check(change("reported.results.0.unit", good))
            self.assertEqual([p for p in problems if ".unit:" in p], [], good)
        self.assert_caught([
            ("reported.results.0.unit", REMOVE, "results[0].unit: is missing"),
            ("reported.results.0.unit", "", "results[0].unit: should be text"),
            ("reported.results.0.unit", 5, "results[0].unit: should be text"),
        ])

    def test_values_outside_the_lists(self):
        self.assert_caught([
            ("status.state", "withdrawn", "status.state: is 'withdrawn'"),
            ("basis", "pdf", "basis: is 'pdf'"),
            ("categories.0", "strength", "categories[0]: is 'strength'"),
            ("reported.results.0.difference", "significant", "reported.results[0].difference: is 'significant'"),
            ("analysis.result_type", "positive", "analysis.result_type: is 'positive'"),
            ("analysis.weight.rating", "strong", "analysis.weight.rating: is 'strong'"),
            ("analysis.weight.rating", 4, "analysis.weight.rating: is a number"),
            ("analysis.weight.factors.0.factor", "vibes", "factor: is 'vibes'"),
            ("reported.question.from", "memory", "reported.question.from: is 'memory'"),
            ("reported.question.from", "pubmed", "reported.question.from: is 'pubmed'"),
        ])

    def test_gaps_give_a_reason_that_can_be_right(self):
        people = {"short": None, "count": None, "text": None, "missing": "unclear"}
        self.assert_fine([
            ("reported.people", people),
            ("reported.people", {**REPORT["reported"]["people"], "count": None, "missing": "unclear"}),
            ("reported.limitations", {"items": None, "missing": "not_reported"}),
        ])
        self.assert_caught([
            ("reported.funding", {"text": None}, "reported.funding.missing: must say why"),
            ("reported.funding", {"text": None, "missing": "secret"}, "reported.funding.missing: is 'secret'"),
            ("reported.funding", {"text": None, "missing": "not_in_abstract"}, "missing: is 'not_in_abstract'"),
            ("reported.funding", said("None.", missing="unclear"), "nothing is missing"),
            ("reported.funding", said("Not reported."), "reported.funding.text: says that the detail is missing"),
            ("reported.people", {**people, "count": 14}, "reported.people.count: must be null"),
            ("reported.people.count", None, "reported.people.count: is null"),
            ("reported.limitations", {"items": [], "from": "full_text"}, "limitations.items: is an empty list"),
        ])

    def test_an_abstract_can_only_say_what_an_abstract_can(self):
        report = json.loads(json.dumps(REPORT).replace("full_text", "abstract"))
        source = {**SOURCE, "basis": "abstract"}
        self.assertIn("funding.missing: is 'not_reported'", " ".join(check(report, source=source)))
        report["reported"]["funding"]["missing"] = "not_in_abstract"
        self.assertEqual(check(report, source=source), [])
        report["reported"]["design"]["from"] = "full_text"
        self.assertIn("reported.design.from: is 'full_text'", " ".join(check(report, source=source)))

    def test_the_paper_matches_pubmed(self):
        self.assert_caught([
            ("paper.pmid", "124", "paper.pmid: is different from PubMed"),
            ("id", "pubmed:124", "id: doesn't match paper.pmid"),
            ("paper.title", "Sets of 12 & sets of 20: a trial", "paper.title: is different"),
            ("paper.authors", ["Ek A"], "paper.authors: is different"),
            ("paper.journal", None, "paper.journal: is different"),
            ("paper.published", "2026-11", "paper.published: is different"),
            ("paper.pubmed_added", "2026-12-15", "paper.pubmed_added: is different"),
            ("paper.doi", "10.1000/test.2", "paper.doi: is different"),
            ("paper.pmcid", None, "paper.pmcid: is different"),
            ("paper.pubmed_types", ["Review"], "paper.pubmed_types: is different"),
            ("paper.licence", "CC0", "paper.licence: is 'CC0', but the source says 'CC BY 4.0'"),
            ("basis", "abstract", "basis: is 'abstract', but the source says 'full_text'"),
        ])
        self.assertIn("the PubMed record has no `doi`", " ".join(check(REPORT, change("doi", REMOVE, PAPER))))
        self.assertIn("there is no PubMed record", " ".join(check(REPORT, None)))

    def test_the_status_matches_pubmed(self):
        label = {**PAPER, "publication_types": ["Journal Article", "Retracted Publication"]}
        self.assertIn("status.state: should be retracted", " ".join(check(REPORT, label)))
        retraction, correction, concern = ({**PAPER, "notices": [{"type": t}]} for t in ("retraction", "correction", "concern"))
        self.assertIn("status.state: should be retracted", " ".join(check(REPORT, retraction)))
        self.assertIn("status.state: should be corrected", " ".join(check(REPORT, correction)))
        self.assertEqual(check(REPORT, concern), [])

        report = change("status", {"state": "retracted", "changed": "2026-12-20", "note": "Bad data."})
        self.assertEqual(check(report, retraction), [])
        self.assertIn("status.state: should be active", " ".join(check(report)))
        report["analysis"]["takeaway"]["enough_to_change_training"] = True
        self.assertIn("can't be true for a retracted paper", " ".join(check(report, retraction)))

    def test_conflicts_can_come_from_pubmed(self):
        paper = {**PAPER, "conflicts": "Dr Ek has shares in 25 gyms."}
        report = change("reported.conflicts", {"text": "One of four authors owns 25 gyms.", "from": "pubmed"})
        self.assertEqual(check(report, paper), [])
        self.assertIn("conflicts.from: is pubmed, but", " ".join(check(report)))
        gap = change("reported.conflicts", {"text": None, "missing": "not_reported"})
        self.assertIn("reported.conflicts: is missing", " ".join(check(gap, paper)))

    def test_figures_that_are_not_in_the_paper(self):
        self.assert_caught([
            ("reported.results.0.groups.0.value", 1.95, "groups[0].value: 1.95 is not printed"),
            ("reported.results.0.groups.0.value", 1.9, "1.9 is not printed"),  # rounded
            ("reported.results.0.groups.0.value", 4.28, "4.28 is not printed"),  # converted to pounds
            ("reported.people", said("Men.", short="31 people", count=31), "count: 31 is not printed"),  # a citation
            ("reported.people.text", "Sixteen trained men.", "people.text: 16 is not printed"),
            ("reported.duration.text", "13 weeks, four times a week.", "4 is not printed"),
            ("reported.limitations.items.0", "Only 9 men took part.", "items[0]: 9 is not printed"),
            ("reported.results.0.groups.0.label", "Sets of 12", "groups[0].label: 12 is not printed"),
            ("analysis.headline", "Sets of 10 gave 1.44 kg more muscle", "analysis.headline: 1.44 is not printed"),
            ("analysis.summary", "They lifted 1,950 kg.", "analysis.summary: 1950 is not printed"),
            ("analysis.takeaway.text", "Do 15 sets a week.", "15 is given in sets"),
            ("analysis.weight.main_caveat", "You would need thirty people.", "main_caveat: 30 is not printed"),
            ("reported.people", said("Men.", short="6 people", count=6), "6 is in the paper, but not as a number of people"),
            ("analysis.summary", "Sets of 10 built twice as much muscle.", "says 'twice as', which the paper doesn't"),
            ("analysis.summary", "Two thirds of the men grew.", "says 'thirds', which the paper doesn't"),
        ])

    def test_figures_with_the_wrong_unit_or_sign(self):
        fat = REPORT["reported"]["results"][1]
        lost = [{"label": "Sets of 10", "value": 1.2}, {"label": "Sets of 20", "value": 0.8}]
        self.assert_fine([
            ("reported.results.1", {**fat, "outcome": "Fat mass lost", "groups": lost}),
            ("reported.results.2.groups", [{"label": "Everyone", "value": -4.5}]),  # "decreased by 4.5"
        ])
        self.assert_caught([
            ("reported.results.1", {**fat, "groups": lost}, "1.2 has lost its minus sign"),
            ("reported.results.1", {**fat, "outcome": "Lower body fat", "groups": lost}, "has lost its minus sign"),
            ("reported.results.0.groups.0.value", -1.94, "-1.94 is negative, but"),
            ("reported.results.0.text", "The change was -1.94 kg.", "-1.94 is negative, but"),
            ("reported.results.0.unit", "lb", "1.94 is given in lb, but the paper gives it in kg"),
            ("reported.duration.text", "13 months.", "13 is given in months, but the paper gives it in weeks"),
            ("analysis.card_line", "It took two weeks.", "card_line: 2 is not printed"),
            ("analysis.card_line", "Fat mass rose by 1.2 kg.", "1.2 has lost its minus sign"),
            ("reported.results.1", {**fat, "outcome": "Fat mass lost"}, "is a double negative"),
            ("analysis.summary", "They lost -1.2 kg of fat.", "says 'lost -1.2', which is a double negative"),
        ])
        self.assert_fine([("reported.results.1", {**fat, "outcome": "Change in fat mass after fat loss"})])
        self.assert_fine([("analysis.card_line", text) for text in (
            "One group gained more and was 1.2 kg below the other.", "One gained 1.2 kg less.", "One gained more, the other trailed it by 1.2 kg.")])

    def test_a_figure_at_the_start_of_a_line(self):
        source = {**SOURCE, "text": SOURCE["text"] + "\nWho took part\nTwenty-six women rested"}
        report = change("reported.limitations.items.0", "The 26 women only rested.")
        self.assertEqual(check(report, source=source), [])

    def test_how_often_is_not_how_long(self):
        source = {**SOURCE, "text": SOURCE["text"] + " A second trial lasted 4 weeks (4\u00d7/week, 90 s of rest) and 90 min a day."}
        for words, wrong in (("They trained 4 times per week.", 0), ("They rested 90 seconds.", 0), ("It lasted 4 months.", 1), ("They rested 90 hours.", 1)):
            self.assertEqual(len(check(change("reported.compared.text", words), source=source)), wrong, words)

    def test_one_end_of_a_range_is_not_the_figure_of_a_group(self):
        for text, wrong in (("Growth was larger (g = 1.94-2.54).", 1), ("Growth was larger (g = 1.12 to 1.94).", 1), ("It rose by 1.94 kg (1.12 to 2.54).", 0), ("It rose by 1.94 kg.", 0),
                            ("It went from 1.12 to 1.94 kg.", 0), ("It rose (1.12 to 1.94 kg).", 0), ("It rose (95% CI 1.12 to 1.94).", 1)):
            problems = [line for line in check(REPORT, source={**SOURCE, "text": text}) if "one end of a range" in line]
            self.assertEqual(len(problems), wrong, text)

    def test_sets_the_paper_never_mentions(self):
        report = change("reported.compared.text", "Both did 3 sets of curls.")
        for text, wrong in (("They did curls to failure (3\u00d7/week).", 1), ("They did 3 \u00d7 10 curls.", 0), ("They did three sets of curls.", 0)):
            problems = [line for line in check(report, paper={**PAPER, "title": "A trial of curls."}, source={**SOURCE, "text": text}) if "how many sets" in line]
            self.assertEqual(len(problems), wrong, text)

    def test_a_table_with_its_units_in_the_names(self):
        table = ("\n\nGroup | Lifting [yrs] | Rest (min)\nHeavy | 2.5 \u00b1 1.6 | 7\n\nVariable | Heavy | Light\nHeight, cm | 175 | 176"
                 "\nAge (years) | 67 (5) [61\u201379] | 66\n\nIt took 2.5 weeks, 7 weeks, 175 min, 66 weeks, 61 weeks and 79 weeks.")
        source = {**SOURCE, "text": SOURCE["text"] + table}
        for words, wrong in (("They had lifted for 2.5 years.", 0), ("They rested 7 minutes.", 0), ("They were 175 cm tall.", 0),
                             ("They were 61 to 79 years old.", 0), ("They were 66 years old.", 0), ("They rested 7 hours.", 1), ("They were 176 mm tall.", 1)):
            self.assertEqual(len(check(change("reported.people.text", words), source=source)), wrong, words)

    def test_figures_written_another_way(self):
        self.assert_fine([("analysis.summary", text) for text in (
            "14 men, 1.94 kg, 1.940 kg and 0.5 kg.",
            "A hundred and twenty men, or 120.",
            "12500 kg or 12,500 kg.",
            "Between -0.21 and 2.1 kg.",
            "They lost 1.2 kg.",
            "A thirteen-week, 13 week or 13-week program.",
            "15 percent or 15%.",
            "One twin of each pair, two groups, three groups.",
            "VO2max and GLUT4 weren't measured.",
            "Sets of 10-20.",
        )])

    def test_text_that_is_not_plain(self):
        self.assert_caught([
            ("analysis.takeaway.text", "See https://example.com", "contains a web address"),
            ("analysis.takeaway.text", "See www.example.org/a", "contains a web address"),
            ("analysis.takeaway.text", "See example.com", "contains a web address"),
            ("analysis.takeaway.text", "See example.fit", "contains a web address"),
            ("analysis.takeaway.text", "See 10.1000/test.1", "contains a web address"),
            ("status.note", "https://example.com", "status.note: contains a web address"),
            ("made_by.note", "me@example.com", "made_by.note: contains an email"),
            ("analysis.summary", "<b>Strong</b> men.", "contains HTML"),
            ("analysis.summary", "Men &amp; women.", "contains HTML"),
            ("analysis.summary", "**Strong** men.", "contains markdown"),
            ("analysis.summary", "[Strong](men)", "contains markdown"),
            ("reported.limitations.items.0", "- Small.", "contains markdown"),
            ("reported.limitations.items.0", "1. Small.", "contains markdown"),
            ("analysis.summary", "Small \u2014 but good.", "contains a dash"),
            ("analysis.summary", "Sets of 10\u201320.", "contains a dash"),
            ("analysis.summary", "Small - but good.", "contains a dash"),
            ("analysis.summary", "Strong \U0001f4aa", "contains an emoji"),
            ("analysis.summary", "Strong \u2705", "contains an emoji"),
            ("analysis.summary", "Muscle \u589e\u957f", "letters that aren't English"),
            ("analysis.summary", "Hid\u200bden", "a hidden character"),
            ("analysis.summary", "Two\nlines", "contains a line break"),
            ("analysis.summary", "Muscle grew (P < 0.05).", "contains statistics terms"),
            ("analysis.summary", "The gap was 1.94 kg, 95% CI 0.5 to 2.1.", "contains statistics terms"),
            ("analysis.headline", "Sets of 10 significantly beat sets of 20", "contains statistics terms"),
        ])
        self.assert_fine([("analysis.summary", "Men (and women) at 20\u00b0, \u00b1 4.5 beats/min; a < 0.5.")])

    def test_text_that_is_too_long(self):
        self.assert_fine([
            ("analysis.headline", "a" * 80), ("analysis.card_line", "a" * 100), ("analysis.summary", "a " * 70),
        ])
        self.assert_caught([
            ("analysis.headline", "a" * 90, "analysis.headline: is too long: 90 characters"),
            ("analysis.card_line", "a" * 120, "is too long"),
            ("analysis.summary", "a " * 80, "is too long: 80 words"),
            ("reported.design.short", "a" * 50, "is too long"),
            ("reported.measured.text", "a" * 501, "is too long"),
            ("reported.conflicts.text", "a" * 901, "is too long"),
        ])

    def test_text_copied_from_the_paper(self):
        copied = TEXT[TEXT.index("They did"):TEXT.index(" (95%")]
        self.assert_caught([("reported.measured.text", copied, "reported.measured.text: copies")])

    def test_contradictions(self):
        self.assert_caught([
            ("analysis.existing_research", {**COMPARED, "sources": []}, "sources: can't be empty"),
            ("analysis.existing_research", {**COMPARED, "agreement": None}, "agreement: can't be empty"),
            ("analysis.existing_research", {**COMPARED, "sources": [{"title": "Older"}]}, "needs a pmid or a doi"),
            ("analysis.existing_research", {**COMPARED, "sources": [{"title": "Older", "doi": "doi.org/10.1/x"}]}, "should look like"),
            ("analysis.existing_research", {**COMPARED, "sources": [{"title": "Older", "pmid": "PMID 9"}]}, "should look like"),
            ("analysis.existing_research", {**COMPARED, "state": "no_match"}, "can't say anything about other research"),
            ("analysis.summary", "This fits with most earlier studies.", "compares the paper with other research"),
            ("status", {"state": "retracted", "changed": None, "note": "Bad data."}, "status.changed: can't be null"),
            ("status", {"state": "corrected", "changed": "2026-12-20", "note": None}, "status.note: can't be null"),
            ("status.note", "Fine.", "must be null while the paper is active"),
            ("updated", "2026-12-23", "updated: is before `added`"),
            ("analysis.result_type", "effect_found", "is effect_found, but the first result"),
            ("analysis.result_type", "no_effect_found", "is no_effect_found, but the first result"),
            ("reported.results.0.difference", "clear", "is inconclusive, but the first result"),
            ("reported.results.0.groups.1.label", "sets of  10", "has 'sets of 10' more than once"),
            ("categories", ["cardio", "cardio"], "more than once"),
            ("analysis.weight.factors.1.factor", "design", "more than once"),
            ("reported.people.short", "120 people", "count: is a different number"),
            ("made_by.model", None, "made_by: needs a model"),
            ("reported.question", {"text": None, "missing": "not_reported"}, "question.text: is missing, but every paper"),
        ])
        self.assert_fine([("analysis.existing_research", COMPARED)])

    def test_scores(self):
        self.assert_caught([
            ("analysis.weight.main_reason", "Strong design, 10/10.", "gives a score"),
            ("analysis.weight.factors.0.text", "Ten out of ten.", "gives a score"),
            ("analysis.weight.main_reason", "Credibility: 15%.", "gives a score"),
            ("analysis.takeaway.text", "This study earns 2 stars.", "gives a score"),
            ("analysis.summary", "The evidence gets a score of 20.", "gives a score"),
        ])
        self.assert_fine([("analysis.weight.main_caveat", "Only 10 out of 14 men lifted.")])

    def test_results_without_any_figure(self):
        words = {"outcome": "Kidney function", "unit": None, "groups": [], "difference": "inconclusive", "text": "The gap was close to zero."}
        self.assert_caught([("reported.results", [words, words], "has no figures at all")])
        abstract = {**change("reported.results", [words, words]), "basis": "abstract"}
        self.assertNotIn("has no figures at all", "\n".join(check_format(abstract)))
        self.assert_fine([("reported.results", REPORT["reported"]["results"] + [words]), ("reported.results", [])])

    def test_an_abstract_is_not_enough_for_the_best_rating(self):
        report = change("analysis.weight.rating", "more_persuasive")
        self.assertEqual(check_format(report), [])
        self.assertIn('analysis.weight.rating: is too high when only the abstract was read. "limited" is the most',
                      check_format({**report, "basis": "abstract"}))

    def test_advice_does_not_stop_a_report(self):
        for where, value, expected in [
                ("analysis.summary", "Monozygotic twins lifted.", 'analysis.summary: "Monozygotic" is a lab word. Say it in plain words, such as "identical"'),
                ("analysis.summary", "The study lacked power.", '"lacked power" is a lab word'),
                ("analysis.card_line", "All ranges crossed zero.", '"crossed zero" is statistics language'),
                ("analysis.headline", "Sets of 10 and 20 gave similar results", '"similar" sounds as if'),
                ("analysis.headline", "No clear difference between sets of 10 and 20", '"No clear difference" sounds as if'),
                ("analysis.takeaway.text", "Lifting preserved lean mass.", '"preserved" is only right'),
                ("analysis.summary", "One group got stronger; the other did not.", '"did not" is only right'),
                ("analysis.card_line", "Only the group with creatine got stronger.", '"Only the group with creatine got" is only right'),
                ("analysis.takeaway.text", "Strength rose only with creatine.", '"rose only" is only right')]:
            with self.subTest(value=value):
                report = change(where, value)
                self.assertEqual(check(report), [])
                lines = advice(report, PAPER)
                self.assertTrue(len(lines) == 1 and expected in lines[0], lines)
        self.assertEqual(advice(REPORT, PAPER), [])
        self.assertEqual(advice(change("analysis.summary", "They gained more than people who did not. It didn't test women."), PAPER), [])

    def test_advice_about_the_names_of_muscles(self):
        for words, plain in (("Vastus lateralis thickness.", "outer quad"), ("The biceps femoris grew.", "hamstring"),
                             ("Maximal voluntary contraction.", "static, lifting or lowering strength")):
            self.assertIn(f'such as "{plain}"', advice(change("reported.measured.text", words), PAPER)[0])
        self.assertEqual(advice(change("reported.measured.text", "The outer quad (vastus lateralis) and the biceps."), PAPER), [])

    def test_advice_names_every_place_once(self):
        report = change("reported.measured.text", "Honoraria.", change("reported.question.text", "Honoraria?"))
        self.assertEqual(advice(report, PAPER), [
            'reported.question.text, reported.measured.text: "Honoraria" is a lab word. Say it in plain words, such as "speaker fees"'])

    def test_advice_about_an_abstract(self):
        report = change("reported.limitations.items", ["The abstract leaves out their age."], change("analysis.weight.main_caveat", "Funding was not reported."))
        self.assertEqual(advice(report, PAPER), [])
        lines = advice({**report, "basis": "abstract"}, PAPER)
        self.assertIn('analysis.weight.main_caveat: "not reported" holds a gap in the abstract against the study', "\n".join(lines))
        self.assertIn('reported.limitations.items[0]: "abstract" is about what we could read', "\n".join(lines))
        for gap in ("No funding is stated.", "No specific study length reported.", "It did not mention who paid."):
            self.assertIn("holds a gap in the abstract", advice({**change("analysis.weight.main_caveat", gap), "basis": "abstract"}, PAPER)[0])
        for words in ("Only abstract data; methods are missing.", "Single trial reported only as an abstract.", "Abstract only."):
            self.assertIn("is about what we could read", advice({**change("analysis.weight.main_caveat", words), "basis": "abstract"}, PAPER)[0])
        for words in ("The abstract doesn't say who paid, only that it was not reported.", "The abstract only gives their age."):
            self.assertEqual(advice({**change("analysis.weight.factors.0.text", words), "basis": "abstract"}, PAPER), [])
        for words, lines in (("The abstract gives no figures.", 1), ("Only six studies were included.", 0)):
            self.assertEqual(len(advice({**change("analysis.weight.main_caveat", words), "basis": "abstract"}, PAPER)), lines, words)

    def test_advice_about_similar_results(self):
        unsure = change("reported.results.0.difference", "inconclusive", change("analysis.result_type", "inconclusive"))
        for words, lines in (("Both gave similar strength gains.", 1), ("Neither was clearly better.", 0), ("They did a similar number of sets.", 0)):
            found = [line for line in advice(change("analysis.takeaway.text", words, unsure), PAPER) if "no clear gap" in line]
            self.assertEqual(len(found), lines, words)

    def test_advice_about_terms_that_are_not_explained(self):
        for words, lines in (("They lost less speed, so velocity loss was low.", 1), ("Velocity loss (how much the bar slows in a set) was 20%.", 0),
                             ("Volume load mattered most.", 1), ("Volume load mattered more than rep range, rest and load.", 1), ("Volume load (sets x reps x weight) mattered most.", 0),
                             ("IL-6 fell.", 1), ("IL-6, a marker of inflammation, fell.", 0), ("The effect size favored sets of 10.", 1)):
            self.assertEqual(len(advice(change("analysis.summary", words), PAPER)), lines, words)

    def test_advice_about_results_that_are_missing(self):
        empty = change("reported.results", [])
        self.assertIn("reported.results: is empty", "\n".join(advice(empty, PAPER, "Muscle grew more (P = 0.002).")))
        for report, text in ((empty, "Six studies were included."), (REPORT, "Muscle grew more (P = 0.002).")):
            self.assertNotIn("is empty", "\n".join(advice(report, PAPER, text)))

    def test_advice_about_initials(self):
        for words, lines in (("D.J.G. received speaker fees.", 1), ("P. G. F. had a role in the U.K.", 1), ("The U.S. government paid for it.", 0)):
            self.assertEqual(len(advice(change("reported.conflicts.text", words), PAPER)), lines, words)

    def test_advice_about_guesses(self):
        report = change("reported.measured.text", "Lean mass, likely with a DXA scan.")
        self.assertEqual(advice(report, PAPER), ['reported.measured.text: "likely" sounds like a guess. Leave out what the text doesn\'t say'])
        for where, words in (("reported.measured.text", "Who was more likely to stop."), ("analysis.summary", "The gap is probably chance.")):
            self.assertEqual(advice(change(where, words), PAPER), [])

    def test_advice_about_gaps_in_points(self):
        report = change("reported.results.0.unit", "points")
        for words, source, lines in [
            ("They improved 22.1 points more.", "A large improvement in quality of life.", 1),
            ("They improved 22.1 points more, on a scale of 0 to 100.", "Pain on a scale of 0 to 100.", 0),
            ("They improved 22.1 points more. The authors call that large.", "A large improvement in quality of life.", 0),
            ("They improved 22.1 points more.", "Quality of life improved.", 0),
        ]:
            found = [line for line in advice(change("reported.results.0.text", words, report), PAPER, source) if "in points" in line]
            self.assertEqual(len(found), lines, words)

    def test_advice_about_the_sessions_of_a_crossover(self):
        crossover = change("reported.design.text", "A crossover: everyone lifted with caffeine and with a placebo.")
        for words, lines in [
            ("It was a small single-session study.", 1), ("Only one acute session was tested.", 1),
            ("They did one session of each.", 0), ("They did one session with each drink.", 0), ("They came in twice.", 0),
        ]:
            self.assertEqual(len(advice(change("analysis.takeaway.text", words, crossover), PAPER)), lines, words)
            self.assertEqual(advice(change("analysis.takeaway.text", words), PAPER), [], words)

    def test_advice_about_links_and_causes(self):
        report = change("analysis.summary", "More protein leads to worse sleep.")
        self.assertEqual(advice(report, PAPER), [])
        self.assertIn('"leads to" claims a cause', advice(report, {**PAPER, "study_design": {"type": "cohort"}})[0])
        for words, lines in (("More protein was linked to worse sleep.", 1), ("More protein was linked to worse sleep. That can't show the cause.", 0)):
            self.assertEqual(len(advice(change("analysis.summary", words), PAPER)), lines)

    def test_advice_about_a_group_that_did_not_train(self):
        for compared, summary, lines in (
                ("Two groups lifted. A control group kept its usual habits.", "Everyone got stronger.", 1),
                ("Two groups lifted. A control group kept its usual habits.", "Neither got stronger than the control group.", 0),
                ("One group lifted, the other kept its usual habits.", "The lifters got stronger.", 0)):
            report = change("analysis.summary", summary, change("reported.compared.text", compared))
            self.assertEqual(len(advice(report, PAPER)), lines, summary)

    def test_advice_about_a_stretched_position(self):
        for title, summary, lines in (
            ("Range of Motion During Long Muscle-Length Curls", "Both groups gained. The larger range gained more.", 1),
            ("Range of Motion During Long Muscle-Length Curls", "Both groups lowered the weight near the stretched end.", 0),
            ("Range of Motion During Curls", "Both groups gained. The larger range gained more.", 0),
        ):
            report = change("analysis.summary", summary)
            self.assertEqual(sum("stretched position" in line for line in advice(report, {**PAPER, "title": title})), lines, title)

    def test_advice_about_a_gap_told_as_a_loss(self):
        for words, lines in (
                ("Heavy beat no training by 0.63 kg and light by 1.12 kg. Light fell by 0.49 kg.", 1),
                ("Heavy beat no training by 0.63 kg and light by 1.12 kg; light changed by -0.49 kg.", 1),
                ("Heavy beat no training by 0.63 kg and light by 1.12 kg, while light's own change was -0.49 kg.", 1),
                ("Heavy gained 0.63 kg more than no training, and 1.12 kg more than light; light decreased by 0.49 kg, a small loss.", 1),
                ("Heavy lost 3.57 kg and light 4.67 kg, so heavy lost 1.1 kg less.", 0),
                ("Light lost 4.67 kg, 1.1 kg more than heavy, which lost 3.57 kg.", 0),
                ("Heavy gained 0.63 kg. Light lost 0.49 kg.", 0),
                ("With 12 people doing 8 reps, light lost 4 kg.", 0)):
            report = change("reported.results", [{**REPORT["reported"]["results"][0], "text": words}])
            self.assertEqual(sum("minus" in line for line in advice(report, PAPER)), lines, words)

    def test_a_gap_told_as_a_loss_stops_a_report_on_an_abstract(self):
        gaps = {**REPORT["reported"]["results"][0], "text": "Heavy beat no training by 0.63 kg and light by 1.12 kg."}
        for summary, lines in (("The light group's change was -0.49 kg.", 1), ("The light group ended 0.49 kg behind no training.", 0),
                               ("Light fell by 0.49 kg and the test group did not differ from no training.", 1), ("The light group's one-rep max fell.", 1),
                               ("The light group fell behind no training.", 0), ("Heavy gained the most.", 0)):
            report = change("analysis.summary", summary, change("reported.results", [gaps]))
            for basis, stopped in (("abstract", lines), ("full_text", 0)):
                found = check({**report, "basis": basis}, source={"text": SOURCE["text"] + " Light decreased (-0.49 kg).", "licence": None, "basis": basis})
                self.assertEqual(sum("This group may have gained too" in line for line in found), stopped, (summary, basis))
        found = check({**change("analysis.summary", "The light group's one-rep max fell."), "basis": "abstract"}, source={**SOURCE, "basis": "abstract"})
        self.assertNotIn("This group may have gained too", "\n".join(found))

    def test_every_problem_is_listed(self):
        report = change("analysis.headline", "See www.example.com, up 99 kg \u2014 wow")
        report["categories"] = ["strength"]
        self.assertEqual([problem.split(":")[0] for problem in check(report)], ["categories[0]"] + ["analysis.headline"] * 3)

    def test_junk_gives_problems_and_never_a_crash(self):
        def places(value, path=""):
            pairs = value.items() if isinstance(value, dict) else enumerate(value) if isinstance(value, list) else ()
            for key, inner in pairs:
                yield f"{path}{key}"
                yield from places(inner, f"{path}{key}.")

        for value in (None, True, 10**5000, float("inf"), "\ud800", [None], {"x": {}}):
            self.assertTrue(check(value))
            self.assertTrue(check(REPORT, value))
            self.assertTrue(check(REPORT, source=value))
            self.assertTrue(check(REPORT, source={"basis": value, "licence": value, "text": value}))
            for where in places(REPORT):
                check(change(where, value))
            for name in PAPER:
                check(REPORT, {**PAPER, name: value})

    def test_command_line(self):
        with tempfile.TemporaryDirectory() as folder:
            report, papers, text = (Path(folder) / name for name in ("report.json", "papers.json", "text.txt"))
            papers.write_text(json.dumps([PAPER]), encoding="utf-8")
            text.write_text(TEXT, encoding="utf-8")
            options = ["--papers", papers, "--text", text, "--basis", "full_text", "--licence", "CC BY 4.0"]

            def run(content, *more):
                report.write_text(content, encoding="utf-8")
                done = subprocess.run([sys.executable, PIPELINE / "check_report.py", report, *more],
                                      capture_output=True, text=True)
                return done.returncode, done.stdout + done.stderr

            self.assertEqual(run(json.dumps(REPORT), *options), (0, "report.json: no problems\n"))
            code, output = run(json.dumps(change("reported.people.count", 15)), *options)
            self.assertEqual(code, 1)
            self.assertIn("reported.people.count: 15 is", output)
            self.assertIn("only the format was checked", run(json.dumps(REPORT))[1])
            code, output = run('{"id": ')
            self.assertEqual((code, "Traceback" in output), (1, False))
            self.assertIn("Can't check", output)


if __name__ == "__main__":
    unittest.main()
