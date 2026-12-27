// The workout in progress, remembered across page changes and restarts.
const KEY = 'tge.activeSession'

export function getActiveSession() {
  return localStorage.getItem(KEY)
}

export function setActiveSession(id) {
  if (id) localStorage.setItem(KEY, id)
  else localStorage.removeItem(KEY)
}
