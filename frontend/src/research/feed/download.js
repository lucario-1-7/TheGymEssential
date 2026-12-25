import { checkIndex, checkMonth, monthsToDownload } from './checkFeed.js'

// No browser or database code in here either. The caller passes in how to fetch and how to
// save, so the whole check can be tested with made-up answers (tests/feedDownload.test.js).

const INDEX_LIMIT = 20_000
// The largest month is about 370 KB, which needs patience on a bad connection.
const MONTH_LIMIT = 60_000
const ANSWER_LIMIT = 10_000

class NoConnection extends Error {}
const noConnection = (cause) => { throw new NoConnection('no connection', { cause }) }

async function getText(request, url, signal) {
  const response = await request(url, { cache: 'no-store', signal }).catch(noConnection)
  if (!response.ok) throw new Error(`the answer was ${response.status}`)
  return response.text().catch(noConnection)
}

// Capacitor's fetch may ignore the abort signal, so the time limit doesn't depend on it. The
// signal only saves data where it does work.
async function withLimit(limit, work) {
  const abort = new AbortController()
  let timer
  const tooLate = new Promise((_, reject) => {
    timer = setTimeout(() => {
      reject(new Error('it took too long'))
      abort.abort()
    }, limit)
  })
  try {
    return await Promise.race([work(abort.signal), tooLate])
  } finally {
    clearTimeout(timer)
  }
}

// A browser reports an answer it won't let us read the same way as no connection. GitHub's
// "there is no site here" is one. In this mode it says whether anything answered, and no more.
const answers = (request, url) =>
  withLimit(ANSWER_LIMIT, signal => request(url, { mode: 'no-cors', cache: 'no-store', signal })).then(() => true, () => false)

// The body is read as text and parsed here, because Capacitor and the browser disagree about
// what a JSON answer looks like.
async function getJson(request, url, limit) {
  try {
    return JSON.parse(await withLimit(limit, signal => getText(request, url, signal)))
  } catch (error) {
    if (error instanceof NoConnection && await answers(request, url)) throw new Error('the answer could not be read')
    throw error
  }
}

// Brings the stored months in line with the feed. saveMonth(entry, reports) must store the
// month and its version together or not at all. Resolves to:
//   idle               everything the index lists is stored
//   app_update_needed  the feed has moved to a format this version can't read
//   offline            there was no connection
//   failed             an answer was no good or took too long
// Months that did arrive are kept either way, and the others are asked for again next time. A
// month the index no longer lists is left alone, because reports are never withdrawn.
export async function syncFeed({ request, baseUrl, storedVersions, saveMonth, onProblem }) {
  let result = 'idle'
  const failed = (name, error) => {
    onProblem(`${name}: ${error.message}`)
    // Being offline explains the rest, so it isn't replaced by a later problem.
    if (result !== 'offline') result = error instanceof NoConnection ? 'offline' : 'failed'
  }

  let index
  try {
    index = checkIndex(await getJson(request, `${baseUrl}index.json`, INDEX_LIMIT))
  } catch (error) {
    failed('index.json', error)
    return result
  }
  if (index.needsUpdate) return 'app_update_needed'
  if (index.unusable > 0) failed('index.json', new Error(`${index.unusable} unusable months`))

  const waiting = monthsToDownload(index.months, await storedVersions())
  const work = async () => {
    for (let entry = waiting.shift(); entry; entry = waiting.shift()) {
      try {
        const url = `${baseUrl}${entry.file}`
        await saveMonth(entry, checkMonth(await getJson(request, url, MONTH_LIMIT), entry))
      } catch (error) {
        failed(entry.file, error)
      }
    }
  }
  // Three at a time, so one that hangs doesn't hold up the others.
  await Promise.all([work(), work(), work()])
  return result
}
