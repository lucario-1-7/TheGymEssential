import { useEffectEvent, useLayoutEffect, useRef } from 'react'
import { move, stop } from './motion.js'

const SLIDE = { duration: 260, easing: 'cubic-bezier(0.32, 0.72, 0, 1)' } // as in PageStack

// A page with its own scrolling that slides over whatever is behind it and dims it.
// side:    'left' or 'right' to slide in from there, null to be there at once
// leaving: slides back out
// onEnd:   called when a slide is over, in or out
export default function Sheet({ side, leaving = false, inert = false, onEnd, className, children }) {
  const sheet = useRef(null)
  const shade = useRef(null)
  const ended = useEffectEvent(() => onEnd?.())

  useLayoutEffect(() => {
    if (!side) return
    const away = `translateX(${side === 'left' ? '-100%' : '100%'})`
    if (leaving) {
      move(shade.current, 'opacity', 0.6, 0, SLIDE)
      move(sheet.current, 'transform', 'none', away, SLIDE, () => ended())
    } else {
      move(shade.current, 'opacity', 0, 0.6, SLIDE)
      move(sheet.current, 'transform', away, 'none', SLIDE, () => {
        stop(sheet.current)
        ended()
      })
    }
  }, [side, leaving])

  return (
    <>
      {/* Also takes the taps while the page slides out. The second half of a double tap on a
          report's Back button would otherwise land on Train, which is right behind it. */}
      {side && <div ref={shade} aria-hidden className="absolute inset-0 z-[1] bg-background opacity-60" />}
      <div
        ref={sheet}
        inert={inert || leaving}
        className={`absolute inset-0 z-[1] overflow-y-auto overscroll-contain bg-background ${className}`}
      >
        {children}
      </div>
    </>
  )
}
