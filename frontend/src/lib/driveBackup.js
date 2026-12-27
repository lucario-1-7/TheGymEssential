// Drive backup/restore for the on-device store.
//
// Uses the Drive REST API directly with a short-lived token from googleAuth.js.
// Everything lives in the hidden `appDataFolder`. We keep VERSIONED backups: each
// backup is a new timestamped file, we retain the latest KEEP and prune older ones,
// and restore always reads the newest. That way one bad/partial backup can't clobber
// the whole history. DB serialization is owned by local/db.js (exportAll/importAll).

import { getActiveSession } from './activeSession.js'
import { db, exportAll, importAll, hasUserData, startEmpty } from '../local/db.js'
import { getAccessToken, rememberEmail, signInToAnother } from './googleAuth.js'

const FILES = 'https://www.googleapis.com/drive/v3/files'
const ABOUT = 'https://www.googleapis.com/drive/v3/about?fields=user(emailAddress,permissionId)'
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3/files'
const PREFIX = 'thegymessential-backup-'
const KEEP = 10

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
  const params = new URLSearchParams({
    spaces: 'appDataFolder',
    q: `name contains '${PREFIX}' and trashed = false`,
    fields: 'files(id, name, createdTime, modifiedTime)',
    orderBy: 'createdTime desc',
    pageSize: '100',
  })
  const res = await authed(token, `${FILES}?${params}`)
  const { files } = await res.json()
  return files || []
}

// Back up the whole local DB to Drive as a new versioned file, then prune to KEEP.
// Refuses to run on an empty DB so a fresh install can't wipe out cloud history.
export async function backupToDrive() {
  if (!(await hasUserData())) {
    throw new Error('Nothing to back up yet. Log a workout, build a program or add an exercise first.')
  }
  return upload(await getAccessToken())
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

  // Prune anything beyond the newest KEEP. Best-effort — a failed delete shouldn't
  // fail the backup that already succeeded.
  const all = await listBackups(token)
  const stale = all.slice(KEEP)
  for (const f of stale) {
    try {
      await authed(token, `${FILES}/${f.id}`, { method: 'DELETE' })
    } catch { /* ignore prune failures */ }
  }
  return { name, kept: Math.min(all.length, KEEP), pruned: stale.length }
}

const download = async (token, file) => (await authed(token, `${FILES}/${file.id}?alt=media`)).json()

// Pull the NEWEST backup and REPLACE all local data with it. Destructive — the
// caller is expected to confirm with the user first.
export async function restoreFromDrive() {
  const token = await getAccessToken()
  const all = await listBackups(token)
  if (!all.length) throw new Error('No backup found in your Drive')
  const dump = await download(token, all[0])
  await importAll(dump)
  return { exported_at: dump?.exported_at }
}

// Whose Drive it is: { id, email }.
async function accountOf(token) {
  const { user } = await (await authed(token, ABOUT)).json()
  return { id: user.permissionId, email: user.emailAddress }
}

// For the UI: the account, its newest backup (undefined if there is none) and how many
// versions are stored.
async function infoOf(token) {
  const [account, all] = await Promise.all([accountOf(token), listBackups(token)])
  return { account, latest: all[0], count: all.length }
}

export async function getBackupInfo() {
  const info = await infoOf(await getAccessToken())
  await rememberEmail(info.account.email)
  return info
}

// ----------------------------------------------------------------------------
// Switching to another Google account, in the order the page goes through it.
// ----------------------------------------------------------------------------

// Step 1. Makes sure what is on the phone is safe in the account in use. Throws if it isn't,
// and the switch must not go on then. False if there was nothing to back up.
export async function backupBeforeSwitch(account) {
  const active = getActiveSession()
  if (active && await db.sessions.get(active)) {
    throw new Error('Finish the workout you have in progress first.')
  }
  if (!(await hasUserData())) return false
  const token = await getAccessToken({ stay: true })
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
      // Read and saved reports belong to the account too, so they are only combined if the
      // phone's were not backed up.
      await importAll(await download(token, info.latest), { mergeReports: !backedUp })
      await stay()
    },
    move: stay,
    empty: async () => {
      await startEmpty()
      await stay()
    },
  }
}
