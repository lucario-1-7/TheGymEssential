import { useEffect, useEffectEvent } from 'react'
import { App } from '@capacitor/app'
import { Capacitor } from '@capacitor/core'

// Calls onBack for Android's back button, as long as `open`. By default Capacitor goes back in the
// history, and does nothing when there is nothing to go back to. Listening turns that off for the
// whole app, so it is only done while something on screen has its own use for the button.
export function useBackButton(open, onBack) {
  const back = useEffectEvent(() => onBack())
  useEffect(() => {
    if (!open || !Capacitor.isNativePlatform?.()) return
    const listener = App.addListener('backButton', () => back())
    return () => { listener.then(l => l.remove()) }
  }, [open])
}
