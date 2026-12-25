"""Offline tests for the failures that can't be triggered on demand against live PubMed."""

import asyncio
import json
import sys
import tempfile
import unittest
from datetime import date
from pathlib import Path
from xml.etree import ElementTree as ET

import httpx

sys.path.insert(0, str(Path(__file__).parent.parent))
import pubmed_fetcher as pf
from files import write_json

PAPER = """<PubmedArticle><MedlineCitation><PMID>{pmid}</PMID><Article>
<Journal><JournalIssue><PubDate><MedlineDate>2026 Nov-Dec</MedlineDate></PubDate></JournalIssue><Title>J Test</Title></Journal>
<ArticleTitle>Effects of <i>heavy</i> sets</ArticleTitle>
<Abstract><AbstractText Label="METHODS">Ten lifters.</AbstractText><AbstractText Label="RESULTS">&#8805; 5 kg.</AbstractText></Abstract>
<PublicationTypeList><PublicationType>Journal Article</PublicationType><PublicationType>Randomized Controlled Trial</PublicationType></PublicationTypeList>
</Article></MedlineCitation></PubmedArticle>"""
BOOK = "<PubmedBookArticle><BookDocument><PMID>{pmid}</PMID></BookDocument></PubmedBookArticle>"


def xml(*parts):
    return httpx.Response(200, text=f"<PubmedArticleSet>{''.join(parts)}</PubmedArticleSet>")


def found(*pmids, count=None, **extra):
    return httpx.Response(200, json={"esearchresult": {"count": str(count or len(pmids)), "idlist": list(pmids), **extra}})


def record(article="", citation="", pubmed="", types=("Journal Article",)):
    """One parsed paper. The pieces of XML go where PubMed puts them."""
    labels = "".join(f"<PublicationType>{t}</PublicationType>" for t in types)
    return pf.parse_paper(ET.fromstring(
        f"<PubmedArticle><MedlineCitation><PMID>1</PMID><Article>{article}<PublicationTypeList>{labels}</PublicationTypeList></Article>"
        f"{citation}</MedlineCitation><PubmedData>{pubmed}</PubmedData></PubmedArticle>"))


def published(issue, online=""):
    if online:
        online = '<ArticleDate DateType="Electronic"><Year>{}</Year><Month>{}</Month><Day>{}</Day></ArticleDate>'.format(*online.split("-"))
    return record(f"<Journal><JournalIssue><PubDate>{issue}</PubDate></JournalIssue></Journal>{online}")["published"]


def linked(kind, types=("Journal Article",), pmid="<PMID>9</PMID>"):
    link = f'<CommentsCorrections RefType="{kind}"><RefSource>J Test. 2026;1:2.</RefSource>{pmid}</CommentsCorrections>'
    return record(citation=f"<CommentsCorrectionsList>{link}</CommentsCorrectionsList>", types=types)


def call(responses, action):
    """Run action with a client that receives these responses in order. Returns the result and the requests sent."""
    sent, queue = [], list(responses)

    def handler(request):
        sent.append(request)
        reply = queue.pop(0)
        if isinstance(reply, Exception):
            raise reply
        return reply

    async def go():
        async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as http:
            client = pf.PubMedClient(http, "me@example.com", "secret-key", retry_wait=0)
            client.interval = 0
            return await action(client)

    return asyncio.run(go()), sent


class FetcherTest(unittest.TestCase):
    def test_retries_a_refused_request(self):
        replies = [httpx.Response(400), httpx.ConnectError("down"), xml(PAPER.format(pmid="1"))]
        (papers, skipped), sent = call(replies, lambda c: pf.fetch_papers(c, ["1"]))
        self.assertEqual((len(papers), skipped, len(sent)), (1, {}, 3))

    def test_retries_an_answer_that_is_no_use(self):
        day = date(2026, 12, 24)
        trouble = [httpx.Response(200, text="<html>busy</html>"), httpx.Response(200, json=[]),
                   httpx.Response(200, json={"esearchresult": {"ERROR": "Search Backend failed"}})]
        result, sent = call([*trouble, found("1")], lambda c: pf.search(c, "x", day, day, 10))
        self.assertEqual((result, len(sent)), ((["1"], 1), 4))

    def test_gives_up_without_leaking_the_email_or_key(self):
        with self.assertRaises(pf.PubMedError) as caught:
            call([httpx.Response(400)] * pf.MAX_ATTEMPTS, lambda c: pf.fetch_papers(c, ["1"]))
        self.assertIn("NCBI_API_KEY", str(caught.exception))
        for secret in ("me@example.com", "me%40example.com", "secret-key"):
            self.assertNotIn(secret, str(caught.exception))

    def test_every_paper_that_is_not_saved_has_a_reason(self):
        replies = [xml(PAPER.format(pmid="1"), BOOK.format(pmid="2"))]
        (papers, skipped), _ = call(replies, lambda c: pf.fetch_papers(c, ["1", "2", "3"]))
        self.assertEqual([p["pmid"] for p in papers], ["1"])
        self.assertEqual(skipped, {"2": "book chapter", "3": "not returned by PubMed"})

    def test_stops_when_most_records_cannot_be_read(self):
        """Otherwise a change in PubMed's format would quietly lose the papers of every day until somebody sees it."""
        def fetch(good, bad):
            records = [PAPER.format(pmid=str(i + 1)) for i in range(good)] + [f"<PubmedArticle><MedlineCitation><PMID>{i + 50}</PMID></MedlineCitation></PubmedArticle>" for i in range(bad)]
            pmids = [str(i + 1) for i in range(good)] + [str(i + 50) for i in range(bad)]
            return call([xml(*records)], lambda c: pf.fetch_papers(c, pmids))[0]

        for good, bad in ((0, 5), (6, 6)):
            papers, skipped = fetch(good, bad)
            self.assertEqual((len(papers), len(skipped)), (good, bad))
        for good, bad in ((0, 6), (6, 7)):
            with self.assertRaisesRegex(pf.PubMedError, f"{bad} of {good + bad} papers couldn't be read. The first one: its record can't be read"):
                fetch(good, bad)

    def test_one_record_that_cannot_be_read_does_not_stop_the_rest(self):
        odd = PAPER.replace("<MedlineDate>2026 Nov-Dec</MedlineDate>", "<Year>2026</Year><Month>Smarch</Month>")
        (papers, skipped), _ = call([xml(odd.format(pmid="1"), PAPER.format(pmid="2"))], lambda client: pf.fetch_papers(client, ["1", "2"]))
        self.assertEqual(([p["pmid"] for p in papers], skipped), (["2"], {"1": "its record can't be read (ValueError)"}))

    def test_reads_a_messy_record(self):
        (papers, _), _ = call([xml(PAPER.format(pmid="1"))], lambda c: pf.fetch_papers(c, ["1"]))
        self.assertEqual(papers[0]["title"], "Effects of heavy sets")
        self.assertEqual(papers[0]["abstract"], "Ten lifters. \u2265 5 kg.")
        self.assertEqual(papers[0]["abstract_sections"], [
            {"label": "METHODS", "text": "Ten lifters."}, {"label": "RESULTS", "text": "\u2265 5 kg."}])
        self.assertEqual(papers[0]["published"], "2026")
        self.assertEqual(papers[0]["study_design"], {"type": "randomized_trial", "from": "pubmed", "crossover": False})

    def test_details_that_are_not_there_are_empty(self):
        paper = record()
        for name in ("doi", "pmcid", "published", "pubmed_added", "conflicts"):
            self.assertIsNone(paper[name], name)
        for name in ("authors", "abstract_sections", "notices"):
            self.assertEqual(paper[name], [], name)
        self.assertEqual((paper["abstract"], paper["is_notice"]), ("", False))

    def test_a_plain_abstract_has_no_label(self):
        plain = "<Abstract><AbstractText>All of it.</AbstractText></Abstract>"
        marked = '<Abstract><AbstractText Label="UNLABELLED">All of it.</AbstractText></Abstract>'
        for article in (plain, marked):
            self.assertEqual(record(article)["abstract_sections"], [{"label": None, "text": "All of it."}])

    def test_authors(self):
        paper = record("""<AuthorList>
            <Author ValidYN="Y"><LastName>Gavanda</LastName><ForeName>Simon</ForeName><Initials>S</Initials></Author>
            <Author ValidYN="N"><LastName>Phillipps</LastName><Initials>SM</Initials></Author>
            <Author ValidYN="Y"><LastName>Phillips</LastName><Initials>SM</Initials><Suffix>Jr</Suffix></Author>
            <Author ValidYN="Y"><LastName>Aminatun</LastName></Author>
            <Author ValidYN="Y"><CollectiveName>BRIO Study Group</CollectiveName></Author></AuthorList>""")
        self.assertEqual(paper["authors"], ["Gavanda S", "Phillips SM Jr", "Aminatun", "BRIO Study Group"])

    def test_ids_come_from_the_paper_and_not_its_references(self):
        cited = '<ReferenceList><Reference><ArticleIdList><ArticleId IdType="pmc">PMC9</ArticleId></ArticleIdList></Reference></ReferenceList>'
        own = '<ArticleIdList><ArticleId IdType="doi">10.1519/JSC.0001</ArticleId>{}</ArticleIdList>'
        paper = record(pubmed=own.format('<ArticleId IdType="pmc">PMC1</ArticleId>') + cited)
        self.assertEqual((paper["doi"], paper["pmcid"]), ("10.1519/jsc.0001", "PMC1"))
        self.assertIsNone(record(pubmed=own.format("") + cited)["pmcid"])

    def test_publication_date(self):
        december = "<Year>2026</Year><Month>Dec</Month>"
        for want, issue, online in [
            ("2026-12-14", december + "<Day>14</Day>", "2026-12-14"),
            ("2026-12-04", december + "<Day>4</Day>", ""),
            ("2026-12", december, ""),
            ("2026", "<Year>2026</Year><Season>Oct-Dec</Season>", ""),
            ("1998", "<MedlineDate>1998 Dec-1999 Jan</MedlineDate>", ""),
            ("2026-09-03", "<Year>2027</Year><Month>Jan</Month>", "2026-9-3"),  # online before the issue
            ("2026-12-17", "<Year>2026</Year><Month>Oct</Month><Day>1</Day>", "2026-12-17"),  # issue dated too early
            ("1994-07", "<Year>1994</Year><Month>Jul</Month>", "2017-07-21"),  # old paper scanned later
        ]:
            self.assertEqual(published(issue, online), want)

    def test_date_added_is_the_one_the_search_uses(self):
        day = '<PubMedPubDate PubStatus="{}"><Year>2026</Year><Month>12</Month><Day>{}</Day></PubMedPubDate>'
        history = f'<History>{day.format("pubmed", 15)}{day.format("entrez", 4)}</History>'
        self.assertEqual(record(pubmed=history)["pubmed_added"], "2026-12-04")

    def test_conflicts_of_interest(self):
        paper = record(citation="<CoiStatement>Competing interests: S.G. has <i>received</i> fees.</CoiStatement>")
        self.assertEqual(paper["conflicts"], "Competing interests: S.G. has received fees.")

    def test_notices_about_a_paper(self):
        for link, kind in [("RetractionIn", "retraction"), ("ErratumIn", "correction"), ("ExpressionOfConcernIn", "concern")]:
            paper = linked(link)
            self.assertEqual(paper["notices"], [{"type": kind, "pmid": "9", "source": "J Test. 2026;1:2."}])
            self.assertFalse(paper["is_notice"], link)
        self.assertIsNone(linked("RetractionIn", pmid="")["notices"][0]["pmid"])
        for link in ("CommentIn", "UpdateOf"):
            self.assertEqual(linked(link)["notices"], [])

    def test_a_record_that_is_a_notice_itself(self):
        # PubMed gives some notices only the link, and others only the label.
        for paper in (linked("RetractionOf"), linked("ErratumFor"), linked("ExpressionOfConcernFor"),
                      record(types=("Published Erratum",)), linked("RetractionOf", ("Retraction Notice",))):
            self.assertEqual((paper["is_notice"], paper["notices"]), (True, []))
            self.assertEqual(paper["study_design"]["type"], "other")
        # A withdrawn paper can be turned into its own notice.
        paper = record(types=("Journal Article", "Retraction Notice"))
        self.assertEqual((paper["is_notice"], paper["notices"][0]["type"]), (True, "retraction"))

    def test_a_notice_does_not_take_its_design_from_the_title(self):
        title = "<ArticleTitle>Correction: Effects of heavy sets: a randomized controlled trial.</ArticleTitle>"
        self.assertEqual(record(title, types=("Published Erratum",))["study_design"]["type"], "other")

    def test_stops_on_a_misspelled_search_term(self):
        reply = found("1", errorlist={"phrasesnotfound": ["hypertrophhy"], "fieldsnotfound": []})
        day = date(2026, 12, 24)
        with self.assertRaisesRegex(pf.PubMedError, "hypertrophhy"):
            call([reply], lambda c: pf.search(c, "hypertrophhy", day, day, 10))

    def test_searches_by_date_added_and_only_fetches_new_papers(self):
        with tempfile.TemporaryDirectory() as folder:
            output = Path(folder) / "data" / "corpus.json"
            write_json(output, [{"pmid": "1", "title": "Already here \u2265", "study_design": {}}])
            replies = [found("1", "2"), xml(PAPER.format(pmid="2"))]
            _, sent = call(replies, lambda c: pf.run(c, "x", 7, 10, output, date(2026, 12, 24)))
            search, fetch = (dict(r.url.params) for r in sent)
            self.assertEqual((search["datetype"], search["mindate"], search["maxdate"]), ("edat", "2026/12/17", "2026/12/24"))
            self.assertEqual(fetch["id"], "2")
            self.assertEqual([p["pmid"] for p in json.loads(output.read_text(encoding="utf-8"))], ["1", "2"])

    def test_papers_saved_by_an_older_version_are_fetched_again(self):
        with tempfile.TemporaryDirectory() as folder:
            output = Path(folder) / "corpus.json"
            write_json(output, [{"pmid": "1", "year": 2026}, {"pmid": "2", "study_design": {}}])
            replies = [found("1", "3"), xml(PAPER.format(pmid="1"), PAPER.format(pmid="3"))]
            _, sent = call(replies, lambda c: pf.run(c, "x", 7, 10, output, date(2026, 12, 24)))
            self.assertEqual(sent[1].url.params["id"], "1,3")
            saved = json.loads(output.read_text(encoding="utf-8"))
            self.assertEqual([p["pmid"] for p in saved], ["2", "1", "3"])
            self.assertNotIn("year", saved[1])

    def test_an_older_paper_that_does_not_come_back_is_kept(self):
        with tempfile.TemporaryDirectory() as folder:
            output = Path(folder) / "corpus.json"
            old = {"pmid": "1", "year": 2026}
            write_json(output, [old])
            call([found("2"), xml(PAPER.format(pmid="2"))], lambda c: pf.run(c, "x", 7, 10, output, date(2026, 12, 24)))
            saved = json.loads(output.read_text(encoding="utf-8"))
            self.assertEqual(saved[0], old)
            self.assertEqual([p["pmid"] for p in saved], ["1", "2"])


if __name__ == "__main__":
    unittest.main()
