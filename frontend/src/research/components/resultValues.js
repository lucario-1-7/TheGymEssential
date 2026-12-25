export const hasValue = (group) => Number.isFinite(group.value)

// The feed's numbers lose their closing zeros, so 0.00 arrives as 0. All values of one result
// are shown with the same number of decimals, the way papers print them.
export function formatValues({ groups, unit }) {
  const decimals = Math.max(0, ...groups.filter(hasValue).map(g => String(g.value).split('.')[1]?.length ?? 0))
  const suffix = !unit ? '' : unit.startsWith('%') ? unit : ` ${unit}`
  return groups.map(g => (
    hasValue(g)
      ? g.value.toLocaleString('en', { minimumFractionDigits: decimals, maximumFractionDigits: 20 }) + suffix
      : 'No figure given'
  ))
}
