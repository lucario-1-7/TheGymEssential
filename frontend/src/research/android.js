import { useEffect, useRef } from 'react'
import { Capacitor } from '@capacitor/core'

// Matches the status bar to Research while it is on screen. Only Android 14 and older need this.
// From Android 15 the app draws behind the bar, so it always has the colour of the page. It
// changes after the wipe, so that the call to Android can't hold the wipe up.
export function useStatusBarColor(open, moving) {
  const shown = useRef(false)
  useEffect(() => {
    if (moving || shown.current === open || !Capacitor.isNativePlatform?.()) return
    shown.current = open
    setStatusBar(open ? '#141A0F' : '#0a0a0b')
  }, [open, moving])
}

async function setStatusBar(color) {
  try {
    const { StatusBar } = await import('@capacitor/status-bar')
    await StatusBar.setBackgroundColor({ color })
  } catch { /* only a colour */ }
}
