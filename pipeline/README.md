# Research pipeline

Finds new fitness research on PubMed for the app's Research feature. It runs separately from the app, and nothing in this folder is included in the app build.

## Setup

```
pip install -r requirements.txt
```

Copy `.env.example` to `.env` and fill in your contact email and the keys for the AI models. The NCBI key is optional.

## Daily run

```
python daily.py --first-run    # once, to start the registry
python daily.py                # every day after that
python daily.py --dry-run      # shows the choice, saves nothing
```

Searches PubMed since the last run, records every paper it finds in `data/registry.json`, and chooses today's three or fewer. An AI model writes a report on each, the checker goes over it, and a second model compares it with the paper. Then the report is set next to older papers from the knowledge base, and the feed is built. It also asks PubMed again about every paper that already has a report (see [below](#corrections-and-retractions)). Next to the registry you then find:

- `reports/`: one file per paper
- `feed/`: what the app downloads
- `drafts/`: drafts that didn't pass the checks, with the reasons
- `unread/`: good drafts that no second model was free to read yet

The registry (`registry.py`) is what stops a paper from being written up twice, so keep it safe. Each paper is `waiting`, `published`, `rejected` or `failed`, with the reason. A paper that isn't chosen competes again for five days. A missed day is caught up, up to 30 days back.

To take a report back, delete its file from `reports/` and run again. Phones remove it with their next check. The paper stays `published` in the registry, so it won't be written up a second time. The very last report can't be taken back like this, because a feed without any report is never built.

### When something goes wrong

A run can be stopped at any moment and started again. Everything is saved as soon as it is done, and a second run on the same day only fills the places that are left. A paper that has to wait doesn't use up its place: the next best one gets a turn, until there is no time left (about two and a half hours) or OpenRouter's models have given 24 answers.

| What happens | What the run does |
|---|---|
| PubMed is down, or most of its records can't be read | Tries four times, then stops without changing anything. The next run searches the missed days too. |
| The full text can't be reached | The paper waits for the next day. It never quietly falls back to the abstract. |
| A model is busy | Asks the good models again for up to two hours in all, then the backups. When a report needs a second model, it waits only 5 minutes for a good one. |
| A model gives a bad answer | Asks it once more later. After five bad answers it is left out for the rest of the run. |
| A model is no longer offered | Goes on without it and tells you. |
| OpenRouter's free requests are used up | Goes to Groq at once. Its free plan has no room for a full paper, so those wait for the next day. |
| A key is missing or refused, or every answer from a provider is bad | Goes on with the other provider and tells you. |
| No model answers | The paper waits for the next day, for up to 15 days. That doesn't count as a try. |
| No second model is free to read a report | The draft is kept in `unread/`, and the next day it only has to be read. |
| A report has problems, found by the checker or by the second model | The model gets the list and one chance to correct it. Then a second model starts fresh. After three days like that the paper is given up. |
| A comparison with older papers can't be made | The report goes out without it, and the comparison is added on the first day that it works. After three bad ones it is given up. |
| Our own code fails on a paper | The other papers go on, and you are told where it went wrong. |
| The feed can't be built | The feed that was published stays as it is, and you are told which file is wrong. |
| Report files have gone missing | The feed is built without them, and you are told how many there were before. |

When a person has to look at something, the run lists it under `NEEDS YOU` and ends with exit code 1. That also happens after three days without a new report. The log also says how often each model answered, gave a bad answer or was busy.

### Corrections and retractions

A paper can be corrected or retracted long after its report went out. `recheck.py` looks for that every day, changes the status in the report, and tells you to read it again. The report itself is never removed. The older papers it was compared with are checked too: if one of them is retracted, the report gets a new comparison without it.

It only ever adds a warning. If PubMed takes one back, or if the journal has published an "expression of concern" (a sign that something may be wrong), you are told every day until you change the report by hand. The message says how. If you change a status by hand, write the reason in its `note`. The run then leaves it alone, unless the paper is retracted.

## Fetch new papers

```
python pubmed_fetcher.py --query "resistance training hypertrophy" --days 7
```

Results go to `data/corpus.json`, which git ignores. Running it again only adds papers that aren't there yet. Papers saved by an older version are fetched again to fill in new details.

Each paper has its study design, taken from PubMed's label or read from the title and abstract (`study_design.py`). It is null when neither is clear. Records with `is_notice` are corrections or retraction notices, not studies.

## Choose the papers

`choose_papers.py` holds the searches and the rules: `SEARCHES`, `why_not(paper)`, which gives the reason a paper is left out, and `pick(papers)`, which returns the day's best three or fewer. Papers about muscle growth come first, then other lifting, then general fitness. Study design and how much the participants are like people who lift also count. What a study found never does.

The rules read only the title and abstract, so expect a wrong pick now and then. After changing them, run them on a month of papers and read the list.

## Get the text of a paper

`full_text.py` has `get_source(client, paper)`, which returns the text a report is written from. It uses the full text from PubMed Central when the paper's licence is CC0, CC BY, CC BY-SA, CC BY-NC or CC BY-NC-SA, and the abstract otherwise. `reason` says why the full text wasn't used.

When PubMed Central can't be reached, `basis` is null and there is no text. Leave the paper for the next day.

## Write a report

`write_report.py` has the instructions for the model and the format of its answer. The model only gets the paper's text. Title, authors, IDs, dates and licence are filled in by code.

`review_report.py` has a second model compare every report that passes the checker with its paper. It catches wrong meaning, such as "both improved" told as "only one improved". It has to quote the report and the paper for each mistake, and quotes that aren't real don't count.

`models.toml` lists the good models, the backups and the models that read the reports, in the order they are asked. The run stops if one of them isn't free.

What that takes, measured on 25 December 2026, before there was a second model and a comparison:

- A report took one or two answers, and a run of three reports four or six. When a report fails the check, a second model gets two more. After 24 answers from OpenRouter a run starts no new paper.
- OpenRouter gives 50 free answers a day for all its free models together, and starts again at 00:00 UTC. A busy answer doesn't count.
- Groq takes 8,000 tokens a minute for each model, which is enough for an abstract but not for a full paper. Qwen gives 100 answers a day there, and only about 1,000 tokens of answer a minute. Beyond that Groq refuses the question, and the next model gets it.
- A run took between 27 and 59 minutes. Nearly all of that was waiting for busy models.

Change the instructions or the models only together with a test: let the new version write about a few papers you know, and read the drafts against the papers.

## Compare with older papers

`knowledge_base.json` holds the papers a new one is compared with, each approved by a person and summed up in our own words. `use` says how far a paper can carry a claim: `evidence`, `support` or `background`.

`knowledge_base.py` finds the closest six by the rare words they share with the report, and adds up to four strong ones on the same topic as the first. `compare_research.py` has a model say for each one whether it agrees, disagrees, is only related or is about something else. Code makes the verdict from that:

- "Supports" and "conflicts" take at least one `evidence` paper. With only weaker ones the report "adds detail".
- If related papers point both ways, the verdict is "mixed" and both sides are shown. At most five papers are listed, and the two sides take turns.
- A study that couldn't tell never supports or conflicts with anything.
- Papers that PubMed lists as retracted are left out.

A second model checks the comparison too. Old reports without one get theirs in the next run.

To add papers that got a report:

```
python approve_papers.py                       # asks about each one, the newest first
python approve_papers.py --yes 123 --no 456    # without questions
```

A paper you say no to never comes back. Commit `knowledge_base.json` to `main` afterwards.

## Check a report

```
python check_report.py report.json --text paper.txt --basis full_text --licence "CC BY 4.0"
```

Compares a report with the format, PubMed's record in `data/corpus.json` and the text it was written from. Without `--text` it only checks the format. It can't tell when a real figure is used in the wrong place, or when a model followed orders that were hidden in a paper, so read a few reports now and then.

## Build the feed

```
python build_feed.py reports/ feed/
```

Writes one file per month, with its version in the name, and `index.json`. Files only change when their reports do, and one bad report stops the build. Always build into the folder that was published last time, once per publish, because phones may still ask for the files of the index before. After editing a sample report, rebuild the app's sample feed:

```
python build_feed.py ../frontend/src/research/sampleFeed/reports ../frontend/src/research/sampleFeed
```

## Tests

```
python -m unittest discover tests
```
