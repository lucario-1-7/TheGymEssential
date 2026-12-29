// Drive backup/restore for the on-device store.
//
// Uses the Drive REST API directly with a short-lived token from googleAuth.js.
// Everything lives in the hidden `appDataFolder`. We keep VERSIONED backups: each
// backup is a new timestamped file, we retain the latest ones and prune older ones, and
// restore reads the newest unless the user picks another. That way one bad/partial backup can't clobber
// the whole history. DB serialization is owned by local/db.js (exportAll/importAll).

import { getActiveSession } from './activeSession.js'
import { db, exportAll, importAll, hasUserData, startEmpty } from '../local/db.js'
import { staleBackups } from './backupRules.js'
import { getAccess, rememberedEmail, rememberEmail, signInToAnother } from './googleAuth.js'

const FILES = 'https://www.googleapis.com/drive/v3/files'
const ABOUT = 'https://www.googleapis.com/drive/v3/about?fields=user(emailAddress,permissionId)'
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3/files'
const PREFIX = 'thegymessential-backup-'

// Thin fetch wrapper that attaches the bearer token and turns non-2xx into throws.
async function authed(token, url, opts = {}) {
  const res = await fetch(url, {
    ...opts,
    headers: { Authorization: `Bearer ${token}`, ...(opts.headers || {}) },
  })
  if (!res.ok) throw new Error(`Drive API ${res.status}: ${await res.text()}`)
  return res
}

// All backup files in appDataFolder, newest first.
async function listBackups(token) {
  const all = []
  let pageToken = ''
  do { // a page can be empty although there are more
    const params = new URLSearchParams({
      spaces: 'appDataFolder',
      q: `name contains '${PREFIX}' and trashed = false`,
      fields: 'nextPageToken, files(id, createdTime, size)',
      orderBy: 'createdTime desc',
      pageSize: '100',
      ...(pageToken && { pageToken }),
    })
    const page = await (await authed(token, `${FILES}?${params}`)).json()
    all.push(...(page.files ?? []))
    pageToken = page.nextPageToken
  } while (pageToken)
  return all
}

// Back up the whole local DB to Drive as a new versioned file, then prune the old ones.
// Refuses to run on an empty DB so a fresh install can't wipe out cloud history.
// If the user had to sign in again and picked another account than before, `mayUse` gets both
// addresses and answers if the backup may go there. False if it may not, and then nothing changes.
export async function backupToDrive(mayUse) {
  if (!(await hasUserData())) {
    throw new Error('Nothing to back up yet. Log a workout, build a program or add an exercise first.')
  }
  const { token, keep } = await getAccess()
  const { email } = await accountOf(token)
  const before = await rememberedEmail()
  if (before && before !== email && !(await mayUse({ email, before }))) return false
  await keep()
  await rememberEmail(email)
  await upload(token)
  return true
}

async function upload(token) {
  const dump = await exportAll()
  const body = JSON.stringify(dump)

  // Timestamped, lexically sortable name (colons/dots aren't ideal in filenames).
  const stamp = dump.exported_at.replace(/[:.]/g, '-')
  const name = `${PREFIX}${stamp}.json`

  // Multipart create: metadata + content in one request.
  const boundary = '-------gymessential-backup-boundary'
  const metadata = { name, parents: ['appDataFolder'] }
  const multipart =
    `--${boundary}\r\n` +
    'Content-Type: application/json; charset=UTF-8\r\n\r\n' +
    `${JSON.stringify(metadata)}\r\n` +
    `--${boundary}\r\n` +
    'Content-Type: application/json\r\n\r\n' +
    `${body}\r\n` +
    `--${boundary}--`
  await authed(token, `${UPLOAD}?uploadType=multipart&fields=id`, {
    method: 'POST',
    headers: { 'Content-Type': `multipart/related; boundary=${boundary}` },
    body: multipart,
  })

  // Best effort. The backup is stored, so it didn't fail, and the next one prunes again.
  try {
    for (const f of staleBackups(await listBackups(token))) {
      await authed(token, `${FILES}/${f.id}`, { method: 'DELETE' })
    }
  } catch { /* ignore prune failures */ }
}

async function download(token, file) {
  const res = await authed(token, `${FILES}/${file.id}?alt=media`)
  try {
    return await res.json()
  } catch (cause) {
    if (!(cause instanceof SyntaxError)) throw cause
    throw new Error("This backup is damaged and can't be read. Your data was not changed.", { cause })
  }
}

async function noWorkoutInProgress() {
  const active = getActiveSession()
  if (active && await db.sessions.get(active)) throw new Error('Finish the workout you have in progress first.')
}

// REPLACE all local data with a backup, the newest one unless `file` is another from
// getBackupInfo(). The caller is expected to confirm with the user first. With `choose` the
// user picks the Google account. The app only stays with a new sign-in if the restore worked.
export async function restoreFromDrive({ file, choose = false } = {}) {
  await noWorkoutInProgress()
  const { token, keep } = await (choose ? signInToAnother() : getAccess())
  const { email } = await accountOf(token)
  const backup = file ?? (await listBackups(token))[0]
  if (!backup) throw new Error(`No backup found in the Drive of ${email}.`)
  const dump = await download(token, backup)
  await noWorkoutInProgress() // one may have been started while this was loading
  await importAll(dump)
  await keep()
  await rememberEmail(email)
}

// Whose Drive it is: { id, email }.
async function accountOf(token) {
  const { user } = await (await authed(token, ABOUT)).json()
  return { id: user.permissionId, email: user.emailAddress }
}

// For the UI: the account, its backups with the newest first, the newest (undefined if there
// is none) and how many are stored.
async function infoOf(token) {
  const [account, all] = await Promise.all([accountOf(token), listBackups(token)])
  return { account, files: all, latest: all[0], count: all.length }
}

// With `stay` it fails rather than ask the user to sign in.
export async function getBackupInfo({ stay = false } = {}) {
  const { token, keep } = await getAccess({ stay })
  const info = await infoOf(token)
  // Another account than before only counts once the user has agreed to it.
  const before = await rememberedEmail()
  if (!before || before === info.account.email) {
    await keep()
    await rememberEmail(info.account.email)
  }
  return info
}

// ----------------------------------------------------------------------------
// Switching to another Google account, in the order the page goes through it.
// ----------------------------------------------------------------------------

// Step 1. Makes sure what is on the phone is safe in the account in use. Throws if it isn't,
// and the switch must not go on then. False if there was nothing to back up.
export async function backupBeforeSwitch(account) {
  await noWorkoutInProgress()
  if (!(await hasUserData())) return false
  const { token } = await getAccess({ stay: true })
  if ((await accountOf(token)).id !== account.id) {
    throw new Error(`Sign in to ${account.email} for this backup.`)
  }
  await upload(token)
  return true
}

// Step 2. The user picks an account. Nothing on the phone changes yet, and the app stays on
// the old account until one of the functions in the answer is called:
//   load()  replaces the data on the phone with the new account's backup
//   move()  keeps the data on the phone, for the new account
//   empty() starts the new account with nothing
export async function chooseAccount(current, backedUp) {
  const { token, keep } = await signInToAnother()
  const info = await infoOf(token)
  if (info.account.id === current.id) {
    throw new Error(`You are already using ${current.email}. Pick another account.`)
  }
  const stay = async () => {
    await keep()
    await rememberEmail(info.account.email)
  }
  return {
    ...info,
    load: async () => {
      const dump = await download(token, info.latest)
      await noWorkoutInProgress()
      // Read and saved reports belong to the account too, so they are only combined if the
      // phone's were not backed up.
      await importAll(dump, { mergeReports: !backedUp })
      await stay()
    },
    move: stay,
    empty: async () => {
      await noWorkoutInProgress()
      await startEmpty()
      await stay()
    },
  }
}
