import { test } from 'node:test'
import assert from 'node:assert/strict'
import { setsPerWeek } from '../src/local/analytics.js'

const TODAY = '2026-12-26' // a Saturday

test('weeks run from Monday to Sunday, the current one last', () => {
  const weeks = setsPerWeek([
    { date: '2026-12-21', sets: 5 }, { date: '2026-12-26', sets: 2 }, // this week
    { date: '2026-12-20', sets: 3 }, { date: '2026-12-14', sets: 4 }, // the one before
  ], TODAY)
  assert.equal(weeks.length, 8)
  assert.deepEqual(weeks.slice(-2), [{ start: '2026-12-14', sets: 7 }, { start: '2026-12-21', sets: 7 }])
  assert.equal(weeks[0].start, '2026-11-02')
})

test('weeks off count as 0, and older or future dates are left out', () => {
  const weeks = setsPerWeek([{ date: '2026-11-01', sets: 9 }, { date: '2026-12-27', sets: 9 }, { date: '2026-11-02', sets: 1 }], TODAY)
  assert.deepEqual(weeks.map(week => week.sets), [1, 0, 0, 0, 0, 0, 0, 0])
})

test('on a Monday the new week has just begun, and on a Sunday it is not over', () => {
  assert.equal(setsPerWeek([], '2026-12-28').at(-1).start, '2026-12-28')
  assert.equal(setsPerWeek([], '2026-12-27').at(-1).start, '2026-12-21')
})
