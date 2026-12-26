import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { EMPTY_FORM, readDraft, saveDraft, clearDrafts } from '../src/lib/setDrafts.js'

beforeEach(() => {
  const kept = new Map()
  globalThis.localStorage = {
    getItem: key => kept.get(key) ?? null,
    setItem: (key, value) => kept.set(key, String(value)),
    removeItem: key => kept.delete(key),
  }
})

test('a set with only its left side saved keeps its number', () => {
  const form = { ...EMPTY_FORM, weight_kg: '20', reps_right: '8', left_set: 3 }
  saveDraft(1, 2, form)
  assert.deepEqual(readDraft(1, 2), form)
  saveDraft(1, 2, EMPTY_FORM)
  assert.deepEqual(readDraft(1, 2), EMPTY_FORM)
})

test('a draft from before, or a damaged one, has no such number', () => {
  for (const left_set of [undefined, '3', 0, -1, 1.5, {}]) {
    saveDraft(1, 2, { ...EMPTY_FORM, reps_right: '8', left_set })
    assert.equal(readDraft(1, 2).left_set, null)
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
