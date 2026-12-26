import { test } from 'node:test'
import assert from 'node:assert/strict'
import { sessionPr } from '../src/local/analytics.js'

const day = (session_id, ...sets) => ({ se: { session_id }, date: '2026-12-01', sets: sets.map(([weight_kg, reps, is_warmup = false]) => ({ weight_kg, reps, is_warmup })) })

test('a session gets one PR per exercise, from the best before it to its own best', () => {
  const history = [day('now', [75, 6], [77.5, 5], [60, 10]), day('old', [72.5, 7]), day('older', [70, 8])]
  assert.deepEqual(sessionPr(history, 'now'), { weight_kg: 77.5, before_kg: 72.5 })
})

test('the same weight with more reps, or a warm-up, is no PR', () => {
  assert.equal(sessionPr([day('now', [72.5, 9], [80, 3, true]), day('old', [72.5, 7])], 'now'), null)
})

test('an exercise done for the first time, or only without weight before, has nothing to beat', () => {
  assert.equal(sessionPr([day('now', [40, 10])], 'now'), null)
  assert.equal(sessionPr([day('now', [5, 10]), day('old', [null, 12])], 'now'), null)
})

test('an exercise planned but not done is no PR', () => {
  assert.equal(sessionPr([day('now'), day('old', [40, 10])], 'now'), null)
})
