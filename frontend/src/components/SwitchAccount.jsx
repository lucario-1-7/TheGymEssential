import { useEffect, useRef, useState } from 'react'
import { backupBeforeSwitch, chooseAccount } from '../lib/driveBackup'
import { Button } from './ui/button'

const TEXT = 'text-sm text-muted-foreground'

const messageFor = (error) => {
  if (error instanceof TypeError) return "Couldn't reach Google. Check your connection and try again."
  if (['popup_closed', 'access_denied'].includes(error.message)) return 'The sign-in was not finished.'
  if (error.message === 'popup_failed_to_open') return 'The browser blocked the sign-in window. Try again.'
  if (/^Token request failed: 4/.test(error.message)) return 'Google signed you out. Close this page and open it again to sign in.'
  return error.message
}

// The Google account in use, and the way to another one. The phone's data is always backed up
// to the current account first, and nothing on the phone changes until the last button.
// step: 'closed', 'backup' (asks for the backup), 'choose' (backed up, picking an account),
//       'data' (picked, asks what to do with the data)
export default function SwitchAccount({ account, disabled, onOpen, onClose, onSwitched }) {
  const [step, setStep] = useState('closed')
  const [working, setWorking] = useState('') // what it is doing right now, or empty
  const [error, setError] = useState('')
  const [backedUp, setBackedUp] = useState(false)
  const [next, setNext] = useState(null) // the account that was picked, see chooseAccount()
  // Goes up when the user cancels, so an answer that comes later is ignored.
  const attempt = useRef(0)
  useEffect(() => () => { attempt.current++ }, [])

  function open() {
    setError('')
    setStep('backup')
    onOpen()
  }

  function cancel() {
    attempt.current++
    setWorking('')
    setNext(null)
    setStep('closed')
    onClose()
  }

  async function run(label, work) {
    const own = ++attempt.current
    setError('')
    setWorking(label)
    try {
      await work(() => attempt.current === own)
    } catch (e) {
      if (attempt.current === own) setError(messageFor(e))
    } finally {
      if (attempt.current === own) setWorking('')
    }
  }

  const backUp = () => run('Backing up...', async (current) => {
    const saved = await backupBeforeSwitch(account)
    if (!current()) return
    setBackedUp(saved)
    setStep('choose')
    await pick(current, saved)
  })

  const choose = () => run('Waiting for Google...', (current) => pick(current, backedUp))

  async function pick(current, saved) {
    setWorking('Waiting for Google...')
    const picked = await chooseAccount(account, saved)
    if (!current()) return
    if (!saved && !picked.latest) return finish(picked, picked.move) // no data on either side
    setNext(picked)
    setStep('data')
  }

  async function finish(picked, change) {
    await change()
    onSwitched(picked)
  }
  const use = (change) => run('Switching...', () => finish(next, change))

  const saving = working === 'Switching...'

  return (
    <div className="mt-4 rounded-xl border border-border bg-card p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <p className={TEXT}>Google account</p>
          <p className="break-all text-sm">{account.email}</p>
        </div>
        {step === 'closed' && (
          <Button variant="outline" onClick={open} disabled={disabled}>Switch account</Button>
        )}
      </div>

      {step !== 'closed' && (
        <div className="mt-4 border-t border-border pt-4">
          {step === 'backup' && (
            <p className={TEXT}>
              The data on this device is backed up to {account.email} first. Then you pick
              another account.
            </p>
          )}
          {step === 'choose' && (
            <p className={TEXT}>
              {backedUp ? `Backed up to ${account.email}.` : 'There was nothing to back up yet.'}{' '}
              Now pick the account to switch to.
            </p>
          )}
          {step === 'data' && (next.latest ? (
            <p className={TEXT}>
              {next.account.email} has a backup from {new Date(next.latest.createdTime).toLocaleString()}.
              Loading it replaces the data on this device.
              {backedUp && ` Your current data stays safe in ${account.email}.`}
            </p>
          ) : (
            <p className={TEXT}>
              {next.account.email} has no backup yet. Take the data on this device along, or
              start empty? Either way, your backup stays in {account.email}.
            </p>
          ))}

          {error && <p role="alert" className="mt-3 text-sm text-destructive">{error}</p>}

          <div className="mt-4 flex flex-wrap gap-3">
            {step === 'backup' && (
              <Button onClick={backUp} disabled={!!working}>{working || 'Back up and continue'}</Button>
            )}
            {step === 'choose' && (
              <Button onClick={choose} disabled={!!working}>{working || 'Choose account'}</Button>
            )}
            {step === 'data' && next.latest && (
              <Button onClick={() => use(next.load)} disabled={!!working}>{working || 'Load its data'}</Button>
            )}
            {step === 'data' && !next.latest && (
              <>
                <Button onClick={() => use(next.move)} disabled={!!working}>{working || 'Take my data along'}</Button>
                <Button variant="outline" onClick={() => use(next.empty)} disabled={!!working}>Start empty</Button>
              </>
            )}
            {/* Stays usable while waiting for Google, because closing that window tells the app nothing. */}
            <Button variant="outline" onClick={cancel} disabled={saving}>Cancel</Button>
          </div>
        </div>
      )}
    </div>
  )
}
