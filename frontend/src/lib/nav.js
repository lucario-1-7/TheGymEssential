import {
  BookCheck, Bookmark, ClipboardList, CloudUpload, Dumbbell, History, Home, LineChart, ListChecks,
  MoreHorizontal, Newspaper, Scale,
} from 'lucide-react'

// Bottom tabs on mobile, next to "More".
export const primaryNav = [
  { to: '/',          label: 'Home',     icon: Home,      end: true },
  { to: '/history',   label: 'History',  icon: History },
  { to: '/progress',  label: 'Progress', icon: LineChart },
]

// Listed on the More page on mobile.
export const secondaryNav = [
  { to: '/workouts',  label: 'My Workouts',      icon: ListChecks,    description: 'Build programs and pick the active one' },
  { to: '/exercises', label: 'Exercises',        icon: Dumbbell,      description: 'Browse, search and add your own' },
  { to: '/outlines',  label: 'Workout Outlines', icon: ClipboardList, description: 'Ready-made workouts, coming later' },
  { to: '/bodyweight',label: 'Bodyweight',       icon: Scale,         description: 'Log your weight and see the trend' },
  { to: '/backup',    label: 'Backup',           icon: CloudUpload,   description: 'Save to Google Drive or restore' },
]

export const tabs = [...primaryNav, { to: '/more', label: 'More', icon: MoreHorizontal }]

// Research mode has tabs of its own.
export const researchTabs = [
  { to: '/research/new',   label: 'New',   icon: Newspaper },
  { to: '/research/old',   label: 'Old',   icon: BookCheck },
  { to: '/research/saved', label: 'Saved', icon: Bookmark },
]

// Pages slide on phones. On wide screens they fade, and with reduced motion they just appear.
const SLIDES = '(max-width: 767px) and (prefers-reduced-motion: no-preference)'
export const canSlide = () => window.matchMedia(SLIDES).matches

const isUnder = (pathname, to) => pathname === to || pathname.startsWith(`${to}/`)

// Which bottom tab a page belongs to. A live session is started from Home, and every page
// without a tab of its own is opened from More.
export function activeTab(pathname) {
  if (pathname === '/' || isUnder(pathname, '/session')) return 0
  const i = tabs.findIndex(t => t.to !== '/' && isUnder(pathname, t.to))
  return i === -1 ? tabs.length - 1 : i
}

// Where a page sits from left to right, so pages can slide in from the matching side: tabs in
// their order, and pages opened from a tab just to its right, further for each level down.
export function navPosition(pathname) {
  const tab = activeTab(pathname)
  if (pathname === tabs[tab].to) return tab
  return tab + pathname.split('/').length / 10
}
