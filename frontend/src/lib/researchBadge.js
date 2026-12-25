import { useSyncExternalStore } from 'react'
import { liveQuery } from 'dexie'
import { db } from '../local/db.js'
import { feedDb, markId } from '../research/feed/feedDb.js'

// The number of downloaded reports that haven't been read, for the switch on Home. It follows
// both databases, so it stays right after a sync, a restore or a report opened in another tab.
// Only the IDs are read, not the reports. Import nothing else from Research here, or all of it
// ends up in the main bundle.
const unread = liveQuery(async () => {
  const [ids, rows] = await Promise.all([
    feedDb.reports.toCollection().primaryKeys(),
    db.reportState.toArray(),
  ])
  const read = new Set(rows.filter(row => row.read === true).map(row => row.id))
  return ids.filter(id => !read.has(markId(id))).length
})

// Kept between visits to Home, so the number doesn't flash in each time.
let count = 0
let following = false
const listeners = new Set()

function subscribe(listener) {
  listeners.add(listener)
  if (!following) {
    following = true
    unread.subscribe(value => {
      count = value
      listeners.forEach(notify => notify())
    })
  }
  return () => listeners.delete(listener)
}

export const useUnreadCount = () => useSyncExternalStore(subscribe, () => count)
