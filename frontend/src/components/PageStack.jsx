import { useCallback, useEffect, useLayoutEffect, useMemo, useState } from 'react'
import { useLocation, useOutlet } from 'react-router-dom'
import { canSlide, navPosition } from '../lib/nav.js'
import { PageTransitionContext } from '../lib/pageTransition.js'
import Guard from './Guard'

// How long, in ms, to hold a new page back for its data. A slide has to answer the tap at
// once, so a slow page slides in with its spinner. A fade can wait for the content.
const SLIDE_WAIT = 50
const FADE_WAIT = 250
const SLIDE_LIMIT = 1000 // ends a slide whose animationend never came, as in a hidden window

// Renders the current route like a stack of paper. On navigation the new page loads out of
// sight for a moment, then slides over the old one from the side its tab is on.
//
// To keep the slide smooth, the old page is left exactly as it is, in the document at its
// scroll position, and the new one is a fixed sheet the size of the screen. Only that sheet
// and the shade under it move. The new page takes the old one's place when it has landed.
//
// phase: 'idle' (one page), 'waiting' (new page loading, old one still showing),
//        'moving' (new page sliding over the old one)
export default function PageStack() {
  const outlet = useOutlet()
  const { pathname } = useLocation()
  const [state, setState] = useState(() => ({
    phase: 'idle', current: { id: 0, pathname, outlet }, previous: null, side: 'right', fade: false,
  }))
  const { phase, current, previous, side, fade } = state

  // Only the path makes a new page: the full-screen search changes the query (?add=1) and
  // has to stay on the page it was opened from.
  if (pathname !== current.pathname) {
    const from = phase === 'waiting' ? previous : current
    setState(pathname === from.pathname
      ? { ...state, phase: 'idle', current: from, previous: null, fade: false }
      : {
          phase: 'waiting',
          current: { id: current.id + 1, pathname, outlet },
          previous: from,
          side: navPosition(pathname) < navPosition(from.pathname) ? 'left' : 'right',
          fade: false,
        })
  }

  const arrive = useCallback(id => {
    setState(s => {
      if (s.phase !== 'waiting' || s.current.id !== id) return s
      return canSlide() ? { ...s, phase: 'moving' } : { ...s, phase: 'idle', previous: null, fade: true }
    })
  }, [])
  const land = useCallback(() => {
    setState(s => (s.phase === 'moving' ? { ...s, phase: 'idle', previous: null } : s))
  }, [])

  // Every page opens at the top, so scroll up when another page takes over the document. The
  // browser would otherwise restore a position of its own on back.
  const inDocument = previous ?? current
  useEffect(() => { window.history.scrollRestoration = 'manual' }, [])
  useLayoutEffect(() => { window.scrollTo(0, 0) }, [inDocument.id])

  useEffect(() => {
    if (phase === 'idle') return
    const t = phase === 'waiting'
      ? setTimeout(() => arrive(current.id), canSlide() ? SLIDE_WAIT : FADE_WAIT)
      : setTimeout(land, SLIDE_LIMIT)
    return () => clearTimeout(t)
  }, [phase, current.id, arrive, land])

  let className = fade ? 'page-in' : ''
  if (phase === 'waiting') className = 'page-sheet page-waiting'
  if (phase === 'moving') className = `page-sheet page-enter from-${side}`

  return (
    <>
      {previous && <Sheet key={previous.id} id={previous.id} ready={arrive} shown>{previous.outlet}</Sheet>}
      {phase === 'moving' && <div key="shade" aria-hidden className="page-shade" />}
      <Sheet
        key={current.id}
        id={current.id}
        className={className}
        shown={phase !== 'waiting'}
        landed={phase === 'idle'}
        ready={arrive}
        onLanded={land}
      >
        {current.outlet}
      </Sheet>
    </>
  )
}

function Sheet({ id, className = '', shown, landed = false, ready, onLanded, children }) {
  // Stays true while the page is being covered by the next one.
  const [settled, setSettled] = useState(landed)
  if (landed && !settled) setSettled(true)

  // A page that can't be drawn leaves the tab bar alone, so the others and Backup can be reached.
  const [tries, setTries] = useState(0)

  const onReady = useCallback(() => ready(id), [id, ready])
  const context = useMemo(() => ({ shown, settled, ready: onReady }), [shown, settled, onReady])
  return (
    <PageTransitionContext.Provider value={context}>
      <div
        className={`p-4 pt-[calc(var(--safe-top)+0.5rem)] pb-[calc(env(safe-area-inset-bottom)+7rem)] md:p-8 md:pt-[calc(var(--safe-top)+2rem)] md:pb-8 ${className}`}
        onAnimationEnd={e => { if (e.animationName === 'page-enter') onLanded?.() }}
      >
        <Guard key={tries} onRetry={() => setTries(n => n + 1)}>{children}</Guard>
      </div>
    </PageTransitionContext.Provider>
  )
}
