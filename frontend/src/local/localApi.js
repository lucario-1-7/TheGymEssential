// Local "backend": the same routes the FastAPI server exposed, implemented against
// the on-device Dexie store. api/index.js dispatches here instead of calling fetch,
// so every page keeps calling get()/post()/etc. with the same paths.

import { db, uuid, ensureSeeded } from './db.js'
import {
  bestE1rm, doubleProgressionCue, detectPlateau,
  computeSuggestion, pyWeekday, setsPerWeek, todayLocal, heaviestSet, sessionPr,
} from './analytics.js'
import { rankSubstitutes } from './substitutions.js'
import { clearTimer } from '../lib/sessionTimer.js'

// Thrown for not-found / bad-request so api/index.js can surface it like an HTTP error.
class LocalError extends Error {
  constructor(message, status = 400) { super(message); this.status = status }
}

// ── hydration helpers ────────────────────────────────────────────────────────

async function muscleGroupMap() {
  const all = await db.muscleGroups.toArray()
  return Object.fromEntries(all.map(m => [m.id, { id: m.id, name: m.name }]))
}

async function hydrateExercises(exs) {
  if (!exs.length) return []
  const mgMap = await muscleGroupMap()
  const ids = exs.map(e => e.id)
  const ems = await db.exerciseMuscles.where('exercise_id').anyOf(ids).toArray()
  const byEx = {}
  for (const em of ems) (byEx[em.exercise_id] ||= []).push(em)
  // A base can be gone (e.g. deleted), so only report links that still lead somewhere.
  const known = new Set(ids)
  const otherBases = [...new Set(exs.map(e => e.variation_of).filter(b => b && !known.has(b)))]
  if (otherBases.length) {
    for (const b of await db.exercises.bulkGet(otherBases)) if (b) known.add(b.id)
  }
  return exs.map(ex => ({
    id: ex.id,
    name: ex.name,
    movement_pattern: ex.movement_pattern,
    equipment: ex.equipment,
    is_unilateral: ex.is_unilateral,
    image: ex.image || null,
    is_custom: ex.is_custom ?? false,
    movements: ex.movements || [],
    variation_of: known.has(ex.variation_of) ? ex.variation_of : null,
    muscle_targets: (byEx[ex.id] || []).map(em => ({
      muscle_group: mgMap[em.muscle_group_id],
      is_primary: em.is_primary,
    })),
  }))
}

async function hydrateExercise(id) {
  return (await hydratedById([id])).get(id)
}

async function hydratedById(ids) {
  const exs = await db.exercises.bulkGet([...new Set(ids)])
  if (exs.some(ex => !ex)) throw new LocalError('Exercise not found', 404)
  return new Map((await hydrateExercises(exs)).map(ex => [ex.id, ex]))
}

// Rows whose `index` is one of `ids`, as a Map of id -> rows. This is one read however many
// ids there are; asking for them one at a time gets slower with every workout logged. Past a
// point, reading the whole table and filtering is faster than looking up each id.
async function rowsBy(table, index, ids) {
  const groups = new Map(ids.map(id => [id, []]))
  const rows = ids.length > 40
    ? await table.toArray()
    : await table.where(index).anyOf(ids).toArray()
  rows.sort((a, b) => (a.id < b.id ? -1 : 1))
  for (const row of rows) groups.get(row[index])?.push(row)
  return groups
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

// Each session exercise's sets in order, as a Map of session exercise id -> sets.
async function setsByExercise(ses) {
  const groups = await rowsBy(db.setLogs, 'session_exercise_id', ses.map(se => se.id))
  for (const sets of groups.values()) sets.sort((a, b) => a.set_number - b.set_number)
  return groups
}

async function hydrateSessionExercises(ses) {
  const [exercises, sets] = await Promise.all([hydratedById(ses.map(se => se.exercise_id)), setsByExercise(ses)])
  return ses.map(se => ({
    id: se.id,
    exercise: exercises.get(se.exercise_id),
    order_index: se.order_index,
    notes: se.notes,
    target_sets: se.target_sets,
    target_reps_min: se.target_reps_min,
    target_reps_max: se.target_reps_max,
    sets: sets.get(se.id).map(setOut),
  }))
}

async function hydrateSessionDetail(s) {
  const ses = await db.sessionExercises.where('session_id').equals(s.id).toArray()
  ses.sort((a, b) => a.order_index - b.order_index)
  return { 
    id: s.id, date: s.date, session_rpe: s.session_rpe, notes: s.notes, 
    is_cardio: s.is_cardio, target_time: s.target_time, cardio_minutes: s.cardio_minutes,
    session_exercises: await hydrateSessionExercises(ses),
  }
}

async function hydrateDays(days) {
  days.sort((a, b) => a.day_of_week - b.day_of_week)
  const pesByDay = await rowsBy(db.programExercises, 'program_day_id', days.map(d => d.id))
  const exercises = await hydratedById([...pesByDay.values()].flat().map(pe => pe.exercise_id))
  return days.map(d => ({
    id: d.id, day_of_week: d.day_of_week, is_rest: d.is_rest, label: d.label, 
    is_cardio: d.is_cardio, target_time: d.target_time,
    exercises: pesByDay.get(d.id).sort((a, b) => a.order_index - b.order_index).map(pe => ({
      id: pe.id,
      exercise: exercises.get(pe.exercise_id),
      order_index: pe.order_index,
      target_sets: pe.target_sets,
      target_reps_min: pe.target_reps_min,
      target_reps_max: pe.target_reps_max,
    })),
  }))
}

async function hydrateProgram(p) {
  const days = await hydrateDays(await db.programDays.where('program_id').equals(p.id).toArray())
  return { id: p.id, name: p.name, is_active: p.is_active, days }
}

// ── date helpers ─────────────────────────────────────────────────────────────

function addDays(dateStr, n) {
  const d = new Date(dateStr + 'T12:00:00')
  d.setDate(d.getDate() + n)
  return d.toLocaleDateString('en-CA')
}

// ── handlers ─────────────────────────────────────────────────────────────────

const localUser = { id: 'local', name: 'Me', username: 'me', is_admin: false, created_at: new Date().toISOString() }

const handlers = {
  // auth — no-ops in local mode (single user, no accounts)
  authToken: async () => ({ access_token: 'local', token_type: 'bearer', user: localUser }),
  ok: async () => ({ detail: 'ok' }),

  // bodyweight
  listBodyweight: async () => {
    const logs = await db.bodyweightLogs.toArray()
    logs.sort((a, b) => a.date.localeCompare(b.date))
    return logs.map(l => ({ id: l.id, weight_kg: l.weight_kg, date: l.date }))
  },
  addBodyweight: async (body) => {
    const row = { id: uuid(), weight_kg: body.weight_kg, date: body.date }
    await db.bodyweightLogs.add(row)
    return row
  },

  // programs
  listPrograms: async () => {
    const ps = await db.programs.toArray()
    ps.sort((a, b) => a.name.localeCompare(b.name))
    const out = []
    for (const p of ps) out.push(await hydrateProgram(p))
    return out
  },
  todaysPlan: async () => {
    const active = (await db.programs.toArray()).find(p => p.is_active)
    if (!active) throw new LocalError('No active program found', 404)
    const dow = pyWeekday(todayLocal())
    const day = (await db.programDays.where('program_id').equals(active.id).toArray()).find(d => d.day_of_week === dow)
    if (!day) throw new LocalError('No plan found for today', 404)
    return (await hydrateDays([day]))[0]
  },
  createProgram: async (body) => {
    const pid = uuid()
    await db.transaction('rw', programTables, async () => {
      const isActive = (await db.programs.count()) === 0
      await db.programs.add({ id: pid, name: body.name, is_active: isActive })
      await writeProgramDays(pid, body.days || [])
    })
    return hydrateProgram(await db.programs.get(pid))
  },
  updateProgram: async (pid, body) => {
    await db.transaction('rw', programTables, async () => {
      const program = await db.programs.get(pid)
      if (!program) throw new LocalError('Program not found', 404)
      program.name = body.name
      await db.programs.put(program)
      await deleteProgramDays(pid)
      await writeProgramDays(pid, body.days || [])
    })
    return hydrateProgram(await db.programs.get(pid))
  },
  activateProgram: async (pid) => {
    const target = await db.programs.get(pid)
    if (!target) throw new LocalError('Program not found', 404)
    for (const p of await db.programs.toArray()) {
      if (p.is_active !== (p.id === pid)) { p.is_active = p.id === pid; await db.programs.put(p) }
    }
    return { detail: 'Activated' }
  },
  deleteProgram: async (pid) => {
    await db.transaction('rw', programTables, async () => {
      if (!(await db.programs.get(pid))) throw new LocalError('Program not found', 404)
      await deleteProgramDays(pid)
      await db.programs.delete(pid)
    })
    return { detail: 'Deleted' }
  },

  // exercises
  listMuscleGroups: async () => {
    const mgs = await db.muscleGroups.toArray()
    mgs.sort((a, b) => a.name.localeCompare(b.name))
    return mgs.map(m => ({ id: m.id, name: m.name }))
  },
  listExercises: async () => {
    const exs = await db.exercises.toArray()
    exs.sort((a, b) => a.name.localeCompare(b.name))
    return hydrateExercises(exs)
  },
  getExercise: async (id) => hydrateExercise(id),
  exerciseSubstitutes: async (id, query = {}) => {
    const target = await hydrateExercise(id)
    const all = await handlers.listExercises()
    const equip = query.equipment ? query.equipment.split(',') : null
    return rankSubstitutes(target, all, {
      availableEquipment: equip,
      limit: query.limit ? parseInt(query.limit, 10) : 10,
    })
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
    return hydrateExercise(exId)
  },
  updateExercise: async (id, body) => {
    await db.transaction('rw', db.exercises, db.exerciseMuscles, async () => {
      const all = await db.exercises.toArray()
      const ex = all.find(e => e.id === id)
      if (!ex) throw new LocalError('Exercise not found', 404)
      // Catalog rows are rewritten from the seed on launch, so edits to them wouldn't stick.
      if (ex.is_custom !== true) throw new LocalError('Only exercises you created can be edited.')

      const updated = {
        ...ex, name: uniqueName(all, body.name, id), movement_pattern: body.movement_pattern,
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
    return { detail: 'Deleted' }
  },

  // sessions
  listSessions: async () => {
    const activeId = localStorage.getItem('tge.activeSession')
    // Read in one transaction, so sets can't arrive between the reads and make their session
    // look empty.
    // The index alone says which exercises have sets, without loading every set ever logged.
    const [ss, ses, loggedIds] = await db.transaction('r', db.sessions, db.sessionExercises, db.setLogs, () =>
      Promise.all([
        db.sessions.toArray(), db.sessionExercises.toArray(),
        db.setLogs.orderBy('session_exercise_id').uniqueKeys(),
      ]))
    const logged = new Set(loggedIds)
    const withSets = new Set(ses.filter(se => logged.has(se.id)).map(se => se.session_id))
    const valid = []
    for (const s of ss) {
      const hasSets = withSets.has(s.id) || (s.is_cardio && s.cardio_minutes != null)
      if (hasSets) {
        valid.push(s)
      } else if (s.id !== activeId) {
        // Garbage collect empty session
        const kept = await deleteSessionIfEmpty(s.id)
        if (kept) valid.push(kept)
      }
    }
    valid.sort((a, b) => b.date.localeCompare(a.date))
    return valid.map(s => ({ 
      id: s.id, date: s.date, session_rpe: s.session_rpe, notes: s.notes,
      is_cardio: s.is_cardio, target_time: s.target_time, cardio_minutes: s.cardio_minutes 
    }))
  },
  createSession: async (body) => {
    const row = { 
      id: uuid(), date: body.date, session_rpe: body.session_rpe ?? null, notes: body.notes ?? null,
      is_cardio: body.is_cardio ?? false, target_time: body.target_time ?? null, cardio_minutes: body.cardio_minutes ?? null
    }
    await db.sessions.add(row)
    return row
  },
  sessionsByDate: async (date) => {
    const ss = (await db.sessions.where('date').equals(date).toArray())
    const out = []
    for (const s of ss) {
      // Ensure we don't return completely empty sessions that are just polluting the DB
      const ses = await db.sessionExercises.where('session_id').equals(s.id).toArray()
      let hasSets = false
      if (s.is_cardio && s.cardio_minutes != null) {
        hasSets = true
      } else {
        for (const se of ses) {
          if (await db.setLogs.where('session_exercise_id').equals(se.id).count() > 0) {
            hasSets = true; break;
          }
        }
      }
      if (hasSets || s.id === localStorage.getItem('tge.activeSession')) {
        out.push(await hydrateSessionDetail(s))
      }
    }
    return out
  },
  sessionDetail: async (sid) => {
    const s = await db.sessions.get(sid)
    if (!s) throw new LocalError('Session not found', 404)
    return hydrateSessionDetail(s)
  },
  updateSession: async (sid, body) => {
    const s = await db.sessions.get(sid)
    if (!s) throw new LocalError('Session not found', 404)
    if (body.session_rpe !== undefined) s.session_rpe = body.session_rpe
    if (body.notes !== undefined) s.notes = body.notes
    if (body.cardio_minutes !== undefined) s.cardio_minutes = body.cardio_minutes
    await db.sessions.put(s)
    return { id: s.id, date: s.date, session_rpe: s.session_rpe, notes: s.notes, is_cardio: s.is_cardio, cardio_minutes: s.cardio_minutes }
  },
  addSessionExercise: async (sid, body) => {
    if (!(await db.sessions.get(sid))) throw new LocalError('Session not found', 404)
    const se = {
      id: uuid(), session_id: sid, exercise_id: body.exercise_id, order_index: body.order_index,
      notes: body.notes ?? null, target_sets: body.target_sets ?? null,
      target_reps_min: body.target_reps_min ?? null, target_reps_max: body.target_reps_max ?? null,
    }
    await db.sessionExercises.add(se)
    return (await hydrateSessionExercises([se]))[0]
  },
  // Fills a session with today's planned exercises. The check and the inserts share one
  // transaction, so calling this twice at once still adds them only once.
  populateSession: async (sid) => {
    await db.transaction('rw', [
      db.sessions, db.sessionExercises, ...programTables, db.exercises, db.exerciseMuscles, db.muscleGroups,
    ], async () => {
      const session = await db.sessions.get(sid)
      if (!session) throw new LocalError('Session not found', 404)
      if (session.is_cardio) return // only shows a timer, so exercises would be hidden in it
      if (await db.sessionExercises.where('session_id').equals(sid).count()) return
      let plan
      try {
        plan = await handlers.todaysPlan()
      } catch (err) {
        if (err.status === 404) return // no plan for today, so it stays empty
        throw err
      }
      if (plan.is_rest) return
      await db.sessionExercises.bulkAdd(plan.exercises.map((pe, i) => ({
        id: uuid(), session_id: sid, exercise_id: pe.exercise.id, order_index: i, notes: null,
        target_sets: pe.target_sets, target_reps_min: pe.target_reps_min, target_reps_max: pe.target_reps_max,
      })))
    })
    return handlers.sessionDetail(sid)
  },
  // is_pr is worked out here, against what is stored right before this set, so it can't be
  // fooled by a screen that is still loading or a side that was logged a moment ago.
  logSet: async (seId, body) => {
    const row = {
      id: uuid(), session_exercise_id: seId, set_number: body.set_number,
      weight_kg: body.weight_kg ?? null, side: body.side ?? 'both',
      reps: body.reps ?? null, rir: body.rir, is_warmup: body.is_warmup ?? false, notes: body.notes ?? null,
    }
    const isPr = await db.transaction('rw', db.sessions, db.sessionExercises, db.setLogs, async () => {
      const se = await db.sessionExercises.get(seId)
      if (!se) throw new LocalError('Session exercise not found', 404)
      const best = row.is_warmup || !(row.weight_kg > 0) ? null : heaviestSet(await exerciseHistory(se.exercise_id))
      await db.setLogs.add(row)
      return !row.is_warmup && row.weight_kg > (best?.weight_kg ?? 0)
    })
    return { ...setOut(row), is_pr: isPr }
  },
  // The exercises that got a new PR in this session, worked out from what is stored, so it is
  // still right after a restart or a deleted set.
  sessionPrs: async (sid) => {
    const ses = await db.sessionExercises.where('session_id').equals(sid).toArray()
    ses.sort((a, b) => a.order_index - b.order_index)
    const prs = await Promise.all([...new Set(ses.map(se => se.exercise_id))].map(async (exId) => {
      const pr = sessionPr(await exerciseHistory(exId), sid)
      return pr && { exercise_id: exId, name: (await db.exercises.get(exId))?.name, ...pr }
    }))
    return prs.filter(Boolean)
  },
  deleteSet: async (setId) => {
    if (!(await db.setLogs.get(setId))) throw new LocalError('Set not found', 404)
    await db.setLogs.delete(setId)
    return { detail: 'Deleted' }
  },
  deleteSession: async (sid) => {
    if (!(await db.sessions.get(sid))) throw new LocalError('Session not found', 404)
    await deleteSessionRows(sid)
    clearTimer(sid)
    return { detail: 'Deleted' }
  },
  suggestion: async (exId, queryParams = {}) => {
    const exercise = await db.exercises.get(exId)
    if (!exercise) throw new LocalError('Exercise not found', 404)

    // The PR counts sets from the current session, but what to lift next is judged on the
    // most recent other one where it was really done, not planned and then skipped.
    const history = await exerciseHistory(exId)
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

    const lastSets = last.sets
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
    const exercise = await db.exercises.get(exId)
    if (!exercise) throw new LocalError('Exercise not found', 404)
    const ses = await db.sessionExercises.where('exercise_id').equals(exId).toArray()
    const rows = await withSessionDates(ses)
    const allSets = await setsByExercise(ses)
    rows.sort((a, b) => a.date.localeCompare(b.date))

    const setsByDate = new Map()
    for (const { se, date } of rows) {
      const working = allSets.get(se.id).filter(s => !s.is_warmup)
      if (!working.length) continue
      if (!setsByDate.has(date)) setsByDate.set(date, [])
      setsByDate.get(date).push(...working)
    }

    const series = []
    let bestOverall = null
    let pr = null
    for (const [date, sets] of setsByDate) {
      const dayE1rm = bestE1rm(sets)
      const weights = sets.map(s => s.weight_kg || 0)
      const topWeight = weights.length ? Math.max(...weights) : null
      const totalVolume = Math.round(sets.reduce((a, s) => a + (s.weight_kg || 0) * s.reps, 0) * 10) / 10
      series.push({ date, e1rm: dayE1rm, top_weight: topWeight, total_volume: totalVolume })
      if (dayE1rm != null && (bestOverall == null || dayE1rm > bestOverall)) bestOverall = dayE1rm
      for (const s of sets) {
        const w = s.weight_kg || 0
        if (!pr || w > pr.weight_kg || (w === pr.weight_kg && s.reps > pr.reps)) pr = { weight_kg: w, reps: s.reps, date }
      }
    }
    const plateau = detectPlateau(series.map(p => [p.date, p.e1rm]))
    return { exercise_id: exId, exercise_name: exercise.name, series, pr, best_e1rm: bestOverall, plateau }
  },

  // volume
  volume: async (period) => {
    let sessions = await db.sessions.toArray()
    if (period === 'week') {
      const cutoff = addDays(todayLocal(), -7)
      sessions = sessions.filter(s => s.date >= cutoff)
    }
    const mgMap = await muscleGroupMap()
    const sesBySession = await rowsBy(db.sessionExercises, 'session_id', sessions.map(s => s.id))
    const allSes = [...sesBySession.values()].flat()
    const [allSets, emsByExercise] = await Promise.all([
      setsByExercise(allSes),
      rowsBy(db.exerciseMuscles, 'exercise_id', [...new Set(allSes.map(se => se.exercise_id))]),
    ])
    const counts = {}
    let total = 0
    for (const session of sessions) {
      for (const se of sesBySession.get(session.id)) {
        const working = allSets.get(se.id).filter(s => !s.is_warmup)
        const n = new Set(working.map(s => s.set_number)).size
        if (n === 0) continue
        for (const em of emsByExercise.get(se.exercise_id)) {
          if (!em.is_primary) continue
          const name = mgMap[em.muscle_group_id]?.name
          counts[name] = (counts[name] || 0) + n
          total += n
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
    const sessions = (await db.sessions.toArray()).filter(s => s.date >= addDays(today, -7 * 8))
    const dates = new Map(sessions.map(s => [s.id, s.date]))
    const ses = [...(await rowsBy(db.sessionExercises, 'session_id', [...dates.keys()])).values()].flat()
    const allSets = await setsByExercise(ses)
    return setsPerWeek(ses.map(se => ({
      date: dates.get(se.session_id),
      sets: new Set(allSets.get(se.id).filter(s => !s.is_warmup).map(s => s.set_number)).size,
    })), today)
  },

  // missed sessions
  missedScan: async () => {
    const active = (await db.programs.toArray()).find(p => p.is_active)
    if (!active) return missedPending()
    const days = await db.programDays.where('program_id').equals(active.id).toArray()
    const trainingWeekdays = new Set(days.filter(d => !d.is_rest).map(d => d.day_of_week))
    if (!trainingWeekdays.size) return missedPending()

    const sessions = await db.sessions.toArray()
    if (!sessions.length) return missedPending()
    sessions.sort((a, b) => b.date.localeCompare(a.date))
    const lastDate = sessions[0].date

    let start = addDays(lastDate, 1)
    const end = addDays(todayLocal(), -1) // today isn't missed yet
    const span = Math.round((new Date(end + 'T12:00:00') - new Date(start + 'T12:00:00')) / 86400000)
    if (span > 30) start = addDays(end, -30)
    if (start > end) return missedPending()

    const logged = new Set(sessions.map(s => s.date))
    const already = new Set((await db.missedSessions.toArray()).map(m => m.date))

    let d = start
    while (d <= end) {
      if (trainingWeekdays.has(pyWeekday(d)) && !logged.has(d) && !already.has(d)) {
        await db.missedSessions.add({ id: uuid(), date: d, reason: null, created_at: new Date().toISOString() })
      }
      d = addDays(d, 1)
    }
    return missedPending()
  },
  missedAnswer: async (body) => {
    const pending = (await db.missedSessions.toArray()).filter(m => m.reason == null)
    for (const m of pending) { m.reason = body.reason; await db.missedSessions.put(m) }
    const all = await db.missedSessions.toArray()
    all.sort((a, b) => b.date.localeCompare(a.date))
    return all.map(m => ({ id: m.id, date: m.date, reason: m.reason }))
  },
  listMissed: async () => {
    const all = await db.missedSessions.toArray()
    all.sort((a, b) => b.date.localeCompare(a.date))
    return all.map(m => ({ id: m.id, date: m.date, reason: m.reason }))
  },
}

// Pairs each session exercise with its session's date, leaving out any whose session is gone.
async function withSessionDates(ses) {
  const sessions = await db.sessions.bulkGet(ses.map(se => se.session_id))
  return ses.flatMap((se, i) => (sessions[i] ? [{ se, date: sessions[i].date }] : []))
}

// Every time an exercise was done, newest first, each with its sets.
async function exerciseHistory(exId) {
  const ses = await db.sessionExercises.where('exercise_id').equals(exId).toArray()
  const rows = await withSessionDates(ses)
  const sets = await setsByExercise(rows.map(r => r.se))
  rows.sort((a, b) => b.date.localeCompare(a.date))
  return rows.map(r => ({ ...r, sets: sets.get(r.se.id) }))
}

async function missedPending() {
  const pending = (await db.missedSessions.toArray()).filter(m => m.reason == null)
  pending.sort((a, b) => a.date.localeCompare(b.date))
  return pending.map(m => ({ id: m.id, date: m.date, reason: m.reason }))
}

// Multi-table writes run in one transaction so a crash can't leave half of them behind.
const programTables = [db.programs, db.programDays, db.programExercises]

async function deleteSessionRows(sid) {
  await db.transaction('rw', db.sessions, db.sessionExercises, db.setLogs, async () => {
    const seIds = await db.sessionExercises.where('session_id').equals(sid).primaryKeys()
    await db.setLogs.where('session_exercise_id').anyOf(seIds).delete()
    await db.sessionExercises.bulkDelete(seIds)
    await db.sessions.delete(sid)
  })
}

// Checks again in the transaction that deletes, since the session may have gained a set or
// been opened after it was listed. Returns the session if it turns out to have something logged.
async function deleteSessionIfEmpty(sid) {
  return db.transaction('rw', db.sessions, db.sessionExercises, db.setLogs, async () => {
    const s = await db.sessions.get(sid)
    if (!s) return null
    if (s.is_cardio && s.cardio_minutes != null) return s
    const seIds = await db.sessionExercises.where('session_id').equals(sid).primaryKeys()
    if (await db.setLogs.where('session_exercise_id').anyOf(seIds).count()) return s
    if (sid === localStorage.getItem('tge.activeSession')) return null
    await deleteSessionRows(sid)
    clearTimer(sid)
    return null
  })
}

async function writeProgramDays(pid, days) {
  for (const din of days) {
    const dayId = uuid()
    await db.programDays.add({
      id: dayId, program_id: pid, day_of_week: din.day_of_week,
      is_rest: din.is_rest ?? false, label: din.label ?? null,
      is_cardio: din.is_cardio ?? false, target_time: din.target_time ?? null,
    })
    for (const exin of din.exercises || []) {
      await db.programExercises.add({
        id: uuid(), program_day_id: dayId, exercise_id: exin.exercise_id, order_index: exin.order_index,
        target_sets: exin.target_sets ?? null, target_reps_min: exin.target_reps_min ?? null, target_reps_max: exin.target_reps_max ?? null,
      })
    }
  }
}

async function deleteProgramDays(pid) {
  const days = await db.programDays.where('program_id').equals(pid).toArray()
  for (const d of days) await db.programExercises.where('program_day_id').equals(d.id).delete()
  await db.programDays.where('program_id').equals(pid).delete()
}

// ── route table (first match wins; specific routes before generic) ─────────────

const routes = [
  ['POST', /^\/auth\/(login|register)$/, () => handlers.authToken()],
  ['POST', /^\/auth\/change-password$/, () => handlers.authToken()],
  ['POST', /^\/auth\/logout-all$/, () => handlers.ok()],

  ['GET', /^\/users\/[^/]+\/bodyweight$/, () => handlers.listBodyweight()],
  ['POST', /^\/users\/[^/]+\/bodyweight$/, (m, body) => handlers.addBodyweight(body)],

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
  ['GET', /^\/exercises\/([^/]+)\/substitutes$/, (m, body, query) => handlers.exerciseSubstitutes(m[1], query)],
  ['GET', /^\/exercises\/([^/]+)$/, (m) => handlers.getExercise(m[1])],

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

let seededOnce = null

export async function dispatch(method, rawPath, body) {
  // A failed catalog update rolls back, so the existing data is still good to open with.
  if (!seededOnce) seededOnce = ensureSeeded().catch(err => console.error('Catalog update failed', err))
  await seededOnce

  const [path, qs] = rawPath.split('?')
  const query = Object.fromEntries(new URLSearchParams(qs || ''))
  for (const [m, re, handler] of routes) {
    if (m !== method) continue
    const match = path.match(re)
    if (match) return handler(match, body, query)
  }
  throw new LocalError(`No local route for ${method} ${path}`, 404)
}
