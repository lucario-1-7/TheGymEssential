import { useEffect, useState } from 'react'
import { useParams, useNavigate } from 'react-router-dom'
import { ArrowLeft } from 'lucide-react'
import { get, post, patch, del } from '../api/index.js'
import { useUserId } from '../auth/AuthContext'
import { Button } from '../components/ui/button'
import { Input } from '../components/ui/input'
import { Card, CardContent, CardHeader, CardTitle } from '../components/ui/card'
import Popup from '../components/Popup'
import { tapLight, celebrate } from '../lib/haptics'
import excitedHappy from '../assets/excited-happy.png'
import madFace from '../assets/fym no image.jpg'
import myMan from '../assets/my man image.jpg'

const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']

const ACTIVE_SESSION_KEY = 'tge.activeSession'

export function getActiveSession() {
  return localStorage.getItem(ACTIVE_SESSION_KEY)
}

export function setActiveSession(id) {
  if (id) localStorage.setItem(ACTIVE_SESSION_KEY, id)
  else localStorage.removeItem(ACTIVE_SESSION_KEY)
}

export default function Session() {
  const USER_ID = useUserId()
  const { sessionId } = useParams()
  const navigate = useNavigate()
  const [session, setSession] = useState(null)
  const [exercises, setExercises] = useState([])
  const [showExercisePicker, setShowExercisePicker] = useState(false)
  const [search, setSearch] = useState('')
  const [suggestion, setSuggestion] = useState({})
  const [showPr, setShowPr] = useState(false)
  const [showEndConfirm, setShowEndConfirm] = useState(false)
  const [endFlow, setEndFlow] = useState(null)
  const [endNotes, setEndNotes] = useState('')

  // Mark this session as active so it persists across navigation and restarts.
  useEffect(() => {
    setActiveSession(sessionId)
  }, [sessionId])

  useEffect(() => {
    get(`/sessions/detail/${sessionId}`).then(async (s) => {
      setSession(s)

      // if session has no exercises yet, auto-populate from today's program
      if (s.session_exercises?.length === 0) {
        try {
          const todayPlan = await get(`/programs/${USER_ID}/today`)
          if (todayPlan && !todayPlan.is_rest) {
            for (const [i, ex] of todayPlan.exercises.entries()) {
              await post(`/sessions/detail/${sessionId}/exercises`, {
                exercise_id: ex.exercise.id,
                order_index: i,
                target_sets: ex.target_sets,
                target_reps_min: ex.target_reps_min,
                target_reps_max: ex.target_reps_max,
              })
            }
            // reload session after populating
            const refreshed = await get(`/sessions/detail/${sessionId}`)
            setSession(refreshed)

            // fetch suggestions for each exercise
            for (const se of refreshed.session_exercises) {
              const sg = await get(`/sessions/${USER_ID}/suggestions/${se.exercise.id}`)
              setSuggestion(prev => ({ ...prev, [se.exercise.id]: sg }))
            }
          }
        } catch {
          // no active program, user adds exercises manually
        }
      } else {
        // fetch suggestions for already existing exercises
        for (const se of s.session_exercises) {
          const sg = await get(`/sessions/${USER_ID}/suggestions/${se.exercise.id}`)
          setSuggestion(prev => ({ ...prev, [se.exercise.id]: sg }))
        }
      }
    })

    get('/exercises').then(setExercises)
  }, [sessionId])

  async function endSession() {
    const body = {}
    if (endNotes.trim()) body.notes = endNotes.trim()
    if (body.notes) {
      await patch(`/sessions/detail/${sessionId}`, body)
    }
    setActiveSession(null)
    navigate('/')
  }

  const filtered = exercises.filter(ex =>
    ex.name.toLowerCase().includes(search.toLowerCase())
  )

  async function addExercise(exerciseId) {
    const orderIndex = session?.session_exercises?.length || 0
    const updated = await post(`/sessions/detail/${sessionId}/exercises`, {
      exercise_id: exerciseId,
      order_index: orderIndex,
    })
    setSession(prev => ({
      ...prev,
      session_exercises: [...(prev.session_exercises || []), updated],
    }))
    setShowExercisePicker(false)
    setSearch('')
    const sg = await get(`/sessions/${USER_ID}/suggestions/${exerciseId}`)
    setSuggestion(prev => ({ ...prev, [exerciseId]: sg }))
  }

  async function logSet(sessionExerciseId, exerciseId, setData) {
    // Best weight before this set, used to detect a new PR.
    const prevPr = suggestion[exerciseId]?.pr?.weight_kg ?? null
    const newSet = await post(`/sessions/exercises/${sessionExerciseId}/sets`, setData)
    setSession(prev => ({
      ...prev,
      session_exercises: prev.session_exercises.map(se =>
        se.id === sessionExerciseId
          ? { ...se, sets: [...(se.sets || []), newSet] }
          : se
      ),
    }))
    // Celebrate a new weight PR: a working set heavier than the previous best.
    const isPr = !setData.is_warmup && setData.weight_kg != null && (prevPr == null || setData.weight_kg > prevPr)
    if (isPr) {
      setShowPr(true)
      celebrate()       // strong congratulatory buzz
    } else {
      tapLight()        // gentle tap on a normal set
    }
    const sg = await get(`/sessions/${USER_ID}/suggestions/${exerciseId}`)
    setSuggestion(prev => ({ ...prev, [exerciseId]: sg }))
  }

  async function deleteSet(sessionExerciseId, setId) {
    await del(`/sessions/sets/${setId}`)
    setSession(prev => ({
      ...prev,
      session_exercises: prev.session_exercises.map(se =>
        se.id === sessionExerciseId
          ? { ...se, sets: se.sets.filter(s => s.id !== setId) }
          : se
      ),
    }))
  }

  if (!session) return <p className="text-sm text-muted-foreground">Loading...</p>

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-2">
        <button
          onClick={() => navigate('/')}
          className="flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground transition-colors"
        >
          <ArrowLeft className="h-4 w-4" />
          Back
        </button>
        <Button
          variant="outline"
          size="sm"
          className="border-green-900/40 text-green-400 hover:bg-green-950/30 hover:text-green-300"
          onClick={() => {
            setShowEndConfirm(true)
            setEndFlow(null)
          }}
        >
          End session
        </Button>
      </div>

      {showEndConfirm && (
        <Card className="border-green-900/40 relative">
          <button 
            onClick={() => setShowEndConfirm(false)} 
            className="absolute right-3 top-3 text-muted-foreground hover:text-foreground text-xs"
          >
            ✕
          </button>
          <CardContent className="pt-6 space-y-4">
            
            {!endFlow && (
              <div className="text-center pb-2">
                <p className="text-base font-medium mb-6">Did it go well?</p>
                <div className="flex justify-center gap-4">
                  <Button onClick={() => setEndFlow('yes')}>Yes</Button>
                  <Button variant="outline" onClick={() => setEndFlow('no')}>No</Button>
                </div>
                <button 
                  onClick={endSession} 
                  className="text-xs text-muted-foreground mt-6 hover:text-foreground underline decoration-muted-foreground/30 underline-offset-4"
                >
                  Skip
                </button>
              </div>
            )}

            {endFlow === 'yes' && (
              <div className="text-center py-2 flex flex-col items-center">
                <img src={myMan} alt="my man" className="h-40 mb-5 rounded shadow-lg object-contain bg-black/20" />
                <Button size="sm" onClick={endSession} className="w-full h-10">Save session</Button>
              </div>
            )}

            {endFlow === 'no' && (
              <div className="py-2 flex flex-col items-center space-y-4">
                <img src={madFace} alt="fuck you mean no?" className="h-40 rounded shadow-lg object-contain bg-black/20" />
                <div className="w-full">
                  <Input
                    placeholder="Comments (optional)"
                    value={endNotes}
                    onChange={e => setEndNotes(e.target.value)}
                    className="bg-secondary border-border w-full"
                    autoFocus
                  />
                </div>
                <Button size="sm" onClick={endSession} className="w-full h-10">Save session</Button>
              </div>
            )}
            
          </CardContent>
        </Card>
      )}

      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-xl font-medium">Session, {session.date}</h2>
          {session.session_exercises?.length > 0 && (
            <p className="text-xs text-muted-foreground mt-0.5">
              {session.session_exercises.length} exercises
            </p>
          )}
        </div>
        <Button onClick={() => { setShowExercisePicker(s => !s); setSearch('') }}>
          {showExercisePicker ? 'Cancel' : 'Add exercise'}
        </Button>
      </div>

      {showExercisePicker && (
        <Card>
          <CardContent className="pt-4 space-y-2">
            <Input
              placeholder="Search exercises..."
              value={search}
              onChange={e => setSearch(e.target.value)}
              className="bg-secondary border-border"
              autoFocus
            />
            <div className="space-y-1 max-h-48 overflow-y-auto">
              {filtered.map(ex => (
                <button
                  key={ex.id}
                  onClick={() => addExercise(ex.id)}
                  className="w-full text-left px-3 py-2 text-sm rounded-md hover:bg-secondary transition-colors"
                >
                  <span className="font-medium">{ex.name}</span>
                  <span className="text-muted-foreground ml-2 text-xs">
                    {ex.muscle_targets.filter(m => m.is_primary).map(m => m.muscle_group.name).join(', ')}
                  </span>
                </button>
              ))}
              {filtered.length === 0 && (
                <p className="text-xs text-muted-foreground px-3 py-2">No exercises found</p>
              )}
            </div>
          </CardContent>
        </Card>
      )}

      <div className="space-y-4">
        {session.session_exercises?.map(se => (
          <ExerciseBlock
            key={se.id}
            se={se}
            suggestion={suggestion[se.exercise.id]}
            onLogSet={(data) => logSet(se.id, se.exercise.id, data)}
            onDeleteSet={(setId) => deleteSet(se.id, setId)}
          />
        ))}
      </div>

      <Popup show={showPr} onClose={() => setShowPr(false)}>
        <div className="flex flex-col items-center gap-3 text-center">
          <img src={excitedHappy} alt="" className="h-24 w-24" />
          <p className="text-base font-bold text-yellow-300">You hit your PR! Well done!</p>
        </div>
      </Popup>
    </div>
  )
}

function ExerciseBlock({ se, suggestion, onLogSet, onDeleteSet }) {
  const isUnilateral = se.exercise.is_unilateral
  // A unilateral "set" is two rows (left + right) sharing one set_number, so count
  // by the highest set_number rather than the number of rows.
  const nextSetNumber = se.sets?.length
    ? Math.max(...se.sets.map(s => s.set_number)) + 1
    : 1

  const [form, setForm] = useState({
    weight_kg: '',
    reps: '',
    reps_left: '',
    reps_right: '',
    rir: '',
    is_warmup: false,
    notes: '',
  })

  useEffect(() => {
    if (!suggestion) return
    setForm(f => ({
      ...f,
      weight_kg: suggestion.suggested_weight ?? f.weight_kg,
    }))
  }, [suggestion])

  async function handleLog() {
    if (isUnilateral) {
      if (!form.reps_left && !form.reps_right) return
    } else {
      if (!form.reps) return
    }
    
    const base = {
      set_number: nextSetNumber,
      rir: form.rir === '' ? null : parseInt(form.rir),
      is_warmup: form.is_warmup,
      notes: form.notes || null,
    }
    
    if (isUnilateral) {
      // One left row and one right row (if filled), same set_number
      if (form.reps_left) {
        await onLogSet({ ...base, reps: parseInt(form.reps_left), weight_kg: parseFloat(form.weight_kg) || null, side: 'left' })
      }
      if (form.reps_right) {
        await onLogSet({ ...base, reps: parseInt(form.reps_right), weight_kg: parseFloat(form.weight_kg) || null, side: 'right' })
      }
    } else {
      await onLogSet({ ...base, reps: parseInt(form.reps), weight_kg: parseFloat(form.weight_kg) || null, side: 'both' })
    }
    setForm(f => ({ ...f, reps: '', reps_left: '', reps_right: '', rir: '', is_warmup: false, notes: '' }))
  }

  // Working sets done = distinct set numbers (a unilateral set is two rows but one set).
  const setsDone = se.sets?.length
    ? new Set(se.sets.filter(s => !s.is_warmup).map(s => s.set_number)).size
    : 0
  const repTarget = se.target_reps_min
    ? `${se.target_reps_min}–${se.target_reps_max} reps`
    : null

  // Sets done vs the planned target, with an over/under flag for the daily log.
  let setStatus
  if (se.target_sets != null) {
    const diff = setsDone - se.target_sets
    if (diff === 0) setStatus = { text: `${setsDone}/${se.target_sets} sets`, cls: 'text-green-400' }
    else if (diff > 0) setStatus = { text: `${setsDone}/${se.target_sets} sets · +${diff} extra`, cls: 'text-amber-400' }
    else setStatus = { text: `${setsDone}/${se.target_sets} sets · ${-diff} short`, cls: 'text-orange-400' }
  } else {
    setStatus = { text: `${setsDone} set${setsDone === 1 ? '' : 's'}`, cls: 'text-muted-foreground' }
  }

  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="text-base">{se.exercise.name}</CardTitle>
        <div className="flex gap-3 mt-0.5 flex-wrap items-center">
          <p className={`text-xs font-medium ${setStatus.cls}`}>{setStatus.text}</p>
          {repTarget && <p className="text-xs text-muted-foreground">{repTarget}</p>}
          {suggestion && <p className="text-xs text-primary">{suggestion.reason}</p>}
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        {se.sets?.length > 0 && (
          <div className="space-y-1">
            {se.sets.map(s => (
              <div key={s.id} className="flex items-center justify-between text-sm px-2 py-1.5 bg-secondary rounded">
                <span className="text-muted-foreground w-12">
                  Set {s.set_number}{s.is_warmup ? ' ·W' : ''}
                </span>
                <div className="flex-1 text-center">
                  <div>
                    {s.side !== 'both' && (
                      <span className="text-muted-foreground mr-1">{s.side === 'left' ? 'L' : 'R'}</span>
                    )}
                    {s.weight_kg}kg × {s.reps}{s.rir != null ? ` @ RIR ${s.rir}` : ''}
                  </div>
                  {s.notes && <div className="text-[10px] text-muted-foreground italic mt-0.5">"{s.notes}"</div>}
                </div>
                <button
                  onClick={() => onDeleteSet(s.id)}
                  className="text-muted-foreground hover:text-red-400 text-xs"
                >
                  ✕
                </button>
              </div>
            ))}
          </div>
        )}

        <div className="space-y-4">
          {suggestion?.double_progression && (
            <div className={`rounded-md px-3 py-2 text-sm font-medium border ${
              suggestion.double_progression.level === 'add'
                ? 'bg-green-950/20 border-green-900/40 text-green-400'
                : 'bg-primary/10 border-primary/40 text-primary'
            }`}>
              {suggestion.double_progression.message}
            </div>
          )}
          {(suggestion?.pr || suggestion?.last_session) && (
            <div className={`grid gap-2 text-xs ${suggestion?.pr && suggestion?.last_session ? 'grid-cols-2' : 'grid-cols-1'}`}>
              {suggestion.pr && (
                <div className="bg-yellow-950/10 p-2 rounded border border-yellow-900/30">
                  <p className="text-yellow-500 font-medium mb-1 flex items-center gap-1">PR</p>
                  <p className="text-foreground font-medium">{suggestion.pr.weight_kg}kg × {suggestion.pr.reps}</p>
                  <p className="text-muted-foreground text-[10px] mt-0.5">{suggestion.pr.date}</p>
                </div>
              )}
              {suggestion.last_session && (
                <div className="bg-primary/10 p-2 rounded border border-primary/30">
                  <p className="text-primary font-medium mb-1 flex items-center gap-1">Last time</p>
                  <div className="space-y-0.5 text-foreground">
                    {suggestion.last_session.sets.map(s => (
                      <div key={s.id} className="mb-1">
                        <p>
                          {s.side !== 'both' ? `${s.side === 'left' ? 'L' : 'R'} ` : ''}
                          {s.weight_kg || 0}kg × {s.reps}
                        </p>
                        {s.notes && <p className="text-[10px] text-muted-foreground italic truncate">"{s.notes}"</p>}
                      </div>
                    ))}
                  </div>
                  <p className="text-muted-foreground text-[10px] mt-0.5">{suggestion.last_session.date}</p>
                </div>
              )}
            </div>
          )}

          <p className="text-xs text-muted-foreground">Log set {nextSetNumber}</p>
          <div className="flex gap-2 flex-wrap">
            <Input
              placeholder="Weight kg"
              value={form.weight_kg}
              onChange={e => setForm(f => ({ ...f, weight_kg: e.target.value }))}
              className="bg-secondary border-border w-28"
            />
            {isUnilateral ? (
              <>
                <Input
                  placeholder="L Reps"
                  value={form.reps_left}
                  onChange={e => setForm(f => ({ ...f, reps_left: e.target.value }))}
                  className="bg-secondary border-border w-20"
                />
                <Input
                  placeholder="R Reps"
                  value={form.reps_right}
                  onChange={e => setForm(f => ({ ...f, reps_right: e.target.value }))}
                  className="bg-secondary border-border w-20"
                />
              </>
            ) : (
              <Input
                placeholder="Reps"
                value={form.reps}
                onChange={e => setForm(f => ({ ...f, reps: e.target.value }))}
                className="bg-secondary border-border w-20"
              />
            )}
            <Input
              placeholder="RIR (opt)"
              value={form.rir}
              onChange={e => setForm(f => ({ ...f, rir: e.target.value }))}
              className="bg-secondary border-border w-20"
            />
            <Input
              placeholder="Comments (optional)"
              value={form.notes}
              onChange={e => setForm(f => ({ ...f, notes: e.target.value }))}
              className="bg-secondary border-border flex-1 min-w-[140px]"
            />
            <label className="flex items-center gap-1 text-xs text-muted-foreground select-none">
              <input
                type="checkbox"
                checked={form.is_warmup}
                onChange={e => setForm(f => ({ ...f, is_warmup: e.target.checked }))}
              />
              Warm-up
            </label>
            <Button onClick={handleLog}>Log set</Button>
          </div>
        </div>
      </CardContent>
    </Card>
  )
}