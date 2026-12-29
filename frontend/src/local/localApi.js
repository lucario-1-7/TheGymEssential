// Answers the calls the pages make through api/index.js, from the Dexie store on the phone.
// The paths look like those of a server, because the app once had one.

import { db, uuid, catalogChecked, setCatalogChecked, recheckCatalog, loadCatalogSync } from './db.js'
import { remember, TrainingLog } from './memory.js'
import {
  bestE1rm, doubleProgressionCue, detectPlateau,
  computeSuggestion, dateKey, parseDate, pyWeekday, setsPerWeek, todayLocal, heaviestSet, sessionPr,
} from './analytics.js'
import { getActiveSession } from '../lib/activeSession.js'
import { clearTimer } from '../lib/sessionTimer.js'

// Thrown for not-found / bad-request so api/index.js can surface it like an HTTP error.
class LocalError extends Error {
  constructor(message, status = 400) { super(message); this.status = status }
}

// Ascending by date (YYYY-MM-DD). Swap the arguments for newest first.
const compare = (a, b) => (a < b ? -1 : a > b ? 1 : 0)
const byDate = (a, b) => compare(a.date, b.date)
// The same, and in the order they were made within a day. Rows from before that was stored come first.
const byTime = (a, b) => byDate(a, b) || compare(a.created_at ?? '', b.created_at ?? '')
const byOrder = (a, b) => a.order_index - b.order_index

// ── kept in memory ───────────────────────────────────────────────────────────

// Both load in a transaction of their own, so never wait for one inside another transaction.

// Every exercise as the pages get it, as a Map by id. Forget it after changing an exercise.
const exerciseMap = remember(async () => {
  const [groups, exs, links] = await db.transaction('r', db.muscleGroups, db.exercises, db.exerciseMuscles, () =>
    Promise.all([db.muscleGroups.toArray(), db.exercises.toArray(), db.exerciseMuscles.toArray()]))
  const groupById = new Map(groups.map(m => [m.id, { id: m.id, name: m.name }]))
  const known = new Set(exs.map(e => e.id))
  const targets = new Map(exs.map(e => [e.id, []]))
  for (const em of links) {
    targets.get(em.exercise_id)?.push({ muscle_group: groupById.get(em.muscle_group_id), is_primary: em.is_primary })
  }
  return new Map(exs.map(ex => [ex.id, {
    id: ex.id,
    name: ex.name,
    movement_pattern: ex.movement_pattern,
    equipment: ex.equipment,
    is_unilateral: ex.is_unilateral,
    image: ex.image || null,
    is_custom: ex.is_custom ?? false,
    movements: ex.movements || [],
    // A base can be gone (e.g. deleted), so only report links that still lead somewhere.
    variation_of: known.has(ex.variation_of) ? ex.variation_of : null,
    muscle_targets: targets.get(ex.id),
  }]))
})

const logTables = [db.sessions, db.sessionExercises, db.setLogs]

// Every workout. Read in one transaction, so a set can't arrive without its session.
const trainingLog = remember(async () => new TrainingLog(
  ...await db.transaction('r', logTables, () => Promise.all(logTables.map(table => table.toArray()))),
))

// Every write to the training log goes through here. `work` runs in a transaction and has to make
// each change twice, in the database and in the log it is given. If anything goes wrong the
// database rolls back, and the log is read again.
async function changeLog(work, otherTables = []) {
  const loading = trainingLog()
  const log = await loading
  try {
    return await db.transaction('rw', [...logTables, ...otherTables], () => work(log))
  } catch (err) {
    trainingLog.forget()
    throw err
  } finally {
    // Everything was replaced meanwhile, so the new log may have been read before this change.
    if (!trainingLog.isCurrent(loading)) trainingLog.forget()
  }
}

// ── hydration helpers ────────────────────────────────────────────────────────

async function hydrateExercise(id) {
  return exerciseIn(await exerciseMap(), id)
}

function exerciseIn(exercises, id) {
  const exercise = exercises.get(id)
  if (!exercise) throw new LocalError('Exercise not found', 404)
  return exercise
}

// Trimmed name for a new or renamed exercise, refusing one another exercise already has.
function uniqueName(all, name, selfId = null) {
  const trimmed = (name || '').trim()
  if (!trimmed) throw new LocalError('Exercise name is required.')
  const taken = all.some(e => e.id !== selfId && e.name.trim().toLowerCase() === trimmed.toLowerCase())
  if (taken) throw new LocalError('An exercise with this name already exists.')
  return trimmed
}

// Variations are one level deep: picking a variation as the base links to its base instead.
function resolveBase(all, baseId, selfId = null) {
  if (!baseId) return null
  const byId = new Map(all.map(e => [e.id, e]))
  if (!byId.has(baseId)) throw new LocalError('Base exercise not found', 404)
  let id = baseId
  const seen = new Set()
  while (id !== selfId && !seen.has(id) && byId.has(byId.get(id).variation_of)) {
    seen.add(id)
    id = byId.get(id).variation_of
  }
  if (id === selfId) throw new LocalError('An exercise cannot be a variation of itself or of its own variation.')
  return id
}

async function addMuscles(exId, muscles) {
  await db.exerciseMuscles.bulkAdd(muscles.map(m => ({
    id: uuid(), exercise_id: exId, muscle_group_id: m.muscle_group_id, is_primary: m.is_primary,
  })))
}

const setOut = (s) => ({
  id: s.id, set_number: s.set_number, weight_kg: s.weight_kg, side: s.side,
  reps: s.reps, rir: s.rir, is_warmup: s.is_warmup, notes: s.notes,
})

async function hydrateSessionExercises(log, ses) {
  const exercises = await exerciseMap()
  return ses.map(se => ({
    id: se.id,
    exercise: exerciseIn(exercises, se.exercise_id),
    order_index: se.order_index,
    notes: se.notes,
    target_sets: se.target_sets,
    target_reps_min: se.target_reps_min,
    target_reps_max: se.target_reps_max,
    sets: log.setsOf(se.id).map(setOut),
  }))
}

const sessionOut = (s) => ({
  id: s.id, date: s.date, session_rpe: s.session_rpe, notes: s.notes,
  is_cardio: s.is_cardio, target_time: s.target_time, cardio_minutes: s.cardio_minutes,
})

async function hydrateSessionDetail(log, s) {
  return {
    ...sessionOut(s),
    session_exercises: await hydrateSessionExercises(log, [...log.exercisesIn(s.id)].sort(byOrder)),
  }
}

// `planned` holds the program exercises of these days, and maybe of others, in any order.
async function hydrateDays(days, planned) {
  const exercises = await exerciseMap()
  const byDay = new Map(days.map(d => [d.id, []]))
  for (const pe of [...planned].sort(byOrder)) byDay.get(pe.program_day_id)?.push(pe)
  return [...days].sort((a, b) => a.day_of_week - b.day_of_week).map(d => ({
    id: d.id, day_of_week: d.day_of_week, is_rest: d.is_rest, label: d.label,
    is_cardio: d.is_cardio, target_time: d.target_time,
    exercises: byDay.get(d.id).map(pe => ({
      id: pe.id,
      exercise: exerciseIn(exercises, pe.exercise_id),
      order_index: pe.order_index,
      target_sets: pe.target_sets,
      target_reps_min: pe.target_reps_min,
      target_reps_max: pe.target_reps_max,
    })),
  }))
}

async function hydratePrograms(programs) {
  const [days, planned] = await Promise.all([db.programDays.toArray(), db.programExercises.toArray()])
  return Promise.all(programs.map(async p => ({
    id: p.id, name: p.name, is_active: p.is_active,
    days: await hydrateDays(days.filter(d => d.program_id === p.id), planned),
  })))
}

// The active program's day for today, as stored.
async function todaysDay() {
  const active = (await db.programs.toArray()).find(p => p.is_active)
  if (!active) throw new LocalError('No active program found', 404)
  const dow = pyWeekday(todayLocal())
  const day = (await db.programDays.where('program_id').equals(active.id).toArray()).find(d => d.day_of_week === dow)
  if (!day) throw new LocalError('No plan found for today', 404)
  return { day, planned: await db.programExercises.where('program_day_id').equals(day.id).toArray() }
}

// ── date helpers ─────────────────────────────────────────────────────────────

function addDays(dateStr, n) {
  const d = parseDate(dateStr)
  d.setDate(d.getDate() + n)
  return dateKey(d)
}

// ── handlers ─────────────────────────────────────────────────────────────────

const handlers = {
  // bodyweight
  listBodyweight: async () => {
    const logs = await db.bodyweightLogs.toArray()
    logs.sort(byTime)
    return logs.map(l => ({ id: l.id, weight_kg: l.weight_kg, date: l.date }))
  },
  addBodyweight: async (body) => {
    const row = { id: uuid(), weight_kg: body.weight_kg, date: body.date, created_at: new Date().toISOString() }
    await db.bodyweightLogs.add(row)
    return row
  },
  deleteBodyweight: async (id) => {
    await db.bodyweightLogs.delete(id)
    return { detail: 'Deleted' }
  },

  // programs
  listPrograms: async () => {
    const ps = await db.programs.toArray()
    ps.sort((a, b) => a.name.localeCompare(b.name))
    return hydratePrograms(ps)
  },
  todaysPlan: async () => {
    const { day, planned } = await todaysDay()
    return (await hydrateDays([day], planned))[0]
  },
  createProgram: async (body) => {
    const pid = uuid()
    await db.transaction('rw', programTables, async () => {
      const isActive = !(await db.programs.toArray()).some(p => p.is_active)
      await db.programs.add({ id: pid, name: body.name, is_active: isActive, scheduled_from: todayLocal() })
      await writeProgramDays(pid, body.days || [])
    })
    return (await hydratePrograms([await db.programs.get(pid)]))[0]
  },
  updateProgram: async (pid, body) => {
    await handlers.missedScan() // by the days it had until now
    await db.transaction('rw', programTables, async () => {
      const program = await db.programs.get(pid)
      if (!program) throw new LocalError('Program not found', 404)
      program.name = body.name
      const before = trainingWeekdays(await db.programDays.where('program_id').equals(pid).toArray())
      const after = trainingWeekdays(body.days || [])
      if (before.size !== after.size || [...after].some(d => !before.has(d))) program.scheduled_from = todayLocal()
      await db.programs.put(program)
      await deleteProgramDays(pid)
      await writeProgramDays(pid, body.days || [])
    })
    recheckCatalog()
    return (await hydratePrograms([await db.programs.get(pid)]))[0]
  },
  activateProgram: async (pid) => {
    await handlers.missedScan() // by the program in use until now
    await db.transaction('rw', db.programs, async () => {
      const programs = await db.programs.toArray()
      if (!programs.some(p => p.id === pid)) throw new LocalError('Program not found', 404)
      const changed = programs.filter(p => p.is_active !== (p.id === pid))
      await db.programs.bulkPut(changed.map(p => (
        p.id === pid ? { ...p, is_active: true, scheduled_from: todayLocal() } : { ...p, is_active: false })))
    })
    return { detail: 'Activated' }
  },
  deleteProgram: async (pid) => {
    await db.transaction('rw', programTables, async () => {
      if (!(await db.programs.get(pid))) throw new LocalError('Program not found', 404)
      await deleteProgramDays(pid)
      await db.programs.delete(pid)
    })
    recheckCatalog()
    return { detail: 'Deleted' }
  },

  // exercises
  listMuscleGroups: async () => {
    const mgs = await db.muscleGroups.toArray()
    mgs.sort((a, b) => a.name.localeCompare(b.name))
    return mgs.map(m => ({ id: m.id, name: m.name }))
  },
  listExercises: async () => {
    return [...(await exerciseMap()).values()].sort((a, b) => a.name.localeCompare(b.name))
  },
  createExercise: async (body) => {
    const exId = uuid()
    await db.transaction('rw', db.exercises, db.exerciseMuscles, async () => {
      const all = await db.exercises.toArray()
      await db.exercises.add({
        id: exId, name: uniqueName(all, body.name), movement_pattern: body.movement_pattern,
        equipment: body.equipment, is_unilateral: body.is_unilateral,
        image: body.image || null, is_custom: true,
        movements: body.movements || [],
        variation_of: resolveBase(all, body.variation_of),
      })
      await addMuscles(exId, body.muscles || [])
    })
    exercisesChanged()
    return hydrateExercise(exId)
  },
  updateExercise: async (id, body) => {
    await db.transaction('rw', db.exercises, db.exerciseMuscles, async () => {
      const all = await db.exercises.toArray()
      const ex = all.find(e => e.id === id)
      if (!ex) throw new LocalError('Exercise not found', 404)
      // Catalog rows are rewritten from the seed on launch, so edits to them wouldn't stick.
      if (ex.is_custom !== true) throw new LocalError('Only exercises you created can be edited.')

      // Older versions allowed two exercises with one name, and those can still be edited.
      const sameName = (body.name || '').trim().toLowerCase() === ex.name.trim().toLowerCase()
      const updated = {
        ...ex, name: sameName ? body.name.trim() : uniqueName(all, body.name, id), movement_pattern: body.movement_pattern,
        equipment: body.equipment, is_unilateral: body.is_unilateral,
      }
      // Optional fields the form didn't send keep what they had.
      if (body.image !== undefined) updated.image = body.image || null
      if (body.movements !== undefined) updated.movements = body.movements || []
      if (body.variation_of !== undefined) updated.variation_of = resolveBase(all, body.variation_of, id)
      await db.exercises.put(updated)

      if (updated.variation_of) {
        const children = all.filter(e => e.variation_of === id)
        await db.exercises.bulkPut(children.map(e => ({ ...e, variation_of: updated.variation_of })))
      }
      await db.exerciseMuscles.where('exercise_id').equals(id).delete()
      await addMuscles(id, body.muscles || [])
    })
    exercisesChanged()
    return hydrateExercise(id)
  },
  deleteExercise: async (id) => {
    await db.transaction('rw', db.exercises, db.exerciseMuscles, db.programExercises, db.sessionExercises, async () => {
      if (!(await db.exercises.get(id))) throw new LocalError('Exercise not found', 404)
      const usedInProgram = await db.programExercises.where('exercise_id').equals(id).count()
      const usedInSession = await db.sessionExercises.where('exercise_id').equals(id).count()
      if (usedInProgram || usedInSession) {
        throw new LocalError('Cannot delete this exercise because it is used in a program or session.', 400)
      }
      await db.exercises.filter(e => e.variation_of === id).modify({ variation_of: null })
      await db.exerciseMuscles.where('exercise_id').equals(id).delete()
      await db.exercises.delete(id)
    })
    exercisesChanged()
    return { detail: 'Deleted' }
  },

  // sessions
  listSessions: async () => {
    const activeId = getActiveSession()
    const log = await trainingLog()
    const valid = []
    for (const s of log.sessions) {
      if (hasLogged(log, s)) {
        valid.push(s)
      } else if (s.id !== activeId) {
        // Garbage collect empty session
        const kept = await deleteSessionIfEmpty(s.id)
        if (kept) valid.push(kept)
      }
    }
    valid.sort((a, b) => byTime(b, a))
    return valid.map(sessionOut)
  },
  createSession: async (body) => {
    // It only looks at the days since the last workout. Failing must not keep anyone from training.
    await handlers.missedScan().catch(err => console.error('Could not look for missed days', err))
    const row = {
      id: uuid(), date: body.date, session_rpe: body.session_rpe ?? null, notes: body.notes ?? null,
      is_cardio: body.is_cardio ?? false, target_time: body.target_time ?? null, cardio_minutes: body.cardio_minutes ?? null,
      created_at: new Date().toISOString(),
    }
    await changeLog(async log => {
      await db.sessions.add(row)
      log.putSession(row)
    })
    return sessionOut(row)
  },
  sessionsByDate: async (date) => {
    const log = await trainingLog()
    const activeId = getActiveSession()
    // Leaves out completely empty sessions that are just polluting the DB
    const shown = log.sessions.filter(s => s.date === date && (hasLogged(log, s) || s.id === activeId)).sort(byTime)
    return Promise.all(shown.map(s => hydrateSessionDetail(log, s)))
  },
  sessionDetail: async (sid) => {
    const log = await trainingLog()
    const s = log.session(sid)
    if (!s) throw new LocalError('Session not found', 404)
    return hydrateSessionDetail(log, s)
  },
  updateSession: async (sid, body) => {
    const s = await changeLog(async log => {
      const current = await db.sessions.get(sid)
      if (!current) throw new LocalError('Session not found', 404)
      const updated = { ...current }
      for (const field of ['session_rpe', 'notes', 'cardio_minutes']) {
        if (body[field] !== undefined) updated[field] = body[field]
      }
      await db.sessions.put(updated)
      log.putSession(updated)
      return updated
    })
    return sessionOut(s)
  },
  addSessionExercise: async (sid, body) => {
    const se = {
      id: uuid(), session_id: sid, exercise_id: body.exercise_id, order_index: body.order_index,
      notes: body.notes ?? null, target_sets: body.target_sets ?? null,
      target_reps_min: body.target_reps_min ?? null, target_reps_max: body.target_reps_max ?? null,
    }
    await changeLog(async log => {
      if (!(await db.sessions.get(sid))) throw new LocalError('Session not found', 404)
      await db.sessionExercises.add(se)
      log.addExercises([se])
    })
    return (await hydrateSessionExercises(await trainingLog(), [se]))[0]
  },
  // Fills a session with today's planned exercises. The check and the inserts share one
  // transaction, so calling this twice at once still adds them only once.
  populateSession: async (sid) => {
    await changeLog(async log => {
      const session = await db.sessions.get(sid)
      if (!session) throw new LocalError('Session not found', 404)
      if (session.is_cardio) return // only shows a timer, so exercises would be hidden in it
      if (await db.sessionExercises.where('session_id').equals(sid).count()) return
      let plan
      try {
        plan = await todaysDay()
      } catch (err) {
        if (err.status === 404) return // no plan for today, so it stays empty
        throw err
      }
      if (plan.day.is_rest) return
      const known = await db.exercises.bulkGet(plan.planned.map(pe => pe.exercise_id))
      if (known.some(exercise => !exercise)) return // a plan that can't be shown stays out too
      const rows = plan.planned.sort(byOrder).map((pe, i) => ({
        id: uuid(), session_id: sid, exercise_id: pe.exercise_id, order_index: i, notes: null,
        target_sets: pe.target_sets, target_reps_min: pe.target_reps_min, target_reps_max: pe.target_reps_max,
      }))
      await db.sessionExercises.bulkAdd(rows)
      log.addExercises(rows)
    }, [...programTables, db.exercises])
    return handlers.sessionDetail(sid)
  },
  // is_pr is worked out here, against what is stored right before this set, so it can't be
  // fooled by a screen that is still loading or a side that was logged a moment ago. Like in the
  // recap, the first time an exercise is done there is nothing to beat.
  // A workout that was opened on an earlier day and left empty belongs to the day of its first set,
  // unless that is just past midnight.
  logSet: async (seId, body) => {
    // This can move a workout to today, so look for missed days first.
    const opened = (await trainingLog()).session(getActiveSession())
    if (opened?.date < todayLocal()) await handlers.missedScan().catch(err => console.error('Could not look for missed days', err))
    const row = {
      id: uuid(), session_exercise_id: seId, set_number: body.set_number,
      weight_kg: body.weight_kg ?? null, side: body.side ?? 'both',
      reps: body.reps ?? null, rir: body.rir, is_warmup: body.is_warmup ?? false, notes: body.notes ?? null,
    }
    const { isPr, date } = await changeLog(async log => {
      const se = await db.sessionExercises.get(seId)
      const session = se && await db.sessions.get(se.session_id)
      if (!session) throw new LocalError('Session exercise not found', 404)
      const best = row.is_warmup || !(row.weight_kg > 0) ? null : heaviestSet(exerciseHistory(log, se.exercise_id))
      const justOpened = Date.now() - Date.parse(session.created_at) < 6 * 60 * 60 * 1000
      if (session.date < todayLocal() && !justOpened && !hasLogged(log, session)) {
        session.date = todayLocal()
        await db.sessions.put(session)
        log.putSession(session)
      }
      await db.setLogs.add(row)
      log.addSet(row)
      const isPr = !row.is_warmup && row.reps > 0 && row.weight_kg > (best?.weight_kg ?? 0)
        && sessionPr(exerciseHistory(log, se.exercise_id), session.id) !== null
      return { isPr, date: session.date }
    })
    return { ...setOut(row), is_pr: isPr, session_date: date }
  },
  // The exercises that got a new PR in this session, worked out from what is stored, so it is
  // still right after a restart or a deleted set.
  sessionPrs: async (sid) => {
    const [log, exercises] = await Promise.all([trainingLog(), exerciseMap()])
    const done = [...log.exercisesIn(sid)].sort(byOrder).map(se => se.exercise_id)
    return [...new Set(done)].flatMap(exId => {
      const pr = sessionPr(exerciseHistory(log, exId), sid)
      return pr ? [{ exercise_id: exId, name: exercises.get(exId)?.name, ...pr }] : []
    })
  },
  deleteSet: async (setId) => {
    await changeLog(async log => {
      const row = await db.setLogs.get(setId)
      if (!row) throw new LocalError('Set not found', 404)
      await db.setLogs.delete(setId)
      log.removeSet(row)
    })
    return { detail: 'Deleted' }
  },
  deleteSession: async (sid) => {
    await changeLog(async log => {
      if (!(await db.sessions.get(sid))) throw new LocalError('Session not found', 404)
      await deleteSessionRows(log, sid)
    })
    recheckCatalog()
    clearTimer(sid)
    return { detail: 'Deleted' }
  },
  suggestion: async (exId, queryParams = {}) => {
    const [log, exercise] = await Promise.all([trainingLog(), hydrateExercise(exId)])

    // The PR counts sets from the current session, but what to lift next is judged on the
    // most recent other one where it was really done, not planned and then skipped.
    const history = exerciseHistory(log, exId)
    const pr = heaviestSet(history)
    const last = history.find(h =>
      h.se.session_id !== queryParams.current_session_id && h.sets.some(s => !s.is_warmup))

    if (!last) {
      return {
        exercise_id: exId, exercise_name: exercise.name,
        suggested_weight: null, suggested_weight_left: null, suggested_weight_right: null,
        reason: 'No history found for this exercise', pr, last_session: null, double_progression: null,
      }
    }

    // The exercise can be in one workout twice.
    const lastSets = history.filter(h => h.se.session_id === last.se.session_id)
      .sort((a, b) => a.se.order_index - b.se.order_index).flatMap(h => h.sets)
    const result = computeSuggestion(exercise, lastSets)
    const dp = doubleProgressionCue(lastSets, last.se.target_reps_max)
    return {
      exercise_id: exId, exercise_name: exercise.name,
      suggested_weight: result.weight, suggested_weight_left: result.weight_left, suggested_weight_right: result.weight_right,
      reason: result.reason, pr, last_session: { date: last.date, sets: lastSets.map(setOut) }, double_progression: dp,
    }
  },

  // progress
  exerciseProgress: async (exId) => {
    const [log, exercise] = await Promise.all([trainingLog(), hydrateExercise(exId)])
    const rows = timesDone(log, exId).sort(byTime)

    const setsByDate = new Map()
    for (const { date, sets } of rows) {
      const working = sets.filter(s => !s.is_warmup)
      if (!working.length) continue
      if (!setsByDate.has(date)) setsByDate.set(date, [])
      setsByDate.get(date).push(...working)
    }

    const series = []
    let bestOverall = null
    for (const [date, sets] of setsByDate) {
      const dayE1rm = bestE1rm(sets)
      const topWeight = Math.max(...sets.map(s => s.weight_kg || 0))
      const totalVolume = Math.round(sets.reduce((a, s) => a + (s.weight_kg || 0) * s.reps, 0) * 10) / 10
      series.push({ date, e1rm: dayE1rm, top_weight: topWeight, total_volume: totalVolume })
      if (dayE1rm != null && (bestOverall == null || dayE1rm > bestOverall)) bestOverall = dayE1rm
    }
    const plateau = detectPlateau(series.map(p => [p.date, p.e1rm]))
    return { exercise_id: exId, exercise_name: exercise.name, series, pr: heaviestSet(rows), best_e1rm: bestOverall, plateau }
  },

  // volume
  volume: async (period) => {
    const [log, exercises] = await Promise.all([trainingLog(), exerciseMap()])
    // The week starts on Monday, as in weeklySets, which Home shows on the same page.
    const today = todayLocal()
    const cutoff = period === 'week' ? addDays(today, -pyWeekday(today)) : ''
    const counts = {}
    let total = 0
    for (const session of log.sessions) {
      if (session.date < cutoff || (period === 'week' && session.date > today)) continue
      for (const se of log.exercisesIn(session.id)) {
        const n = workingSets(log, se)
        if (n === 0) continue
        total += n // once, however many muscles it trains
        for (const target of exercises.get(se.exercise_id)?.muscle_targets ?? []) {
          if (!target.is_primary) continue
          const name = target.muscle_group?.name
          counts[name] = (counts[name] || 0) + n
        }
      }
    }
    const muscles = Object.entries(counts).map(([muscle, sets]) => ({ muscle, sets }))
    muscles.sort((a, b) => b.sets - a.sets)
    return { period, total_sets: total, muscles }
  },

  // Working sets in each of the last weeks. A set counts once, however many muscles it trains.
  weeklySets: async () => {
    const today = todayLocal()
    const from = addDays(today, -7 * 8)
    const log = await trainingLog()
    const rows = log.sessions.filter(s => s.date >= from).flatMap(s =>
      log.exercisesIn(s.id).map(se => ({ date: s.date, sets: workingSets(log, se) })))
    return setsPerWeek(rows, today)
  },

  // missed sessions: the training days since the last workout. It has to run before a workout or
  // another schedule is stored, because the days before that are not looked at again.
  missedScan: async () => {
    const active = (await db.programs.toArray()).find(p => p.is_active)
    if (!active) return missedPending()
    const days = await db.programDays.where('program_id').equals(active.id).toArray()
    const weekdays = trainingWeekdays(days)
    if (!weekdays.size) return missedPending()

    // Only workouts with something logged. One dated in the future is from a wrong clock.
    const today = todayLocal()
    const log = await trainingLog()
    const logged = new Set(log.sessions.filter(s => s.date <= today && hasLogged(log, s)).map(s => s.date))
    if (!logged.size) return missedPending()
    const lastDate = [...logged].sort().at(-1)

    // Not the days up to the one the schedule was made on. Programs from before that was stored
    // don't say.
    const from = active.scheduled_from > lastDate ? active.scheduled_from : lastDate
    let start = addDays(from, 1)
    const end = addDays(today, -1) // today isn't missed yet
    const span = Math.round((new Date(end + 'T12:00:00') - new Date(start + 'T12:00:00')) / 86400000)
    if (span > 30) start = addDays(end, -30)
    if (start > end) return missedPending()

    // One transaction, so scanning twice at once can't add a day twice.
    await db.transaction('rw', db.missedSessions, async () => {
      const already = new Set((await db.missedSessions.toArray()).map(m => m.date))
      const missed = []
      for (let d = start; d <= end; d = addDays(d, 1)) {
        if (weekdays.has(pyWeekday(d)) && !logged.has(d) && !already.has(d)) {
          missed.push({ id: uuid(), date: d, reason: null, created_at: new Date().toISOString() })
        }
      }
      if (missed.length) await db.missedSessions.bulkAdd(missed)
    })
    return missedPending()
  },
  missedAnswer: async (body) => {
    await db.transaction('rw', db.missedSessions, async () => {
      const pending = (await db.missedSessions.toArray()).filter(m => m.reason == null)
      await db.missedSessions.bulkPut(pending.map(m => ({ ...m, reason: body.reason })))
    })
    return handlers.listMissed()
  },
  listMissed: async () => {
    const all = await db.missedSessions.toArray()
    all.sort((a, b) => byDate(b, a))
    return all.map(m => ({ id: m.id, date: m.date, reason: m.reason }))
  },
}

// The catalog has to be compared again too, since a custom exercise can stand in for one of its own.
function exercisesChanged() {
  exerciseMap.forget()
  recheckCatalog()
}

// The days of the week a program has something planned on.
const trainingWeekdays = days => new Set(days.filter(d => !d.is_rest).map(d => d.day_of_week))

// Whether there is anything in a session worth keeping.
const hasLogged = (log, s) =>
  (s.is_cardio && s.cardio_minutes != null) || !!s.notes || log.exercisesIn(s.id).some(se => log.setsOf(se.id).length > 0)

// Distinct set numbers, because a unilateral set is two rows but one set.
const workingSets = (log, se) => new Set(log.setsOf(se.id).filter(s => !s.is_warmup).map(s => s.set_number)).size

// Every time an exercise was done, with the date and the sets.
const timesDone = (log, exId) => log.timesDone(exId).flatMap(se => {
  const session = log.session(se.session_id)
  return session ? [{ se, date: session.date, created_at: session.created_at, sets: log.setsOf(se.id) }] : []
})

// The same, newest first.
const exerciseHistory = (log, exId) => timesDone(log, exId).sort((a, b) => byTime(b, a))

async function missedPending() {
  const pending = (await db.missedSessions.toArray()).filter(m => m.reason == null)
  pending.sort(byDate)
  return pending.map(m => ({ id: m.id, date: m.date, reason: m.reason }))
}

// Multi-table writes run in one transaction so a crash can't leave half of them behind.
const programTables = [db.programs, db.programDays, db.programExercises]

// Only inside changeLog.
async function deleteSessionRows(log, sid) {
  const seIds = await db.sessionExercises.where('session_id').equals(sid).primaryKeys()
  await db.setLogs.where('session_exercise_id').anyOf(seIds).delete()
  await db.sessionExercises.bulkDelete(seIds)
  await db.sessions.delete(sid)
  log.removeSession(sid)
}

// Checks again in the transaction that deletes, since the session may have gained a set or
// been opened after it was listed. It asks the database, because a set that is being stored right
// now, or in another tab, is not in the log yet. Returns the session if it turns out to have
// something logged.
async function deleteSessionIfEmpty(sid) {
  return changeLog(async log => {
    const s = await db.sessions.get(sid)
    if (!s) return null
    const seIds = await db.sessionExercises.where('session_id').equals(sid).primaryKeys()
    const sets = await db.setLogs.where('session_exercise_id').anyOf(seIds).count()
    if (sets || s.notes || (s.is_cardio && s.cardio_minutes != null)) return s
    if (sid === getActiveSession()) return null
    await deleteSessionRows(log, sid)
    recheckCatalog()
    clearTimer(sid)
    return null
  })
}

async function writeProgramDays(pid, days) {
  const planned = []
  const rows = days.map(din => {
    const dayId = uuid()
    for (const exin of din.exercises || []) {
      planned.push({
        id: uuid(), program_day_id: dayId, exercise_id: exin.exercise_id, order_index: exin.order_index,
        target_sets: exin.target_sets ?? null, target_reps_min: exin.target_reps_min ?? null, target_reps_max: exin.target_reps_max ?? null,
      })
    }
    return {
      id: dayId, program_id: pid, day_of_week: din.day_of_week,
      is_rest: din.is_rest ?? false, label: din.label ?? null,
      is_cardio: din.is_cardio ?? false, target_time: din.target_time ?? null,
    }
  })
  await db.programDays.bulkAdd(rows)
  await db.programExercises.bulkAdd(planned)
}

async function deleteProgramDays(pid) {
  const dayIds = await db.programDays.where('program_id').equals(pid).primaryKeys()
  await db.programExercises.where('program_day_id').anyOf(dayIds).delete()
  await db.programDays.bulkDelete(dayIds)
}

// ── route table (first match wins; specific routes before generic) ─────────────

const routes = [
  ['GET', /^\/users\/[^/]+\/bodyweight$/, () => handlers.listBodyweight()],
  ['POST', /^\/users\/[^/]+\/bodyweight$/, (m, body) => handlers.addBodyweight(body)],
  ['DELETE', /^\/users\/[^/]+\/bodyweight\/([^/]+)$/, (m) => handlers.deleteBodyweight(m[1])],

  ['GET', /^\/programs\/[^/]+\/today$/, () => handlers.todaysPlan()],
  ['PATCH', /^\/programs\/[^/]+\/activate\/([^/]+)$/, (m) => handlers.activateProgram(m[1])],
  ['PUT', /^\/programs\/[^/]+\/([^/]+)$/, (m, body) => handlers.updateProgram(m[1], body)],
  ['GET', /^\/programs\/[^/]+$/, () => handlers.listPrograms()],
  ['POST', /^\/programs\/[^/]+$/, (m, body) => handlers.createProgram(body)],
  ['DELETE', /^\/programs\/([^/]+)$/, (m) => handlers.deleteProgram(m[1])],

  ['GET', /^\/exercises\/muscle-groups$/, () => handlers.listMuscleGroups()],
  ['GET', /^\/exercises\/?$/, () => handlers.listExercises()],
  ['POST', /^\/exercises\/?$/, (m, body) => handlers.createExercise(body)],
  ['PATCH', /^\/exercises\/([^/]+)$/, (m, body) => handlers.updateExercise(m[1], body)],
  ['DELETE', /^\/exercises\/([^/]+)$/, (m) => handlers.deleteExercise(m[1])],

  ['GET', /^\/sessions\/detail\/([^/]+)$/, (m) => handlers.sessionDetail(m[1])],
  ['PATCH', /^\/sessions\/detail\/([^/]+)$/, (m, body) => handlers.updateSession(m[1], body)],
  ['GET', /^\/sessions\/detail\/([^/]+)\/prs$/, (m) => handlers.sessionPrs(m[1])],
  ['POST', /^\/sessions\/detail\/([^/]+)\/exercises$/, (m, body) => handlers.addSessionExercise(m[1], body)],
  ['POST', /^\/sessions\/detail\/([^/]+)\/populate$/, (m) => handlers.populateSession(m[1])],
  ['POST', /^\/sessions\/exercises\/([^/]+)\/sets$/, (m, body) => handlers.logSet(m[1], body)],
  ['DELETE', /^\/sessions\/sets\/([^/]+)$/, (m) => handlers.deleteSet(m[1])],
  ['DELETE', /^\/sessions\/([^/]+)$/, (m) => handlers.deleteSession(m[1])],
  ['GET', /^\/sessions\/[^/]+\/by-date$/, (m, body, query) => handlers.sessionsByDate(query.date)],
  ['GET', /^\/sessions\/[^/]+\/suggestions\/([^/]+)$/, (m, body, query) => handlers.suggestion(m[1], query)],
  ['POST', /^\/sessions\/[^/]+$/, (m, body) => handlers.createSession(body)],
  ['GET', /^\/sessions\/[^/]+$/, () => handlers.listSessions()],

  ['GET', /^\/progress\/[^/]+\/exercise\/([^/]+)$/, (m) => handlers.exerciseProgress(m[1])],
  ['GET', /^\/volume\/[^/]+\/weeks$/, () => handlers.weeklySets()],
  ['GET', /^\/volume\/[^/]+$/, (m, body, query) => handlers.volume(query.period || 'week')],

  ['POST', /^\/missed\/[^/]+\/scan$/, () => handlers.missedScan()],
  ['POST', /^\/missed\/[^/]+\/answer$/, (m, body) => handlers.missedAnswer(body)],
  ['GET', /^\/missed\/[^/]+$/, () => handlers.listMissed()],
]

// Brings the exercises in line with the catalog this version of the app ships with. Most launches
// can skip that: only when a check found nothing to change is it noted, for this catalog and this
// many exercises, and recheckCatalog() takes the note away again. The dev server gives no version,
// so there it is always compared.
async function updateCatalog() {
  const current = `${__CATALOG_VERSION__} ${await db.exercises.count()}`
  if (__CATALOG_VERSION__ && catalogChecked() === current) return
  const { ensureSeeded } = await loadCatalogSync()
  if (!(await ensureSeeded())) setCatalogChecked(current)
}

let catalogUpdate = null

// A failed catalog update rolls back, so the existing data is still good to open with.
function catalogReady() {
  catalogUpdate ??= updateCatalog().catch(err => console.error('Catalog update failed', err))
  return catalogUpdate
}

// Starts reading before the first page asks, so the database works while the page is being drawn.
export function preload() {
  catalogReady().then(() => {
    trainingLog()
    exerciseMap()
  })
}

export async function dispatch(method, rawPath, body) {
  await catalogReady()
  // After failing to open once, Dexie doesn't try again by itself.
  if (!db.isOpen()) await db.open()

  const [path, qs] = rawPath.split('?')
  const query = Object.fromEntries(new URLSearchParams(qs || ''))
  for (const [m, re, handler] of routes) {
    if (m !== method) continue
    const match = path.match(re)
    if (match) return handler(match, body, query)
  }
  throw new LocalError(`No local route for ${method} ${path}`, 404)
}
