import { useState } from 'react'
import { parseDate } from '../local/analytics.js'

const shortDay = (date) => parseDate(date).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })

// One column per week, the current one last. Tapping a column shows its number above. Made of
// plain elements, because the chart library is too heavy for Home.
export default function WeeklySets({ weeks }) {
  const [picked, setPicked] = useState(null)
  const max = Math.max(...weeks.map(week => week.sets), 1)
  const current = weeks.at(-1)
  const shown = weeks.find(week => week.start === picked) ?? current
  const name = week => (week === current ? 'this week' : `in the week of ${shortDay(week.start)}`)
  const amount = week => `${week.sets} ${week.sets === 1 ? 'set' : 'sets'}`
  return (
    <div>
      <p aria-live="polite" className="mb-4">
        <span className="text-2xl font-medium">{shown.sets}</span>
        <span className="ml-1.5 text-sm text-muted-foreground">{shown.sets === 1 ? 'set' : 'sets'} {name(shown)}</span>
      </p>
      <div className="flex gap-0.5 border-b border-border">
        {weeks.map(week => (
          <button
            key={week.start}
            onClick={() => setPicked(week.start)}
            aria-pressed={week === shown}
            aria-label={`${amount(week)} ${name(week)}`}
            className="flex h-28 flex-1 items-end justify-center overflow-hidden rounded-t outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
          >
            {week.sets > 0 && (
              <span
                className={`grow-column w-6 max-w-[80%] rounded-t transition-colors ${week === shown ? 'bg-primary' : 'bg-primary/35'}`}
                style={{ height: `${Math.max((week.sets / max) * 100, 3)}%` }}
              />
            )}
          </button>
        ))}
      </div>
      <div className="mt-2 flex justify-between text-[11px] text-muted-foreground">
        <span>{shortDay(weeks[0].start)}</span>
        <span>This week</span>
      </div>
    </div>
  )
}
