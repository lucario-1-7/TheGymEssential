import assert from 'node:assert/strict'
import { test } from 'node:test'
import { wipeFrames } from '../src/research/wipe.js'

const scaleOf = frame => Number(frame.transform.slice('scale('.length, -1))

// How far the page moves on a screen of 980 px, also between the keyframes, where the browser
// mixes the two scales separately. The first and last few pixels of the circle don't count.
function drift({ box, page }) {
  let worst = 0
  for (let i = 1; i < box.length; i++) {
    for (const part of [0, 0.25, 0.5, 0.75, 1]) {
      const mix = frames => scaleOf(frames[i - 1]) * (1 - part) + scaleOf(frames[i]) * part
      const circle = mix(box)
      if (circle >= 0.01) worst = Math.max(worst, Math.abs(circle * mix(page) - 1) * circle * 980)
    }
  }
  return worst
}

for (const [name, from, to] of [['opening', 0, 1], ['closing', 1, 0], ['turning back', 0.4, 0], ['turning around', 0.4, 1]]) {
  test(`the page stands still while ${name}`, () => {
    const frames = wipeFrames(from, to)
    assert.ok(drift(frames) < 0.2, `it moves ${drift(frames)} px`)
    assert.equal(scaleOf(frames.box[0]), from)
    assert.equal(scaleOf(frames.box.at(-1)), to)
    const offsets = frames.box.map(frame => frame.offset)
    assert.deepEqual(offsets, offsets.toSorted((a, b) => a - b))
    assert.deepEqual([offsets[0], offsets.at(-1)], [0, 1])
  })
}
