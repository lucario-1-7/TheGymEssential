import { useContext, useEffect, useRef } from 'react'
import { useUnreadCount } from '../lib/researchBadge.js'
import {
  countLabel, loadResearch, researchButton, ResearchContext, useSwitchMode,
} from '../lib/researchMode.js'

// The size in vw only counts for very large text on a very narrow screen, so that "Research" fits.
// The words change colour when the bubble reaches them. Fading them would mean drawing the page
// again for every frame of the wipe.
const HALF = 'relative flex min-w-0 flex-1 flex-wrap items-center justify-center gap-x-2 rounded-full py-1 text-[min(0.9375rem,8.5vw)] font-medium outline-none transition-colors delay-100 duration-0 motion-reduce:transition-none [-webkit-tap-highlight-color:transparent] focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background'

// The Train/Research switch. Home has one, and so has every tab of Research, in the same place. Both
// show the current mode, so during the wipe they look like a single switch.
export default function ModeSwitch({ inResearch = false }) {
  const { open } = useContext(ResearchContext)
  const switchTo = useSwitchMode()
  const group = useRef(null)

  // The switch that was pressed is out of reach now, so the focus moves to this one.
  useEffect(() => {
    if (open !== inResearch) return
    const pressed = document.activeElement?.closest('[role=group]')
    if (pressed?.ariaLabel === 'Mode') group.current.children[open ? 2 : 1].focus({ preventScroll: true })
  }, [open, inResearch])

  return (
    <div
      ref={group}
      role="group"
      aria-label="Mode"
      className="pointer-events-auto relative flex min-h-11 rounded-full bg-card ring-1 ring-inset ring-foreground/[0.12] md:max-w-sm"
    >
      <span
        aria-hidden
        className={`tab-bubble absolute inset-y-1 left-1 w-[calc(50%-0.25rem)] rounded-full bg-primary ${open ? 'translate-x-full' : ''}`}
      />
      <button
        aria-pressed={!open}
        onClick={() => switchTo('train')}
        className={`${HALF} ${open ? 'text-foreground/80' : 'text-primary-foreground'}`}
      >
        Train
      </button>
      <button
        ref={inResearch ? undefined : researchButton}
        aria-pressed={open}
        onPointerDown={() => { loadResearch().catch(() => {}) }}
        onClick={() => switchTo('research')}
        className={`${HALF} ${open ? 'text-primary-foreground' : 'text-foreground/80'}`}
      >
        Research
        {!inResearch && <Unread />}
      </button>
    </div>
  )
}

function Unread() {
  const count = useUnreadCount()
  if (count === 0) return null
  return (
    <>
      <span
        aria-hidden
        className="research tnum min-w-[1.375rem] rounded-full bg-primary px-1.5 text-center text-[0.8125rem]/[1.375rem] font-semibold text-primary-foreground"
      >
        {countLabel(count)}
      </span>
      <span className="sr-only">, {count} new {count === 1 ? 'report' : 'reports'}</span>
    </>
  )
}
