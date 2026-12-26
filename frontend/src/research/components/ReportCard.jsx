import { memo, useId } from 'react'
import { Bookmark, Check } from 'lucide-react'
import { setSaved } from '../feed/store.js'
import { basisLabel, isCorrected, isRetracted, metaLine, ratingLabel } from '../labels.js'

function Badge({ className = 'bg-foreground/10', children }) {
  return <span className={`rounded-[6px] px-[9px] py-1 ${className}`}>{children}</span>
}

// A report on New and Saved. The headline's button covers the card, so a tap anywhere opens it,
// except on the bookmark and "Mark as read", which sit on top. Memoized because there can be a thousand.
export default memo(function ReportCard({ report, inSaved, onOpen, onMarkRead }) {
  const { id, read, saved, analysis } = report
  const headlineId = useId()
  const retracted = isRetracted(report)
  const removed = inSaved && !saved
  const quiet = retracted || removed ? 'text-muted-foreground' : ''
  return (
    <li className="lazy-row relative flex flex-col gap-2.5 rounded-lg bg-card ring-1 ring-foreground/10 px-4 pb-4 pt-3.5 [overflow-wrap:anywhere]">
      <div className="flex items-center justify-between gap-2">
        <span className="min-w-0 text-[0.8125rem] text-muted-foreground">{metaLine(report)}</span>
        <button
          onClick={() => setSaved(id, !saved)}
          aria-label={saved ? 'Remove from saved' : 'Save report'}
          aria-describedby={headlineId}
          className="relative z-10 -my-2.5 -mr-3 flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-primary outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        >
          <Bookmark className="h-5 w-5" fill={saved ? 'currentColor' : 'none'} />
        </button>
      </div>
      <h2 id={headlineId} className={`text-[1.0625rem] font-medium leading-[1.35] ${quiet}`}>
        <button
          onClick={() => onOpen(id)}
          className="w-full text-left outline-none after:absolute after:inset-0 after:rounded-lg focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-ring"
        >
          {analysis.headline}
        </button>
      </h2>
      {retracted
        ? <p className="text-sm text-destructive">Retracted. Do not rely on its results.</p>
        : analysis.card_line && <p className={`text-sm ${quiet || 'text-foreground/80'}`}>{analysis.card_line}</p>}
      <div className="flex flex-wrap items-center gap-2 text-[0.8125rem]">
        <Badge className={retracted ? 'bg-destructive/15 text-destructive' : undefined}>{ratingLabel(report)}</Badge>
        {isCorrected(report) && <Badge>Corrected</Badge>}
        {!inSaved && <Badge className="bg-slate-badge">{basisLabel(report)}</Badge>}
        {removed && <Badge className="bg-secondary text-foreground/80">Removed</Badge>}
        {inSaved && saved && !read && <Badge className="bg-secondary text-foreground/80">Not read yet</Badge>}
        {onMarkRead && (
          <button
            onClick={() => onMarkRead(report)}
            aria-describedby={headlineId}
            className="relative z-10 -my-2.5 -mr-3 ml-auto flex min-h-11 items-center gap-1.5 rounded-lg px-3 font-medium text-primary outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
          >
            <Check className="h-4 w-4" aria-hidden="true" />
            Mark as read
          </button>
        )}
      </div>
    </li>
  )
})
