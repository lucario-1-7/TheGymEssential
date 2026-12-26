# Feature: Research

> Short reports on new fitness studies from PubMed, written by an AI model and read in a mode of their own.

---

## What the user does

1. Tap **Research** on the switch on Home. The app turns into Research, with its own colors and tabs
2. **New** has the reports they haven't read yet, at most three a day. Opening one or tapping "Mark as read" moves it to **Old**
3. Tap a card to read the report. It then moves to **Old**, which has search and category filters
4. Tap **Save** on a report to find it under **Saved**
5. Tap **Train** to go back to the page they left, for example in the middle of a workout

Reports are downloaded once and can be read offline after that.

---

## The big picture (two halves that never meet)

```
Once a day, on GitHub                              On every phone

PubMed                                             ResearchLayer.jsx  (the mode and its pages)
   │                                                   ▲
   ▼                                                   │
pipeline/daily.py                                  feed/store.js      (what the pages see)
   chooses up to 3 papers                              ▲
   an AI model writes the reports                      │
   they are checked, and compared with older ones  feed/download.js   (fetches what changed)
   │                                               feed/checkFeed.js  (keeps what is usable)
   ▼                                                   ▲
feed: index.json + one file per month  ──────────▶  GitHub Pages (plain files, no server)
```

The app never talks to PubMed or to an AI model, and holds no keys. It only downloads finished files, the same ones for everybody. Nothing about the user is sent anywhere.

This page is about the app's half. The other one is explained in [`pipeline/README.md`](../pipeline/README.md), and `.github/workflows/research.yml` runs it every day.

---

## What is in the feed

`index.json` lists the months. Each month is a file with its version in the name:

```json
{ "format": 1, "generated": "...", "months": [
  { "month": "2026-12", "file": "2026-12.d89044a135f0.json", "reports": 3, "version": "d89044a135f0" }
] }
```

So a phone reads one small file, compares the versions, and only downloads the months that changed.

A report is split by **who the information comes from**:

| Part | What it holds | Who fills it in |
|---|---|---|
| `paper` | Title, authors, journal, IDs, licence | Code, copied from PubMed |
| `reported` | What the study did and found | The AI model, only from the paper's text |
| `analysis` | Headline, summary, how much weight to give it, "For your training" | The AI model's reading of it |

---

## Getting new reports

`refresh()` in `feed/store.js` runs when Research opens and when the app comes back to the screen. It skips the check if the last good one was less than 30 minutes ago.

1. Download `index.json` and check it (`checkIndex`)
2. Download the months whose version is new, newest first, three at a time
3. Check every report (`checkMonth`). One that is unusable is left out, and the last good copy on the phone stays (`monthRows`)
4. Store each month together with its version, in one transaction

The check ends as `idle`, `offline`, `failed` or `app_update_needed`. In every case, what was on the phone before is still there. `SyncNotice.jsx` shows the message.

**Why check files we made ourselves?** Because they come over the internet. A hotel's Wi-Fi login page also answers with status 200. And a wrong type in one field would crash the page that reads it.

---

## Where things are stored

| Data | Database | In the Drive backup? |
|---|---|---|
| Downloaded reports | `thegymessential-research` (`feed/feedDb.js`) | No, they can be downloaded again |
| Which reports are read or saved | `reportState` in the main database (`local/db.js`) | Yes |

Restoring a backup replaces every other table, but `reportState` is **merged** (`local/reportState.js`): once read, always read, and for saved the latest change wins. That is why unsaving a report is stored with its time too.

---

## The switch between Train and Research

`ResearchLayer` is a layer over the tracker, not another page inside `<Layout>`. The tracker stays mounted underneath, so going back is instant and nothing is lost.

- **Addresses:** Research uses `/research/new`, `/research/old`, `/research/saved` and `/research/report/:id`. `App.jsx` keeps the tracker at its own last address while one of these is open.
- **History:** opening Research adds one entry, changing tabs replaces it, and a report adds one more. So going back always ends on the tracker page the user left. The app always starts in the tracker.
- **Android's back button** closes an open report and otherwise does nothing, so it never switches modes (`android.js`).
- **The circle** that grows from the switch is a round box that is scaled up, while the page in it is scaled down by as much (`wipe.js`). Animating a `clip-path` looks the same, but then the phone has to draw the whole screen again for every frame.
- **The first tap** has little left to do, because the pages are built out of sight soon after the app has started.
- **Loading:** everything only Research needs is behind one `import()` (`loadResearch()` in `lib/researchMode.js`), which keeps it out of the bundle the tracker starts with. `lib/researchBadge.js`, the unread count on the switch, may only import the database, or all of Research would come along.

The colors are set on the class `.research` in `index.css`, with the same variable names as the tracker's. Shared components change color without knowing about it.

---

## The report page

`pages/Report.jsx` shows, in this order:

| Section | Component | Worth knowing |
|---|---|---|
| Headline, labels, links, summary | `Report.jsx` | The app builds the links from the PubMed ID and DOI, so a model can't link to a wrong page |
| What this paper found | `PaperFindings.jsx`, `ResultBars.jsx` | Only the first result gets bars, with "Clear difference" or "Difference unclear" next to them |
| What existing research shows | `ExistingResearch.jsx` | Older papers from `pipeline/knowledge_base.json`, each with "Agrees", "Disagrees" or "Related". Code makes the verdict from those, not the model. It says so if there was nothing to compare with |
| How much weight to give it | `EvidenceWeight.jsx` | A word with a reason and a caveat, never a score |
| For your training | `Takeaway.jsx` | Turns red if the paper was retracted |

A report stays in the app for good. If its paper is retracted later, the pipeline changes `status`, and the page puts "Retracted" before the headline, hides the bars and shows a notice. If the user had already read it, New also lists it under "Recently retracted" until they open it again. The phone remembers that as `retraction_seen`, next to read and saved, so it goes into the Drive backup too.

---

## Trying it with made-up answers

`npm run dev` uses the five reports in `sampleFeed/` (set by `VITE_RESEARCH_FEED` in `frontend/.env.development`), and New gets buttons to act out problems such as no internet or a broken feed. The samples go into a database of their own, so they can never show up as real reports.

`VITE_RESEARCH_FEED_URL` points the app to another feed.

The tests need no browser: `node --test "tests/*.test.js"` in `frontend/`.

---

## Files to edit for common changes

| Change | File(s) |
|---|---|
| Change what a report looks like | `research/pages/Report.jsx` and the components in the table above |
| Add a field to the reports | `pipeline/write_report.py`, `pipeline/check_report.py`, then `feed/checkFeed.js` and the page. Older apps ignore fields they don't know |
| Check for new reports more or less often | `feed/store.js` → `RECENT` |
| Change the colors | `index.css` → `.research` |
| Add a tab | `lib/nav.js` → `researchTabs`, `research/screens.js` → `tabPages` |
| Change which papers are chosen | `pipeline/choose_papers.py` |
| Change which AI models write and check | `pipeline/models.toml` |
| Add papers to compare with | `python pipeline/approve_papers.py` |
