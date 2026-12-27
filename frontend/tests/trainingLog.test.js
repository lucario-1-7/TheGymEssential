import test from 'node:test'
import assert from 'node:assert/strict'
import { TrainingLog, forgetAll, remember } from '../src/local/memory.js'

const session = (id, date = '2026-01-01') => ({ id, date })
const done = (id, session_id, exercise_id, order_index = 0) => ({ id, session_id, exercise_id, order_index })
const set = (id, session_exercise_id, set_number) => ({ id, session_exercise_id, set_number })
const ids = rows => rows.map(row => row.id)

const sample = () => new TrainingLog(
  [session('s2'), session('s1')],
  [done('e3', 's2', 'bench'), done('e1', 's1', 'bench'), done('e2', 's1', 'squat')],
  [set('b', 'e1', 2), set('d', 'e1', 1), set('a', 'e1', 2), set('c', 'e3', 1)],
)

test('finds rows by session, exercise and session exercise, in a fixed order', () => {
  const log = sample()
  assert.deepEqual(ids(log.sessions), ['s1', 's2'])
  assert.deepEqual(ids(log.exercisesIn('s1')), ['e1', 'e2'])
  assert.deepEqual(ids(log.timesDone('bench')), ['e1', 'e3'])
  assert.deepEqual(ids(log.setsOf('e1')), ['d', 'a', 'b'])
  assert.deepEqual(log.setsOf('nothing'), [])
  assert.equal(log.session('nothing'), undefined)
})

test('ends up the same through changes as when read afresh', () => {
  const log = new TrainingLog([], [], [])
  log.putSession(session('s2', 'old'))
  log.putSession(session('s1'))
  log.putSession(session('s2'))
  log.addExercises([done('e3', 's2', 'bench'), done('e1', 's1', 'bench')])
  log.addExercises([done('e2', 's1', 'squat'), done('e1', 's1', 'bench')])
  for (const row of [set('c', 'e3', 1), set('b', 'e1', 2), set('x', 'e1', 3), set('a', 'e1', 2), set('d', 'e1', 1), set('a', 'e1', 2)]) log.addSet(row)
  log.removeSet(set('x', 'e1', 3))
  const fresh = sample()
  assert.deepEqual(log.sessions, fresh.sessions)
  for (const id of ['s1', 's2']) assert.deepEqual(log.exercisesIn(id), fresh.exercisesIn(id))
  for (const id of ['bench', 'squat']) assert.deepEqual(log.timesDone(id), fresh.timesDone(id))
  for (const id of ['e1', 'e2', 'e3']) assert.deepEqual(log.setsOf(id), fresh.setsOf(id))
})

test('removing a session takes its exercises and sets along, and nothing else', () => {
  const log = sample()
  log.removeSession('s1')
  log.removeSession('s1')
  assert.deepEqual(ids(log.sessions), ['s2'])
  assert.deepEqual(log.exercisesIn('s1'), [])
  assert.deepEqual(log.setsOf('e1'), [])
  assert.deepEqual(ids(log.timesDone('bench')), ['e3'])
  assert.deepEqual(log.timesDone('squat'), [])
  assert.deepEqual(ids(log.setsOf('e3')), ['c'])
})

test('a list that was handed out does not change afterwards', () => {
  const log = sample()
  const before = [log.sessions, log.exercisesIn('s1'), log.timesDone('bench'), log.setsOf('e1')]
  const copies = before.map(list => [...list])
  log.putSession(session('s0'))
  log.addExercises([done('e0', 's1', 'bench')])
  log.addSet(set('z', 'e1', 4))
  log.removeSession('s1')
  assert.deepEqual(before, copies)
})

test('remember loads once, until it is told to forget or loading fails', async () => {
  let count = 0
  const read = remember(async () => {
    count++
    if (count === 3) throw new Error('no luck')
    return count
  })
  const first = read()
  assert.equal(read(), first)
  assert.equal(await first, 1)
  assert.ok(read.isCurrent(first))
  read.forget()
  assert.ok(!read.isCurrent(first))
  assert.equal(await read(), 2)
  forgetAll()
  await assert.rejects(read())
  assert.equal(await read(), 4)
})
