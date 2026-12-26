import { useSyncExternalStore } from 'react'
import { liveQuery } from 'dexie'
import { db } from '../../local/db.js'
import { monthRows } from './checkFeed.js'
import { syncFeed } from './download.js'
import { isRetracted } from '../labels.js'
import { feedDb, markId } from './feedDb.js'
import { asRead, asSaved, asUnread, newRow } from './stateRows.js'

const FEED_URL = (import.meta.env.VITE_RESEARCH_FEED_URL || 'https://lucario-1-7.github.io/TheGymEssential/').replace(/\/*$/, '/')
const RECENT = 30 * 60 * 1000

// What the screens see. Replaced, never changed in place.
let state = { ready: false, reports: [], lastSync: null, sync: 'idle', notSaved: false, marked: null }
const listeners = new Set()

// What it is made from. Undefined until read from the phone, null if that failed.
let feed     // downloaded reports, newest first
let marks    // rows of db.reportState by their ID, see markId
let lastSync

// Changes on their way to the database, by report ID. They are shown on top of what the
// database says, so a tap counts at once and a slower read can't flip it back for a moment.
const pending = new Map()

// The same object as last time if nothing about the report changed, so memoized cards don't
// all render again when one is saved.
const shown = new WeakMap()
function withMarks(report) {
  const id = markId(report.id)
  const edits = pending.get(id) ?? []
  const row = edits.reduce((r, edit) => edit(r), marks?.get(id) ?? newRow(id))
  const read = row.read === true
  const saved = row.saved === true
  const saved_changed = typeof row.saved_changed === 'string' ? row.saved_changed : null
  const retraction_seen = row.retraction_seen === true
  const last = shown.get(report)
  if (last && last.retraction_seen === retraction_seen && last.read === read && last.saved === saved && last.saved_changed === saved_changed) return last
  const next = { ...report, read, saved, saved_changed, retraction_seen }
  shown.set(report, next)
  return next
}

function show(change) {
  state = { ...state, ...change }
  if (feed !== undefined && marks !== undefined && lastSync !== undefined) {
    state = { ...state, ready: true, reports: (feed ?? []).map(withMarks), lastSync }
  }
  listeners.forEach(notify => notify())
}

async function readFeed() {
  const rows = await feedDb.reports.toArray()
  rows.sort((a, b) => (a.month === b.month ? a.position - b.position : a.month < b.month ? 1 : -1))
  return rows.map(row => row.report)
}
const readMarks = async () => new Map((await db.reportState.toArray()).map(row => [row.id, row]))
const readLastSync = async () => (await feedDb.meta.get('lastSync'))?.value ?? null

// Reads now and again after every change, also ones made by a restore or another tab. Failures
// are caught here because Dexie keeps some of them to itself, and the screen would wait forever.
function follow(read, got) {
  liveQuery(() => read().catch(() => undefined)).subscribe(value => {
    got(value)
    show()
  })
}

let following = false
function subscribe(listener) {
  listeners.add(listener)
  if (!following) {
    following = true
    // If reading fails later on, what was read before stays.
    follow(readFeed, value => { feed = value ?? feed ?? null })
    follow(readMarks, value => { marks = value ?? marks ?? null })
    follow(readLastSync, value => { lastSync = value === undefined ? lastSync ?? null : value })
  }
  return () => listeners.delete(listener)
}

export const useResearch = () => useSyncExternalStore(subscribe, () => state)

// In test builds the sample feed answers instead of the internet.
async function request(url, options) {
  if (import.meta.env.VITE_RESEARCH_FEED === 'sample') {
    const { sampleFetch } = await import('../sampleFeed/index.js')
    return sampleFetch(url, options)
  }
  return fetch(url, options)
}

const storedVersions = async () =>
  new Map((await feedDb.months.toArray()).map(({ month, version }) => [month, version]))

// All or nothing, so the version never says more than what is there.
async function saveMonth({ month, version }, entries) {
  await feedDb.transaction('rw', feedDb.reports, feedDb.months, async () => {
    const stored = await feedDb.reports.where('month').equals(month).toArray()
    const rows = monthRows(month, entries, stored)
    const kept = new Set(rows.map(row => row.id))
    await feedDb.reports.bulkDelete(stored.map(row => row.id).filter(id => !kept.has(id)))
    await feedDb.reports.bulkPut(rows)
    await feedDb.months.put({ month, version })
  })
  const unusable = entries.filter(entry => !entry.report).length
  if (unusable > 0) logProblem(`${month}: unusable reports left out: ${unusable}`)
}

const logProblem = (text) => console.warn('Research feed:', text)

async function runCheck() {
  show({ sync: 'checking' })
  try {
    await feedDb.open() // does nothing if it is open, and tries again if that failed before
    let saved = false
    const sync = await syncFeed({
      request,
      baseUrl: FEED_URL,
      storedVersions,
      saveMonth: async (...args) => {
        await saveMonth(...args)
        saved = true
      },
      onProblem: logProblem,
    })
    // Read here too, or the page would say the check is done a moment before the reports show.
    if (saved || feed === null) feed = await readFeed()
    if (sync === 'idle') {
      const now = Date.now()
      await feedDb.meta.put({ key: 'lastSync', value: now })
      lastSync = now
    }
    show({ sync })
  } catch (error) {
    logProblem(error.message)
    show({ sync: 'failed' })
  }
}

async function checkedRecently() {
  try {
    const last = await readLastSync()
    const age = Date.now() - last
    // Below zero means the clock was moved back, and "recent" could then last for years.
    return last !== null && age >= 0 && age < RECENT
  } catch {
    return false
  }
}

let running = null
export async function refresh({ force = false } = {}) {
  if (!running && !force && await checkedRecently()) return
  running ??= runCheck().finally(() => { running = null })
  await running
}

// Shows the changes at once, then makes them in one transaction on the rows as they are in the
// database by then, so quick taps and a restore can't undo each other. Rejects if they could
// not be saved, and the screen then goes back to what is saved. `edits` holds [report ID, edit].
async function changeAll(edits) {
  const changes = edits.map(([reportId, edit]) => [markId(reportId), edit])
  changes.forEach(([id, edit]) => pending.set(id, [...(pending.get(id) ?? []), edit]))
  show()
  try {
    const rows = await db.transaction('rw', db.reportState, async () => {
      const done = []
      for (const [id, edit] of changes) {
        const before = { ...newRow(id), ...await db.reportState.get(id) }
        const after = edit(before)
        if (after !== before) await db.reportState.put(after)
        done.push(after)
      }
      return done
    })
    rows.forEach(row => marks?.set(row.id, row))
  } finally {
    changes.forEach(([id, edit]) => pending.set(id, pending.get(id).filter(other => other !== edit)))
    show()
  }
}
const change = (reportId, edit) => changeAll([[reportId, edit]])

export const markRead = (id, retracted) => change(id, row => asRead(row, retracted))

// For reports the user doesn't want to open. `marked` offers to undo it for a moment.
export async function markAllRead(reports) {
  const marked = { ids: reports.map(report => report.id), at: Date.now() }
  show({ marked, notSaved: false })
  try {
    await changeAll(reports.map(report => [report.id, row => asRead(row, isRetracted(report))]))
  } catch (error) {
    logProblem(error.message)
    show({ notSaved: true, ...(state.marked === marked && { marked: null }) })
  }
}

export async function undoMarked() {
  const { marked } = state
  if (!marked) return
  show({ marked: null })
  try {
    await changeAll(marked.ids.map(id => [id, asUnread]))
  } catch (error) {
    logProblem(error.message)
    show({ notSaved: true })
  }
}

export const hideMarked = () => show({ marked: null })

// If it can't be stored, when the phone is full for example, notSaved asks for a message.
export async function setSaved(id, saved) {
  const now = Date.now()
  try {
    await change(id, row => asSaved(row, saved, now))
  } catch (error) {
    logProblem(error.message)
    show({ notSaved: true, marked: null })
  }
}

export const hideNotSaved = () => show({ notSaved: false })
