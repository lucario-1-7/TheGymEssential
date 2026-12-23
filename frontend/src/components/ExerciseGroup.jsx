import { ChevronDown } from 'lucide-react'

// A base exercise row with its variations tucked underneath. The toggle sits below
// the row, not inside it, because the row itself can be a button.
// `note` flags something hidden in a collapsed group, such as "1 selected".
export default function ExerciseGroup({ exercise, row, count, expanded, onExpand, note, children }) {
  if (count === 0) return row

  return (
    <div>
      {row}
      <button
        onClick={() => onExpand(exercise.id, !expanded)}
        aria-expanded={expanded}
        className="flex min-h-10 w-full items-center gap-1.5 px-4 text-left text-xs font-medium text-muted-foreground hover:text-foreground"
      >
        <ChevronDown className={`h-4 w-4 shrink-0 transition-transform ${expanded ? 'rotate-180' : ''}`} />
        {count} {count === 1 ? 'variation' : 'variations'}
        <span className="sr-only"> of {exercise.name}</span>
        {!expanded && note && <span className="text-primary">{note}</span>}
      </button>
      {expanded && (
        <div className="ml-4 space-y-2 border-l border-border pb-1 pl-3">{children}</div>
      )}
    </div>
  )
}
