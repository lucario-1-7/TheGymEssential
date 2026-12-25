import Dexie from 'dexie'
import { MUSCLE_GROUPS, EXERCISES } from './seed.js'
import { RETIRED_EXERCISES } from './retiredExercises.js'
import { mergeReportState } from './reportState.js'

// On-device store. Runs identically in the browser and inside the Capacitor
// Android WebView (IndexedDB is available in both), so there's no native plugin.
export const db = new Dexie('thegymessential')

const V1_STORES = {
  // Only index the fields we query/sort on; Dexie stores the whole object regardless.
  muscleGroups:     'id, name',
  exercises:        'id, name',
  exerciseMuscles:  'id, exercise_id, muscle_group_id',
  programs:         'id, is_active',
  programDays:      'id, program_id, day_of_week',
  programExercises: 'id, program_day_id, exercise_id, order_index',
  sessions:         'id, date',
  sessionExercises: 'id, session_id, exercise_id, order_index',
  setLogs:          'id, session_exercise_id, set_number',
  bodyweightLogs:   'id, date',
  missedSessions:   'id, date',
}
db.version(1).stores(V1_STORES)
// Which research reports the user has read or saved. The reports themselves are in a
// database of their own (research/feed/feedDb.js), because they can be downloaded again.
// Rows: { id, read, saved, saved_changed, retraction_seen }
db.version(2).stores({ reportState: 'id' })

// Format number written into every backup. Raise it only when older app versions could
// no longer read the file. A new table is no reason to: they skip tables they don't know,
// but refuse any backup with a higher number.
const BACKUP_VERSION = 1
// Every backup ever made holds all the version 1 tables. Leave this as it is when adding
// tables in a later schema version, because older backups will not have them.
const REQUIRED_TABLES = Object.keys(V1_STORES)
// Restoring replaces every table except this one, which is merged with what the phone has.
const MERGED_TABLE = 'reportState'

export const uuid = () => crypto.randomUUID()

// Exercise names are matched ignoring case and stray spaces.
const nameKey = (name) => (name || '').trim().toLowerCase()

// Bring the on-device catalog in line with seed.js without losing anything the user
// logged. Rows are matched by name or by an older catalog name (alias), duplicates left
// behind by earlier catalogs are merged, and dropped exercises are removed only when
// nothing uses them. Custom exercises belong to the user and are never merged, renamed
// or deleted. Runs on every launch and after a restore, writing only what differs, in
// one transaction so a failure leaves the data as it was.
export async function ensureSeeded() {
  await db.transaction(
    'rw',
    [db.muscleGroups, db.exercises, db.exerciseMuscles, db.programExercises, db.sessionExercises],
    async () => {
      const [groups, rows, muscleRows, programRefs, sessionRefs] = await Promise.all([
        db.muscleGroups.toArray(), db.exercises.toArray(), db.exerciseMuscles.toArray(),
        db.programExercises.toArray(), db.sessionExercises.toArray(),
      ])

      const mgByName = new Map(groups.map(m => [m.name, m.id]))
      const newGroups = MUSCLE_GROUPS.filter(name => !mgByName.has(name)).map(name => ({ id: uuid(), name }))
      for (const m of newGroups) mgByName.set(m.name, m.id)

      // Aliases first, so a current name always wins over another entry's old name.
      const entryByKey = new Map()
      for (const e of EXERCISES) for (const alias of e.aliases) entryByKey.set(nameKey(alias), e)
      for (const e of EXERCISES) entryByKey.set(nameKey(e.name), e)

      const refCount = new Map()
      for (const ref of [...programRefs, ...sessionRefs]) {
        refCount.set(ref.exercise_id, (refCount.get(ref.exercise_id) || 0) + 1)
      }
      const refs = (row) => refCount.get(row.id) || 0

      const catalogRows = new Map() // entry -> matching non-custom rows
      const customByKey = new Map()
      for (const row of rows) {
        const key = nameKey(row.name)
        if (row.is_custom === true) {
          if (!customByKey.has(key)) customByKey.set(key, row)
          continue
        }
        const entry = entryByKey.get(key)
        if (!entry) continue
        if (!catalogRows.has(entry)) catalogRows.set(entry, [])
        catalogRows.get(entry).push(row)
      }

      // Pick the one row that represents each entry. Among duplicates the most used one
      // survives; the rest are recorded in mergedInto so their history can follow.
      const rowByName = new Map() // entry name -> row
      const mergedInto = new Map() // dropped id -> surviving id
      for (const e of EXERCISES) {
        const key = nameKey(e.name)
        const matches = catalogRows.get(e)
        let row
        if (customByKey.has(key)) {
          // The user already made this one, so theirs stands in. The catalog's own copy
          // goes, unless it has history: that stays separate under its old name.
          row = customByKey.get(key)
          for (const dup of matches || []) if (!refs(dup)) mergedInto.set(dup.id, row.id)
        } else if (matches) {
          const hasFinalName = (r) => (nameKey(r.name) === key ? 1 : 0)
          matches.sort((a, b) => refs(b) - refs(a) || hasFinalName(b) - hasFinalName(a))
          row = matches[0]
          for (const dup of matches.slice(1)) mergedInto.set(dup.id, row.id)
        } else {
          row = { id: uuid() }
        }
        rowByName.set(e.name, row)
      }

      // Variation links as ids. Custom rows keep the user's own choice (null means "none",
      // undefined means it was never asked), following merged bases to the survivor.
      const rowIds = new Set(rows.map(r => r.id))
      const baseOf = new Map()
      for (const row of rows) {
        if (rowIds.has(row.variation_of)) baseOf.set(row.id, mergedInto.get(row.variation_of) ?? row.variation_of)
      }
      for (const e of EXERCISES) {
        const row = rowByName.get(e.name)
        if (row.is_custom === true && row.variation_of !== undefined) continue
        baseOf.set(row.id, e.variation_of ? rowByName.get(e.variation_of).id : null)
      }
      // A stand-in base can itself be a variation, so catalog links go to the top of the
      // chain. A chain that loops has no top and gets no link.
      const topBase = (id) => {
        const seen = new Set([id])
        let top = null
        for (let next = baseOf.get(id); next; next = baseOf.get(next)) {
          if (seen.has(next)) return null
          seen.add(next)
          top = next
        }
        return top
      }

      const musclesByExercise = new Map()
      for (const em of muscleRows) {
        if (!musclesByExercise.has(em.exercise_id)) musclesByExercise.set(em.exercise_id, [])
        musclesByExercise.get(em.exercise_id).push(em)
      }

      const putExercises = new Map()
      const newMuscles = []
      const dropMuscles = []
      const setFields = (row, wanted) => {
        const changed = Object.keys(wanted).some(k => JSON.stringify(row[k]) !== JSON.stringify(wanted[k]))
        if (changed) putExercises.set(row.id, { ...row, ...wanted })
      }

      for (const e of EXERCISES) {
        const row = rowByName.get(e.name)
        if (row.is_custom === true) {
          const fill = {}
          if (!row.image && e.image) fill.image = e.image
          if (!row.movements?.length && e.movements.length) fill.movements = e.movements
          if (row.variation_of === undefined && topBase(row.id)) fill.variation_of = topBase(row.id)
          setFields(row, fill)
          continue
        }

        // Switching per-side logging on or off under an exercise already in use would
        // change how the user logs it, so that flag is only taken for unused ones.
        const keepSides = refs(row) > 0 && row.is_unilateral != null
        setFields(row, {
          name: e.name,
          movement_pattern: e.movement_pattern,
          equipment: e.equipment,
          is_unilateral: keepSides ? row.is_unilateral : e.is_unilateral,
          image: e.image,
          movements: e.movements,
          variation_of: topBase(row.id),
        })

        const wanted = new Map() // muscle group id -> is_primary
        for (const m of e.secondary) if (mgByName.has(m)) wanted.set(mgByName.get(m), false)
        for (const m of e.primary) if (mgByName.has(m)) wanted.set(mgByName.get(m), true)
        for (const em of musclesByExercise.get(row.id) || []) {
          if (wanted.get(em.muscle_group_id) === em.is_primary) wanted.delete(em.muscle_group_id)
          else dropMuscles.push(em.id)
        }
        for (const [muscle_group_id, is_primary] of wanted) {
          newMuscles.push({ id: uuid(), exercise_id: row.id, muscle_group_id, is_primary })
        }
      }

      // Links the user set, and any other left on a merged base, follow it to the survivor.
      for (const row of rows) {
        const current = putExercises.get(row.id) || row
        if (mergedInto.has(row.id) || !mergedInto.has(current.variation_of)) continue
        const base = mergedInto.get(current.variation_of)
        putExercises.set(row.id, { ...current, variation_of: base === row.id ? null : base })
      }

      // Four pictures were first shipped as drawings (0.svg) and then replaced by photos.
      // Catalog rows are updated above; this covers custom exercises that copied one.
      for (const row of rows) {
        const current = putExercises.get(row.id) || row
        if (!current.image?.endsWith('/0.svg')) continue
        putExercises.set(row.id, { ...current, image: current.image.replace(/svg$/, 'webp') })
      }

      // Only names we shipped and dropped are retired. Any other unknown name is an exercise
      // the user made before is_custom existed, so mark it as theirs.
      const retired = new Set(RETIRED_EXERCISES.map(nameKey))
      for (const row of rows) {
        const key = nameKey(row.name)
        if (row.is_custom === true || retired.has(key) || entryByKey.has(key)) continue
        putExercises.set(row.id, { ...(putExercises.get(row.id) || row), is_custom: true })
      }
      const customBases = new Set(rows.filter(r => r.is_custom === true).map(r => r.variation_of))
      const dropExercises = [...mergedInto.keys()]
      for (const row of rows) {
        const key = nameKey(row.name)
        if (row.is_custom === true || !retired.has(key) || entryByKey.has(key)) continue
        if (refs(row) || customBases.has(row.id)) continue
        dropExercises.push(row.id)
      }
      for (const id of dropExercises) {
        for (const em of musclesByExercise.get(id) || []) dropMuscles.push(em.id)
      }

      const repoint = (list) => list
        .filter(ref => mergedInto.has(ref.exercise_id))
        .map(ref => ({ ...ref, exercise_id: mergedInto.get(ref.exercise_id) }))
      const movedPrograms = repoint(programRefs)
      const movedSessions = repoint(sessionRefs)

      if (newGroups.length) await db.muscleGroups.bulkAdd(newGroups)
      if (movedPrograms.length) await db.programExercises.bulkPut(movedPrograms)
      if (movedSessions.length) await db.sessionExercises.bulkPut(movedSessions)
      if (putExercises.size) await db.exercises.bulkPut([...putExercises.values()])
      if (dropExercises.length) await db.exercises.bulkDelete(dropExercises)
      if (dropMuscles.length) await db.exerciseMuscles.bulkDelete(dropMuscles)
      if (newMuscles.length) await db.exerciseMuscles.bulkAdd(newMuscles)
    },
  )
}

// True if the user has made anything worth backing up: workouts, programs, bodyweight
// entries or their own exercises. Ignores the catalog, which exists on every install.
// Used to keep a just-installed empty DB out of the cloud backups, and to skip
// onboarding for existing users. Read and saved reports must not count: restore always
// takes the newest backup, so one holding only those would hide the real one.
export async function hasUserData() {
  const counts = await Promise.all([
    db.sessions.count(),
    db.programs.count(),
    db.bodyweightLogs.count(),
    // A filter, because booleans can't be IndexedDB keys and so can't be indexed.
    db.exercises.filter(e => e.is_custom === true).count(),
  ])
  return counts.some(n => n > 0)
}

// Leaves the app as it is right after installing. Never call it before importAll(): that
// clears what it replaces, and the read and saved reports have to be there to be merged.
export async function startEmpty() {
  await db.transaction('rw', db.tables, async () => {
    for (const t of db.tables) await t.clear()
    await ensureSeeded()
  })
}

// Dump every table to a plain object, the basis for Drive backup. One read transaction,
// so a write from another tab can't land halfway through and leave a mixed backup.
export async function exportAll() {
  const out = {}
  await db.transaction('r', db.tables, async () => {
    for (const t of db.tables) out[t.name] = await t.toArray()
  })
  return { version: BACKUP_VERSION, exported_at: new Date().toISOString(), tables: out }
}

const isObject = (v) => typeof v === 'object' && v !== null && !Array.isArray(v)

// Throws a message fit to show the user unless the dump can fully replace local data.
// Tables this version doesn't know are ignored.
function checkDump(dump) {
  if (!isObject(dump) || !isObject(dump.tables) || !Number.isInteger(dump.version)) {
    throw new Error('This is not a valid backup. Your data was not changed.')
  }
  if (dump.version > BACKUP_VERSION) {
    throw new Error('This backup needs a newer version of the app. Your data was not changed.')
  }
  if (dump.version !== BACKUP_VERSION) {
    throw new Error('This backup version is not supported. Your data was not changed.')
  }
  for (const t of db.tables) {
    // Never a reason to refuse the workouts. Its bad rows are left out when merging.
    if (t.name === MERGED_TABLE) continue
    const rows = dump.tables[t.name]
    if (rows === undefined && !REQUIRED_TABLES.includes(t.name)) continue
    if (rows === undefined) {
      throw new Error(`This backup is incomplete (${t.name} is missing). Your data was not changed.`)
    }
    const ids = new Set()
    const valid = Array.isArray(rows) && rows.every(row => {
      const id = isObject(row) ? row[t.schema.primKey.keyPath] : undefined
      if (typeof id !== 'string' || !id || ids.has(id)) return false
      ids.add(id)
      return true
    })
    if (!valid) {
      throw new Error(`This backup is damaged (${t.name} can't be read). Your data was not changed.`)
    }
  }
}

// Replace all data from an exportAll() dump, except read and saved reports, which are
// merged. The dump is checked before anything is cleared, and a failure later on rolls
// the whole restore back. Without `mergeReports` those are replaced too, for a dump that
// belongs to another account.
export async function importAll(dump, { mergeReports = true } = {}) {
  checkDump(dump)
  try {
    await db.transaction('rw', db.tables, async () => {
      for (const t of db.tables) {
        if (t.name === MERGED_TABLE) continue
        await t.clear()
        const rows = dump.tables[t.name]
        if (rows?.length) await t.bulkAdd(rows)
      }
      // Backups made before this table existed don't have it, and leave the phone's alone.
      const states = dump.tables[MERGED_TABLE]
      if (!mergeReports) await db.reportState.clear()
      if (Array.isArray(states)) {
        const local = await db.reportState.toArray()
        await db.reportState.bulkPut(mergeReportState(local, states, Date.now()))
      }
      // After a restore, the backup's static catalog (exercises/muscles) might be out
      // of date compared to the current app version. Re-seed to patch any holes.
      await ensureSeeded()
    })
  } catch (cause) {
    throw new Error('The backup could not be restored. Your data was not changed.', { cause })
  }
}
