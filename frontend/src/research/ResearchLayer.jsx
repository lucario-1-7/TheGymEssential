import { startTransition, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useLocation, useMatch } from 'react-router-dom'
import ModeSwitch from '../components/ModeSwitch'
import { useBackButton } from '../lib/backButton.js'
import { loadHaptics } from '../lib/haptics.js'
import { canSlide, researchTabs } from '../lib/nav.js'
import { closeReport, loadResearch, researchButton } from '../lib/researchMode.js'
import { useStatusBarColor } from './android.js'
import Guard from '../components/Guard'
import Sheet from './Sheet'
import TabBar from './TabBar'
import { endWipe, rehearse, wipe } from './wipe.js'

const WIPE_IN = 360
const WIPE_OUT = 300
const SETTLED = 1200
const REHEARSAL = 200
const QUIET = 500

const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches

// Research mode, a layer over the tracker with its own scrolling and tab bar. It opens and closes
// with a circle that grows from the Research half of the switch. The frame (background, switch and
// tab bar) is always here, so the wipe starts on the tap. The pages in it are built soon after the
// app has started, or right after the first wipe if the tap comes sooner.
//
// open:   Research is the current mode
// moving: the wipe is on its way, in when open and out when not
export default function ResearchLayer({ open, moving, onLanded }) {
  const layer = useRef(null)
  const page = useRef(null)
  const tabs = useRef(null)
  const onScreen = open || moving
  const covers = open && !moving
  const reportId = useMatch('/research/report/:id')?.params.id

  const [visit, setVisit] = useState(0)
  useLayoutEffect(() => {
    if (!moving) {
      endWipe(layer.current, page.current)
      return
    }
    const landed = () => {
      onLanded(open)
      // Every visit starts with fresh pages. They are built now, out of sight, so that the next
      // one opens at once.
      if (!open) startTransition(() => setVisit(v => v + 1))
    }
    if (reducedMotion()) {
      landed()
      return
    }
    wipe(layer.current, page.current, researchButton.current, open, open ? WIPE_IN : WIPE_OUT, landed)
  }, [open, moving, onLanded])

  // The pages' code: null until it is here, an Error if it couldn't be loaded.
  const [screens, setScreens] = useState(null)
  const [attempt, setAttempt] = useState(0)
  const [wanted, setWanted] = useState(false)
  if (open && !wanted) setWanted(true)
  // Built out of sight once the tracker has started, so that the first tap has less to do. If
  // that fails nothing happens, and the tap tries again.
  useEffect(() => {
    const timer = setTimeout(() => {
      loadHaptics()
      loadResearch().then(() => setWanted(true), () => {})
    }, SETTLED)
    return () => clearTimeout(timer)
  }, [])
  useEffect(() => {
    // Not during a wipe, because building the pages would make it stutter. They come right after.
    if (!wanted || moving || screens) return
    let late = false
    const show = code => { if (!late) startTransition(() => setScreens(code)) }
    loadResearch().then(show, show)
    return () => { late = true }
  }, [wanted, moving, screens, attempt])
  const retry = useCallback(() => {
    setScreens(null)
    setAttempt(n => n + 1)
  }, [])

  // One rehearsal of the wipe, see rehearse(). It can freeze the picture for a moment, so it waits
  // until nobody has touched or scrolled the tracker for a while. By then the reports are there too.
  const rehearsed = useRef(false)
  useEffect(() => {
    if (onScreen) rehearsed.current = true
    if (rehearsed.current || !screens?.tabPages || reducedMotion()) return
    const events = ['pointerdown', 'touchmove', 'scroll', 'keydown']
    let timer
    const wait = () => {
      clearTimeout(timer)
      timer = setTimeout(() => {
        if (document.hidden) return wait()
        stop()
        rehearsed.current = true
        rehearse(layer.current, page.current, researchButton.current, REHEARSAL)
      }, QUIET)
    }
    const stop = () => {
      clearTimeout(timer)
      events.forEach(name => window.removeEventListener(name, wait, true))
    }
    events.forEach(name => window.addEventListener(name, wait, { capture: true, passive: true }))
    wait()
    return stop
  }, [onScreen, screens])

  // Coming back to the app counts as opening Research. Left on screen overnight, it would
  // otherwise never look for new reports.
  useEffect(() => {
    if (!covers || !screens?.refresh) return
    screens.refresh()
    const onReturn = () => { if (document.visibilityState === 'visible') screens.refresh() }
    document.addEventListener('visibilitychange', onReturn)
    return () => document.removeEventListener('visibilitychange', onReturn)
  }, [covers, screens])

  // The page behind keeps its height, so it could still be scrolled from here.
  useLayoutEffect(() => {
    if (!covers) return
    document.documentElement.style.overflow = 'hidden'
    return () => { document.documentElement.style.overflow = '' }
  }, [covers])

  // A Research tab has the tracker behind it in the history, so going back there would switch modes.
  useBackButton(open, closeReport)
  useStatusBarColor(open, moving)

  // While closed it is only invisible, not content-visibility: hidden. That would leave the layout of
  // the whole page for the tap.
  return (
    <div
      ref={layer}
      inert={!open}
      className={`research fixed inset-0 z-[52] overflow-hidden ${onScreen ? '' : 'invisible'}`}
    >
      <div ref={page} className="absolute inset-0 overflow-hidden bg-background text-foreground">
        <div key={`tabs ${visit}`} ref={tabs} tabIndex={-1} inert={!!reportId} className="isolate outline-none">
          <Tabs still={moving} screens={screens} onRetry={retry} />
        </div>
        <OpenReport key={`report ${visit}`} id={reportId} behind={tabs} screens={screens} onRetry={retry} />
        {screens?.NotSaved && <screens.NotSaved />}
        {screens?.MarkedRead && <screens.MarkedRead />}
      </div>
    </div>
  )
}

// New, Old and Saved. Every visit starts on New. Another tab slides over the last one from its own
// side, like the pages of the tracker, and opens at the top. The switch and the tab bar stay where
// they are.
function Tabs({ still, screens, onRetry }) {
  const { pathname } = useLocation()
  const [tab, setTab] = useState(() => ({ id: 0, index: 0, side: null, previous: null }))

  // -1 on a report, or in the tracker while the layer is closing. The last tab stays as it is.
  const index = researchTabs.findIndex(t => t.to === pathname)
  if (index !== -1 && index !== tab.index) {
    const side = still || !canSlide() ? null : index < tab.index ? 'left' : 'right'
    setTab({ id: tab.id + 1, index, side, previous: side && { ...tab, previous: null } })
  }

  const landed = id => setTab(t => (t.id === id ? { ...t, previous: null } : t))

  return (
    <>
      <div className="absolute inset-0 flex flex-col md:left-60">
        <div className="relative z-10 px-4 pb-2 pt-[calc(var(--safe-top)+0.5rem)] md:px-8 md:pt-[calc(var(--safe-top)+2rem)]">
          <ModeSwitch inResearch />
          {/* Fades the page out under the switch, as the tab bar does at the bottom. */}
          <span aria-hidden className="pointer-events-none absolute inset-x-0 top-full h-3 bg-gradient-to-b from-background to-transparent" />
        </div>
        <div className="relative min-h-0 flex-1 overflow-hidden">
          {[tab.previous, tab].map(t => t && (
            <Sheet
              key={t.id}
              side={t.side}
              inert={t !== tab}
              onEnd={() => landed(t.id)}
              className="px-4 pb-[calc(env(safe-area-inset-bottom)+8rem)] pt-3 md:px-8 md:pb-8"
            >
              {screens && (
                <Guard onRetry={onRetry}>
                  <main className={`max-w-2xl ${t.side ? '' : 'page-in'}`}>
                    <TabPage screens={screens} path={researchTabs[t.index].to} />
                  </main>
                </Guard>
              )}
            </Sheet>
          ))}
        </div>
      </div>
      <TabBar active={tab.index} />
    </>
  )
}

function TabPage({ screens, path }) {
  if (screens instanceof Error) throw screens
  const Page = screens.tabPages[path]
  return <Page />
}

const cardsIn = tabs => [...tabs.querySelectorAll('main h2 button')]

// A report slides over the list and the tab bar. The list stays as it is behind it.
function OpenReport({ id, behind, screens, onRetry }) {
  // The one on screen, which is still there while it slides out.
  const [shown, setShown] = useState(null)
  if (id ? id !== shown : shown && !canSlide()) setShown(id ?? null)

  // Moves the focus along, for screen readers and keyboards, and back to the list afterwards.
  // The card that was tapped may be gone by then, because a read report leaves New. Then the
  // next one gets it.
  const content = useRef(null)
  const opener = useRef(null)
  const place = useRef(-1)
  useLayoutEffect(() => {
    if (id) {
      if (!opener.current) {
        opener.current = document.activeElement
        place.current = cardsIn(behind.current).indexOf(opener.current)
      }
      content.current.focus({ preventScroll: true })
    } else if (opener.current) {
      const cards = cardsIn(behind.current)
      const target = opener.current.isConnected
        ? opener.current
        : cards[Math.min(Math.max(place.current, 0), cards.length - 1)] ?? behind.current.querySelector('h1') ?? behind.current
      target.focus({ preventScroll: true })
      opener.current = null
    }
  }, [id, behind])

  if (!shown) return null
  return (
    <Sheet
      side={canSlide() ? 'right' : null}
      leaving={!id}
      onEnd={() => { if (!id) setShown(null) }}
      className="p-4 pb-[calc(env(safe-area-inset-bottom)+2.5rem)] pt-[calc(var(--safe-top)+0.5rem)] md:p-8 md:pt-[calc(var(--safe-top)+2rem)]"
    >
      <main key={shown} ref={content} tabIndex={-1} className="outline-none">
        {screens && (
          <Guard onRetry={onRetry} onBack={closeReport}>
            <ReportPage screens={screens} id={shown} />
          </Guard>
        )}
      </main>
    </Sheet>
  )
}

function ReportPage({ screens, id }) {
  if (screens instanceof Error) throw screens
  return <screens.Report id={id} />
}
