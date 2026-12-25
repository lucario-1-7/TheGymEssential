import Dexie from 'dexie'

// Downloaded reports. In a database of their own, because the main one is what gets backed up
// and replaced by a restore, and these can always be downloaded again. Keep this file small:
// the unread count on Home puts it in the main bundle.
//
// Test builds use another name, so made-up reports can't turn up as real ones when the normal
// app is installed over a test build.
const SAMPLE = import.meta.env.VITE_RESEARCH_FEED === 'sample'
export const feedDb = new Dexie(SAMPLE ? 'thegymessential-research-sample' : 'thegymessential-research')

// The ID a report's read and saved row has in the main database. The samples are real papers,
// so without a different one, reading a sample would count as reading the real report later.
export const markId = (id) => (SAMPLE ? `test:${id}` : id)

feedDb.version(1).stores({
  reports: 'id, month', // { id, month, position, report }, position is the place in its month
  months: 'month',      // { month, version }, always written together with that month's reports
  meta: 'key',          // { key: 'lastSync', value: ms }
})
