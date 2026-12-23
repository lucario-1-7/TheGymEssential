import { useLayoutEffect } from 'react'
import { Link, Outlet, NavLink, useLocation } from 'react-router-dom'
import { Dumbbell, MoreHorizontal } from 'lucide-react'
import { primaryNav, secondaryNav } from '../lib/nav.js'

const allNav = [...primaryNav, ...secondaryNav]
const tabs = [...primaryNav, { to: '/more', label: 'More', icon: MoreHorizontal }]

const isUnder = (pathname, to) => pathname === to || pathname.startsWith(`${to}/`)

// Which bottom tab a page belongs to. A live session is started from Home, and every page
// without a tab of its own is opened from More.
function activeTab(pathname) {
  if (pathname === '/' || isUnder(pathname, '/session')) return 0
  const i = tabs.findIndex(t => t.to !== '/' && isUnder(pathname, t.to))
  return i === -1 ? tabs.length - 1 : i
}

const sideLinkClass = ({ isActive }) =>
  `flex items-center gap-3 rounded-lg px-3 py-2 text-sm transition-colors ${
    isActive
      ? 'bg-primary/15 text-primary font-medium'
      : 'text-muted-foreground hover:bg-accent hover:text-foreground'
  }`

function Logo({ className }) {
  return (
    <div className={`flex items-center justify-center rounded-lg bg-primary ${className}`}>
      <Dumbbell className="h-4 w-4 text-primary-foreground" />
    </div>
  )
}

export default function Layout() {
  const { pathname } = useLocation()
  const active = activeTab(pathname)

  // Every page starts at the top, not at the previous page's scroll position.
  // The braces matter: newer browsers return a promise from scrollTo, which React would
  // take for a cleanup function.
  useLayoutEffect(() => { window.scrollTo(0, 0) }, [pathname])

  return (
    <div className="min-h-screen overflow-x-hidden bg-background text-foreground md:flex">
      {/* Desktop sidebar */}
      <aside className="hidden w-60 shrink-0 flex-col gap-1 border-r border-border p-5 md:flex">
        <div className="mb-6 flex items-center gap-2 px-2">
          <Logo className="h-8 w-8" />
          <h1 className="text-base font-medium">TheGymEssential</h1>
        </div>
        {allNav.map(l => (
          <NavLink key={l.to} to={l.to} end={l.end} className={sideLinkClass}>
            <l.icon className="h-[18px] w-[18px]" />
            {l.label}
          </NavLink>
        ))}
      </aside>

      <main className="min-w-0 flex-1 p-4 pt-[calc(env(safe-area-inset-top)+1rem)] pb-24 md:p-8 md:pt-8 md:pb-8">
        {/* Keyed by path so moving between two programs or sessions starts fresh. */}
        <div key={pathname}>
          <Outlet />
        </div>
      </main>

      {/* Mobile bottom tab bar */}
      <nav
        className="fixed inset-x-0 bottom-0 z-40 flex border-t border-border bg-background/95 backdrop-blur md:hidden"
        style={{ paddingBottom: 'env(safe-area-inset-bottom)' }}
      >
        {/* The bubble is one element that slides to the active tab. A CSS transform keeps it
            moving smoothly while the new page is still rendering. */}
        <span
          aria-hidden
          className="tab-bubble absolute left-0 top-1.5 flex justify-center"
          style={{ width: `${100 / tabs.length}%`, transform: `translateX(${active * 100}%)` }}
        >
          <span className="h-8 w-16 rounded-full bg-primary/20" />
        </span>
        {tabs.map((t, i) => (
          <Link
            key={t.to}
            to={t.to}
            aria-current={i === active ? 'page' : undefined}
            className={`relative flex flex-1 flex-col items-center gap-1 pb-2 pt-1.5 text-[11px] transition-colors duration-200 ${
              i === active ? 'font-medium text-primary' : 'text-muted-foreground'
            }`}
          >
            <span className="flex h-8 items-center"><t.icon className="h-[22px] w-[22px]" /></span>
            {t.label}
          </Link>
        ))}
      </nav>
    </div>
  )
}
