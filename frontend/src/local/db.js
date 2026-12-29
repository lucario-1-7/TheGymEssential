import Dexie from 'dexie'
import { forgetAll } from './memory.js'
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

// The exercises are only compared with the catalog at launch if something could have changed since
// they were last found to match (see updateCatalog in localApi.js). Call this after a change that
// matters to that comparison: exercises edited or deleted, or no longer used somewhere.
const CATALOG_CHECKED = 'tge.catalogChecked'
export const catalogChecked = () => localStorage.getItem(CATALOG_CHECKED)
export const setCatalogChecked = (value) => localStorage.setItem(CATALOG_CHECKED, value)
export const recheckCatalog = () => localStorage.removeItem(CATALOG_CHECKED)

// With the catalog in a file of its own, a normal launch doesn't have to load it. Load it before
// starting a transaction, because waiting for a file would end one.
export const loadCatalogSync = () => import('./catalogSync.js')

// True if the user has made anything worth backing up: workouts, programs, bodyweight
// entries or their own exercises. Ignores the catalog, which exists on every install.
// Used to keep a just-installed empty DB out of the cloud backups, and to skip
// onboarding for existing users. Read and saved reports must not count: restore always
// takes the newest backup, so one holding only those would hide the real one.
export async function hasUserData() {
  const counts = await Promise.all([
    // A workout counts if it has a set, cardio minutes or a comment. One that was only opened has nothing in it.
    db.setLogs.count(),
    db.sessions.filter(s => s.cardio_minutes != null || Boolean(s.notes)).count(),
    db.sessionExercises.filter(e => Boolean(e.notes)).count(),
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
  const { ensureSeeded } = await loadCatalogSync()
  recheckCatalog()
  try {
    await db.transaction('rw', db.tables, async () => {
      for (const t of db.tables) await t.clear()
      await ensureSeeded()
    })
  } finally {
    forgetAll()
  }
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
    const { ensureSeeded } = await loadCatalogSync()
    recheckCatalog()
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
  } finally {
    forgetAll()
  }
}
