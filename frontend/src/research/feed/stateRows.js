import { MAX_AHEAD_MS } from '../../local/reportState.js'

// Changes to a row of db.reportState. Each takes a row and returns the row as it should be, or
// the same object if there is nothing to write.

export const newRow = (id) => ({ id, read: false, saved: false, saved_changed: null })

// `retracted` says whether the paper was marked as retracted when the report was opened. Then
// the user knows, and New doesn't have to tell them any more.
export function asRead(row, retracted = false) {
  const tell = retracted && row.retraction_seen !== true
  if (row.read === true && !tell) return row
  return { ...row, read: true, ...(tell && { retraction_seen: true }) }
}

// Takes back a "Mark as read". A retraction it showed then counts as not seen either.
export function asUnread(row) {
  const { retraction_seen: _, ...rest } = row
  return { ...rest, read: false }
}

// The latest change wins when a backup is combined with the phone, so each change needs a
// later time than the one before it, even if the phone's clock has been moved back a little.
// A time too far ahead to be real is replaced, because combining ignores those.
export function asSaved(row, saved, now) {
  const before = Date.parse(row.saved_changed)
  const at = before >= now && before <= now + MAX_AHEAD_MS ? before + 1 : now
  return { ...row, saved, saved_changed: new Date(at).toISOString() }
}
