import './phone.js'
import assert from 'node:assert/strict'
import { beforeEach, test } from 'node:test'
import { ensureSeeded } from '../src/local/catalogSync.js'
import { db } from '../src/local/db.js'
import { EXERCISES } from '../src/local/seed.js'

const exercise = (id, name, more) => ({ id, name, movement_pattern: 'pull', equipment: 'cable', is_unilateral: false, ...more })
const done = (id, exercise_id) => ({ id, session_id: 'workout', exercise_id, order_index: 0 })
const everything = async () => Object.fromEntries(await Promise.all(db.tables.map(async t => [t.name, await t.toArray()])))
const idOf = async name => (await db.exercises.toArray()).filter(e => e.name === name).map(e => e.id)

// A phone with an older catalog: "Cable fly" and "Cable Crossover" are one exercise now,
// "Tate Press" and "Board Press" are retired.
beforeEach(async () => {
  await Promise.all(db.tables.map(t => t.clear()))
  await db.exercises.bulkAdd([
    exercise('fly', 'Cable fly'), exercise('crossover', 'Cable Crossover'),
    exercise('tate', 'Tate Press'), exercise('board', 'Board Press'),
    exercise('own', 'My row', { is_custom: true }), exercise('own-lat', 'LAT PULLDOWN', { is_custom: true }),
  ])
  await db.sessionExercises.bulkAdd([
    done('1', 'fly'), done('2', 'crossover'), done('3', 'crossover'), done('4', 'tate'), done('5', 'own-lat'), done('6', 'crossover')])
  await db.programExercises.add({ id: 'p', program_day_id: 'day', exercise_id: 'fly', order_index: 0 })
  await db.setLogs.bulkAdd(['1', '2', '3', '4', '5', '6'].map(id => ({ id, session_exercise_id: id, set_number: 1, weight_kg: 50, reps: 8 })))
})

test('history follows an exercise that was merged, and nothing logged is lost', async () => {
  const sets = await db.setLogs.toArray()
  assert.equal(await ensureSeeded(), true)
  assert.deepEqual(await idOf('Cable fly'), ['crossover']) // the one used most
  assert.deepEqual((await db.sessionExercises.toArray()).map(se => se.exercise_id), ['crossover', 'crossover', 'crossover', 'tate', 'own-lat', 'crossover'])
  assert.equal((await db.programExercises.get('p')).exercise_id, 'crossover')
  assert.deepEqual(await db.setLogs.toArray(), sets)
})

test('a retired exercise goes only if it was never used, and own ones always stay', async () => {
  await ensureSeeded()
  assert.equal(await db.exercises.get('board'), undefined)
  assert.equal((await db.exercises.get('tate')).name, 'Tate Press')
  assert.equal((await db.exercises.get('own')).name, 'My row')
  // It stands in for the catalog's own, also as the base of the variations.
  assert.equal((await db.exercises.get('own-lat')).name, 'LAT PULLDOWN')
  assert.deepEqual(await idOf('Lat pulldown'), [])
  assert.equal((await db.exercises.get((await idOf('Close-grip lat pulldown'))[0])).variation_of, 'own-lat')
  assert.equal(await db.exercises.count(), EXERCISES.length + 2)
})

test('a second run has nothing to write', async () => {
  await ensureSeeded()
  const before = await everything()
  assert.equal(await ensureSeeded(), false)
  assert.deepEqual(await everything(), before)
})

test('a failure in the last step leaves everything as it was', async t => {
  const before = await everything()
  t.mock.method(db.exerciseMuscles, 'bulkAdd', async () => { throw new Error('no space') })
  await assert.rejects(ensureSeeded(), /no space/)
  assert.deepEqual(await everything(), before)
})
