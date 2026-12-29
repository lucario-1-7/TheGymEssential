import { useMemo, useState } from 'react'
import { ChevronDown, X } from 'lucide-react'
import { nameMatcher } from '../lib/exerciseGroups.js'
import SearchBox from './SearchBox'
import { Button } from './ui/button'
import { Card, CardContent, CardHeader, CardTitle } from './ui/card'
import { Input } from './ui/input'

const MOVEMENT_PATTERNS = ['push', 'pull', 'hinge', 'squat', 'carry']
const EQUIPMENT = ['barbell', 'dumbbell', 'cable', 'machine', 'bodyweight']

const EMPTY_DETAILS = {
  movement_pattern: 'push',
  equipment: 'barbell',
  is_unilateral: false,
  muscles: [],
  movements: [],
  image: null,
}

// Everything about an exercise except its name and grouping, in the shape the API saves.
function detailsOf(ex) {
  return {
    movement_pattern: ex.movement_pattern,
    equipment: ex.equipment,
    is_unilateral: ex.is_unilateral,
    muscles: ex.muscle_targets
      .filter(m => m.muscle_group)
      .map(m => ({ muscle_group_id: m.muscle_group.id, is_primary: m.is_primary })),
    movements: ex.movements || [],
    image: ex.image || null,
  }
}

const tidy = text => text.trim().replace(/\s+/g, ' ')

// Creates an exercise, or edits `exercise` if given. `initialBase` starts a new
// variation of that exercise. onSave gets the API body; errors go to onError.
export default function ExerciseForm({ exercise, initialBase, exercises, muscleGroups, onSave, onError }) {
  const editing = !!exercise
  const [baseId, setBaseId] = useState(exercise?.variation_of ?? initialBase?.id ?? null)
  const [name, setName] = useState(exercise?.name ?? '')
  const [difference, setDifference] = useState('')
  const [details, setDetails] = useState(() => {
    const source = exercise ?? initialBase
    return source ? detailsOf(source) : EMPTY_DETAILS
  })
  const [showDetails, setShowDetails] = useState(false)
  const [saving, setSaving] = useState(false)

  const base = exercises.find(e => e.id === baseId) ?? null
  const namedFromBase = base && !editing
  const prefilled = editing || !!base
  const hasVariations = editing && exercises.some(e => e.variation_of === exercise.id)

  // A new variation starts as a copy of its base. An existing exercise is only
  // grouped: its own name and details stay as they are.
  function pickBase(picked) {
    setBaseId(picked?.id ?? null)
    if (!editing) setDetails(picked ? detailsOf(picked) : EMPTY_DETAILS)
  }

  function setDetail(field, value) {
    setDetails(d => ({ ...d, [field]: value }))
  }

  // Cycles a muscle through primary, secondary and off.
  function toggleMuscle(id) {
    setDetails(d => {
      const current = d.muscles.find(m => m.muscle_group_id === id)
      if (!current) return { ...d, muscles: [...d.muscles, { muscle_group_id: id, is_primary: true }] }
      if (current.is_primary) {
        return { ...d, muscles: d.muscles.map(m => m === current ? { ...m, is_primary: false } : m) }
      }
      return { ...d, muscles: d.muscles.filter(m => m !== current) }
    })
  }

  async function handleSave() {
    if (saving) return
    if (namedFromBase && !tidy(difference)) return onError("Type what's different, like neutral grip.")
    if (!namedFromBase && !tidy(name)) return onError('Give the exercise a name.')
    if (!details.muscles.some(m => m.is_primary)) {
      setShowDetails(true)
      return onError('Pick at least one primary muscle.')
    }
    setSaving(true)
    try {
      await onSave({
        ...details,
        name: namedFromBase ? `${base.name} (${tidy(difference)})` : tidy(name),
        variation_of: base?.id ?? null,
      })
    } catch (e) {
      setSaving(false)
      onError(e.message)
    }
  }

  const summary = [
    details.movement_pattern,
    details.equipment,
    details.is_unilateral && 'unilateral',
    muscleGroups
      .filter(mg => details.muscles.some(m => m.is_primary && m.muscle_group_id === mg.id))
      .map(mg => mg.name)
      .join(', '),
  ].filter(Boolean).join(' · ')

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">
          {editing ? 'Edit exercise' : base ? 'New variation' : 'New exercise'}
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <div>
          <p className="text-xs text-muted-foreground mb-1">Variation of (optional)</p>
          {base ? (
            <div className="flex min-h-11 items-center justify-between gap-2 rounded-lg border border-primary/40 bg-primary/10 pl-3">
              <span className="text-sm font-medium">{base.name}</span>
              <button
                onClick={() => pickBase(null)}
                aria-label={`Stop using ${base.name} as the base`}
                className="shrink-0 p-3 text-muted-foreground hover:text-foreground"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          ) : (
            <BasePicker exercises={exercises} excludeId={exercise?.id} onPick={pickBase} />
          )}
          {base && hasVariations && (
            <p className="mt-1 text-xs text-muted-foreground">
              Groups are one level deep, so its variations will move to {base.name} too.
            </p>
          )}
        </div>

        {namedFromBase ? (
          <div>
            <label htmlFor="exercise-difference" className="text-xs text-muted-foreground mb-1 block">
              What's different?
            </label>
            <Input
              id="exercise-difference"
              key="difference"
              autoFocus
              placeholder="neutral grip"
              value={difference}
              onChange={e => setDifference(e.target.value)}
              className="h-11 bg-secondary border-border"
            />
            <p className="mt-1 text-xs text-muted-foreground">
              Saves as {base.name} ({tidy(difference) || '...'})
            </p>
          </div>
        ) : (
          <Input
            key="name"
            placeholder="Exercise name"
            aria-label="Exercise name"
            value={name}
            onChange={e => setName(e.target.value)}
            className="h-11 bg-secondary border-border"
          />
        )}

        {prefilled && (
          <button
            onClick={() => setShowDetails(s => !s)}
            aria-expanded={showDetails}
            className="flex min-h-10 w-full items-center gap-2 text-left text-xs text-muted-foreground hover:text-foreground"
          >
            <ChevronDown className={`h-4 w-4 shrink-0 transition-transform ${showDetails ? 'rotate-180' : ''}`} />
            <span><span className="font-medium text-foreground">Details</span> {summary}</span>
          </button>
        )}

        {(!prefilled || showDetails) && (
          <>
            <div className="flex gap-4">
              <div className="flex-1">
                <label htmlFor="exercise-movement" className="text-xs text-muted-foreground mb-1 block">Movement</label>
                <select
                  id="exercise-movement"
                  value={details.movement_pattern}
                  onChange={e => setDetail('movement_pattern', e.target.value)}
                  className="w-full bg-secondary border border-border rounded-md px-3 py-2 text-sm"
                >
                  {MOVEMENT_PATTERNS.map(p => <option key={p}>{p}</option>)}
                </select>
              </div>
              <div className="flex-1">
                <label htmlFor="exercise-equipment" className="text-xs text-muted-foreground mb-1 block">Equipment</label>
                <select
                  id="exercise-equipment"
                  value={details.equipment}
                  onChange={e => setDetail('equipment', e.target.value)}
                  className="w-full bg-secondary border border-border rounded-md px-3 py-2 text-sm"
                >
                  {EQUIPMENT.map(e => <option key={e}>{e}</option>)}
                </select>
              </div>
            </div>

            <label className="flex items-center gap-2 text-sm text-foreground cursor-pointer">
              <input
                type="checkbox"
                checked={details.is_unilateral}
                onChange={e => setDetail('is_unilateral', e.target.checked)}
              />
              Unilateral exercise
            </label>

            <div>
              <p className="text-xs text-muted-foreground mb-2">
                Muscles (tap once for primary, twice for secondary, again to remove)
              </p>
              <div className="flex flex-wrap gap-2">
                {muscleGroups.map(mg => {
                  const selected = details.muscles.find(m => m.muscle_group_id === mg.id)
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
          </>
        )}

        <Button onClick={handleSave} disabled={saving} className="h-10 w-full">
          {editing ? 'Save changes' : base ? 'Save variation' : 'Save exercise'}
        </Button>
      </CardContent>
    </Card>
  )
}

// Search box that lists matching base exercises once something is typed.
function BasePicker({ exercises, excludeId, onPick }) {
  const [search, setSearch] = useState('')
  const options = useMemo(() => {
    if (!search.trim()) return []
    const matches = nameMatcher(search)
    return exercises.filter(ex => !ex.variation_of && ex.id !== excludeId && matches(ex))
  }, [exercises, excludeId, search])

  return (
    <div className="space-y-2">
      <SearchBox value={search} onChange={setSearch} label="Search for the base exercise" />
      {search.trim() && (
        <div className="max-h-60 overflow-y-auto overscroll-contain rounded-lg border border-border">
          {options.map(ex => (
            <button
              key={ex.id}
              onClick={() => onPick(ex)}
              className="flex min-h-11 w-full items-center justify-between gap-3 border-b border-border/60 px-3 py-2 text-left text-sm last:border-b-0 hover:bg-secondary"
            >
              {ex.name}
              <span className="shrink-0 text-xs text-muted-foreground">{ex.equipment}</span>
            </button>
          ))}
          {options.length === 0 && (
            <p className="px-3 py-3 text-sm text-muted-foreground">No base exercises found.</p>
          )}
        </div>
      )}
    </div>
  )
}
