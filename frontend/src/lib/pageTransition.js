import { createContext, useContext, useDeferredValue } from 'react'

// How a page and PageStack talk to each other.
// ready():  the page calls this once its data has loaded.
// shown:    false while the page waits out of sight behind the previous one.
// settled:  false until the page has stopped moving, then true for good.
export const PageTransitionContext = createContext({ shown: true, settled: true, ready: () => {} })

const FIRST_ROWS = 12 // a little over one phone screen

// Cuts a long list down to the first screenful while its page slides in, so hundreds of rows
// don't delay the slide. The rest follow at low priority, so they don't block a tap either.
export function useFirstRows(rows) {
  const { settled } = useContext(PageTransitionContext)
  const showAll = useDeferredValue(settled)
  return showAll ? rows : rows.slice(0, FIRST_ROWS)
}
