"""
The papers a new one is compared with, and the search for the ones on the same question.

knowledge_base.json holds only papers that a person approved, each summed up in our own words. `use`
says how far a paper can carry a claim: "evidence" measured the thing itself in people, "support"
points the same way with a gap, and "background" explains how something works. `rating` is only for
us, and never goes into a report.

The search counts shared words, and rare ones count more (TF-IDF). On the 343 papers we had
sorted by topic, one of the first five was on the same topic for 85% of them. A small language model
for finding similar texts did worse, with 76%.

Shared words alone can miss the best papers: a study on "repetition targets" says little about "light
and heavy loads". So the closest papers are joined by the closest strong ones on the same topic as the
first. That gives four papers on the right topic instead of three, and a less one-sided picture.
"""

import json
import math
import re
from collections import Counter
from pathlib import Path

from check_report import dig, items_of, text_of
from files import write_text

PATH = Path(__file__).parent / "knowledge_base.json"
FORMAT = 1
USES = ("evidence", "support", "background")
NEEDED = ("pmid", "title", "topic", "says", "finding", "use")
CLOSEST = 6           # papers to compare with, going by their words
SAME_TOPIC = 4        # and strong ones on the topic of the closest
LEAST_ALIKE = 0.06    # below this, papers only share common words

COMMON = set("""a an and are as at be been but by can did do does for from had has have how if in into is it its may more most no not of on
    or than that the their them there these they this those to was we were what when which who will with without after before between both
    during each group groups other over same study studies such than while""".split())


class KnowledgeBaseError(Exception):
    """The knowledge base can't be used."""


class KnowledgeBase:
    def __init__(self, papers, rejected=()):
        self.papers = {paper["pmid"]: paper for paper in papers}
        self.rejected = set(rejected)
        counts = {pmid: Counter(_words(_text(paper))) for pmid, paper in self.papers.items()}
        self.spread = Counter(word for count in counts.values() for word in count)  # in how many papers each word is
        self.vectors = {pmid: self._vector(count) for pmid, count in counts.items()}

    @classmethod
    def load(cls, path=PATH):
        try:
            content = json.loads(path.read_text(encoding="utf-8"))
            if content["format"] != FORMAT:
                raise ValueError(f"format {content['format']} instead of {FORMAT}")
            for paper in content["papers"]:
                empty = [name for name in NEEDED if not paper[name]]
                if empty or paper["use"] not in USES:
                    raise ValueError(f"the entry of {paper['pmid']} isn't complete")
            return cls(content["papers"], content["rejected"])
        except (OSError, ValueError, KeyError, TypeError) as e:
            raise KnowledgeBaseError(f"{path.name} can't be read: {type(e).__name__}: {e}") from None

    def save(self, path=PATH):
        """One line per paper, so the history shows what changed."""
        lines = ",\n".join(json.dumps(self.papers[pmid], ensure_ascii=False) for pmid in sorted(self.papers, key=int))
        write_text(path, f'{{"format": {FORMAT}, "rejected": {json.dumps(sorted(self.rejected, key=int))}, "papers": [\n{lines}\n]}}\n')

    def _vector(self, count):
        weights = {word: (1 + math.log(times)) * math.log(len(self.papers) / self.spread[word]) for word, times in count.items() if self.spread[word]}
        length = math.sqrt(sum(weight ** 2 for weight in weights.values())) or 1
        return {word: weight / length for word, weight in weights.items()}

    def like(self, report):
        """The papers to compare this report with, as (how alike, paper): the closest first, then strong ones on the same topic."""
        asked = self._vector(Counter(_words(_question(report))))
        found = [(sum(weight * vector.get(word, 0) for word, weight in asked.items()), pmid) for pmid, vector in self.vectors.items()]
        own = dig(report, "paper", "pmid")
        found = [(alike, self.papers[pmid]) for alike, pmid in sorted(found)[::-1] if alike > 0 and pmid != own]
        close = [(alike, paper) for alike, paper in found[:CLOSEST] if alike >= LEAST_ALIKE]
        if not close:
            return []
        topic = close[0][1]["topic"]
        more = [(alike, paper) for alike, paper in found[CLOSEST:] if paper["topic"] == topic and paper["use"] == "evidence"]
        return close + more[:SAME_TOPIC]


def _words(text):
    """The words that say something, without most endings, and each pair of neighbours."""
    words = [re.sub(r"(?:ing|ed|es|s)$", "", word) for word in re.findall(r"[a-z]{3,}", text.lower()) if word not in COMMON]
    return words + [" ".join(pair) for pair in zip(words, words[1:])]


def _text(paper):
    return " ".join([paper["title"]] * 3 + [paper["says"]] * 2 + [paper["finding"]])


def _question(report):
    reported = dig(report, "reported")
    results = " ".join(f"{text_of(dig(result, 'outcome'))} {text_of(dig(result, 'text'))}" for result in items_of(dig(reported, "results")))
    return " ".join([text_of(dig(report, "paper", "title"))] * 3 + [text_of(dig(report, "analysis", "headline"))] * 2
                    + [text_of(dig(reported, name, "text")) for name in ("question", "compared")] + [results])
