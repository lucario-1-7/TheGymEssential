// "2026-12-14" as "14 December 2026", in the phone's own order. PubMed sometimes gives only a
// month or a year. The parts are read one by one because new Date('2026-12-14') means midnight
// in London, which is still the day before in America.
export function paperDate(value) {
  const [year, month, day] = value.split('-').map(Number)
  if (!month) return String(year)
  return new Date(year, month - 1, day || 1).toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'long',
    day: day ? 'numeric' : undefined,
  })
}
