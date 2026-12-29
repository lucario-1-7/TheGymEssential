import './phone.js'
import { beforeEach, mock, test } from 'node:test'
import assert from 'node:assert/strict'
import { db, exportAll, importAll, startEmpty } from '../src/local/db.js'
import { dispatch } from '../src/local/localApi.js'
import { dateKey } from '../src/local/analytics.js'
import { setActiveSession } from '../src/lib/activeSession.js'

const get = path => dispatch('GET', path)
const post = (path, body) => dispatch('POST', path, body)

// 2026-12-28 is a Monday.
const at = (day, hour = 18) => mock.timers.setTime(new Date(`${day}T${String(hour).padStart(2, '0')}:00:00`).getTime())
const today = () => dateKey(new Date())

mock.timers.enable({ apis: ['Date'] })
beforeEach(async () => {
  at('2026-12-28')
  setActiveSession(null)
  await startEmpty()
})

const find = async test => (await get('/exercises')).find(test)
const mainMuscles = e => e.muscle_targets.filter(m => m.is_primary).length
const exerciseId = async () => (await find(e => !e.is_unilateral && mainMuscles(e) === 1)).id

async function workout(exId, ...sets) {
  const session = await post('/sessions/local', { date: today() })
  const se = await post(`/sessions/detail/${session.id}/exercises`, { exercise_id: exId, order_index: 0 })
  const logged = []
  for (const [i, set] of sets.entries()) {
    logged.push(await post(`/sessions/exercises/${se.id}/sets`, { set_number: i + 1, weight_kg: 50, reps: 8, rir: 1, ...set }))
  }
  return { id: session.id, se, logged }
}

// A program that trains on the given weekdays, Monday being 0.
const program = (exId, ...weekdays) => ({
  name: 'Plan',
  days: Array.from({ length: 7 }, (_, day_of_week) => ({
    day_of_week, is_rest: !weekdays.includes(day_of_week), label: null,
    exercises: weekdays.includes(day_of_week) ? [{ exercise_id: exId, order_index: 0, target_sets: 2, target_reps_min: 6, target_reps_max: 10 }] : [],
  })),
})
const missedDates = async () => (await post('/missed/local/scan')).map(m => m.date)

test('this week starts on Monday, for the volume and for the sets per week', async () => {
  const id = await exerciseId()
  for (const day of ['2026-12-20', '2026-12-21', '2026-12-27', '2026-12-28', '2026-12-29']) {
    at(day)
    await workout(id, {})
  }
  const { total_sets } = await get('/volume/local?period=week')
  assert.equal(total_sets, 2)
  assert.deepEqual((await get('/volume/local/weeks')).slice(-3).map(w => [w.start, w.sets]), [['2026-12-14', 1], ['2026-12-21', 2], ['2026-12-28', 2]])
  assert.equal((await get('/volume/local?period=all')).total_sets, 5)
})

test('a set counts for each of its main muscles, but once in the total', async () => {
  const ex = await find(e => !e.is_unilateral && mainMuscles(e) === 2)
  await workout(ex.id, {}, {}, { is_warmup: true })
  const { total_sets, muscles } = await get('/volume/local?period=week')
  assert.equal(total_sets, 2)
  assert.deepEqual(muscles.map(m => m.sets), [2, 2])
})

test('left and right are one set, and come back in that order', async () => {
  const ex = await find(e => e.is_unilateral)
  for (let i = 0; i < 6; i++) {
    const { id } = await workout(ex.id, { side: 'right', set_number: 1 }, { side: 'left', set_number: 1 })
    const reread = await get(`/sessions/detail/${id}`)
    assert.deepEqual(reread.session_exercises[0].sets.map(s => s.side), ['left', 'right'])
  }
  assert.equal((await get('/volume/local?period=week')).total_sets, 6)
})

test('of two workouts on one day the later one is the last', async () => {
  const id = await exerciseId()
  for (let i = 0; i < 5; i++) {
    at('2026-12-28', 7 + i)
    const { id: sid } = await workout(id, { weight_kg: 40 + i })
    assert.equal((await get(`/sessions/local/suggestions/${id}`)).last_session.sets[0].weight_kg, 40 + i)
    assert.equal((await get('/sessions/local'))[0].id, sid)
  }
  assert.deepEqual((await get('/sessions/local/by-date?date=2026-12-28')).map(s => s.session_exercises[0].sets[0].weight_kg), [40, 41, 42, 43, 44])
})

test('a personal best has the date it was first reached, everywhere', async () => {
  const id = await exerciseId()
  at('2026-12-21')
  await workout(id, { weight_kg: 60 })
  at('2026-12-28')
  await workout(id, { weight_kg: 60 })
  assert.equal((await get(`/sessions/local/suggestions/${id}`)).pr.date, '2026-12-21')
  assert.equal((await get(`/progress/local/exercise/${id}`)).pr.date, '2026-12-21')
})

test('skipped training days are found, also if the next workout is started first', async () => {
  const id = await exerciseId()
  at('2026-12-14')
  await post('/programs/local', program(id, 0, 2, 4))
  await workout(id, {})
  at('2026-12-21')
  await workout(id, {})
  assert.deepEqual(await missedDates(), ['2026-12-16', '2026-12-18'])
  await post('/missed/local/answer', { reason: 'Ill' })
  assert.deepEqual(await missedDates(), [])
  assert.equal((await get('/missed/local')).length, 2)
})

test('a workout that was only opened, or one dated in the future, hides no skipped day', async () => {
  const id = await exerciseId()
  at('2026-12-14')
  await post('/programs/local', program(id, 0, 2, 4))
  await workout(id, {})
  at('2027-06-01')
  await workout(id, {})
  at('2026-12-17')
  await workout(id)
  await db.missedSessions.clear()
  at('2026-12-19')
  assert.deepEqual(await missedDates(), ['2026-12-16', '2026-12-18'])
})

test('a new schedule says nothing about the days before it, and the old one still counts until then', async () => {
  const id = await exerciseId()
  at('2026-12-14')
  const { id: pid } = await post('/programs/local', program(id, 0, 2))
  await workout(id, {})
  at('2026-12-18')
  await dispatch('PUT', `/programs/local/${pid}`, program(id, 0, 1, 2, 3, 4, 5, 6))
  assert.deepEqual(await missedDates(), ['2026-12-16'])
  at('2026-12-20')
  assert.deepEqual(await missedDates(), ['2026-12-16', '2026-12-19'])
  const other = await post('/programs/local', program(id, 0, 1, 2, 3, 4, 5, 6))
  at('2026-12-23')
  await dispatch('PATCH', `/programs/local/activate/${other.id}`)
  assert.deepEqual(await missedDates(), ['2026-12-16', '2026-12-19', '2026-12-20', '2026-12-21', '2026-12-22'])
})

test('changing a program without changing its days keeps the schedule', async () => {
  const id = await exerciseId()
  at('2026-12-14')
  const { id: pid } = await post('/programs/local', program(id, 0, 2))
  await workout(id, {})
  at('2026-12-16')
  await dispatch('PUT', `/programs/local/${pid}`, { ...program(id, 0, 2), name: 'Renamed' })
  at('2026-12-17')
  assert.deepEqual(await missedDates(), ['2026-12-16'])
})

test('a workout opened on one day and first used on another gets the day it was used', async () => {
  const id = await exerciseId()
  at('2026-12-28')
  const { id: sid, se } = await workout(id)
  at('2026-12-30')
  const set = await post(`/sessions/exercises/${se.id}/sets`, { set_number: 1, weight_kg: 50, reps: 8, rir: 1 })
  assert.equal(set.session_date, '2026-12-30')
  assert.equal((await get(`/sessions/detail/${sid}`)).date, '2026-12-30')
  at('2026-12-31')
  assert.equal((await post(`/sessions/exercises/${se.id}/sets`, { set_number: 2, weight_kg: 50, reps: 8, rir: 1 })).session_date, '2026-12-30')
})

test('a workout started just before midnight keeps its day', async () => {
  const id = await exerciseId()
  at('2026-12-28', 23)
  const { se } = await workout(id)
  at('2026-12-29', 0)
  assert.equal((await post(`/sessions/exercises/${se.id}/sets`, { set_number: 1, weight_kg: 50, reps: 8, rir: 1 })).session_date, '2026-12-28')
})

test('cleaning up empty workouts never takes one that just got a set', async () => {
  const id = await exerciseId()
  for (let i = 0; i < 10; i++) {
    const { id: sid, se } = await workout(id)
    await Promise.all([post(`/sessions/exercises/${se.id}/sets`, { set_number: 1, weight_kg: 50, reps: 8 }), get('/sessions/local')])
    assert.equal((await get(`/sessions/detail/${sid}`)).session_exercises[0].sets.length, 1)
  }
  await workout(id)
  assert.equal((await get('/sessions/local')).length, 10)
  assert.equal(await db.sessions.count(), 10)
})

test('there is an active program as long as a new one is made', async () => {
  const id = await exerciseId()
  const first = await post('/programs/local', program(id, 0))
  await post('/programs/local', { ...program(id, 1), name: 'Second' })
  await dispatch('DELETE', `/programs/${first.id}`)
  await post('/programs/local', { ...program(id, 2), name: 'Third' })
  assert.deepEqual((await get('/programs/local')).map(p => [p.name, p.is_active]), [['Second', false], ['Third', true]])
})

test('bodyweight comes in the order it was logged, and an entry can be deleted', async () => {
  for (let i = 0; i < 8; i++) {
    at('2026-12-28', 7 + i)
    await post('/users/local/bodyweight', { weight_kg: 80 + i, date: today() })
  }
  await post('/users/local/bodyweight', { weight_kg: 90, date: '2026-12-01' })
  const logs = await get('/users/local/bodyweight')
  assert.deepEqual(logs.map(l => l.weight_kg), [90, 80, 81, 82, 83, 84, 85, 86, 87])
  await dispatch('DELETE', `/users/local/bodyweight/${logs[0].id}`)
  assert.equal((await get('/users/local/bodyweight')).length, 8)
})

test('a workout can be filled from the plan only once, even when asked twice', async () => {
  const id = await exerciseId()
  await post('/programs/local', program(id, 0))
  const { id: sid } = await post('/sessions/local', { date: today() })
  await Promise.all([1, 2, 3].map(() => post(`/sessions/detail/${sid}/populate`)))
  const { session_exercises } = await get(`/sessions/detail/${sid}`)
  assert.deepEqual(session_exercises.map(se => [se.exercise.id, se.target_sets, se.target_reps_max]), [[id, 2, 10]])
})

test('a backup brings everything back, and a broken one changes nothing', async () => {
  const id = await exerciseId()
  await post('/programs/local', program(id, 0))
  const { id: sid } = await workout(id, { weight_kg: 60 }, { notes: 'last one was hard' })
  const dump = JSON.parse(JSON.stringify(await exportAll()))
  await startEmpty()
  assert.deepEqual(await get('/sessions/local'), [])
  await importAll(dump)
  assert.equal((await get(`/sessions/detail/${sid}`)).session_exercises[0].sets.length, 2)
  assert.deepEqual((await exportAll()).tables, dump.tables)
  for (const broken of [null, {}, { ...dump, version: 9 }, { ...dump, tables: { ...dump.tables, setLogs: undefined } }, { ...dump, tables: { ...dump.tables, sessions: [{ id: 1 }] } }]) {
    await assert.rejects(importAll(broken), /was not changed/)
  }
  assert.deepEqual((await exportAll()).tables, dump.tables)
})

test('a set is a PR if it beats an earlier workout, and never without a rep', async () => {
  const id = await exerciseId()
  const isPr = async (...sets) => (await workout(id, ...sets)).logged.map(s => s.is_pr)
  assert.deepEqual(await isPr({ weight_kg: 60 }, { weight_kg: 70 }), [false, false])
  at('2026-12-29')
  assert.deepEqual(await isPr({ weight_kg: 70 }, { weight_kg: 75, is_warmup: true }, { weight_kg: 80, reps: 0 }, { weight_kg: 72.5 }), [false, false, false, true])
  assert.equal((await get(`/sessions/local/suggestions/${id}`)).pr.weight_kg, 72.5)
})

test('an exercise that is in a workout twice shows all its sets next time, in order', async () => {
  const id = await exerciseId()
  for (let i = 0; i < 5; i++) {
    at(`2026-12-${20 + i}`)
    const { id: sid } = await workout(id, { weight_kg: 60 })
    const second = await post(`/sessions/detail/${sid}/exercises`, { exercise_id: id, order_index: 1 })
    await post(`/sessions/exercises/${second.id}/sets`, { set_number: 1, weight_kg: 40, reps: 12, rir: 2 })
    assert.deepEqual((await get(`/sessions/local/suggestions/${id}`)).last_session.sets.map(s => s.weight_kg), [60, 40])
  }
})

test('a workout with only a comment is kept', async () => {
  const { id } = await post('/sessions/local', { date: today() })
  await dispatch('PATCH', `/sessions/detail/${id}`, { notes: 'Shoulder hurt, went home' })
  assert.deepEqual((await get('/sessions/local')).map(s => s.notes), ['Shoulder hurt, went home'])
})

test('days skipped before a workout is first used are found, even if it was open all along', async () => {
  const id = await exerciseId()
  at('2026-12-11')
  await post('/programs/local', program(id, 0, 1, 2, 3, 4))
  await workout(id, {})
  at('2026-12-14')
  const { id: sid, se } = await workout(id)
  setActiveSession(sid)
  at('2026-12-17')
  await post(`/sessions/exercises/${se.id}/sets`, { set_number: 1, weight_kg: 50, reps: 8, rir: 1 })
  assert.deepEqual(await missedDates(), ['2026-12-14', '2026-12-15', '2026-12-16'])
})

test('a workout dated in the future is not part of this week', async () => {
  const id = await exerciseId()
  await workout(id, {})
  at('2026-12-30')
  await workout(id, {})
  at('2026-12-28')
  assert.equal((await get('/volume/local?period=week')).total_sets, 1)
})

test('the database opens again after it was closed', async () => {
  await workout(await exerciseId(), {})
  db.close()
  assert.equal((await get('/sessions/local')).length, 1)
  assert.equal((await get('/exercises')).length > 200, true)
})

test('own exercises can be made, changed and deleted, but not while they are used', async () => {
  const [chest] = await get('/exercises/muscle-groups')
  const body = { name: ' Zz press ', movement_pattern: 'push', equipment: 'machine', is_unilateral: false, muscles: [{ muscle_group_id: chest.id, is_primary: true }] }
  const { id, name } = await post('/exercises/', body)
  assert.equal(name, 'Zz press')
  await assert.rejects(post('/exercises/', { ...body, name: 'zz PRESS' }), /already exists/)
  const variation = await post('/exercises/', { ...body, name: 'Zz press (wide)', variation_of: id })
  assert.equal(variation.variation_of, id)
  // Two with one name, as older versions allowed.
  await db.exercises.update(variation.id, { name: 'zz press' })
  assert.equal((await dispatch('PATCH', `/exercises/${id}`, { ...body, equipment: 'cable' })).equipment, 'cable')
  await assert.rejects(dispatch('PATCH', `/exercises/${id}`, { ...body, name: (await find(e => !e.is_custom)).name }), /already exists/)

  const { logged } = await workout(id, {})
  await assert.rejects(dispatch('DELETE', `/exercises/${id}`), /used in a program or session/)
  await dispatch('DELETE', `/sessions/sets/${logged[0].id}`)
  assert.deepEqual(await get('/sessions/local'), [])
  await dispatch('DELETE', `/exercises/${id}`)
  assert.equal((await find(e => e.id === variation.id)).variation_of, null)
  const own = await find(e => !e.is_custom)
  await assert.rejects(dispatch('PATCH', `/exercises/${own.id}`, body), /Only exercises you created/)
})

test('the recap lists what beat an earlier workout, also after a set was deleted', async () => {
  const id = await exerciseId()
  await workout(id, { weight_kg: 60 })
  at('2026-12-29')
  const { id: sid, logged } = await workout(id, { weight_kg: 800 }, { weight_kg: 62.5 })
  assert.deepEqual((await get(`/sessions/detail/${sid}/prs`)).map(p => p.weight_kg), [800])
  await dispatch('DELETE', `/sessions/sets/${logged[0].id}`)
  assert.deepEqual((await get(`/sessions/detail/${sid}/prs`)).map(p => p.weight_kg), [62.5])
  await dispatch('DELETE', `/sessions/${sid}`)
  assert.equal((await get(`/sessions/local/suggestions/${id}`)).pr.weight_kg, 60)
  await assert.rejects(get(`/sessions/detail/${sid}`), err => err.status === 404)
})
