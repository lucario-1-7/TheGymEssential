import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { setImmediate } from 'node:timers'
import { syncFeed } from '../src/research/feed/download.js'

const SAMPLE_FEED = new URL('../src/research/sampleFeed/', import.meta.url)
const sample = JSON.parse(readFileSync(new URL('reports/43003902.json', SAMPLE_FEED), 'utf8'))
const BASE = 'https://feed.example/app/'
const MONTHS = ['2026-10', '2026-11', '2026-12', '2027-01', '2027-02']

const monthFile = (month, version) => ({ format: 1, month, version, reports: [sample] })
const indexFile = (versions, change) => ({
  format: 1,
  generated: '2026-12-24T06:17:00Z',
  months: Object.entries(versions).map(([month, version]) => ({ month, file: `${month}.json`, reports: 1, version })),
  ...change,
})

const answer = (body, status = 200) => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status })
const noNetwork = () => { throw new TypeError('Failed to fetch') }
const hangs = () => new Promise(() => {})
// An answer without the header that lets another site read it.
const unreadable = (options) => (options.mode === 'no-cors' ? answer('') : noNetwork())
// The connection is lost halfway through the answer.
const cutOff = (options) => (options.mode === 'no-cors' ? noNetwork() : new Response(new ReadableStream({
  start(controller) {
    controller.enqueue(new TextEncoder().encode('{"format":'))
    controller.error(new TypeError('network error'))
  },
})))

// A phone with some months stored and a feed whose answers are given by file name.
function phone(stored, answers) {
  const versions = new Map(Object.entries(stored))
  const asked = []
  return {
    versions,
    asked,
    sync: () => syncFeed({
      request: async (url, options) => {
        if (options.mode !== 'no-cors') asked.push(url.replace(BASE, ''))
        const reply = answers[new URL(url).pathname.split('/').pop()]
        return typeof reply === 'function' ? reply(options) : reply === undefined ? answer('Not found', 404) : answer(reply)
      },
      baseUrl: BASE,
      storedVersions: async () => new Map(versions),
      saveMonth: async ({ month, version }) => { versions.set(month, version) },
      onProblem: () => {},
    }),
  }
}

test('the first check downloads everything, the next one only the index', async () => {
  const p = phone({}, { 'index.json': indexFile({ '2026-12': 'a', '2027-01': 'b' }), '2026-12.json': monthFile('2026-12', 'a'), '2027-01.json': monthFile('2027-01', 'b') })
  assert.equal(await p.sync(), 'idle')
  assert.deepEqual(p.asked, ['index.json', '2027-01.json', '2026-12.json'])
  assert.deepEqual([...p.versions], [['2027-01', 'b'], ['2026-12', 'a']])

  p.asked.length = 0
  assert.equal(await p.sync(), 'idle')
  assert.deepEqual(p.asked, ['index.json'])
})

test('the feed as the pipeline builds it is accepted, with every report', async () => {
  const saved = {}
  const result = await syncFeed({
    request: async (url) => answer(readFileSync(new URL(url.replace(BASE, '').split('?')[0], SAMPLE_FEED), 'utf8')),
    baseUrl: BASE,
    storedVersions: async () => new Map(),
    saveMonth: async ({ month }, entries) => { saved[month] = entries.filter(entry => entry.report).length },
    onProblem: assert.fail,
  })
  assert.equal(result, 'idle')
  const index = JSON.parse(readFileSync(new URL('index.json', SAMPLE_FEED), 'utf8'))
  assert.deepEqual(saved, Object.fromEntries(index.months.map(({ month, reports }) => [month, reports])))
})

test('only the month that changed is downloaded', async () => {
  const p = phone({ '2026-12': 'a', '2027-01': 'b' }, { 'index.json': indexFile({ '2026-12': 'a2', '2027-01': 'b' }), '2026-12.json': monthFile('2026-12', 'a2') })
  assert.equal(await p.sync(), 'idle')
  assert.deepEqual(p.asked, ['index.json', '2026-12.json'])
  assert.equal(p.versions.get('2026-12'), 'a2')
})

test('one failed month does not stop the others and is asked for again', async () => {
  const versions = Object.fromEntries(MONTHS.map(m => [m, 'v']))
  const files = Object.fromEntries(MONTHS.map(m => [`${m}.json`, monthFile(m, 'v')]))
  const problems = {
    'cut off file': JSON.stringify(monthFile('2026-12', 'v')).slice(0, 500),
    'login page': '<!doctype html><title>Log in to Wi-Fi</title>',
    'stale copy': monthFile('2026-12', 'older'),
    'not found': undefined,
  }
  for (const [name, reply] of Object.entries(problems)) {
    const answers = { 'index.json': indexFile(versions), ...files, '2026-12.json': reply }
    const p = phone({ '2026-12': 'before' }, answers)
    assert.equal(await p.sync(), 'failed', name)
    assert.equal(p.versions.get('2026-12'), 'before', name)
    assert.deepEqual([...p.versions.keys()].sort(), MONTHS, name)

    p.asked.length = 0
    answers['2026-12.json'] = files['2026-12.json']
    assert.equal(await p.sync(), 'idle', name)
    assert.deepEqual(p.asked, ['index.json', '2026-12.json'], name)
  }
})

test('a month that cannot be saved counts as failed', async () => {
  const saved = []
  const result = await syncFeed({
    request: async (url) => answer(url.includes('index') ? indexFile({ '2026-12': 'a', '2027-01': 'b' }) : url.includes('2026-12') ? monthFile('2026-12', 'a') : monthFile('2027-01', 'b')),
    baseUrl: BASE,
    storedVersions: async () => new Map(),
    saveMonth: async ({ month }) => {
      if (month === '2027-01') throw new Error('QuotaExceededError')
      saved.push(month)
    },
    onProblem: () => {},
  })
  assert.equal(result, 'failed')
  assert.deepEqual(saved, ['2026-12'])
})

test('no connection is offline, a useless answer is a failure', async () => {
  const cases = [
    ['offline', noNetwork],
    ['offline', cutOff],
    ['failed', undefined], // 404
    ['failed', unreadable],
    ['failed', () => answer('Busy', 503)],
    ['failed', '<!doctype html><title>Log in to Wi-Fi</title>'],
    ['failed', ''],
    ['failed', 'null'],
    ['failed', JSON.stringify(JSON.stringify(indexFile({})))], // a JSON text inside a JSON text
    ['failed', indexFile({}, { months: null })],
    ['app_update_needed', { format: 2 }],
  ]
  for (const [expected, reply] of cases) {
    const p = phone({ '2026-12': 'a' }, { 'index.json': reply })
    assert.equal(await p.sync(), expected, String(reply))
    assert.deepEqual([...p.versions], [['2026-12', 'a']])
    assert.deepEqual(p.asked, ['index.json'])
  }
})

test('losing the connection between files is offline', async () => {
  const p = phone({}, { 'index.json': indexFile({ '2026-12': 'a', '2027-01': 'b' }), '2026-12.json': 'garbage', '2027-01.json': noNetwork })
  assert.equal(await p.sync(), 'offline')
})

test('usable months are saved when an entry in the index is no good', async () => {
  const index = indexFile({ '2026-12': 'a' })
  index.months.push({ month: 'later' })
  const p = phone({}, { 'index.json': index, '2026-12.json': monthFile('2026-12', 'a') })
  assert.equal(await p.sync(), 'failed')
  assert.equal(p.versions.get('2026-12'), 'a')
})

test('time limits work when the abort signal is ignored', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const settle = () => new Promise(resolve => setImmediate(resolve))

  const index = phone({}, { 'index.json': hangs }).sync()
  await settle()
  t.mock.timers.tick(20_000)
  assert.equal(await index, 'failed')

  // No connection, and then no answer to the question whether there is one.
  const offline = phone({}, { 'index.json': (options) => (options.mode === 'no-cors' ? hangs() : noNetwork()) }).sync()
  await settle()
  t.mock.timers.tick(10_000)
  assert.equal(await offline, 'offline')

  const p = phone({}, { 'index.json': indexFile({ '2026-12': 'a', '2027-01': 'b' }), '2026-12.json': monthFile('2026-12', 'a'), '2027-01.json': hangs })
  const months = p.sync()
  while (p.asked.length < 3) await settle()
  await settle()
  t.mock.timers.tick(60_000)
  assert.equal(await months, 'failed')
  assert.deepEqual([...p.versions], [['2026-12', 'a']])
})
