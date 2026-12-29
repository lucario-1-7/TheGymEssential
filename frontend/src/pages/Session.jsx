import { memo, useCallback, useEffect, useRef, useState } from 'react'
import { useParams, useNavigate } from 'react-router-dom'
import { ArrowLeft, Check } from 'lucide-react'
import { get, post, patch, del } from '../api/index.js'
import { useUserId } from '../auth/AuthContext'
import { Button } from '../components/ui/button'
import { Input } from '../components/ui/input'
import { Card, CardContent, CardHeader, CardTitle } from '../components/ui/card'
import Page from '../components/Page'
import Popup from '../components/Popup'
import PrBar from '../components/PrBar'
import PrRecap from '../components/PrRecap'
import CountUp from '../components/CountUp'
import { getActiveSession, setActiveSession } from '../lib/activeSession.js'
import { nameMatcher } from '../lib/exerciseGroups.js'
import { tapLight, celebrate } from '../lib/haptics'
import { readTimer, saveTimer, clearTimer, elapsedMs, toggleTimer, toMinutes } from '../lib/sessionTimer'
import { nextSetNumber, shownNumber } from '../lib/setNumber.js'
import { EMPTY_FORM, readDraft, saveDraft, clearDrafts, hasUnlogged } from '../lib/setDrafts'
import { todayLocal } from '../local/analytics.js'
import excitedHappy from '../assets/excited-happy.png'
import madFace from '../assets/fym no image.jpg'
import myMan from '../assets/my man image.jpg'

function fetchSuggestion(userId, exerciseId, sessionId) {
  return get(`/sessions/${userId}/suggestions/${exerciseId}?current_session_id=${sessionId}`)
}

// A whole number from 0 up, or null for anything else.
function wholeNumber(text) {
  const n = Math.floor(Number(text))
  return text !== '' && n >= 0 ? n : null
}

// The exercises that had their PR popup in this workout. The next PRs on them only get the bar, so
// working up in weight doesn't bring it back every set. Kept here so leaving the page and
// coming back doesn't start over.
let celebrated = { sessionId: null, exercises: new Map() } // exercise id -> the set

function isFirstPr(sessionId, exerciseId, setId) {
  if (celebrated.sessionId !== sessionId) celebrated = { sessionId, exercises: new Map() }
  if (celebrated.exercises.has(exerciseId)) return false
  celebrated.exercises.set(exerciseId, setId)
  return true
}

// A mistyped set can be a PR by accident. Once it is deleted, the real one gets its popup.
function forgetPr(exerciseId, setId) {
  if (celebrated.exercises.get(exerciseId) === setId) celebrated.exercises.delete(exerciseId)
}

export default function Session() {
  const USER_ID = useUserId()
  const { sessionId } = useParams()
  const navigate = useNavigate()
  const [session, setSession] = useState(null)
  const [failed, setFailed] = useState(false)
  const [exercises, setExercises] = useState([])
  const [showExercisePicker, setShowExercisePicker] = useState(false)
  const [search, setSearch] = useState('')
  const [suggestion, setSuggestion] = useState({})
  const [prPopup, setPrPopup] = useState(null) // the set it is for
  const [showEndConfirm, setShowEndConfirm] = useState(false)
  const [prs, setPrs] = useState([]) // for the recap at the end
  const [endFlow, setEndFlow] = useState(null)
  const [endNotes, setEndNotes] = useState('')

  // Null until the timer is first started. It picks up where it was if the user left.
  const [timer, setTimer] = useState(() => readTimer(sessionId))
  const [timerMs, setTimerMs] = useState(() => elapsedMs(timer))
  const timerRunning = timer?.startedAt != null
  // Before that, show any time already saved on the session.
  const savedMs = Math.round((session?.cardio_minutes || 0) * 60) * 1000
  const timerSeconds = Math.floor((timer ? timerMs : savedMs) / 1000)

  // Only redraws the clock. The time itself comes from when the timer was started, so it is
  // right even if these ticks stop while the screen is off.
  useEffect(() => {
    if (!timerRunning) return
    const tick = () => setTimerMs(Math.floor(elapsedMs(timer) / 1000) * 1000)
    const interval = setInterval(tick, 250)
    return () => clearInterval(interval)
  }, [timer, timerRunning])

  function toggleRunning() {
    const next = toggleTimer(timer ?? { elapsed: savedMs, startedAt: null })
    saveTimer(sessionId, next)
    setTimer(next)
    setTimerMs(elapsedMs(next))
  }

  // Home makes a session the active one before it opens it. The back button can also lead to one
  // that was ended, and that must not take the place of the one in progress.
  const [inProgress] = useState(() => getActiveSession() === sessionId)
  useEffect(() => {
    if (!inProgress) navigate('/', { replace: true })
  }, [inProgress, navigate])

  useEffect(() => {
    if (!inProgress) return
    let left = false // set once this page is gone, so late results are dropped

    async function load() {
      let s
      try {
        s = await get(`/sessions/detail/${sessionId}`)
      } catch (err) {
        // The session was deleted, so there is nothing to resume.
        if (err.status !== 404) throw err
        clearTimer(sessionId)
        clearDrafts(sessionId)
        if (left) return
        setActiveSession(null)
        navigate('/', { replace: true })
        return
      }

      // if session has no exercises yet, auto-populate from today's program
      if (!left && s.session_exercises.length === 0) {
        try {
          s = await post(`/sessions/detail/${sessionId}/populate`)
        } catch {
          // couldn't read the plan, so open it empty and let the user add exercises
        }
      }
      // Shown together, so the page is drawn once and doesn't move when the suggestions come in.
      // If they can't be read, the workout still opens.
      const ids = [...new Set(s.session_exercises.map(se => se.exercise.id))]
      let suggestions = []
      try {
        suggestions = await Promise.all(ids.map(async id => [id, await fetchSuggestion(USER_ID, id, sessionId)]))
      } catch (err) {
        console.error('Suggestions failed', err)
      }
      if (left) return
      setSession(s)
      setSuggestion(Object.fromEntries(suggestions))
    }

    load().catch(() => { if (!left) setFailed(true) })
    get('/exercises').then(exs => { if (!left) setExercises(exs) }, () => {})
    return () => { left = true }
  }, [sessionId, USER_ID, navigate, inProgress])

  // Storing takes a moment, and a second tap in that time would do the same again.
  const busy = useRef(false)
  async function once(work) {
    if (busy.current) return
    busy.current = true
    try {
      await work()
    } finally {
      busy.current = false
    }
  }

  const endSession = () => once(async () => {
    if (getActiveSession() !== sessionId) return // ended already, and this page is sliding out
    const body = {}
    if (endNotes.trim()) body.notes = endNotes.trim()
    // Without a timer nothing new was timed, so minutes saved earlier are left alone.
    const cardioMs = session.is_cardio ? elapsedMs(timer) : 0
    if (cardioMs > 0) body.cardio_minutes = toMinutes(cardioMs)

    if (Object.keys(body).length > 0) {
      await patch(`/sessions/detail/${sessionId}`, body)
    }

    // Check if anything was logged or written. If not, delete it to prevent empty session clutter.
    const hasLogged = session.is_cardio
      ? cardioMs > 0 || session.cardio_minutes != null
      : session.session_exercises.some(se => se.sets?.length > 0)
    if (!hasLogged && !body.notes) {
      await del(`/sessions/${sessionId}`)
    }

    clearTimer(sessionId)
    clearDrafts(sessionId)
    setActiveSession(null)
    navigate('/', { replace: true })
  })

  const filtered = exercises.filter(nameMatcher(search))

  const refreshSuggestion = useCallback(async exerciseId => {
    const sg = await fetchSuggestion(USER_ID, exerciseId, sessionId)
    setSuggestion(prev => ({ ...prev, [exerciseId]: sg }))
  }, [USER_ID, sessionId])

  const addExercise = exerciseId => once(async () => {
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
    await refreshSuggestion(exerciseId)
  })

  // onSaved runs as soon as the set is stored, whatever happens to the steps after it.
  const logSet = useCallback(async (sessionExerciseId, exerciseId, setData, onSaved) => {
    const { is_pr, session_date, ...newSet } = await post(`/sessions/exercises/${sessionExerciseId}/sets`, setData)
    onSaved()
    const firstPr = is_pr && isFirstPr(sessionId, exerciseId, newSet.id)
    setSession(prev => ({
      ...prev,
      date: session_date,
      session_exercises: prev.session_exercises.map(se =>
        se.id === sessionExerciseId
          ? { ...se, sets: [...(se.sets || []), { ...newSet, fresh: is_pr ? 'pr' : 'set' }] }
          : se
      ),
    }))
    // Celebrate a new weight PR: a working set heavier than the previous best.
    if (firstPr) {
      setPrPopup(newSet.id)
      celebrate()       // strong congratulatory buzz
    } else {
      tapLight()        // gentle tap on a normal set
    }
    await refreshSuggestion(exerciseId)
  }, [sessionId, refreshSuggestion])

  const deletedAt = useRef(-Infinity)
  const deleteSet = useCallback(async (sessionExerciseId, exerciseId, setId) => {
    // The next set moves up under the finger, and the second half of a double tap would take it too.
    if (performance.now() - deletedAt.current < 500) return
    deletedAt.current = performance.now()
    await del(`/sessions/sets/${setId}`)
    forgetPr(exerciseId, setId)
    setPrPopup(shown => (shown === setId ? null : shown))
    setSession(prev => ({
      ...prev,
      session_exercises: prev.session_exercises.map(se =>
        se.id === sessionExerciseId
          ? { ...se, sets: se.sets.filter(s => s.id !== setId) }
          : se
      ),
    }))
    // The deleted set may have been the PR.
    await refreshSuggestion(exerciseId)
  }, [refreshSuggestion])

  async function openEnd() {
    setPrs(await get(`/sessions/detail/${sessionId}/prs`).catch(() => []))
    setPrPopup(null)
    setEndFlow(null)
    setShowEndConfirm(true)
  }

  if (failed) {
    return (
      <Page>
        <div className="flex flex-col items-center gap-4 pt-24 text-center">
          <p className="text-sm text-muted-foreground">This workout couldn't be opened. It is still stored.</p>
          <Button onClick={() => navigate('/', { replace: true })}>Back to Home</Button>
        </div>
      </Page>
    )
  }
  if (!session) return <Page loading />

  return (
    <Page>
      <div className="space-y-6">
        <div className="flex items-center justify-between gap-2">
          <button
            onClick={() => navigate('/')}
            className="flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground transition-colors"
          >
            <ArrowLeft className="h-4 w-4" />
            Back
          </button>
          <button
            className="rounded-full border border-border/80 bg-secondary/80 px-4 py-1.5 text-xs font-semibold text-red-500 transition-all hover:bg-secondary hover:text-red-400"
            onClick={openEnd}
          >
            End session
          </button>
        </div>

        {showEndConfirm && (
          <Card className="border-green-900/40 relative">
            <button 
              onClick={() => setShowEndConfirm(false)}
              aria-label="Close"
              className="absolute right-3 top-3 text-muted-foreground hover:text-foreground text-xs"
            >
              ✕
            </button>
            <CardContent className="pt-6 space-y-4">
            
              {!endFlow && (
                <div className="text-center pb-2">
                  {prs.length > 0 && <PrRecap prs={prs} />}
                  {hasUnlogged(sessionId) && (
                    <p className="mb-4 text-sm text-red-400">You typed a set that isn't logged yet.</p>
                  )}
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
            {!session.is_cardio && session.session_exercises?.length > 0 && (
              <p className="text-xs text-muted-foreground mt-1">
                {session.session_exercises.length} {session.session_exercises.length === 1 ? 'exercise' : 'exercises'}
              </p>
            )}
            {session.date !== todayLocal() && (
              <p className="mt-1 text-xs text-red-400">This workout is from another day. End it to start today's.</p>
            )}
          </div>
        </div>

        {session.is_cardio ? (
          <Card className="border-blue-900/40 bg-secondary shadow-lg">
            <CardContent className="pt-6 pb-8 space-y-6 flex flex-col items-center">
              <h3 className="text-2xl font-bold text-blue-400 text-center">Cardio Day</h3>
              {session.target_time && (
                <p className="text-sm text-muted-foreground">Target: {session.target_time} mins</p>
              )}
            
              <div className="text-6xl font-mono tracking-wider py-4 text-primary font-bold">
                {String(Math.floor(timerSeconds / 60)).padStart(2, '0')}:{String(timerSeconds % 60).padStart(2, '0')}
              </div>

              <div className="flex gap-4">
                <Button 
                  size="lg"
                  variant={timerRunning ? 'destructive' : 'default'} 
                  onClick={toggleRunning}
                  className="w-32 text-lg h-14"
                >
                  {timerRunning ? 'Stop' : (timerSeconds > 0 ? 'Resume' : 'Start')}
                </Button>
              </div>
            
              {timerSeconds > 0 && !timerRunning && (
                <p className="text-sm text-green-400 mt-2">Ready to end session when you are!</p>
              )}
            </CardContent>
          </Card>
        ) : (
          <div className="space-y-4">
            <div className="flex justify-end">
              <button
                onClick={() => { setShowExercisePicker(s => !s); setSearch('') }}
                className="rounded-full bg-primary px-5 py-2 text-xs font-semibold text-primary-foreground shadow-sm transition-all hover:bg-primary/90"
              >
                {showExercisePicker ? 'Cancel' : 'Add exercise'}
              </button>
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
                  sessionId={sessionId}
                  se={se}
                  suggestion={suggestion[se.exercise.id]}
                  onLogSet={logSet}
                  onDeleteSet={deleteSet}
                />
              ))}
            </div>
          </div>
        )}

        <Popup key={prPopup} show={prPopup != null} onClose={() => setPrPopup(null)} className="pr-popup relative">
          <PrBar stay tall />
          <div className="relative flex flex-col items-center gap-3 text-center">
            <img src={excitedHappy} alt="" className="pr-hop h-24 w-24" />
            <p className="pr-shadow text-base font-bold text-yellow-300">You hit your PR! Well done!</p>
          </div>
        </Popup>
      </div>
    </Page>
  )
}

// Memoized so searching for an exercise or logging a set doesn't draw the whole workout again.
const ExerciseBlock = memo(function ExerciseBlock({ sessionId, se, suggestion, onLogSet, onDeleteSet }) {
  const isUnilateral = se.exercise.is_unilateral
  // Starts with what was typed here before the user left, if anything.
  const [form, setForm] = useState(() => readDraft(sessionId, se.id))

  function change(fields) {
    const next = { ...form, ...fields }
    setForm(next)
    saveDraft(sessionId, se.id, next)
  }

  const typedSide = form.reps_left && !form.reps_right ? 'left' : form.reps_right && !form.reps_left ? 'right' : 'both'
  const setNumber = nextSetNumber(se.sets ?? [], typedSide, form.is_warmup)

  // Until then the field shows the last working weight from this session, or the suggestion
  // if nothing is logged yet. Working it out here means a late suggestion can't replace
  // what was typed.
  const lastWorking = se.sets?.findLast(s => !s.is_warmup)
  const defaultWeight = lastWorking ? lastWorking.weight_kg : suggestion?.suggested_weight
  const weight = form.weight_kg ?? defaultWeight ?? ''

  // Storing a set takes a moment, and a second tap in that time would log it twice.
  const logging = useRef(false)
  const stored = useRef(null) // the form that was stored last, as a tap can come before the next one is drawn

  async function handleLog() {
    if (logging.current || stored.current === form) return
    const reps = { left: wholeNumber(form.reps_left), right: wholeNumber(form.reps_right), both: wholeNumber(form.reps) }
    if (isUnilateral ? reps.left == null && reps.right == null : reps.both == null) return

    const base = {
      set_number: setNumber,
      weight_kg: parseFloat(weight) || null,
      rir: wholeNumber(form.rir),
      is_warmup: form.is_warmup,
      notes: form.notes || null,
    }
    
    // The weight stays in the form for the next set. It isn't a draft: coming back later shows
    // the last working weight anyway.
    function finish() {
      stored.current = form
      setForm(f => ({ ...EMPTY_FORM, weight_kg: f.weight_kg ?? weight }))
      saveDraft(sessionId, se.id, EMPTY_FORM)
    }

    const log = (data, onSaved) => onLogSet(se.id, se.exercise.id, data, onSaved)
    logging.current = true
    try {
      if (isUnilateral) {
        // One left row and one right row (if filled), same set_number. Left reps go once they
        // are saved, so if the right side then fails, only that one is still there to log.
        if (reps.left != null) {
          const finishLeft = () => {
            stored.current = form
            setForm(f => ({ ...f, weight_kg: f.weight_kg ?? weight, reps_left: '' }))
            saveDraft(sessionId, se.id, { ...form, weight_kg: weight, reps_left: '' })
          }
          await log({ ...base, reps: reps.left, side: 'left' }, reps.right != null ? finishLeft : finish)
        }
        if (reps.right != null) {
          await log({ ...base, reps: reps.right, side: 'right' }, finish)
        }
      } else {
        await log({ ...base, reps: reps.both, side: 'both' }, finish)
      }
    } finally {
      logging.current = false
    }
  }

  // Working sets done = distinct set numbers (a unilateral set is two rows but one set).
  const setsDone = se.sets?.length
    ? new Set(se.sets.filter(s => !s.is_warmup).map(s => s.set_number)).size
    : 0
  const repTarget = se.target_reps_min
    ? `${se.target_reps_min}-${se.target_reps_max} reps`
    : null

  let setStatus = { text: `${setsDone}/${se.target_sets} sets`, cls: 'text-muted-foreground' }
  if (se.target_sets != null) {
    const diff = setsDone - se.target_sets
    if (diff > 0) setStatus.text += ` · +${diff} extra`
    else if (diff < 0) setStatus.text += ` · ${-diff} short`
  } else {
    setStatus = { text: `${setsDone} set${setsDone === 1 ? '' : 's'}`, cls: 'text-muted-foreground' }
  }

  return (
    <div className="py-4">
      <div className="mb-4">
        <h3 className="text-lg font-medium">{se.exercise.name}</h3>
        <div className="flex gap-3 mt-1 flex-wrap items-center">
          <p className={`text-xs font-medium ${setStatus.cls}`}>{setStatus.text}</p>
          {repTarget && <p className="text-xs text-muted-foreground">{repTarget}</p>}
          {suggestion && <p className="text-xs text-primary/80">{suggestion.reason}</p>}
        </div>
      </div>
      <div className="space-y-5">
        {se.sets?.length > 0 && (
          <div className="space-y-1">
            {se.sets.map(s => (
              <div key={s.id} className={`relative flex items-center justify-between text-sm py-2 border-b border-border/40 last:border-0 ${s.fresh ? 'set-in' : ''} ${s.fresh === 'pr' ? 'pr-row' : ''}`}>
                {s.fresh === 'pr' && <PrBar className="-inset-x-2 inset-y-px rounded-lg" />}
                <span className="pr-ink relative text-muted-foreground font-medium w-16">
                  Set {shownNumber(se.sets, s.set_number)}{s.is_warmup ? ' (W)' : ''}
                  {s.fresh && <Check className="set-tick absolute right-0 top-0.5 h-4 w-4 text-primary" aria-hidden="true" />}
                </span>
                <div className="pr-ink relative flex-1 text-left px-2">
                  <div className="text-foreground">
                    {s.side !== 'both' && (
                      <span className="text-muted-foreground mr-1">{s.side === 'left' ? 'L' : 'R'}</span>
                    )}
                    {s.weight_kg ?? 0}kg × {s.reps}{s.rir != null ? <span className="text-muted-foreground ml-1">@ RIR {s.rir}</span> : ''}
                  </div>
                  {s.notes && <div className="text-xs text-muted-foreground mt-0.5">{s.notes}</div>}
                </div>
                {s.fresh === 'pr' && <span className="pr-tag relative shrink-0 text-xs font-bold text-white">New PR</span>}
                <button
                  onClick={() => onDeleteSet(se.id, se.exercise.id, s.id)}
                  aria-label={`Delete set ${shownNumber(se.sets, s.set_number)}`}
                  className="pr-ink relative text-muted-foreground/50 hover:text-red-400 text-lg px-2"
                >
                  ×
                </button>
              </div>
            ))}
          </div>
        )}

        <div className="space-y-4">
          {suggestion?.double_progression && (
            <div className={`rounded-lg px-3 py-2.5 text-sm border-l-2 ${
              suggestion.double_progression.level === 'add'
                ? 'bg-secondary/30 border-primary/50 text-foreground'
                : 'bg-secondary/30 border-border text-foreground'
            }`}>
              {suggestion.double_progression.message}
            </div>
          )}
          {(suggestion?.pr || suggestion?.last_session) && (
            <div className={`grid gap-2 text-xs ${suggestion?.pr && suggestion?.last_session ? 'grid-cols-2' : 'grid-cols-1'}`}>
              {suggestion.pr && (
                <div className="bg-secondary/30 p-2.5 rounded-xl border border-border/50">
                  <p className="text-muted-foreground font-medium mb-1 flex items-center gap-1 uppercase tracking-wider text-[10px]">Personal Best</p>
                  <p className="text-foreground font-medium"><CountUp value={suggestion.pr.weight_kg} />kg × {suggestion.pr.reps}</p>
                  <p className="text-muted-foreground text-[10px] mt-0.5">{suggestion.pr.date}</p>
                </div>
              )}
              {suggestion.last_session && (
                <div className="bg-secondary/30 p-2.5 rounded-xl border border-border/50">
                  <p className="text-muted-foreground font-medium mb-1 flex items-center gap-1 uppercase tracking-wider text-[10px]">Last Time</p>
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

          <div className="pt-2">
            <p className="text-xs font-medium text-muted-foreground uppercase tracking-wider mb-3">Log set {shownNumber(se.sets ?? [], setNumber)}</p>
            <div className={`grid gap-2 mb-2 ${isUnilateral ? 'grid-cols-4' : 'grid-cols-3'}`}>
              <div className="space-y-1">
                <label className="text-[10px] text-muted-foreground uppercase pl-1">Weight (kg)</label>
                <Input
                  type="number"
                  placeholder="0"
                  value={weight}
                  onChange={e => change({ weight_kg: e.target.value })}
                  className="bg-secondary/50 border-0 h-11 text-center text-base focus-visible:ring-1"
                />
              </div>

              {isUnilateral ? (
                <>
                  <div className="space-y-1">
                    <label className="text-[10px] text-muted-foreground uppercase pl-1">L Reps</label>
                    <Input
                      type="number"
                      placeholder="0"
                      value={form.reps_left}
                      onChange={e => change({ reps_left: e.target.value })}
                      className="bg-secondary/50 border-0 h-11 text-center text-base focus-visible:ring-1"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-[10px] text-muted-foreground uppercase pl-1">R Reps</label>
                    <Input
                      type="number"
                      placeholder="0"
                      value={form.reps_right}
                      onChange={e => change({ reps_right: e.target.value })}
                      className="bg-secondary/50 border-0 h-11 text-center text-base focus-visible:ring-1"
                    />
                  </div>
                </>
              ) : (
                <div className="space-y-1">
                  <label className="text-[10px] text-muted-foreground uppercase pl-1">Reps</label>
                  <Input
                    type="number"
                    placeholder="0"
                    value={form.reps}
                    onChange={e => change({ reps: e.target.value })}
                    className="bg-secondary/50 border-0 h-11 text-center text-base focus-visible:ring-1"
                  />
                </div>
              )}

              {/* One RIR for the set, saved on both sides of a unilateral one. */}
              <div className="space-y-1">
                <label className="text-[10px] text-muted-foreground uppercase pl-1">RIR (Opt)</label>
                <Input
                  type="number"
                  placeholder="-"
                  value={form.rir}
                  onChange={e => change({ rir: e.target.value })}
                  className="bg-secondary/50 border-0 h-11 text-center text-base focus-visible:ring-1"
                />
              </div>
            </div>
            
            <div className="flex gap-2 mb-3">
              <Input
                placeholder="Notes for this set..."
                value={form.notes}
                onChange={e => change({ notes: e.target.value })}
                className="bg-secondary/50 border-0 text-sm h-10 flex-1"
              />
            </div>

            <div className="flex items-center justify-between">
              <label className="flex items-center gap-2 text-sm text-muted-foreground select-none cursor-pointer">
                <input
                  type="checkbox"
                  checked={form.is_warmup}
                  onChange={e => change({ is_warmup: e.target.checked })}
                  className="w-4 h-4 rounded-full border-border text-primary focus:ring-primary"
                />
                Warm-up set
              </label>
              <Button onClick={handleLog} size="sm" className="px-6 font-medium rounded-full h-10 w-24">Log</Button>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
})
