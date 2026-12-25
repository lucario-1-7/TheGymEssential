// Stands in for the internet in test builds (VITE_RESEARCH_FEED=sample). It answers the same
// requests with the same kind of answers, so everything after the request is the real code.
// Nothing outside test builds may import this, or the samples end up in the normal app.

// Made from reports/ by pipeline/build_feed.py, the same way as the real feed.
const files = import.meta.glob(['./index.json', './????-??.*.json'], { eager: true, import: 'default' })

export const MODES = {
  normal: 'Normal',
  offline: 'Offline',
  slow: 'Slow connection',
  brokenFile: 'Broken file',
  brokenReport: 'One broken report',
  newVersion: 'New version with a changed report',
  retracted: 'This month\'s papers retracted',
  needsUpdate: 'Needs an app update',
}

const KEY = 'tge.research.testFeed'
export const readMode = () => (localStorage.getItem(KEY) in MODES ? localStorage.getItem(KEY) : 'normal')
export const saveMode = (mode) => localStorage.setItem(KEY, mode)

const SLOW_MS = 5000

export async function sampleFetch(url, options) {
  const mode = readMode()
  if (mode === 'offline') throw new TypeError('Failed to fetch')
  // The samples are on the phone, so the real address is asked too. Any answer, also "not
  // found", means there is a connection, and in airplane mode this fails the way it should.
  // navigator.onLine is no help: the Android app isn't allowed to see the network state.
  await fetch(url, { ...options, mode: 'no-cors' })
  if (mode === 'slow') await new Promise(resolve => setTimeout(resolve, SLOW_MS))

  const text = answer(new URL(url).pathname.split('/').pop(), mode)
  return new Response(text ?? 'Not found', { status: text === undefined ? 404 : 200 })
}

// What happens to the newest month. It also gets a version of its own, because the app only
// asks for a month whose version it doesn't have.
const CHANGES = {
  brokenFile: (text) => text.slice(0, text.length / 2),
  brokenReport: (text) => edit(text, reports => { delete reports[0].analysis }),
  newVersion: (text) => edit(text, reports => {
    const report = reports.find(r => r.status.state === 'active') ?? reports[0]
    report.status = {
      state: 'corrected',
      changed: new Date().toISOString().slice(0, 10),
      note: 'This correction was made up by the test feed. The real paper has none.',
    }
    report.analysis.headline = `Changed: ${report.analysis.headline}`
  }),
  // The same change the pipeline makes, see recheck.py.
  retracted: (text) => edit(text, reports => {
    const changed = new Date().toISOString().slice(0, 10)
    for (const report of reports) report.status = { state: 'retracted', changed, note: 'This retraction was made up by the test feed. The real paper has none.' }
  }),
}

function edit(text, change) {
  const file = JSON.parse(text)
  change(file.reports)
  return JSON.stringify(file)
}

function answer(name, mode) {
  if (!files[`./${name}`]) return undefined
  const file = structuredClone(files[`./${name}`])
  if (name === 'index.json' && mode === 'needsUpdate') return JSON.stringify({ ...file, format: 2 })
  if (!CHANGES[mode]) return JSON.stringify(file)

  const newest = files['./index.json'].months.map(entry => entry.month).sort().at(-1)
  if (name === 'index.json') {
    file.months.find(entry => entry.month === newest).version += `-${mode}`
    return JSON.stringify(file)
  }
  if (file.month !== newest) return JSON.stringify(file)
  file.version += `-${mode}`
  return CHANGES[mode](JSON.stringify(file))
}
