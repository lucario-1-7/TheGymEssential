// Pure training-analytics helpers, and the weight suggestions. No DB access here.

const round2 = (n) => Math.round(n * 100) / 100

// A date as the app stores it (YYYY-MM-DD), in local time. Spelled out, because what a locale
// makes of a date can change with an update of the phone's browser.
export function dateKey(date) {
  const two = n => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`
}

export function todayLocal() {
  return dateKey(new Date())
}

// Parse a YYYY-MM-DD string at noon to dodge timezone date-rollover.
export function parseDate(d) {
  return new Date(d + 'T12:00:00')
}

function daysBetween(a, b) {
  return Math.round((parseDate(b) - parseDate(a)) / 86400000)
}

// Sets per calendar week for the last `count` weeks, the current one last. Weeks start on
// Monday. `rows` holds { date, sets } in any order, and weeks without training count as 0.
export function setsPerWeek(rows, today, count = 8) {
  const monday = parseDate(today)
  monday.setDate(monday.getDate() - pyWeekday(today))
  const weeks = Array.from({ length: count }, (_, i) => {
    const start = new Date(monday)
    start.setDate(start.getDate() - 7 * (count - 1 - i))
    return { start: dateKey(start), sets: 0 }
  })
  for (const { date, sets } of rows) {
    if (date > today) continue
    const week = weeks.findLast(w => w.start <= date)
    if (week) week.sets += sets
  }
  return weeks
}

// The heaviest working set in an exercise's history, with more reps breaking a tie. Done more than
// once, it has the date of the first time.
export function heaviestSet(history) {
  let best = null
  for (const { sets, date } of history) {
    for (const s of sets) {
      if (s.is_warmup || !(s.reps > 0)) continue // a failed attempt is no best
      const w = s.weight_kg || 0
      const same = best && w === best.weight_kg
      if (!best || w > best.weight_kg || (same && (s.reps > best.reps || (s.reps === best.reps && date < best.date)))) {
        best = { weight_kg: w, reps: s.reps, date }
      }
    }
  }
  return best
}

// How far one session raised an exercise's heaviest weight, or null if it didn't. The first time
// an exercise is done there is nothing to beat, so that doesn't count.
export function sessionPr(history, sessionId) {
  const here = heaviestSet(history.filter(h => h.se.session_id === sessionId))
  const before = heaviestSet(history.filter(h => h.se.session_id !== sessionId))
  if (!here || !(before?.weight_kg > 0) || here.weight_kg <= before.weight_kg) return null
  return { weight_kg: here.weight_kg, before_kg: before.weight_kg }
}

// Epley: weight * (1 + reps/30). null on missing/non-positive inputs.
export function e1rm(weight, reps) {
  if (weight == null || reps == null || weight <= 0 || reps <= 0) return null
  return round2(weight * (1 + reps / 30))
}

export function bestE1rm(sets) {
  let best = null
  for (const s of sets) {
    if (s.is_warmup) continue
    const est = e1rm(s.weight_kg, s.reps)
    if (est != null && (best == null || est > best)) best = est
  }
  return best
}

export function doubleProgressionCue(sets, targetRepsMax) {
  if (!targetRepsMax) return null
  const working = sets.filter(s => !s.is_warmup)

  if (working.some(s => s.reps >= targetRepsMax)) {
    return { level: 'add', message: `Add weight this session!! You hit the top of your rep range (${targetRepsMax}) last time.` }
  }
  if (working.some(s => s.rir != null && (s.reps + s.rir) >= targetRepsMax)) {
    return { level: 'try', message: `Try adding weight, you had reps in reserve at the top of your range (${targetRepsMax}) last time.` }
  }
  return null
}

function linregSlope(xs, ys) {
  const n = xs.length
  if (n < 2) return null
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

// series: array of [dateStr, e1rm|null] sorted ascending by date.
export function detectPlateau(series, { minSessions = 4, windowWeeks = 4, minGainPerWeek = 0.5 } = {}) {
  const pts = series.filter(([, v]) => v != null)
  const insufficient = {
    is_plateaued: false,
    status: 'insufficient_data',
    message: 'Not enough history yet to judge a trend.',
    slope_per_week: null,
    weeks_analyzed: 0.0,
  }
  if (pts.length < minSessions) return insufficient

  const lastDate = pts[pts.length - 1][0]
  let window = pts.filter(([d]) => daysBetween(d, lastDate) <= windowWeeks * 7)
  if (window.length < minSessions) window = pts.slice(-minSessions)

  const spanWeeks = daysBetween(window[0][0], window[window.length - 1][0]) / 7
  if (spanWeeks < 2) return insufficient

  const days = window.map(([d]) => daysBetween(window[0][0], d))
  const vals = window.map(([, v]) => v)
  const slopeDay = linregSlope(days, vals)
  if (slopeDay == null) return insufficient

  const slopePerWeek = round2(slopeDay * 7)
  const isPlateaued = slopePerWeek < minGainPerWeek
  // Two decimals, as it was judged. With one, a stall could read as the gain that ends it.
  const sign = (n) => (n >= 0 ? `+${n.toFixed(2)}` : n.toFixed(2))
  const message = isPlateaued
    ? `e1RM has moved ${sign(slopePerWeek)} kg/week over the last ${round2(spanWeeks).toFixed(1)} weeks, so progress has stalled.`
    : `Progressing at ${sign(slopePerWeek)} kg/week.`

  return {
    is_plateaued: isPlateaued,
    status: 'ok',
    message,
    slope_per_week: slopePerWeek,
    weeks_analyzed: round2(spanWeeks),
  }
}

// Weight suggestion from last session's sets.
export function computeSuggestion(exercise, lastSets) {
  const increments = { push: 2.5, pull: 2.5, squat: 5.0, hinge: 5.0, carry: 2.5 }
  let step = increments[exercise.movement_pattern] ?? 2.5
  if (exercise.is_unilateral && (exercise.movement_pattern === 'push' || exercise.movement_pattern === 'pull')) {
    step = 1.25
  }

  const working = lastSets.filter(s => s.rir != null && !s.is_warmup)
  if (!working.length) {
    const missingRir = lastSets.some(s => !s.is_warmup)
    return { reason: missingRir ? 'Log RIR to get a suggestion' : 'No sets logged yet', weight: null, weight_left: null, weight_right: null }
  }

  const avgRir = working.reduce((a, s) => a + s.rir, 0) / working.length
  let action, weightChange
  if (avgRir >= 3) { action = 'Add weight, too easy'; weightChange = step }
  else if (avgRir >= 1) { action = 'Same weight, aim for more reps'; weightChange = 0 }
  else { action = 'Consolidate before progressing'; weightChange = 0 }

  const lastWeight = working[working.length - 1].weight_kg || 0
  return { 
    reason: action, 
    // Without any weight last time the field stays empty, or it would be logged by accident.
    weight: lastWeight > 0 ? round2(lastWeight + weightChange) : null,
    weight_left: null, 
    weight_right: null 
  }
}

// Python's date.weekday(): Mon=0..Sun=6. JS getDay(): Sun=0..Sat=6.
export function pyWeekday(dateStr) {
  return (parseDate(dateStr).getDay() + 6) % 7
}
