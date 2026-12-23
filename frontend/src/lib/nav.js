import {
  ClipboardList, CloudUpload, Dumbbell, History, Home, LineChart, ListChecks, Scale,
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
