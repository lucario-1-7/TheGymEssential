import { formatValues, hasValue } from './resultValues'

// One bar per group. Every bar starts at zero and all share one scale and one colour, so their
// lengths can be compared and none looks like the winner. A bar means nothing with nothing to
// compare it to, so there are none unless at least two groups have a figure. A group without a
// figure gets no track either, because an empty track would look like zero.
export default function ResultBars({ result }) {
  const values = formatValues(result)
  const numbers = result.groups.filter(hasValue).map(g => g.value)
  const low = Math.min(0, ...numbers)
  const range = Math.max(0, ...numbers) - low
  const share = (n) => (range ? (n / range) * 100 : 0)
  const zero = share(-low)

  return (
    <>
      <ul className="flex flex-col gap-3.5">
        {result.groups.map((group, i) => (
          <li key={i}>
            <div className="flex flex-wrap justify-between gap-x-3 text-[1.0625rem]">
              <span className="flex-1 basis-32">{group.label}</span>
              <span className="tnum ml-auto text-right">{values[i]}</span>
            </div>
            {numbers.length > 1 && hasValue(group) && (
              <div aria-hidden className="relative mt-1.5 h-2.5 rounded-full bg-foreground/[0.12]">
                {group.value !== 0 && (
                  <div
                    className="absolute inset-y-0 min-w-0.5 rounded-full bg-primary"
                    style={{ left: `${zero + Math.min(0, share(group.value))}%`, width: `${share(Math.abs(group.value))}%` }}
                  />
                )}
                {low < 0 && (
                  <div className="absolute -inset-y-1 w-0.5 bg-foreground" style={{ left: `calc(${zero}% - 1px)` }} />
                )}
              </div>
            )}
          </li>
        ))}
      </ul>
      {numbers.length > 1 && low < 0 && (
        <p className="text-sm text-muted-foreground">The upright line marks zero. Bars to its left are below zero.</p>
      )}
    </>
  )
}
