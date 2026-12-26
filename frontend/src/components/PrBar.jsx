// Random, but the same on every start, so the glitter always looks the way it was made to look.
function randomFrom(seed) {
  return () => {
    seed = (seed * 16807) % 2147483647
    return seed / 2147483647
  }
}

// One tile of fine glitter, repeated over the bar.
function dust(seed) {
  const random = randomFrom(seed)
  const dots = Array.from({ length: 150 }, () => {
    const color = ['fff', 'fff', 'f5d0fe', 'c4b5fd', 'f0abfc'][Math.floor(random() * 5)]
    const size = 0.35 + random() ** 3 * 1.25
    return `<circle cx='${(random() * 210).toFixed(1)}' cy='${(random() * 130).toFixed(1)}' r='${size.toFixed(2)}' fill='%23${color}'/>`
  })
  return { backgroundImage: `url("data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' width='210' height='130'>${dots.join('')}</svg>")` }
}

// Big stars sit on the edges, where they don't cover the text, and small ones anywhere. Half of
// them first light up as the front of the bar passes, the others in their own time.
function scatter(count, onSides, seed) {
  const random = randomFrom(seed)
  return Array.from({ length: count }, (_, i) => {
    const small = i % 3 === 2
    let x = random() * 100
    let y = random() * 100
    if (!small) {
      if (random() < onSides) x = random() < 0.5 ? 1 : 99
      else y = random() < 0.5 ? 3 : 97
    }
    return {
      left: `${x.toFixed(1)}%`,
      top: `${y.toFixed(1)}%`,
      '--size': `${Math.round(small ? 7 + random() * 5 : 15 + random() * 15)}px`,
      '--star-delay': `${Math.round(i % 2 ? 60 + x * 6.5 : 700 + random() * 1300)}ms`,
      '--star-time': `${Math.round(900 + random() * 700)}ms`,
    }
  })
}

const DUST = [dust(11), dust(47)]
const ROW_STARS = scatter(18, 0.1, 5)
const TALL_STARS = scatter(27, 0.45, 23)

// The glittering violet bar behind a new PR. It fills its parent from left to right like a loading
// bar, and then a shine passes over it. The parent has to be `relative`, and so does whatever
// should stay readable on top. It fades out after 5 seconds, unless it should `stay`. Use
// `tall` for anything much higher than a row.
export default function PrBar({ stay = false, delay = 0, tall = false, className = 'inset-0 rounded-xl' }) {
  return (
    <span aria-hidden="true" className={`pr-bar pointer-events-none absolute ${stay ? '' : 'pr-bar-leaves'} ${className}`} style={{ '--pr-delay': `${delay}ms` }}>
      <span className="pr-glow absolute inset-0 rounded-[inherit]" />
      <span className="absolute inset-0 overflow-hidden rounded-[inherit] bg-primary/10">
        <span className="pr-fill absolute inset-0">
          <span className="pr-dust absolute inset-0" style={DUST[0]} />
          <span className="pr-dust pr-dust-2 absolute inset-0" style={DUST[1]} />
        </span>
        <span className="pr-shine absolute -inset-y-1/4 left-0 w-[45%]" />
      </span>
      {(tall ? TALL_STARS : ROW_STARS).map((style, i) => <span key={i} className="pr-star absolute" style={style} />)}
    </span>
  )
}
