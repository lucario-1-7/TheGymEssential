import { memo, useCallback, useEffect, useRef, useState } from 'react'
import { get, post, patch, del } from '../api/index.js'
import { Button } from '../components/ui/button'
import ExerciseDetails from '../components/ExerciseDetails'
import ExerciseForm from '../components/ExerciseForm'
import ExerciseGroup from '../components/ExerciseGroup'
import { ActiveFilter, FilterButton, FilterSheet } from '../components/ExerciseFilter'
import Page from '../components/Page'
import Popup from '../components/Popup'
import SearchBox from '../components/SearchBox'
import { useExerciseFilter } from '../lib/exerciseFilter.js'
import { useExerciseList } from '../lib/exerciseGroups.js'
import { useFirstRows } from '../lib/pageTransition.js'

export default function Exercises() {
  const [loading, setLoading] = useState(true)
  const [failed, setFailed] = useState(false)
  const [exercises, setExercises] = useState([])
  const [muscleGroups, setMuscleGroups] = useState([])
  const [form, setForm] = useState(null) // null when closed, else { exercise } to edit or { base } to vary
  const [popup, setPopup] = useState(null)
  const [showFilterModal, setShowFilterModal] = useState(false)
  const pageRef = useRef(null)
  const deleting = useRef(false)
  const exerciseFilter = useExerciseFilter()
  const { search, setSearch, results, groups, isExpanded, setExpanded } =
    useExerciseList(exercises, exerciseFilter.matches)
  const visibleGroups = useFirstRows(groups)

  useEffect(() => {
    Promise.allSettled([
      get('/exercises').then(setExercises),
      get('/exercises/muscle-groups').then(setMuscleGroups),
    ]).then(([list]) => {
      setFailed(list.status === 'rejected')
      setLoading(false)
    })
  }, [])

  // The form is at the top of the page, which can be far above the row that opened it.
  useEffect(() => {
    if (form?.exercise || form?.base) pageRef.current?.scrollIntoView({ block: 'start' })
  }, [form])

  const notify = useCallback(text => setPopup({ text, id: Date.now() }), [])
  const editExercise = useCallback(exercise => setForm({ exercise }), [])

  async function handleSave(body) {
    if (form.exercise) await patch(`/exercises/${form.exercise.id}`, body)
    else await post('/exercises/', body)
    setForm(null)
    if (body.variation_of) setExpanded(body.variation_of, true)
    notify(`Saved ${body.name}.`)
    setExercises(await get('/exercises')) // one save can change how several rows are grouped
  }

  const handleDelete = useCallback(async id => {
    if (deleting.current) return
    deleting.current = true
    try {
      await del(`/exercises/${id}`)
      setForm(f => f?.exercise?.id === id || f?.base?.id === id ? null : f)
      setExercises(await get('/exercises'))
    } catch (e) {
      notify(e.message)
    } finally {
      deleting.current = false
    }
  }, [notify])

  const row = ex => (
    <ExerciseRow key={ex.id} exercise={ex} onEdit={editExercise} onDelete={handleDelete} />
  )

  return (
    <Page loading={loading}>
      <div ref={pageRef} className="space-y-6 scroll-mt-[calc(var(--safe-top)+0.5rem)]">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-xl font-medium">Exercises</h2>
          <div className="flex items-center gap-2">
            <FilterButton filter={exerciseFilter} onClick={() => setShowFilterModal(true)} />
            <button
              onClick={() => setForm(f => f ? null : {})}
              className="rounded-full bg-primary px-5 py-2 text-xs font-semibold text-primary-foreground shadow-sm transition-all hover:bg-primary/90"
            >
              {form ? 'Cancel' : 'Add exercise'}
            </button>
          </div>
        </div>

        {form && (
          <ExerciseForm
            key={form.exercise ? `edit-${form.exercise.id}` : `new-${form.base?.id}`}
            exercise={form.exercise}
            initialBase={form.base}
            exercises={exercises}
            muscleGroups={muscleGroups}
            onSave={handleSave}
            onError={notify}
          />
        )}

        <SearchBox value={search} onChange={setSearch} />
        <ActiveFilter filter={exerciseFilter} />

        {/* Exercise list */}
        <div className="space-y-2">
          {visibleGroups.map(({ exercise, variations }) => (
            <ExerciseGroup
              key={exercise.id}
              exercise={exercise}
              row={row(exercise)}
              count={variations.length}
              expanded={isExpanded(exercise.id)}
              onExpand={setExpanded}
            >
              {variations.map(row)}
              <button
                onClick={() => setForm({ base: exercise })}
                className="min-h-10 rounded-full border border-border/80 bg-secondary/80 px-4 text-xs font-medium text-foreground transition-all hover:bg-secondary"
              >
                Add a variation
              </button>
            </ExerciseGroup>
          ))}
          {exercises.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              {failed ? "The exercises couldn't be read. They are still stored." : 'No exercises yet. Add one above.'}
            </p>
          ) : results.length === 0 && (
            <div className="rounded-lg border border-border/60 bg-secondary/30 p-6 text-center">
              <p className="text-sm text-muted-foreground">No exercises found.</p>
              <button
                onClick={() => { setSearch(''); exerciseFilter.clearFilters() }}
                className="mt-3 inline-flex items-center rounded-full border border-border bg-secondary/80 px-4 py-1.5 text-xs font-medium text-foreground hover:bg-secondary"
              >
                Clear search and filters
              </button>
            </div>
          )}
        </div>

        {showFilterModal && (
          <FilterSheet
            filter={exerciseFilter}
            muscleGroups={muscleGroups}
            count={results.length}
            onClose={() => setShowFilterModal(false)}
          />
        )}

        {/* Keyed so each new message gets its full time on screen. */}
        <Popup key={popup?.id} show={!!popup} onClose={() => setPopup(null)}>
          <span role="alert" className="text-sm text-foreground">{popup?.text}</span>
        </Popup>
      </div>
    </Page>
  )
}

// Memoized so typing in the search box only renders rows that were not already shown.
const ExerciseRow = memo(function ExerciseRow({ exercise, onEdit, onDelete }) {
  const [asking, setAsking] = useState(false)
  // Cancel comes where Delete was, so a double tap can't delete anything.
  if (asking) {
    return (
      <div className="flex items-center justify-between gap-2 px-4 py-3 bg-card border border-destructive/40 rounded-lg">
        <p className="text-sm">Delete {exercise.name}?</p>
        <div className="flex shrink-0">
          <Button variant="ghost" size="sm" className="h-10 text-red-400" onClick={() => { setAsking(false); onDelete(exercise.id) }}>
            Yes, delete
          </Button>
          <Button variant="ghost" size="sm" className="h-10 text-muted-foreground" onClick={() => setAsking(false)}>
            Cancel
          </Button>
        </div>
      </div>
    )
  }
  return (
    <div className="lazy-row flex items-center justify-between gap-2 px-4 py-3 bg-card border border-border rounded-lg">
      <ExerciseDetails exercise={exercise} />
      {exercise.is_custom === true && (
        <div className="flex shrink-0">
          <Button
            variant="ghost"
            size="sm"
            aria-label={`Edit ${exercise.name}`}
            className="h-10 text-muted-foreground"
            onClick={() => onEdit(exercise)}
          >
            Edit
          </Button>
          <Button
            variant="ghost"
            size="sm"
            aria-label={`Delete ${exercise.name}`}
            className="h-10 text-muted-foreground hover:text-red-400"
            onClick={() => setAsking(true)}
          >
            Delete
          </Button>
        </div>
      )}
    </div>
  )
})
