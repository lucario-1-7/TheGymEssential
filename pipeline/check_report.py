"""
Report checker: decides whether a written report is allowed into the feed.

It compares a report with the agreed format, with PubMed's record of the paper, and with the
text the report was written from. Every problem says which field is wrong and why, so the same
messages can go back to the model for another try.

It can't tell when a real figure is attached to the wrong thing, or when a summary claims too
much. Those still need a person. `advice` lists what isn't wrong but could be better.

Usage:
    python check_report.py report.json --text paper.txt --basis full_text --licence "CC BY 4.0"
"""

import argparse
import json
import re
import sys
import unicodedata
from datetime import date
from decimal import Decimal
from pathlib import Path

HERE = Path(__file__).parent

BASES = ("full_text", "abstract", "metadata")
CATEGORIES = (
    "hypertrophy", "resistance_training", "training_variables", "nutrition", "recovery",
    "physiology", "cardio", "sports_performance", "injury",
)
FACTORS = ("design", "people", "length", "measurement", "funding")

# What a gap can say, and where a detail can come from, depending on what we had to read.
REASONS = {
    "full_text": ("not_reported", "unclear"),
    "abstract": ("not_in_abstract", "unclear"),
    "metadata": ("not_in_abstract", "unclear"),
}
FROM = {"full_text": ("full_text", "abstract"), "abstract": ("abstract",), "metadata": ("metadata",)}

# Our name for each detail of the paper, and the fetcher's.
PUBMED_FIELDS = {
    "pmid": "pmid", "title": "title", "authors": "authors", "journal": "journal",
    "published": "published", "pubmed_added": "pubmed_added", "doi": "doi", "pmcid": "pmcid",
    "pubmed_types": "publication_types",
}

# The format asks for about 70 characters, 90 characters and 60 words. These leave some room.
MAX_HEADLINE, MAX_CARD_LINE, MAX_SUMMARY_WORDS = 85, 110, 75
MAX_SHORT, MAX_TEXT = 40, 500
MAX_MONEY = 900  # for funding and conflicts, because some papers name a dozen companies
MAX_COPIED_WORDS = 20


class Check:
    """Collects the problems, and every text the reader will see, as (where, text) pairs."""

    def __init__(self, report, wording=True):
        self.problems = []
        self.wording = wording
        self.texts = []
        self.basis = text_of(dig(report, "basis"))

    def add(self, where, why):
        self.problems.append(f"{where}: {why}")


def dig(value, *path):
    """Follow a path into a report of any shape. None when it isn't there."""
    for key in path:
        try:
            value = value[key]
        except (KeyError, IndexError, TypeError):
            return None
    return value


def items_of(value):
    return value if isinstance(value, list) else []


def text_of(value):
    return value if isinstance(value, str) else ""


def show(value):
    """A short description for a message, safe for anything a model can come up with."""
    if isinstance(value, str):
        return repr(value[:200])
    names = {type(None): "null", dict: "an object", list: "a list", bool: "true or false"}
    return names.get(type(value), "a number")


# The format. Each rule is a function that looks at one value and adds what is wrong with it.

def fields(rules, optional=()):
    def rule(check, where, value):
        if not isinstance(value, dict):
            return check.add(where or "report", f"should be an object, not {show(value)}")
        prefix = f"{where}." if where else ""
        for name, inner in rules.items():
            if name in value:
                inner(check, prefix + name, value[name])
            elif name not in optional:
                check.add(prefix + name, "is missing")
        for name in value:
            if name not in rules:
                check.add(f"{prefix}{str(name)[:40]}", "is not part of the format")
    return rule


def each(inner, can_be_empty=False):
    def rule(check, where, value):
        if not isinstance(value, list):
            return check.add(where, f"should be a list, not {show(value)}")
        if not value and not can_be_empty:
            check.add(where, "is an empty list")
        for i, item in enumerate(value):
            inner(check, f"{where}[{i}]", item)
    return rule


def maybe(inner):
    return lambda check, where, value: None if value is None else inner(check, where, value)


def one_of(*allowed):
    def rule(check, where, value):
        if value not in allowed:
            check.add(where, f"is {show(value)}, but should be one of: {', '.join(allowed)}")
    return rule


def matching(pattern, example):
    def rule(check, where, value):
        if not isinstance(value, str) or not re.fullmatch(pattern, value, re.ASCII):
            check.add(where, f"is {show(value)}, but should look like {example}")
    return rule


pmid = matching(r"[1-9]\d{0,8}", "43188244")


def doi(check, where, value):
    """The app makes a link from this, so it refuses a report with a DOI that isn't one."""
    valid = (
        isinstance(value, str) and re.fullmatch(r"10\.[0-9]{4,9}(\.[0-9]+)*/\S{1,300}", value)
        and not any(unicodedata.category(c).startswith("C") for c in value) and not {".", ".."} & set(value.split("/"))
    )
    if not valid:
        check.add(where, f"is {show(value)}, but should look like 10.1186/s13102-026-02343-y")


def is_date(value):
    try:
        return date.fromisoformat(value).isoformat() == value
    except (TypeError, ValueError):
        return False


def day(check, where, value):
    if not is_date(value):
        check.add(where, f"is {show(value)}, but should be a date like 2026-12-24")


def day_or_month_or_year(check, where, value):
    """PubMed sometimes only knows the month or the year."""
    if not isinstance(value, str) or not any(is_date(value + rest) for rest in ("", "-01", "-01-01")):
        check.add(where, f"is {show(value)}, but should be a date like 2026-12-24, 2026-12 or 2026")


def true_or_false(check, where, value):
    if not isinstance(value, bool):
        check.add(where, f"should be true or false, not {show(value)}")


def is_number(value):
    # Leaves out infinity and "not a number" too. No paper prints more than 15 digits, and the app refuses them.
    return type(value) in (int, float) and abs(value) < 10**9 and len(repr(value)) <= 15


def number(check, where, value):
    if not is_number(value):
        check.add(where, f"should be a normal number, not {show(value)}")


def head_count(check, where, value):
    if type(value) is not int or not 0 < value < 10**9:
        check.add(where, f"should be a whole number above 0, not {show(value)}")


def has_words(value):
    return isinstance(value, str) and re.search(r"\w", value) is not None


def plain(check, where, value):
    """Text copied from PubMed or written by our own code. Its wording isn't ours to judge."""
    if not has_words(value):
        check.add(where, f"should be text, not {show(value)}")
    elif any(unicodedata.category(c) in ("Cc", "Cs") for c in value):
        check.add(where, "contains control characters")


def text(limit=MAX_TEXT, words=False):
    """Text written for the reader."""
    def rule(check, where, value):
        if not has_words(value):
            return check.add(where, f"should be text, not {show(value)}")
        if not check.wording:
            return
        check.texts.append((where, value))
        length = len(value.split()) if words else len(value)
        if length > limit:
            check.add(where, f"is too long: {length} {'words' if words else 'characters'}, the most is {limit}")
        for why in style_problems(value):
            check.add(where, why)
    return rule


def came_from(*also):
    def rule(check, where, value):
        one_of(*FROM.get(check.basis, BASES), *also)(check, where, value)
    return rule


def reason(check, where, value):
    allowed = REASONS.get(check.basis, ("not_in_abstract", "not_reported", "unclear"))
    if value is None:
        check.add(where, f"must say why the detail is missing: {' or '.join(allowed)}")
    else:
        one_of(*allowed)(check, where, value)


def empty(check, where, value):
    check.add(where, "must be null when the detail is missing")


NOTHING_SAID = re.compile(
    r"n/?a\b|unknown|unclear|not (?:reported|stated|mentioned|given|specified|available|provided|disclosed|applicable)", re.I)


def part(main="text", inner=text(), extra=None, origin=came_from()):
    """One field of `reported`: filled in, or a gap that says why."""
    extra = extra or {}
    filled = fields({main: inner, "from": origin, "missing": maybe(reason), **extra}, optional=["missing"])
    gap = fields({name: maybe(empty) for name in (main, "from", *extra)} | {"missing": reason}, optional=["from"])

    def rule(check, where, value):
        if not isinstance(value, dict):
            return check.add(where, f"should be an object, not {show(value)}")
        if value.get(main) is None:
            return gap(check, where, {"missing": None, **value})
        filled(check, where, value)
        if NOTHING_SAID.match(text_of(value[main])):
            check.add(f"{where}.{main}", "says that the detail is missing. Make it null and give the reason in `missing`")
        # The number of people can be missing on its own, when the paper describes them without a total.
        only_count = "count" in extra and value.get("count") is None
        if only_count and value.get("missing") is None:
            check.add(f"{where}.count", "is null, so `missing` must say why")
        if not only_count and value.get("missing") is not None:
            check.add(f"{where}.missing", "gives a reason, but nothing is missing")
    return rule


def unit(check, where, value):
    # Null for a figure that has none, such as an effect size.
    if value not in (None, "%"):
        text(MAX_SHORT)(check, where, value)


RESULT = fields({
    "outcome": text(),
    "unit": unit,
    # Empty when the paper gives only the gap between groups. The gap is then in `text`.
    "groups": each(fields({"label": text(), "value": number}), can_be_empty=True),
    "difference": one_of("clear", "no_difference", "inconclusive"),
    "text": text(),
})

FORMAT = fields({
    "id": matching(r"pubmed:[1-9]\d{0,8}", "pubmed:43188244"),
    "status": fields({
        "state": one_of("active", "corrected", "retracted"), "changed": maybe(day), "note": maybe(text()),
    }),
    "added": day,
    "updated": day,
    "basis": one_of(*BASES),
    "categories": each(one_of(*CATEGORIES)),
    "paper": fields({
        "title": plain,
        "authors": maybe(each(plain)),
        "journal": maybe(plain),
        "published": maybe(day_or_month_or_year),
        "pubmed_added": maybe(day),
        "pmid": pmid,
        "doi": maybe(doi),
        "pmcid": maybe(matching(r"PMC\d+", "PMC13866226")),
        "licence": maybe(plain),
        "pubmed_types": maybe(each(plain, can_be_empty=True)),
    }),
    "reported": fields({
        "question": part(),
        "design": part(extra={"short": text(MAX_SHORT)}),
        "people": part(extra={"short": text(MAX_SHORT), "count": maybe(head_count)}),
        "duration": part(extra={"short": text(MAX_SHORT)}),
        "compared": part(),
        "measured": part(),
        "results": each(RESULT, can_be_empty=True),
        "limitations": part("items", each(text())),
        "funding": part(inner=text(MAX_MONEY)),
        "conflicts": part(inner=text(MAX_MONEY), origin=came_from("pubmed")),
    }),
    "analysis": fields({
        "headline": text(MAX_HEADLINE),
        "card_line": text(MAX_CARD_LINE),
        "summary": text(MAX_SUMMARY_WORDS, words=True),
        "result_type": one_of("effect_found", "no_effect_found", "mixed", "inconclusive"),
        "existing_research": fields({
            "state": one_of("none_available", "no_match", "compared"),
            "agreement": maybe(one_of("supports", "conflicts", "adds_nuance", "mixed")),
            "text": maybe(text()),
            "sources": each(fields({
                "title": plain, "pmid": maybe(pmid), "doi": maybe(doi), "relation": one_of("agrees", "disagrees", "related"),
            }, optional=["pmid", "doi", "relation"]), can_be_empty=True),
        }),
        "weight": fields({
            "rating": one_of("preliminary", "limited", "more_persuasive"),
            "main_reason": text(),
            "main_caveat": text(),
            "factors": each(fields({"factor": one_of(*FACTORS), "text": text()})),
        }),
        "takeaway": fields({"text": text(), "enough_to_change_training": true_or_false}),
    }),
    "made_by": fields({
        "model": maybe(plain), "prompt_version": maybe(plain), "note": maybe(text()), "date": day,
    }, optional=["note"]),
})


# How the text may look.

NOT_ALLOWED = [(re.compile(pattern, re.I | re.M), why) for pattern, why in [
    (r"://|\bwww\.|\bdoi\s?:|\b10\.\d{4,}/|\bdot (?:com|org|net|gov)\b|\. ?(?:com|org)\b"
     r"|(?-i:[a-z]\.[a-z]{2,})", "contains a web address or DOI. The app builds the links"),
    (r"\w@\w", "contains an email address"),
    (r"\b(?:sk|gsk|hf|ghp)[-_]\w{6,}", "contains something that looks like a secret key"),
    (r"</?[a-z!]|&#?\w+;", "contains HTML. Use plain text"),
    # An underscore next to a digit is part of a grant or registration number.
    (r"[*`~]|(?<!\d)_(?!\d)|\]\(|^\s*(?:#+|>|-|\d+[.)])\s", "contains markdown or a list number. Use plain text"),
    (r"[\u2012-\u2015]|--| - ", "contains a dash. Use a comma, a full stop or brackets, and a hyphen only as in 6-8"),
    (r"[\r\n\t]", "contains a line break or tab"),
    (r"\bp ?[<>=\u2264\u2265]|\bp[ -]values?\b|\bCIs?\b|\bconfidence intervals?\b|\bsignifican(?:t|tly|ce)\b",
     "contains statistics terms. Say in plain words whether the difference was clear or could be chance"),
]]


def is_odd(char):
    """Emojis, invisible characters, and letters or digits from outside our alphabet."""
    if char.isalpha():
        return not (char < "\u0250" or "\u0370" <= char <= "\u03ff" or "\u1e00" <= char <= "\u1eff")
    kind = unicodedata.category(char)
    return (
        (kind == "So" and char != "°") or kind in ("Cf", "Cn", "Co", "Cs", "Me") or char == "\ufe0f"
        or (kind in ("Nd", "Sk") and not char.isascii())
    )


def style_problems(value):
    # Catches look-alikes too, such as full-width letters in a web address.
    simple = unicodedata.normalize("NFKC", value)
    for pattern, why in NOT_ALLOWED:
        if pattern.search(simple):
            yield why
    odd = sorted({c for c in value if is_odd(c)})
    if odd:
        codes = ", ".join(f"U+{ord(c):04X}" for c in odd[:5])
        yield f"contains an emoji, a hidden character or letters that aren't English ({codes})"


# Reading figures. "Fourteen", "1,940" and "−0.21" have to be found however they are written.

ONES = "zero one two three four five six seven eight nine".split()
TEENS = "ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen".split()
TENS = "twenty thirty forty fifty sixty seventy eighty ninety".split()
SMALL = {word: i for i, word in enumerate(ONES + TEENS)} | {word: i * 10 for i, word in enumerate(TENS, 2)}
SMALL |= {"once": 1, "twice": 2, "thrice": 3}
BIG = {"dozen": 12, "hundred": 100, "thousand": 1000, "million": 10**6}
_small = rf"(?:(?:{'|'.join(TENS)})[ -](?:{'|'.join(ONES[1:])})|{'|'.join(SMALL)})"
NUMBER_WORDS = re.compile(rf"\b(?:({_small}|an?)[ -]({'|'.join(BIG)})(?:[ -](?:and )?({_small}))?|({_small}))\b", re.I)

SYMBOLS = str.maketrans(
    dict.fromkeys("\u2010\u2011\u2012\u2013\u2014\u2212", "-")
    | dict.fromkeys("\u00a0\u2002\u2003\u2009\u200a\u202f", " ")
    | dict.fromkeys("⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻⁼⁽⁾", " ")  # powers and citation marks, not figures
    | dict.fromkeys("\u00ad\u200b\u200c\u200d\u2060\ufeff", None)
    | {"½": ".5", "¼": ".25", "¾": ".75"}
)

# The minus counts only where it can't be the hyphen in "6-8" or "pre-test".
FIGURE = re.compile(r"(?:(?<![\w)\]%./])(-))?(\d{1,3}(?:,\d{3})+(?!\d)(?:\.\d+)?|\d+(?:\.\d+)?|(?<![\w.)])\.\d+)")

# Citations such as "[14]" or "[3, 12-15]", but not a range after "CI" or "IQR".
CITATION = re.compile(r"(?<=[A-HJ-QS-Za-z.,;)])(?<!range)(?<!interval) ?\[\d{1,3}(?: ?[,;-] ?\d{1,3})*\]")

UNITS = {
    "kg": r"kgs?|kilograms?|kilos?",
    "lb": r"lbs?|pounds?",
    "g": r"g|grams?",
    "mg": r"mg|milligrams?",
    "cm": r"cm|centimet(?:er|re)s?",
    "mm": r"mm|millimet(?:er|re)s?",
    "%": r"%|per ?cent|percentage points?",
    "seconds": r"seconds?|secs?|(?-i:s)",
    "minutes": r"minutes?|mins?",
    "hours": r"hours?|hrs?|h",
    # "Three days a week" and "three sessions a week" mean the same in a training study.
    "days": r"days?|(?-i:d)|sessions?|workouts?|times(?! of)",
    "weeks": r"weeks?|wks?",
    "months": r"months?|mos?",
    "years": r"years?|yrs?|(?-i:y)",
    "reps": r"reps?|repetitions?|RM",
    "sets": r"sets?",
    "people": r"people|persons?|participants?|subjects?|patients?|volunteers?|individuals?|adults?"
              r"|wom[ae]n|m[ae]n|females?|males?|athletes?|lifters?",
}
# "5" in "5 ± 2 kg" and "5-10 kg" is in kg as well.
UNIT = re.compile(
    rf"(?: ?(?:±|\+/-|-|to) ?[\d.,]*\d)?[ -]?(?:{'|'.join(f'({unit})' for unit in UNITS.values())})(?![a-z])", re.I)
# In a table it often stands only in the name of the row or column: "Age (years)", "Height [cm]".
IN_NAME = re.compile(rf"[\[(,] ?(?:{'|'.join(f'({unit})' for unit in UNITS.values())})[\])]?\Z", re.I)
# "5" in "5, 10 and 15 kg" probably is too.
LISTED = re.compile(r"-?(?:,? ?(?:and|or|to|versus|vs\.?|,|±|-) ?-?[\d.,]*\d-?)+", re.I)
SAME_KIND = [{"kg", "lb", "g", "mg"}, {"cm", "mm"}, {"seconds", "minutes", "hours", "days", "weeks", "months", "years"}]
# What stands near a number of people. "n = 14", "14 rugby players", "93 were included"
PEOPLE_NEAR = re.compile(
    rf"\bn ?=|\b(?:{UNITS['people']}|sample|pairs?|twins?|players?|students?|children|boys|girls|runners?|cyclists?"
    r"|randomi[sz]ed|recruited|enrolled|included|completed|allocated|assigned)\b", re.I)
# "3x/week" has a 3 without a unit, but says nothing about sets.
SETS_IN_PAPER = re.compile(r"\b(?:sets?|series|bouts?)\b|\d ?[x\u00d7*] ?\d", re.I)
COUNTED = re.compile(r"[ -](?:groups?|arms?|conditions?|programs?|loads?|approaches|measures?|authors?)\b", re.I)
# Words that say a figure went down, which is how a paper or a report can do without the minus sign.
FALLING = re.compile(
    r"\b(?:decreas|reduc|declin|los(?:e|s|t|ing)|fell|fall|drop|shr[aiu]nk|minus|lower(?![ -](?:body|limb|leg|back)))", re.I)
LOSS = re.compile(rf"^(?!.*\bchange).*(?:{FALLING.pattern})", re.I)
LOST_MINUS = re.compile(r"\b(?:lost|lose|loses|losing|loss (?:of|was)|(?:fell|dropped|decreased|declined|reduced|down) by) -\d[\d.,]*\d?", re.I)
RISING = re.compile(r"\b(?:increas|rose|rise|gain|grew|grow|went up|added|higher)", re.I)
# "0.49 kg below the others" does without it too.
BEHIND = re.compile(r" ?\S* (?:below|behind|less|worse|smaller|fewer|short)\b", re.I)
# Comparisons someone has to work out.
WORKED_OUT = re.compile(
    r"\b(?:twice|double|half|triple) (?:as|the|of)\b|\b(?:doubled|halved|tripled)\b|\b(?:thirds|quarters)\b"
    r"|\b(?:third|quarter) of\b|\b(?:two|three|four|five|ten|\d+)[ -]?fold\b", re.I)


def words_to_digits(value):
    """'Twenty-four men' becomes '24 men', and 'one hundred and twenty' becomes '120'."""
    def small(words):
        return sum(SMALL.get(word, 1) for word in re.split("[ -]", words.lower())) if words else 0

    def digits(match):
        many, big, rest, alone = match.groups()
        return str(small(many) * BIG[big.lower()] + small(rest)) if big else str(small(alone))
    return NUMBER_WORDS.sub(digits, value)


def simplify(value):
    """The same text with numbers and signs written one way."""
    # Papers put thin spaces in "1 940" and after a minus sign, so look at those before losing them.
    in_groups = r"(?<![\w.])\d{1,3}(?:[\u00a0\u2009\u202f]\d{3})+(?![\d.])"
    value = re.sub(in_groups, lambda match: re.sub(r"\D", "", match[0]), value)
    value = re.sub(r"\u2212\s|(?:(?<![\w)\]%.])[-\u2013][\u00a0\u2009\u202f]|(?<=to )- )(?=\d)", "-", value)
    value = re.sub(r"(?<=\d)[·∙](?=\d)", ".", value)
    return words_to_digits(value.translate(SYMBOLS))


def sentences(value):
    return re.split(r"(?<=[.!?]) ", simplify(value))


def unit_after(value, position=0):
    match = UNIT.match(value, position)
    return list(UNITS)[match.lastindex - 1] if match else None


def read_figures(value):
    """Every figure in simplified text, as (number, unit or None, where it ends)."""
    for match in FIGURE.finditer(value):
        minus, digits = match.groups()
        # A whole number stuck to a word is a name or a citation: VO2max, Set10, "strength.14"
        if digits.isdigit() and re.search(r"[A-Za-z][.,;)]?\Z", value[max(0, match.start() - 2):match.start()]):
            continue
        figure = Decimal(digits.replace(",", ""))
        yield -figure if minus else figure, unit_after(value, match.end()), match.end()


def read_tables(text):
    """The figures in tables that have their unit in the name of the row or column, as `read_figures` gives them."""
    names, start = None, 0
    for line in text.split("\n"):
        cells = line.split(" | ")
        if len(cells) == 1:
            names = None
        elif not names:
            names = cells
        else:
            place = start
            for i, cell in enumerate(cells):
                name = (IN_NAME.search(cells[0]) if i else None) or (IN_NAME.search(names[i]) if i < len(names) else None)
                for figure, unit, end in read_figures(cell) if name else ():
                    if not unit:
                        yield figure, list(UNITS)[name.lastindex - 1], place + end
                place += len(cell) + 3
        start += len(line) + 1


class Printed:
    """Every figure printed in the paper."""

    def __init__(self, source_text):
        # In a table, "67 (5) [60-80]" is a range and not a citation.
        self.text = "\n".join(line if " | " in line else CITATION.sub(" ", line) for line in simplify(source_text).split("\n"))
        self.found = {}
        for figure, unit, end in read_figures(self.text):
            places = self.found.setdefault(abs(figure), [])
            places.append((figure, unit, end))
            listed = None if unit else LISTED.match(self.text, end)
            if listed:
                places.append((figure, unit_after(self.text, listed.end()), end))
        for figure, unit, end in read_tables(self.text):
            self.found[abs(figure)].append((figure, unit, end))

    def problem(self, figure, unit=None, lost_sign=False):
        """Why this figure can't be right, or None. `lost_sign`: the words around it don't say that it went down."""
        matches = self.found.get(abs(figure))
        if not matches:
            return (f"{figure} is not printed in the paper's text. "
                    "Use figures exactly as printed, never rounded, converted or worked out")
        if figure < 0 and not any(printed < 0 or self.falling(end) for printed, _, end in matches):
            return f"{figure} is negative, but the paper prints it without a minus sign"
        if lost_sign and figure > 0 and self.always_negative(figure):
            return f"{figure} has lost its minus sign. Use {matches[0][0]}, or say that it is a loss or decrease"
        units = {printed_unit for _, printed_unit, _ in matches}
        if unit == "sets" and unit not in units and not SETS_IN_PAPER.search(self.text):
            return f"{figure} is given in sets, but the paper doesn't say how many sets there were. Leave the sets out"
        if unit and unit not in units:
            # A figure without a unit may be from a table, unless the paper gives it in kg and we say pounds.
            # "Days" may also be how often: "3 times a week" is fine when the paper has "3x/week" and "3 weeks".
            others = units - {None}
            if None not in units or unit != "days" and any(unit in kind and others & kind for kind in SAME_KIND):
                return f"{figure} is given in {unit}, but the paper gives it in {' or '.join(sorted(others))}"
        return None

    def always_negative(self, figure):
        matches = self.found.get(abs(figure))
        return bool(matches) and all(printed < 0 for printed, _, _ in matches)

    def only_in_ranges(self, figure):
        """Whether the paper only prints it as one end of something like "g = 0.29-0.54". """
        number = re.compile(rf"(?<![\d.]){re.escape(f'{abs(figure):g}')}(?!\.?\d)")
        places = list(number.finditer(self.text))
        return bool(places) and all(self.in_range(place) for place in places)

    def in_range(self, place):
        before, after = self.text[max(0, place.start() - 60):place.start()], self.text[place.end():place.end() + 12]
        if re.search(r"\d-$", before) or re.match(r"-\d", after):
            return True
        # "From 80 to 95 kg" is a start and an end value, so "to" needs a word that says it is a range.
        return bool((re.search(r"\d%? to -?$", before) or re.match(r"%? to -?\d", after))
                    and re.search(r"\b(?:CI|CrI|intervals?|rang(?:e[ds]?|ing)|[gd] ?=)(?:[^.;)]|\.\d)*$", before))

    def counts_people(self, count):
        return any(unit in (None, "people") and PEOPLE_NEAR.search(self.text[max(0, end - 60):end + 60])
                   for _, unit, end in self.found.get(count, []))

    def falling(self, end):
        return FALLING.search(self.text[max(0, end - 100):end + 40])


# Scores of our own, such as "8/10", "4 stars" or "a score of 85".
SCORE = re.compile(
    r"\d ?/ ?(?:5|10|100)\b|\d (?:out )?of (?:5|10|100)\b(?:(?! [a-z])| (?:for|on|in)\b)|\d[ -]stars?\b"
    r"|\b(?:score|rating|grade|level|quality|credibility|confidence)[sd]?\b(?: (?:of|is|was))?:? ?\d", re.I)
JUDGING = re.compile(r"\b(?:evidence|quality|credib|trust|reliab|legit|confidence|study|paper|trial|research)", re.I)

# "This fits with earlier studies" is a comparison, and a comparison needs sources.
COMPARING = re.compile(
    r"\b(?:in line|consistent|agrees?|fits?|match(?:es)?|supports?|backs|confirms?|conflicts?|contradicts?|unlike)\b"
    r"[\w ]{0,20} (?:earlier|previous|prior|past|other|existing|most) [\w ]{0,20}"
    r"(?:research|studies|evidence|work|trials|reviews)\b", re.I)


def check_contradictions(check, report):
    state, changed, note = (dig(report, "status", name) for name in ("state", "changed", "note"))
    if state == "active" and (changed is not None or note is not None):
        check.add("status", "`changed` and `note` must be null while the paper is active")
    if state in ("corrected", "retracted"):
        for name, value in (("changed", changed), ("note", note)):
            if value is None:
                check.add(f"status.{name}", f"can't be null when the paper is {state}")

    added, updated = dig(report, "added"), dig(report, "updated")
    if is_date(added) and is_date(updated) and updated < added:
        check.add("updated", "is before `added`")

    for name in ("question", "design", "measured"):
        if dig(report, "reported", name) and not dig(report, "reported", name, "text"):
            check.add(f"reported.{name}.text", "is missing, but every paper says this, and so does its abstract")

    results = items_of(dig(report, "reported", "results"))
    check_repeats(check, "categories", dig(report, "categories"))
    check_repeats(check, "analysis.weight.factors", dig(report, "analysis", "weight", "factors"), "factor")
    for i, result in enumerate(results):
        check_repeats(check, f"reported.results[{i}].groups", dig(result, "groups"), "label")

    # The first result is the paper's main one, so the card can't say something else.
    first, kind = dig(results, 0, "difference"), dig(report, "analysis", "result_type")
    if (first, kind) in [("inconclusive", "effect_found"), ("inconclusive", "no_effect_found"),
                         ("no_difference", "effect_found"), ("clear", "no_effect_found"), ("clear", "inconclusive")]:
        check.add("analysis.result_type", f"is {kind}, but the first result, the main one, says {first}")

    # An abstract may name what came out without saying how much. A full paper prints it.
    if dig(report, "basis") == "full_text" and results and not any(dig(result, "groups") or re.search(r"\d", text_of(dig(result, "text"))) for result in results):
        check.add("reported.results", "has no figures at all. Give the ones the paper prints, or make this an empty list if it prints none")
    if dig(report, "analysis", "weight", "rating") == "more_persuasive" and dig(report, "basis") != "full_text":
        check.add("analysis.weight.rating", "is too high when only the abstract was read. \"limited\" is the most")

    count, short = (dig(report, "reported", "people", name) for name in ("count", "short"))
    numbers = [figure for figure, _, _ in read_figures(simplify(text_of(short)))]
    if count is not None and numbers and count not in numbers:
        check.add("reported.people.count", "is a different number than `short` gives")

    existing = dig(report, "analysis", "existing_research")
    if dig(existing, "state") == "compared":
        for name in ("agreement", "text", "sources"):
            if not dig(existing, name):
                check.add(f"analysis.existing_research.{name}", "can't be empty when `state` is compared")
        for i, source in enumerate(items_of(dig(existing, "sources"))):
            if not dig(source, "pmid") and not dig(source, "doi"):
                check.add(f"analysis.existing_research.sources[{i}]", "needs a pmid or a doi")
    elif any(dig(existing, name) for name in ("agreement", "text", "sources")):
        check.add("analysis.existing_research", "can't say anything about other research unless `state` is compared")

    if state == "retracted" and dig(report, "analysis", "takeaway", "enough_to_change_training") is True:
        check.add("analysis.takeaway.enough_to_change_training", "can't be true for a retracted paper")

    if not dig(report, "made_by", "model") and not dig(report, "made_by", "note"):
        check.add("made_by", "needs a model, or a note saying who wrote it")

    for where, value in check.texts:
        if not where.startswith("analysis."):
            continue
        if dig(existing, "state") != "compared" and COMPARING.search(value):
            check.add(where, "compares the paper with other research, but `existing_research` has no sources for that")
        judged = where.startswith("analysis.weight")
        if any(SCORE.search(s) and (judged or JUDGING.search(s)) for s in sentences(value)):
            check.add(where, "gives a score. The rating is a word, never a number")


def check_repeats(check, where, items, name=None):
    keys = [dig(item, name) if name else item for item in items_of(items)]
    keys = [" ".join(key.lower().split()) for key in keys if isinstance(key, str)]
    for key in sorted({key for key in keys if keys.count(key) > 1}):
        check.add(where, f"has {show(key)} more than once")


def tidy(value):
    """PubMed ends titles with a full stop and varies the '&' and capitals in journal names. Those aren't differences."""
    if isinstance(value, list):
        return [tidy(item) for item in value] or None
    if isinstance(value, str):
        return " ".join(value.casefold().replace("&", " and ").split()).removesuffix(".") or None
    return value


def state_of(paper):
    """active, corrected or retracted, going by PubMed's record."""
    # Some retracted papers have only the label, and some only the link to the notice.
    notices = [dig(notice, "type") for notice in items_of(paper.get("notices"))]
    if "retraction" in notices or "Retracted Publication" in items_of(paper.get("publication_types")):
        return "retracted"
    return "corrected" if "correction" in notices else "active"


def compare_with_pubmed(check, report, paper):
    if not isinstance(paper, dict):
        return check.add("paper", "can't be checked, because there is no PubMed record to compare it with")
    for ours, theirs in PUBMED_FIELDS.items():
        if theirs not in paper:
            check.add(f"paper.{ours}", f"can't be checked, because the PubMed record has no `{theirs}`")
        elif tidy(dig(report, "paper", ours)) != tidy(paper[theirs]):
            listed = ", ".join(text_of(item) for item in items_of(paper[theirs]))
            check.add(f"paper.{ours}", f"is different from PubMed, which has {show(listed or paper[theirs])}")

    if dig(report, "status", "state") != state_of(paper):
        check.add("status.state", f"should be {state_of(paper)}, going by PubMed")

    conflicts, statement = dig(report, "reported", "conflicts"), paper.get("conflicts")
    if dig(conflicts, "from") == "pubmed" and not statement:
        check.add("reported.conflicts.from", "is pubmed, but PubMed's record has no conflict statement")
    if statement and dig(conflicts, "text") is None and dig(conflicts, "missing") != "unclear":
        check.add("reported.conflicts", "is missing, but PubMed's record has a conflict statement")


def compare_with_source(check, report, paper, source):
    if not isinstance(source, dict):
        return check.add("basis", "can't be checked, because there is no source")
    for where, ours, theirs in (("basis", dig(report, "basis"), source.get("basis")),
                                ("paper.licence", dig(report, "paper", "licence"), source.get("licence"))):
        if ours != theirs:
            check.add(where, f"is {show(ours)}, but the source says {show(theirs)}")

    source_text = source.get("text") or ""
    if not isinstance(source_text, str) or (not source_text.strip() and source.get("basis") != "metadata"):
        return check.add("reported", "can't be checked, because the source has no text")
    # PubMed's own fields count as the paper's text as well.
    source_text = "\n".join([source_text, *(text_of(dig(paper, name)) for name in ("title", "conflicts"))])
    check_figures(check, report, Printed(source_text))
    if dig(report, "basis") != "full_text":
        for where, words in gaps_told_as_losses(report, check.texts, source_text):
            check.add(where, words)
    check_copying(check, source_text)


def check_figures(check, report, printed):
    for i, result in enumerate(items_of(dig(report, "reported", "results"))):
        unit = unit_after(simplify(text_of(dig(result, "unit"))))
        for j, group in enumerate(items_of(dig(result, "groups"))):
            value = dig(group, "value")
            lost_sign = not FALLING.search(f"{text_of(dig(result, 'outcome'))} {text_of(dig(group, 'label'))}")
            why = printed.problem(Decimal(str(value)), unit, lost_sign) if is_number(value) else None
            if is_number(value) and value < 0 and LOSS.search(text_of(dig(result, "outcome"))):
                why = f"{value} is a double negative, because `outcome` already says it is a loss. Drop the minus sign, or start `outcome` with 'Change in'"
            if not why and is_number(value) and printed.only_in_ranges(value):
                why = f"{value} is only one end of a range in the paper, so it can't stand for the group. Leave the group's figure out"
            if why:
                check.add(f"reported.results[{i}].groups[{j}].value", why)

    count = dig(report, "reported", "people", "count")
    if type(count) is int and is_number(count):
        why = printed.problem(Decimal(count), "people")
        if not why and not printed.counts_people(count):
            why = f"{count} is in the paper, but not as a number of people"
        if why:
            check.add("reported.people.count", why)

    for where, value in check.texts:
        # What other papers found can't be checked against this one.
        if not where.startswith(("reported.", "analysis.")) or where.startswith("analysis.existing_research"):
            continue
        for words in WORKED_OUT.findall(value):
            if words.split()[0].lower() not in printed.text.lower():
                check.add(where, f"says '{words}', which the paper doesn't. Use the figures it prints")
        for sentence in sentences(value):
            if LOST_MINUS.search(sentence):
                check.add(where, f"says '{LOST_MINUS.search(sentence)[0]}', which is a double negative. Drop the minus sign")
            lost_sign = RISING.search(sentence) and not FALLING.search(sentence) and "trail" not in sentence
            for figure, unit, end in read_figures(sentence):
                # "One twin of each pair" and "three groups" are how people write, not figures from the paper.
                counted = COUNTED.match(sentence, end) or where == "reported.conflicts.text"  # it counts authors
                if not unit and (figure in (0, 1, 2) or (0 < figure < 10 and counted)):
                    continue
                why = printed.problem(figure, unit, lost_sign and not BEHIND.match(sentence, end))
                if why:
                    check.add(where, why)


def check_copying(check, source_text):
    """The abstract may belong to its publisher, so the wording has to be ours."""
    def words(value):
        return re.findall(r"\w+", value.lower())

    source_words = f" {' '.join(words(source_text))} "
    for where, value in check.texts:
        ours = words(value)
        runs = (ours[i:i + MAX_COPIED_WORDS] for i in range(len(ours) - MAX_COPIED_WORDS + 1))
        if any(f" {' '.join(run)} " in source_words for run in runs):
            check.add(where, f"copies {MAX_COPIED_WORDS} words or more from the paper. Use your own words")


def check_format(report, wording=True):
    """
    Everything that can be checked without the paper. Returns a list of problems.

    wording=False only checks what the app needs to show the report. Reports that are already out
    are held to that, so a new rule about wording can't block the whole feed because of an old one.
    """
    return _check(report, wording).problems


def check_report(report, paper, source):
    """
    Return a list of problems. Empty means the report can be published.

    paper: the fetcher's record of this paper.
    source: { "basis", "licence", "text" }, what the report was written from.
    """
    check = _check(report)
    if isinstance(report, dict):
        compare_with_pubmed(check, report, paper)
        compare_with_source(check, report, paper, source)
    return check.problems


def _check(report, wording=True):
    check = Check(report, wording)
    FORMAT(check, "", report)
    if isinstance(report, dict):
        if dig(report, "id") != f"pubmed:{text_of(dig(report, 'paper', 'pmid'))}":
            check.add("id", "doesn't match paper.pmid")
        if wording:
            check_contradictions(check, report)
    return check


# Habits of the models that make a report worse, but aren't bad enough to stop it.

# In brackets they are fine, after the plain word: "outer quad (vastus lateralis)".
LAB_WORDS = [(re.compile(rf"(?<!\()\b(?:{pattern})\b", re.I), plain) for pattern, plain in [
    (r"monozygotic", "identical"),
    (r"appendicular", "in the arms and legs"),
    (r"lean soft tissue(?: mass)?", "lean mass"),
    (r"hypertroph\w+", "muscle growth"),
    (r"counter-?movement jump", "vertical jump"),
    (r"vastus lateralis", "outer quad"),
    (r"vastus medialis", "inner quad"),
    (r"rectus femoris", "front of the thigh"),
    (r"biceps femoris|semitendinosus|semimembranosus", "hamstring"),
    (r"gastrocnemius|soleus|plantar ?flexors?", "calf"),
    (r"elbow flexors?", "front of the upper arm"),
    (r"knee extensors?", "quads"),
    (r"knee flexors?", "hamstrings"),
    (r"maxim(?:al|um) voluntary|MVI?C", "static, lifting or lowering strength"),
    (r"bioelectrical impedance(?: analysis)?", "an estimate from a weak electrical current"),
    (r"(?:lack\w*|insufficient|low|limited)(?: statistical)? power|statistical power|underpowered", "too few people to be sure"),
    (r"(?:album|prote)inuria", "protein in the urine"),
    (r"hyperfiltration", "the kidneys filter harder than normal"),
    (r"e?gfr|glomerular filtration(?: rate)?", "how well the kidneys filter"),
    (r"honorari(?:a|um)", "speaker fees"),
    (r"(?:up-?)?titrat\w+", "the dose went up step by step"),
    (r"thrice", "three times"),
    (r"(?:high|low)(?:er)?[- ]load", 'heavy weights" or "the group with light weights'),
    (r"elbow flexion", "curls"),
    (r"mediat(?:ion|ors?|ed|es)", "explained part of it"),
    (r"(?:unmeasured |residual )?confound\w+", "something they didn't measure may explain it"),
    (r"RCTs?", "randomized trial"),
]]
# Terms a lifter may not know, words that show it was explained somewhere, and how to explain it.
EXPLAIN = [(re.compile(pattern, re.I), re.compile(known, re.I), plain) for pattern, known, plain in [
    (r"\bvelocity[ -]loss\b", r"\bslow", "how much the bar slows during a set"),
    (r"\bvolume[ -]load\b", r"\b(?:sets|reps) (?:x|\u00d7|times|multiplied by) |\btotal weight|\bweight lifted", "sets x reps x weight"),
    (r"\bIL-?\d+\b|\binterleukin", r"\binflam", "a marker of inflammation"),
    (r"\bcortisol\b", r"\bstress", "a stress hormone"),
    (r"\bpiperine\b", r"\bpepper", "from black pepper"),
]]
# A test of a result, which the paper reports even when it gives no sizes.
TESTED = re.compile(r"\bp ?[<=>\u2264\u2265] ?0?\.\d", re.I)
STATISTICS = re.compile(
    r"\b(?:(?:cross|includ|contain|span)\w* zero|(?:credible|likely|between-group) (?:interval|range|test)s?|standard deviations?|effect sizes?|bayesian)\b", re.I)
AS_GOOD = re.compile(r"\b(?:similar\w*|equal\w*|no (?:clear |real |meaningful )?difference|as (?:good|well|effective) as)\b", re.I)
SIMILAR = re.compile(r"\b(?:similar|equal|comparable)\w*(?= (?:\w+ ){0,3}(?:gain|growth|result|improvement|increase|effect|change)s?\b)|\bas (?:good|well|effective) as\b", re.I)
KEPT = re.compile(r"\b(?:maintain|preserv)\w*\b(?=.*\b(?:lean|muscle|strength))", re.I)
ONE_SIDED = re.compile(
    r"(?<!who )\b(?:did not|didn't)(?: (?:improve|change|gain|increase|get)\b|(?= ?[.;,]|$))"
    r"|\bonly (?:the |with |in |one )[^.;,]{0,50}\b(?:improv|gain|increas|rose|got)\w*"
    r"|\b(?:improved|rose|increased|grew) only\b", re.I)
OUR_GAP = re.compile(
    r"\b(?:not|never|un)[ -]?reported\b|\b(?:doesn't|does not|didn't|did not) (?:report|state|describe|mention)\b"
    r"|\bno (?:\w+ ){1,4}(?:reported|stated|mentioned|described|named|given)\b", re.I)
ONLY_ABSTRACT = re.compile(r"\b(?:only|just)\b[^.]{0,20}\babstract\b|\babstract(?: data| alone|[ -]only(?! \w))", re.I)
NOT_IN_IT = re.compile(r"\babstract (?:gives no|(?:doesn't|does not|didn't|did not) \w+)", re.I)
GUESS = re.compile(r"(?<!more )(?<!less )(?<!most )\b(?:likely|probably|presumably)\b", re.I)
INITIALS = re.compile(r"\b(?!U\.[SK]\.)(?:[A-Z]\.[- ]?){2,}(?<! )")
DETAILS = ("reported.design", "reported.people", "reported.duration", "reported.compared", "reported.measured", "analysis.weight.factors")
CAUSE = re.compile(r"\b(?:causes?|caused|raises?|raised|leads? to|led to|improves?|improved|boosts?|boosted|prevents?|protects?)\b", re.I)

# A group that didn't train, and a sentence that says how the others did against it.
IDLE = re.compile(
    r"\b(?:controls?|no (?:training|exercise|lifting)|(?:didn't|did not|without) (?:train|lift|exercis|join)\w*|testing only|did nothing"
    r"|usual (?:habits|activit\w+|lifestyle|routines?))\b", re.I)
AGAINST = re.compile(r"\b(?:beat|than|compared|differ\w*)\b", re.I)
# "Light weights lost 0.49 kg" or "its own change was -0.49 kg", but not "lost 0.49 kg less".
LOST = re.compile(
    r"\b(?:(?:fell|dropped|declined|decreased|lost|went down)(?: by)? |change[ds]?(?: \w+)? [-\u2212])(\d++\.\d++)(?!(?:(?!\b(?:and|but|while|whereas)\b)[^.;,])*\b(?:less|more|than|compared|versus|from)\b)", re.I)
# The same without a figure: "the light group's one-rep max fell".
FELL = re.compile(r"\b(?:fell|dropped|declined|decreased|lost|went down|got weaker)\b(?! (?:behind|short))(?![^.;,]*\b(?:less|more|than)\b)", re.I)
# "Gained 0.63 kg", but not "gained 0.63 kg more".
OWN_CHANGE = re.compile(
    r"\b(?:fell|dropped|declined|decreased|lost|went down|gained|rose|increased|grew|improved|went up)(?: by)? \d++(?:\.\d++)?+"
    r"(?! ?\S* (?:more|less)\b)", re.I)
# "Beat it by 0.63 kg", "(+0.63 kg)" and "0.63 kg more".
GAP = re.compile(r"(?:\bby |\+)(\d+\.\d+)|(\d+\.\d+) ?\S* (?:more|less|ahead|behind)\b", re.I)
# A study of the stretched position only, and words that tell the reader so.
AT_LENGTH = re.compile(r"\b(?:long(?:er)?[ -]muscle[ -]lengths?|lengthened|stretched)\b", re.I)
SAYS_LENGTH = re.compile(r"\b(?:stretch\w*|lengthened|long(?:er)?[ -]muscle)\b", re.I)
LINK = re.compile(r"\b(?:link(?:s|ed)?|associat(?:ed|ions?))\b", re.I)
PROOF = re.compile(r"\b(?:causes?|caused|prove[sdn]?|proof)\b", re.I)


# What tells the reader how much a gap in points is.
HOW_BIG = re.compile(r"\b(?:scale|scored?) (?:of|from) \d|\bout of \d|\b(?:large|moderate|medium|small)\b", re.I)
HOW_BIG_IN_PAPER = re.compile(r"\b(?:scale|scored?) (?:of|from) \d|\b(?:large|moderate|medium|small)\b[^.;]{0,30}\b(?:effects?|improvements?|gains?|differences?)\b", re.I)
# With a crossover, each condition usually has a visit of its own.
CROSSOVER = re.compile(r"\bcross-?over\b", re.I)
ONE_VISIT = re.compile(r"\b(?:single|one|1)[ -](?:\w+ )?session\b(?! (?:(?:of|with|for|per|on|in) )?(?:each|every|both|either)\b)", re.I)


def gaps_told_as_losses(report, texts, source_text):
    """Heavy beat control by 0.63 and light by 1.12, so "light fell by 0.49" is only its gap to control."""
    results = " ".join(text_of(dig(result, "text")) for result in items_of(dig(report, "reported", "results")))
    known = {float(match[1] or match[2]) for match in GAP.finditer(LOST.sub("", OWN_CHANGE.sub("", results)))}
    # The paper prints that gap with a minus sign, which is what misleads.
    source = simplify(source_text)
    misleads = [(a, b) for a in sorted(known) for b in sorted(known) if a > b and re.search(rf"-{re.escape(f'{a - b:.2f}'.rstrip('0'))}0*(?!\d)", source)]
    for where, value in texts:
        if misleads and where.startswith(("reported.results", "analysis.")) and not LOST.search(value) and (fell := FELL.search(value)):
            a, b = misleads[0]
            yield where, (f'"{fell[0]}" can\'t be right, because the minus sign in the paper belongs to a gap: {a:g} minus {b:g}. This group may have '
                          "gained too. Write that it ended behind the other group")
        for match in LOST.finditer(value) if where.startswith(("reported.results", "analysis.")) else ():
            gap = float(match[1])
            if pair := next(((a, b) for a in sorted(known) for b in sorted(known) if b not in (0, gap) and abs(a - b - gap) < 0.011), None):
                yield where, (f'"{match[0]}" looks like the gap to another group, because it is {pair[0]:g} minus {pair[1]:g}. This group may have '
                              "gained too, only less than the others. Write that it ended behind that group, never that it lost or what its own change was")


def advice(report, paper, source_text=""):
    """What could be better in a report. It isn't stopped for any of this."""
    places = {}  # each remark, and every text it is about
    texts = _check(report).texts
    unsure = dig(report, "analysis", "result_type") == "inconclusive"
    crossover = any(CROSSOVER.search(value) for where, value in texts if where.startswith("reported.design"))
    observed = dig(paper, "study_design", "type") in ("cohort", "cross_sectional")

    def remark(pattern, words):
        if match := pattern.search(value):
            places.setdefault(f'"{match[0]}" {words}', []).append(where)

    for where, value in texts:
        for pattern, plain in LAB_WORDS:
            remark(pattern, f'is a lab word. Say it in plain words, such as "{plain}"')
        remark(STATISTICS, "is statistics language. Say in plain words whether the difference was clear or could be chance")
        if unsure and where in ("analysis.summary", "analysis.takeaway.text"):
            remark(SIMILAR, "sounds as if the study showed that. It only found no clear gap, so say that")
        if unsure and where in ("analysis.headline", "analysis.card_line"):
            remark(AS_GOOD, "sounds as if the study showed that it makes no difference. It couldn't tell, so say that")
        if where.startswith("analysis."):
            remark(KEPT, 'is only right if nothing changed. Write "lost less" or "gained" if that is what happened')
        if where.startswith(("analysis.", "reported.results")):
            remark(ONE_SIDED, "is only right if one group's figures really didn't move. If every group improved, say so")
        if dig(report, "basis") != "full_text":
            if "limitations" in where:
                remark(re.compile("abstract", re.I), "is about what we could read, and that isn't a weakness of the study. Leave this one out")
            if where in ("analysis.weight.main_reason", "analysis.weight.main_caveat"):
                remark(NOT_IN_IT, "is about what we could read, and says nothing about the study. Name a weakness or strength of the study itself")
            if where.startswith("analysis."):
                remark(ONLY_ABSTRACT, "is about what we could read, and says nothing about the study. Name a weakness of the study itself")
            if "abstract" not in value.lower():
                remark(OUR_GAP, 'holds a gap in the abstract against the study. Write "the abstract doesn\'t say"')
        if where.startswith(("reported.funding", "reported.conflicts")):
            remark(INITIALS, "means nothing to the reader. Say how many authors it was")
        if where.startswith(DETAILS):
            remark(GUESS, "sounds like a guess. Leave out what the text doesn't say")
        if crossover:
            remark(ONE_VISIT, 'can\'t be right if everyone came in once for each condition. Then write "one session of each"')
        if observed:
            remark(CAUSE, 'claims a cause, but this study only observed people. Write "was linked to"')
    if dig(report, "basis") == "full_text":  # for an abstract this is a problem, see check_report
        for where, words in gaps_told_as_losses(report, texts, source_text):
            places.setdefault(words, []).append(where)
    points = [i for i, result in enumerate(items_of(dig(report, "reported", "results"))) if dig(result, "unit") == "points"]
    if points and HOW_BIG_IN_PAPER.search(source_text) and not any(HOW_BIG.search(text_of(dig(report, "reported", "results", i, "text"))) for i in points):
        places["gives a gap in points, which means little on its own. Add the scale if the paper gives it, or how big the authors call the gap"] = [f"reported.results[{points[0]}].text"]
    compared, summary = (text_of(dig(report, *path)) for path in (("reported", "compared", "text"), ("analysis", "summary")))
    # "The other" means two groups, and then the summary is about these two anyway.
    if (IDLE.search(compared) and not re.search(r"\bthe other\b", compared, re.I)
            and not any(IDLE.search(s) and AGAINST.search(s) for s in sentences(summary))):
        places["One group didn't train. Say whether the others beat it"] = ["analysis.summary"]
    ours = " ".join(value for where, value in texts if where.startswith("analysis."))
    if AT_LENGTH.search(text_of(dig(paper, "title"))) and not SAYS_LENGTH.search(ours):
        places["The title says the muscle was trained in a stretched position. Say that in plain words"] = ["analysis.summary"]
    every = " ".join(value for _, value in texts)
    for pattern, known, plain in EXPLAIN:
        if (match := pattern.search(every)) and not known.search(every):
            places[f'"{match[0]}" is never explained. Do it once, in brackets: "({plain})"'] = [
                "analysis.summary" if pattern.search(ours) else next(where for where, value in texts if pattern.search(value))]
    if not items_of(dig(report, "reported", "results")) and TESTED.search(source_text):
        places["is empty, but the paper tested what came out. List the outcomes, with `groups` empty if it gives no sizes"] = ["reported.results"]
    if LINK.search(ours) and not PROOF.search(ours):
        places["speaks of a link, and no text says that a link can't show the cause. Say so once"] = ["analysis"]
    return [f"{', '.join(where)}: {words}" for words, where in places.items()]


def main(args):
    try:
        report = json.loads(args.report.read_text(encoding="utf-8"))
        if args.text:
            papers = json.loads(args.papers.read_text(encoding="utf-8"))
            paper = next((p for p in papers if dig(p, "pmid") == dig(report, "paper", "pmid")), None)
            source = {"basis": args.basis, "licence": args.licence, "text": args.text.read_text(encoding="utf-8")}
            problems = check_report(report, paper, source)
        else:
            print("No --text given, so only the format was checked.")
            problems = check_format(report)
    except (OSError, ValueError, RecursionError) as e:
        raise SystemExit(f"Can't check {args.report}: {e}")
    for problem in problems:
        print(problem)
    print(f"{args.report.name}: {len(problems) or 'no'} problem{'' if len(problems) == 1 else 's'}")
    return 1 if problems else 0


if __name__ == "__main__":
    # A Windows terminal can't print every character a bad report may contain.
    sys.stdout.reconfigure(errors="backslashreplace")
    parser = argparse.ArgumentParser(description="Check a report before it goes in the feed.")
    parser.add_argument("report", type=Path)
    parser.add_argument("--text", type=Path, help="the text the report was written from")
    parser.add_argument("--basis", choices=BASES, default="abstract", help="what that text is")
    parser.add_argument("--licence", help="licence of the full text, e.g. 'CC BY 4.0'")
    parser.add_argument("--papers", type=Path, default=HERE / "data" / "corpus.json", help="the fetcher's output")
    sys.exit(main(parser.parse_args()))
