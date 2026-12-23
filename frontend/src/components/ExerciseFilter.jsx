import { SlidersHorizontal, X } from 'lucide-react'
import { JOINT_ACTION_TAXONOMY, JOINTS } from '../constants/jointActions.js'

// Every component here takes the object returned by useExerciseFilter() as `filter`.

// Quick filters shown as chips in the sheet, alongside every muscle group.
const CATEGORIES = ['push', 'pull', 'upper', 'legs', 'hinge']

const chipClass = (active) =>
  `rounded-full border px-3 py-1 text-xs capitalize transition-colors ${
    active
      ? 'border-primary bg-primary text-primary-foreground'
      : 'border-border bg-transparent text-muted-foreground hover:border-primary/40'
  }`

export function FilterButton({ filter: { hasActiveFilter }, onClick }) {
  return (
    <button
      onClick={onClick}
      className={`flex items-center gap-1.5 rounded-full border px-4 py-2 text-xs font-medium transition-all ${
        hasActiveFilter
          ? 'border-primary/50 bg-primary/15 text-primary'
          : 'border-border/80 bg-secondary/80 text-foreground hover:bg-secondary'
      }`}
    >
      <SlidersHorizontal className="h-3.5 w-3.5" />
      Filter
      {hasActiveFilter && (
        <span className="ml-0.5 rounded-full bg-primary/20 px-1.5 py-0.2 text-[10px] font-semibold text-primary">
          1
        </span>
      )}
    </button>
  )
}

export function ActiveFilter({ filter: { hasActiveFilter, activeFilterLabel, clearFilters } }) {
  if (!hasActiveFilter) return null

  return (
    <div className="flex flex-wrap items-center gap-2 text-xs">
      <span className="text-muted-foreground">Filtered by:</span>
      <span className="inline-flex items-center gap-1.5 rounded-full border border-primary/40 bg-primary/10 px-2.5 py-0.5 font-medium text-primary">
        {activeFilterLabel}
        <button
          onClick={clearFilters}
          className="text-primary/70 hover:text-foreground"
          aria-label="Remove filter"
        >
          <X className="h-3 w-3" />
        </button>
      </span>
      <button
        onClick={clearFilters}
        className="text-xs text-muted-foreground hover:text-foreground underline"
      >
        Clear all
      </button>
    </div>
  )
}

export function FilterSheet({ filter: exerciseFilter, muscleGroups, count, onClose }) {
  const {
    filterTab, setFilterTab, filter, setFilter,
    selectedJoint, setSelectedJoint, selectedAction, setSelectedAction, clearFilters,
  } = exerciseFilter

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 backdrop-blur-xs p-0 md:items-center md:p-4">
      {/* Backdrop */}
      <div
        className="absolute inset-0"
        onClick={onClose}
      />

      <div
        className="relative z-10 flex max-h-[85vh] w-full max-w-lg flex-col rounded-t-2xl border-t border-border bg-card p-5 shadow-2xl md:rounded-2xl md:border"
        style={{ paddingBottom: 'calc(env(safe-area-inset-bottom) + 1.25rem)' }}
      >
        {/* Modal Header */}
        <div className="mb-4 flex items-center justify-between border-b border-border pb-3">
          <div className="flex items-center gap-2">
            <SlidersHorizontal className="h-4 w-4 text-primary" />
            <h3 className="text-base font-semibold">Filter Exercises</h3>
          </div>
          <button
            onClick={onClose}
            className="rounded-lg p-1 text-muted-foreground hover:bg-secondary hover:text-foreground"
            aria-label="Close"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Segmented Filter Pages (Tabs) */}
        <div className="grid grid-cols-2 rounded-xl bg-secondary p-1 text-xs font-medium">
          <button
            onClick={() => setFilterTab('muscles')}
            className={`flex items-center justify-center gap-1.5 rounded-lg py-2 transition-all ${
              filterTab === 'muscles'
                ? 'bg-card text-foreground shadow-sm'
                : 'text-muted-foreground hover:text-foreground'
            }`}
          >
            Muscle Groups
            {filterTab === 'muscles' && filter !== 'all' && (
              <span className="h-1.5 w-1.5 rounded-full bg-primary" />
            )}
          </button>
          <button
            onClick={() => setFilterTab('joints')}
            className={`flex items-center justify-center gap-1.5 rounded-lg py-2 transition-all ${
              filterTab === 'joints'
                ? 'bg-card text-foreground shadow-sm'
                : 'text-muted-foreground hover:text-foreground'
            }`}
          >
            Joint Movements
            {filterTab === 'joints' && (selectedAction || selectedJoint !== 'all') && (
              <span className="h-1.5 w-1.5 rounded-full bg-primary" />
            )}
          </button>
        </div>

        {/* Modal Body (Scrollable) */}
        <div className="mt-4 flex-1 space-y-4 overflow-y-auto pr-1">
          {filterTab === 'muscles' && (
            <div className="space-y-4">
              <div>
                <label className="mb-2 block text-xs font-medium uppercase tracking-wider text-muted-foreground">
                  Movement Patterns
                </label>
                <div className="flex flex-wrap gap-2">
                  <button
                    className={chipClass(filter === 'all')}
                    onClick={() => setFilter('all')}
                  >
                    All
                  </button>
                  {CATEGORIES.map(c => (
                    <button
                      key={c}
                      className={chipClass(filter === c)}
                      onClick={() => setFilter(c)}
                    >
                      {c}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="mb-2 block text-xs font-medium uppercase tracking-wider text-muted-foreground">
                  Target Muscle
                </label>
                <div className="flex flex-wrap gap-2">
                  {muscleGroups.map(mg => (
                    <button
                      key={mg.id}
                      className={chipClass(filter === mg.name)}
                      onClick={() => setFilter(mg.name)}
                    >
                      {mg.name}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}

          {filterTab === 'joints' && (
            <div className="space-y-4">
              <div>
                <label className="mb-2 block text-xs font-medium uppercase tracking-wider text-muted-foreground">
                  Select Joint
                </label>
                <div className="flex flex-wrap gap-1.5">
                  <button
                    className={chipClass(selectedJoint === 'all')}
                    onClick={() => {
                      setSelectedJoint('all')
                      setSelectedAction(null)
                    }}
                  >
                    All Joints
                  </button>
                  {JOINTS.map(joint => (
                    <button
                      key={joint}
                      className={chipClass(selectedJoint === joint)}
                      onClick={() => {
                        setSelectedJoint(joint)
                        setSelectedAction(null)
                      }}
                    >
                      {joint}
                    </button>
                  ))}
                </div>
              </div>

              {selectedJoint !== 'all' && (
                <div>
                  <label className="mb-2 block text-xs font-medium uppercase tracking-wider text-muted-foreground">
                    {selectedJoint} Actions
                  </label>
                  <div className="flex flex-wrap gap-2 rounded-xl border border-border/80 bg-secondary/40 p-3">
                    {JOINT_ACTION_TAXONOMY[selectedJoint]?.map(action => {
                      const actionKey = `${selectedJoint}:${action}`
                      const active = selectedAction === actionKey
                      return (
                        <button
                          key={action}
                          onClick={() => setSelectedAction(active ? null : actionKey)}
                          className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors ${
                            active
                              ? 'border-primary bg-primary text-primary-foreground'
                              : 'border-border bg-card text-muted-foreground hover:border-primary/40 hover:text-foreground'
                          }`}
                        >
                          {action}
                        </button>
                      )
                    })}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Modal Footer */}
        <div className="mt-5 flex items-center justify-between border-t border-border pt-4">
          <button
            onClick={clearFilters}
            className="text-xs text-muted-foreground hover:text-foreground underline"
          >
            Clear all
          </button>
          <button
            onClick={onClose}
            className="rounded-full bg-primary px-6 py-2 text-xs font-semibold text-primary-foreground shadow-sm transition-all hover:bg-primary/90"
          >
            Done ({count})
          </button>
        </div>
      </div>
    </div>
  )
}
