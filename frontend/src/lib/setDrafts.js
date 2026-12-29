// Sets typed on the Session page but not logged yet, kept in localStorage so they are still
// there after leaving the workout or closing the app. Only one workout is in progress at a
// time, so there is one entry: { sessionId, forms: { session exercise id: form } }. Typing in
// another workout replaces it, so drafts of a workout that is gone can't pile up.

const DRAFTS_KEY = 'tge.setDrafts'

export const EMPTY_FORM = {
  weight_kg: null, // null until the user types one or logs a set
  reps: '',
  reps_left: '',
  reps_right: '',
  rir: '',
  is_warmup: false,
  notes: '',
}

function readForms(sessionId) {
  try {
    const saved = JSON.parse(localStorage.getItem(DRAFTS_KEY))
    return saved.sessionId === sessionId ? { ...saved.forms } : {}
  } catch {
    return {} // nothing saved, or it can't be read
  }
}

// What a number field may hold, so a damaged draft can't be logged as a set.
function numberText(value) {
  const text = String(value ?? '').trim()
  return text !== '' && Number.isFinite(Number(text)) ? text : ''
}

// The form as it was left, or an empty one.
export function readDraft(sessionId, sessionExerciseId) {
  const form = readForms(sessionId)[sessionExerciseId]
  if (!form) return EMPTY_FORM
  return {
    // An erased weight stays erased. Anything else that isn't a number counts as not typed.
    weight_kg: form.weight_kg === '' ? '' : numberText(form.weight_kg) || null,
    reps: numberText(form.reps),
    reps_left: numberText(form.reps_left),
    reps_right: numberText(form.reps_right),
    rir: numberText(form.rir),
    is_warmup: form.is_warmup === true,
    notes: typeof form.notes === 'string' ? form.notes : '',
  }
}

// Whether reps were typed that aren't logged yet.
export const hasUnlogged = sessionId =>
  Object.values(readForms(sessionId)).some(form => form?.reps || form?.reps_left || form?.reps_right)

// A form with nothing in it is removed instead.
export function saveDraft(sessionId, sessionExerciseId, form) {
  const forms = readForms(sessionId)
  if (Object.values(form).some(Boolean)) forms[sessionExerciseId] = form
  else delete forms[sessionExerciseId]
  try {
    if (Object.keys(forms).length) localStorage.setItem(DRAFTS_KEY, JSON.stringify({ sessionId, forms }))
    else localStorage.removeItem(DRAFTS_KEY)
  } catch {
    // Storage is full. The set can still be typed and logged, it just isn't kept.
  }
}

export function clearDrafts(sessionId) {
  if (Object.keys(readForms(sessionId)).length) localStorage.removeItem(DRAFTS_KEY)
}
