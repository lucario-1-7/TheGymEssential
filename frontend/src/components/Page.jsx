import { useContext, useLayoutEffect, useState } from 'react'
import { LoaderCircle } from 'lucide-react'
import { hideBootScreen } from '../lib/bootScreen.js'
import { PageTransitionContext } from '../lib/pageTransition.js'

// The spinner fades in after a short delay (see .loading-in), so a page that loads
// quickly never flashes one.
export function Loading({ className = 'min-h-[60vh]' }) {
  return (
    <div role="status" aria-label="Loading" className={`loading-in flex items-center justify-center ${className}`}>
      <LoaderCircle className="h-8 w-8 animate-spin text-primary" />
    </div>
  )
}

// Wraps every page. Nothing is shown until its data is ready, so a page never appears empty
// and then fills up. A page that is already sliding in when its data arrives waits for the
// slide to end, because rendering it halfway through would make the slide stutter.
export default function Page({ loading = false, children }) {
  const { shown, settled } = useContext(PageTransitionContext)
  const [opened, setOpened] = useState(false)
  if (!opened && !loading && (!shown || settled)) setOpened(true)
  return opened && !loading ? <Ready>{children}</Ready> : <Loading />
}

// Tells PageStack to slide the page in, and dismisses the boot screen on the first one. If
// the page is already on screen with its spinner, the content fades in instead.
function Ready({ children }) {
  const { shown, ready } = useContext(PageTransitionContext)
  const [fade] = useState(shown)
  useLayoutEffect(() => {
    ready()
    hideBootScreen()
  }, [ready])
  return <div className={fade ? 'page-in' : undefined}>{children}</div>
}
