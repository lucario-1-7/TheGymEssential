import { useState } from 'react'
import { MODES, readMode, saveMode } from '../sampleFeed/index.js'
import { feedDb } from './feedDb.js'
import { refresh, useResearch } from './store.js'

const BUTTON = 'min-h-11 rounded-sm bg-primary/15 px-4 text-sm font-medium text-primary disabled:opacity-50'

const clearDownloads = () =>
  feedDb.transaction('rw', feedDb.tables, () => Promise.all(feedDb.tables.map(table => table.clear())))

export default function TestFeedControls() {
  const { reports, lastSync, sync } = useResearch()
  const [mode, setMode] = useState(readMode)
  const checking = sync === 'checking'

  const pick = (next) => {
    saveMode(next)
    setMode(next)
  }

  return (
    <section className="flex flex-col gap-3 rounded-lg border border-dashed border-border p-4 text-sm">
      <h2 className="text-base font-medium">Test feed</h2>
      <p className="text-muted-foreground">
        Only in test builds. Pick how the feed behaves, then tap Check now or close and open Research.
      </p>
      <fieldset>
        <legend className="sr-only">How the feed behaves</legend>
        {Object.entries(MODES).map(([value, label]) => (
          <label key={value} className="flex min-h-11 items-center gap-3">
            <input
              type="radio"
              name="test-feed"
              checked={mode === value}
              onChange={() => pick(value)}
              className="h-4 w-4 accent-primary"
            />
            {label}
          </label>
        ))}
      </fieldset>
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
        <dt className="text-muted-foreground">State</dt>
        <dd>{sync}</dd>
        <dt className="text-muted-foreground">Last good check</dt>
        <dd>{lastSync === null ? 'never' : new Date(lastSync).toLocaleString()}</dd>
        <dt className="text-muted-foreground">On this phone</dt>
        <dd>{reports.length} reports, {reports.filter(report => !report.read).length} unread</dd>
      </dl>
      <div className="flex flex-wrap gap-2">
        <button disabled={checking} onClick={() => refresh({ force: true })} className={BUTTON}>Check now</button>
        <button disabled={checking} onClick={clearDownloads} className={BUTTON}>Clear downloads</button>
      </div>
      <p className="text-muted-foreground">Clearing keeps what you have read and saved.</p>
    </section>
  )
}
