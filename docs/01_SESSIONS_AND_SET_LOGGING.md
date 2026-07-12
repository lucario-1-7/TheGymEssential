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

### Step 2: handleLog builds the data (Session.jsx, lines 222-239)

```jsx
async function handleLog() {
  if (!form.reps) return               // guard: reps is required
  const base = {
    set_number: nextSetNumber,          // auto-incremented (1, 2, 3...)
    reps: parseInt(form.reps),          // "8" → 8
    rir: form.rir === '' ? null : parseInt(form.rir),  // "2" → 2
    is_warmup: form.is_warmup,          // checkbox boolean
    notes: form.notes || null,          // optional comment
  }

  // For bilateral exercises (most exercises):
  await onLogSet({ ...base, weight_kg: parseFloat(form.weight_kg) || null, side: 'both' })

  // For unilateral exercises (e.g. dumbbell curls), logs TWO rows — left and right:
  // await onLogSet({ ...base, weight_kg: left_weight, side: 'left' })
  // await onLogSet({ ...base, weight_kg: right_weight, side: 'right' })
}
```

**Key design decision:** Unilateral exercises log **two separate database rows** (one left, one right) with the same `set_number`. This is how the app tracks left/right strength asymmetry.

### Step 3: onLogSet calls the parent's logSet (Session.jsx, lines 87-109)

```jsx
// This is the parent Session component's function, passed as a prop to ExerciseBlock
async function logSet(sessionExerciseId, exerciseId, setData) {
  const prevPr = suggestion[exerciseId]?.pr?.weight_kg ?? null   // remember old PR

  // ---- THE API CALL ----
  const newSet = await post(`/sessions/exercises/${sessionExerciseId}/sets`, setData)
  //                         ^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^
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

### Step 6: handlers.logSet writes to the database (localApi.js, lines 257-266)

```js
logSet: async (seId, body) => {
  // First, verify the session exercise exists
  if (!(await db.sessionExercises.get(seId)))
    throw new LocalError('Session exercise not found', 404)

  // Build the row
  const row = {
    id: uuid(),                              // generate a new UUID
    session_exercise_id: seId,               // links to the session exercise
    set_number: body.set_number,
    weight_kg: body.weight_kg ?? null,
    side: body.side ?? 'both',
    reps: body.reps,
    rir: body.rir,
    is_warmup: body.is_warmup ?? false,
    notes: body.notes ?? null,
  }

  // Write to IndexedDB
  await db.setLogs.add(row)
  return setOut(row)           // strips internal fields, returns clean object
},
```

### Step 7: Back in Session.jsx — update state + check for PR (lines 91-108)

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

// PR detection: is this weight heavier than the all-time best?
const isPr = !setData.is_warmup
  && setData.weight_kg != null
  && (prevPr == null || setData.weight_kg > prevPr)

if (isPr) {
  setShowPr(true)         // show celebration popup
  celebrate()              // haptic buzz (2 heavy impacts + success notification)
} else {
  tapLight()               // gentle haptic tap
}

// Refresh the suggestion (it recalculates based on the new data)
const sg = await get(`/sessions/${USER_ID}/suggestions/${exerciseId}`)
setSuggestion(prev => ({ ...prev, [exerciseId]: sg }))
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

### Auto-populating from today's program (Session.jsx, lines 24-65)

When the Session page loads:

```jsx
useEffect(() => {
  get(`/sessions/detail/${sessionId}`).then(async (s) => {
    setSession(s)

    // KEY LOGIC: if the session has no exercises, auto-fill from today's program
    if (s.session_exercises?.length === 0) {
      const todayPlan = await get(`/programs/${USER_ID}/today`)
      if (todayPlan && !todayPlan.is_rest) {
        // Add each exercise from the plan to this session
        for (const [i, ex] of todayPlan.exercises.entries()) {
          await post(`/sessions/detail/${sessionId}/exercises`, {
            exercise_id: ex.exercise.id,
            order_index: i,
            target_sets: ex.target_sets,      // e.g. 3
            target_reps_min: ex.target_reps_min,  // e.g. 6
            target_reps_max: ex.target_reps_max,  // e.g. 10
          })
        }
      }
    }
  })
}, [sessionId])
```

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
// Session.jsx line 48
const sg = await get(`/sessions/${USER_ID}/suggestions/${se.exercise.id}`)
```

This calls `handlers.suggestion` in `localApi.js` (line 272), which:

1. Finds all past sessions where this exercise was logged
2. Gets the sets from the most recent session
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

**The effect in the UI:** The weight input field is **pre-filled** with the suggested weight:

```jsx
// ExerciseBlock, line 212-220
useEffect(() => {
  if (!suggestion) return
  setForm(f => ({
    ...f,
    weight_kg: suggestion.suggested_weight ?? f.weight_kg,
  }))
}, [suggestion])
```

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

## Deleting a set (Session.jsx, lines 111-121)

```jsx
async function deleteSet(sessionExerciseId, setId) {
  await del(`/sessions/sets/${setId}`)  // → handlers.deleteSet → db.setLogs.delete(setId)
  // Remove from React state (no page reload needed)
  setSession(prev => ({
    ...prev,
    session_exercises: prev.session_exercises.map(se =>
      se.id === sessionExerciseId
        ? { ...se, sets: se.sets.filter(s => s.id !== setId) }
        : se
    ),
  }))
}
```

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
| Change how exercises are auto-populated | `Session.jsx` → the `useEffect` on mount |
| Add a field to sessions (e.g. duration) | `localApi.js` → `handlers.createSession` + `handlers.updateSession`, then `Session.jsx` |
| Change PR detection logic | `Session.jsx` → `logSet()` function, around line 100 |
