# Feature: Google Drive Backup & OAuth

> Backup all local data to a hidden Google Drive folder. The only feature that sends data anywhere. ([Research](10_RESEARCH.md) uses the internet too, but only to download.)

---

## What the user does

1. Go to **Backup** (`/backup`)
2. Click **"Back up now"** → Google consent popup → data is uploaded to Drive
3. Click **"Restore from Drive"** → confirms → local data is replaced with the backup
4. Click **"Switch account"** → the data is backed up to the current account → pick another Google account → load that account's backup, or take the data along if it has none
5. On first launch, the **Onboarding** screen offers to restore from Drive before starting fresh

---

## The big picture (3 files)

```
Backup.jsx  (UI: buttons, status, confirmation dialog)
    │
    ▼
driveBackup.js  (business logic: serialize data, call Drive API)
    │
    ▼
googleAuth.js  (OAuth: get an access token via Google sign-in)
```

---

## Backup flow

### Step 1: User clicks "Back up now" (Backup.jsx, line 30)

```jsx
async function handleBackup() {
  setBusy('backup')
  try {
    await backupToDrive()  // ← this does everything
    await refreshInfo()    // refresh the "last backed up" timestamp
    notify('Backup saved to Google Drive')
  } catch (e) {
    notify(`Backup failed: ${e.message}`)
  } finally {
    setBusy(null)
  }
}
```

### Step 2: backupToDrive (driveBackup.js, line 43)

```js
export async function backupToDrive() {
  // Guard: don't let an empty install wipe out a good backup. Workouts, programs,
  // bodyweight entries and custom exercises all count as data.
  if (!(await hasUserData())) {
    throw new Error('Nothing to back up yet. Log a workout, build a program or add an exercise first.')
  }

  // 1. Get an OAuth access token (may pop up Google consent)
  const token = await getAccessToken()

  // 2. Export the entire database to a plain object
  const dump = await exportAll()
  // dump = { version: 1, exported_at: "2026-07-12T...", tables: { sessions: [...], ... } }

  // 3. Upload as a new timestamped file in the hidden appDataFolder
  const stamp = dump.exported_at.replace(/[:.]/g, '-')
  const name = `thegymessential-backup-2026-07-12T14-30-00-000Z.json`

  // Multipart upload: metadata + content in one HTTP request
  const boundary = '-------gymessential-backup-boundary'
  const metadata = { name, parents: ['appDataFolder'] }
  // ... builds a multipart body with JSON metadata + JSON data content
  await authed(token, `${UPLOAD}?uploadType=multipart&fields=id`, {
    method: 'POST',
    body: multipart,
  })

  // 4. Prune: keep only the newest 10 backups, delete the rest
  const all = await listBackups(token)
  const stale = all.slice(10)  // KEEP = 10
  for (const f of stale) {
    await authed(token, `${FILES}/${f.id}`, { method: 'DELETE' })
  }
}
```

**Key design: versioned backups.** Each backup is a new file, not an overwrite. This way one corruption can't wipe out everything. The app keeps the latest 10 and prunes older ones.

### Step 3: exportAll (db.js)

```js
export async function exportAll() {
  const out = {}
  await db.transaction('r', db.tables, async () => {
    for (const t of db.tables) out[t.name] = await t.toArray()
  })
  return { version: BACKUP_VERSION, exported_at: new Date().toISOString(), tables: out }
}
```

This dumps every single table in the database into a JSON object. Downloaded research reports are not in it. They have a database of their own, because they can be downloaded again. All the reads share **one read transaction**, so they see the database at a single moment. With separate reads, another tab could save a program in between, and the backup would hold its exercises without their days.

---

## Restore flow

### Step 1: User confirms (Backup.jsx, lines 84-94)

The restore has a **confirmation step** because it's destructive:

```jsx
{confirming && (
  <div className="border border-destructive/40 p-4">
    <p>Restoring replaces everything currently on this device...</p>
    <Button variant="destructive" onClick={handleRestore}>Replace my data</Button>
    <Button variant="outline" onClick={() => setConfirming(false)}>Cancel</Button>
  </div>
)}
```

### Step 2: restoreFromDrive (driveBackup.js, line 86)

```js
export async function restoreFromDrive() {
  const token = await getAccessToken()

  // List all backups, newest first
  const all = await listBackups(token)
  if (!all.length) throw new Error('No backup found in your Drive')

  // Download the newest one
  const res = await authed(token, `${FILES}/${all[0].id}?alt=media`)
  const dump = await res.json()

  // Replace all local data
  await importAll(dump)
}
```

### Step 3: importAll (db.js)

```js
export async function importAll(dump, { mergeReports = true } = {}) {
  checkDump(dump)                         // throws before anything is wiped
  try {
    await db.transaction('rw', db.tables, async () => {
      for (const t of db.tables) {
        if (t.name === MERGED_TABLE) continue
        await t.clear()                   // wipe the table
        const rows = dump.tables[t.name]
        if (rows?.length) await t.bulkAdd(rows)  // insert the backup data
      }
      // Read and saved research reports are combined with the phone's (reportState.js)
      const states = dump.tables[MERGED_TABLE]
      if (Array.isArray(states)) {
        const local = await db.reportState.toArray()
        await db.reportState.bulkPut(mergeReportState(local, states, Date.now()))
      }
      await ensureSeeded()                // bring the exercise catalog up to date
    })
  } catch (cause) {
    throw new Error('The backup could not be restored. Your data was not changed.', { cause })
  }
}
```

Two things protect the user's data here:

- **Check first.** `checkDump()` rejects a backup with an unknown version, a missing table or unreadable rows. A transaction alone can't catch this: a missing table isn't an error to the database, so it would just be emptied.
- **All or nothing.** The whole operation is one transaction, so either all tables are replaced or none are.

One table is merged and not replaced: `reportState`, which says which research reports were read or saved. Older backups don't have it, and must not wipe it.

---

## Switching accounts (SwitchAccount.jsx)

The card under the backup buttons shows which Google account is in use. The email comes from Drive's `about` endpoint, which the `drive.appdata` scope already allows. Switching goes in three steps:

1. **Back up.** `backupBeforeSwitch()` saves the phone's data to the current account. If that fails, or a workout is still in progress, the switch stops here. It asks for the token with `stay`, which never opens a new sign-in, because that could end up in another account.
2. **Pick an account.** `chooseAccount()` always shows Google's list of accounts. The app stays on the old account for now, so cancelling changes nothing.
3. **Decide about the data.** If the new account has a backup, `load()` replaces the phone's data with it. If not, the user takes the data along (`move()`) or starts empty (`empty()`). Only then does the app remember the new account.

A restore combines read and saved reports with the phone's. A switch replaces them, because they belong to the other account.

While the OAuth consent screen is in Testing mode, only accounts on its list of test users can sign in.

---

## OAuth authentication (googleAuth.js)

The app needs an OAuth access token to call the Drive API. There are **two flows** depending on the platform:

### Web / PWA: Google Identity Services (GIS)

```js
async function getWebAccessToken() {
  await loadGis()  // load the GIS script dynamically

  return new Promise((resolve, reject) => {
    const client = window.google.accounts.oauth2.initTokenClient({
      client_id: CLIENT_ID,
      scope: 'https://www.googleapis.com/auth/drive.appdata',
      //       ^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^
      //  MINIMAL scope: only access the app's own hidden folder
      //  The app CANNOT see the user's documents, photos, etc.

      callback: (resp) => {
        if (resp.error) reject(new Error(resp.error))
        else resolve(resp.access_token)  // short-lived token (~1 hour)
      },

      // CRITICAL: without this, popup failures hang the promise forever
      error_callback: (err) => {
        reject(new Error(err?.type || 'Google sign-in was cancelled or blocked'))
      },
    })
    client.requestAccessToken()  // pops up the Google consent window
  })
}
```

### Native Android: System browser with PKCE

Google blocks GIS inside a WebView (Capacitor runs in a WebView). So on Android, the app opens the system browser instead:

```js
async function getNativeAccessToken() {
  // Try a silent refresh first (so the user only signs in once)
  const { value: stored } = await Preferences.get({ key: REFRESH_KEY })
  if (stored) {
    try {
      const tok = await refreshAccessToken(stored)
      return tok.access_token
    } catch { /* expired: fall through to full sign-in */ }
  }

  // Full sign-in: open system browser with PKCE challenge
  const { code, verifier } = await authorizeInBrowser()
  const tok = await exchangeCode(code, verifier)

  // Save the refresh token for next time
  if (tok.refresh_token)
    await Preferences.set({ key: REFRESH_KEY, value: tok.refresh_token })

  return tok.access_token
}
```

The PKCE flow:
1. Generate a random `verifier` string
2. Hash it → `challenge`
3. Open `accounts.google.com/o/oauth2/v2/auth?code_challenge=...` in system browser
4. User signs in → Google redirects to `com.googleusercontent.apps.XXX:/oauth2redirect`
5. The Capacitor `appUrlOpen` listener catches the redirect and extracts the auth code
6. Exchange the code + verifier for tokens at `oauth2.googleapis.com/token`

### The unified entry point

```js
export async function getAccessToken() {
  if (isNative()) return getNativeAccessToken()
  return getWebAccessToken()
}
```

`driveBackup.js` only calls `getAccessToken()` — it doesn't care which flow runs.

---

## The `authed()` helper (driveBackup.js, line 18)

Every Drive API call goes through this wrapper:

```js
async function authed(token, url, opts = {}) {
  const res = await fetch(url, {
    ...opts,
    headers: { Authorization: `Bearer ${token}`, ...(opts.headers || {}) },
  })
  if (!res.ok) throw new Error(`Drive API ${res.status}: ${await res.text()}`)
  return res
}
```

It attaches the `Authorization: Bearer <token>` header and throws on non-2xx responses.

---

## Onboarding (Onboarding.jsx)

On first launch, before the user sees the dashboard:

```jsx
export default function Onboarding() {
  const [done, setDone] = useState(() => !!localStorage.getItem('tge.onboarded'))

  // Skip if the user already has data (pre-dates this screen)
  useEffect(() => {
    if (localStorage.getItem(KEY)) return
    hasUserData().then(has => { if (has) finish() })
  }, [])

  if (done) return null  // don't render anything

  // Show two options:
  return (
    <div className="fixed inset-0 z-[60] ...">
      <Button onClick={handleRestore}>Restore from Google Drive</Button>
      <Button onClick={finish}>Start fresh</Button>
    </div>
  )
}
```

`finish()` sets `localStorage('tge.onboarded', '1')` and the component unmounts.

---

## The appDataFolder

Google Drive's `appDataFolder` is a hidden folder that only the app can see. The user can't browse it in their Drive UI. This means:

- The backup files are private to this app
- The app can't access the user's documents/photos/etc.
- If the user uninstalls the app, the data stays in their Drive

---

## Environment variables

The OAuth client IDs are configured via environment variables:

```
VITE_GOOGLE_CLIENT_ID=...           # Web/PWA client ID
VITE_GOOGLE_ANDROID_CLIENT_ID=...   # iOS-type client ID, used by the Android build (see README)
```

The `VITE_` prefix is required — only `VITE_`-prefixed env vars are exposed to the browser by Vite.

---

## Files to edit for common changes

| Change | File(s) |
|---|---|
| Add a "list all backups" UI | `driveBackup.js` → expose `listBackups`, `Backup.jsx` → new list section |
| Restore a specific older backup (not just newest) | `driveBackup.js` → add `restoreVersion(fileId)`, `Backup.jsx` → selector UI |
| Change how switching accounts works | `SwitchAccount.jsx` for the steps, `driveBackup.js` → `backupBeforeSwitch()` / `chooseAccount()` |
| Change how many backups are kept | `driveBackup.js` → `KEEP` constant (currently 10) |
| Add a different cloud provider | Create a new backup module alongside `driveBackup.js` |
| Change what data is exported | `db.js` → `exportAll()` / `importAll()` |
