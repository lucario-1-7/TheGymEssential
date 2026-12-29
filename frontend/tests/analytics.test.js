import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  bestE1rm, computeSuggestion, dateKey, detectPlateau, doubleProgressionCue, e1rm, heaviestSet, pyWeekday, todayLocal,
} from '../src/local/analytics.js'

const set = (weight_kg, reps, rir = null, is_warmup = false) => ({ weight_kg, reps, rir, is_warmup })

test('a date is stored as YYYY-MM-DD in local time, with zeros in front', () => {
  assert.equal(dateKey(new Date(2027, 0, 5, 0, 0, 1)), '2027-01-05')
  assert.equal(dateKey(new Date(2026, 11, 31, 23, 59, 59)), '2026-12-31')
  assert.match(todayLocal(), /^\d{4}-\d{2}-\d{2}$/)
})

test('a week runs from Monday 0 to Sunday 6', () => {
  assert.deepEqual(['2026-12-28', '2026-12-29', '2027-01-02', '2027-01-03'].map(pyWeekday), [0, 1, 5, 6])
})

test('the estimated 1RM follows Epley, and needs a weight and reps', () => {
  assert.equal(e1rm(100, 10), 133.33)
  assert.equal(e1rm(60, 30), 120)
  for (const [weight, reps] of [[null, 10], [100, null], [0, 10], [100, 0], [-5, 10], [100, -1]]) {
    assert.equal(e1rm(weight, reps), null, `${weight} x ${reps}`)
  }
})

test('the best 1RM of a day leaves out warm-ups and sets without weight', () => {
  assert.equal(bestE1rm([set(200, 10, null, true), set(null, 20), set(100, 5), set(90, 12)]), 126)
  assert.equal(bestE1rm([set(null, 12), set(50, 5, null, true)]), null)
  assert.equal(bestE1rm([]), null)
})

test('the heaviest set is a working set, and more reps break a tie', () => {
  const day = (date, ...sets) => ({ date, sets })
  const history = [day('2026-12-20', set(120, 3, null, true), set(100, 5)), day('2026-12-13', set(100, 6), set(null, 15))]
  assert.deepEqual(heaviestSet(history), { weight_kg: 100, reps: 6, date: '2026-12-13' })
  assert.deepEqual(heaviestSet([day('2026-12-13', set(null, 8), set(null, 12))]), { weight_kg: 0, reps: 12, date: '2026-12-13' })
  assert.equal(heaviestSet([day('2026-12-13', set(40, 5, null, true))]), null)
})

test('the cue says to add weight after any working set at the top of the range, with or without RIR', () => {
  assert.equal(doubleProgressionCue([set(50, 10)], 10).level, 'add')
  assert.equal(doubleProgressionCue([set(50, 7, 0), set(50, 11, 0)], 10).level, 'add')
  assert.match(doubleProgressionCue([set(50, 10, 1)], 10).message, /rep range \(10\)/)
})

test('the cue says to try more weight if the reps left would have reached the top', () => {
  assert.equal(doubleProgressionCue([set(50, 8, 2)], 10).level, 'try')
  assert.equal(doubleProgressionCue([set(50, 8, 1)], 10), null)
})

test('there is no cue without a target, from warm-ups, or below the top without RIR', () => {
  assert.equal(doubleProgressionCue([set(50, 12, 1)], null), null)
  assert.equal(doubleProgressionCue([set(20, 15, 5, true)], 10), null)
  assert.equal(doubleProgressionCue([set(50, 9)], 10), null)
  assert.equal(doubleProgressionCue([], 10), null)
})

const press = { movement_pattern: 'push', is_unilateral: false }

test('the average RIR of last time decides the suggestion', () => {
  const at = (...rirs) => {
    const { reason, weight } = computeSuggestion(press, rirs.map(rir => set(60, 8, rir)))
    return [reason, weight]
  }
  assert.deepEqual(at(3), ['Add weight, too easy', 62.5])
  assert.deepEqual(at(4, 2), ['Add weight, too easy', 62.5])
  assert.deepEqual(at(3, 2), ['Same weight, aim for more reps', 60])
  assert.deepEqual(at(1), ['Same weight, aim for more reps', 60])
  assert.deepEqual(at(1, 0), ['Consolidate before progressing', 60])
  assert.deepEqual(at(0), ['Consolidate before progressing', 60])
})

test('the step depends on the exercise', () => {
  const step = (movement_pattern, is_unilateral = false) =>
    computeSuggestion({ movement_pattern, is_unilateral }, [set(100, 8, 4)]).weight - 100
  assert.deepEqual(['push', 'pull', 'squat', 'hinge', 'carry', 'other'].map(p => step(p)), [2.5, 2.5, 5, 5, 2.5, 2.5])
  assert.deepEqual(['push', 'pull', 'squat', 'hinge', 'carry'].map(p => step(p, true)), [1.25, 1.25, 5, 5, 2.5])
})

test('the suggestion starts from the last working set with an RIR', () => {
  assert.equal(computeSuggestion(press, [set(20, 10, 5, true), set(70, 8, 1), set(65, 8, 1), set(40, 12)]).weight, 65)
})

test('an exercise done without weight gets no weight filled in', () => {
  const { weight, reason } = computeSuggestion(press, [set(null, 12, 4)])
  assert.deepEqual([weight, reason], [null, 'Add weight, too easy'])
})

test('without an RIR there is no suggestion, and it says why', () => {
  assert.deepEqual(computeSuggestion(press, [set(60, 8)]), { reason: 'Log RIR to get a suggestion', weight: null, weight_left: null, weight_right: null })
  assert.equal(computeSuggestion(press, [set(20, 10, 3, true)]).reason, 'No sets logged yet')
})

// One session a week from 1 December, with these 1RMs.
const weekly = (...values) => values.map((v, i) => [`2026-12-${String(1 + 7 * i).padStart(2, '0')}`, v])

test('a trend needs four sessions over at least two weeks', () => {
  assert.equal(detectPlateau([]).status, 'insufficient_data')
  assert.equal(detectPlateau(weekly(100, 101, 102)).status, 'insufficient_data')
  assert.equal(detectPlateau(weekly(100, null, 101, 102)).status, 'insufficient_data')
  const daily = ['01', '02', '03', '04', '14'].map(d => [`2026-12-${d}`, 100])
  assert.equal(detectPlateau(daily).status, 'insufficient_data')
  assert.equal(detectPlateau([...daily, ['2026-12-15', 100]]).status, 'ok')
})

test('half a kilo a week is progress, less is a plateau', () => {
  const rising = detectPlateau(weekly(100, 100.5, 101, 101.5))
  assert.deepEqual([rising.is_plateaued, rising.slope_per_week, rising.weeks_analyzed], [false, 0.5, 3])
  assert.equal(rising.message, 'Progressing at +0.50 kg/week.')
  const slow = detectPlateau(weekly(100, 100.45, 100.9, 101.35))
  assert.equal(slow.is_plateaued, true)
  assert.equal(slow.message, 'e1RM has moved +0.45 kg/week over the last 3.0 weeks, so progress has stalled.')
  assert.match(detectPlateau(weekly(100, 99, 98, 97)).message, /-1\.00 kg\/week/)
  assert.match(detectPlateau(weekly(100, 100, 100, 100)).message, /\+0\.00 kg\/week/)
})

test('only the last four weeks count, or the last four sessions if there were fewer in them', () => {
  const old = [['2026-08-01', 50], ['2026-08-08', 60]]
  assert.equal(detectPlateau([...old, ...weekly(100, 100, 100, 100, 100)]).slope_per_week, 0)
  const sparse = detectPlateau([['2026-06-01', 10], ['2026-07-01', 100], ['2026-09-01', 100], ['2026-11-01', 100], ['2026-12-29', 100]])
  assert.deepEqual([sparse.status, sparse.slope_per_week], ['ok', 0])
})
