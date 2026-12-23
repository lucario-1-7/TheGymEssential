// Cardio timer kept in localStorage, one per session. It stores when the timer was started
// rather than counting ticks, so it stays right while the screen is off or the app is closed.
// A timer is { elapsed: ms from finished runs, startedAt: when this run began, or null }.

const timerKey = (sessionId) => `tge.sessionTimer.${sessionId}`

export function readTimer(sessionId) {
  try {
    const t = JSON.parse(localStorage.getItem(timerKey(sessionId)))
    return Number.isFinite(t?.elapsed) ? { elapsed: t.elapsed, startedAt: t.startedAt ?? null } : null
  } catch {
    return null
  }
}

export function saveTimer(sessionId, timer) {
  localStorage.setItem(timerKey(sessionId), JSON.stringify(timer))
}

export function clearTimer(sessionId) {
  localStorage.removeItem(timerKey(sessionId))
}

export function elapsedMs(timer, now = Date.now()) {
  if (!timer) return 0
  // Never negative, in case the phone's clock was moved back.
  return timer.elapsed + (timer.startedAt == null ? 0 : Math.max(0, now - timer.startedAt))
}

export function toggleTimer(timer, now = Date.now()) {
  return { elapsed: elapsedMs(timer, now), startedAt: timer?.startedAt == null ? now : null }
}

// Minutes as saved on the session. A few seconds still count, so they don't show as 0.
export function toMinutes(ms) {
  return Math.max(0.1, +(ms / 60000).toFixed(1))
}
