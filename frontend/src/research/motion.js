const moves = new WeakMap() // element: the move it is making, or has made and still holds

// Animates one CSS property and holds the end value until stop(). An element that is already
// moving carries on from where it is, so turning around halfway doesn't make it jump.
export function move(el, property, from, to, options, onEnd) {
  const start = moves.has(el) ? getComputedStyle(el)[property] : from
  play(el, { [property]: [start, to] }, options, onEnd)
}

// The same with keyframes of your own.
export function play(el, keyframes, options, onEnd = () => {}) {
  stop(el)
  const animation = el.animate(keyframes, { ...options, fill: 'forwards' })
  // Animations never end in a window that isn't being drawn, so the timer ends it there.
  const timer = setTimeout(() => animation.finish(), options.duration + 500)
  moves.set(el, { animation, timer })
  animation.finished.then(() => {
    clearTimeout(timer)
    onEnd()
  }, () => {}) // it was stopped
}

export function stop(el) {
  const last = moves.get(el)
  if (!last) return
  clearTimeout(last.timer)
  last.animation.cancel()
  moves.delete(el)
}
