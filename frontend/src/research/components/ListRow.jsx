import { memo } from 'react'
import { ChevronDown } from 'lucide-react'
import { useOpenReport } from '../../lib/researchMode.js'
import { isCorrected, isRetracted, ratingLabel } from '../labels.js'
import { dayLabel } from './ListDates.js'

// A report on Old, which opens to its short summary. Memoized because there can be a thousand.
export default memo(function ListRow({ report, expanded, onToggle }) {
  const retracted = isRetracted(report)
  const design = report.reported.design?.short
  return (
    // The scroll margins keep an opened row clear of the tab bar.
    <li className="lazy-row scroll-mb-28 scroll-mt-4 border-b border-border last:border-b-0 [overflow-wrap:anywhere]">
      <h2>
        <button
          onClick={() => onToggle(report.id)}
          aria-expanded={expanded}
          className="flex w-full items-start gap-3 px-4 py-3.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        >
          <span className="flex min-w-0 flex-1 flex-col gap-1.5">
            <span className={`font-medium leading-snug ${retracted ? 'text-muted-foreground' : ''}`}>{report.analysis.headline}</span>
            <span className="text-[0.8125rem] text-muted-foreground">
              <span className="capitalize">{dayLabel(new Date(`${report.added}T00:00`))}</span>
              {design && ` · ${design}`}
              {' · '}
              <strong className={retracted ? 'font-semibold text-destructive' : 'font-medium'}>{ratingLabel(report)}</strong>
              {isCorrected(report) && ' · Corrected'}
            </span>
          </span>
          <ChevronDown
            className={`mt-0.5 h-5 w-5 shrink-0 text-muted-foreground transition-transform duration-200 motion-reduce:transition-none ${expanded ? 'rotate-180' : ''}`}
          />
        </button>
      </h2>
      {expanded && <Summary report={report} />}
    </li>
  )
})

function Summary({ report }) {
  const openReport = useOpenReport()
  const { summary, card_line } = report.analysis
  const text = isRetracted(report)
    ? 'This paper was retracted after it was published. Do not rely on its results. The report stays here, marked as retracted.'
    : summary || card_line
  return (
    <div className="flex flex-col items-start gap-3 px-4 pb-4">
      {text && <p className="text-[0.9375rem] leading-[1.47]">{text}</p>}
      <button
        onClick={() => openReport(report.id)}
        className="min-h-11 rounded-sm bg-primary/15 px-4 text-sm font-medium text-primary outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        Open full report
      </button>
    </div>
  )
}
