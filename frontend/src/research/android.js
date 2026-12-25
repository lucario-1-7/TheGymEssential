import { useEffect, useRef } from 'react'
import { App } from '@capacitor/app'
import { Capacitor } from '@capacitor/core'
import { closeReport } from '../lib/researchMode.js'

// Android's back button in Research. By default Capacitor goes back in the history, and does
// nothing when there is nothing to go back to, which is what happens on Home. A Research tab
// has the tracker behind it in the history, so there the default would switch modes. Listening
// turns the default off for the whole app, so it is only done while Research is open.
export function useBackButton(open) {
  useEffect(() => {
    if (!open || !Capacitor.isNativePlatform?.()) return
    const listener = App.addListener('backButton', closeReport)
    return () => { listener.then(l => l.remove()) }
  }, [open])
}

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
