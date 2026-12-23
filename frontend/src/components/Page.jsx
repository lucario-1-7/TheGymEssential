import { useEffect } from 'react'
import { LoaderCircle } from 'lucide-react'
import { hideBootScreen } from '../lib/bootScreen.js'

// The spinner fades in after a short delay (see .loading-in), so a page that loads
// quickly never flashes one.
export function Loading({ className = 'min-h-[60vh]' }) {
  return (
    <div role="status" aria-label="Loading" className={`loading-in flex items-center justify-center ${className}`}>
      <LoaderCircle className="h-8 w-8 animate-spin text-primary" />
    </div>
  )
}

// Wraps every page. Nothing is shown until its data is ready, then the finished page fades
// in once, instead of appearing empty and filling up. The first page to be ready also
// dismisses the boot screen.
export default function Page({ loading = false, children }) {
  useEffect(() => {
    if (!loading) hideBootScreen()
  }, [loading])

  if (loading) return <Loading />
  return <div className="page-in">{children}</div>
}
