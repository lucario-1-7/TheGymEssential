# Feature: Progress & Analytics

> Per-exercise progress tracking with charts, PR records, and plateau detection.

---

## What the user does

1. Go to **Progress** (`/progress`)
2. Pick an exercise from the dropdown
3. See three summary cards: **Best e1RM**, **PR** (heaviest weight × reps), **Plateau status**
4. Toggle between three chart views: **Est. 1RM**, **Top weight**, **Volume**
5. A line chart shows the trend over time

---

## Data loading (Progress.jsx)

Two `useEffect` hooks work in sequence:

```jsx
// 1. Load the exercise list (runs once on mount)
useEffect(() => {
  get('/exercises').then(list => {
    setExercises(list)
    if (list.length) setSelected(list[0].id)  // auto-select the first exercise
  })
}, [])

// 2. When the selected exercise changes, load its progress data
useEffect(() => {
  if (!selected) return
  setData(null)  // show loading
  get(`/progress/${USER_ID}/exercise/${selected}`).then(setData)
}, [selected])
```

---

## The progress handler (localApi.js, `handlers.exerciseProgress`, line 317)

This is the query that builds all the chart data. Here's how it works:

```js
exerciseProgress: async (exId) => {
  const exercise = await db.exercises.get(exId)

  // 1. Find every session_exercise where this exercise was used
  const ses = await db.sessionExercises
    .where('exercise_id').equals(exId).toArray()

  // 2. Attach the session date to each one
  const rows = []
  for (const se of ses) {
    const s = await db.sessions.get(se.session_id)
    if (s) rows.push({ se, date: s.date })
  }
  rows.sort((a, b) => a.date.localeCompare(b.date))  // chronological

  // 3. Group working sets by date
  const setsByDate = new Map()
  for (const { se, date } of rows) {
    const working = (await setsFor(se.id)).filter(s => !s.is_warmup)
    if (!working.length) continue
    if (!setsByDate.has(date)) setsByDate.set(date, [])
    setsByDate.get(date).push(...working)
  }

  // 4. Calculate metrics for each date
  const series = []
  let bestOverall = null
  let pr = null

  for (const [date, sets] of setsByDate) {
    const dayE1rm = bestE1rm(sets)         // best estimated 1RM from this day
    const topWeight = Math.max(...sets.map(s => s.weight_kg || 0))
    const totalVolume = sets.reduce((a, s) => a + (s.weight_kg || 0) * s.reps, 0)

    series.push({ date, e1rm: dayE1rm, top_weight: topWeight, total_volume: totalVolume })

    // Track all-time best e1RM
    if (dayE1rm != null && (bestOverall == null || dayE1rm > bestOverall))
      bestOverall = dayE1rm

    // Track all-time PR (heaviest weight, breaking ties by reps)
    for (const s of sets) {
      const w = s.weight_kg || 0
      if (!pr || w > pr.weight_kg || (w === pr.weight_kg && s.reps > pr.reps))
        pr = { weight_kg: w, reps: s.reps, date }
    }
  }

  // 5. Detect plateau
  const plateau = detectPlateau(series.map(p => [p.date, p.e1rm]))

  return {
    exercise_id: exId,
    exercise_name: exercise.name,
    series,        // the chart data
    pr,            // all-time PR
    best_e1rm: bestOverall,
    plateau,       // plateau analysis
  }
}
```

---

## The analytics functions (analytics.js)

### Estimated 1 Rep Max — e1RM (Epley formula)

```js
// analytics.js, line 21
export function e1rm(weight, reps) {
  if (weight == null || reps == null || weight <= 0 || reps <= 0) return null
  return round2(weight * (1 + reps / 30))
}

// Example: 80kg × 8 reps → 80 * (1 + 8/30) = 80 * 1.267 = 101.33kg estimated 1RM
```

```js
// analytics.js, line 26
export function bestE1rm(sets) {
  let best = null
  for (const s of sets) {
    if (s.is_warmup) continue
    const est = e1rm(s.weight_kg, s.reps)
    if (est != null && (best == null || est > best)) best = est
  }
  return best
}
```

### Plateau detection (linear regression)

The app uses a **linear regression slope** to detect whether you're progressing or stalled:

```js
// analytics.js, line 65
export function detectPlateau(series, {
  minSessions = 4,      // need at least 4 data points
  windowWeeks = 4,       // look at the last 4 weeks
  minGainPerWeek = 0.5,  // less than 0.5 kg/week e1RM gain = plateau
} = {}) {

  // Filter out null values
  const pts = series.filter(([, v]) => v != null)
  if (pts.length < minSessions) return { status: 'insufficient_data', ... }

  // Take the most recent windowWeeks of data
  const lastDate = pts[pts.length - 1][0]
  let window = pts.filter(([d]) => daysBetween(d, lastDate) <= windowWeeks * 7)
  if (window.length < minSessions) window = pts.slice(-minSessions)

  // Need at least 2 weeks of span
  const spanWeeks = daysBetween(window[0][0], window[window.length - 1][0]) / 7
  if (spanWeeks < 2) return { status: 'insufficient_data', ... }

  // Calculate the slope via linear regression
  const days = window.map(([d]) => daysBetween(window[0][0], d))
  const vals = window.map(([, v]) => v)
  const slopeDay = linregSlope(days, vals)   // kg per day
  const slopePerWeek = slopeDay * 7          // kg per week

  const isPlateaued = slopePerWeek < minGainPerWeek
  // e.g. "e1RM has moved +0.3 kg/week over the last 3.5 weeks — progress has stalled."
  // or   "Progressing at +1.2 kg/week."
}
```

The linear regression helper:

```js
function linregSlope(xs, ys) {
  const n = xs.length
  const meanX = xs.reduce((a, b) => a + b, 0) / n
  const meanY = ys.reduce((a, b) => a + b, 0) / n
  let num = 0, den = 0
  for (let i = 0; i < n; i++) {
    num += (xs[i] - meanX) * (ys[i] - meanY)
    den += (xs[i] - meanX) ** 2
  }
  if (den === 0) return null
  return num / den
}
```

---

## The chart (TrendChartImpl.jsx)

`TrendChart` lazy-loads `TrendChartImpl`, a thin wrapper around [Recharts](https://recharts.org/):

```jsx
export default function TrendChartImpl({ data, xKey = 'date', yKey, color, unit }) {
  return (
    <ResponsiveContainer width="100%" height={260}>
      <LineChart data={data}>
        <CartesianGrid strokeDasharray="3 3" stroke="#27272a" />
        <XAxis dataKey={xKey} />
        <YAxis domain={['auto', 'auto']} />
        <Tooltip formatter={(value) => [`${value}${unit}`, '']} />
        <Line type="monotone" dataKey={yKey} stroke={color} strokeWidth={2} />
      </LineChart>
    </ResponsiveContainer>
  )
}
```

Usage in `Progress.jsx`:

```jsx
const METRICS = [
  { key: 'e1rm',         label: 'Est. 1RM',   color: '#8b5cf6' },  // violet
  { key: 'top_weight',   label: 'Top weight',  color: '#34d399' },  // green
  { key: 'total_volume', label: 'Volume',       color: '#f59e0b' },  // amber
]

<TrendChart
  data={data.series}        // array of { date, e1rm, top_weight, total_volume }
  yKey={activeMetric.key}   // which metric to chart
  color={activeMetric.color}
  unit="kg"
/>
```

---

## The plateau card (Progress.jsx, line 110)

```jsx
function PlateauCard({ plateau }) {
  // Three visual states:
  // - insufficient_data → neutral border, "Trend" heading
  // - is_plateaued      → red border, "Plateau" heading
  // - progressing       → green border, "Progressing" heading

  return (
    <Card className={tone}>
      <p>{heading}</p>
      <p>{plateau.message}</p>
      {/* e.g. "Progressing at +1.2 kg/week." */}
    </Card>
  )
}
```

---

## How it connects from frontend → data layer

```
Progress.jsx
    ↓ get(`/progress/.../exercise/${id}`)
api/index.js
    ↓ dispatch('GET', path)
localApi.js route match:
    ['GET', /^\/progress\/[^/]+\/exercise\/([^/]+)$/,
      (m) => handlers.exerciseProgress(m[1])]
    ↓
handlers.exerciseProgress
    ↓ reads db.sessionExercises, db.sessions, db.setLogs
    ↓ calls bestE1rm() and detectPlateau() from analytics.js
    ↓ returns { series, pr, best_e1rm, plateau }
Progress.jsx
    ↓ stores in data state → renders cards + chart
```

---

## Files to edit for common changes

| Change | File(s) |
|---|---|
| Add a new chart metric (e.g. average RIR) | `localApi.js` → `exerciseProgress` (add to series), `Progress.jsx` → `METRICS` array |
| Change plateau thresholds | `analytics.js` → `detectPlateau()` default params |
| Use a different 1RM formula | `analytics.js` → `e1rm()` function |
| Change chart appearance | `TrendChartImpl.jsx` → Recharts configuration |
| Add multi-exercise comparison | New handler in `localApi.js`, new UI in `Progress.jsx` |
