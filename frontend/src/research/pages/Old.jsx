import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react'
import SearchBox from '../../components/SearchBox'
import ListChips from '../components/ListChips'
import ListMessage from '../components/ListMessage'
import ListRow from '../components/ListRow'
import { useResearch } from '../feed/store.js'
import { categoriesIn, searchReports } from '../searchReports.js'

export default function Old() {
  const { ready, reports } = useResearch()
  const read = useMemo(() => reports.filter(report => report.read), [reports])
  return (
    <div className="flex flex-col gap-5">
      <h1 tabIndex={-1} className="text-2xl font-medium outline-none">Old</h1>
      {read.length > 0 ? <Archive reports={read} /> : ready && (
        <ListMessage title="Nothing here yet">
          <p className="text-[0.9375rem] leading-[1.47] text-muted-foreground">Reports move here from New once you open them or mark them as read.</p>
        </ListMessage>
      )}
    </div>
  )
}

function Archive({ reports }) {
  const [search, setSearch] = useState('')
  const [picked, setPicked] = useState(null)
  const [expanded, setExpanded] = useState(null)
  const list = useRef(null)

  const categories = useMemo(() => categoriesIn(reports), [reports])
  const category = categories.includes(picked) ? picked : null // an update can take a category away
  const results = useMemo(() => searchReports(reports, search, category), [reports, search, category])
  // Each new search draws a screenful at once and the rest right after, so neither typing nor
  // opening the page waits for a year of rows. (useFirstRows only works inside PageStack.)
  const query = `${category} ${search}`
  const settled = useDeferredValue(query, null) === query
  const shown = settled ? results : results.slice(0, 12)

  const toggle = useCallback(id => setExpanded(current => (current === id ? null : id)), [])
  // Opening a row closes the last one, which can pull the new one off the screen.
  useEffect(() => {
    if (expanded) list.current?.querySelector('[aria-expanded="true"]')?.closest('li').scrollIntoView({ block: 'nearest' })
  }, [expanded])

  // The button goes away, so the focus moves to the list it brings back.
  function clear() {
    setSearch('')
    setPicked(null)
    list.current.focus({ preventScroll: true })
  }

  return (
    <>
      <SearchBox value={search} onChange={setSearch} label="Search reports" />
      <ListChips categories={categories} selected={category} onSelect={setPicked} />
      <div className="overflow-hidden rounded-lg bg-card ring-1 ring-foreground/10">
        <ul ref={list} tabIndex={-1} aria-label="Reports" className="outline-none">
          {shown.map(report => (
            <ListRow key={report.id} report={report} expanded={report.id === expanded} onToggle={toggle} />
          ))}
        </ul>
        {results.length === 0 && (
          <div className="flex flex-col items-start px-4 pb-2 pt-6 text-[0.9375rem]">
            <p role="status" className="text-muted-foreground">No reports match.</p>
            <button onClick={clear} className="min-h-11 font-medium text-primary">
              Clear search and filter
            </button>
          </div>
        )}
      </div>
    </>
  )
}
