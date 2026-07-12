# Feature: Dashboard & Volume Tracking

> The home screen. Shows today's plan, a per-muscle volume breakdown, and recent sessions.

---

## What the user sees

The Dashboard has 4 sections, top to bottom:

1. **Header** — "Ready to chadmaxx?" + date + "Start session" button
2. **Volume by muscle** card — bar chart showing sets per muscle (this week or all time)
3. **Today's plan** card — exercises for today from the active program
4. **Recent sessions** — clickable list of the last 10 sessions

Plus a **missed session modal** that pops up if you skipped scheduled training days.

---

## Data loading on mount (Dashboard.jsx, lines 32-66)

Everything loads in one `useEffect` on mount:

```jsx
useEffect(() => {
  // 1. Load all sessions (for recent list + "last time" comparison)
  get(`/sessions/${USER_ID}`).then(async data => {
    const allSessions = Array.isArray(data) ? data : []
    setSessions(allSessions)

    // Find a session from the same weekday (for "Last time you did this" card)
    const currentDayOfWeek = new Date().getDay()
    const todayStr = new Date().toISOString().split('T')[0]
    const sameDaySession = allSessions.find(s => {
      const sDate = new Date(s.date + 'T12:00:00Z')
      return sDate.getDay() === currentDayOfWeek && s.date !== todayStr
    })
    if (sameDaySession) {
      const detail = await get(`/sessions/detail/${sameDaySession.id}`)
      setLastWeekSession(detail)
    }
  })

  // 2. Load today's plan from the active program
  get(`/programs/${USER_ID}/today`)
    .then(data => setTodayPlan(data))
    .catch(() => setTodayPlan(null))  // no active program → null

  // 3. Load the full active program (for "doing a different workout?" picker)
  get(`/programs/${USER_ID}`)
    .then(ps => setActiveProgram(ps.find(p => p.is_active) || null))

  // 4. Scan for missed scheduled sessions
  post(`/missed/${USER_ID}/scan`).then(setMissedPending)
}, [])
```

---

## Volume tracking

### The volume API call

```jsx
// Separate useEffect — re-runs when the period toggle changes
useEffect(() => {
  setVolume(null)  // show loading state
  get(`/volume/${USER_ID}?period=${volumePeriod}`).then(setVolume)
}, [volumePeriod])
```

### The handler (localApi.js, `handlers.volume`, line 356)

This is the most complex query in the app. It counts **working sets per primary muscle group**:

```js
volume: async (period) => {
  let sessions = await db.sessions.toArray()

  // If "week", only sessions from the last 7 days
  if (period === 'week') {
    const cutoff = addDays(todayLocal(), -7)
    sessions = sessions.filter(s => s.date >= cutoff)
  }

  const mgMap = await muscleGroupMap()  // { id: { id, name } }
  const counts = {}   // muscle_name → number of sets
  let total = 0

  for (const session of sessions) {
    // Get all exercises in this session
    const ses = await db.sessionExercises
      .where('session_id').equals(session.id).toArray()

    for (const se of ses) {
      // Get non-warmup sets and count unique set numbers
      const sets = await setsFor(se.id)
      const working = sets.filter(s => !s.is_warmup)
      const n = new Set(working.map(s => s.set_number)).size
      //          ^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^
      //  For unilateral exercises, left+right rows share a set_number,
      //  so this counts them as ONE set, not two

      if (n === 0) continue

      // Find which muscles this exercise targets (primary only)
      const ems = await db.exerciseMuscles
        .where('exercise_id').equals(se.exercise_id).toArray()

      for (const em of ems) {
        if (!em.is_primary) continue  // only count primary muscles
        const name = mgMap[em.muscle_group_id]?.name
        counts[name] = (counts[name] || 0) + n
        total += n
      }
    }
  }

  // Sort muscles by set count (highest first)
  const muscles = Object.entries(counts).map(([muscle, sets]) => ({ muscle, sets }))
  muscles.sort((a, b) => b.sets - a.sets)

  return { period, total_sets: total, muscles }
}
```

### The volume bars (Dashboard.jsx, lines 179-206)

The bars are animated with Motion (framer-motion):

```jsx
{volume.muscles.map(m => (
  <div key={m.muscle}>
    <div className="flex items-center justify-between">
      <span className="capitalize">{m.muscle}</span>
      <span>{m.sets}</span>
    </div>
    {/* The bar fills proportionally to the muscle with the most sets */}
    <div className="h-2.5 overflow-hidden rounded-full bg-muted">
      <motion.div
        className="h-full rounded-full bg-primary"
        initial={{ width: 0 }}
        animate={{ width: `${(m.sets / max) * 100}%` }}
        //                      ^^^^^^^^^^^^^^^^^^^
        // max = the highest set count across all muscles
        transition={{ duration: 0.35, ease: 'easeOut' }}
      />
    </div>
  </div>
))}
```

---

## Today's plan card (Dashboard.jsx, lines 210-286)

This card has multiple states:

```
No active program?  → "No active program. Set one in My Workouts."
Rest day?           → "Rest day. Recover well."
Training day?       → List of exercises with target sets/reps + start button
```

When it's a training day, it also shows the **"last time" comparison**:

```jsx
{lastWeekSession && (
  <div className="border rounded-lg p-3">
    <p>Last time you did this ({lastWeekSession.date})</p>
    {lastWeekSession.session_exercises?.map(se => {
      const topWeight = Math.max(...se.sets.map(s => s.weight_kg || 0))
      return (
        <div>
          <span>{se.exercise.name}</span>
          <span>{se.sets.length} sets (Top: {topWeight}kg)</span>
        </div>
      )
    })}
  </div>
)}
```

### The "doing a different workout?" picker

Below the today card, there's an expandable list of all training days:

```jsx
{trainingDays.map(d => (
  <button onClick={() => startSessionWithDay(d)}>
    <span>{d.label || DAYS[d.day_of_week]}</span>
    <span>{d.exercises.length} exercises</span>
  </button>
))}
```

`trainingDays` is filtered from the active program:

```jsx
const trainingDays = activeProgram?.days
  ?.filter(d => !d.is_rest && d.exercises?.length) || []
```

---

## Recent sessions list (Dashboard.jsx, lines 288-310)

```jsx
{sessions.slice(0, 10).map(s => (
  <div
    onClick={() => navigate(`/session/${s.id}`)}
    className="cursor-pointer border rounded-lg px-4 py-3 hover:border-primary/40"
  >
    <p>{s.date}</p>
    {s.notes && <p>{s.notes}</p>}
    {s.session_rpe && <span>RPE {s.session_rpe}</span>}
  </div>
))}
```

Clicking a session navigates to `/session/:id` which opens `Session.jsx`.

---

## The missed session modal

See the [History & Missed Sessions](06_HISTORY_AND_MISSED.md) guide for full details. In brief:

1. On mount, `post('/missed/.../scan')` checks for skipped days since the last session
2. If any are found, a modal blocks the screen with "WHY DID YOU MISS THE LAST SESSION"
3. User enters a reason → `post('/missed/.../answer')` saves it → modal dismisses

---

## Files to edit for common changes

| Change | File(s) |
|---|---|
| Add a new card to the dashboard | `Dashboard.jsx` — add after the volume card |
| Change how "last time" session is found | `Dashboard.jsx` → the `sameDaySession` logic (line 40-44) |
| Include secondary muscles in volume count | `localApi.js` → `handlers.volume`, remove the `if (!em.is_primary)` filter |
| Change the volume time periods | `Dashboard.jsx` → `VOLUME_PERIODS` constant + `localApi.js` → `handlers.volume` |
| Change the bar chart appearance | `Dashboard.jsx` → the `motion.div` with `bg-primary` class |
