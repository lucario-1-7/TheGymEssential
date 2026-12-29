"""Offline tests for reading licences and turning PMC's XML into text without harming a number."""

import asyncio
import sys
import unittest
from pathlib import Path

import httpx

sys.path.insert(0, str(Path(__file__).parent.parent))
import full_text as ft
import pubmed_fetcher as pf

PAPER = {
    "pmid": "1", "pmcid": "PMC99", "title": "Heavy sets", "abstract": "Ten lifters. More strength.",
    "abstract_sections": [{"label": "METHODS", "text": "Ten lifters."}, {"label": None, "text": "More strength."}],
    "conflicts": "The authors declare none.",
}
BY = "https://creativecommons.org/licenses/by/4.0/"
FULL = "<p>Ten lifters trained.</p>"
SPACES = 'xmlns:xlink="http://www.w3.org/1999/xlink" xmlns:ali="http://www.niso.org/schemas/ali/1.0/" xmlns:mml="http://www.w3.org/1998/Math/MathML"'


def licence(link="", words="", holder="&#169; 2026 The Authors"):
    tag = f'<ali:license_ref content-type="ccbylicense">{link}</ali:license_ref>' if link else ""
    inside = f"<license>{tag}<license-p>{words}</license-p></license>" if link or words else ""
    return f"<permissions><copyright-statement>{holder}</copyright-statement>{inside}</permissions>"


def article(body=FULL, permissions=licence(BY), front="", back="", after="", pmid="1"):
    body = f"<body>{body}</body>" if body else ""
    return (f'<pmc-articleset><article {SPACES}><front><article-meta><article-id pub-id-type="pmid">{pmid}</article-id>'
            f"<title-group><article-title>Effects of <italic>heavy</italic> sets</article-title></title-group>"
            f"{permissions}{front}</article-meta></front>{body}<back>{back}</back>{after}</article></pmc-articleset>")


def source(*replies, paper=PAPER):
    """What get_source makes of these replies from PMC, and the requests it sent."""
    sent, queue = [], list(replies)

    def handler(request):
        sent.append(request)
        reply = queue.pop(0)
        if isinstance(reply, Exception):
            raise reply
        return reply if isinstance(reply, httpx.Response) else httpx.Response(200, text=reply)

    async def go():
        async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as http:
            client = pf.PubMedClient(http, retry_wait=0)
            client.interval = 0
            return await ft.get_source(client, paper)

    return asyncio.run(go()), sent


def text_of(body, **parts):
    result, _ = source(article(body, **parts))
    assert result["basis"] == "full_text", result["reason"]
    return result["text"]


def table(rows, foot="", extra="", head=""):
    foot = f"<table-wrap-foot>{foot}</table-wrap-foot>" if foot else ""
    return (f"<table-wrap><label>Table 2.</label><caption><title>Strength.</title><p>Mean and SD.</p></caption>{extra}"
            f"<table><thead>{head}</thead><tbody>{rows}</tbody></table>{foot}</table-wrap>")


class LicenceTest(unittest.TestCase):
    def check(self, permissions, name, reason):
        result, _ = source(article(permissions=permissions))
        self.assertEqual((result["licence"], result["reason"]), (name, reason), permissions)
        self.assertEqual(result["basis"], "abstract" if reason else "full_text")

    def test_licences_that_allow_reuse(self):
        for path, name in {
            "licenses/by/4.0/": "CC BY 4.0", "licenses/by-sa/4.0": "CC BY-SA 4.0", "licenses/by-nc/3.0/": "CC BY-NC 3.0",
            "licenses/by-nc-sa/4.0/deed.en": "CC BY-NC-SA 4.0", "licenses/by/3.0/igo/": "CC BY 3.0",
            "publicdomain/zero/1.0/": "CC0 1.0",
        }.items():
            self.check(licence(f"https://creativecommons.org/{path}"), name, None)

    def test_licences_that_do_not(self):
        for path, name in {
            "licenses/by-nd/4.0/": "CC BY-ND 4.0", "licenses/by-nc-nd/4.0/": "CC BY-NC-ND 4.0", "licenses/by-nd-nc/1.0/": "CC BY-NC-ND 1.0",
        }.items():
            self.check(licence(f"http://creativecommons.org/{path}"), name, ft.NOT_ALLOWED)

    def test_the_link_can_be_anywhere_in_the_tags(self):
        self.check(f'<permissions><license xlink:href="{BY}"><license-p>Open access.</license-p></license></permissions>', "CC BY 4.0", None)
        self.check(licence(words=f'Under <ext-link xlink:href="{BY}">this licence</ext-link>.'), "CC BY 4.0", None)

    def test_a_licence_only_named_in_words(self):
        for words, name, reason in (
            ("Licensed under CC BY 4.0.", "CC BY 4.0", None),
            ("Distributed under the Creative Commons Attribution-Non Commercial-Share Alike 4.0 License.", "CC BY-NC-SA 4.0", None),
            ("Licensed under CC\u2011BY\u2011NC\u2011ND.", "CC BY-NC-ND", ft.NOT_ALLOWED),
            ("Creative Commons Attribution License, no derivatives.", "CC BY-ND", ft.NOT_ALLOWED),
            ("Released under CC0.", "CC0", None),
            ("Published under a Creative Commons licence.", None, ft.NOT_ALLOWED),
        ):
            self.check(licence(words=words), name, reason)

    def test_other_terms_and_no_terms(self):
        self.check(licence(words="This file is available for text mining."), None, ft.NOT_ALLOWED)
        self.check(licence(holder="&#169; 2026 Elsevier. All rights reserved."), None, ft.NOT_ALLOWED)
        self.check(licence(), None, ft.NOT_STATED)
        self.check("", None, ft.NOT_STATED)

    def test_statements_that_disagree(self):
        # Medknow's journals really do this: PMC tags them BY-NC-SA and the text says no derivatives.
        words = "Creative Commons Attribution-Non Commercial-No Derivatives License 4.0 (CCBY-NC-ND)."
        self.check(licence("https://creativecommons.org/licenses/by-nc-sa/4.0/", words), None, ft.NOT_ALLOWED)
        self.check(licence(BY, "See https://creativecommons.org/licenses/by-nc/4.0/"), None, ft.NOT_ALLOWED)
        self.check(licence(BY, "The use is non\u2010commercial and no modifications or adaptations are made."), None, ft.NOT_ALLOWED)
        self.check(licence(BY, "All rights are reserved, including those for AI training."), None, ft.NOT_ALLOWED)

    def test_a_link_can_be_stricter_than_its_words(self):
        by_nc = licence("https://creativecommons.org/licenses/by-nc/4.0/", "Under the Creative Commons Attribution License.")
        self.check(by_nc, "CC BY-NC 4.0", None)

    def test_a_licence_for_the_data_is_not_the_papers(self):
        waiver = "The waiver (http://creativecommons.org/publicdomain/zero/1.0/) applies to the data."
        self.check(licence(BY, waiver), "CC BY 4.0", None)
        self.check(licence("https://creativecommons.org/licenses/by-nc-nd/4.0/", waiver), "CC BY-NC-ND 4.0", ft.NOT_ALLOWED)

    def test_versions_that_differ_are_left_out(self):
        self.check(licence(BY, "http://creativecommons.org/licenses/by/3.0/"), "CC BY", None)

    def test_a_licence_elsewhere_in_the_article_does_not_count(self):
        borrowed = f"<p>Text.</p><fig><label>Fig. 1</label>{licence(BY)}</fig>"
        result, _ = source(article(borrowed, permissions=licence()))
        self.assertEqual((result["basis"], result["reason"]), ("abstract", ft.NOT_STATED))


class SourceTest(unittest.TestCase):
    def test_full_text(self):
        result, sent = source(article("<sec><title>Methods</title><p>Ten lifters.</p></sec>"))
        self.assertEqual(result, {
            "basis": "full_text", "licence": "CC BY 4.0", "reason": None,
            "text": "Effects of heavy sets\n\n# Methods\nTen lifters.", "sections": [{"title": "Methods", "text": "Ten lifters."}],
        })
        self.assertEqual((sent[0].url.path, sent[0].url.params["db"], sent[0].url.params["id"]), ("/entrez/eutils/efetch.fcgi", "pmc", "99"))

    def test_the_abstract_when_there_is_no_copy(self):
        result, sent = source(paper={**PAPER, "pmcid": None})
        self.assertEqual((result["basis"], result["licence"], result["reason"], sent), ("abstract", None, ft.NO_PMC_COPY, []))
        self.assertEqual(result["text"], "Heavy sets\n\n# Abstract\n## METHODS\nTen lifters.\nMore strength.\n\n"
                                         "# Conflicts of interest\nThe authors declare none.")

    def test_a_paper_without_an_abstract(self):
        paper = {**PAPER, "pmcid": None, "abstract": "", "abstract_sections": [], "conflicts": None}
        result, _ = source(paper=paper)
        self.assertEqual((result["basis"], result["text"], result["sections"]), ("metadata", "Heavy sets", []))

    def test_a_record_from_before_the_newer_fields(self):
        result, _ = source(paper={"pmid": "1", "title": "Heavy sets", "abstract": "Ten lifters."})
        self.assertEqual((result["basis"], result["text"]), ("abstract", "Heavy sets\n\n# Abstract\nTen lifters."))

    def test_pmc_has_no_text(self):
        error = '<pmc-articleset><error id="99">The following PMCID is not available: 99</error></pmc-articleset>'
        for reply in (error, article(body=""), article(body="<p> </p>"), article(pmid="2")):
            result, _ = source(reply)
            self.assertEqual((result["basis"], result["reason"]), ("abstract", ft.NO_TEXT))

    def test_a_failure_never_falls_back_to_the_abstract(self):
        half = article()[:300]
        for reply, times in ((httpx.Response(500), pf.MAX_ATTEMPTS), (httpx.ConnectError("down"), pf.MAX_ATTEMPTS), (half, pf.MAX_ATTEMPTS),
                             ("<html/>", pf.MAX_ATTEMPTS), ("<pmc-articleset/>", 1)):
            result, _ = source(*[reply] * times)
            self.assertEqual(result, {"basis": None, "licence": None, "text": "", "sections": [], "reason": ft.UNAVAILABLE})


class NumbersTest(unittest.TestCase):
    def check(self, xml, expected):
        self.assertEqual(text_of(f"<p>{xml}</p>").split("\n")[-1], expected)

    def test_citation_numbers(self):
        cite = '<xref ref-type="bibr" rid="b{0}">{0}</xref>'.format
        self.check(f"for 12 weeks<sup>{cite(14)}</sup> of", "for 12 weeks [ref] of")
        self.check(f"to 12<sup>{cite(14)},{cite(15)}&#8211;{cite(17)}</sup>.", "to 12 [ref].")
        self.check(f"gain of 5% [{cite(3)}, {cite(4)}], or 2 kg ({cite(5)}).", "gain of 5% [ref], or 2 kg [ref].")
        self.check('12<xref ref-type="bibr" rid="b1"><sup>14</sup></xref> weeks', "12 [ref] weeks")
        self.check("12 weeks<sup>14</sup>", "12 weeks¹⁴")
        self.check('by <xref ref-type="bibr" rid="b1">Ek et al. (2020)</xref> in 12', "by Ek et al. (2020) in 12")

    def test_raised_and_lowered_figures(self):
        self.check("3.2 &#215; 10<sup>&#8722;3</sup>", "3.2 × 10⁻³")
        self.check("10<sup>&#8211; 5</sup> and 10<sup>-2.7</sup>", "10⁻⁵ and 10^-2.7")
        self.check("30 kg/m<sup>2</sup>, 1<sup>st</sup> set", "30 kg/m², 1st set")
        self.check("VO<sub>2</sub>max, BF<sub>10</sub> = 0.8", "VO₂max, BF₁₀ = 0.8")
        self.check('0.17<sup>a</sup>, 0.18<xref ref-type="table-fn" rid="f">1</xref>, 0.19<sup>*</sup>', "0.17^a, 0.18¹, 0.19*")

    def test_tags_and_spaces_inside_a_number(self):
        self.check("<bold>0</bold>.<bold>05</bold> and 1<italic>.</italic>94", "0.05 and 1.94")
        self.check("0.\u200b05 and \n 24.3&#8201;&#177;&#8201;1.6&#160;kg", "0.05 and 24.3 ± 1.6 kg")
        # The checker reads these as one number and as a minus sign because of the thin space.
        self.check("1&#8201;940 kcal, &#8722;&#8201;0.21", "1\u2009940 kcal, \u2212\u20090.21")

    def test_signs_and_ranges(self):
        for figures in ("\u22120.90 [-1.17, 0.67]", "60\u201380% 1RM", "p < .001", "\u2265 80 %", "\u00b1 2.33", "1,234.5"):
            self.check(figures.replace("<", "&lt;"), figures)

    def test_formulas(self):
        self.check("<inline-formula><mml:math><mml:mi>p</mml:mi><mml:mo>=</mml:mo><mml:mn>0</mml:mn><mml:mo>.</mml:mo><mml:mn>03"
                   "</mml:mn></mml:math></inline-formula>", "p=0.03")
        self.check("<mml:math><mml:msup><mml:mn>10</mml:mn><mml:mrow><mml:mo>&#8722;</mml:mo><mml:mn>3</mml:mn></mml:mrow></mml:msup>"
                   "<mml:mo>+</mml:mo><mml:mfrac><mml:mn>1</mml:mn><mml:mn>2</mml:mn></mml:mfrac></mml:math>", "10⁻³+(1)/(2)")
        tex = r"\documentclass[12pt]{minimal}\begin{document}$$%s$$\end{document}"
        for formula, expected in {r"\:p\le\:0.05": "p≤ 0.05", r"{\eta\:}_{p}^{2}=0.12": "η p²=0.12", r"\frac{0.5}{2}": "0.5/2",
                                  r"{\dot{\text {VO}}_{2}}": "VO₂"}.items():
            self.check(f"<inline-formula><tex-math>{tex % formula}</tex-math></inline-formula>", expected)
        both = f"<alternatives><tex-math>{tex % 'p=0.03'}</tex-math><mml:math><mml:mi>p</mml:mi><mml:mo>=</mml:mo><mml:mn>0.03</mml:mn></mml:math></alternatives>"
        self.check(both, "p=0.03")


class TableTest(unittest.TestCase):
    def lines(self, *args, **parts):
        return text_of(table(*args, **parts)).split("\n")[3:]

    def test_heads_over_several_rows_are_joined(self):
        head = ('<tr><th rowspan="2">Lift</th><th colspan="2">Sets of 10</th></tr>'
                "<tr><th>Before</th><th>After</th></tr>")
        rows = "<tr><td>Squat (kg)</td><td>82.14 &#177; 32.39</td><td>106.43 &#177; 30.61</td></tr>"
        self.assertEqual(self.lines(rows, foot="<fn><label>a</label><p>Estimated.</p></fn>", head=head), [
            "Table 2: Strength. Mean and SD.", "Lift | Sets of 10, Before | Sets of 10, After",
            "Squat (kg) | 82.14 ± 32.39 | 106.43 ± 30.61", "^a Estimated.",
        ])

    def test_merged_and_empty_cells_stay_in_their_columns(self):
        rows = ('<tr><td colspan="4"><bold>Strength</bold></td></tr>'
                '<tr><td rowspan="2">Squat</td><td>Heavy</td><td>24.29</td><td rowspan="2">0.04</td></tr>'
                "<tr><td>Light</td><td/></tr>"
                '<tr><td>Bench</td><td colspan="2">same<break/>both</td><td>0</td></tr>'
                "<tr><td>0</td><td>0</td><td>0</td><td>0</td></tr>")
        self.assertEqual(self.lines(rows)[1:], [
            "Strength", "Squat | Heavy | 24.29 | 0.04", "Squat | Light | | 0.04", "Bench | same both | same both | 0", "0 | 0 | 0 | 0"])

    def test_a_row_that_stops_before_a_merged_cell_keeps_its_place(self):
        rows = '<tr><td>Squat</td><td>8</td><td rowspan="3">0.04</td></tr><tr><td>Bench</td></tr><tr><td>Row</td><td>9</td></tr>'
        self.assertEqual(self.lines(rows)[1:], ["Squat | 8 | 0.04", "Bench | | 0.04", "Row | 9 | 0.04"])

    def test_a_cell_with_an_odd_span_is_one_cell(self):
        for span in ("two", "", "0", "-1", "1.5", "100%", "99999"):
            rows = f'<tr><td colspan="{span}">Squat</td><td rowspan="{span}">82.14</td></tr><tr><td>Bench</td><td>64</td></tr>'
            self.assertEqual(self.lines(rows)[1:], ["Squat | 82.14", "Bench | 64"], span)

    def test_a_formula_with_a_part_missing_is_still_read(self):
        for tag in ("mfrac", "msup", "msub", "msubsup"):
            self.assertIn("0.03", text_of(f"<p>p = <mml:math><mml:{tag}><mml:mn>0.03</mml:mn></mml:{tag}></mml:math></p>"), tag)

    def test_a_table_that_is_only_a_picture_says_so(self):
        picture = '<table-wrap><label>Table 1</label><caption><p>Results</p></caption><graphic xlink:href="t1.jpg"/></table-wrap>'
        self.assertIn("Table 1: Results\n(This table is only available as a picture)", text_of(picture))

    def test_a_borrowed_table_is_left_out(self):
        rows = "<tr><td>82.14</td></tr>"
        borrowed = text_of(FULL + table(rows, extra=licence(words="Reproduced with permission from Elsevier.")))
        self.assertIn("Table 2: left out, because it has its own copyright", borrowed)
        self.assertNotIn("82.14", borrowed)
        own = "<permissions><copyright-holder>John Wiley</copyright-holder></permissions>"
        self.assertIn("82.14", text_of(table(rows, extra=own)))


class PartsTest(unittest.TestCase):
    def test_the_order_and_what_is_left_out(self):
        text = text_of(
            '<sec><label>1.</label><title>1. Results</title><p>Main.</p><sec><title>1.1. Strength</title><p>More.</p>'
            '<fig><label>Fig. 1</label><caption><p>Flow of 14 people.</p></caption><alt-text>alt</alt-text></fig></sec></sec>'
            '<sec><title>Contributions of volume</title><p>Kept.</p></sec>',
            front='<abstract><title>Abstract</title><p>Short.</p></abstract><abstract abstract-type="graphical"><p>Picture</p></abstract>'
                  '<funding-group><funding-statement>No funding.</funding-statement></funding-group>'
                  '<contrib-group><contrib><name><surname>Ek</surname></name></contrib></contrib-group>',
            back='<ack><title>Acknowledgements</title><p>Thanks.</p></ack>'
                 '<notes><title>Declarations</title><notes><title>Competing interests</title><p>None.</p></notes>'
                 "<notes><title>Authors&#8217; contributions</title><p>AB wrote it.</p></notes></notes>"
                 '<fn-group><fn fn-type="con"><p>CD helped.</p></fn><fn><p>Registered: NCT01.</p></fn></fn-group>'
                 '<sec><title>Supplementary material</title><p>File S1.</p></sec>'
                 '<ref-list><title>References</title><ref><mixed-citation>Old paper, 1999.</mixed-citation></ref></ref-list>',
            after='<floats-group><fig><label>Fig. 2</label><caption><p>Late.</p></caption></fig></floats-group>'
                  '<sub-article><body><p>Reviewer comments.</p></body></sub-article>')
        self.assertEqual(text, "\n\n".join([
            "Effects of heavy sets", "# Abstract\nShort.", "# Results\nMain.\n## Strength\nMore.\nFig. 1: Flow of 14 people.",
            "# Contributions of volume\nKept.", "# Tables and figures\nFig. 2: Late.", "# Acknowledgements\nThanks.",
            "# Declarations\n## Competing interests\nNone.", "# Notes\nRegistered: NCT01.", "# Funding\nNo funding."]))

    def test_notes_that_are_only_beside_the_authors(self):
        notes = ('<author-notes><corresp>a@example.com</corresp><fn fn-type="equal"><p>Equal work.</p></fn>'
                 '<fn fn-type="COI-statement"><p>Conflicts: none.</p></fn></author-notes>')
        self.assertTrue(text_of(FULL, front=notes).endswith("# Main text\nTen lifters trained.\n\n# Notes\nConflicts: none."))

    def test_lists_and_short_names(self):
        body = ("<p>Aims:<list><list-item><label>1</label><p>Strength</p></list-item><list-item><p>Size</p></list-item></list>end</p>"
                "<def-list><def-item><term>RM</term><def><p>repetition maximum</p></def></def-item></def-list>")
        self.assertIn("Aims:\n- Strength\n- Size\nend\nRM: repetition maximum", text_of(body))


if __name__ == "__main__":
    unittest.main()
