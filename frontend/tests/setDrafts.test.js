import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { EMPTY_FORM, readDraft, saveDraft, clearDrafts, hasUnlogged } from '../src/lib/setDrafts.js'

beforeEach(() => {
  const kept = new Map()
  globalThis.localStorage = {
    getItem: key => kept.get(key) ?? null,
    setItem: (key, value) => kept.set(key, String(value)),
    removeItem: key => kept.delete(key),
  }
})

test('a form is kept until it is empty again', () => {
  const form = { ...EMPTY_FORM, weight_kg: '20', reps_right: '8' }
  saveDraft(1, 2, form)
  assert.deepEqual(readDraft(1, 2), form)
  saveDraft(1, 2, EMPTY_FORM)
  assert.deepEqual(readDraft(1, 2), EMPTY_FORM)
})

test('a damaged draft has no reps, and an erased weight stays erased', () => {
  for (const reps of [undefined, null, 'abc', {}, NaN]) {
    saveDraft(1, 2, { ...EMPTY_FORM, notes: 'x', reps, weight_kg: '' })
    assert.deepEqual(readDraft(1, 2), { ...EMPTY_FORM, notes: 'x', weight_kg: '' })
  }
  localStorage.setItem('tge.setDrafts', '{broken')
  assert.deepEqual(readDraft(1, 2), EMPTY_FORM)
})

test('only typed reps count as a set that is not logged yet', () => {
  for (const typed of [{ weight_kg: '20' }, { notes: 'x' }, { rir: '2' }]) {
    saveDraft(1, 2, { ...EMPTY_FORM, ...typed })
    assert.equal(hasUnlogged(1), false)
  }
  for (const typed of [{ reps: '8' }, { reps_left: '8' }, { reps_right: '8' }]) {
    saveDraft(1, 2, { ...EMPTY_FORM, ...typed })
    assert.equal(hasUnlogged(1), true)
    assert.equal(hasUnlogged(9), false)
  }
})

test('drafts belong to one workout', () => {
  saveDraft(1, 2, { ...EMPTY_FORM, reps: '8' })
  assert.deepEqual(readDraft(9, 2), EMPTY_FORM)
  clearDrafts(9)
  assert.equal(readDraft(1, 2).reps, '8')
  clearDrafts(1)
  assert.deepEqual(readDraft(1, 2), EMPTY_FORM)
})
