import { Component } from 'react'
import { hideBootScreen } from '../lib/bootScreen.js'
import { Button } from './ui/button'

// Shown in place of a page that couldn't be loaded or drawn, so a problem in one never takes the
// others down with it.
export default class Guard extends Component {
  state = { failed: false }

  static getDerivedStateFromError() {
    return { failed: true }
  }

  componentDidCatch() {
    hideBootScreen() // it waits for a page that is ready
  }

  render() {
    if (!this.state.failed) return this.props.children
    const { onRetry, onBack } = this.props
    return (
      <div role="alert" className="flex flex-col items-center gap-2 px-6 pt-24 text-center">
        <h1 className="text-lg font-medium">Couldn't open this page</h1>
        <p className="text-[0.9375rem]/[1.375rem] text-muted-foreground">Something went wrong. Your workouts are still stored.</p>
        <div className="mt-2 flex gap-2">
          {onBack && <Button variant="outline" className="h-11 px-4" onClick={onBack}>Back</Button>}
          <Button className="h-11 px-4" onClick={onRetry}>Try again</Button>
        </div>
      </div>
    )
  }
}
