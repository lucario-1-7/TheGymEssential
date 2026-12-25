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

`<PageStack />` inside Layout renders whichever page matches the current URL, and animates between pages.

### Responsive design: two navigation modes

The layout has **one sidebar for desktop, one bottom tab bar for mobile**, and they share the same nav data (`lib/nav.js`):

```jsx
// Desktop: sidebar visible, bottom tabs hidden
<aside className="hidden md:flex w-60 ...">  {/* only shows at md+ */}
  {allNav.map(l => <NavLink ... />)}
</aside>

// Mobile: bottom tabs visible, sidebar hidden
<nav className="fixed bottom-0 md:hidden ...">  {/* only shows below md */}
  <span className="tab-bubble" ... />         {/* slides to the active tab */}
  {tabs.map(t => <Link ... />)}               {/* primaryNav plus More */}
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
// These are listed on the More page on mobile
```

### Page transitions (PageStack.jsx)

On phones a new page slides over the old one like a sheet of paper. `PageStack` goes through
three phases:

1. **waiting:** the new page loads out of sight while the old one stays on screen. It's ready
   when its `<Page loading={...}>` stops loading. After 50 ms it goes anyway and slides in with
   its spinner, so every tap gets a quick answer.
2. **moving:** the new page slides in over the old one, which dims under a shade.
3. **idle:** the old page is removed, the new one takes its place in the document, and the
   window scrolls to the top.

The side comes from `navPosition()` in `lib/nav.js`: tabs in their order from left to right, with
pages opened from a tab just to its right. On desktop, and with reduced motion on, there is no
moving phase: the new page replaces the old one, with a short fade on desktop.

What keeps the slide smooth on a phone:

- **Only two things move:** the new page, which is a `position: fixed` sheet the size of the
  screen while it slides, and the shade. Both animate only `transform` or `opacity`, which the
  browser can do without laying out or painting again. The old page isn't touched, because a list
  of 256 exercises is about 18,000 px tall and moving it would mean redrawing it.
- **Heavy work waits for the slide to end.** `PageTransitionContext` in `lib/pageTransition.js`
  has a `settled` flag for this. `Page` holds back content that arrives halfway, `TrendChart`
  waits to load the chart library, and `useFirstRows(rows)` gives a long list only its first
  screenful until then. Use it for any new page with a long list, and put the `lazy-row` class on
  the rows.

While a page is moving it has a CSS transform, and `position: fixed` inside a transformed element
is relative to that element, not the screen. Anything fixed that can be open as a page arrives
needs `createPortal`, like the missed session popup in `Dashboard.jsx`.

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

Shortened. The real one also has the [Research](10_RESEARCH.md) layer, which sits next to these routes and not inside them.

```jsx
function App() {
  return (
    <>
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
    </>
  )
}
```

**Reduced motion:** animations are plain CSS, and a `prefers-reduced-motion` rule in `index.css` turns the page and bar animations off for users who ask their phone for less movement.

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
| Change page transitions | `index.css` → `.page-enter` (look and speed), `PageStack.jsx` (phases and timing) |
