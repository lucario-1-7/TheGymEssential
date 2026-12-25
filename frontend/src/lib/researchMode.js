import { createContext, useCallback, useContext } from 'react'
import { useNavigate } from 'react-router-dom'
import { tapLight } from './haptics.js'
import { researchTabs } from './nav.js'

// Research is a layer over the tracker with addresses of its own. Opening it adds one entry to the
// history, changing tabs replaces that entry, and a report adds one more. So going back through
// them always ends on the tracker page the user left, and the tracker's history is untouched.

export const isResearch = pathname => /^\/research(\/|$)/.test(pathname)
const isReport = pathname => pathname.startsWith('/research/report/')

// open:     Research is the current mode. The tracker can't see that in its own location, which
//           stays at the page it was left on.
// moving:   it is still wiping in or out
// navigate: App's own, because the one that pages in App's <Routes> get ignores flushSync
export const ResearchContext = createContext({ open: false, moving: false, navigate: null })

// The Research half of the switch on Home, where the wipe starts and ends.
export const researchButton = { current: null }

export const countLabel = count => (count > 99 ? '99+' : count)

let code = null
export function loadResearch() {
  code ??= import('../research/screens.js').catch(error => {
    code = null // so that the next try starts over
    throw error
  })
  return code
}

const TAB_KEY = 'tge.researchTab'
export const lastTab = () => Math.max(0, researchTabs.findIndex(t => t.to === localStorage.getItem(TAB_KEY)))
export function rememberTab(index) {
  try {
    localStorage.setItem(TAB_KEY, researchTabs[index].to)
  } catch { /* storage is full, so Research opens on the tab it knew */ }
}

// Going back takes a moment. A second tap in that time would go back twice.
let goingBack = false
function goBack() {
  if (goingBack) return
  goingBack = true
  window.addEventListener('popstate', () => { goingBack = false }, { once: true })
  window.history.back()
}

// Train is in the same place as a report's Back button, so the second half of a double tap
// there must not count as a tap on Train.
const DOUBLE_TAP = 400
let closedAt = -DOUBLE_TAP

// Does nothing if no report is open.
export function closeReport() {
  if (!isReport(window.location.pathname)) return
  closedAt = performance.now()
  goBack()
}
export const useCloseReport = () => closeReport

// Opens a report over the current tab. A second one takes the place of the first, so there is
// never more than one to close.
export function useOpenReport() {
  const navigate = useNavigate()
  return useCallback(id => {
    navigate(`/research/report/${encodeURIComponent(id)}`, { replace: isReport(window.location.pathname) })
  }, [navigate])
}

export function useSwitchMode() {
  const { navigate } = useContext(ResearchContext)
  return mode => {
    // The address is already right when a second tap comes in, even if the screen isn't yet.
    if (isResearch(window.location.pathname) === (mode === 'research')) return
    if (mode === 'train' && performance.now() - closedAt < DOUBLE_TAP) return
    tapLight()
    // At once, so that a tap right after it can't open a tracker page on top of Research.
    if (mode === 'research') navigate(researchTabs[lastTab()].to, { flushSync: true })
    else goBack()
  }
}

// The app always starts in the tracker. After a reload in Research the tracker's entry is still
// in the history, so go back to it. If there is none, this entry becomes Home.
export function startInTracker(start) {
  const { pathname } = window.location
  if (!isResearch(pathname)) return start()
  const added = isReport(pathname) ? 2 : 1
  if (window.history.state?.idx >= added) {
    window.addEventListener('popstate', start, { once: true })
    window.history.go(-added)
  } else {
    window.history.replaceState(null, '', '/')
    start()
  }
}
