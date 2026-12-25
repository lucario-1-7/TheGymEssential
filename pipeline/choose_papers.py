"""
Decides which papers are worth a report: what to search for, what counts as
relevant, and which papers come first.

The rules read the title and abstract. They never look at what a study found.
Ranking by how positive or surprising a result is would hide the studies that
found no effect. The points are only for choosing and never appear in a report.
"""

import re

PER_DAY = 3
WAIT_DAYS = 5   # a paper that misses the top 3 competes again for this long
GOOD_ENOUGH = 8
QUIET_DAY = 7    # enough for the best paper of a day that has nothing better


# ---- What to search for ----

def _any(*phrases):
    return "(" + " OR ".join(f'"{p}"[tiab]' for p in phrases) + ")"


LIFTING = _any(
    "resistance training", "strength training", "resistance exercise", "strength exercise", "weight training",
    "weightlifting", "weight lifting", "powerlifting", "powerlifters", "bodybuilding", "bodybuilders",
    "resistance-trained", "strength-trained", "bench press", "back squat", "deadlift", "leg press", "hip thrust",
    "biceps curl", "blood flow restriction", "eccentric training", "eccentric exercise", "velocity-based training",
    "one-repetition maximum", "1RM", "repetitions in reserve")
EXERCISERS = _any(
    "exercise training", "resistance training", "strength training", "resistance exercise", "exercise performance",
    "trained men", "trained women", "trained individuals", "resistance-trained", "athletes", "physically active",
    "recreationally active")

SEARCHES = {
    "resistance_training": LIFTING,
    "hypertrophy": _any(
        "muscle hypertrophy", "muscular hypertrophy", "skeletal muscle hypertrophy", "muscle growth", "muscle thickness",
        "muscle protein synthesis", "fat-free mass", "lean mass", "lean body mass", "muscle mass",
    ) + " AND " + EXERCISERS,
    "nutrition": _any(
        "protein intake", "protein supplementation", "dietary protein", "whey", "leucine", "energy deficit", "energy surplus",
        "caloric restriction", "calorie restriction", "time-restricted eating", "intermittent fasting", "carbohydrate intake",
        "energy availability", "body recomposition", "creatine", "caffeine", "beta-alanine", "citrulline", "nitrate",
        "beetroot", "sodium bicarbonate", "omega-3", "vitamin D", "ashwagandha", "pre-workout", "ergogenic",
        "supplementation", "testosterone", "anabolic steroids", "anabolic-androgenic steroids",
    ) + " AND " + EXERCISERS,
    "recovery": _any(
        "sleep", "muscle damage", "muscle soreness", "cold water immersion", "massage", "foam rolling", "deload",
        "detraining", "overtraining", "fatigue", "exercise recovery", "post-exercise recovery",
    ) + " AND " + EXERCISERS,
    "cardio": _any(
        "endurance training", "aerobic training", "interval training", "concurrent training", "running economy",
    ) + " AND " + _any(
        "VO2max", "maximal oxygen uptake", "cardiorespiratory fitness", "strength", "body composition", "performance"),
    "sports_performance": _any(
        "countermovement jump", "vertical jump", "sprint performance", "plyometric training", "rate of force development",
        "warm-up", "static stretching", "stretching exercise", "flexibility training", "post-activation performance enhancement",
    ) + " AND " + _any("exercise", "training", "athletes", "strength"),
    "injury": _any(
        "injury prevention", "injury risk", "injuries",
    ) + " AND " + _any("resistance training", "strength training", "weightlifting", "powerlifting", "lifters", "bodybuilders"),
    "physiology": _any(
        "menstrual cycle", "oral contraceptives", "sex differences", "electromyography", "muscle activation", "muscle architecture",
        "muscle fibre", "muscle fiber",
    ) + " AND " + EXERCISERS,
    "long_term_health": _any(
        "muscle-strengthening", "resistance training", "strength training", "daily steps", "step count",
    ) + " AND " + _any("mortality", "longevity", "life expectancy"),
}
SEARCHES = {name: f"({query}) AND english[la]" for name, query in SEARCHES.items()}


# ---- What counts as relevant ----

def _words(*stems):
    """Matches any of these at the start of a word. "ski$" matches only the whole word."""
    return re.compile(r"\b(" + "|".join(s[:-1] + r"\b" if s.endswith("$") else s for s in stems) + ")", re.I)


LIFT = _words(
    r"(resistance|strength|weight|power)[- ]?(and conditioning )?(train|exercis)", "resistance[- ]based", "weight ?lift",
    "powerlift", "bodybuild", "lifters", "hypertroph", "muscle (growth|thickness|size|mass|protein)", "muscular (strength|adaptation)",
    "maximal strength", "squat", "deadlift", "bench[- ]press", "leg press", "leg curl", "hip thrust", "pull-?ups?$", "push-?ups?$", "(lat )?pull-?downs?$",
    "chest press", "overhead press", "snatch", "lateral raise", "calf raise", "lunges?$", "repetitions",
    "interset", "inter-set", "set[- ](volume|structure|termination)", "to failure", "1-?rm$", "one-repetition", "eccentric (train|exercis|resist)",
    "velocity[- ](based|loss)", "blood[- ]flow restrict", "free weights", "knee extension", "elbow flex", "curls?$", "progressive overload")
USEFUL = _words(  # what people who lift also want to know about
    "protein", "creatine", "caffeine", "supplement", "ergogenic", "nutrition", "diet", "fasting", "energy (deficit|availability|intake)",
    "sleep", "recovery", "soreness", "doms$", "detraining", "deload", "concurrent", "menstrual", "contracepti", "fatigue")
GROWTH = _words("hypertroph", r"muscle (growth|thickness|size|mass|volume|cross-sectional|protein synth)", "myofibrillar",
                r"lean (body |muscle |tissue )?mass", r"fat-?free mass", "muscularity", "body recomposition")
FITNESS = _words(
    "exercis", "training", "trained", "workout", "athlet", "sports?$", "physically active", "fitness", "strength", "sprint", "jump",
    "runn(ers?|ing)", "endurance", "aerobic", "plyometric", "stretching", "warm-?up", "body composition", "ergogenic", "daily steps", "step count")

# Checked against the title, unless noted.
ILLNESS = _words(
    "patient(?!-reported)", "cancer", "chemo", "oncolog", "tumou?r", "diabet", "heart (failure|disease)", "cardiac", "cardiomyo", "coronary",
    "cardiovascular disease", "cardiometabolic disease", "hypertensi(on|ve)$", "stroke", "parkinson", "alzheimer", "dementia", "cognitive (impair|declin|frail)",
    "(multiple |systemic |lateral )sclerosis", "palsy", "spinal cord", "copd$", "pulmonary", "asthma", "kidney", "renal", "dialysis",
    "liver", "hepat", "steato", "cirrho", "hiv$", "immunodefic", "infect", "covid", "surg", "postoperat", "arthroplast", "arthrit",
    "osteoarthr", "osteopor", "fibromyalg", "syndrome", "pcos$", "depressi", "schizo", "psychiat", "autis", "adhd$", "congenital", "fontan",
    "disabilit", "fibrosis", "sarcopeni", "dynapeni", "cachexi", "pregnan", "postpartum", "infertil", "insomnia", "apn(o)?ea", "glp-1",
    "incretin", "semaglutide", "tirzepatide", "obes", "overweight", "bariatric", "disease", "disorder", "institutionali", "hospital",
    "clinical population", "myopath", "dystroph", "neuropath", "transplant", "survivor", "critically ill", "frail", "dysphag", "swallow",
    "inspiratory", "expiratory", "pelvic floor", "osteopath", "amput", "metabolic(ally)? (unhealthy|health)")
YOUNG = _words("child", "paediat", "pediat", "school", "adolescen", "youth", "infant", "boys$", "girls$", r"u-?1\d$", "academy", "puber", "young (soccer|football|basketball|volleyball|handball|tennis)")
OLDER = _words("older", "elder", "aged$", "ag(e)?ing", "postmenopaus", "geriatr", "midlife", "middle-aged", "age-related", "masters athlet")
HURT = _words("injur", "rehab", "pain", "tendin", "tendon", "ligament", "acl$", "physiotherap", "physical therap", "concussion", "sprain",
              "instability", "return to (play|sport)", "impingement", "patellofemoral", "acupunct", "scapular dyskin", "posture")
PREVENTION = _words("prevent", "injury (risk|rate|incidence|epidemiolog|profile)", "injuries (in|among)")
ONE_SPORT = _words(
    "football", "soccer", "basketball", "volleyball", "handball", "rugby", "tennis", "badminton", "swim", "box(er|ing)", "judo", "taekwondo",
    "muay", "wrestl", "karate", "martial", "jiu", "hockey", "baseball", "softball", "cricket", "row(er|ing)", "cycl(ist|ing)", "marathon",
    "triathl", "climb", "ski(ing|er)?s?$", "luge", "gymnast", "danc(e|er|ing)", "referee", "team[- ]sport", "court", "military", "army", "soldier",
    "tactical", "firefight", "police", "fencing", "fencers", "golf", "futsal", "padel", "surf(er|ing)", "lacrosse", "kayak", "canoe", "sailing",
    "equestrian", "track and field", "javelin", "throwers", "pilots", "sprinters", "skat(er|ing)", "combat sport", "para[- ]", "paralymp",
    "wheelchair", "esport")
# How something is measured, rather than how to train.
MEASURING = _words("reliability", "validity", "validat", "agreement between", "machine learning", "deep learning", "neural network", "algorithm",
                   "wearable", "smartwatch", "imu", "inertial", "sensor", "questionnaire", "psychometric", "prediction (model|equation)", "smartphone",
                   "repeatability", "test-retest", "reference values", "normative", "methodolog", "dynamometer", "force plate", "artificial intelligence",
                   "computer vision", "markerless")
NOT_TRAINING = _words("oral health", "dental", "psycholog", "qualitative", "perceptions", "coach", "lived experience", "attitudes", "knowledge",
                      "injectable", "doping", "anti-doping", "formulation", "economic", "policy", "curriculum", "genotype", "polymorphism", "gravity toleran",
                      "eating disorder", "social media", "horse", "equine", "neck flexor", "geniohyoid", "diaphragm", "tongue", "masticat", "mouthguard", "biological passport")
STEROIDS = _words("anabolic", "testosterone", "sarms$", "steroid")
HEALTH = _words("mortality", "longevity", "life ?span", "life expectancy")

UNUSABLE = {
    "protocol": "a plan for a study, without results",
    "case_report": "about one or a few people",
    "animal_or_lab": "animals or lab work",
}


def why_not(paper):
    """The reason a paper isn't for this app, or None if it is."""
    title, text = paper["title"], f"{paper['title']} {paper['abstract']}"
    design = paper["study_design"]["type"]
    if paper["is_notice"]:
        return "a correction or retraction notice"
    if any(notice["type"] == "retraction" for notice in paper["notices"]):
        return "retracted"
    if not paper["abstract"]:
        return "no abstract"
    if design in UNUSABLE:
        return UNUSABLE[design]

    lifting = LIFT.search(title)
    if not lifting and not FITNESS.search(title) and not (GROWTH.search(title) and FITNESS.search(text)):
        return "not about training"
    if ILLNESS.search(title):
        return "about an illness, obesity or a treatment"
    if YOUNG.search(title):
        return "about children or teenagers"
    if NOT_TRAINING.search(title) and not STEROIDS.search(title):
        return "not about training"
    if MEASURING.search(title):
        return "about a way of measuring"
    if OLDER.search(title) and not lifting and not GROWTH.search(title):
        return "about older adults, not lifting"
    if HURT.search(title) and not (LIFT.search(text) and PREVENTION.search(title)):
        return "about treating an injury"
    if ONE_SPORT.search(title) and not lifting:
        return "about one sport"
    return None


# ---- Which come first ----

DESIGN_POINTS = {
    "meta_analysis": 4, "randomized_trial": 4, "systematic_review": 3, "non_randomized_trial": 2, "cohort": 2,
    "cross_sectional": 1, "narrative_review": 1, "other": 0, None: 1,
}
LIFTERS = _words("(resistance|strength|well|weight)[- ]trained", "trained (men|women|males|females|individuals|participants|lifters|adults|subjects|populations)",
                 "bodybuilders", "powerlifters", "weightlifters", "lifters", r"training experience")
WEEKS = re.compile(r"\b(\d+|two|three|four|five|six|seven|eight|nine|ten|twelve|sixteen)[- ](week|month)s?\b", re.I)
ACUTE = _words("acute", "immediate", "single[- ](session|bout)", "post-?activation", "conditioning activity", "priming", "warm-?up")
# Results or settings that say little about muscle, strength or how to train.
ASIDE = _words("blood pressure", "hypotens", "antihypertens", "pressor", "vascular", "flow-mediated", "arterial", "brain", "cognit", "anxiety",
               "mental", "balance", "mobility", "virtual reality", "telomere", "inflammat", "immun", "proteom", "metabolom", "hypoxi", "altitude", "heat",
               "gut", "microbio", "photobiomod", "cholesterol", "agility", "ballistic", "orthosis")


def points(paper):
    """What a paper scores, by reason. The order of importance: what it is about, how it was
    done, and how much its participants are like people who lift."""
    title, text = paper["title"], f"{paper['title']} {paper['abstract']}"
    lifting, growth = LIFT.search(title), GROWTH.search(title)
    if growth and LIFT.search(text):
        topic = 6
    elif lifting and GROWTH.search(text):
        topic = 5
    elif lifting:
        topic = 4
    elif LIFT.search(text) or USEFUL.search(title) or STEROIDS.search(title):
        topic = 3
    elif HEALTH.search(title):
        topic = 2
    else:
        topic = 1

    design = paper["study_design"]["type"]
    score = {"topic": topic, "design": DESIGN_POINTS.get(design, 1), "people": 2 if LIFTERS.search(text) else 0}
    # A training study shows what happens over weeks. One session only hints at it.
    if ACUTE.search(title):
        score["length"] = -2
    elif design in ("meta_analysis", "systematic_review"):
        score["length"] = 1
    elif WEEKS.search(title) or "trial" in (design or "") and WEEKS.search(paper["abstract"]):
        score["length"] = 2 if design is None else 1  # weeks in the title of an unlabelled paper mean it is a trial
    if ASIDE.search(title):
        score["aside"] = -2
    if ONE_SPORT.search(title):
        score["one sport"] = -2
    if OLDER.search(title):
        score["older adults"] = -2
    return score


def rank(papers, least=GOOD_ENOUGH):
    """The relevant papers with enough points, best first. When points are equal, the subject decides,
    then the newest, then the ID, so that the order is always the same."""
    good = []
    for paper in papers:
        if why_not(paper) is None:
            score = points(paper)
            if sum(score.values()) >= least:
                good.append((sum(score.values()), score["topic"], paper["pubmed_added"] or "", paper["pmid"], paper))
    return [entry[-1] for entry in sorted(good, key=lambda entry: entry[:-1], reverse=True)]


def pick(papers, limit=PER_DAY):
    """Today's papers, out of the new ones and the ones still waiting. The limit is lower when some
    of today's were already done."""
    if limit < PER_DAY:
        return rank(papers)[:limit]
    return rank(papers)[:PER_DAY] or rank(papers, QUIET_DAY)[:1]
