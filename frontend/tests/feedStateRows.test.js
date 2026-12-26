import { test } from 'node:test'
import assert from 'node:assert/strict'
import { asRead, asSaved, asUnread, newRow } from '../src/research/feed/stateRows.js'

const NOW = Date.parse('2026-12-24T12:00:00.000Z')

test('reading and saving leave each other alone', () => {
  const read = asRead(newRow('pubmed:1'))
  assert.deepEqual(read, { id: 'pubmed:1', read: true, saved: false, saved_changed: null })
  assert.deepEqual(asSaved(read, true, NOW), { id: 'pubmed:1', read: true, saved: true, saved_changed: '2026-12-24T12:00:00.000Z' })
  assert.deepEqual(asRead(asSaved(newRow('pubmed:1'), true, NOW)), asSaved(read, true, NOW))
})

test('a report already read is not written again', () => {
  const row = asRead(newRow('pubmed:1'))
  assert.equal(asRead(row), row)
})

test('opening a retracted report is remembered, also if it was read before', () => {
  const row = asRead(newRow('pubmed:1'))
  assert.equal('retraction_seen' in row, false)
  const seen = asRead(row, true)
  assert.deepEqual(seen, { ...row, retraction_seen: true })
  assert.equal(asRead(seen, true), seen)
  assert.equal(asRead(seen), seen)
  assert.equal(asSaved(seen, true, NOW).retraction_seen, true)
})

test('undoing "Mark as read" keeps the bookmark, and a retraction counts as not seen', () => {
  const saved = asSaved(newRow('pubmed:1'), true, NOW)
  assert.deepEqual(asUnread(asRead(saved, true)), saved)
  assert.deepEqual(asUnread(asSaved(asRead(newRow('pubmed:1')), true, NOW)), saved)
})

test('each change to saved is later than the last, even if the clock moved back', () => {
  const first = asSaved(newRow('pubmed:1'), true, NOW)
  const sameMoment = asSaved(first, false, NOW)
  const clockMovedBack = asSaved(sameMoment, true, NOW - 3_600_000)
  assert.equal(sameMoment.saved_changed, '2026-12-24T12:00:00.001Z')
  assert.equal(clockMovedBack.saved_changed, '2026-12-24T12:00:00.002Z')
  assert.equal(clockMovedBack.saved, true)
})

// Combining with a backup treats a time that far ahead as unknown, so building on it would
// let the backup undo the change.
test('a time written while the clock was far ahead is replaced', () => {
  const wrongClock = asSaved(newRow('pubmed:1'), true, NOW + 60 * 86_400_000)
  assert.equal(asSaved(wrongClock, false, NOW).saved_changed, '2026-12-24T12:00:00.000Z')
})

test('saving the same way again still counts as a change', () => {
  const again = asSaved(asSaved(newRow('pubmed:1'), true, NOW), true, NOW + 5)
  assert.equal(again.saved_changed, '2026-12-24T12:00:00.005Z')
})

test('an unreadable time from an old backup is replaced', () => {
  assert.equal(asSaved({ ...newRow('pubmed:1'), saved_changed: 'yesterday' }, true, NOW).saved_changed, '2026-12-24T12:00:00.000Z')
})
