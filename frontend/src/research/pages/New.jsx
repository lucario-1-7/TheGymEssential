import { useCallback, useMemo, useRef, useState } from 'react'
import ListCards from '../components/ListCards'
import ListMessage from '../components/ListMessage'
import SyncNotice, { SyncTime, TryAgain } from '../components/SyncNotice'
import { PROBLEMS } from '../components/syncProblems.js'
import { markAllRead, useResearch } from '../feed/store.js'
import TestFeedPanel, { IS_SAMPLE_FEED } from '../feed/TestFeedPanel'
import { isRetracted } from '../labels.js'

export default function New() {
  const { ready, reports, lastSync, sync } = useResearch()
  const unread = useMemo(() => reports.filter(report => !report.read), [reports])
  // Read while the paper still stood, so the user may be training by it. Opening one again
  // shows the notice and takes it off this list.
  const retracted = useMemo(() => reports.filter(report => report.read && isRetracted(report) && !report.retraction_seen), [reports])

  // How the last check ended. It stays on screen while the next one runs, so nothing jumps.
  const [result, setResult] = useState(sync)
  if (sync !== 'checking' && sync !== result) setResult(sync)

  const heading = useRef(null)
  const focusHeading = useCallback(() => heading.current?.focus({ preventScroll: true }), [])
  // The button goes away with its report, so the focus moves to the heading.
  const mark = useCallback(marked => {
    markAllRead(marked)
    focusHeading()
  }, [focusHeading])
  const markOne = useCallback(report => mark([report]), [mark])
  const nothingYet = lastSync === null && reports.length === 0
  return (
    <div className="flex flex-col gap-5">
      {ready && !nothingYet && <SyncNotice problem={result} sync={sync} lastSync={lastSync} onFocusLost={focusHeading} />}
      <Announcement sync={sync} />
      <div className="flex items-baseline justify-between gap-3">
        <h1 ref={heading} tabIndex={-1} className="text-2xl font-medium outline-none">New</h1>
        {ready && !nothingYet && <SyncTime sync={sync} lastSync={lastSync} />}
      </div>
      {retracted.length > 0 && (
        <section aria-labelledby="retracted" className="flex flex-col gap-3 border-b border-border pb-6">
          <div>
            <h2 id="retracted" className="text-[1.0625rem] font-semibold text-destructive">Recently retracted</h2>
            <p className={TEXT}>
              {retracted.length === 1
                ? 'You read this report before its paper was withdrawn. Open it to see what changed.'
                : 'You read these reports before their papers were withdrawn. Open them to see what changed.'}
            </p>
          </div>
          <ListCards reports={retracted} />
        </section>
      )}
      {unread.length > 1 && (
        <div className="-my-3 flex items-center justify-between gap-3 text-[0.8125rem]">
          <span className="text-muted-foreground">{unread.length} unread</span>
          <button
            onClick={() => mark(unread)}
            className="-mr-3 min-h-11 rounded-lg px-3 font-medium text-primary outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
          >
            Mark all as read
          </button>
        </div>
      )}
      {unread.length > 0
        ? <ListCards reports={unread} onMarkRead={markOne} />
        : ready && (nothingYet ? <FirstDownload result={result} sync={sync} onFocusLost={focusHeading} /> : <CaughtUp empty={reports.length === 0} />)}
      {IS_SAMPLE_FEED && <TestFeedPanel />}
    </div>
  )
}

// What screen readers say about a check. Always on the page, because they often skip a message
// that arrives together with its element.
function Announcement({ sync }) {
  const [checked, setChecked] = useState(false)
  if (sync === 'checking' && !checked) setChecked(true)
  const text = sync === 'checking' ? 'Checking for new reports' : PROBLEMS[sync] ?? 'Reports are up to date'
  return <p role="status" className="sr-only">{checked && text}</p>
}

const TEXT = 'text-[0.9375rem] leading-[1.47] text-muted-foreground'

function CaughtUp({ empty }) {
  return empty ? (
    <ListMessage title="No reports yet">
      <p className={TEXT}>New reports arrive each morning.</p>
    </ListMessage>
  ) : (
    <ListMessage title="You're all caught up">
      <p className={TEXT}>New reports arrive each morning. Everything you've read is in Old.</p>
    </ListMessage>
  )
}

// No check has ever worked on this phone, so there is nothing to show.
const NOTHING_YET = {
  offline: ["You're offline", 'Connect to the internet to get your first reports. After that you can read them offline too.'],
  failed: ["Couldn't get the reports", 'Something went wrong while downloading them. Your workouts are not affected.'],
  app_update_needed: ['Update the app to get reports', 'This version is too old to read them. Your workouts are not affected.'],
}

function FirstDownload({ result, sync, onFocusLost }) {
  if (!NOTHING_YET[result]) {
    return <p className={`loading-in px-6 pt-24 text-center ${TEXT}`}>Getting your first reports...</p>
  }
  const [title, text] = NOTHING_YET[result]
  return (
    <ListMessage title={title}>
      <p className={TEXT}>{text}</p>
      {result !== 'app_update_needed' && <TryAgain sync={sync} onFocusLost={onFocusLost} />}
    </ListMessage>
  )
}
