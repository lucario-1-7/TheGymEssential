import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { createBrowserRouter, RouterProvider } from 'react-router-dom'
import { Capacitor } from '@capacitor/core'
import '@fontsource-variable/geist'
import './index.css'
import App from './App.jsx'
import { AuthProvider } from './auth/AuthContext.jsx'
import { hideBootScreen } from './lib/bootScreen.js'
import { startInTracker } from './lib/researchMode.js'

// Match the Android status bar to the near-black theme (native only).
if (Capacitor.isNativePlatform?.()) {
  import('@capacitor/status-bar').then(({ StatusBar, Style }) => {
    StatusBar.setStyle({ style: Style.Dark }).catch(() => {})
    StatusBar.setBackgroundColor({ color: '#0a0a0b' }).catch(() => {})
    // Keep app content below the status bar (don't draw underneath it).
    StatusBar.setOverlaysWebView({ overlay: false }).catch(() => {})
  }).catch(() => {})
}

startInTracker(() => {
  // A data router, so pages can use useBlocker to guard unsaved changes. The routes
  // themselves live in App.
  const router = createBrowserRouter([
    { path: '*', element: <AuthProvider><App /></AuthProvider> },
  ])

  createRoot(document.getElementById('root')).render(
    <StrictMode>
      <RouterProvider router={router} />
    </StrictMode>
  )
})

// Pages dismiss the boot screen when they're ready. If one never is, don't trap the user.
setTimeout(hideBootScreen, 10000)
