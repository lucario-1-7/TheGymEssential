import { useContext, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useNavigate } from 'react-router-dom'
import { get, post } from '../api/index.js'
import { DAYS } from '../constants/days.js'
import { getActiveSession, setActiveSession } from '../lib/activeSession.js'
import { PageTransitionContext } from '../lib/pageTransition.js'
import { clearTimer, readTimer } from '../lib/sessionTimer'
import { clearDrafts, hasUnlogged } from '../lib/setDrafts'
import { todayLocal } from '../local/analytics.js'
import { useUserId } from '../auth/AuthContext'
import { Button } from '../components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '../components/ui/card'
import { ResearchContext } from '../lib/researchMode.js'
import ModeSwitch from '../components/ModeSwitch'
import Page from '../components/Page'
import WeeklySets from '../components/WeeklySets'
import angryEmoji from '../assets/angry-emoji.png'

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

// The app can stay open overnight, and everything on Home is about today.
export default function Dashboard() {
  const [today, setToday] = useState(todayLocal)
  useEffect(() => {
    const onReturn = () => setToday(todayLocal())
    document.addEventListener('visibilitychange', onReturn)
    return () => document.removeEventListener('visibilitychange', onReturn)
  }, [])
  return <Home key={today} />
}

function Home() {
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

  const wantedPeriod = useRef('week') // the one tapped last, whatever arrives after that

  useEffect(() => {
    if (!canFetch) return

    // A workout that was opened on an earlier day and never used would only keep today's from being
    // started. At night it may still be going on.
    async function dropUnused() {
      const id = getActiveSession()
      if (!id || new Date().getHours() < 4 || readTimer(id) || hasUnlogged(id)) return
      const session = await get(`/sessions/detail/${id}`)
      const used = session.notes || session.cardio_minutes != null || session.session_exercises.some(se => se.sets.length > 0)
      if (used || session.date >= todayLocal() || getActiveSession() !== id) return
      setActiveSession(null) // and with that, reading the list of workouts deletes it
      setActiveSessionId(null)
    }

    async function sameDayLastTime() {
      const sessions = await get(`/sessions/${USER_ID}`)
      const currentDayOfWeek = new Date().getDay()
      const todayStr = todayLocal()
      const sameDaySession = sessions.find(s => {
        // Midday local time, so the weekday is right in every time zone.
        const sDate = new Date(s.date + 'T12:00:00')
        return sDate.getDay() === currentDayOfWeek && s.date !== todayStr
      })
      if (!sameDaySession) return []
      const thatDay = await get(`/sessions/${USER_ID}/by-date?date=${sameDaySession.date}`)
      return thatDay.flatMap(s => s.session_exercises)
    }

    // Shown together once all of it is in, so Home changes at most once. A part that fails
    // is left out. No plan is null, one that couldn't be read is undefined.
    Promise.all([
      dropUnused().catch(() => {}).then(sameDayLastTime).catch(() => []),
      get(`/programs/${USER_ID}/today`).catch(err => (err.status === 404 ? null : undefined)),
      // Active program's days, for the "doing a different workout?" picker.
      get(`/programs/${USER_ID}`).then(ps => ps.find(p => p.is_active) || null).catch(() => undefined),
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
      if (wantedPeriod.current === 'week') {
        setVolume(weekVolume)
        setVolumePeriod('week')
      }
      setLoading(false)
    })
  }, [USER_ID, canFetch])

  // Fetch before switching, so the old bars stay up until the new ones are ready.
  async function changePeriod(period) {
    wantedPeriod.current = period
    const sets = await get(`/volume/${USER_ID}?period=${period}`)
    if (wantedPeriod.current !== period) return
    setVolume(sets)
    setVolumePeriod(period)
  }

  // A second tap while the workout is being stored, or before its page has slid in, would start
  // another one and drop the first.
  const starting = useRef(false)
  async function start(create) {
    const current = getActiveSession()
    if (current) { setActiveSessionId(current); return }
    if (starting.current) return
    starting.current = true
    try {
      openSession(await create())
    } finally {
      starting.current = false
    }
  }

  function openSession(id) {
    setActiveSession(id)
    if (window.location.pathname === '/') navigate(`/session/${id}`)
    else setActiveSessionId(id) // Research was opened in the meantime, so Home offers to resume it
  }

  const startSession = () => start(async () => {
    // Read again, in case it is past midnight.
    const plan = await get(`/programs/${USER_ID}/today`).catch(() => null)
    const session = await post(`/sessions/${USER_ID}`, {
      date: todayLocal(),
      is_cardio: plan?.is_cardio && !plan.is_rest,
      target_time: plan?.target_time,
    })
    return session.id
  })

  // Start today's session but populated from a chosen program day (not today's).
  // Pre-filling the exercises means the Session screen skips its auto-populate.
  const startSessionWithDay = day => start(async () => {
    const session = await post(`/sessions/${USER_ID}`, {
      date: todayLocal(),
      is_cardio: day.is_cardio,
      target_time: day.target_time,
    })
    setActiveSession(session.id) // before anything is in it, or it would be cleaned up as an empty one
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
    return session.id
  })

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
    try {
      await post(`/missed/${USER_ID}/answer`, { reason: missedReason.trim() })
      setMissedDone(true)
    } finally {
      setMissedPending([]) // if it failed, this must not cover the app. Home asks again next time.
    }
  }

  const todayName = DAYS[new Date().getDay() === 0 ? 6 : new Date().getDay() - 1]
  const dateLabel = new Date().toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' })
  const planLabel = todayPlan?.is_rest || todayPlan?.is_cardio ? null : todayPlan?.label
  // The same weekday can have had another plan, so only what is planned today. Working sets only, and
  // a unilateral set is two rows with one number.
  const planned = new Set(todayPlan?.exercises?.map(ex => ex.exercise.id))
  const lastTime = (lastWeekSession ?? []).filter(se => planned.has(se.exercise.id)).flatMap(se => {
    const working = se.sets.filter(s => !s.is_warmup)
    return working.length ? [{
      id: se.id,
      name: se.exercise.name,
      sets: new Set(working.map(s => s.set_number)).size,
      top: Math.max(...working.map(s => s.weight_kg || 0)),
    }] : []
  })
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
                    <Button onClick={submitMissedReason} disabled={!missedReason.trim()} className="w-full">Submit</Button>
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
              {dateLabel}{planLabel ? ` · ${planLabel}` : ''}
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
              <p className="text-sm text-muted-foreground">
                {todayPlan === undefined || activeProgram === undefined
                  ? "Your program couldn't be read."
                  : activeProgram ? 'Nothing planned for today.' : 'No active program. Set one in My Workouts.'}
              </p>
            )}
            {todayPlan?.is_rest && (
              <p className="text-sm text-muted-foreground">Rest day. Recover well.</p>
            )}
            {todayPlan && !todayPlan.is_rest && (
              <div className="space-y-2">
                {planLabel && (
                  <p className="mb-3 text-sm text-muted-foreground">{planLabel}</p>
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
                    <div key={i} className="flex items-center justify-between gap-3 rounded-lg bg-secondary px-3 py-2">
                      <p className="text-sm">{ex.exercise.name}</p>
                      <p className="shrink-0 text-xs text-muted-foreground">
                        {ex.target_sets} sets · {ex.target_reps_min}-{ex.target_reps_max} reps
                      </p>
                    </div>
                  ))
                )}

                {lastTime.length > 0 && (
                  <div className="my-4 rounded-lg border border-border bg-secondary/60 p-3">
                    <p className="mb-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">Last time you did this ({lastWeekSession.date})</p>
                    <div className="space-y-1.5">
                    {lastTime.map(ex => (
                      <div key={ex.id} className="flex items-center justify-between gap-3 text-xs">
                        <span className="text-foreground">{ex.name}</span>
                        <span className="shrink-0 text-muted-foreground">
                          {ex.sets} {ex.sets === 1 ? 'set' : 'sets'}{ex.top > 0 ? ` (Top: ${ex.top}kg)` : ''}
                        </span>
                      </div>
                    ))}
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
                        <span>{(!d.is_cardio && d.label) || DAYS[d.day_of_week]}</span>
                        <span className="text-xs text-muted-foreground">
                          {d.is_cardio ? `Cardio${d.target_time ? ` (${d.target_time}m)` : ''}` : `${d.exercises.length} ${d.exercises.length === 1 ? 'exercise' : 'exercises'}`}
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
                    {volume.total_sets} total {volume.total_sets === 1 ? 'set' : 'sets'}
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
