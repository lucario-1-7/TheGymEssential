// Combines the read and saved state of research reports from two places, the phone and a
// backup. The result is the same whichever comes first, and merging twice changes nothing.
// Rows: { id, read, saved, saved_changed, retraction_seen }, the last one only if it is true

// A phone with a wrong clock writes times that haven't happened yet. A day of difference
// is accepted. Anything later counts as unknown, or it would beat every real change
// until that date arrives.
export const MAX_AHEAD_MS = 24 * 60 * 60 * 1000

function cleanTime(value, now) {
  const ms = typeof value === 'string' ? Date.parse(value) : NaN
  return ms <= now + MAX_AHEAD_MS ? new Date(ms).toISOString() : null
}

// Null for a row without a usable ID. Otherwise whatever can still be read is kept.
function cleanRow(row, now) {
  if (typeof row?.id !== 'string' || !row.id) return null
  return {
    id: row.id,
    read: row.read === true,
    saved: row.saved === true,
    // If saved itself is unreadable, its time must not decide anything.
    saved_changed: typeof row.saved === 'boolean' ? cleanTime(row.saved_changed, now) : null,
    ...(row.retraction_seen === true && { retraction_seen: true }),
  }
}

// The later change to saved wins, so unsaving is remembered too. Any known time beats an
// unknown one, or a broken row would undo the user's changes on every restore. If the
// times are equal or both unknown, saved wins: an extra saved report is easy to remove,
// a lost one is hard to find again.
function lastSaveChange(a, b) {
  if (a.saved_changed === b.saved_changed) return a.saved ? a : b
  return (a.saved_changed ?? '') > (b.saved_changed ?? '') ? a : b
}

// Every report found on either side, with unusable rows left out.
export function mergeReportState(a, b, now) {
  const merged = new Map()
  for (const raw of [...a, ...b]) {
    const row = cleanRow(raw, now)
    if (!row) continue
    const other = merged.get(row.id)
    if (!other) {
      merged.set(row.id, row)
      continue
    }
    const { saved, saved_changed } = lastSaveChange(other, row)
    const seen = other.retraction_seen || row.retraction_seen
    merged.set(row.id, { id: row.id, read: other.read || row.read, saved, saved_changed, ...(seen && { retraction_seen: true }) })
  }
  return [...merged.values()]
}
