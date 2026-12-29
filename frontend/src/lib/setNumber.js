// The number the next set gets. A unilateral set is two rows, left and right, with the same number.
// When the sides are logged one at a time, a side goes to the first set that only has the other one.
export function nextSetNumber(sets, side = 'both', isWarmup = false) {
  const other = { left: 'right', right: 'left' }[side]
  const halves = sets.filter(s =>
    s.side === other && !!s.is_warmup === isWarmup && !sets.some(t => t.set_number === s.set_number && t.side === side))
  if (other && halves.length) return Math.min(...halves.map(s => s.set_number))
  return Math.max(0, ...sets.map(s => s.set_number)) + 1
}

// The number to show. Deleting a set leaves a gap in the stored numbers, and the list shouldn't have one.
export const shownNumber = (sets, number) => new Set(sets.map(s => s.set_number).filter(n => n < number)).size + 1
