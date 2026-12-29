import { test } from 'node:test'
import assert from 'node:assert/strict'
import { messageFor, staleBackups } from '../src/lib/backupRules.js'

// The newest first, as Drive lists them. It sends the size as text.
const files = (...sizes) => sizes.map((size, i) => ({ id: i, size: String(size) }))
const ids = (list) => list.map(f => f.id)

test('the newest 10 backups stay and older ones go', () => {
  assert.deepEqual(staleBackups([]), [])
  assert.deepEqual(staleBackups(files(...Array(10).fill(500))), [])
  assert.deepEqual(ids(staleBackups(files(...Array(12).fill(500)))), [10, 11])
})

test('a backup that is bigger than the newest is never deleted', () => {
  assert.deepEqual(ids(staleBackups(files(...Array(10).fill(200), 200, 8000, 199))), [10, 12])
  // 9 is less than 10, although it comes after it as text
  assert.deepEqual(ids(staleBackups(files(10, ...Array(9).fill(1), 9))), [10])
})

test('without a size nothing is deleted', () => {
  assert.deepEqual(staleBackups(Array.from({ length: 12 }, (_, id) => ({ id }))), [])
})

test('every failure says something a person can act on', () => {
  const said = (message, more = {}) => messageFor(Object.assign(new Error(message), more))
  const offline = "Couldn't reach Google. Check your connection and try again."
  assert.equal(messageFor(new TypeError('Failed to fetch')), offline)
  assert.equal(said('Unable to resolve host "oauth2.googleapis.com"', { code: 'UnknownHostException' }), offline)
  assert.equal(said('Drive API 403: {"error":{"errors":[{"reason":"storageQuotaExceeded"}]}}'), 'Your Google storage is full. Make some room there and try again.')
  assert.equal(said('access_denied'), 'The sign-in was not finished.')
  assert.equal(said('Finish the workout you have in progress first.'), 'Finish the workout you have in progress first.')
  for (const status of [400, 401, 403, 404, 429, 500, 503]) {
    for (const start of ['Token request failed:', 'Drive API']) {
      assert.doesNotMatch(said(`${start} ${status}: {"error":"x"}`), /[{}]|\d{3}/)
    }
  }
})
