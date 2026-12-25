import { MAX_AHEAD_MS } from '../../local/reportState.js'

// Changes to a row of db.reportState. Each takes a row and returns the row as it should be, or
// the same object if there is nothing to write.

export const newRow = (id) => ({ id, read: false, saved: false, saved_changed: null })

export const asRead = (row) => (row.read === true ? row : { ...row, read: true })

// The latest change wins when a backup is combined with the phone, so each change needs a
// later time than the one before it, even if the phone's clock has been moved back a little.
// A time too far ahead to be real is replaced, because combining ignores those.
export function asSaved(row, saved, now) {
  const before = Date.parse(row.saved_changed)
  const at = before >= now && before <= now + MAX_AHEAD_MS ? before + 1 : now
  return { ...row, saved, saved_changed: new Date(at).toISOString() }
}
