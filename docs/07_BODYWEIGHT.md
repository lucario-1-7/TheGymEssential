# Feature: Bodyweight Tracking

> A simple log and chart for daily bodyweight.

---

## What the user does

1. Go to **Bodyweight** (`/bodyweight`)
2. Pick a date (defaults to today), enter weight in kg
3. Click **Log** → entry is saved
4. See a trend line chart of all bodyweight entries over time

---

## The complete code path

This is the simplest feature in the app, making it a great one to trace first.

### Page code (Bodyweight.jsx)

```jsx
export default function Bodyweight() {
  const USER_ID = useUserId()
  const [logs, setLogs] = useState([])
  const [weight, setWeight] = useState('')
  const [date, setDate] = useState(todayLocal())  // today as YYYY-MM-DD
  const [error, setError] = useState('')

  // Load all bodyweight logs on mount
  function load() {
    get(`/users/${USER_ID}/bodyweight`).then(setLogs)
  }
  useEffect(load, [])

  // Log a new entry
  async function logWeight() {
    setError('')
    const w = parseFloat(weight)
    if (!w || w <= 0) { setError('Enter a valid weight.'); return }
    try {
      await post(`/users/${USER_ID}/bodyweight`, { weight_kg: w, date })
      setWeight('')
      load()  // reload the full list to update the chart
    } catch (e) {
      setError(e.message)
    }
  }

  // ...renders a form + TrendChart
}
```

### API path

```
get(`/users/${USER_ID}/bodyweight`)
  → api/index.js → dispatch('GET', '/users/local/bodyweight')
    → localApi.js route: ['GET', /^\/users\/[^/]+\/bodyweight$/, () => handlers.listBodyweight()]
      → handlers.listBodyweight (line 123):
          const logs = await db.bodyweightLogs.toArray()
          logs.sort((a, b) => a.date.localeCompare(b.date))  // chronological
          return logs

post(`/users/${USER_ID}/bodyweight`, { weight_kg: 80.5, date: "2026-07-12" })
  → handlers.addBodyweight (line 128):
      const row = { id: uuid(), weight_kg: body.weight_kg, date: body.date }
      await db.bodyweightLogs.add(row)
      return row
```

### The chart

```jsx
{logs.length === 0
  ? <p>No bodyweight logged yet.</p>
  : <TrendChart data={logs} yKey="weight_kg" color="#a78bfa" unit="kg" />
}
```

`TrendChart` (explained in the Progress guide) takes the array of `{ date, weight_kg }` objects and draws a line chart.

---

## Database

Only one table: `bodyweightLogs` with fields `id`, `weight_kg`, `date`.

---

## The `todayLocal()` helper

```jsx
function todayLocal() {
  return new Date().toLocaleDateString('en-CA')  // "2026-07-12"
}
```

**Why `en-CA`?** The Canadian English locale formats dates as `YYYY-MM-DD`, which is the ISO 8601 format. Using this instead of `toISOString().split('T')[0]` avoids timezone issues — `toISOString()` converts to UTC first, which can roll the date forward or backward across midnight.

This pattern is used in several places across the codebase (`analytics.js` line 8 has the same function).

---

## Files to edit for common changes

| Change | File(s) |
|---|---|
| Add body fat percentage tracking | Add field to `db.js` schema version, `localApi.js` → `handlers.addBodyweight`, `Bodyweight.jsx` form |
| Delete a bodyweight entry | New handler in `localApi.js`, new button in `Bodyweight.jsx` |
| Show weekly average | Calculate in `Bodyweight.jsx` from the `logs` array |
| Change chart color | `Bodyweight.jsx` → `TrendChart` `color` prop |
