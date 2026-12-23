import { Search, X } from 'lucide-react'

export default function SearchBox({ value, onChange, label = 'Search exercises' }) {
  return (
    <div className="relative">
      <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
      <input
        type="text"
        enterKeyHint="search"
        placeholder={`${label}...`}
        aria-label={label}
        value={value}
        onChange={e => onChange(e.target.value)}
        onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur() }}
        className="h-11 w-full rounded-lg border border-border bg-secondary pl-9 pr-10 text-base outline-none placeholder:text-muted-foreground focus-visible:border-ring"
      />
      {value && (
        <button
          onClick={() => onChange('')}
          aria-label="Clear search"
          className="absolute right-1 top-1/2 -translate-y-1/2 p-2 text-muted-foreground hover:text-foreground"
        >
          <X className="h-4 w-4" />
        </button>
      )}
    </div>
  )
}
