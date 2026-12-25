"""
PubMed fetcher, the start of the research pipeline.

Finds papers recently added to PubMed, reads their details, and saves the new
ones to a local JSON file. Papers already in the file are not fetched again.

Usage:
    python pubmed_fetcher.py --query "resistance training hypertrophy" --days 7
"""

import argparse
import asyncio
import json
import os
import re
from datetime import date, timedelta
from pathlib import Path
from xml.etree import ElementTree as ET

import httpx
from dotenv import load_dotenv

from files import write_json
from study_design import study_design

HERE = Path(__file__).parent
BASE_URL = "https://eutils.ncbi.nlm.nih.gov/entrez/eutils"
TOOL_NAME = "TheGymEssential"
BATCH_SIZE = 200
MAX_ATTEMPTS = 4
FEW = 5        # this many papers of a batch can be missing without a reason to worry
TIMEOUT = 120  # seconds for a whole answer. The largest ones take about ten

MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]

# Links from a paper to a notice about it. PubMed's label "Retracted Publication"
# isn't enough, because some retracted papers only have the link.
NOTICES_ABOUT_PAPER = {
    "RetractionIn": "retraction",
    "RetractedandRepublishedIn": "retraction",
    "ErratumIn": "correction",
    "RepublishedIn": "correction",  # shown on PubMed as "Corrected and republished in"
    "ExpressionOfConcernIn": "concern",
}
# What shows that a record is itself a notice. Many have only the label or only the link.
NOTICE_LABELS = {"Retraction Notice", "Published Erratum", "Expression of Concern"}
NOTICE_LINKS = {"RetractionOf", "ErratumFor", "ExpressionOfConcernFor"}


class PubMedError(Exception):
    """PubMed could not give a usable answer."""


class PubMedClient:
    """Sends requests one at a time, at the pace PubMed allows, and retries failures."""

    def __init__(self, http, email=None, api_key=None, retry_wait=2.0):
        self.http = http
        self.retry_wait = retry_wait
        self.interval = 0.11 if api_key else 0.34  # 10 requests a second with a key, 3 without
        self.identity = {"tool": TOOL_NAME}
        if email:
            self.identity["email"] = email
        if api_key:
            self.identity["api_key"] = api_key

    async def get(self, endpoint, params, read):
        """Returns read(response). It raises a PubMedError when the answer is no use, which often passes too."""
        problem = ""
        for attempt in range(MAX_ATTEMPTS):
            await asyncio.sleep(self.retry_wait * 2 ** (attempt - 1) if attempt else self.interval)
            try:
                # The timeout of httpx starts again with every byte.
                async with asyncio.timeout(TIMEOUT):
                    resp = await self.http.get(f"{BASE_URL}/{endpoint}", params={**params, **self.identity})
            except (httpx.RequestError, TimeoutError) as e:
                problem = type(e).__name__
                continue
            if resp.status_code == 200:
                try:
                    return read(resp)
                except PubMedError as e:
                    problem = str(e)
                    continue
            # PubMed sometimes answers a valid request with 400, so that is retried too.
            problem = f"status {resp.status_code}"
            if resp.status_code == 400 and "api_key" in self.identity:
                problem += " (check that NCBI_API_KEY is correct)"
        # Never include the URL here: it contains the email and API key, and CI logs are public.
        raise PubMedError(f"{endpoint} failed {MAX_ATTEMPTS} times, last problem: {problem}")


def read_search(resp):
    try:
        result = resp.json()["esearchresult"]
    except (ValueError, KeyError, TypeError):
        raise PubMedError("an answer that isn't a search result") from None
    if "ERROR" in result or "idlist" not in result:
        raise PubMedError(f"the search was rejected: {result.get('ERROR', 'no results returned')}")
    return result


def read_xml(resp, tag):
    """The root element. PubMed also reports trouble in XML, so its name has to be right."""
    try:
        root = ET.fromstring(resp.content)
    except ET.ParseError:
        raise PubMedError("an answer that isn't valid XML") from None
    if root.tag != tag:
        raise PubMedError(f"an answer with <{root.tag}> and not <{tag}>")
    return root


def read_records(resp):
    return read_xml(resp, "PubmedArticleSet")


async def search(client, query, since, until, limit):
    """Return the PMIDs added to PubMed between two dates, and how many matched in total."""
    result = await client.get("esearch.fcgi", {
        "db": "pubmed",
        "term": query,
        "retmax": limit,
        "retmode": "json",
        # edat is the date PubMed added the paper. Publication dates can be months
        # away from it in either direction, so searching by them misses new papers.
        "datetype": "edat",
        "mindate": since.strftime("%Y/%m/%d"),
        "maxdate": until.strftime("%Y/%m/%d"),
    }, read_search)
    # PubMed ignores words and fields it doesn't recognise, so a typo would quietly
    # change what the search finds.
    errors = result.get("errorlist") or {}
    unknown = errors.get("phrasesnotfound", []) + errors.get("fieldsnotfound", [])
    if unknown:
        raise PubMedError(f"PubMed doesn't recognise these search terms: {', '.join(unknown)}")
    return result["idlist"], int(result["count"])


async def fetch_papers(client, pmids):
    """Return the papers for these PMIDs, and a reason for each one that gave no paper."""
    papers, skipped = [], {}
    for i in range(0, len(pmids), BATCH_SIZE):
        batch = pmids[i:i + BATCH_SIZE]
        root = await client.get("efetch.fcgi", {
            "db": "pubmed", "id": ",".join(batch), "retmode": "xml",
        }, read_records)
        reasons = {el.findtext("BookDocument/PMID"): "book chapter" for el in root.findall("PubmedBookArticle")}
        found = set()
        for el in root.findall("PubmedArticle"):
            pmid = el.findtext("MedlineCitation/PMID")
            try:
                papers.append(parse_paper(el))
                found.add(pmid)
            except Exception as e:  # one odd record would otherwise stop every run until PubMed drops it
                reasons[pmid] = f"its record can't be read ({type(e).__name__})"
        lost = {pmid: reasons.get(pmid, "not returned by PubMed") for pmid in batch if pmid not in found}
        if len(lost) > max(FEW, len(batch) / 2):
            # Something bigger is wrong, such as a change in PubMed's format. Going on would lose these papers for good.
            raise PubMedError(f"{len(lost)} of {len(batch)} papers couldn't be read. The first one: {next(iter(lost.values()))}")
        skipped.update(lost)
    return papers, skipped


def _text(el):
    """Join all text in an element, including nested tags like <i>italic</i>."""
    return "".join(el.itertext()).strip() if el is not None else ""


def _date(el):
    """YYYY-MM-DD, or as much of it as PubMed gives."""
    if el is None:
        return None
    # Some records only have free text such as "2019 Jan-Feb", which is only sure about the year.
    year = el.findtext("Year") or re.search(r"\d{4}|$", el.findtext("MedlineDate") or "").group()
    month, day = el.findtext("Month"), el.findtext("Day")
    if month:
        month = month if month.isdigit() else str(MONTHS.index(month[:3]) + 1)
    return "-".join(part.zfill(2) for part in (year, month, day) if part) or None


def _published(article):
    """The first day the paper could be read, as far as PubMed knows."""
    online = _date(article.find("ArticleDate"))
    issue = _date(article.find("Journal/JournalIssue/PubDate"))
    # The date on an issue is a label. It can be months ahead of the day the paper came
    # out, or before the paper was even accepted, so the online date wins. The exception
    # is an old printed paper that was put online years later.
    if online and issue and int(online[:4]) - int(issue[:4]) > 1:
        return issue
    return online or issue


def _authors(article):
    authors = []
    for author in article.findall("AuthorList/Author"):
        if author.get("ValidYN") == "N":  # a misspelled name, listed next to the right one
            continue
        name = [_text(author.find(tag)) for tag in ("LastName", "Initials", "Suffix", "CollectiveName")]
        authors.append(" ".join(part for part in name if part))
    return authors


def _notices(el, pub_types):
    """Return the notices about this paper, and whether the record is a notice itself."""
    links = el.findall("MedlineCitation/CommentsCorrectionsList/CommentsCorrections")
    notices = [
        {"type": NOTICES_ABOUT_PAPER[link.get("RefType")], "pmid": link.findtext("PMID"), "source": link.findtext("RefSource")}
        for link in links if link.get("RefType") in NOTICES_ABOUT_PAPER
    ]
    kinds = {link.get("RefType") for link in links}
    if "Retraction Notice" in pub_types and "RetractionOf" not in kinds:
        # A withdrawn paper whose own record was turned into the notice, so there is no link.
        notices.append({"type": "retraction", "pmid": None, "source": None})
    return notices, bool(NOTICE_LABELS & set(pub_types) or NOTICE_LINKS & kinds)


def parse_paper(el):
    article = el.find("MedlineCitation/Article")
    # Only this list holds the paper's own IDs. The reference list has the IDs of other papers.
    ids = {i.get("IdType"): _text(i) for i in el.findall("PubmedData/ArticleIdList/ArticleId")}
    sections = [
        {"label": part.get("Label") if part.get("Label") != "UNLABELLED" else None, "text": _text(part)}
        for part in article.findall("Abstract/AbstractText") if _text(part)
    ]
    title = _text(article.find("ArticleTitle"))
    abstract = " ".join(section["text"] for section in sections)
    pub_types = [_text(t) for t in article.findall("PublicationTypeList/PublicationType")]
    notices, is_notice = _notices(el, pub_types)
    # A notice repeats the title of the paper it is about, so its design can't be read from that.
    design = {"type": "other", "from": "pubmed", "crossover": False} if is_notice else study_design(pub_types, title, abstract)
    return {
        "pmid": el.findtext("MedlineCitation/PMID"),
        "doi": ids.get("doi", "").lower() or None,  # capitals make no difference in a DOI
        "pmcid": ids.get("pmc") or None,
        "title": title,
        "authors": _authors(article),
        "journal": _text(article.find("Journal/Title")),
        "published": _published(article),
        # "entrez" is the date the search goes by. "pubmed" can be a day later.
        "pubmed_added": _date(el.find("PubmedData/History/PubMedPubDate[@PubStatus='entrez']")),
        "abstract": abstract,
        "abstract_sections": sections,
        "conflicts": _text(el.find("MedlineCitation/CoiStatement")) or None,
        "publication_types": pub_types,
        "study_design": design,
        "notices": notices,
        "is_notice": is_notice,
    }


def load_papers(path):
    return json.loads(path.read_text(encoding="utf-8")) if path.exists() else []


async def run(client, query, days, limit, output, today=None):
    today = today or date.today()
    saved = load_papers(output)
    # Files from before the study design was added lack several details, so those papers are fetched again.
    existing = [p for p in saved if "study_design" in p]
    outdated = [p["pmid"] for p in saved if "study_design" not in p]
    known = {p["pmid"] for p in saved}

    pmids, total = await search(client, query, today - timedelta(days=days), today, limit)
    new = [p for p in pmids if p not in known]
    print(f"PubMed added {total} matching papers in the last {days} days. {len(new)} are new to us.")
    if total > len(pmids):
        print(f"WARNING: only the first {len(pmids)} were read. Raise --max to get the rest.")

    if outdated:
        print(f"Fetching {len(outdated)} papers again to fill in details that older files don't have.")

    papers, skipped = await fetch_papers(client, outdated + new)
    for pmid, reason in skipped.items():
        print(f"Skipped {pmid}: {reason}")
    # An older paper that PubMed didn't return this time stays as it was.
    existing += [p for p in saved if p["pmid"] in skipped]
    if papers:
        write_json(output, existing + papers)
    print(f"Saved {len(papers)} papers. The file now has {len(existing) + len(papers)}.")


async def main(args):
    load_dotenv(HERE / ".env")
    async with httpx.AsyncClient(timeout=30) as http:
        client = PubMedClient(http, os.getenv("NCBI_EMAIL"), os.getenv("NCBI_API_KEY"))
        await run(client, args.query, args.days, args.max, args.output)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Fetch papers recently added to PubMed.")
    parser.add_argument("--query", required=True, help="PubMed search, e.g. 'creatine AND strength'")
    parser.add_argument("--days", type=int, default=7, help="how many days back to look")
    parser.add_argument("--max", type=int, default=1000, help="most papers to read in one run")
    parser.add_argument("--output", type=Path, default=HERE / "data" / "corpus.json")
    try:
        asyncio.run(main(parser.parse_args()))
    except PubMedError as e:
        raise SystemExit(f"PubMed fetch failed: {e}")
