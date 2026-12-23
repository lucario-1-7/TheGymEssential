/**
 * One-time batch annotation script for exercise joint actions using Groq.
 *
 * Usage:
 *   node scripts/annotate_joint_actions.js --api-key=gsk_...
 *   OR set environment variable: GROQ_API_KEY=gsk_...
 *   node scripts/annotate_joint_actions.js
 *
 * Options:
 *   --model=llama-3.3-70b-versatile  (default: llama-3.3-70b-versatile or llama-3.1-8b-instant)
 *   --batch-size=5                   (number of exercises per API call, default: 5)
 *   --delay=600                      (ms delay between calls to respect rate limits, default: 600)
 *   --apply-to-seed                  (also writes the movements into frontend/src/local/seed.js,
 *                                    replacing any edited there by hand; off by default)
 */

import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)

// ── Joint-Action Closed Taxonomy ──────────────────────────────────────────────
export const JOINT_ACTION_TAXONOMY = {
  shoulder: [
    'flexion',
    'extension',
    'abduction',
    'adduction',
    'horizontal abduction',
    'horizontal adduction',
    'internal rotation',
    'external rotation',
  ],
  elbow: ['flexion', 'extension'],
  hip: [
    'flexion',
    'extension',
    'abduction',
    'adduction',
    'internal rotation',
    'external rotation',
  ],
  knee: ['flexion', 'extension'],
  ankle: ['plantarflexion', 'dorsiflexion'],
  spine: ['flexion', 'extension', 'rotation', 'lateral flexion'],
  scapula: ['elevation', 'depression', 'retraction', 'protraction'],
}

// Build set of all valid canonical strings: "joint:action"
export const VALID_ACTIONS = new Set(
  Object.entries(JOINT_ACTION_TAXONOMY).flatMap(([joint, actions]) =>
    actions.map(action => `${joint}:${action}`)
  )
)

// ── Paths ─────────────────────────────────────────────────────────────────────
const ROOT_DIR = path.resolve(__dirname, '..')
const CACHE_FILE = path.join(__dirname, 'joint_actions_cache.json')
const SEED_FILE = path.join(ROOT_DIR, 'frontend', 'src', 'local', 'seed.js')
const RAW_EXERCISES_FALLBACK = path.join(
  process.env.USERPROFILE || '',
  '.gemini',
  'antigravity',
  'brain',
  '84f5bf1e-b981-41da-926e-5364a837ea24',
  'scratch',
  'exercises.json'
)

// Parse CLI flags
const args = process.argv.slice(2)
function getArg(name, defaultValue) {
  const prefix = `--${name}=`
  const match = args.find(a => a.startsWith(prefix))
  if (match) return match.slice(prefix.length)
  const idx = args.indexOf(`--${name}`)
  if (idx !== -1 && args[idx + 1]) return args[idx + 1]
  return defaultValue
}

const GROQ_API_KEY =
  getArg('api-key', '') ||
  process.env.GROQ_API_KEY ||
  process.env.GROQ_KEY ||
  ''

const REQUESTED_MODEL = getArg('model', '')
const BATCH_SIZE = parseInt(getArg('batch-size', '5'), 10)
const DELAY_MS = parseInt(getArg('delay', '1500'), 10)
const APPLY_TO_SEED = args.includes('--apply-to-seed')

async function resolveModel(apiKey, requested) {
  if (requested) return requested
  try {
    const res = await fetch('https://api.groq.com/openai/v1/models', {
      headers: { Authorization: `Bearer ${apiKey}` },
    })
    if (res.ok) {
      const data = await res.json()
      const ids = new Set((data.data || []).map(m => m.id))
      const preferred = [
        'openai/gpt-oss-120b',
        'qwen/qwen3.8-27b',
        'llama-3.3-70b-versatile',
        'openai/gpt-oss-20b',
        'llama-3.1-8b-instant',
      ]
      for (const p of preferred) {
        if (ids.has(p)) return p
      }
      for (const id of ids) {
        if (!id.includes('whisper') && !id.includes('guard')) return id
      }
    }
  } catch {}
  return 'openai/gpt-oss-120b'
}

// ── Load Raw Exercises Dataset (with instructions) ────────────────────────────
async function loadExercisesCatalog() {
  let rawList = []

  // Check local fallback or download
  const localRaw = path.join(__dirname, 'exercises.json')
  if (fs.existsSync(localRaw)) {
    rawList = JSON.parse(fs.readFileSync(localRaw, 'utf-8'))
  } else if (fs.existsSync(RAW_EXERCISES_FALLBACK)) {
    rawList = JSON.parse(fs.readFileSync(RAW_EXERCISES_FALLBACK, 'utf-8'))
  } else {
    console.log('Downloading raw exercise catalog with instructions...')
    const res = await fetch(
      'https://raw.githubusercontent.com/yuhonas/free-exercise-db/main/dist/exercises.json'
    )
    rawList = await res.json()
    fs.writeFileSync(localRaw, JSON.stringify(rawList, null, 2))
  }

  const byName = new Map()
  for (const ex of rawList) {
    byName.set(ex.name.toLowerCase().trim(), ex)
  }
  return byName
}

// ── Extract Exercises from seed.js ───────────────────────────────────────────
// Matches one catalog entry in seed.js, capturing its name, movements and aliases.
// Strings may use either quote style and hold escaped quotes. The tempered gap keeps a
// match from running into the next entry when a field is missing.
const STRING = String.raw`(?:'(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*")`
const LIST = String.raw`\[(?:[\s,]|${STRING})*\]`
const GAP = String.raw`(?:(?!\{\s*name:)[\s\S])*?`
const ENTRY_REGEX = new RegExp(
  String.raw`(\{\s*name:\s*)(${STRING})(${GAP}\bmovements:\s*)(${LIST})(${GAP}\baliases:\s*)(${LIST})`,
  'g'
)

const parseStrings = source =>
  (source.match(new RegExp(STRING, 'g')) || []).map(s => s.slice(1, -1).replace(/\\(.)/g, '$1'))

function loadSeedExercises() {
  const seedRaw = fs.readFileSync(SEED_FILE, 'utf-8')
  return [...seedRaw.matchAll(ENTRY_REGEX)].map(m => ({
    name: parseStrings(m[2])[0],
    aliases: parseStrings(m[6]),
  }))
}

// ── Cache helper ─────────────────────────────────────────────────────────────
function loadCache() {
  if (fs.existsSync(CACHE_FILE)) {
    try {
      return JSON.parse(fs.readFileSync(CACHE_FILE, 'utf-8'))
    } catch {
      return {}
    }
  }
  return {}
}

function saveCache(cache) {
  fs.writeFileSync(CACHE_FILE, JSON.stringify(cache, null, 2))
}

// Most of the cache was built under names the catalog has since changed, so an exercise is
// looked up by its current name first and then by its aliases, ignoring case like the app.
function createCacheLookup(cache) {
  const byKey = new Map()
  for (const [name, movements] of Object.entries(cache)) {
    if (movements?.length) byKey.set(name.toLowerCase().trim(), movements)
  }
  return ({ name, aliases }) => {
    for (const n of [name, ...aliases]) {
      const movements = byKey.get(n.toLowerCase().trim())
      if (movements) return movements
    }
    return null
  }
}

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

// ── Prompt definition ────────────────────────────────────────────────────────
const SYSTEM_PROMPT = `You are an expert biomechanist, kinesiologist, and strength coach.
Your job is to identify the anatomical joint actions (concentric & primary movement phase) for resistance exercises.

You MUST choose joint actions strictly from the following CLOSED vocabulary:
${JSON.stringify(JOINT_ACTION_TAXONOMY, null, 2)}

Format rules:
- Format each item as "joint:action" in lowercase (e.g. "shoulder:horizontal adduction", "elbow:extension", "hip:flexion").
- Focus on the PRIMARY moving joints and actions during the active phase of the exercise.
- Only output valid actions from the exact list provided above.
- Return a JSON object mapping exercise index/id to an array of string actions:
{
  "results": [
    {
      "name": "Barbell Bench Press - Medium Grip",
      "movements": ["shoulder:horizontal adduction", "elbow:extension", "scapula:protraction"]
    }
  ]
}
`

function parseResetTimeMs(headerValue) {
  if (!headerValue) return 15000
  let ms = 0
  const mMatch = headerValue.match(/(\d+)m/)
  const sMatch = headerValue.match(/([\d.]+)s/)
  if (mMatch) ms += parseInt(mMatch[1], 10) * 60 * 1000
  if (sMatch) ms += parseFloat(sMatch[1]) * 1000
  if (ms === 0) {
    const num = parseFloat(headerValue)
    if (!isNaN(num)) ms = num * 1000
  }
  return ms > 0 ? ms + 1500 : 15000
}

// ── Groq API Call ────────────────────────────────────────────────────────────
async function callGroqWithRetry(items, apiKey, model, retries = 10) {
  const userContent = items.map((item, idx) => ({
    index: idx + 1,
    name: item.name,
    primaryMuscles: item.primaryMuscles || [],
    secondaryMuscles: item.secondaryMuscles || [],
    instructions: Array.isArray(item.instructions)
      ? item.instructions.slice(0, 2).join(' ').slice(0, 160)
      : (item.instructions || '').slice(0, 160),
  }))

  for (let attempt = 1; attempt <= retries; attempt++) {
    try {
      const response = await fetch(
        'https://api.groq.com/openai/v1/chat/completions',
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${apiKey}`,
          },
          body: JSON.stringify({
            model: model,
            messages: [
              { role: 'system', content: SYSTEM_PROMPT },
              {
                role: 'user',
                content: `Annotate the primary joint actions for these exercises:\n${JSON.stringify(
                  userContent,
                  null,
                  2
                )}`,
              },
            ],
            response_format: { type: 'json_object' },
            temperature: 0.1,
          }),
        }
      )

      if (!response.ok) {
        if (response.status === 429) {
          const resetHeader =
            response.headers.get('retry-after') ||
            response.headers.get('x-ratelimit-reset-tokens')
          const waitMs = parseResetTimeMs(resetHeader)
          console.warn(
            `\nRate limit hit (429). Waiting ${(waitMs / 1000).toFixed(1)}s for tokens to replenish (attempt ${attempt}/${retries})...`
          )
          await sleep(waitMs)
          continue
        }
        const errText = await response.text()
        throw new Error(`Groq API error ${response.status}: ${errText}`)
      }

      // Proactive rate limit: check remaining tokens in bucket
      const remainingTokens = parseInt(
        response.headers.get('x-ratelimit-remaining-tokens') || '9999',
        10
      )
      if (remainingTokens < 2000) {
        const waitMs = parseResetTimeMs(response.headers.get('x-ratelimit-reset-tokens'))
        await sleep(waitMs)
      }

      const data = await response.json()
      const content = data.choices?.[0]?.message?.content
      if (!content) throw new Error('Empty response from Groq')

      const parsed = JSON.parse(content)
      const results = parsed.results || parsed.exercises || (Array.isArray(parsed) ? parsed : [])
      return results
    } catch (err) {
      if (attempt === retries) throw err
      console.warn(`\nAttempt ${attempt} error: ${err.message}. Retrying in 3s...`)
      await sleep(3000)
    }
  }
}

// ── Update seed.js ───────────────────────────────────────────────────────────
function injectMovementsIntoSeed(cache) {
  console.log('\nInjecting annotated movements into seed.js...')
  const seedRaw = fs.readFileSync(SEED_FILE, 'utf-8')

  const findMovements = createCacheLookup(cache)

  let entryCount = 0
  let updatedCount = 0
  const updatedSeed = seedRaw.replace(
    ENTRY_REGEX,
    (fullMatch, open, name, beforeMovements, _movements, beforeAliases, aliases) => {
      entryCount++
      const movements = findMovements({
        name: parseStrings(name)[0],
        aliases: parseStrings(aliases),
      })
      if (!movements) return fullMatch

      updatedCount++
      const movementsStr = `[${movements.map(m => `'${m}'`).join(', ')}]`
      return `${open}${name}${beforeMovements}${movementsStr}${beforeAliases}${aliases}`
    }
  )

  if (updatedCount === 0) {
    console.error(
      entryCount === 0
        ? 'Error: no exercise entries found in seed.js, so its format may have changed. File not written.'
        : `Error: none of the ${entryCount} exercises in seed.js are in the cache. File not written.`
    )
    process.exit(1)
  }

  fs.writeFileSync(SEED_FILE, updatedSeed, 'utf-8')
  console.log(`Set movements on ${updatedCount} of ${entryCount} exercises in seed.js.`)
}

const NOT_APPLIED = 'seed.js was not changed. Run again with --apply-to-seed to write the movements into it.'

// ── Main Execution ───────────────────────────────────────────────────────────
async function main() {
  console.log('=== Exercise Joint Action Annotation (Groq) ===\n')

  if (!GROQ_API_KEY) {
    console.error(
      'Error: No Groq API key provided.\n' +
        'Pass --api-key=gsk_... or export GROQ_API_KEY=gsk_...\n' +
        'You can get a free API key at https://console.groq.com\n'
    )
    process.exit(1)
  }

  const activeModel = await resolveModel(GROQ_API_KEY, REQUESTED_MODEL)
  console.log(`Using Groq model: ${activeModel}`)

  const rawCatalog = await loadExercisesCatalog()
  const seedExercises = loadSeedExercises()
  console.log(`Found ${seedExercises.length} exercises in seed.js to annotate.`)

  const cache = loadCache()
  const cachedCount = Object.keys(cache).length
  console.log(`Cache loaded with ${cachedCount} already annotated exercises.`)

  // Filter exercises that still need annotation
  const findMovements = createCacheLookup(cache)
  const pending = seedExercises.filter(ex => !findMovements(ex)).map(ex => ex.name)
  console.log(`Exercises remaining to process: ${pending.length}\n`)

  if (pending.length === 0) {
    console.log('All exercises are already annotated in cache!')
    if (APPLY_TO_SEED) {
      injectMovementsIntoSeed(cache)
    } else {
      console.log(NOT_APPLIED)
    }
    return
  }

  let processed = 0
  for (let i = 0; i < pending.length; i += BATCH_SIZE) {
    const batchNames = pending.slice(i, i + BATCH_SIZE)
    const batchItems = batchNames.map(name => {
      const raw = rawCatalog.get(name.toLowerCase().trim())
      return {
        name,
        primaryMuscles: raw?.primaryMuscles || [],
        secondaryMuscles: raw?.secondaryMuscles || [],
        instructions: raw?.instructions || [],
      }
    })

    process.stdout.write(
      `[${i + 1}-${Math.min(i + BATCH_SIZE, pending.length)}/${pending.length}] Calling Groq (${activeModel})... `
    )

    try {
      const results = await callGroqWithRetry(batchItems, GROQ_API_KEY, activeModel)
      for (const res of results) {
        if (!res?.name) continue
        // Validate each action against the closed vocabulary
        const validActions = (res.movements || [])
          .map(m => m.toLowerCase().trim())
          .filter(m => VALID_ACTIONS.has(m))

        // Match back to batch exercise name
        const matchName = batchNames.find(
          n => n.toLowerCase() === res.name.toLowerCase()
        ) || res.name

        cache[matchName] = validActions
      }

      saveCache(cache)
      processed += batchNames.length
      console.log(`Done. Saved to cache.`)
    } catch (err) {
      console.error(`\nBatch failed: ${err.message}`)
      console.log('Saving progress to cache and pausing for 5 seconds...')
      saveCache(cache)
      await sleep(5000)
    }

    if (i + BATCH_SIZE < pending.length) {
      await sleep(DELAY_MS)
    }
  }

  console.log(`\nAnnotation complete! Total annotated: ${Object.keys(cache).length}`)
  if (APPLY_TO_SEED) {
    injectMovementsIntoSeed(cache)
  } else {
    console.log(NOT_APPLIED)
  }
}

main().catch(err => {
  console.error('Fatal error:', err)
  process.exit(1)
})
