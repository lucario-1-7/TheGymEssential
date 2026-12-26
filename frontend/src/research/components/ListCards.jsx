import { useDeferredValue } from 'react'
import { useOpenReport } from '../../lib/researchMode.js'
import ReportCard from './ReportCard'

// The cards on New and Saved. A screenful is drawn first and the rest right after, so a long
// list doesn't hold up the page. (useFirstRows only works inside PageStack.)
export default function ListCards({ reports, inSaved = false, onMarkRead }) {
  const drawAll = useDeferredValue(true, false)
  const shown = drawAll ? reports : reports.slice(0, 8)
  const openReport = useOpenReport()
  return (
    <ul className="flex flex-col gap-5">
      {shown.map(report => <ReportCard key={report.id} report={report} inSaved={inSaved} onOpen={openReport} onMarkRead={onMarkRead} />)}
    </ul>
  )
}
