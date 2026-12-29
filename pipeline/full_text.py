"""
Full text: gets the best text of a paper that we are allowed to use.

If PubMed Central (PMC) has a copy under a licence that allows reuse, that is the full text.
Otherwise it is the abstract from PubMed. The text is laid out for a language model to read,
with every number kept as the paper prints it.

Copies come from E-utilities, one of the few services NCBI allows programs to read PMC with:
https://pmc.ncbi.nlm.nih.gov/tools/developers/
"""

import re
from itertools import zip_longest
from xml.etree import ElementTree as ET

from pubmed_fetcher import PubMedError, read_xml

# Licences that let us build on a paper's text. "ND" ones don't.
ALLOWED_LICENCES = {"CC0", "CC BY", "CC BY-SA", "CC BY-NC", "CC BY-NC-SA"}

# Why the full text wasn't used.
NO_PMC_COPY = "no PMC copy"
NOT_ALLOWED = "licence not allowed"
NOT_STATED = "licence not stated"
NO_TEXT = "PMC has no text for it"
UNAVAILABLE = "temporarily unavailable"  # wait for the next day, don't use the abstract instead


async def get_source(client, paper):
    """
    Return the text to analyse a paper from: basis, licence, text, sections and reason.

    If PMC can't be reached there is no basis and no text at all, so that nobody can take the
    abstract by accident while the full text may be there tomorrow.
    """
    if not paper.get("pmcid"):
        return _from_pubmed(paper, None, NO_PMC_COPY)
    try:
        root = await client.get("efetch.fcgi", {
            "db": "pmc", "id": paper["pmcid"].removeprefix("PMC"), "retmode": "xml",
        }, lambda resp: read_xml(resp, "pmc-articleset"))
    except PubMedError:
        return _source(None, None, "", [], UNAVAILABLE)

    article = root.find("article")
    if article is None:
        # PMC answers with an <error> when it doesn't have the copy. Anything else is a fault.
        if root.find("error") is None:
            return _source(None, None, "", [], UNAVAILABLE)
        return _from_pubmed(paper, None, NO_TEXT)

    licence, reason = read_licence(article.findall("front/article-meta/permissions"))
    if reason:
        return _from_pubmed(paper, licence, reason)
    pmid = article.findtext("front/article-meta/article-id[@pub-id-type='pmid']")
    if not _body(article) or (pmid and pmid != paper["pmid"]):
        return _from_pubmed(paper, licence, NO_TEXT)
    title = _line(article.find("front/article-meta/title-group/article-title"))
    return _source("full_text", licence, title, _front(article) + _body(article) + _back(article), None)


def _from_pubmed(paper, licence, reason):
    # Older records have no parts with labels such as "METHODS", and no conflicts.
    parts = paper.get("abstract_sections") or [{"label": None, "text": paper["abstract"]}]
    abstract = "\n".join(f"## {p['label']}\n{p['text']}" if p["label"] else p["text"] for p in parts)
    basis = "abstract" if abstract else "metadata"
    sections = [{"title": "Abstract", "text": abstract}] if abstract else []
    if paper.get("conflicts"):
        sections.append({"title": "Conflicts of interest", "text": paper["conflicts"]})
    return _source(basis, licence, paper["title"], sections, reason)


def _source(basis, licence, title, sections, reason):
    text = "\n\n".join([title, *(f"# {s['title']}\n{s['text']}" for s in sections)])
    return {"basis": basis, "licence": licence, "text": text, "sections": sections, "reason": reason}


# --- Licence ---

LINK = re.compile(r"creativecommons\.org/(?:licen[cs]es?/([a-z-]+)|publicdomain/(zero))/?(\d\.\d)?", re.I)
NAME = re.compile(r"\bCC[ -]?(?:BY|(0))|Creative Commons (?:Attribution|(Zero|CC0))", re.I)

# Limits a licence statement can put into words, whatever its link says.
LIMITS = {
    "NC": r"\bBY[ -]?NC\b|non[ -]?commercial",
    "SA": r"\bBY[ -]?(?:NC[ -]?)?SA\b|share[ -]?alike",
    "ND": r"\bBY[ -]?(?:NC[ -]?)?ND\b|no[ -]?deriv|no modifications|cannot be changed"
          r"|not be (?:altered|changed|modified)|not altered|share adapted material",
}
RESERVED = re.compile(r"all rights(?: are)? reserved|\bAI training", re.I)


def read_licence(statements):
    """Return the licence in these <permissions>, such as "CC BY 4.0", and why it can't be used, or None if it can."""
    # The tags are needed as well, because that is where the links are.
    markup = " ".join(ET.tostring(el, encoding="unicode") for el in statements)
    words = " ".join(" ".join(el.itertext()) for el in statements)
    words = re.sub(r"[\s\u2010-\u2015\u2212]+", lambda m: " " if m[0].isspace() else "-", words)

    links = [(_code(kind), version) for kind, zero, version in LINK.findall(markup)]
    # Next to another licence, CC0 covers only the paper's data.
    links = [link for link in links if link[0] != "CC0"] or links
    limits = {limit for limit, pattern in LIMITS.items() if re.search(pattern, words, re.I)}
    if not links:
        names = NAME.findall(words)
        if not names:
            has_terms = any(el.find("license") is not None for el in statements) or RESERVED.search(words)
            return None, NOT_ALLOWED if has_terms else NOT_STATED
        zero = all(any(name) for name in names)
        links = [("CC0" if zero else _code("-".join(["by", *limits])), v) for v in re.findall(r"\b\d\.\d\b", words) or [""]]

    codes = {code for code, _ in links}
    code = codes.pop()
    # Some journals link to one licence and describe a stricter one.
    if codes or RESERVED.search(words) or any(limit not in code for limit in limits):
        return None, NOT_ALLOWED
    versions = {version for _, version in links if version}
    licence = f"{code} {versions.pop()}" if len(versions) == 1 else code
    return licence, None if code in ALLOWED_LICENCES else NOT_ALLOWED


def _code(kind):
    """'by-nc-nd' becomes 'CC BY-NC-ND'. No kind means CC0, whose link looks different."""
    if not kind:
        return "CC0"
    parts = kind.upper().split("-")
    return "CC " + "-".join(part for part in ("BY", "NC", "SA", "ND") if part in parts)


# --- Which parts of the article to use ---

NOT_ABSTRACTS = {"graphical", "toc", "teaser", "video"}
# Headings of parts about who did what, the publisher's standard notices and lists of extra files.
UNWANTED = re.compile(r"credit|author\S* contribution|(?:statement of )?authorship|publisher\S* note"
                      r"|supplement\S* (?:materials?|information|data|files?)$", re.I)
UNWANTED_NOTES = {"con", "equal", "com", "edited-by", "reviewed-by", "present-address", "current-aff", "deceased"}


def _front(article):
    return _sections((el, "Abstract") for el in article.findall("front/article-meta/abstract")
                     if el.get("abstract-type") not in NOT_ABSTRACTS)


def _body(article):
    # Short papers can have text without any sections.
    return _sections((el, "Main text") for el in article.findall("body/*"))


def _back(article):
    parts = [(el, "Tables and figures") for el in article.findall("floats-group")]
    parts += [(el, "Notes") for el in article.findall("back/*")]
    # Funding and conflicts are sometimes only here, next to the authors' names.
    parts += [(el, "Funding") for el in article.findall("front/article-meta/funding-group/funding-statement")]
    parts += [(el, "Notes") for el in article.findall("front/article-meta/author-notes/fn")]
    return _sections(parts)


def _sections(parts):
    """Turn (element, title if it has none of its own) pairs into sections, leaving out empty ones."""
    sections = []
    for el, default in parts:
        title = _heading(el.find("title")) or default
        if not _is_wanted(el):
            continue
        text = _tidy(_inside(el, without="title") if el.find("title") is not None else _render(el))
        if text and sections and title == default == sections[-1]["title"]:
            sections[-1]["text"] += "\n" + text
        elif text:
            sections.append({"title": title, "text": text})
    return sections


# --- XML to text ---

MATH = "{http://www.w3.org/1998/Math/MathML}"
SKIP = {
    "ref-list", "supplementary-material", "media", "graphic", "inline-graphic", "alt-text", "long-desc",
    "object-id", "permissions", "bio", "label",  # labels are read where they matter
}
BLOCKS = {
    "p", "sec", "list", "def-list", "disp-quote", "disp-formula", "boxed-text", "fn", "fn-group",
    "ack", "notes", "app", "glossary", "statement", "verse-line",
}
CITE = "\ue000"  # stands for a citation number until the text is tidied


def _render(el):
    """The readable text of an element. Paragraphs, headings and rows end up on lines of their own."""
    tag = el.tag
    if not _is_wanted(el):
        return ""
    if tag == "alternatives" and el.find(MATH + "math") is not None:
        return _math(el.find(MATH + "math"))  # the same formula is in there again as TeX
    if tag == MATH + "math":
        return _math(el)
    if tag == "tex-math":
        return _tex(el.text or "")
    if tag in ("table-wrap", "fig"):
        return f"\n{_table_or_figure(el)}\n"
    if tag in ("table", "array"):
        return f"\n{_rows(el)}\n"

    text = _inside(el)
    if tag == "sup":
        return _superscript(text)
    if tag == "sub":
        return text.translate(SUBSCRIPTS)
    if tag == "xref":
        # "Smith et al. (2020)" can stay. A bare 14 could be taken for a figure from the paper.
        if el.get("ref-type") == "bibr" and not re.search("[A-Za-z]", text):
            return CITE
        return _superscript(text) if el.get("ref-type") in ("fn", "table-fn") else text
    if tag == "title":
        return f"\n## {_heading(el)}\n" if text.strip() else ""
    if tag == "list-item":
        return f"\n- {text.strip()}\n"
    if tag == "def-item":
        return f"\n{_line(el.find('term'))}: {_line(el.find('def'))}\n"
    if tag == "fn":
        text = f"{_superscript(_line(el.find('label')))} {text.strip()}"
    if tag == "break":
        return " "
    return f"\n{text}\n" if tag in BLOCKS else text


def _is_wanted(el):
    return not (el.tag in SKIP or el.get("fn-type") in UNWANTED_NOTES or UNWANTED.match(_line(el.find("title"))))


def _inside(el, without=None):
    """The text inside an element. Tags in the middle of a word or number add no space."""
    parts = [_spaces(el.text)]
    for child in el:
        parts += ["" if child.tag == without else _render(child), _spaces(child.tail)]
    return "".join(parts)


def _spaces(text):
    return re.sub(r"[ \t\r\n]+", " ", text or "")


def _line(el):
    """The text of an element on one line, such as a heading or a table cell."""
    return " ".join(_tidy(_inside(el)).replace("## ", "").split("\n")) if el is not None else ""


def _heading(el):
    return re.sub(r"^(?:\d+\.)+\d* ", "", _line(el)).rstrip(":")  # "2.1. Participants"


def _tidy(text):
    text = re.sub("[\u00ad\u200b-\u200d\u2060\ufeff]", "", text)
    # The mark shows that a claim comes from another paper, without the number.
    cites = rf"{CITE}(?:[\s,;&\u2010-\u2015-]*(?:and )?{CITE})*"
    text = re.sub(rf" *[\[(] *{cites} *[\])]| *{cites}", " [ref]", text)
    text = re.sub(r"\[ref\](?=\w)", "[ref] ", text)
    # Thin spaces stay inside "1 940" and after a minus sign, where they hold a number together.
    odd = "[\u00a0\u2000-\u200a\u202f\u3000]"
    text = re.sub(rf"(?<![\d\u2212\u2013-]){odd}|{odd}(?!\d)", " ", text)
    lines = (re.sub(" +", " ", line).strip() for line in text.split("\n"))
    return "\n".join(line for line in lines if line)


SUPERSCRIPTS = str.maketrans("0123456789+-\u2212\u2013()=", "⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻⁻⁻⁽⁾⁼")
SUBSCRIPTS = str.maketrans("0123456789", "₀₁₂₃₄₅₆₇₈₉")


def _superscript(text):
    """Raised text that can't be read as part of the number before it: 10⁻³, 12.5^a, 1st."""
    if CITE in text:
        return text
    raised = re.sub(r"\s", "", text).translate(SUPERSCRIPTS)
    if re.fullmatch("[⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻⁽⁾⁼,]*", raised):
        return raised
    text = re.sub(r"(?<=[\u2212-])\s+(?=\d)", "", text.strip())
    return text if re.fullmatch(r"st|nd|rd|th|\W+|\^.*", text) else f"^{text}"


# --- Tables and figures ---

def _table_or_figure(el):
    name = _line(el.find("label")).rstrip(".:")
    own_terms = el.find("permissions")
    # Some publishers put just their name on every table. Anything more can mean it was borrowed.
    just_a_name = own_terms is None or all(child.tag == "copyright-holder" for child in own_terms)
    if not just_a_name and read_licence([own_terms])[1]:
        return f"{name}: left out, because it has its own copyright"
    lines = [f"{name}: {_line(el.find('caption'))}".strip(": ")]
    if el.tag == "table-wrap":
        tables = [_rows(table) for table in el.iter("table")]
        lines += tables or ["(This table is only available as a picture)"]
    # Notes under it, which explain the short names and marks.
    lines += [_tidy(_render(note)) for note in el if note.tag in ("table-wrap-foot", "attrib")]
    return "\n".join(lines)


def _rows(table):
    """A table as lines of "cell | cell"."""
    parts = [el for el in table if el.tag in ("thead", "tbody", "tfoot")] or [table]
    lines = []
    for part in parts:
        rows = _grid(part)
        lines += _joined(rows) if part.tag == "thead" and len(parts) > 1 else rows
    return "\n".join(line for line in (" | ".join(row) for row in lines) if line.strip(" |"))


def _grid(part):
    """The rows of a table, with merged cells repeated in every row and column they cover."""
    rows, open_cells = [], {}  # open_cells: column -> (text, rows it still covers)
    for tr in part.findall("tr"):
        cells = [cell for cell in tr if cell.tag in ("td", "th")]
        if len(cells) == 1 and not open_cells:
            rows.append([_line(cells[0])])  # a heading across the whole table
            continue
        row = []
        while cells or any(column >= len(row) for column in open_cells):
            if len(row) in open_cells:
                text, left = open_cells.pop(len(row))
                if left > 1:
                    open_cells[len(row)] = (text, left - 1)
                row.append(text)
            elif cells:
                cell = cells.pop(0)
                for _ in range(_span(cell, "colspan")):
                    if _span(cell, "rowspan") > 1:
                        open_cells[len(row)] = (_line(cell), _span(cell, "rowspan") - 1)
                    row.append(_line(cell))
            else:
                row.append("")
        rows.append(row)
    return rows


def _span(cell, name):
    """How many columns or rows a cell covers. Anything that isn't a sensible number counts as one."""
    digits = re.fullmatch(r"\s*(\d{1,3})\s*", cell.get(name) or "", re.ASCII)
    return max(1, int(digits[1])) if digits else 1


def _joined(rows):
    """Several rows of column heads as one: "Sets of 10" above "Before" becomes "Sets of 10, Before"."""
    heads = [row for row in rows if len(row) > 1]
    columns = zip_longest(*heads, fillvalue="")
    return [row for row in rows if len(row) == 1] + [[", ".join(dict.fromkeys(filter(None, c))) for c in columns]]


# --- Formulas ---

def _math(el):
    """A formula as plain text. Some journals set simple results such as p = 0.03 as formulas."""
    tag = el.tag.removeprefix(MATH)
    if tag.startswith("annotation"):
        return ""
    parts = [_math(child) for child in el]
    if not parts:
        return _spaces(el.text)
    if tag == "mfrac" and len(parts) == 2:
        return f"({parts[0]})/({parts[1]})"
    if tag == "msqrt":
        return f"√({''.join(parts)})"
    if tag in ("msup", "msub", "msubsup") and len(parts) > 1:
        below = parts[1].translate(SUBSCRIPTS) if tag != "msup" else ""
        above = _superscript(parts[-1]) if tag != "msub" else ""
        return parts[0] + below + above
    return "".join(parts)


TEX = {
    "pm": "±", "times": "×", "cdot": "·", "div": "÷", "le": "≤", "leq": "≤", "ge": "≥", "geq": "≥", "lt": "<",
    "gt": ">", "ne": "≠", "neq": "≠", "approx": "≈", "sim": "~", "sqrt": "√", "sum": "∑", "Delta": "Δ",
    "alpha": "α", "beta": "β", "chi": "χ", "eta": "η", "mu": "μ", "rho": "ρ", "sigma": "σ", "tau": "τ", "omega": "ω",
}


def _tex(tex):
    """The same for formulas that only come as TeX."""
    inside = re.search(r"\\begin\{document\}(.*)\\end\{document\}", tex, re.S)
    tex = inside[1] if inside else tex
    tex = re.sub(r"\\(?:begin|end)\{\w+\*?\}|[$&]", " ", tex).replace("\\%", "%")
    tex = re.sub(r"\\([A-Za-z]+) ?", lambda m: TEX.get(m[1], ""), tex)
    tex = re.sub(r"\\.", " ", tex)
    tex = re.sub(r"\} *\{", "}/{", tex)  # both halves of a fraction
    raise_or_lower = {"^": _superscript, "_": lambda text: text.translate(SUBSCRIPTS), "": str}
    while re.search(r"\{[^{}]*\}", tex):
        tex = re.sub(r"([\^_]?)\{([^{}]*)\}", lambda m: raise_or_lower[m[1]](m[2]), tex)
    return re.sub(r"([\^_])(\w)", lambda m: raise_or_lower[m[1]](m[2]), tex)
