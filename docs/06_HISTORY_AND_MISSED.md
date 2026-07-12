# Feature: History & Missed Sessions

> Review past workouts and track missed scheduled training days.

---

## What the user sees

1. **Date lookup** — pick a date to see that day's session
2. **Timeline** — merged list of logged sessions and missed days, newest first
3. Expandable session cards that show exercise details on click
4. Red "missed" cards showing the date and the reason the user gave

---

## History page (History.jsx)

### Data loading

```jsx
useEffect(() => {
  get(`/sessions/${USER_ID}`).then(setSessions)      // all sessions (id, date, rpe, notes)
  get(`/missed/${USER_ID}`).then(setMissed)           // all missed sessions
}, [])
```

### The merged timeline

Sessions and missed days are combined into one date-sorted array:

```jsx
const items = [
  ...sessions.map(s => ({ type: 'session', date: s.date, session: s })),
  ...missed.map(m =>   ({ type: 'missed',  date: m.date, missed: m })),
].sort((a, b) => (a.date < b.date ? 1 : -1))  // newest first

// Only show first 10 by default
const visible = showAll ? items : items.slice(0, INITIAL_VISIBLE)
```

### Expandable session details

Sessions are expandable — click to load full details:

```jsx
async function toggle(id) {
  if (openId === id) { setOpenId(null); return }  // collapse if already open
  setOpenId(id)

  // Lazy-load: only fetch details the first time
  if (!details[id]) {
    const d = await get(`/sessions/detail/${id}`)
    setDetails(prev => ({ ...prev, [id]: d }))
  }
}
```

The `details` state is a cache: `{ sessionId: sessionDetailObject }`. Once loaded, clicking open/closed doesn't re-fetch.

### SessionDetail component (History.jsx, line 137)

This renders one session's data with set tracking vs targets:

```jsx
function SessionDetail({ detail, bare = false }) {
  // For each exercise:
  const setsDone = new Set(se.sets.filter(s => !s.is_warmup).map(s => s.set_number)).size

  // Compare to target
  if (se.target_sets != null) {
    const diff = setsDone - se.target_sets
    if (diff === 0)  → green:  "3/3 sets"
    if (diff > 0)    → amber:  "4/3 sets · +1 extra"
    if (diff < 0)    → orange: "2/3 sets · 1 short"
  }

  // Render each set
  {se.sets.map(s => (
    <div>
      Set {s.set_number} ({s.weight_kg}kg × {s.reps} @ RIR {s.rir})
    </div>
  ))}
}
```

### Date lookup

```jsx
async function lookupDate(d) {
  setDate(d)
  if (!d) { setDateResults(null); return }
  const res = await get(`/sessions/${USER_ID}/by-date?date=${d}`)
  setDateResults(res)
}
```

This calls `handlers.sessionsByDate` in localApi.js, which queries `db.sessions.where('date').equals(date)`.

If no session was found on that date, it checks if that date has a missed session entry and shows the missed card instead.

---

## Missed sessions system

### How missed days are detected

On Dashboard load, this fires:

```jsx
// Dashboard.jsx, line 65
post(`/missed/${USER_ID}/scan`).then(setMissedPending)
```

### The scan handler (localApi.js, `handlers.missedScan`, line 387)

```js
missedScan: async () => {
  // 1. Find the active program
  const active = (await db.programs.toArray()).find(p => p.is_active)
  if (!active) return missedPending()  // no program = nothing to miss

  // 2. Which weekdays are training days?
  const days = await db.programDays
    .where('program_id').equals(active.id).toArray()
  const trainingWeekdays = new Set(
    days.filter(d => !d.is_rest).map(d => d.day_of_week)
  )
  // e.g. Set { 0, 2, 4 } for Mon/Wed/Fri

  // 3. Find the date of the last logged session
  const sessions = await db.sessions.toArray()
  sessions.sort((a, b) => b.date.localeCompare(a.date))
  const lastDate = sessions[0].date

  // 4. Scan from day-after-last-session to yesterday
  let start = addDays(lastDate, 1)
  const end = addDays(todayLocal(), -1)  // today isn't missed yet!

  // Cap at 30 days to avoid a massive scan
  const span = Math.round((new Date(end) - new Date(start)) / 86400000)
  if (span > 30) start = addDays(end, -30)

  // 5. For each day in the range:
  const logged = new Set(sessions.map(s => s.date))
  const already = new Set((await db.missedSessions.toArray()).map(m => m.date))

  let d = start
  while (d <= end) {
    // If this day was a training day, AND no session, AND not already recorded:
    if (trainingWeekdays.has(pyWeekday(d)) && !logged.has(d) && !already.has(d)) {
      await db.missedSessions.add({
        id: uuid(),
        date: d,
        reason: null,  // null = pending (user hasn't explained yet)
        created_at: new Date().toISOString(),
      })
    }
    d = addDays(d, 1)
  }

  // Return all pending (reason == null) missed sessions
  return missedPending()
}
```

### The angry modal (Dashboard.jsx, lines 110-144)

If there are pending missed sessions (reason is null), the Dashboard shows a blocking modal:

```jsx
{(missedPending.length > 0 || missedDone) && (
  <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70">
    <Card>
      <img src={angryEmoji} />
      <h3>WHY DID YOU MISS THE LAST SESSION</h3>
      {missedPending.length > 1 && (
        <p>You skipped {missedPending.length} scheduled sessions.</p>
      )}
      <textarea value={missedReason} onChange={...} placeholder="Your reason..." />
      <Button onClick={submitMissedReason}>Submit</Button>
    </Card>
  </div>
)}
```

### Submitting the reason (Dashboard.jsx + localApi.js)

```jsx
// Dashboard.jsx
async function submitMissedReason() {
  await post(`/missed/${USER_ID}/answer`, { reason: missedReason.trim() })
  setMissedPending([])
  setMissedDone(true)  // shows "Don't let that happen again" message
}
```

The handler applies the reason to ALL pending missed sessions:

```js
// localApi.js, handlers.missedAnswer
missedAnswer: async (body) => {
  const pending = (await db.missedSessions.toArray()).filter(m => m.reason == null)
  for (const m of pending) {
    m.reason = body.reason
    await db.missedSessions.put(m)
  }
  return all missed sessions
},
```

### MissedCard component (History.jsx, line 119)

```jsx
function MissedCard({ missed }) {
  return (
    <Card className="bg-red-950/10 border-red-900/30">
      <span className="text-red-400">{missed.date}</span>
      <span>Missed session</span>
      <p>{missed.reason ? `"${missed.reason}"` : 'No reason given.'}</p>
    </Card>
  )
}
```

---

## Database tables involved

| Table | Role |
|---|---|
| `sessions` | Session listing (date, RPE, notes) |
| `sessionExercises` | Detail expansion (exercises in a session) |
| `setLogs` | Set-level detail (weight, reps, RIR) |
| `missedSessions` | Missed training days (date, reason) |
| `programs` / `programDays` | Used by scan to determine which days are training days |

---

## Files to edit for common changes

| Change | File(s) |
|---|---|
| Change how many sessions show initially | `History.jsx` → `INITIAL_VISIBLE` constant |
| Add session deletion | New handler in `localApi.js`, new button in `History.jsx` |
| Change the missed sessions scan window | `localApi.js` → `handlers.missedScan`, the `span > 30` limit |
| Change the angry emoji / tone | `Dashboard.jsx` → the missed modal section |
| Show more info in session cards | `History.jsx` → `SessionDetail` component |
