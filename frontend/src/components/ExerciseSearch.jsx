import { memo, useCallback, useEffect, useRef, useState } from 'react'
import { ArrowLeft, Check } from 'lucide-react'
import { get } from '../api/index.js'
import { useExerciseFilter } from '../lib/exerciseFilter.js'
import { useExerciseList } from '../lib/exerciseGroups.js'
import ExerciseDetails from './ExerciseDetails'
import { ActiveFilter, FilterButton, FilterSheet } from './ExerciseFilter'
import ExerciseGroup from './ExerciseGroup'
import SearchBox from './SearchBox'

// Full-screen exercise search for the program builder. Tap to select any number of
// exercises, then add them all at once. It covers the builder rather than replacing
// it, so the unsaved program underneath keeps its state and scroll position.
export default function ExerciseSearch({ dayName, exercises, addedIds, onAdd, onBack }) {
  const [muscleGroups, setMuscleGroups] = useState([])
  const [showFilterSheet, setShowFilterSheet] = useState(false)
  const [selectedIds, setSelectedIds] = useState([]) // in the order they were tapped
  const listRef = useRef(null)
  const exerciseFilter = useExerciseFilter()
  const { matches, clearFilters } = exerciseFilter
  const { search, setSearch, results, groups, isExpanded, setExpanded } = useExerciseList(exercises, matches)

  useEffect(() => {
    get('/exercises/muscle-groups').then(setMuscleGroups)
  }, [])

  // Show the top of the new results, not wherever the old list was scrolled to.
  useEffect(() => {
    listRef.current?.scrollTo(0, 0)
  }, [matches, search])

  const toggle = useCallback(id => {
    setSelectedIds(prev => prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id])
  }, [])

  function handleAdd() {
    const byId = new Map(exercises.map(ex => [ex.id, ex]))
    onAdd(selectedIds.map(id => byId.get(id)))
  }

  const option = ex => (
    <ExerciseOption
      key={ex.id}
      exercise={ex}
      selected={selectedIds.includes(ex.id)}
      added={addedIds.has(ex.id)}
      onToggle={toggle}
    />
  )

  // Says what a collapsed group is hiding, such as "1 selected, 2 added".
  function pickedNote(variations) {
    const selected = variations.filter(ex => selectedIds.includes(ex.id)).length
    const added = variations.filter(ex => addedIds.has(ex.id)).length
    return [selected && `${selected} selected`, added && `${added} added`].filter(Boolean).join(', ')
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Add to ${dayName}`}
      className="fixed inset-0 z-50 flex flex-col bg-background md:left-60"
      style={{ paddingTop: 'env(safe-area-inset-top)' }}
    >
      <div className="space-y-3 border-b border-border p-4 md:px-8">
        <div className="flex items-center gap-2">
          <button
            onClick={onBack}
            aria-label="Back to program"
            className="-ml-2 rounded-lg p-2 text-muted-foreground hover:text-foreground"
          >
            <ArrowLeft className="h-5 w-5" />
          </button>
          <h2 className="flex-1 text-xl font-medium">Add to {dayName}</h2>
          <FilterButton filter={exerciseFilter} onClick={() => setShowFilterSheet(true)} />
        </div>

        <SearchBox value={search} onChange={setSearch} />
        <ActiveFilter filter={exerciseFilter} />
      </div>

      <div ref={listRef} className="flex-1 space-y-2 overflow-y-auto overscroll-contain p-4 md:px-8">
        {groups.map(({ exercise, variations }) => (
          <ExerciseGroup
            key={exercise.id}
            exercise={exercise}
            row={option(exercise)}
            count={variations.length}
            expanded={isExpanded(exercise.id)}
            onExpand={setExpanded}
            note={pickedNote(variations)}
          >
            {variations.map(option)}
          </ExerciseGroup>
        ))}
        {results.length === 0 && (
          <div className="rounded-lg border border-border/60 bg-secondary/30 p-6 text-center">
            <p className="text-sm text-muted-foreground">No exercises found.</p>
            {(search || exerciseFilter.hasActiveFilter) && (
              <button
                onClick={() => { setSearch(''); clearFilters() }}
                className="mt-3 inline-flex items-center rounded-full border border-border bg-secondary/80 px-4 py-1.5 text-xs font-medium text-foreground hover:bg-secondary"
              >
                Clear search and filters
              </button>
            )}
          </div>
        )}
      </div>

      {selectedIds.length > 0 && (
        <div
          className="border-t border-border bg-card p-4 md:px-8"
          style={{ paddingBottom: 'calc(env(safe-area-inset-bottom) + 1rem)' }}
        >
          <button
            onClick={handleAdd}
            className="w-full rounded-full bg-primary py-3 text-sm font-semibold text-primary-foreground transition-all hover:bg-primary/90"
          >
            Add {selectedIds.length} {selectedIds.length === 1 ? 'exercise' : 'exercises'}
          </button>
        </div>
      )}

      {showFilterSheet && (
        <FilterSheet
          filter={exerciseFilter}
          muscleGroups={muscleGroups}
          count={results.length}
          onClose={() => setShowFilterSheet(false)}
        />
      )}
    </div>
  )
}

// Memoized so tapping one exercise does not re-render the other 800+.
const ExerciseOption = memo(function ExerciseOption({ exercise, selected, added, onToggle }) {
  return (
    <button
      onClick={() => onToggle(exercise.id)}
      aria-pressed={selected}
      className={`flex w-full items-center justify-between gap-3 rounded-lg border px-4 py-3 text-left transition-colors ${
        selected ? 'border-primary bg-primary/10' : 'border-border bg-card'
      }`}
    >
      <ExerciseDetails exercise={exercise} />
      {selected ? (
        <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground">
          <Check className="h-4 w-4" />
        </span>
      ) : added && (
        <span className="shrink-0 text-xs text-muted-foreground">Added</span>
      )}
    </button>
  )
})
