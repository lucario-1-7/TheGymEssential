// Decides what in a downloaded file can be used. No browser or database code in here, so it
// can be tested on its own (tests/feedCheck.test.js).
//
// Strict about what the screens read without looking first, because one wrong type there
// crashes the page. Extra fields and values this version doesn't know are let through,
// because the feed can be newer than the app.

const FORMAT = 1

const isObject = (v) => typeof v === 'object' && v !== null && !Array.isArray(v)
const isString = (v) => typeof v === 'string'
const isText = (v) => isString(v) && v.trim() !== ''
const orNull = (test) => (v) => v == null || test(v)
const listOf = (test) => (v) => Array.isArray(v) && v.every(test)
const shape = (fields) => (v) => isObject(v) && Object.entries(fields).every(([name, test]) => test(v[name]))

// A day that exists, so 2026-02-31 fails.
function isDay(v) {
  if (!isString(v) || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false
  const date = new Date(`${v}T00:00:00Z`)
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(v)
}
const isPaperDate = (v) => isDay(v) || (isString(v) && /^\d{4}(-(0[1-9]|1[0-2]))?$/.test(v))

// Links are made from these two, so nothing gets in that could lead anywhere else.
const isPmid = (v) => isString(v) && /^[1-9]\d{0,9}$/.test(v)
const isDoi = (v) =>
  isString(v) && /^10\.\d{4,9}(\.\d+)*\/[^\s\p{C}]{1,300}$/u.test(v) && !v.split('/').some(part => part === '.' || part === '..')
const isReportId = (v) => isString(v) && v.startsWith('pubmed:') && isPmid(v.slice(7))

// More digits than this can't be printed, and no paper has them.
const isFigure = (v) => Number.isFinite(v) && String(v).length <= 20

const gap = { missing: orNull(isString) }
const detail = shape({ ...gap, text: orNull(isString) })
const detailWithShort = shape({ ...gap, text: orNull(isString), short: orNull(isString) })

const hasReportShape = shape({
  id: isReportId,
  status: shape({ state: isText, changed: orNull(isDay), note: orNull(isString) }),
  added: isDay,
  basis: isText,
  categories: (v) => listOf(isText)(v) && v.length > 0,
  paper: shape({
    title: isText,
    pmid: isPmid,
    doi: orNull(isDoi),
    authors: orNull(listOf(isString)),
    journal: orNull(isString),
    published: orNull(isPaperDate),
  }),
  reported: shape({
    question: detail,
    design: detailWithShort,
    people: detailWithShort,
    duration: detailWithShort,
    compared: detail,
    measured: detail,
    results: listOf(shape({
      outcome: isText,
      unit: orNull(isString),
      groups: listOf(shape({ label: isText, value: orNull(isFigure) })),
      difference: isText,
      text: orNull(isString),
    })),
    limitations: shape({ ...gap, items: orNull(listOf(isString)) }),
    funding: detail,
    conflicts: detail,
  }),
  analysis: shape({
    headline: isText,
    card_line: isText,
    summary: isText,
    existing_research: shape({
      state: isText,
      agreement: orNull(isString),
      text: orNull(isString),
      sources: orNull(listOf(shape({ title: orNull(isString), pmid: orNull(isPmid), doi: orNull(isDoi), relation: orNull(isString) }))),
    }),
    weight: shape({
      rating: isText,
      main_reason: isText,
      main_caveat: isText,
      factors: listOf(shape({ factor: isText, text: isText })),
    }),
    takeaway: shape({ text: isText, enough_to_change_training: (v) => typeof v === 'boolean' }),
  }),
  made_by: shape({ model: orNull(isString) }),
})

export const isReport = (v) => hasReportShape(v) && v.id === `pubmed:${v.paper.pmid}`

const isMonthEntry = shape({
  month: (v) => isString(v) && /^\d{4}-(0[1-9]|1[0-2])$/.test(v),
  // A plain file name, so an entry can't point to another folder or site.
  file: (v) => isString(v) && /^[\w-]+(\.[\w-]+)*\.json$/.test(v),
  version: isText,
})

// Returns the months that can be asked for and how many entries were unusable. Throws if this
// is not an index at all, such as a Wi-Fi login page.
export function checkIndex(data) {
  if (!isObject(data) || !Number.isInteger(data.format) || data.format < 1) throw new Error('not a feed index')
  // Only the number is certain to mean the same in a later format, so nothing else is read.
  if (data.format > FORMAT) return { needsUpdate: true }
  if (!Array.isArray(data.months)) throw new Error('an index without months')

  const seen = new Set()
  const months = data.months.filter(entry => isMonthEntry(entry) && !seen.has(entry.month) && seen.add(entry.month))
  return { needsUpdate: false, months, unusable: data.months.length - months.length }
}

// Newest first, so the reports people came for arrive before the archive.
export function monthsToDownload(months, storedVersions) {
  return months
    .filter(({ month, version }) => storedVersions.get(month) !== version)
    .sort((a, b) => (a.month < b.month ? 1 : -1))
}

// Returns { id, report } for every report in the file, in its order. An unusable report has
// report: null, and id: null if even that can't be read. Throws if the file as a whole is no
// good or isn't the version the index promised, which happens when a cache is behind.
export function checkMonth(data, { month, version }) {
  if (!isObject(data) || data.format !== FORMAT || data.month !== month || !Array.isArray(data.reports)) {
    throw new Error('not a month of reports')
  }
  if (data.version !== version) throw new Error('not the version in the index')

  const seen = new Set()
  const entries = data.reports
    .map(report => ({ id: isReportId(report?.id) ? report.id : null, report: isReport(report) ? report : null }))
    .filter(({ id }) => id === null || (!seen.has(id) && seen.add(id)))
  if (entries.length > 0 && !entries.some(entry => entry.report)) throw new Error('no usable reports')
  return entries
}

// The rows to store for a month, given the rows stored for it now. In place of an unusable
// report the last good copy stays. If an unusable one can't be identified, it could be any
// that has gone missing, so all of those stay.
export function monthRows(month, entries, stored) {
  const lastGood = new Map(stored.map(row => [row.id, row.report]))
  const rows = entries
    .map(({ id, report }, position) => ({ id, month, position, report: report ?? lastGood.get(id) }))
    .filter(row => row.report)
  if (entries.some(entry => entry.id === null)) {
    const listed = new Set(entries.map(entry => entry.id))
    rows.push(...stored.filter(row => !listed.has(row.id)))
  }
  return rows
}
