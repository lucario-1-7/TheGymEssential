// What the data layer needs from a phone, for tests that run in Node. Import it first.
import 'fake-indexeddb/auto'

const stored = new Map()
globalThis.localStorage = {
  getItem: key => stored.get(key) ?? null,
  setItem: (key, value) => { stored.set(key, String(value)) },
  removeItem: key => { stored.delete(key) },
}
globalThis.__CATALOG_VERSION__ = 'test'
