import { useMemo, useState } from 'react'
import ListCards from '../components/ListCards'
import { useResearch } from '../feed/store.js'

const lastSavedFirst = (a, b) => (b.saved_changed ?? '').localeCompare(a.saved_changed ?? '')

export default function Saved() {
  const { ready, reports } = useResearch()

  // The order is fixed while the page is open, and a report that is unsaved here keeps its
  // place until then, so a slip on the bookmark is undone with a second tap.
  const [order, setOrder] = useState([])
  const added = reports.filter(report => report.saved && !order.includes(report.id)).sort(lastSavedFirst)
  if (added.length > 0) setOrder([...added.map(report => report.id), ...order])

  const listed = useMemo(() => {
    const byId = new Map(reports.map(report => [report.id, report]))
    return order.map(id => byId.get(id)).filter(Boolean)
  }, [reports, order])

  return (
    <div className="flex flex-col gap-5">
      <h1 tabIndex={-1} className="text-2xl font-medium outline-none">Saved</h1>
      {listed.length > 0 ? <ListCards reports={listed} inSaved /> : ready && (
        <p className="px-6 pt-[72px] text-center text-[0.9375rem] leading-[1.47] text-muted-foreground">
          Nothing saved yet. Tap the bookmark on a report to keep it here.
        </p>
      )}
    </div>
  )
}
