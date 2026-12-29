import './phone.js'
import { registerHooks } from 'node:module'
import { beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'

const SCOPE = 'https://www.googleapis.com/auth/drive.appdata'
const REDIRECT = 'com.googleusercontent.apps.phone:/oauth2redirect'
const TOKEN = 'google_refresh_token'
const EMAIL = 'google_account_email'

// Android. An address that nobody listens for is kept for the next listener, as on a real phone.
const kept = []
const opened = []
const preferences = new Map()
const listeners = new Set()
let signIn // what the user does in the browser
const phoneSends = (event, data) => [...listeners].filter(l => l.event === event).forEach(l => l.got(data))
globalThis.window = { Capacitor: { isNativePlatform: () => true } }
globalThis.capacitor = {
  App: {
    addListener: async (event, got) => {
      const listener = { event, got }
      listeners.add(listener)
      if (event === 'appUrlOpen') kept.splice(0).forEach(url => setTimeout(got, 0, { url }))
      return { remove: async () => { listeners.delete(listener) } }
    },
  },
  Browser: { open: async ({ url }) => { opened.push(url); setTimeout(signIn, 5, new URL(url).searchParams.get('state')) }, close: async () => {} },
  Preferences: {
    get: async ({ key }) => ({ value: preferences.get(key) ?? null }),
    set: async ({ key, value }) => { preferences.set(key, value) },
    remove: async ({ key }) => { preferences.delete(key) },
  },
}
registerHooks({
  resolve(name, context, next) {
    const plugin = { '@capacitor/app': 'App', '@capacitor/browser': 'Browser', '@capacitor/preferences': 'Preferences' }[name]
    if (!plugin) return next(name, context)
    return { url: `data:text/javascript,${encodeURIComponent(`export const ${plugin} = capacitor.${plugin}`)}`, shortCircuit: true }
  },
  load(url, context, next) {
    const file = next(url, context)
    if (!url.endsWith('/googleAuth.js')) return file
    const env = "({ VITE_GOOGLE_ANDROID_CLIENT_ID: 'phone.apps.googleusercontent.com', VITE_GOOGLE_CLIENT_ID: 'web' })"
    return { ...file, source: Buffer.from(file.source).toString().replaceAll('import.meta.env', env) }
  },
})

// Google. `instead` holds what to do for a kind of request in place of the usual: throw, or return a status and a text.
let files // the newest first
let scope
let instead
let account // the one that is signed in, or picked at the next sign-in
const json = (value) => [200, JSON.stringify(value)]
const usual = {
  token: (url, body) => json({ access_token: 'access', scope, ...(body.get('code') && { refresh_token: 'new' }) }),
  about: () => json({ user: { emailAddress: `${account}@example.com`, permissionId: account } }),
  upload(url, body) {
    const content = body.slice(body.indexOf('{"version"'), body.lastIndexOf('}') + 1)
    files.unshift({ id: `made${files.length}-${Math.random()}`, createdTime: new Date().toISOString(), size: String(content.length), content })
    return json({ id: files[0].id })
  },
  list(url) { // in pages of 4, the first one empty
    const start = Number(url.searchParams.get('pageToken') ?? -4)
    return json({ files: files.slice(Math.max(start, 0), start + 4).map(({ id, createdTime, size }) => ({ id, createdTime, size })), ...(start + 4 < files.length && { nextPageToken: String(start + 4) }) })
  },
  download: url => [200, files.find(f => url.pathname.endsWith(f.id)).content],
  delete(url) {
    files = files.filter(f => !url.pathname.endsWith(f.id))
    return [204, null]
  },
}
globalThis.fetch = async (address, { method = 'GET', body } = {}) => {
  const url = new URL(address)
  let kind = { POST: 'upload', DELETE: 'delete', GET: url.searchParams.has('alt') ? 'download' : 'list' }[method]
  if (url.pathname.endsWith('/token')) kind = 'token'
  if (url.pathname.endsWith('/about')) kind = 'about'
  const [status, text] = await (instead[kind] ?? usual[kind])(url, kind === 'token' ? new URLSearchParams(String(body)) : body)
  return new Response(text, { status })
}
const offline = () => { throw Object.assign(new Error('Unable to resolve host'), { code: 'UnknownHostException' }) }

const { db, exportAll, hasUserData, startEmpty } = await import('../src/local/db.js')
const { setActiveSession } = await import('../src/lib/activeSession.js')
const { getAccess } = await import('../src/lib/googleAuth.js')
const { backupToDrive, chooseAccount, getBackupInfo, restoreFromDrive } = await import('../src/lib/driveBackup.js')

const weigh = (id, weight_kg = 80) => db.bodyweightLogs.put({ id, date: '2026-12-28', weight_kg })
const weights = async () => (await db.bodyweightLogs.toArray()).map(w => w.id)
const startWorkout = async () => {
  await db.sessions.put({ id: 'today', date: '2026-12-28' })
  setActiveSession('today')
}
// Google no longer takes the stored sign-in, so the user has to sign in again.
const refuse = (url, body) => (body.get('refresh_token') ? [400, '{"error":"invalid_grant"}'] : usual.token(url, body))
const answer = (state) => phoneSends('appUrlOpen', { url: `${REDIRECT}?code=real&state=${state}` })

beforeEach(async () => {
  files = []
  scope = SCOPE
  instead = {}
  account = 'a'
  signIn = answer
  opened.length = kept.length = 0
  listeners.clear()
  preferences.clear()
  preferences.set(TOKEN, 'old')
  setActiveSession(null)
  await startEmpty()
})

test('a stored backup is a success, also if the old ones could not be tidied up', async () => {
  await weigh('w')
  instead.list = () => [500, '{}']
  await backupToDrive()
  assert.equal(files.length, 1)
})

test('a backup that fails deletes nothing', async () => {
  await weigh('w')
  files = Array.from({ length: 14 }, (_, i) => ({ id: `f${i}`, size: '1' }))
  for (const upload of [offline, () => [403, '{}'], () => [500, '{}']]) {
    instead.upload = upload
    await assert.rejects(backupToDrive)
  }
  assert.equal(files.length, 14)
})

test('the small backups of a new phone never push out the big ones', async () => {
  await weigh('w')
  files = Array.from({ length: 10 }, (_, i) => ({ id: `big${i}`, size: '90000000' }))
  for (let i = 0; i < 12; i++) await backupToDrive()
  assert.equal(files.filter(f => f.id.startsWith('big')).length, 10)
  assert.equal(files.length, 20)
})

test('a workout that was only opened is nothing to back up', async () => {
  await db.sessions.put({ id: 's', date: '2026-12-28', cardio_minutes: null, notes: null })
  assert.equal(await hasUserData(), false)
  await assert.rejects(backupToDrive, /Nothing to back up/)
  await db.sessions.update('s', { notes: 'Tired' })
  assert.equal(await hasUserData(), true)
  await db.sessions.update('s', { notes: null, cardio_minutes: 20 })
  assert.equal(await hasUserData(), true)
  await db.sessions.update('s', { cardio_minutes: null })
  await db.setLogs.put({ id: 'l', session_exercise_id: 'e', set_number: 1, weight_kg: 80, reps: 8 })
  assert.equal(await hasUserData(), true)
})

test('every backup can be restored, not only the newest', async () => {
  for (const id of ['first', 'second']) {
    await startEmpty()
    await weigh(id)
    await backupToDrive()
  }
  const info = await getBackupInfo()
  assert.equal(info.files.length, 2)
  await restoreFromDrive({ file: info.files[1] })
  assert.deepEqual(await weights(), ['first'])
  await restoreFromDrive()
  assert.deepEqual(await weights(), ['second'])
})

test('a damaged backup says so and changes nothing', async () => {
  await weigh('mine')
  const whole = JSON.stringify(await exportAll())
  for (const content of ['', whole.slice(0, whole.length / 2), '<!DOCTYPE html>']) {
    files = [{ id: 'f', size: '1', content }]
    await assert.rejects(restoreFromDrive, { message: "This backup is damaged and can't be read. Your data was not changed." })
  }
  assert.deepEqual(await weights(), ['mine'])
})

test('a restore never deletes a workout in progress', async () => {
  files = [{ id: 'f', size: '1', content: JSON.stringify(await exportAll()) }]
  // Started while the backup is loading.
  instead.download = async (url) => { await startWorkout(); return usual.download(url) }
  await assert.rejects(restoreFromDrive, /Finish the workout/)
  // And before.
  instead.download = () => assert.fail('It should not even load the backup')
  await assert.rejects(restoreFromDrive, /Finish the workout/)
  assert.ok(await db.sessions.get('today'))
})

test('a switch never deletes a workout in progress', async () => {
  files = [{ id: 'f', size: '1', content: JSON.stringify(await exportAll()) }]
  const next = await chooseAccount({ id: '2', email: 'b@example.com' }, true)
  await startWorkout()
  for (const go of [next.load, next.empty]) await assert.rejects(go, /Finish the workout/)
  assert.ok(await db.sessions.get('today'))
  assert.equal(preferences.get(TOKEN), 'old')
})

test('only a sign-in that Google refuses opens the browser', async () => {
  for (const token of [offline, () => [429, '{}'], () => [500, '{}']]) {
    instead.token = token
    await assert.rejects(getAccess)
  }
  assert.equal(opened.length, 0)
  instead.token = refuse
  await assert.rejects(getBackupInfo({ stay: true })) // opening the page, nothing was tapped
  assert.equal(opened.length, 0)
  const { token, keep } = await getAccess()
  assert.equal(token, 'access')
  assert.equal(opened.length, 1)
  assert.equal(preferences.get(TOKEN), 'old')
  await keep()
  assert.equal(preferences.get(TOKEN), 'new')
})

test('an answer to another sign-in is ignored', async () => {
  preferences.clear()
  kept.push(`${REDIRECT}?code=late&state=before`)
  const codes = []
  instead.token = (url, body) => { codes.push(body.get('code')); return usual.token(url, body) }
  signIn = (state) => {
    phoneSends('appUrlOpen', { url: `${REDIRECT}?error=Any%20text` })
    phoneSends('appUrlOpen', { url: `${REDIRECT}?code=foreign` })
    answer(state)
  }
  assert.equal((await getAccess()).token, 'access')
  assert.deepEqual(codes, ['real'])
})

test('closing the browser ends the sign-in', async () => {
  preferences.clear()
  signIn = () => phoneSends('resume')
  await assert.rejects(getAccess, { message: 'The sign-in was not finished.' })
  // The app also comes back after a real sign-in.
  signIn = (state) => { answer(state); phoneSends('resume') }
  assert.equal((await getAccess()).token, 'access')
  assert.equal(listeners.size, 0)
})

test('a sign-in without access to the backups is not kept', async () => {
  preferences.clear()
  scope = 'openid'
  await assert.rejects(getAccess, /allow access/)
  assert.equal(preferences.has(TOKEN), false)
  // One that was kept by an older version asks again.
  preferences.set(TOKEN, 'old')
  instead.token = (url, body) => { if (body.get('code')) scope = SCOPE; return usual.token(url, body) }
  assert.equal((await getAccess()).token, 'access')
})

test('the first launch asks for the account every time, and keeps it only if that worked', async () => {
  preferences.clear()
  await assert.rejects(restoreFromDrive({ choose: true }), { message: 'No backup found in the Drive of a@example.com.' })
  assert.equal(preferences.has(TOKEN), false)
  files = [{ id: 'f', size: '1', content: JSON.stringify(await exportAll()) }]
  await restoreFromDrive({ choose: true })
  assert.equal(opened.length, 2)
  assert.equal(preferences.get(TOKEN), 'new')
  assert.equal(preferences.get(EMAIL), 'a@example.com')
})

test('a backup to another account than before asks first', async () => {
  await weigh('w')
  preferences.set(EMAIL, 'a@example.com')
  instead.token = refuse
  account = 'b'
  const asked = []
  const say = (yes) => async (emails) => {
    // Until the answer, nothing went to the other account and the app isn't signed in to it.
    assert.equal(files.length, 0)
    assert.equal(preferences.get(TOKEN), 'old')
    asked.push(emails)
    return yes
  }
  assert.equal(await backupToDrive(say(false)), false)
  assert.equal(files.length, 0)
  assert.deepEqual([preferences.get(TOKEN), preferences.get(EMAIL)], ['old', 'a@example.com'])
  assert.equal(await backupToDrive(say(true)), true)
  assert.equal(files.length, 1)
  assert.deepEqual([preferences.get(TOKEN), preferences.get(EMAIL)], ['new', 'b@example.com'])
  assert.deepEqual(asked, Array(2).fill({ email: 'b@example.com', before: 'a@example.com' }))
  // Agreed once, so the next one doesn't ask.
  instead = {}
  assert.equal(await backupToDrive(() => assert.fail('It asked again')), true)
})

test('a backup to the same account, or the first one ever, asks nothing', async () => {
  await weigh('w')
  const never = () => assert.fail('It asked')
  instead.token = refuse
  for (const email of [null, 'a@example.com']) {
    preferences.set(TOKEN, 'old')
    if (email) preferences.set(EMAIL, email)
    assert.equal(await backupToDrive(never), true)
    assert.deepEqual([preferences.get(TOKEN), preferences.get(EMAIL)], ['new', 'a@example.com'])
  }
})

test('a restore that fails does not leave the app in another account', async () => {
  preferences.set(EMAIL, 'a@example.com')
  instead.token = refuse
  account = 'b'
  await assert.rejects(restoreFromDrive, { message: 'No backup found in the Drive of b@example.com.' })
  assert.deepEqual([preferences.get(TOKEN), preferences.get(EMAIL)], ['old', 'a@example.com'])
  files = [{ id: 'f', size: '1', content: JSON.stringify(await exportAll()) }]
  await restoreFromDrive()
  assert.deepEqual([preferences.get(TOKEN), preferences.get(EMAIL)], ['new', 'b@example.com'])
})

test('looking at the backups never changes the account in use', async () => {
  preferences.set(EMAIL, 'a@example.com')
  account = 'b'
  assert.equal((await getBackupInfo({ stay: true })).account.email, 'b@example.com')
  assert.equal(preferences.get(EMAIL), 'a@example.com')
})

test('on the web, a sign-in script that did not load is tried again', async (t) => {
  const phone = globalThis.window
  t.after(() => { globalThis.window = phone; delete globalThis.document })
  globalThis.window = {}
  let scripts = 0
  const appendChild = (script) => { scripts++; setTimeout(() => script.onerror()) }
  globalThis.document = { createElement: () => ({}), head: { appendChild } }
  for (let i = 0; i < 2; i++) await assert.rejects(getAccess, /Couldn't reach Google/)
  assert.equal(scripts, 2)
})
