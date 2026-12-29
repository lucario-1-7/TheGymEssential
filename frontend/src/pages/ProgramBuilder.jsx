import { useEffect, useRef, useState } from 'react'
import { useBlocker, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { ArrowLeft } from 'lucide-react'
import { get, post, put } from '../api/index.js'
import { useUserId } from '../auth/AuthContext'
import { Button } from '../components/ui/button'
import { Input } from '../components/ui/input'
import ExerciseSearch from '../components/ExerciseSearch'
import Page from '../components/Page'
import { DAYS } from '../constants/days.js'

// Create (/workouts/new) or edit (/workouts/:programId/edit) a program on its own page.
export default function ProgramBuilder() {
  const USER_ID = useUserId()
  const { programId } = useParams()
  const [exercises, setExercises] = useState([])
  const [program, setProgram] = useState(null)
  const [loading, setLoading] = useState(true)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    Promise.allSettled([
      get('/exercises').then(data => setExercises(Array.isArray(data) ? data : [])),
      programId && get(`/programs/${USER_ID}`)
        .then(data => setProgram(data.find(p => p.id === programId) || null)),
    ]).then(results => {
      setFailed(results.some(r => r.status === 'rejected'))
      setLoading(false)
    })
  }, [USER_ID, programId])

  if (loading) return <Page loading />
  if (failed) return <Page><p className="text-sm text-muted-foreground">Your programs couldn't be read. They are still stored.</p></Page>
  if (programId && !program) return <Page><p className="text-sm text-muted-foreground">Program not found.</p></Page>

  return (
    <Page>
      <ProgramForm
        exercises={exercises}
        initialProgram={program}
        onSave={draft => programId
          ? put(`/programs/${USER_ID}/${programId}`, draft)
          : post(`/programs/${USER_ID}`, draft)}
      />
    </Page>
  )
}

// What was typed as a whole number above 0, or else what the form starts with.
function wholeNumber(value, otherwise) {
  const n = Math.round(Number(value))
  return n > 0 ? n : otherwise
}

function cleanTargets(exercise) {
  const reps = [wholeNumber(exercise.target_reps_min, 4), wholeNumber(exercise.target_reps_max, 8)].sort((a, b) => a - b)
  return { ...exercise, target_sets: wholeNumber(exercise.target_sets, 2), target_reps_min: reps[0], target_reps_max: reps[1] }
}

// The editable copy of a program: always all seven days, rest by default.
function toDraft(program) {
  return {
    name: program?.name || '',
    days: DAYS.map((_, i) => {
      const day = program?.days.find(d => d.day_of_week === i)
      if (!day) {
        return { day_of_week: i, is_rest: true, is_cardio: false, target_time: null, label: '', exercises: [] }
      }
      return {
        day_of_week: i,
        is_rest: day.is_rest,
        is_cardio: !!day.is_cardio,
        target_time: day.target_time,
        label: day.label || '',
        exercises: day.exercises.map(ex => ({
          exercise_id: ex.exercise.id,
          exercise_name: ex.exercise.name,
          target_sets: ex.target_sets || 2,
          target_reps_min: ex.target_reps_min || 4,
          target_reps_max: ex.target_reps_max || 8,
        })),
      }
    }),
  }
}

function ProgramForm({ exercises, onSave, initialProgram }) {
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const [initial] = useState(() => toDraft(initialProgram))
  const [name, setName] = useState(initial.name)
  const [days, setDays] = useState(initial.days)
  const [activeDay, setActiveDay] = useState(0)
  const [nameError, setNameError] = useState(false)
  const [saving, setSaving] = useState(false)
  const saved = useRef(false)

  // The search is a history entry (?add=1) on this same page, so the Android back
  // button closes it without losing the program. searchOpened ignores a leftover
  // ?add=1 after a reload, when the unsaved program is gone.
  const [searchOpened, setSearchOpened] = useState(false)
  const currentDay = days[activeDay]
  const showSearch = searchOpened && params.has('add') && !currentDay.is_rest && !currentDay.is_cardio

  const blocker = useBlocker(({ currentLocation, nextLocation }) =>
    !saved.current &&
    currentLocation.pathname !== nextLocation.pathname &&
    JSON.stringify({ name, days }) !== JSON.stringify(initial)
  )

  function openSearch() {
    setSearchOpened(true)
    // A second tap can come before the search is drawn, and must not add another history entry.
    navigate('?add=1', { replace: window.location.search.includes('add=1') })
  }

  // Hides the search straight away, so a double tap cannot add or go back twice.
  function closeSearch() {
    setSearchOpened(false)
    navigate(-1)
  }

  // Go back to My Workouts without leaving an extra entry in the back history.
  function leave() {
    if (window.history.state?.idx > 0 && !params.has('add')) navigate(-1)
    else navigate('/workouts', { replace: true })
  }

  function toggleRest(dayIndex) {
    setDays(prev => prev.map((d, i) =>
      i === dayIndex ? { ...d, is_rest: !d.is_rest, is_cardio: false, target_time: null } : d
    ))
  }

  function toggleCardio(dayIndex) {
    setDays(prev => prev.map((d, i) =>
      i === dayIndex ? { ...d, is_cardio: !d.is_cardio, is_rest: false, target_time: !d.is_cardio ? 30 : null } : d
    ))
  }

  function setLabel(dayIndex, label) {
    setDays(prev => prev.map((d, i) =>
      i === dayIndex ? { ...d, label } : d
    ))
  }

  function addExercises(added) {
    setDays(prev => prev.map((d, i) =>
      i === activeDay ? {
        ...d,
        exercises: [...d.exercises, ...added.map(exercise => ({
          exercise_id: exercise.id,
          exercise_name: exercise.name,
          target_sets: 2,
          target_reps_min: 4,
          target_reps_max: 8,
        }))]
      } : d
    ))
    closeSearch()
  }

  function updateExerciseField(dayIndex, exIndex, field, value) {
    setDays(prev => prev.map((d, i) =>
      i === dayIndex ? {
        ...d,
        exercises: d.exercises.map((e, j) =>
          j === exIndex ? { ...e, [field]: value } : e
        )
      } : d
    ))
  }

  function removeExercise(dayIndex, exIndex) {
    setDays(prev => prev.map((d, i) =>
      i === dayIndex ? {
        ...d,
        exercises: d.exercises.filter((_, j) => j !== exIndex)
      } : d
    ))
  }

  async function handleSave() {
    if (!name.trim()) {
      setNameError(true)
      return
    }
    setSaving(true)
    try {
      await onSave({
        name: name.trim(),
        days: days.map(d => ({
          ...d,
          exercises: d.exercises.map((e, order_index) => ({ ...cleanTargets(e), order_index })),
        })),
      })
      saved.current = true
      leave()
    } catch (e) {
      setSaving(false)
      throw e
    }
  }

  return (
    <>
      <div className="space-y-6" inert={showSearch}>
        <div className="flex items-center gap-2">
          <button
            onClick={leave}
            aria-label="Back to My Workouts"
            className="-ml-2 rounded-lg p-2 text-muted-foreground hover:text-foreground"
          >
            <ArrowLeft className="h-5 w-5" />
          </button>
          <h2 className="flex-1 text-xl font-medium">{initialProgram ? 'Edit program' : 'Create program'}</h2>
          <Button onClick={handleSave} disabled={saving}>{initialProgram ? 'Save edits' : 'Save program'}</Button>
        </div>

        <div className="space-y-2">
          <Input
            placeholder="Program name e.g. PPL, Upper Lower"
            value={name}
            onChange={e => { setName(e.target.value); setNameError(false) }}
            className="bg-secondary border-border"
            aria-invalid={nameError}
          />
          {nameError && <p className="text-xs text-destructive">Give your program a name before saving.</p>}
        </div>

        {/* Day tabs */}
        <div className="flex gap-1 flex-wrap">
          {DAYS.map((day, i) => (
            <button
              key={day}
              onClick={() => setActiveDay(i)}
              className={`px-3 py-1.5 rounded-md text-xs transition-colors ${activeDay === i
                  ? 'bg-primary text-primary-foreground'
                  : days[i].is_rest
                    ? 'bg-secondary text-muted-foreground'
                    : days[i].is_cardio
                      ? 'bg-blue-900/30 text-blue-400'
                      : 'bg-muted text-foreground'
                }`}
            >
              {day.slice(0, 3)}
              {!days[i].is_rest && !days[i].is_cardio && days[i].exercises.length > 0 && (
                <span className="ml-1 text-muted-foreground">({days[i].exercises.length})</span>
              )}
            </button>
          ))}
        </div>

        {/* Current day editor */}
        <div className="space-y-4">
          <div className="flex items-center gap-4">
            <h3 className="text-sm font-medium">{DAYS[activeDay]}</h3>
            <label className="flex items-center gap-2 text-sm text-muted-foreground cursor-pointer">
              <input
                type="checkbox"
                checked={currentDay.is_rest}
                onChange={() => toggleRest(activeDay)}
              />
              Rest day
            </label>
            <label className="flex items-center gap-2 text-sm text-blue-400 cursor-pointer">
              <input
                type="checkbox"
                checked={currentDay.is_cardio}
                onChange={() => toggleCardio(activeDay)}
              />
              Cardio day
            </label>
          </div>

          {!currentDay.is_rest && !currentDay.is_cardio && (
            <div className="space-y-4">
              <Input
                placeholder="Label e.g. Push, Pull, Legs, Upper"
                value={currentDay.label}
                onChange={e => setLabel(activeDay, e.target.value)}
                className="bg-secondary border-border"
              />

              {/* Exercises for this day */}
              <div className="space-y-2">
                {currentDay.exercises.map((ex, j) => (
                  <div key={j} className="flex items-center gap-2 bg-secondary rounded-lg px-3 py-2">
                    <span className="text-sm flex-1">{ex.exercise_name}</span>
                    <div className="flex items-center gap-1 text-xs text-muted-foreground">
                      <span>Sets</span>
                      <Input
                        inputMode="numeric"
                        aria-label="Sets"
                        value={ex.target_sets ?? ''}
                        onChange={e => updateExerciseField(activeDay, j, 'target_sets', e.target.value)}
                        className="bg-muted border-border w-10 h-7 text-center px-1 text-xs"
                      />
                      <span>Reps</span>
                      <Input
                        inputMode="numeric"
                        aria-label="Lowest reps"
                        value={ex.target_reps_min ?? ''}
                        onChange={e => updateExerciseField(activeDay, j, 'target_reps_min', e.target.value)}
                        className="bg-muted border-border w-10 h-7 text-center px-1 text-xs"
                      />
                      <span>-</span>
                      <Input
                        inputMode="numeric"
                        aria-label="Highest reps"
                        value={ex.target_reps_max ?? ''}
                        onChange={e => updateExerciseField(activeDay, j, 'target_reps_max', e.target.value)}
                        className="bg-muted border-border w-10 h-7 text-center px-1 text-xs"
                      />
                    </div>
                    <button
                      onClick={() => removeExercise(activeDay, j)}
                      aria-label={`Remove ${ex.exercise_name}`}
                      className="text-muted-foreground hover:text-red-400 text-lg px-1.5"
                    >
                      ×
                    </button>
                  </div>
                ))}
              </div>

              <button
                onClick={openSearch}
                className="rounded-full border border-border/80 bg-secondary/80 px-4 py-1.5 text-xs font-medium text-foreground transition-all hover:bg-secondary"
              >
                + Add exercise
              </button>
            </div>
          )}
        </div>
      </div>

      {showSearch && (
        <ExerciseSearch
          dayName={DAYS[activeDay]}
          exercises={exercises}
          addedIds={new Set(currentDay.exercises.map(e => e.exercise_id))}
          onAdd={addExercises}
          onBack={closeSearch}
        />
      )}

      {blocker.state === 'blocked' && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
          <div role="alertdialog" aria-modal="true" aria-labelledby="discard-title" className="w-full max-w-sm rounded-xl border border-border bg-card p-5">
            <h3 id="discard-title" className="text-base font-medium">Discard changes?</h3>
            <p className="mt-1 text-sm text-muted-foreground">This program has changes you have not saved.</p>
            <div className="mt-4 flex gap-2">
              <Button className="flex-1" onClick={() => blocker.reset()}>Keep editing</Button>
              <Button variant="destructive" className="flex-1" onClick={() => blocker.proceed()}>Discard</Button>
            </div>
          </div>
        </div>
      )}
    </>
  )
}
