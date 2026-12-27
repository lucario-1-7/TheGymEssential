import { useLayoutEffect, useRef } from 'react'

const WAIT = 350 // lets the PR bar get going first
const LENGTH = 700

// A number that rolls up to its new value when it goes up. The first value, and a lower one
// after a deleted set, are simply shown.
export default function CountUp({ value }) {
  const element = useRef(null)
  const last = useRef(value)

  useLayoutEffect(() => {
    const from = last.current
    last.current = value
    // Changes the text directly, because drawing the whole exercise again for every step
    // would be slow.
    const text = element.current.firstChild
    if (!(value > from) || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      text.nodeValue = value // it may still be on a step of the last count
      return
    }

    text.nodeValue = from
    const start = performance.now() + WAIT
    let frame = requestAnimationFrame(function step(now) {
      const part = Math.min(1, Math.max(0, (now - start) / LENGTH))
      text.nodeValue = part === 1 ? value : Math.round((from + (value - from) * (1 - (1 - part) ** 3)) * 10) / 10
      if (part < 1) frame = requestAnimationFrame(step)
    })
    const pop = element.current.animate(
      [{}, { color: '#c4a5ff', transform: 'scale(1.12)', offset: 0.25 }, { color: '#c4a5ff', transform: 'scale(1.12)', offset: 0.7 }, {}],
      { duration: 1000, delay: WAIT },
    )
    return () => {
      cancelAnimationFrame(frame)
      pop.cancel()
    }
  }, [value])

  return <span ref={element} className="tnum inline-block">{value}</span>
}
