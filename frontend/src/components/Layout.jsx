import { Link, NavLink, useLocation } from 'react-router-dom'
import { Dumbbell } from 'lucide-react'
import { activeTab, primaryNav, secondaryNav, tabs } from '../lib/nav.js'
import PageStack from './PageStack'

const allNav = [...primaryNav, ...secondaryNav]

// Spaces the bottom tab icons (1.5rem wide) so the gap from the screen edge to the first one is
// the same as the gap between any two. Each tab is an icon plus half a gap on either side, which
// leaves half a gap over at each end of the bar.
const TAB_GAP = `(100% - ${tabs.length * 1.5}rem) / ${tabs.length + 1}`
const TAB_BAR_END = `calc(${TAB_GAP} / 2)`

const sideLinkClass = ({ isActive }) =>
  `flex items-center gap-3 rounded-lg px-3 py-2 text-sm transition-colors ${
    isActive
      ? 'bg-primary/15 text-primary font-medium'
      : 'text-muted-foreground hover:bg-accent hover:text-foreground'
  }`

// The top of the sidebar, also in Research.
export function Brand() {
  return (
    <div className="mb-6 flex items-center gap-2 px-2">
      <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary">
        <Dumbbell className="h-4 w-4 text-primary-foreground" />
      </div>
      <h1 className="text-base font-medium">TheGymEssential</h1>
    </div>
  )
}

export default function Layout() {
  const { pathname } = useLocation()
  const active = activeTab(pathname)

  return (
    <div className="min-h-screen overflow-x-hidden bg-background text-foreground md:flex">
      {/* Desktop sidebar */}
      <aside className="hidden w-60 shrink-0 flex-col gap-1 border-r border-border p-5 pt-[calc(var(--safe-top)+1.25rem)] md:flex">
        <Brand />
        {allNav.map(l => (
          <NavLink key={l.to} to={l.to} end={l.end} className={sideLinkClass}>
            <l.icon className="h-[18px] w-[18px]" />
            {l.label}
          </NavLink>
        ))}
      </aside>

      <main className="min-w-0 flex-1">
        <PageStack />
      </main>

      {/* Mobile bottom tab bar: icons only, so each link carries its name for screen readers */}
      <nav
        className="fixed inset-x-0 bottom-0 z-40 flex bg-background md:hidden"
        style={{ paddingInline: TAB_BAR_END, paddingBottom: 'env(safe-area-inset-bottom)' }}
      >
        {/* Fades the page out above the bar, so it doesn't look cut off there. */}
        <span
          aria-hidden
          className="pointer-events-none absolute inset-x-0 bottom-full h-12 bg-gradient-to-t from-background to-transparent"
        />
        {/* The bubble is one element that slides to the active tab. A CSS transform keeps it
            moving smoothly while the new page is still rendering. */}
        <span
          aria-hidden
          className="tab-bubble absolute top-2 flex justify-center"
          style={{
            left: TAB_BAR_END,
            width: `calc(${TAB_GAP} + 1.5rem)`,
            transform: `translateX(${active * 100}%)`,
          }}
        >
          <span className="h-9 w-16 rounded-full bg-primary/20" />
        </span>
        {tabs.map((t, i) => (
          <Link
            key={t.to}
            to={t.to}
            aria-label={t.label}
            aria-current={i === active ? 'page' : undefined}
            className={`relative flex h-[3.25rem] flex-1 items-center justify-center ${
              i === active ? 'text-primary' : 'text-muted-foreground'
            }`}
          >
            <t.icon className="h-6 w-6" />
          </Link>
        ))}
      </nav>
    </div>
  )
}
