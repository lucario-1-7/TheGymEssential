const TIME = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' })
const DAY = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short' })
const DAY_AND_YEAR = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', year: 'numeric' })

const startOfDay = (date) => new Date(date).setHours(0, 0, 0, 0)

export const timeLabel = (date) => TIME.format(date)

// "today", "yesterday", "19 Dec", or "19 Dec 2025" in another year. The feed's day can be ahead
// of the phone's, depending on the time zone, and still counts as today.
export function dayLabel(date) {
  const now = new Date()
  const days = Math.round((startOfDay(now) - startOfDay(date)) / 86_400_000)
  if (days <= 0) return 'today'
  if (days === 1) return 'yesterday'
  return (date.getFullYear() === now.getFullYear() ? DAY : DAY_AND_YEAR).format(date)
}
