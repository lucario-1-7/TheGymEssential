import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mergeReportState } from '../src/local/reportState.js'

const NOW = Date.parse('2026-12-24T12:00:00.000Z')
const MON = '2026-12-21T08:00:00.000Z'
const TUE = '2026-12-22T08:00:00.000Z'
const HOUR = 60 * 60 * 1000
const at = (ms) => new Date(ms).toISOString()

const row = (read, saved, saved_changed = null, id = 'pubmed:1') => ({ id, read, saved, saved_changed })
const merge = (a, b, now = NOW) => mergeReportState(a, b, now)
const byId = (rows) => [...rows].sort((x, y) => (x.id < y.id ? -1 : 1))

// Checks both directions, because which side is the backup must not matter.
function bothWays(a, b, expected) {
  assert.deepEqual(merge([a], [b]), [expected])
  assert.deepEqual(merge([b], [a]), [expected])
}

test('once read on either side, always read', () => {
  bothWays(row(true, false), row(false, false), row(true, false))
  bothWays(row(true, false), row(false, true, TUE), row(true, true, TUE))
  bothWays(row(false, false), row(false, false), row(false, false))
})

test('a retraction seen on either side stays seen', () => {
  bothWays({ ...row(true, false), retraction_seen: true }, row(true, true, MON), { ...row(true, true, MON), retraction_seen: true })
  assert.deepEqual(merge([{ ...row(true, false), retraction_seen: 'yes' }], []), [row(true, false)])
})

test('the later change to saved wins, in either direction', () => {
  bothWays(row(false, true, MON), row(false, false, TUE), row(false, false, TUE))
  bothWays(row(false, false, MON), row(false, true, TUE), row(false, true, TUE))
})

test('read comes from one side while saved comes from the other', () => {
  bothWays(row(true, true, MON), row(false, false, TUE), row(true, false, TUE))
})

test('saved beats never touched, and never touched does not undo an unsave', () => {
  bothWays(row(true, false), row(false, true, MON), row(true, true, MON))
  bothWays(row(true, false), row(false, false, MON), row(true, false, MON))
})

test('a report stays saved when the times are equal', () => {
  bothWays(row(false, true, MON), row(false, false, MON), row(false, true, MON))
  // The same moment written differently is still the same moment.
  bothWays(row(false, true, '2026-12-21T08:00:00Z'), row(false, false, MON), row(false, true, MON))
  bothWays(row(false, true, '2026-12-21T13:30:00+05:30'), row(false, false, MON), row(false, true, MON))
})

test('times are compared as moments, not as text', () => {
  // 09:00 in India is 03:30 UTC, before MON even though it sorts after it as text.
  bothWays(row(false, true, '2026-12-21T09:00:00+05:30'), row(false, false, MON), row(false, false, MON))
})

test('rows found on one side only are kept', () => {
  const a = row(true, false, null, 'pubmed:1')
  const b = row(false, true, MON, 'pubmed:2')
  const c = row(false, false, TUE, 'pubmed:3')
  assert.deepEqual(byId(merge([a], [b, c])), [a, b, c])
  assert.deepEqual(byId(merge([b, c], [a])), [a, b, c])
  assert.deepEqual(merge([a], []), [a])
  assert.deepEqual(merge([], [a]), [a])
  assert.deepEqual(merge([], []), [])
})

test('a broken time never beats a real one, but does not lose the saved report either', () => {
  for (const bad of [undefined, null, '', 'yesterday', '2026-13-45T00:00:00.000Z', 99999999999999, {}, [], true, NaN]) {
    bothWays(row(false, true, bad), row(false, false, MON), row(false, false, MON))
    bothWays(row(false, false, bad), row(false, true, MON), row(false, true, MON))
    bothWays(row(false, true, bad), row(false, false), row(false, true))
    assert.deepEqual(merge([], [row(false, true, bad)]), [row(false, true)])
  }
})

test('a time far in the future counts as unknown, on either side', () => {
  for (const far of ['2099-01-01T00:00:00.000Z', '+275760-09-13T00:00:00.000Z', at(NOW + 25 * HOUR)]) {
    bothWays(row(false, true, far), row(false, false, MON), row(false, false, MON))
    bothWays(row(false, false, far), row(false, true, MON), row(false, true, MON))
    // Stored without the time, so it can't start winning once that date arrives.
    assert.deepEqual(merge([row(false, true, far)], []), [row(false, true)])
  }
})

test('a clock a little ahead is accepted', () => {
  const soon = at(NOW + 5 * HOUR)
  bothWays(row(false, false, soon), row(false, true, MON), row(false, false, soon))
})

test('restoring the same broken backup again does not undo what the user did since', () => {
  const backup = [row(false, true, '2099-01-01T00:00:00.000Z')]
  const first = merge([], backup)
  assert.deepEqual(first, [row(false, true)])
  const unsaved = [{ ...first[0], saved: false, saved_changed: MON }]
  assert.deepEqual(merge(unsaved, backup), unsaved)
})

test('unusable rows are skipped and the rest is kept', () => {
  const good = row(true, true, MON, 'pubmed:7')
  const bad = [null, undefined, 0, 7, 'text', true, [], {}, { read: true }, row(true, true, MON, ''), row(true, true, MON, 5), row(true, true, MON, null), row(true, true, MON, ['pubmed:7'])]
  assert.deepEqual(merge([], [...bad, good, ...bad]), [good])
  assert.deepEqual(merge([good], bad), [good])
})

test('a row with one broken field keeps the others', () => {
  assert.deepEqual(merge([], [row('yes', true, MON)]), [row(false, true, MON)])
  assert.deepEqual(merge([], [{ id: 'pubmed:1', read: true }]), [row(true, false)])
  assert.deepEqual(merge([], [{ id: 'pubmed:1', saved: true, saved_changed: MON }]), [row(false, true, MON)])
})

test('an unreadable saved value can not undo a save, whatever its time', () => {
  for (const bad of ['no', null, undefined, 0, 1, {}]) {
    bothWays(row(true, bad, TUE), row(false, true, MON), row(true, true, MON))
  }
})

test('the same report twice in one list is combined', () => {
  assert.deepEqual(merge([], [row(true, true, MON), row(false, false, TUE)]), [row(true, false, TUE)])
  assert.deepEqual(merge([], [row(false, false, TUE), row(true, true, MON)]), [row(true, false, TUE)])
})

test('ids that look like object internals are ordinary ids', () => {
  const rows = ['__proto__', 'constructor', 'toString'].map(id => row(true, true, MON, id))
  assert.deepEqual(merge(rows, rows), rows)
})

test('the lists passed in are not changed', () => {
  const a = [Object.freeze(row(false, true, MON))]
  const b = [Object.freeze(row(true, false, TUE))]
  merge(Object.freeze(a), Object.freeze(b))
  assert.deepEqual(a, [row(false, true, MON)])
})

test('order, grouping and repeats never change the result', () => {
  const times = [null, 'broken', '2099-01-01T00:00:00.000Z', MON, '2026-12-21T08:00:00Z', TUE]
  const all = []
  for (const read of [true, false, 'x']) for (const saved of [true, false, 'x']) for (const t of times) all.push(row(read, saved, t))

  for (const a of all) {
    assert.deepEqual(merge([a], [a]), merge([a], []))
    for (const b of all) {
      const ab = merge([a], [b])
      assert.deepEqual(ab, merge([b], [a]))
      assert.deepEqual(merge(ab, [b]), ab)
      assert.deepEqual(merge(ab, [a]), ab)
      for (const c of all) {
        assert.deepEqual(merge(ab, [c]), merge([a], merge([b], [c])))
      }
    }
  }
})
