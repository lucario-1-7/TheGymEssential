import { play, stop } from './motion.js'

// Research opens and closes with a circle that grows from the switch.
//
// The circle is a round box that is scaled up from nothing, and the page in it is scaled down by
// as much, so the page itself stands still. Animating a clip-path looks the same, but the browser
// then draws the whole screen again for every frame, which phones can't keep up with. Transforms
// only move what has been drawn already, also while the page is busy.

const SMALLEST = 0.01 // the page can't be scaled up without end, and no one sees it at this size
const FAINT = 0.004 // changes no colour by more than one step out of 255
const SAMPLES = 1500

// ease(u) is how far the wipe is at time(u): cubic-bezier(0.25, 0, 0.2, 1) written out. It sets off
// quickly, so that it answers the tap.
const ease = u => 3 * u * u - 2 * u ** 3
const time = u => 0.75 * u * (1 - u) ** 2 + 0.6 * u * u * (1 - u) + u ** 3

// Between two keyframes the scales of the box and the page don't cancel out exactly, which moves
// the page a little. The larger the circle, the smaller the steps have to be to keep that to
// about a tenth of a pixel.
const step = scale => 1 + 0.02 / Math.sqrt(scale)

// Working these out takes a moment, right when a tap is waiting. Nearly every wipe goes all the way,
// so those two are kept. The rehearsal asks for both.
const kept = {}
function framesFor(from, to) {
  const whole = Math.abs(to - from) === 1
  return whole ? (kept[to] ??= wipeFrames(from, to)) : wipeFrames(from, to)
}

export function wipeFrames(from, to) {
  const scales = [{ scale: from, offset: 0 }]
  let last = Math.max(from, SMALLEST)
  for (let i = 1; i < SAMPLES; i++) {
    const scale = from + (to - from) * ease(i / SAMPLES)
    if (scale < SMALLEST || Math.max(scale / last, last / scale) < step(Math.max(scale, last))) continue
    scales.push({ scale, offset: time(i / SAMPLES) })
    last = scale
  }
  scales.push({ scale: to, offset: 1 })
  return {
    box: scales.map(({ scale, offset }) => ({ transform: `scale(${scale})`, offset })),
    page: scales.map(({ scale, offset }) => ({ transform: `scale(${1 / Math.max(scale, SMALLEST)})`, offset })),
  }
}

// Turning around halfway carries on from where the circle is.
export function wipe(box, page, button, open, duration, onEnd) {
  if (box.style.opacity !== '') endWipe(box, page) // it was still rehearsing
  const moving = box.style.width !== ''
  const from = moving ? new DOMMatrix(getComputedStyle(box).transform).a : open ? 0 : 1
  if (!moving) makeRound(box, page, button)
  const frames = framesFor(from, open ? 1 : 0)
  play(page, frames.page, { duration })
  play(box, frames.box, { duration }, onEnd)
}

// The first time the cards and the circle are drawn after the app has started, the graphics chip has
// to prepare for them, and the picture freezes meanwhile. So the wipe is done once beforehand, too
// faint to see. Taps go to the tracker behind it, because the closed layer is inert.
export function rehearse(box, page, button, duration) {
  Object.assign(box.style, { visibility: 'visible', opacity: FAINT })
  makeRound(box, page, button)
  const frames = framesFor(0, 1)
  framesFor(1, 0)
  play(page, frames.page, { duration })
  play(box, frames.box, { duration }, () => endWipe(box, page))
}

// A circle around the button that reaches the farthest corner of the screen.
function makeRound(box, page, button) {
  const { width, height } = box.getBoundingClientRect()
  const at = button?.getBoundingClientRect()
  const x = at ? at.x + at.width / 2 : width * 0.75
  const y = at ? at.y + at.height / 2 : 38
  const radius = Math.hypot(Math.max(x, width - x), Math.max(y, height - y))
  const px = values => Object.fromEntries(Object.entries(values).map(([name, value]) => [name, `${value}px`]))
  Object.assign(box.style, px({ left: x - radius, top: y - radius, width: 2 * radius, height: 2 * radius }), {
    borderRadius: '50%',
    willChange: 'transform',
  })
  Object.assign(page.style, px({ left: radius - x, top: radius - y, width, height }), {
    transformOrigin: `${x}px ${y}px`,
    willChange: 'transform',
  })
}

// Back to a plain layer that covers the screen.
export function endWipe(box, page) {
  for (const el of [box, page]) {
    stop(el)
    el.removeAttribute('style')
  }
}
