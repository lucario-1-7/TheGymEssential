import { test } from 'node:test'
import assert from 'node:assert/strict'
import { groupVariations, nameMatcher } from '../src/lib/exerciseGroups.js'
import { nextSetNumber, shownNumber } from '../src/lib/setNumber.js'
import { EXERCISES } from '../src/local/seed.js'

const found = search => EXERCISES.filter(nameMatcher(search)).length

test('the usual spellings of an exercise all find it', () => {
  for (const [plain, ...others] of [
    ['pull up', 'pull-up', 'pullup', 'Pull-Ups', 'pull up '],
    ['push up', 'push-up', 'pushup', 'pushups'],
    ['sit up', 'sit-up', 'situp'],
    ['bench press', 'press bench', 'bench, press', 'bénch press'],
    ['tricep', 'triceps'],
    ['squat', 'squats', ' squat'],
  ]) {
    assert.ok(found(plain) > 0, plain)
    for (const other of others) assert.equal(found(other), found(plain), other)
  }
  assert.equal(found('zzz'), 0)
  assert.ok(!nameMatcher('leg')({ name: 'Cable glute kickback' }))
  assert.equal(found(''), EXERCISES.length)
  assert.equal(found(' - '), EXERCISES.length)
})

test('variations are listed under their base, or on their own without it', () => {
  const [base, a, b] = [{ id: 1 }, { id: 2, variation_of: 1 }, { id: 3, variation_of: 9 }]
  assert.deepEqual(groupVariations([a, b, base]), [{ exercise: b, variations: [] }, { exercise: base, variations: [a] }])
})

const sides = (...rows) => rows.map(([set_number, side, is_warmup = false]) => ({ set_number, side, is_warmup }))

test('sides logged one at a time make one set', () => {
  assert.equal(nextSetNumber([], 'left'), 1)
  assert.equal(nextSetNumber(sides([1, 'left']), 'right'), 1)
  assert.equal(nextSetNumber(sides([1, 'left'], [1, 'right']), 'left'), 2)
  assert.equal(nextSetNumber(sides([1, 'left'], [2, 'left'], [3, 'left']), 'right'), 1)
  assert.equal(nextSetNumber(sides([1, 'left'], [2, 'left'], [1, 'right']), 'right'), 2)
})

test('a new set gets a new number', () => {
  assert.equal(nextSetNumber(sides([1, 'left']), 'left'), 2)
  assert.equal(nextSetNumber(sides([1, 'left']), 'both'), 2)
  assert.equal(nextSetNumber(sides([1, 'left', true]), 'right'), 2)
  assert.equal(nextSetNumber(sides([1, 'left', true]), 'right', true), 1)
  assert.equal(nextSetNumber(sides([1, 'both'], [3, 'both'])), 4)
})

test('a deleted set leaves no gap in the numbers shown', () => {
  const sets = sides([1, 'left'], [1, 'right'], [3, 'left'], [3, 'right'], [4, 'left'])
  assert.deepEqual(sets.map(s => shownNumber(sets, s.set_number)), [1, 1, 2, 2, 3])
  assert.equal(shownNumber(sets, nextSetNumber(sets, 'right')), 3)
  assert.equal(shownNumber(sets, nextSetNumber(sets, 'left')), 4)
  assert.equal(shownNumber([], 1), 1)
})
