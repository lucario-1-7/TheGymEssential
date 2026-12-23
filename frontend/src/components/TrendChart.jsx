import { lazy, Suspense, useContext } from 'react'
import { PageTransitionContext } from '../lib/pageTransition.js'

// The chart library is about a third of the app's code, so it is loaded the first time a
// chart is shown instead of slowing down every app start.
const TrendChartImpl = lazy(() => import('./TrendChartImpl'))

// Loading and drawing it is slow enough to make a page stutter as it slides in, so it waits
// for the page to settle.
export default function TrendChart(props) {
  const { settled } = useContext(PageTransitionContext)
  const placeholder = <div className="h-[260px]" />
  if (!settled) return placeholder
  return (
    <Suspense fallback={placeholder}>
      <TrendChartImpl {...props} />
    </Suspense>
  )
}
