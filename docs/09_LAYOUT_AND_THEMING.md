# Feature: Layout, Theming & Shared Components

> The visual shell, navigation, design tokens, and reusable UI components.

---

## The Layout (Layout.jsx)

`Layout` wraps every page. It's specified in the route config:

```jsx
// App.jsx
<Route path="/" element={<Layout />}>
  <Route index element={<Dashboard />} />
  <Route path="exercises" element={<Exercises />} />
  {/* ... */}
</Route>
```

`<Outlet />` inside Layout renders whichever page matches the current URL.

### Responsive design: two navigation modes

The layout has **one sidebar for desktop, one bottom tab bar for mobile**, and they share the same nav data:

```jsx
// Desktop: sidebar visible, bottom tabs hidden
<aside className="hidden md:flex w-60 ...">  {/* only shows at md+ */}
  {allNav.map(l => <NavLink ... />)}
</aside>

// Mobile: bottom tabs visible, sidebar hidden
<nav className="fixed bottom-0 md:hidden ...">  {/* only shows below md */}
  {primaryNav.map(l => <NavLink ... />)}
  <button onClick={() => setMoreOpen(true)}>More</button>
</nav>
```

### Primary vs secondary navigation

```jsx
const primaryNav = [
  { to: '/',          label: 'Home',     icon: Home },
  { to: '/history',   label: 'History',  icon: History },
  { to: '/progress',  label: 'Progress', icon: LineChart },
]
// These get bottom tabs on mobile

const secondaryNav = [
  { to: '/workouts',  label: 'My Workouts',      icon: ListChecks },
  { to: '/outlines',  label: 'Workout Outlines',  icon: ClipboardList },
  { to: '/bodyweight', label: 'Bodyweight',        icon: Scale },
  { to: '/exercises', label: 'Exercises',          icon: Dumbbell },
  { to: '/backup',    label: 'Backup',             icon: CloudUpload },
]
// These live behind the "More" bottom sheet on mobile
```

### The "More" bottom sheet (mobile only)

```jsx
{moreOpen && (
  <div className="fixed inset-0 z-50 md:hidden">
    {/* Dark overlay — click to close */}
    <div className="absolute inset-0 bg-black/60" onClick={() => setMoreOpen(false)} />

    {/* Bottom sheet */}
    <div className="absolute inset-x-0 bottom-0 rounded-t-2xl bg-card p-4">
      {secondaryNav.map(l => <NavLink ... onClick={() => setMoreOpen(false)} />)}
    </div>
  </div>
)}
```

### Page transitions

Every page change gets a subtle fade + slide animation:

```jsx
<motion.div
  key={pathname}           // re-triggers animation on route change
  initial={{ opacity: 0, y: 6 }}
  animate={{ opacity: 1, y: 0 }}
  transition={{ duration: 0.15 }}
>
  <Outlet />
</motion.div>
```

### Mobile safe areas

The layout respects the phone's status bar and home indicator:

```jsx
// Top bar extra padding for status bar
style={{ paddingTop: 'calc(env(safe-area-inset-top) + 0.75rem)' }}

// Bottom tabs padding for home indicator
style={{ paddingBottom: 'env(safe-area-inset-bottom)' }}
```

`env(safe-area-inset-*)` is a CSS function that returns the safe area insets on phones with notches/curved corners. On desktop/web it returns 0.

---

## The theme (index.css)

All colors are defined as CSS custom properties with HSL channel values:

```css
:root {
  --background: 240 6% 4%;       /* near-black */
  --foreground: 240 6% 96%;      /* near-white */

  --card: 240 5% 9%;             /* slightly lighter black */
  --primary: 258 90% 66%;        /* violet — the brand color */
  --secondary: 240 4% 13%;       /* dark gray */
  --muted: 240 4% 16%;           /* slightly lighter gray */
  --muted-foreground: 240 5% 65%; /* medium gray for secondary text */

  --destructive: 0 72% 51%;      /* red for delete actions */
  --border: 240 4% 15%;          /* subtle dark borders */
  --ring: 258 90% 66%;           /* focus ring = same as primary */

  --radius: 0.75rem;             /* border-radius for all cards/buttons */
}
```

**Why HSL channels without `hsl()`?** Tailwind's `bg-primary`, `text-primary`, etc. compose these values with an opacity modifier. If you wrote `hsl(258 90% 66%)`, you couldn't do `bg-primary/50` (50% opacity).

### How Tailwind uses these

In `tailwind.config.js`, these CSS vars are mapped to Tailwind class names:

```js
// tailwind.config.js (simplified)
colors: {
  background: 'hsl(var(--background))',
  foreground: 'hsl(var(--foreground))',
  primary: { DEFAULT: 'hsl(var(--primary))', foreground: 'hsl(var(--primary-foreground))' },
  // ...
}
```

So `bg-card` → `background: hsl(240 5% 9%)` and `text-primary` → `color: hsl(258 90% 66%)`.

### How to restyle the whole app

Change the CSS variables in `index.css`. Every component that uses `bg-primary`, `text-muted-foreground`, `border-border`, etc. will automatically update.

### The font

```css
body {
  font-family: 'Geist Variable', ui-sans-serif, system-ui, sans-serif;
}
```

Loaded via `@fontsource-variable/geist` in `main.jsx`.

---

## Shared components

### Button (`components/ui/button.jsx`)

A shadcn/ui button with variants:

```jsx
// Usage:
<Button>Default (violet)</Button>
<Button variant="outline">Outlined</Button>
<Button variant="ghost">No background</Button>
<Button variant="destructive">Red (delete actions)</Button>
<Button size="sm">Smaller</Button>
```

### Card (`components/ui/card.jsx`)

```jsx
<Card>
  <CardHeader>
    <CardTitle>Title</CardTitle>
  </CardHeader>
  <CardContent>
    Content goes here
  </CardContent>
</Card>
```

### Input (`components/ui/input.jsx`)

```jsx
<Input
  placeholder="Enter something"
  value={value}
  onChange={e => setValue(e.target.value)}
  className="bg-secondary border-border"
/>
```

### Popup (`components/Popup.jsx`)

A toast-like notification that auto-dismisses:

```jsx
// It auto-closes after `duration` ms (default 5000)
<Popup show={showPr} onClose={() => setShowPr(false)}>
  <p>You hit your PR!</p>
</Popup>
```

Implementation:

```jsx
export default function Popup({ show, onClose, duration = 5000, children }) {
  const cb = useRef(onClose)
  cb.current = onClose  // keep the latest onClose without restarting the timer

  useEffect(() => {
    if (!show) return
    const t = setTimeout(() => cb.current?.(), duration)
    return () => clearTimeout(t)
  }, [show, duration])

  if (!show) return null

  // Centered floating card at the bottom of the screen
  return (
    <div className="pointer-events-none fixed bottom-24 z-[55] ...">
      <div className="pointer-events-auto rounded-xl bg-card px-5 py-4 shadow-xl">
        {children}
      </div>
    </div>
  )
}
```

**The `useRef` trick:** `onClose` might change every render (because it's often an inline arrow function). The timer should always call the latest version. By storing it in a ref, the timer can access the current callback without needing to restart.

### TrendChart (`components/TrendChart.jsx`)

A wrapper around Recharts' `LineChart`:

```jsx
export default function TrendChart({ data, xKey = 'date', yKey, color, unit }) {
  return (
    <ResponsiveContainer width="100%" height={260}>
      <LineChart data={data}>
        <CartesianGrid strokeDasharray="3 3" stroke="#27272a" />
        <XAxis dataKey={xKey} />
        <YAxis domain={['auto', 'auto']} />
        <Tooltip formatter={(value) => [`${value}${unit}`, '']} />
        <Line dataKey={yKey} stroke={color} strokeWidth={2} />
      </LineChart>
    </ResponsiveContainer>
  )
}
```

Used by: `Progress.jsx` (e1RM/weight/volume charts) and `Bodyweight.jsx`.

---

## The AuthContext (auth/AuthContext.jsx)

A stub from the server-based days. Now always returns a fixed local user:

```jsx
const LOCAL_USER = { id: 'local', name: 'Me' }

export function AuthProvider({ children }) {
  return (
    <AuthContext.Provider value={{ user: LOCAL_USER, token: 'local' }}>
      {children}
    </AuthContext.Provider>
  )
}

export function useUserId() {
  return LOCAL_USER.id      // always returns 'local'
}
```

Pages call `useUserId()` to build API paths like `/sessions/local`. The `local` in the URL doesn't actually matter (the handlers ignore it), but it keeps the URL structure consistent with the old server API.

---

## Haptics (lib/haptics.js)

Phone vibration feedback, native-only:

```jsx
// Gentle tap when logging a set
export async function tapLight() {
  const m = await load()  // lazily loads @capacitor/haptics
  if (!m) return          // no-op in the browser
  await m.Haptics.impact({ style: m.ImpactStyle.Light })
}

// Celebratory pattern for a PR
export async function celebrate() {
  const m = await load()
  if (!m) return
  await Haptics.impact({ style: ImpactStyle.Heavy })   // THUD
  await wait(110)
  await Haptics.impact({ style: ImpactStyle.Heavy })   // THUD
  await wait(110)
  await Haptics.notification({ type: NotificationType.Success })  // ✓ buzz
}
```

### Why lazy loading?

```jsx
async function load() {
  if (!Capacitor.isNativePlatform?.()) return null  // skip in browser
  try { return await import('@capacitor/haptics') } catch { return null }
}
```

The `import()` is dynamic, not a static `import` at the top of the file. This keeps `@capacitor/haptics` out of the web bundle — it's only loaded when running as a native app.

---

## The `cn()` utility (lib/utils.js)

```js
import { clsx } from "clsx"
import { twMerge } from "tailwind-merge"

export function cn(...inputs) {
  return twMerge(clsx(inputs))
}
```

This is the standard shadcn/ui helper for merging Tailwind class names. `clsx` handles conditional classes, `twMerge` deduplicates conflicting Tailwind classes (e.g. `px-2 px-4` → `px-4`).

Used by the UI components (Button, Card, Input) to merge default styles with custom `className` props.

---

## Routing setup (App.jsx)

```jsx
function App() {
  return (
    <MotionConfig reducedMotion="user">
      <Onboarding />                      {/* Full-screen first-launch overlay */}
      <Routes>
        <Route path="/" element={<Layout />}>    {/* Layout wraps all pages */}
          <Route index element={<Dashboard />} />
          <Route path="exercises" element={<Exercises />} />
          <Route path="session/:sessionId" element={<Session />} />
          <Route path="workouts" element={<Workouts />} />
          <Route path="workouts/new" element={<ProgramBuilder />} />
          <Route path="workouts/:programId/edit" element={<ProgramBuilder />} />
          <Route path="progress" element={<Progress />} />
          <Route path="bodyweight" element={<Bodyweight />} />
          <Route path="history" element={<History />} />
          <Route path="outlines" element={<Outlines />} />
          <Route path="backup" element={<Backup />} />
        </Route>
      </Routes>
    </MotionConfig>
  )
}
```

**`MotionConfig reducedMotion="user"`** makes the Motion library respect the user's OS "reduce motion" setting. If they've enabled it, animations are toned down.

---

## Files to edit for common changes

| Change | File(s) |
|---|---|
| Add a new page | Create `pages/NewPage.jsx`, add route in `App.jsx`, add nav link in `Layout.jsx` |
| Change the theme colors | `index.css` → CSS custom properties |
| Add a light theme | Add a second set of CSS vars (e.g. under `.light`), add a toggle in `Layout.jsx` |
| Change the app name/logo | `Layout.jsx` → `Logo` component + the `<h1>` / `<span>` text |
| Change the font | `main.jsx` → swap the `@fontsource` import, `index.css` → `font-family` |
| Add a new bottom tab | `Layout.jsx` → `primaryNav` array (move something from `secondaryNav`) |
| Change page transitions | `Layout.jsx` → the `motion.div` props |
