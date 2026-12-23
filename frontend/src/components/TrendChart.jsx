import { lazy, Suspense } from 'react'

// The chart library is about a third of the app's code, so it is loaded the first time a
// chart is shown instead of slowing down every app start.
const TrendChartImpl = lazy(() => import('./TrendChartImpl'))

export default function TrendChart(props) {
  return (
    <Suspense fallback={<div className="h-[260px]" />}>
      <TrendChartImpl {...props} />
    </Suspense>
  )
}
