import { useLayoutEffect, useRef } from 'react'
import { refresh } from '../feed/store.js'
import { dayLabel, timeLabel } from './ListDates.js'
import { PROBLEMS } from './syncProblems.js'

// Beside the heading. The same line says when a check is running, so nothing moves.
export function SyncTime({ sync, lastSync }) {
  if (sync !== 'checking' && lastSync === null) return null
  const day = dayLabel(new Date(lastSync))
  return (
    <span className="text-right text-[0.8125rem] text-muted-foreground">
      {sync === 'checking'
        ? 'Checking for new reports'
        : `Updated ${day === 'today' ? '' : `${day}, `}${timeLabel(lastSync)}`}
    </span>
  )
}

// onFocusLost: called when a check works and this button goes away while it has the focus.
// aria-disabled, because a button that is really disabled loses the focus too.
export function TryAgain({ sync, onFocusLost }) {
  const checking = sync === 'checking'
  const button = useRef(null)
  useLayoutEffect(() => {
    const own = button.current
    return () => { if (document.activeElement === own) onFocusLost() }
  }, [onFocusLost])
  return (
    <button
      ref={button}
      onClick={() => { if (!checking) refresh({ force: true }) }}
      aria-disabled={checking}
      className="min-h-11 shrink-0 text-sm font-medium text-primary aria-disabled:text-muted-foreground"
    >
      {checking ? 'Checking...' : 'Try again'}
    </button>
  )
}

// Above the heading when the last check didn't work and there are reports to show anyway.
export default function SyncNotice({ problem, sync, lastSync, onFocusLost }) {
  if (!PROBLEMS[problem]) return null
  const saved = lastSync === null
    ? 'Showing the reports already on this phone.'
    : `Showing reports from ${dayLabel(new Date(lastSync))}, ${timeLabel(lastSync)}.`
  return (
    <div className="flex flex-wrap items-center gap-x-3 rounded-[10px] bg-secondary px-3.5 py-3">
      <p className="flex-1 basis-44 text-sm">{PROBLEMS[problem]} {saved}</p>
      {problem !== 'app_update_needed' && <div className="-my-1"><TryAgain sync={sync} onFocusLost={onFocusLost} /></div>}
    </div>
  )
}
