// Run from frontend/ with: node --test tests/*.test.js
import test from 'node:test'
import assert from 'node:assert/strict'
import { categoriesIn, searchReports } from '../src/research/searchReports.js'

const report = (id, { headline = '', summary = '', card_line = '', categories = [], question = null, ...paper } = {}) => ({
  id,
  categories,
  paper: { title: '', authors: [], journal: '', ...paper },
  reported: { question: { text: question } },
  analysis: { headline, summary, card_line },
})
const ids = (...args) => searchReports(...args).map(r => r.id)

test('searches every field people can see', () => {
  const r = report('a', {
    headline: 'Longer rests', summary: 'Fourteen studies', card_line: 'Better strength', title: 'Interset recovery',
    authors: ['Held S', 'Geisler S'], journal: 'Sports Medicine', categories: ['training_variables'],
    question: 'Does pausing help?',
  })
  for (const query of ['rests', 'fourteen', 'better', 'interset', 'geisler', 'sports med', 'training variables', 'pausing']) {
    assert.deepEqual(ids([r], query), ['a'], query)
  }
})

test('needs every word, in any field and any order', () => {
  const reports = [
    report('a', { headline: 'Creatine and sleep', journal: 'Nutrients' }),
    report('b', { headline: 'Creatine timing', journal: 'Sports Medicine' }),
  ]
  assert.deepEqual(ids(reports, 'nutrients creatine'), ['a'])
  assert.deepEqual(ids(reports, 'creatine'), ['a', 'b'])
  assert.deepEqual(ids(reports, 'creatine caffeine'), [])
})

test('ignores case, accents and punctuation', () => {
  const r = report('a', { headline: 'Couldn\u2019t raise VO\u2082max in 10-rep sets', authors: ['Bj\u00f8rnsen T', 'M\u00fcller K', 'Pe\u00f1a J'] })
  for (const query of ['BJORNSEN', 'bj\u00f8rnsen', 'muller', 'Mu\u0308ller', 'pena', 'vo2max', "couldn't", '10 rep', '10-rep']) {
    assert.deepEqual(ids([r], query), ['a'], query)
  }
})

test('an empty query keeps everything in order', () => {
  const reports = [report('b'), report('a')]
  assert.deepEqual(ids(reports, ''), ['b', 'a'])
  assert.deepEqual(ids(reports, '  - '), ['b', 'a'])
})

test('search and category work together', () => {
  const reports = [
    report('a', { headline: 'Protein before bed', categories: ['nutrition', 'recovery'] }),
    report('b', { headline: 'Protein and growth', categories: ['hypertrophy'] }),
    report('c', { headline: 'Sleep', categories: ['recovery'] }),
  ]
  assert.deepEqual(ids(reports, '', 'recovery'), ['a', 'c'])
  assert.deepEqual(ids(reports, 'protein', 'recovery'), ['a'])
})

test('missing details are not searched and do not break it', () => {
  const r = report('a', { headline: 'Rest', authors: null, journal: null })
  r.reported.question = { text: null, missing: 'unclear' }
  assert.deepEqual(ids([r], 'rest'), ['a'])
  assert.deepEqual(ids([r], 'null'), [])
})

test('lists the categories that occur, unknown ones last', () => {
  const reports = [report('a', { categories: ['blood_flow', 'recovery'] }), report('b', { categories: ['hypertrophy', 'recovery'] })]
  assert.deepEqual(categoriesIn(reports), ['hypertrophy', 'recovery', 'blood_flow'])
  assert.deepEqual(categoriesIn([]), [])
  assert.deepEqual(ids(reports, 'blood flow'), ['a'])
})
