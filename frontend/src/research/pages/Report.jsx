import { useEffect } from 'react'
import { ArrowLeft, Bookmark } from 'lucide-react'
import { Loading } from '@/components/Page'
import { tapLight } from '@/lib/haptics'
import { useCloseReport } from '@/lib/researchMode'
import EvidenceWeight from '../components/EvidenceWeight'
import ExistingResearch from '../components/ExistingResearch'
import PaperFindings from '../components/PaperFindings'
import Takeaway from '../components/Takeaway'
import { paperDate } from '../components/paperDate'
import { markRead, setSaved, useResearch } from '../feed/store'
import { basisLabel, categoryLabel, doiUrl, isCorrected, isRetracted, metaLine, pubmedUrl } from '../labels'

const SOURCE = { abstract: "the paper's abstract", metadata: "the paper's details on PubMed" }
const topButton = 'flex min-h-11 items-center gap-1.5 text-[0.9375rem]'

export default function Report({ id }) {
  const { ready, reports } = useResearch()
  const close = useCloseReport()
  const report = reports.find(r => r.id === id)

  return (
    <article className="mx-auto flex w-full max-w-2xl flex-col gap-5 [overflow-wrap:anywhere]">
      <div className="flex items-center justify-between">
        <button type="button" onClick={close} className={`${topButton} text-foreground/80`}>
          <ArrowLeft aria-hidden className="h-[1.125rem] w-[1.125rem]" />
          Back
        </button>
        {report && <SaveButton report={report} />}
      </div>
      {report ? <Content report={report} /> : ready ? <NotHere /> : <Loading />}
    </article>
  )
}

function SaveButton({ report: { id, saved } }) {
  return (
    <button
      type="button"
      aria-pressed={saved}
      onClick={() => {
        tapLight()
        setSaved(id, !saved)
      }}
      className={`${topButton} text-primary`}
    >
      <Bookmark aria-hidden className="h-[1.125rem] w-[1.125rem]" fill={saved ? 'currentColor' : 'none'} />
      {saved ? 'Saved' : 'Save'}
    </button>
  )
}

function NotHere() {
  return (
    <div className="flex flex-col gap-2 pt-16 text-center">
      <h1 className="text-lg font-medium">This report isn't on your phone</h1>
      <p className="text-[0.9375rem]/[1.375rem] text-muted-foreground">
        Go back and open New while you're online to get the latest reports.
      </p>
    </div>
  )
}

function Content({ report }) {
  const { id, analysis, made_by } = report
  const retracted = isRetracted(report)
  // Once per opening, whatever the store says next, and again if the paper is retracted
  // meanwhile. If it can't be written down, the report simply stays in New.
  useEffect(() => {
    markRead(id, retracted).catch(() => {})
  }, [id, retracted])

  const meta = metaLine(report)
  const doi = doiUrl(report)
  return (
    <>
      <StatusNotice report={report} />

      <header className="flex flex-col gap-3">
        {meta && <p className="text-sm text-muted-foreground">{meta}</p>}
        <h1 className="text-[1.8125rem]/[2.1875rem] font-medium">
          {/* The headline was written before anybody knew. It is the largest text here, so it has to say it too. */}
          {retracted && !/^retracted\b/i.test(analysis.headline) && <span className="text-destructive">Retracted: </span>}
          {analysis.headline}
        </h1>
        <ul className="flex flex-wrap gap-2 text-[0.8125rem]">
          {[basisLabel(report), ...report.categories.map(categoryLabel)].map(label => (
            <li key={label} className="rounded-[6px] bg-slate-badge px-[0.5625rem] py-1">{label}</li>
          ))}
        </ul>
        <div className="flex flex-wrap gap-x-5 text-[0.9375rem]">
          <PaperLink href={pubmedUrl(report)}>Open on PubMed</PaperLink>
          {doi && <PaperLink href={doi}>DOI</PaperLink>}
        </div>
        <p className={`text-lg/7 ${retracted ? 'text-muted-foreground' : ''}`}>{analysis.summary}</p>
      </header>

      <PaperFindings report={report} />
      <ExistingResearch report={report} />
      <EvidenceWeight report={report} />
      <Takeaway report={report} />

      <footer className="flex flex-col gap-1 text-sm text-muted-foreground">
        <p>
          {made_by.model ? `This summary was written by AI from ${SOURCE[report.basis] ?? 'the paper'}. ` : 'This is a summary, not the paper itself. '}
          Check the paper before you rely on it.
        </p>
        <p>Paper details: Courtesy of the U.S. National Library of Medicine.</p>
      </footer>
    </>
  )
}

// A plain link is enough. In the Android app Capacitor hands every address outside the app to
// the phone's browser.
function PaperLink({ href, children }) {
  return (
    <a href={href} target="_blank" rel="noreferrer" className="flex min-h-11 min-w-11 items-center text-primary underline underline-offset-4">
      {children}
    </a>
  )
}

function StatusNotice({ report }) {
  const retracted = isRetracted(report)
  if (!retracted && !isCorrected(report)) return null
  const { changed, note } = report.status
  return (
    <section
      className={`flex flex-col gap-1 rounded-xl p-4 ${
        retracted ? 'border-2 border-destructive bg-destructive/15' : 'bg-secondary ring-1 ring-foreground/10'
      }`}
    >
      <h2 className={`text-[1.0625rem] font-semibold ${retracted ? 'text-destructive' : ''}`}>
        {retracted ? 'This paper was retracted' : 'This paper was corrected'}
      </h2>
      {note && <p>{note}</p>}
      {changed && <p className="text-sm text-foreground/80">{paperDate(changed)}</p>}
    </section>
  )
}
