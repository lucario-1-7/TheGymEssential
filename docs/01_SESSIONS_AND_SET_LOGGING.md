# Feature: Workout Sessions & Set Logging

> This is the heart of the app. Everything else exists to support this feature.

---

## What the user does

1. From the Dashboard, clicks **"Start session"**
2. Lands on the Session page with today's planned exercises pre-loaded
3. For each exercise, enters **weight**, **reps**, **RIR** (reps in reserve), and optionally a comment
4. Clicks **"Log set"** → the set appears in the exercise's history
5. If they hit a new PR, a celebration popup appears with haptic buzz
6. They can add more exercises or delete sets as they go

---

## The complete code path: "Log a set"

Here's exactly what happens when you fill in "80kg × 8 reps @ RIR 2" and click "Log set":

### Step 1: The form and button (Session.jsx, line ~385)

```jsx
// Session.jsx — ExerciseBlock component
<Button onClick={handleLog}>Log set</Button>
```

### Step 2: handleLog builds the data (Session.jsx)

```jsx
async function handleLog() {
  // guard: reps are required (at least one side for a unilateral exercise)
  const base = {
    set_number: nextSetNumber,          // auto-incremented (1, 2, 3...)
    weight_kg: parseFloat(weight) || null,
    rir: form.rir === '' ? null : parseInt(form.rir),  // "2" → 2
    is_warmup: form.is_warmup,          // checkbox boolean
    notes: form.notes || null,          // optional comment
  }

  // For bilateral exercises (most exercises):
  await onLogSet({ ...base, reps: parseInt(form.reps), side: 'both' })

  // For unilateral exercises (e.g. dumbbell curls), logs TWO rows, left and right.
  // They share one weight and one RIR:
  // await onLogSet({ ...base, reps: parseInt(form.reps_left), side: 'left' })
  // await onLogSet({ ...base, reps: parseInt(form.reps_right), side: 'right' })
}
```

**Key design decision:** Unilateral exercises log **two separate database rows** (one left, one right) with the same `set_number`. This is how the app tracks left/right strength asymmetry.

### Step 3: onLogSet calls the parent's logSet (Session.jsx)

```jsx
// This is the parent Session component's function, passed as a prop to ExerciseBlock
async function logSet(sessionExerciseId, exerciseId, setData) {
  // ---- THE API CALL ----
  const { is_pr, ...newSet } = await post(`/sessions/exercises/${sessionExerciseId}/sets`, setData)
  //  This path goes to api/index.js → localApi.js → handlers.logSet
```

### Step 4: api/index.js passes it through (api/index.js, line 8)

```js
export async function post(path, body) { return dispatch('POST', path, body) }
```

This is just a thin wrapper. It calls `dispatch` in `localApi.js`.

### Step 5: localApi.js route matching (localApi.js, lines 485, 502-513)

```js
// The route table (line 485):
['POST', /^\/sessions\/exercises\/([^/]+)\/sets$/, (m, body) => handlers.logSet(m[1], body)],
//                                 ^^^^^^^^
//                        captured group = sessionExerciseId

// The dispatch function (line 502):
export async function dispatch(method, rawPath, body) {
  // ensure database is seeded on first call
  if (!seededOnce) seededOnce = ensureSeeded()
  await seededOnce

  const [path, qs] = rawPath.split('?')
  // loop through routes, try each regex until one matches
  for (const [m, re, handler] of routes) {
    if (m !== method) continue
    const match = path.match(re)
    if (match) return handler(match, body, query)
  }
}
```

The path `/sessions/exercises/abc-123/sets` matches the regex, capturing `abc-123` as the session exercise ID.

### Step 6: handlers.logSet writes to the database (localApi.js)

```js
logSet: async (seId, body) => {
  const row = { id: uuid(), session_exercise_id: seId, /* ...the set's fields */ }

  const isPr = await db.transaction('rw', db.sessions, db.sessionExercises, db.setLogs, async () => {
    const se = await db.sessionExercises.get(seId)
    if (!se) throw new LocalError('Session exercise not found', 404)
    const best = heaviestSet(await exerciseHistory(se.exercise_id))  // the best BEFORE this set
    await db.setLogs.add(row)                                        // write to IndexedDB
    return !row.is_warmup && row.weight_kg > (best?.weight_kg ?? 0)
  })
  return { ...setOut(row), is_pr: isPr }
},
```

**Why the PR check lives here and not on the page:** the page only knows what it last loaded, which can be out of date. The database is the source of truth, and doing the read and the write in one transaction means nothing can slip in between. So 80 kg then 75 kg celebrates once, and so does a left and right side at the same weight.

### Step 7: Back in Session.jsx, update state and celebrate

```jsx
// Update React state so the set appears on screen immediately
setSession(prev => ({
  ...prev,
  session_exercises: prev.session_exercises.map(se =>
    se.id === sessionExerciseId
      ? { ...se, sets: [...(se.sets || []), newSet] }  // append the new set
      : se
  ),
}))

if (is_pr) {
  setShowPr(true)         // show celebration popup
  celebrate()              // haptic buzz (2 heavy impacts + success notification)
} else {
  tapLight()               // gentle haptic tap
}

await refreshSuggestion(exerciseId)   // the Personal Best card may have changed
```

---

## Starting a session

### From Dashboard "Start session" button (Dashboard.jsx, lines 74-78)

```jsx
async function startSession() {
  const today = new Date().toISOString().split('T')[0]   // "2026-07-12"
  const session = await post(`/sessions/${USER_ID}`, { date: today })
  navigate(`/session/${session.id}`)                     // redirect to session page
}
```

This creates a **new empty session** in the database, then navigates to it.

### Auto-populating from today's program (Session.jsx + localApi.js)

When the Session page opens a session that has no exercises, it makes one call:

```jsx
s = await post(`/sessions/detail/${sessionId}/populate`)
```

`handlers.populateSession` then does the work in a single transaction:

```js
await db.transaction('rw', [...tables], async () => {
  if (session.is_cardio) return                                 // cardio only shows a timer
  if (await db.sessionExercises.where('session_id').equals(sid).count()) return  // already filled
  const plan = await handlers.todaysPlan()
  if (plan.is_rest) return
  await db.sessionExercises.bulkAdd(plan.exercises.map(...))    // with target sets and reps
})
```

**Why one transaction:** the check and the inserts can't be separated, so calling it twice adds the exercises once. This is called being *idempotent*. It matters because React's StrictMode runs effects twice in development.

**What this means:** The session automatically gets today's exercises (from the active program) the first time you open it. The targets (e.g. "3 sets of 6–10 reps") are **snapshot copies** — changing the program later won't change sessions you already started.

### The "different workout" picker (Dashboard.jsx, lines 82-95)

If today is supposed to be Push but you want to do Legs:

```jsx
async function startSessionWithDay(day) {
  const today = new Date().toISOString().split('T')[0]
  const session = await post(`/sessions/${USER_ID}`, { date: today })
  // Pre-populate with the chosen day's exercises (instead of today's)
  for (const [i, ex] of day.exercises.entries()) {
    await post(`/sessions/detail/${session.id}/exercises`, { ... })
  }
  navigate(`/session/${session.id}`)
}
```

Because the exercises are added before navigating, the Session page's auto-populate check (`session_exercises.length === 0`) is false, so it skips the auto-fill.

---

## Weight suggestions

When a session loads, it fetches a **suggestion** for each exercise:

```jsx
const sg = await get(`/sessions/${USER_ID}/suggestions/${se.exercise.id}?current_session_id=${sessionId}`)
```

This calls `handlers.suggestion` in `localApi.js`, which:

1. Finds every session with this exercise, and the heaviest set across all of them (the Personal Best, which includes the current session)
2. Gets the sets from the most recent **other** session where it was really done, so a planned exercise you skipped doesn't hide older history
3. Calls `computeSuggestion()` from `analytics.js`

### The suggestion algorithm (analytics.js, lines 105-134)

```js
export function computeSuggestion(exercise, lastSets) {
  // Step sizes depend on the movement pattern
  const increments = { push: 2.5, pull: 2.5, squat: 5.0, hinge: 5.0, carry: 2.5 }
  let step = increments[exercise.movement_pattern] ?? 2.5

  // Smaller steps for unilateral push/pull (dumbbells usually go up by 1.25)
  if (exercise.is_unilateral && (movement === 'push' || movement === 'pull')) {
    step = 1.25
  }

  // Look at the average RIR from last session's working sets
  const avgRir = working.reduce((a, s) => a + s.rir, 0) / working.length

  if (avgRir >= 3) → "Add weight — too easy"  (add the step)
  if (avgRir >= 1) → "Same weight, aim for more reps"  (no change)
  if (avgRir < 1)  → "Consolidate before progressing"  (no change)
}
```

Only sets with an RIR count here. If last time's sets have none, the page says "Log RIR to get a suggestion".

**The effect in the UI:** The weight input is **pre-filled**, and what you type always wins:

```jsx
// ExerciseBlock. form.weight_kg stays null until the user types a weight or logs a set.
const defaultWeight = se.sets?.length
  ? se.sets.findLast(s => !s.is_warmup)?.weight_kg   // last working weight this session
  : suggestion?.suggested_weight
const weight = form.weight_kg ?? defaultWeight ?? ''
```

This is *derived* while rendering instead of being copied into state by an effect. An effect would run again each time a new suggestion arrived and overwrite the weight you chose.

---

## Double progression cues (analytics.js, lines 36-48)

If you're using a rep range (e.g. 6–10 reps), the app checks whether you hit the top:

```js
export function doubleProgressionCue(sets, targetRepsMax) {
  // If any working set hit the top of the rep range:
  if (working.some(s => s.reps >= targetRepsMax)) {
    return { level: 'add', message: 'Add weight next session!!' }
  }
  // If any set had reps left (reps + RIR >= target max):
  if (working.some(s => (s.reps + s.rir) >= targetRepsMax)) {
    return { level: 'try', message: 'Try adding weight...' }
  }
}
```

This shows as a green or purple banner in the Session UI (Session.jsx, lines 299-307).

---

## Adding an exercise mid-session (Session.jsx, lines 67-85)

The exercise picker is a searchable list:

```jsx
const filtered = exercises.filter(ex =>
  ex.name.toLowerCase().includes(search.toLowerCase())
)

async function addExercise(exerciseId) {
  const updated = await post(`/sessions/detail/${sessionId}/exercises`, {
    exercise_id: exerciseId,
    order_index: session.session_exercises.length,  // add at the end
  })
  setSession(prev => ({
    ...prev,
    session_exercises: [...prev.session_exercises, updated],
  }))
}
```

→ calls `handlers.addSessionExercise` in `localApi.js` (line 247)**

---

## Deleting a set (Session.jsx)

```jsx
async function deleteSet(sessionExerciseId, exerciseId, setId) {
  await del(`/sessions/sets/${setId}`)  // → handlers.deleteSet → db.setLogs.delete(setId)
  setSession(/* ...the same session without that set */)
  await refreshSuggestion(exerciseId)   // the deleted set may have been the PR
}
```

---

## The cardio timer (lib/sessionTimer.js)

The timer stores **when it was started**, not how many seconds have ticked by:

```js
{ elapsed: 90000, startedAt: 1767000000000 }   // startedAt is null while stopped
```

The time on screen is `elapsed + (now - startedAt)`. Counting ticks would fall behind, because phones pause timers while the screen is off. It is kept in `localStorage` per session, so going Back or closing the app doesn't lose it, and a running timer keeps running.

---

## Database tables involved

| Table | Role in this feature |
|---|---|
| `sessions` | One row per workout session (date, RPE, notes) |
| `sessionExercises` | Each exercise in a session, with target snapshots |
| `setLogs` | Each individual set (weight, reps, RIR, side, warmup, notes) |
| `exercises` | Referenced for exercise name and properties |
| `programs` / `programDays` | Read to auto-populate today's exercises |

---

## Files to edit for common changes

| Change | File(s) |
|---|---|
| Add a field to sets (e.g. tempo) | `localApi.js` → `handlers.logSet` + `setOut`, then `Session.jsx` → form + display |
| Change the suggestion algorithm | `analytics.js` → `computeSuggestion()` |
| Change how exercises are auto-populated | `localApi.js` → `handlers.populateSession` |
| Add a field to sessions (e.g. duration) | `localApi.js` → `handlers.createSession` + `handlers.updateSession`, then `Session.jsx` |
| Change PR detection logic | `localApi.js` → `handlers.logSet` + `heaviestSet()` |
| Change the cardio timer | `lib/sessionTimer.js` |
