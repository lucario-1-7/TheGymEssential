import assert from 'node:assert/strict'
import { readdirSync } from 'node:fs'
import { test } from 'node:test'
import { JOINT_ACTION_TAXONOMY } from '../src/constants/jointActions.js'
import { RETIRED_EXERCISES } from '../src/local/retiredExercises.js'
import { EXERCISES, MUSCLE_GROUPS } from '../src/local/seed.js'

const ACTIONS = Object.entries(JOINT_ACTION_TAXONOMY).flatMap(([joint, actions]) => actions.map(action => `${joint}:${action}`))
const key = name => name.trim().toLowerCase()
const bad = check => EXERCISES.filter(check).map(e => e.name)

test('names, older names and retired names are all different', () => {
  const all = [...EXERCISES.flatMap(e => [e.name, ...e.aliases]), ...RETIRED_EXERCISES].map(key)
  assert.deepEqual(all.filter((name, i) => all.indexOf(name) !== i), [])
})

test('a variation belongs to an exercise that is not a variation itself', () => {
  const bases = new Set(EXERCISES.filter(e => !e.variation_of).map(e => e.name))
  assert.deepEqual(bad(e => e.variation_of && !bases.has(e.variation_of)), [])
})

test('muscles, movements and equipment are ones the app knows', () => {
  const equipment = ['barbell', 'dumbbell', 'cable', 'machine', 'bodyweight']
  const patterns = ['push', 'pull', 'hinge', 'squat', 'carry']
  assert.deepEqual(bad(e => !e.primary.length || ![...e.primary, ...e.secondary].every(m => MUSCLE_GROUPS.includes(m))), [])
  assert.deepEqual(bad(e => !e.movements.length || !e.movements.every(m => ACTIONS.includes(m))), [])
  assert.deepEqual(bad(e => !equipment.includes(e.equipment) || !patterns.includes(e.movement_pattern)), [])
})

test('every movement in the filter finds something', () => {
  assert.deepEqual(ACTIONS.filter(action => !EXERCISES.some(e => e.movements.includes(action))), [])
})

// Android tells upper and lower case apart and Windows doesn't, so compare with the real folder names.
test('every exercise has a picture', () => {
  const folders = new Set(readdirSync(new URL('../public/exercises', import.meta.url)))
  assert.deepEqual(bad(e => !folders.has(/^\/exercises\/([^/]+)\/0\.webp$/.exec(e.image)?.[1])), [])
})
