import { useEffect, useState } from 'react'
import { get, post, del } from '../api/index.js'
import { Button } from '../components/ui/button'
import { Input } from '../components/ui/input'
import { Card, CardContent, CardHeader, CardTitle } from '../components/ui/card'
import { SlidersHorizontal, X } from 'lucide-react'
import { JOINT_ACTION_TAXONOMY, JOINTS, formatJointActionLabel } from '../constants/jointActions.js'

const MOVEMENT_PATTERNS = ['push', 'pull', 'hinge', 'squat', 'carry']
const EQUIPMENT = ['barbell', 'dumbbell', 'cable', 'machine', 'bodyweight']

// Quick filters shown as chips above the list, alongside every muscle group.
const CATEGORIES = ['push', 'pull', 'upper', 'legs', 'hinge']
const LEG_MUSCLES = new Set(['quads', 'hamstrings', 'glutes', 'calves', 'adductor', 'abductor'])
const UPPER_MUSCLES = new Set(['chest', 'lats', 'traps', 'front delt', 'side delt', 'rear delt', 'biceps', 'triceps'])

// True if an exercise matches the active filter in either tab.
function matchesFilter(ex, filterTab, muscleFilter, activeJoint, activeAction) {
  if (filterTab === 'muscles') {
    if (muscleFilter === 'all') return true
    if (muscleFilter === 'push' || muscleFilter === 'pull' || muscleFilter === 'hinge') {
      return ex.movement_pattern === muscleFilter
    }
    if (muscleFilter === 'legs') {
      return ex.muscle_targets.some(m => m.is_primary && LEG_MUSCLES.has(m.muscle_group?.name))
    }
    if (muscleFilter === 'upper') {
      return ex.muscle_targets.some(m => m.is_primary && UPPER_MUSCLES.has(m.muscle_group?.name))
    }
    return ex.muscle_targets.some(m => m.is_primary && m.muscle_group?.name === muscleFilter)
  }

  if (filterTab === 'joints') {
    if (!activeAction && (!activeJoint || activeJoint === 'all')) return true

    const movements = ex.movements || []
    if (!movements.length) return false

    if (activeAction) {
      return movements.includes(activeAction)
    }

    if (activeJoint && activeJoint !== 'all') {
      const prefix = `${activeJoint}:`
      return movements.some(m => m.startsWith(prefix))
    }
  }

  return true
}

const chipClass = (active) =>
  `rounded-full border px-3 py-1 text-xs capitalize transition-colors ${
    active
      ? 'border-primary bg-primary text-primary-foreground'
      : 'border-border bg-transparent text-muted-foreground hover:border-primary/40'
  }`

export default function Exercises() {
  const [exercises, setExercises] = useState([])
  const [muscleGroups, setMuscleGroups] = useState([])
  const [showForm, setShowForm] = useState(false)
  const [showFilterModal, setShowFilterModal] = useState(false)
  const [filterTab, setFilterTab] = useState('muscles') // 'muscles' | 'joints'
  const [filter, setFilter] = useState('all')
  const [selectedJoint, setSelectedJoint] = useState('all')
  const [selectedAction, setSelectedAction] = useState(null)

  const hasActiveFilter = (filterTab === 'muscles' && filter !== 'all') ||
    (filterTab === 'joints' && (selectedAction || selectedJoint !== 'all'))

  const activeFilterLabel = filterTab === 'muscles'
    ? filter
    : selectedAction
      ? formatJointActionLabel(selectedAction)
      : `${selectedJoint} actions`

  function clearFilters() {
    setFilter('all')
    setSelectedJoint('all')
    setSelectedAction(null)
  }

  const matchingExercises = exercises.filter(ex =>
    matchesFilter(ex, filterTab, filter, selectedJoint, selectedAction)
  )

  const [form, setForm] = useState({
    name: '',
    movement_pattern: 'push',
    equipment: 'barbell',
    is_unilateral: false,
    muscles: [],
  })

  useEffect(() => {
    get('/exercises').then(setExercises)
    get('/exercises/muscle-groups').then(setMuscleGroups)
  }, [])

  function toggleMuscle(id) {
    setForm(f => {
      const exists = f.muscles.find(m => m.muscle_group_id === id)
      if (!exists) {
        return { ...f, muscles: [...f.muscles, { muscle_group_id: id, is_primary: true }] }
      } else if (exists.is_primary) {
        return {
          ...f,
          muscles: f.muscles.map(m => m.muscle_group_id === id ? { ...m, is_primary: false } : m)
        }
      } else {
        return { ...f, muscles: f.muscles.filter(m => m.muscle_group_id !== id) }
      }
    })
  }

  function isMuscleSelected(id) {
    return form.muscles.some(m => m.muscle_group_id === id)
  }

  async function handleSubmit() {
    if (!form.name || form.muscles.length === 0) return
    const created = await post('/exercises/', form)
    setExercises(prev => [...prev, created])
    setForm({ name: '', movement_pattern: 'push', equipment: 'barbell', is_unilateral: false, muscles: [] })
    setShowForm(false)
  }

  async function handleDelete(id) {
    await del(`/exercises/${id}`)
    setExercises(prev => prev.filter(e => e.id !== id))
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h2 className="text-xl font-medium">Exercises</h2>
        <div className="flex items-center gap-2">
          <button
            onClick={() => setShowFilterModal(true)}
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
          <button
            onClick={() => setShowForm(s => !s)}
            className="rounded-full bg-primary px-5 py-2 text-xs font-semibold text-primary-foreground shadow-sm transition-all hover:bg-primary/90"
          >
            {showForm ? 'Cancel' : 'Add exercise'}
          </button>
        </div>
      </div>

      {hasActiveFilter && (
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
      )}

      {showForm && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">New exercise</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <Input
              placeholder="Exercise name"
              value={form.name}
              onChange={e => setForm(f => ({ ...f, name: e.target.value }))}
              className="bg-secondary border-border"
            />

            <div className="flex gap-4">
              <div className="flex-1">
                <label className="text-xs text-muted-foreground mb-1 block">Movement</label>
                <select
                  value={form.movement_pattern}
                  onChange={e => setForm(f => ({ ...f, movement_pattern: e.target.value }))}
                  className="w-full bg-secondary border border-border rounded-md px-3 py-2 text-sm"
                >
                  {MOVEMENT_PATTERNS.map(p => <option key={p}>{p}</option>)}
                </select>
              </div>
              <div className="flex-1">
                <label className="text-xs text-muted-foreground mb-1 block">Equipment</label>
                <select
                  value={form.equipment}
                  onChange={e => setForm(f => ({ ...f, equipment: e.target.value }))}
                  className="w-full bg-secondary border border-border rounded-md px-3 py-2 text-sm"
                >
                  {EQUIPMENT.map(e => <option key={e}>{e}</option>)}
                </select>
              </div>
            </div>

            <label className="flex items-center gap-2 text-sm text-foreground cursor-pointer">
              <input
                type="checkbox"
                checked={form.is_unilateral}
                onChange={e => setForm(f => ({ ...f, is_unilateral: e.target.checked }))}
              />
              Unilateral exercise
            </label>

            <div>
              <label className="text-xs text-muted-foreground mb-2 block">
                Muscles (click once for primary, twice for secondary, again to remove)
              </label>
              <div className="flex flex-wrap gap-2">
                {muscleGroups.map(mg => {
                  const selected = form.muscles.find(m => m.muscle_group_id === mg.id)
                  return (
                    <button
                      key={mg.id}
                      onClick={() => toggleMuscle(mg.id)}
                      className={`px-3 py-1 rounded-full text-xs border transition-colors ${
                        selected?.is_primary
                          ? 'bg-primary text-primary-foreground border-primary'
                          : selected
                          ? 'bg-muted text-foreground border-border'
                          : 'bg-transparent text-muted-foreground border-border hover:border-primary/40'
                      }`}
                    >
                      {mg.name} {selected?.is_primary ? '(primary)' : selected ? '(secondary)' : ''}
                    </button>
                  )
                })}
              </div>
            </div>

            <Button onClick={handleSubmit} className="w-full">Save exercise</Button>
          </CardContent>
        </Card>
      )}

      {/* Exercise list */}
      <div className="space-y-2">
        {matchingExercises.map(ex => (
          <div
            key={ex.id}
            className="flex items-center justify-between px-4 py-3 bg-card border border-border rounded-lg"
          >
            <div className="flex items-center gap-4">
              {ex.image ? (
                <img src={ex.image} alt={ex.name} className="w-12 h-12 rounded object-cover bg-muted" />
              ) : (
                <div className="w-12 h-12 rounded bg-muted flex items-center justify-center">
                  <span className="text-xs text-muted-foreground">No img</span>
                </div>
              )}
              <div>
                <p className="text-sm font-medium">{ex.name}</p>
                <p className="text-xs text-muted-foreground mt-0.5">
                  {ex.movement_pattern} · {ex.equipment}
                  {ex.is_unilateral ? ' · unilateral' : ''}
                  {' · '}
                  {ex.muscle_targets
                    .filter(m => m.is_primary)
                    .map(m => m.muscle_group.name)
                    .join(', ')}
                </p>
                {ex.movements && ex.movements.length > 0 && (
                  <div className="mt-1 flex flex-wrap gap-1">
                    {ex.movements.slice(0, 4).map(m => (
                      <span
                        key={m}
                        className="rounded bg-primary/10 px-1.5 py-0.5 text-[10px] text-primary"
                      >
                        {formatJointActionLabel(m)}
                      </span>
                    ))}
                    {ex.movements.length > 4 && (
                      <span className="text-[10px] text-muted-foreground self-center">
                        +{ex.movements.length - 4}
                      </span>
                    )}
                  </div>
                )}
              </div>
            </div>
            {ex.is_custom !== false && (
              <Button
                variant="ghost"
                size="sm"
                className="text-muted-foreground hover:text-red-400"
                onClick={() => handleDelete(ex.id)}
              >
                Delete
              </Button>
            )}
          </div>
        ))}
        {exercises.length === 0 ? (
          <p className="text-sm text-muted-foreground">No exercises yet. Add one above.</p>
        ) : matchingExercises.length === 0 && (
          <div className="rounded-lg border border-border/60 bg-secondary/30 p-6 text-center">
            <p className="text-sm text-muted-foreground">No exercises match this filter.</p>
            <button
              onClick={clearFilters}
              className="mt-3 inline-flex items-center rounded-full border border-border bg-secondary/80 px-4 py-1.5 text-xs font-medium text-foreground hover:bg-secondary"
            >
              Clear filters
            </button>
          </div>
        )}
      </div>

      {/* Filter Modal / Bottom Sheet Popup */}
      {showFilterModal && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 backdrop-blur-xs p-0 md:items-center md:p-4">
          {/* Backdrop */}
          <div
            className="absolute inset-0"
            onClick={() => setShowFilterModal(false)}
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
                onClick={() => setShowFilterModal(false)}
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
                onClick={() => setShowFilterModal(false)}
                className="rounded-full bg-primary px-6 py-2 text-xs font-semibold text-primary-foreground shadow-sm transition-all hover:bg-primary/90"
              >
                Done ({matchingExercises.length})
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}