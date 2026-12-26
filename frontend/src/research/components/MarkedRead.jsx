import Popup from '@/components/Popup'
import { hideMarked, undoMarked, useResearch } from '../feed/store'

// Offers to take back a "Mark as read", because the report is gone from New at once. The key
// starts the time again when another one is marked.
export default function MarkedRead() {
  const { marked } = useResearch()
  const count = marked?.ids.length
  return (
    <Popup key={marked?.at} show={!!marked} onClose={hideMarked}>
      <span role="status" className="text-sm">{count === 1 ? 'Moved to Old' : `${count} reports moved to Old`}</span>
      <button
        onClick={undoMarked}
        className="-my-2.5 -mr-3 min-h-11 rounded-lg px-3 text-sm font-medium text-primary outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      >
        Undo
      </button>
    </Popup>
  )
}
