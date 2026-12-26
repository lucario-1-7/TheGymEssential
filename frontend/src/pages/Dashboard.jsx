import { useContext, useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { useNavigate } from 'react-router-dom'
import { get, post } from '../api/index.js'
import { PageTransitionContext } from '../lib/pageTransition.js'
import { clearTimer } from '../lib/sessionTimer'
import { clearDrafts } from '../lib/setDrafts'
import { todayLocal } from '../local/analytics.js'
import { useUserId } from '../auth/AuthContext'
import { Button } from '../components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '../components/ui/card'
import { ResearchContext } from '../lib/researchMode.js'
import ModeSwitch from '../components/ModeSwitch'
import Page from '../components/Page'
import WeeklySets from '../components/WeeklySets'
import { getActiveSession, setActiveSession } from './Session'
import angryEmoji from '../assets/angry-emoji.png'

const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']

const VOLUME_PERIODS = [
  { key: 'week', label: 'This week' },
  { key: 'all',  label: 'All time'  },
]

// What Home last showed. Coming back shows it at once, while the effect below fetches fresh
// data, so Home never slides in empty. Only used on the same day, since the plan is for today.
let lastHome = null

// Waits until Research is off the screen. The missed workout prompt would take the keyboard from
// behind it, or open the keyboard in the middle of the wipe.
function TrainOnly({ children }) {
  const { open, moving } = useContext(ResearchContext)
  return open || moving ? null : children
}

export default function Dashboard() {
  const [saved] = useState(() => (lastHome?.date === todayLocal() ? lastHome : null))
  const USER_ID = useUserId()
  const [loading, setLoading] = useState(!saved)
  const [todayPlan, setTodayPlan] = useState(saved?.today ?? null)
  const [lastWeekSession, setLastWeekSession] = useState(saved?.lastTime ?? null)
  const [missedPending, setMissedPending] = useState([])
  const [missedReason, setMissedReason] = useState('')
  const [missedDone, setMissedDone] = useState(false)
  const [volume, setVolume] = useState(saved?.weekVolume ?? null)
  const [volumePeriod, setVolumePeriod] = useState('week')
  const [weeks, setWeeks] = useState(saved?.weeks ?? null)
  const [activeProgram, setActiveProgram] = useState(saved?.program ?? null)
  const [showDayPicker, setShowDayPicker] = useState(false)
  const [activeSessionId, setActiveSessionId] = useState(() => getActiveSession())
  const navigate = useNavigate()

  // With something to show already, fetching can wait until the page has stopped sliding.
  const { settled } = useContext(PageTransitionContext)
  const canFetch = !saved || settled

  useEffect(() => {
    if (!canFetch) return

    async function sameDayLastTime() {
      const sessions = await get(`/sessions/${USER_ID}`)
      const currentDayOfWeek = new Date().getDay()
      const todayStr = todayLocal()
      const sameDaySession = sessions.find(s => {
        // Midday local time, so the weekday is right in every time zone.
        const sDate = new Date(s.date + 'T12:00:00')
        return sDate.getDay() === currentDayOfWeek && s.date !== todayStr
      })
      return sameDaySession ? get(`/sessions/detail/${sameDaySession.id}`) : null
    }

    // Shown together once all of it is in, so Home changes at most once. A part that fails
    // is left out.
    Promise.all([
      sameDayLastTime().catch(() => null),
      get(`/programs/${USER_ID}/today`).catch(() => null),
      // Active program's days, for the "doing a different workout?" picker.
      get(`/programs/${USER_ID}`).then(ps => ps.find(p => p.is_active) || null).catch(() => null),
      // Detect skipped scheduled sessions since the last time you trained.
      post(`/missed/${USER_ID}/scan`).catch(() => []),
      get(`/volume/${USER_ID}?period=week`).catch(() => null),
      get(`/volume/${USER_ID}/weeks`).catch(() => null),
    ]).then(([lastTime, today, program, missed, weekVolume, setsByWeek]) => {
      lastHome = { date: todayLocal(), lastTime, today, program, weekVolume, weeks: setsByWeek }
      setWeeks(setsByWeek)
      setLastWeekSession(lastTime)
      setTodayPlan(today)
      setActiveProgram(program)
      setMissedPending(missed)
      setVolume(weekVolume)
      setVolumePeriod('week')
      setLoading(false)
    })
  }, [USER_ID, canFetch])

  // Fetch before switching, so the old bars stay up until the new ones are ready.
  async function changePeriod(period) {
    setVolume(await get(`/volume/${USER_ID}?period=${period}`))
    setVolumePeriod(period)
  }

  function openSession(id) {
    setActiveSession(id)
    if (window.location.pathname === '/') navigate(`/session/${id}`)
    else setActiveSessionId(id) // Research was opened in the meantime, so Home offers to resume it
  }

  async function startSession() {
    const today = todayLocal()
    const session = await post(`/sessions/${USER_ID}`, { 
      date: today,
      is_cardio: todayPlan?.is_cardio,
      target_time: todayPlan?.target_time,
    })
    openSession(session.id)
  }

  // Start today's session but populated from a chosen program day (not today's).
  // Pre-filling the exercises means the Session screen skips its auto-populate.
  async function startSessionWithDay(day) {
    const today = todayLocal()
    const session = await post(`/sessions/${USER_ID}`, { 
      date: today,
      is_cardio: day.is_cardio,
      target_time: day.target_time,
    })
    // A cardio session only shows a timer, so any exercises would be hidden in it.
    for (const [i, ex] of (day.is_cardio ? [] : day.exercises).entries()) {
      await post(`/sessions/detail/${session.id}/exercises`, {
        exercise_id: ex.exercise.id,
        order_index: i,
        target_sets: ex.target_sets,
        target_reps_min: ex.target_reps_min,
        target_reps_max: ex.target_reps_max,
      })
    }
    openSession(session.id)
  }

  // The workout can be gone, after restoring a backup for example. The session page would come
  // straight back here then, and Home would go on offering to resume it.
  async function resumeSession() {
    try {
      await get(`/sessions/detail/${activeSessionId}`)
    } catch (err) {
      if (err.status === 404) {
        clearTimer(activeSessionId)
        clearDrafts(activeSessionId)
        setActiveSession(null)
        setActiveSessionId(null)
        return
      }
    }
    // The second half of a double tap gets here when Home has already been left.
    if (window.location.pathname === '/') navigate(`/session/${activeSessionId}`)
  }

  async function submitMissedReason() {
    if (!missedReason.trim()) return
    await post(`/missed/${USER_ID}/answer`, { reason: missedReason.trim() })
    setMissedPending([])
    setMissedDone(true)
  }

  const todayName = DAYS[new Date().getDay() === 0 ? 6 : new Date().getDay() - 1]
  const dateLabel = new Date().toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' })
  const trainingDays = activeProgram?.days?.filter(d => !d.is_rest && (d.exercises?.length || d.is_cardio)) || []

  return (
    <Page loading={loading}>
      <div className="space-y-6">
        <ModeSwitch />

        {/* In a portal, so it covers the screen even while this page is sliding in. */}
        {(missedPending.length > 0 || missedDone) && <TrainOnly>{createPortal(
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-6">
            <Card className="w-full max-w-md">
              <CardContent className="space-y-4 pt-6">
                {!missedDone ? (
                  <>
                    <img src={angryEmoji} alt="" className="mx-auto h-20 w-20" />
                    <h3 className="text-center text-lg font-medium tracking-wide text-destructive">
                      WHY DID YOU MISS THE LAST SESSION
                    </h3>
                    {missedPending.length > 1 && (
                      <p className="text-xs text-muted-foreground">
                        You skipped {missedPending.length} scheduled sessions.
                      </p>
                    )}
                    <textarea
                      value={missedReason}
                      onChange={e => setMissedReason(e.target.value)}
                      rows={3}
                      placeholder="Your reason..."
                      className="w-full rounded-md border border-border bg-secondary p-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      autoFocus
                    />
                    <Button onClick={submitMissedReason} className="w-full">Submit</Button>
                  </>
                ) : (
                  <>
                    <p className="text-center text-lg font-medium">Don't let that happen again</p>
                    <Button onClick={() => setMissedDone(false)} className="w-full">Got it</Button>
                  </>
                )}
              </CardContent>
            </Card>
          </div>,
          document.body,
        )}</TrainOnly>}

        {/* Active session banner */}
        {activeSessionId && (
          <div className="flex items-center justify-between gap-3 rounded-xl border border-green-900/40 bg-green-950/20 px-4 py-3">
            <div>
              <p className="text-sm font-medium text-green-400">Session in progress</p>
              <p className="text-xs text-muted-foreground">You have an unfinished workout</p>
            </div>
            <Button size="sm" onClick={resumeSession}>Resume</Button>
          </div>
        )}

        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-2xl font-medium">Ready to chadmaxx?</h2>
            <p className="mt-1 text-sm text-muted-foreground">
              {dateLabel}{todayPlan?.label ? ` · ${todayPlan.label}` : ''}
            </p>
          </div>
          {!activeSessionId && <Button onClick={startSession}>Start session</Button>}
        </div>

        {/* Today's workout plan */}
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-base">Today, {todayName}</CardTitle>
          </CardHeader>
          <CardContent>
            {!todayPlan && (
              <p className="text-sm text-muted-foreground">No active program. Set one in My Workouts.</p>
            )}
            {todayPlan?.is_rest && (
              <p className="text-sm text-muted-foreground">Rest day. Recover well.</p>
            )}
            {todayPlan && !todayPlan.is_rest && (
              <div className="space-y-2">
                {todayPlan.label && (
                  <p className="mb-3 text-sm text-muted-foreground">{todayPlan.label}</p>
                )}
                {todayPlan.is_cardio ? (
                  <div className="rounded-lg bg-blue-900/20 border border-blue-900/30 px-4 py-6 text-center">
                    <p className="text-lg font-bold text-blue-400">Cardio Day</p>
                    {todayPlan.target_time && (
                      <p className="text-sm text-muted-foreground mt-1">{todayPlan.target_time} mins target</p>
                    )}
                  </div>
                ) : (
                  todayPlan.exercises.map((ex, i) => (
                    <div key={i} className="flex items-center justify-between rounded-lg bg-secondary px-3 py-2">
                      <p className="text-sm">{ex.exercise.name}</p>
                      <p className="text-xs text-muted-foreground">
                        {ex.target_sets} sets · {ex.target_reps_min}-{ex.target_reps_max} reps
                      </p>
                    </div>
                  ))
                )}

                {lastWeekSession && (
                  <div className="my-4 rounded-lg border border-border bg-secondary/60 p-3">
                    <p className="mb-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">Last time you did this ({lastWeekSession.date})</p>
                    <div className="space-y-1.5">
                    {lastWeekSession.session_exercises?.map((se, idx) => {
                      const topWeight = se.sets.length > 0 ? Math.max(...se.sets.map(s => s.weight_kg || 0)) : 0
                      return (
                        <div key={idx} className="flex items-center justify-between text-xs">
                          <span className="text-foreground">{se.exercise.name}</span>
                          <span className="text-muted-foreground">
                            {se.sets.length} sets {topWeight > 0 ? ` (Top: ${topWeight}kg)` : ''}
                          </span>
                        </div>
                      )
                    })}
                    </div>
                  </div>
                )}

                <Button className="mt-2 w-full" onClick={activeSessionId ? resumeSession : startSession}>
                  {activeSessionId ? 'Resume session' : "Start today's session"}
                </Button>
              </div>
            )}

            {/* Hidden during a session: starting another would drop the one in progress. */}
            {!activeSessionId && trainingDays.length > 0 && (
              <div className="mt-4 border-t border-border pt-3">
                <button
                  onClick={() => setShowDayPicker(s => !s)}
                  className="text-xs text-primary hover:underline"
                >
                  Doing a different workout?
                </button>
                {showDayPicker && (
                  <div className="mt-2 space-y-1">
                    {trainingDays.map(d => (
                      <button
                        key={d.id}
                        onClick={() => startSessionWithDay(d)}
                        className="flex w-full items-center justify-between rounded-lg bg-secondary px-3 py-2 text-sm transition-colors hover:bg-muted"
                      >
                        <span>{d.label || DAYS[d.day_of_week]}</span>
                        <span className="text-xs text-muted-foreground">
                          {d.is_cardio ? `Cardio${d.target_time ? ` (${d.target_time}m)` : ''}` : `${d.exercises.length} exercises`}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
          </CardContent>
        </Card>

        {/* Per-muscle volume tracker — the centerpiece. */}
        <Card>
          <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 space-y-0 pb-2">
            <CardTitle className="text-lg">Volume by muscle</CardTitle>
            <div className="flex gap-1">
              {VOLUME_PERIODS.map(p => (
                <button
                  key={p.key}
                  onClick={() => changePeriod(p.key)}
                  className={`rounded-md px-2.5 py-1 text-xs transition-colors ${
                    volumePeriod === p.key ? 'bg-primary/15 text-primary' : 'text-muted-foreground hover:bg-accent'
                  }`}
                >
                  {p.label}
                </button>
              ))}
            </div>
          </CardHeader>
          <CardContent className="space-y-4">
            {volume && volume.muscles.length === 0 && (
              <p className="text-sm text-muted-foreground">No sets logged in this period.</p>
            )}
            {volume && volume.muscles.length > 0 && (() => {
              const max = Math.max(...volume.muscles.map(m => m.sets))
              return (
                <>
                  <p className="text-xs uppercase tracking-wide text-muted-foreground">
                    {volume.total_sets} total sets
                  </p>
                  <div className="space-y-3.5">
                    {volume.muscles.map(m => (
                      <div key={m.muscle}>
                        <div className="mb-1.5 flex items-center justify-between text-sm">
                          <span className="capitalize">{m.muscle}</span>
                          <span className="tnum text-muted-foreground">{m.sets}</span>
                        </div>
                        <div className="h-2.5 overflow-hidden rounded-full bg-muted">
                          <div
                            className="grow-bar h-full rounded-full bg-primary"
                            style={{ transform: `translateX(${max ? (m.sets / max) * 100 - 100 : -100}%)` }}
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                </>
              )
            })()}
          </CardContent>
        </Card>

        {/* Says nothing until there is an earlier week to compare with. */}
        {weeks?.slice(0, -1).some(week => week.sets > 0) && (
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-lg">Sets per week</CardTitle>
            </CardHeader>
            <CardContent>
              <WeeklySets weeks={weeks} />
            </CardContent>
          </Card>
        )}
      </div>
    </Page>
  )
}
