// Data that is read all the time is kept in memory after the first read, because reading years of
// workouts from the database takes a noticeable moment on a phone. The app is the only one that
// writes to its database, so the copy stays right as long as every write goes through localApi.js,
// or calls forgetAll() afterwards.

const byId = (a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)

const remembered = []

// A function that loads something the first time and gives the same promise from then on.
//   .forget()           loads it again next time
//   .isCurrent(promise) whether that is still the one in use
export function remember(load) {
  let current = null
  function read() {
    if (!current) {
      const loading = load()
      current = loading
      loading.catch(() => { if (current === loading) current = null })
    }
    return current
  }
  read.forget = () => { current = null }
  read.isCurrent = promise => promise === current
  remembered.push(read)
  return read
}

// For when the whole database was replaced.
export function forgetAll() {
  for (const read of remembered) read.forget()
}

function group(rows, key) {
  const groups = new Map()
  for (const row of rows) {
    const list = groups.get(row[key])
    if (list) list.push(row)
    else groups.set(row[key], [row])
  }
  return groups
}

const compare = (a, b) => (a < b ? -1 : a > b ? 1 : 0)
// The left side of a set comes before the right one.
const bySetNumber = (a, b) => a.set_number - b.set_number || compare(a.side, b.side) || byId(a, b)
const NONE = Object.freeze([])

// Every workout: the sessions, the exercises in them and their sets, as they are in the database.
// The lists it gives out are shared, so copy one before sorting it. A change makes a new list, so
// one that was handed out earlier never changes. Adding or removing the same row twice is fine.
export class TrainingLog {
  #sessions
  #sessionById
  #bySession
  #byExercise
  #sets

  constructor(sessions, sessionExercises, sets) {
    const ordered = [...sessionExercises].sort(byId)
    this.#sessions = [...sessions].sort(byId)
    this.#sessionById = new Map(this.#sessions.map(s => [s.id, s]))
    this.#bySession = group(ordered, 'session_id')
    this.#byExercise = group(ordered, 'exercise_id')
    this.#sets = group(sets, 'session_exercise_id')
    for (const list of this.#sets.values()) list.sort(bySetNumber)
  }

  // All of them, by id.
  get sessions() { return this.#sessions }
  session(id) { return this.#sessionById.get(id) }
  // The rows of one session, or every time an exercise was done, by id.
  exercisesIn(sessionId) { return this.#bySession.get(sessionId) ?? NONE }
  timesDone(exerciseId) { return this.#byExercise.get(exerciseId) ?? NONE }
  // In the order they were done.
  setsOf(sessionExerciseId) { return this.#sets.get(sessionExerciseId) ?? NONE }

  putSession(row) {
    this.#sessions = [...this.#sessions.filter(s => s.id !== row.id), row].sort(byId)
    this.#sessionById.set(row.id, row)
  }

  addExercises(rows) {
    for (const row of rows) {
      for (const [groups, key] of [[this.#bySession, row.session_id], [this.#byExercise, row.exercise_id]]) {
        groups.set(key, [...(groups.get(key) ?? NONE).filter(r => r.id !== row.id), row].sort(byId))
      }
    }
  }

  addSet(row) {
    const others = this.setsOf(row.session_exercise_id).filter(s => s.id !== row.id)
    this.#sets.set(row.session_exercise_id, [...others, row].sort(bySetNumber))
  }

  removeSet(row) {
    this.#sets.set(row.session_exercise_id, this.setsOf(row.session_exercise_id).filter(s => s.id !== row.id))
  }

  removeSession(id) {
    for (const row of this.exercisesIn(id)) {
      this.#sets.delete(row.id)
      this.#byExercise.set(row.exercise_id, this.timesDone(row.exercise_id).filter(r => r.id !== row.id))
    }
    this.#bySession.delete(id)
    this.#sessionById.delete(id)
    this.#sessions = this.#sessions.filter(s => s.id !== id)
  }
}
