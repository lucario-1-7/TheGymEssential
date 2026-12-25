import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { checkIndex, checkMonth, isReport, monthRows, monthsToDownload } from '../src/research/feed/checkFeed.js'

const REPORTS = new URL('../src/research/sampleFeed/reports/', import.meta.url)
const read = (name) => JSON.parse(readFileSync(new URL(name, REPORTS), 'utf8'))
const sample = read('43003902.json')
const report = (pmid = '43003902') => {
  const r = structuredClone(sample)
  r.id = `pubmed:${pmid}`
  r.paper.pmid = pmid
  return r
}
// The sample report with one thing changed.
const changed = (change) => {
  const r = report()
  change(r)
  return r
}
const entry = { month: '2026-12', file: '2026-12.json', reports: 1, version: 'a1b2c3' }
const month = (reports, change = {}) => ({ format: 1, month: '2026-12', version: 'a1b2c3', reports, ...change })

test('every report in the sample feed is accepted', () => {
  for (const name of readdirSync(REPORTS)) assert.equal(isReport(read(name)), true, name)
})

test('gaps are accepted where the format allows them', () => {
  assert.equal(isReport(changed(r => {
    r.basis = 'abstract'
    r.paper = { title: 'A title', pmid: r.paper.pmid, authors: null, journal: null, published: null, doi: null }
    for (const name of ['design', 'people', 'duration']) r.reported[name] = { short: null, text: null, missing: 'not_in_abstract' }
    r.reported.funding = { text: null, missing: 'not_in_abstract' }
    r.reported.limitations = { items: null, missing: 'not_in_abstract' }
    r.reported.results = []
  })), true)
  assert.equal(isReport(changed(r => { r.reported.results[0].groups[0].value = null })), true)
  for (const published of ['2026', '2026-11']) {
    assert.equal(isReport(changed(r => { r.paper.published = published })), true)
  }
})

test('extra fields and values this version does not know are accepted', () => {
  assert.equal(isReport(changed(r => {
    r.new_field = { anything: [1] }
    r.categories.push('sleep')
    r.status.state = 'under_review'
    r.basis = 'preprint'
    r.reported.results[0].difference = 'borderline'
    r.reported.funding = { text: null, missing: 'some_new_reason' }
    r.analysis.weight.rating = 'strong'
    r.analysis.weight.factors.push({ factor: 'dropout', text: 'Few left.' })
    r.analysis.existing_research = { state: 'compared', agreement: 'new_word', text: 'Text', sources: [{ title: 'A paper', pmid: '123' }] }
  })), true)
})

test('anything that would crash a screen is refused', () => {
  const bad = {
    'not an object': () => 'text',
    'no status': r => { delete r.status },
    'a day that does not exist': r => { r.added = '2026-02-31' },
    'a day in another form': r => { r.added = '24/12/2026' },
    'categories as text': r => { r.categories = 'hypertrophy' },
    'an object as category': r => { r.categories = [{}] },
    'an object as headline': r => { r.analysis.headline = { __html: '<b>x</b>' } },
    'an empty headline': r => { r.analysis.headline = ' ' },
    'no analysis': r => { r.analysis = null },
    'no takeaway': r => { delete r.analysis.takeaway },
    'text where yes or no belongs': r => { r.analysis.takeaway.enough_to_change_training = 'false' },
    'a missing field without a reason': r => { delete r.reported.funding },
    'results as null': r => { r.reported.results = null },
    'a result without groups': r => { delete r.reported.results[0].groups },
    'a figure as text': r => { r.reported.results[0].groups[0].value = '0.17' },
    'a figure too long to print': r => { r.reported.results[0].groups[0].value = 0.000012345678901234568 },
    'a number as unit': r => { r.reported.results[0].unit = 5 },
    'factors as an object': r => { r.analysis.weight.factors = {} },
    'authors as text': r => { r.paper.authors = 'Gavanda S' },
    'no made_by': r => { delete r.made_by },
  }
  for (const [name, change] of Object.entries(bad)) {
    const r = report()
    assert.equal(isReport(change(r) ?? r), false, name)
  }
})

test('IDs that could make a wrong or unsafe link are refused', () => {
  const withIds = (pmid, doi = null) => changed(r => {
    r.id = `pubmed:${pmid}`
    Object.assign(r.paper, { pmid, doi })
  })
  assert.equal(isReport(changed(r => { r.id = 'pubmed:1' })), false, 'ID of another paper')
  for (const pmid of ['', '0', '12a', '../1', '1/../../evil', ' 1', 43003902]) {
    assert.equal(isReport(withIds(pmid)), false, `pmid ${pmid}`)
  }
  const goodDois = ['10.1186/s13102-026-02343-y', '10.1000.10/123', '10.1002/(SICI)1097-0258(19980815/30)17:15/16<1661::AID-SIM968>3.0.CO;2-2']
  for (const doi of goodDois) assert.equal(isReport(withIds('1', doi)), true, `doi ${doi}`)
  const badDois = ['', 'https://evil.example/', 'javascript:alert(1)', '10.1186', '10.1186/', '10.1186/a b', '10.1186/../../evil', '10.1186/\ud800', 5]
  for (const doi of badDois) assert.equal(isReport(withIds('1', doi)), false, `doi ${doi}`)
  assert.equal(isReport(changed(r => {
    r.analysis.existing_research.sources = [{ title: 'A paper', pmid: 'javascript:alert(1)' }]
  })), false, 'pmid of a source')
})

test('an index gives its months', () => {
  assert.deepEqual(checkIndex({ format: 1, generated: 'x', months: [entry], extra: 1 }), { needsUpdate: false, months: [entry], unusable: 0 })
  assert.deepEqual(checkIndex({ format: 1, months: [] }), { needsUpdate: false, months: [], unusable: 0 })
})

test('a later format asks for an app update, whatever else is in the file', () => {
  assert.equal(checkIndex({ format: 2 }).needsUpdate, true)
  assert.equal(checkIndex({ format: 2, months: 'something new' }).needsUpdate, true)
})

test('a file that is not an index is refused', () => {
  for (const data of [null, 'text', 5, [], {}, { months: [entry] }, { format: '1', months: [entry] }, { format: 0, months: [] }, { format: 1 }, { format: 1, months: {} }]) {
    assert.throws(() => checkIndex(data))
  }
})

test('unusable and repeated entries are left out and counted', () => {
  const bad = [
    null,
    { ...entry, month: '2026-13' },
    { ...entry, version: null },
    { ...entry, file: '../2026-12.json' },
    { ...entry, file: 'https://evil.example/2026-12.json' },
    { ...entry, file: '//evil.example/x.json' },
    { ...entry, file: '2026-12.json?x=.json' },
  ]
  const { months, unusable } = checkIndex({ format: 1, months: [...bad, entry, { ...entry, version: 'other' }] })
  assert.deepEqual(months, [entry])
  assert.equal(unusable, bad.length + 1)
})

test('only months with another version are downloaded, newest first', () => {
  const months = ['2026-10', '2026-12', '2026-11', '2027-01'].map(m => ({ month: m, version: 'v2' }))
  const stored = new Map([['2026-10', 'v1'], ['2026-11', 'v2']])
  assert.deepEqual(monthsToDownload(months, stored).map(m => m.month), ['2027-01', '2026-12', '2026-10'])
  assert.deepEqual(monthsToDownload(months, new Map(months.map(m => [m.month, 'v2']))), [])
})

test('a month from another version, month or format is refused', () => {
  const good = [report()]
  assert.equal(checkMonth(month(good), entry).length, 1)
  for (const change of [{ version: 'old' }, { version: undefined }, { month: '2026-11' }, { format: 2 }, { reports: null }]) {
    assert.throws(() => checkMonth(month(good, change), entry))
  }
  for (const data of [null, 'text', [], {}]) assert.throws(() => checkMonth(data, entry))
})

test('one unusable report does not block the rest', () => {
  const broken = report('2')
  delete broken.analysis
  const entries = checkMonth(month([report('1'), broken, null, report('3')]), entry)
  assert.deepEqual(entries.map(e => [e.id, !!e.report]), [['pubmed:1', true], ['pubmed:2', false], [null, false], ['pubmed:3', true]])
})

test('a month without a single usable report is refused, an empty one is not', () => {
  assert.throws(() => checkMonth(month([null, {}, 5]), entry))
  assert.deepEqual(checkMonth(month([]), entry), [])
})

test('a repeated report is taken once', () => {
  assert.equal(checkMonth(month([report('1'), report('1')]), entry).length, 1)
})

const row = (id, position, name = 'old') => ({ id, month: '2026-12', position, report: name })

test('rows follow the order of the file', () => {
  assert.deepEqual(monthRows('2026-12', [{ id: 'b', report: 'B' }, { id: 'a', report: 'A' }], []), [row('b', 0, 'B'), row('a', 1, 'A')])
})

test('the last good copy stands in for an unusable report', () => {
  const stored = [row('a', 0), row('b', 1), row('gone', 2)]
  assert.deepEqual(
    monthRows('2026-12', [{ id: 'new', report: 'N' }, { id: 'b', report: null }, { id: 'c', report: null }, { id: 'a', report: 'A' }], stored),
    [row('new', 0, 'N'), row('b', 1), row('a', 3, 'A')],
  )
})

test('nothing is dropped while an unusable report cannot be identified', () => {
  const stored = [row('a', 0), row('b', 1)]
  assert.deepEqual(monthRows('2026-12', [{ id: 'a', report: 'A' }, { id: null, report: null }], stored), [row('a', 0, 'A'), row('b', 1)])
})
