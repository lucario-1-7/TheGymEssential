import { lazy, Suspense } from 'react'

// Only test builds have the panel. In a normal build this is false while building, which
// leaves the import out and with it the panel and the sample reports.
export const IS_SAMPLE_FEED = import.meta.env.VITE_RESEARCH_FEED === 'sample'
const Panel = IS_SAMPLE_FEED ? lazy(() => import('./TestFeedControls.jsx')) : null

export default function TestFeedPanel() {
  return Panel && <Suspense fallback={null}><Panel /></Suspense>
}
