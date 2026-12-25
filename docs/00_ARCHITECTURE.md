# Architecture Overview

> Read this first. It gives you the mental model you need before diving into any single feature.

---

## How the app is structured (the 30-second version)

```
User clicks something in the UI (React page)
        │
        ▼
Page calls  get() / post() / del()   from   api/index.js
        │
        ▼
api/index.js calls  dispatch()        from   local/localApi.js
        │
        ▼
localApi.js  matches the URL to a handler (like a mini server router)
        │
        ▼
Handler reads/writes the IndexedDB database    via   local/db.js  (Dexie)
        │
        ▼
Returns data back up the chain  →  page updates React state  →  UI re-renders
```

Every single data operation in the workout tracker follows this exact path. Once you understand this chain, you understand the core of the entire codebase. The one feature that works differently is [Research](10_RESEARCH.md), which downloads its reports as files.

---

## The key insight: a fake HTTP server inside the browser

The app **used to** have a real Python backend (the `backend/` folder — it's still in the repo). Pages would call `fetch('/sessions/...')` and talk to a FastAPI server over HTTP.

When the app moved to local-first (all data on-device), instead of rewriting every page, the developer did something clever:

1. **`api/index.js`** still exposes `get()`, `post()`, `put()`, `patch()`, `del()` — same function signatures the pages always called.
2. But instead of doing a `fetch()` to a server, it calls `dispatch()` in `localApi.js`.
3. **`localApi.js`** has a **route table** (an array of regex patterns) that works exactly like a server router. It matches the URL path and calls the right handler function.

**Why this matters for you:** When you want to change a feature, you trace the path from the page → through `api/index.js` → into `localApi.js` → find the handler → see what database tables it touches.

---

## File map (where everything lives)

```
frontend/src/
├── main.jsx                  ← App entry point, mounts React
├── App.jsx                   ← Route definitions (URL → page component)
├── index.css                 ← Theme colors (CSS variables)
│
├── api/
│   └── index.js              ← The "fake HTTP client" — get/post/put/patch/del
│
├── local/
│   ├── db.js                 ← Database schema + export/import + seeding
│   ├── localApi.js           ← The "fake server" — route table + all handlers
│   ├── analytics.js          ← Pure math: e1RM, plateau detection, suggestions
│   ├── reportState.js        ← Combines read and saved research reports when restoring a backup
│   ├── seed.js               ← Static exercise catalog (muscle groups + exercises)
│   └── retiredExercises.js   ← Names dropped from the catalog, removed from phones if unused
│
├── pages/                    ← One file per screen
│   ├── Dashboard.jsx         ← Home screen: today's plan, volume, recent sessions
│   ├── Session.jsx           ← Live workout logging (the core feature)
│   ├── Workouts.jsx          ← Create/edit/activate workout programs
│   ├── Exercises.jsx         ← Browse/search/create/edit/delete exercises
│   ├── History.jsx           ← Past sessions + missed days timeline
│   ├── Progress.jsx          ← Per-exercise charts (e1RM, volume, top weight)
│   ├── Bodyweight.jsx        ← Log and chart bodyweight
│   ├── Backup.jsx            ← Google Drive backup/restore
│   ├── More.jsx              ← Links to every page without its own bottom tab
│   └── Outlines.jsx          ← Placeholder page (not built yet)
│
├── components/
│   ├── Layout.jsx            ← Shell: sidebar (desktop) + bottom tabs with a sliding bubble (mobile)
│   ├── Page.jsx              ← Wraps every page: hides it (or shows a spinner) until loaded
│   ├── PageStack.jsx         ← Shows the current page and slides between pages
│   ├── ExerciseImage.jsx     ← Exercise picture, or a "New" tile for custom ones without one
│   ├── Onboarding.jsx        ← First-launch: restore from Drive or start fresh
│   ├── Popup.jsx             ← Auto-dismissing notification toast
│   ├── TrendChart.jsx        ← Line chart; loads Recharts (TrendChartImpl.jsx) only when needed
│   └── ui/                   ← shadcn/ui primitives (Button, Card, Input, etc.)
│
├── research/                 ← Research mode, see 10_RESEARCH.md
│   ├── ResearchLayer.jsx     ← The mode itself, a layer over the tracker
│   ├── pages/                ← New, Old, Saved and the report page
│   ├── feed/                 ← Downloads, checks and stores the reports
│   └── sampleFeed/           ← Five reports for trying it without the real feed
│
├── auth/
│   └── AuthContext.jsx       ← Stub: always returns a fixed local user (no login)
│
├── lib/
│   ├── googleAuth.js         ← OAuth token provider (web GIS + native PKCE)
│   ├── driveBackup.js        ← Backup/restore via Drive REST API
│   ├── nav.js                ← Page links for Layout and More, and page order for slides
│   ├── pageTransition.js     ← Lets pages wait for PageStack's slide to end
│   ├── sessionTimer.js       ← Cardio timer that survives leaving the page
│   ├── bootScreen.js         ← Fades out the opening screen from index.html
│   ├── haptics.js            ← Phone vibration on set log / PR celebration
│   └── utils.js              ← cn() helper for Tailwind class merging
│
└── assets/                   ← Static images (emoji PNGs, etc.)
```

---

## The database (12 tables)

All data lives in IndexedDB via [Dexie.js](https://dexie.org/). The schema is defined in `db.js`:

| Table | What it stores | Key relationships |
|---|---|---|
| `muscleGroups` | chest, lats, quads, etc. | Referenced by `exerciseMuscles` |
| `exercises` | Barbell bench press, Pull up, etc. | Referenced by `exerciseMuscles`, `programExercises`, `sessionExercises` |
| `exerciseMuscles` | Which muscles an exercise targets | Links `exercises` ↔ `muscleGroups` |
| `programs` | Workout programs (e.g. "PPL") | Has many `programDays` |
| `programDays` | Each day in a program (Mon=Push, Tue=Pull...) | Has many `programExercises` |
| `programExercises` | Which exercise goes on which day | Links `programDays` ↔ `exercises` |
| `sessions` | A single workout session (date, RPE, notes) | Has many `sessionExercises` |
| `sessionExercises` | An exercise within a session | Has many `setLogs` |
| `setLogs` | One set: weight, reps, RIR, side, warmup flag | Belongs to a `sessionExercise` |
| `bodyweightLogs` | Daily bodyweight entries | Standalone |
| `missedSessions` | Scheduled days the user skipped | Standalone |
| `reportState` | Which research reports were read or saved | Standalone |

Downloaded research reports are in a second database, so that they don't end up in the backup.

### How they relate (simplified)

```
Program  ──has many──▸  ProgramDay  ──has many──▸  ProgramExercise
                                                        │
                                                   exercise_id
                                                        │
Session  ──has many──▸  SessionExercise  ──has many──▸  SetLog
                              │
                         exercise_id
                              │
                         Exercise  ──has many──▸  ExerciseMuscle  ──▸  MuscleGroup
```

---

## How the startup sequence works

Every page keeps a `loading` flag, clears it once all its first reads are done, and passes it to
`<Page loading={loading}>`. That way a page never appears empty and then fills up. When adding a
read to `localApi.js`, fetch rows for many ids at once with `rowsBy()`, not one id per query: the
latter gets slower with every workout logged.

1. Browser loads `index.html` → it has `<div id="root">` and `#boot`, an opening screen in plain HTML that shows before any JavaScript loads.
2. `main.jsx` picks up that div and renders the entire React app into it.
3. `main.jsx` wraps everything in: `StrictMode > RouterProvider > AuthProvider > App`
4. `App.jsx` defines all routes. The `<Layout>` component wraps every page.
5. The **first time any API call happens**, `localApi.js` runs `ensureSeeded()` from `db.js`, which populates the exercise catalog if it's empty.
6. The first page wrapped in `<Page>` finishes loading its data and fades the opening screen out.
7. `Onboarding.jsx` shows up on first launch (checked via `localStorage`) to offer a Drive restore.

---

## The backend (reference only)

The `backend/` folder contains the **old** Python/FastAPI server. It's not used by the current app, but it's in the repo for reference. The structure mirrors the local layer:

| Backend file | Local equivalent |
|---|---|
| `backend/models.py` (SQLAlchemy) | `local/db.js` (Dexie schema) |
| `backend/routers/sessions.py` | `localApi.js` → `handlers.createSession`, `handlers.logSet`, etc. |
| `backend/analytics.py` | `local/analytics.js` |
| `backend/schemas.py` (Pydantic) | No equivalent (JS is untyped) |

---

## Navigation structure

```
Bottom tabs (mobile) / Sidebar (desktop):
├── Home (/)           → Dashboard.jsx
├── History (/history) → History.jsx
├── Progress (/progress) → Progress.jsx
└── More ▾
    ├── My Workouts (/workouts) → Workouts.jsx
    │   └── Create / edit (/workouts/new, /workouts/:programId/edit) → ProgramBuilder.jsx
    ├── Workout Outlines (/outlines) → Outlines.jsx
    ├── Bodyweight (/bodyweight) → Bodyweight.jsx
    ├── Exercises (/exercises) → Exercises.jsx
    └── Backup (/backup) → Backup.jsx

Special:
├── /session/:sessionId → Session.jsx  (navigated to programmatically)
└── /research/...       → ResearchLayer.jsx  (the switch on Home, with tabs New, Old and Saved)
```

---

## Next steps

Now that you have the big picture, jump to any feature guide:

- [01: Workout Sessions & Set Logging](01_SESSIONS_AND_SET_LOGGING.md) — the core feature
- [02: Workout Programs](02_WORKOUT_PROGRAMS.md) — creating and using training plans
- [03: Exercise Catalog](03_EXERCISE_CATALOG.md) — the exercise library
- [04: Dashboard & Volume Tracking](04_DASHBOARD_AND_VOLUME.md) — the home screen
- [05: Progress & Analytics](05_PROGRESS_AND_ANALYTICS.md) — charts, PRs, plateau detection
- [06: History & Missed Sessions](06_HISTORY_AND_MISSED.md) — reviewing past workouts
- [07: Bodyweight Tracking](07_BODYWEIGHT.md) — logging body weight
- [08: Google Drive Backup](08_BACKUP_AND_AUTH.md) — backup, restore, OAuth
- [09: Layout, Theming & Shared Components](09_LAYOUT_AND_THEMING.md) — the visual shell
- [10: Research](10_RESEARCH.md) — reports on new studies, and how they reach the phone
