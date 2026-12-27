// The pages' way to the data. The calls look like requests to a server, but they are answered
// on the phone, from IndexedDB (see ../local/localApi.js).
import { dispatch } from '../local/localApi.js'

export async function get(path)         { return dispatch('GET', path) }
export async function post(path, body)  { return dispatch('POST', path, body) }
export async function put(path, body)   { return dispatch('PUT', path, body) }
export async function patch(path, body) { return dispatch('PATCH', path, body) }
export async function del(path)         { return dispatch('DELETE', path) }
