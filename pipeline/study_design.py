"""
Works out what kind of study a paper is.

PubMed's own label is used when it has a specific one. About half of new papers
don't, so the design is read from the title and abstract instead. A wrong design
would move a paper up or down the ranking, so anything uncertain stays unknown.
"""

import re

# First match wins, because a paper can carry several labels.
PUBMED_TYPES = [
    ("Clinical Trial Protocol", "protocol"),
    ("Meta-Analysis", "meta_analysis"),
    ("Network Meta-Analysis", "meta_analysis"),
    ("Scoping Review", "other"),
    ("Systematic Review", "systematic_review"),
    ("Randomized Controlled Trial", "randomized_trial"),
    ("Case Reports", "case_report"),
    ("Practice Guideline", "other"),
    ("Guideline", "other"),
    ("Editorial", "other"),
    ("Letter", "other"),
    ("Comment", "other"),
    ("Review", "narrative_review"),
]

THIS = r"\b(this|the present|the current|our|we (conducted|performed|undertook|carried out) an?) ([\w-]+ ){0,4}"
SCOPING = r"scoping review"
META = r"meta-?analy(sis|tic)|meta-?regression"
SYSTEMATIC = r"(systematic|umbrella) ([\w-]+ )?review"
NARRATIVE = r"(narrative|mini|critical|literature|state-of-the-art)[- ]review"
CASE = r"\bcase (report|series)\b|\ban? \d+[- ]year[- ]old ([\w-]+ ){0,3}(man|woman|male|female|boy|girl|patient|athlete)\b"
NOT_RANDOM = (r"\b(non|not|quasi)random(?![^.;]{0,40}\b(trials|studies)\b)|\bquasi-?experimental\b(?! (trials|studies))"
              r"|\b(single|one)-(arm|group)\b")
VISITS = r"(conditions|sessions|trials|visits|days|treatments|interventions|protocols)\b"
# Singular on purpose: "a randomized trial" is this paper, "randomized trials" are other people's.
RANDOM = (r"\brandomi[sz]ed\b[^.;]{0,80}\b(trial|study|design|experiment)\b"
          r"|\brandomly (and [\w-]+ )?(assigned|allocated|divided|split|distributed)\b|\b(assigned|allocated|divided) randomly\b"
          r"|\b(was|were) randomi[sz]ed\b|\brandomi[sz]ed (to|into)\b"
          r"|\b" + VISITS + r"[^.;]{0,40}\brandom(i[sz]ed)? (and [\w-]+ )?order\b"
          r"|\brandomly ordered ([\w-]+ ){0,3}" + VISITS)
CROSS_SECTIONAL = r"\bcross-?sectional ([\w-]+ ){0,3}(study|survey|analysis|design|data)\b"
COHORT = r"\bcohort (study|analysis)\b|\b(prospective|retrospective|nationwide|population-based) ([\w-]+ ){0,3}cohort\b"
ANIMALS = r"\b(rats?|mice|mouse|murine|rodents?|zebrafish|drosophila|rabbits?|pigs?|horses?|dogs?|in vitro|c2c12|myotubes?)\b"

# Checked in this order. A title names the paper's own design, so it is tried
# first and with looser rules.
TITLE_RULES = [
    ("protocol", r"\b(study|trial|review) protocol\b|(^|[:.?] ?| - )(an? )?protocol\b|\bdesign and (methods|rationale)\b|\brationale and (study )?design\b"),
    ("other", SCOPING),
    ("meta_analysis", META),
    ("systematic_review", SYSTEMATIC),
    ("case_report", CASE),
    ("narrative_review", NARRATIVE),
    ("other", r"\bposition (statement|stand)\b|\bconsensus statement\b|\bdelphi\b|\bqualitative\b|\bmendelian random"),
    ("animal_or_lab", ANIMALS),
    ("non_randomized_trial", NOT_RANDOM),
    ("randomized_trial", RANDOM),
    ("cross_sectional", CROSS_SECTIONAL),
    ("cohort", COHORT),
]
# Abstracts also describe other people's studies, so reviews must say "this review".
ABSTRACT_RULES = [
    ("protocol", r"\b(participants|patients|adults|people|children|individuals|women|men) will (be|undergo|receive|perform|complete)\b"),
    ("other", THIS + SCOPING),
    ("meta_analysis", THIS + f"({META})"),
    ("systematic_review", THIS + SYSTEMATIC),
    ("narrative_review", THIS + NARRATIVE),
    ("other", r"\bqualitative study\b"),
    ("case_report", CASE),
    ("animal_or_lab", r"\b(wistar|sprague|c57bl|balb/?c)|\b(rats|mice) (were|underwent)\b"),
    ("non_randomized_trial", NOT_RANDOM),
    ("randomized_trial", RANDOM),
    ("cross_sectional", CROSS_SECTIONAL),
    ("cohort", COHORT),
]

# Sentences about other research, or about a trial this paper only took its data from.
OTHER_WORK = (r"\b(previous|prior|earlier|existing|recent|future|further|larger|additional|definitive) ([\w-]+ ){0,4}(trials?|stud(y|ies)|research|evidence)\b"
              r"|\b(needed|warranted)\b"
              r"|\bfrom (an?|the|our) ([\w-]+ ){0,4}randomi[sz]ed\b")


def _clean(text):
    text = re.sub(r"[\u2010-\u2015]", "-", text.lower())
    text = re.sub(r"\s+", " ", text)
    # Join the word that reverses the meaning, so "non-randomized" can't match "randomized".
    return re.sub(r"\b(non|not|quasi)[- ]random", r"\1random", text)


def _match(rules, sentences):
    for design, pattern in rules:
        if any(re.search(pattern, s) for s in sentences):
            return design
    return None


def study_design(pub_types, title, abstract):
    """Return the design, where it came from, and whether a trial says it is a crossover."""
    title = _clean(title)
    sentences = [s for s in re.split(r"(?<=[.!?]) ", _clean(abstract)) if not re.search(OTHER_WORK, s)]
    read = _match(TITLE_RULES, [title]) or _match(ABSTRACT_RULES, sentences)
    # Some papers call themselves quasi-experimental and also say people were assigned at random.
    if read == "non_randomized_trial" and any(re.search(RANDOM, s) for s in [title, *sentences]):
        read = None
    design = next((design for label, design in PUBMED_TYPES if label in pub_types), None)
    source = "pubmed" if design else None

    # PubMed files many meta-analyses under "Review" or "Systematic Review", and
    # some protocols as if the trial had been run, so the text corrects those.
    is_review = design in ("narrative_review", "systematic_review")
    corrected = read == "protocol" or is_review and read in ("meta_analysis", "systematic_review", "other")
    if read and read != design and (design is None or corrected):
        design, source = read, "text"

    crossover = "trial" in (design or "") and any(re.search(r"\bcross-?over\b", s) for s in [title, *sentences])
    return {"type": design, "from": source, "crossover": crossover}
