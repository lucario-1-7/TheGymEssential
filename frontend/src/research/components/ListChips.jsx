import { categoryLabel } from '../labels.js'

// The buttons are 44px tall for the finger, the chips drawn inside them 36px.
export default function ListChips({ categories, selected, onSelect }) {
  return (
    <div role="group" aria-label="Category" className="-mb-1 -mt-2.5 flex flex-wrap gap-x-1.5">
      {[null, ...categories].map(category => (
        <button
          key={category ?? 'all'}
          aria-pressed={category === selected}
          onClick={() => onSelect(category)}
          className="group flex min-h-11 min-w-11 items-center text-sm outline-none"
        >
          <span
            className={`flex min-h-9 w-full items-center justify-center rounded-sm px-3 group-focus-visible:ring-2 group-focus-visible:ring-ring ${
              category === selected ? 'bg-primary/15 text-foreground' : 'bg-card text-muted-foreground'
            }`}
          >
            {category ? categoryLabel(category) : 'All'}
          </span>
        </button>
      ))}
    </div>
  )
}
