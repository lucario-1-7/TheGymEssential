// The pages' way to the data. The calls look like requests to a server, but they are answered
// on the phone, from IndexedDB (see ../local/localApi.js).
import { reportDataProblem } from '../lib/dataProblem.js'
import { dispatch } from '../local/localApi.js'

async function call(method, path, body) {
  try {
    return await dispatch(method, path, body)
  } catch (err) {
    // An answer like "not found" has a status, and the page deals with it.
    if (!err.status) reportDataProblem()
    throw err
  }
}

export const get = path => call('GET', path)
export const post = (path, body) => call('POST', path, body)
export const put = (path, body) => call('PUT', path, body)
export const patch = (path, body) => call('PATCH', path, body)
export const del = path => call('DELETE', path)
