import { useEffect, useState } from 'react'
import { messageFor } from '../lib/backupRules'
import { backupToDrive, restoreFromDrive, getBackupInfo } from '../lib/driveBackup'
import SwitchAccount from '../components/SwitchAccount'
import { Button } from '../components/ui/button'
import Page from '../components/Page'
import Popup from '../components/Popup'

// Drive backup screen: versioned backups in the hidden appData folder. Backup is
// safe; restore is destructive (it replaces all local data), so it confirms first.
export default function Backup() {
  const [info, setInfo] = useState(null)      // { account, files, latest, count } | null
  const [checking, setChecking] = useState(true)
  const [busy, setBusy] = useState(null)       // 'backup' | 'restore' | 'switch' | null
  const [confirming, setConfirming] = useState(false)
  const [chosen, setChosen] = useState(0)      // which backup to restore, 0 is the newest
  const [asking, setAsking] = useState(null)   // { email, before, answer } while a backup waits for a yes
  const [popup, setPopup] = useState('')

  const notify = (msg) => setPopup(msg)

  // If it fails they are not signed in yet, or offline. Leave info as it is, don't nag on load.
  const refreshInfo = () => getBackupInfo({ stay: true }).then(setInfo, () => {}).finally(() => setChecking(false))

  useEffect(() => { refreshInfo() }, [])

  async function handleBackup() {
    setBusy('backup')
    setConfirming(false)
    setPopup('')
    try {
      const saved = await backupToDrive(emails => new Promise(answer => setAsking({ ...emails, answer })))
      if (!saved) return notify('Nothing was backed up')
      setChecking(true)
      await refreshInfo()
      notify('Backup saved to Google Drive')
    } catch (e) {
      notify(`Backup failed: ${messageFor(e)}`)
    } finally {
      setBusy(null)
    }
  }

  function reply(yes) {
    asking.answer(yes)
    setAsking(null)
  }

  async function handleRestore() {
    setConfirming(false)
    setBusy('restore')
    setPopup('')
    try {
      await restoreFromDrive({ file: info?.files[chosen] })
      notify('Data restored from your backup')
    } catch (e) {
      notify(`Restore failed: ${messageFor(e)}`)
    } finally {
      setBusy(null)
    }
  }

  function handleSwitched({ account, files, latest, count }) {
    setBusy(null)
    setInfo({ account, files, latest, count })
    notify(`Now using ${account.email}`)
  }

  const last = info?.latest?.createdTime ? new Date(info.latest.createdTime).toLocaleString() : null

  return (
    <Page>
      <div className="mx-auto max-w-xl">
        <h1 className="mb-1 text-2xl font-medium">Backup &amp; Restore</h1>
        <p className="mb-6 text-sm text-muted-foreground">
          Your data lives on this device. Back it up to a private folder in your Google
          Drive so you can recover it on a new phone.
        </p>

        <div className="rounded-xl border border-border bg-card p-5">
          <p className="text-sm text-muted-foreground">
            {checking
              ? 'Checking Drive...'
              : last
                ? `Last backed up: ${last}${info.count > 1 ? ` (${info.count} versions kept)` : ''}`
                : info ? 'No backup found yet.' : 'Not connected to Google Drive.'}
          </p>

          <div className="mt-5 flex flex-wrap gap-3">
            <Button onClick={handleBackup} disabled={busy !== null}>
              {busy === 'backup' ? 'Backing up...' : 'Back up now'}
            </Button>
            <Button variant="outline" onClick={() => { setChosen(0); setConfirming(true) }} disabled={busy !== null}>
              {busy === 'restore' ? 'Restoring...' : 'Restore from Drive'}
            </Button>
          </div>

          {asking && (
            <div className="mt-5 rounded-md border border-border bg-background p-4">
              <p className="break-words text-sm text-muted-foreground">
                You signed in to {asking.email}, but this app has been using {asking.before}.
                Back up to {asking.email} from now on? The backups you already have stay
                in {asking.before}.
              </p>
              <div className="mt-4 flex flex-wrap gap-3">
                <Button onClick={() => reply(true)}>Use this account</Button>
                <Button variant="outline" onClick={() => reply(false)}>Cancel</Button>
              </div>
            </div>
          )}

          {confirming && (
            <div className="mt-5 rounded-md border border-destructive/40 bg-background p-4">
              <p className="text-sm text-muted-foreground">
                Restoring replaces all the workout data on this device with the data from your
                Drive backup. This cannot be undone. Your read and saved
                reports are combined with the ones in the backup.
              </p>
              {info?.files.length > 1 && (
                <label className="mt-3 block text-sm text-muted-foreground">
                  Backup to restore
                  <select
                    value={chosen}
                    onChange={e => setChosen(Number(e.target.value))}
                    className="mt-1 w-full rounded-md border border-border bg-secondary p-2 text-foreground"
                  >
                    {info.files.map((f, i) => (
                      <option key={f.id} value={i}>
                        {new Date(f.createdTime).toLocaleString()} ({Math.round(f.size / 1024)} KB)
                      </option>
                    ))}
                  </select>
                </label>
              )}
              <div className="mt-4 flex gap-3">
                <Button variant="destructive" onClick={handleRestore}>Replace my data</Button>
                <Button variant="outline" onClick={() => setConfirming(false)}>Cancel</Button>
              </div>
            </div>
          )}
        </div>

        {info?.account && (
          <SwitchAccount
            key={info.account.id}
            account={info.account}
            disabled={busy !== null}
            onOpen={() => { setConfirming(false); setBusy('switch') }}
            onClose={() => setBusy(null)}
            onSwitched={handleSwitched}
          />
        )}

        <Popup show={!!popup} onClose={() => setPopup('')}>
          <span className="text-sm text-foreground">{popup}</span>
        </Popup>
      </div>
    </Page>
  )
}
