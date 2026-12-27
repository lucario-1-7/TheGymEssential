import { Link } from 'react-router-dom'
import { Brand } from '../components/Layout'
import { researchTabs } from '../lib/nav.js'
import { useUnreadCount } from '../lib/researchBadge.js'
import { countLabel } from '../lib/researchMode.js'

// Research's own tab bar, and its sidebar on wide screens. The tabs are spaced as in Layout: the gap
// from the screen edge to the first icon is the same as the gap between any two.
export default function TabBar({ active }) {
  const unread = useUnreadCount()

  return (
    <nav
      aria-label="Research"
      className="absolute inset-x-0 bottom-0 z-10 flex bg-background px-[calc((100%-4.5rem)/8)] pb-[env(safe-area-inset-bottom)] md:right-auto md:top-0 md:w-60 md:flex-col md:gap-1 md:border-r md:border-border md:p-5 md:pt-[calc(var(--safe-top)+1.25rem)]"
    >
      <div className="hidden md:block"><Brand /></div>
      {/* Fades the page out above the bar, so it doesn't look cut off there. */}
      <span
        aria-hidden
        className="pointer-events-none absolute inset-x-0 bottom-full h-12 bg-gradient-to-t from-background to-transparent md:hidden"
      />
      <span
        aria-hidden
        className="tab-bubble absolute left-[calc((100%-4.5rem)/8)] top-1.5 flex w-[calc((100%-4.5rem)/4+1.5rem)] justify-center md:hidden"
        style={{ transform: `translateX(${active * 100}%)` }}
      >
        <span className="h-8 w-16 rounded-full bg-primary/15" />
      </span>
      {researchTabs.map((t, i) => (
        <Link
          key={t.to}
          to={t.to}
          replace
          aria-current={i === active ? 'page' : undefined}
          className={`relative flex flex-1 flex-col items-center gap-[0.4375rem] pb-2 pt-[0.6875rem] text-center text-[0.8125rem]/[1.125rem] font-medium md:flex-none md:flex-row md:gap-3 md:rounded-lg md:px-3 md:py-2 md:text-sm md:transition-colors ${
            i === active ? 'text-primary md:bg-primary/15' : 'text-muted-foreground md:hover:bg-accent md:hover:text-foreground'
          }`}
        >
          <t.icon aria-hidden className="h-[1.375rem] w-[1.375rem] md:h-[1.125rem] md:w-[1.125rem]" />
          <span>{t.label}{i === 0 && unread > 0 && ` (${countLabel(unread)})`}</span>
        </Link>
      ))}
    </nav>
  )
}
