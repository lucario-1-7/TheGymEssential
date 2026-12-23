import { Link } from 'react-router-dom'
import { ChevronRight } from 'lucide-react'
import Page from '../components/Page'
import { secondaryNav } from '../lib/nav.js'

// Everything that doesn't have its own bottom tab.
export default function More() {
  return (
    <Page>
      <div className="space-y-6">
        <h2 className="text-xl font-medium">More</h2>
        <div className="space-y-3">
          {secondaryNav.map(l => (
            <Link
              key={l.to}
              to={l.to}
              className="flex items-center gap-4 rounded-xl border border-border bg-card p-4 transition active:scale-[0.98] active:bg-secondary md:hover:bg-secondary"
            >
              <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg bg-primary/15 text-primary">
                <l.icon className="h-[22px] w-[22px]" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-base font-medium">{l.label}</span>
                <span className="block text-sm text-muted-foreground">{l.description}</span>
              </span>
              <ChevronRight className="h-5 w-5 shrink-0 text-muted-foreground" />
            </Link>
          ))}
        </div>
      </div>
    </Page>
  )
}
