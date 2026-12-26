// Every word shown for a fixed value in a report, in one place. A value this version doesn't
// know gets a neutral wording, because the feed can be newer than the app.

export const CATEGORIES = {
  hypertrophy: 'Hypertrophy',
  resistance_training: 'Resistance training',
  training_variables: 'Training variables',
  nutrition: 'Nutrition',
  recovery: 'Recovery',
  physiology: 'Physiology',
  cardio: 'Cardio',
  sports_performance: 'Sports performance',
  injury: 'Injury',
}
const BASIS = { full_text: 'Full text', abstract: 'Abstract only', metadata: 'Paper details only' }
const RATINGS = { preliminary: 'Preliminary', limited: 'Limited', more_persuasive: 'More persuasive' }
const DIFFERENCES = {
  clear: 'Clear difference',
  no_difference: 'No meaningful difference',
  inconclusive: 'Difference unclear',
}
const MISSING = {
  not_in_abstract: 'Not in the abstract',
  not_reported: 'Not reported in the paper',
  unclear: 'Mentioned, but unclear',
}
const FACTORS = {
  design: 'Design', people: 'People', length: 'Length', measurement: 'Measures', funding: 'Funding',
}
const AGREEMENT = {
  supports: 'Supports earlier research',
  conflicts: 'Conflicts with earlier research',
  adds_nuance: 'Adds detail to earlier research',
  mixed: 'Earlier research is mixed',
}
const RELATIONS = { agrees: 'Agrees', disagrees: 'Disagrees', related: 'Related' }
const CONTEXT = { none_available: 'No curated context yet', no_match: 'No related papers found' }

const sentence = (value) => {
  const words = String(value ?? '').replaceAll('_', ' ').trim()
  return words ? words[0].toUpperCase() + words.slice(1) : ''
}

export const isRetracted = (report) => report.status.state === 'retracted'
export const isCorrected = (report) => report.status.state === 'corrected'

export const categoryLabel = (category) => CATEGORIES[category] ?? sentence(category)
export const basisLabel = (report) => BASIS[report.basis] ?? sentence(report.basis)
export const ratingLabel = (report) =>
  isRetracted(report) ? 'Retracted' : RATINGS[report.analysis.weight.rating] ?? sentence(report.analysis.weight.rating)
export const differenceLabel = (difference) => DIFFERENCES[difference] ?? 'Difference unclear'
export const factorLabel = (factor) => FACTORS[factor] ?? sentence(factor)
export const missingLabel = (reason) => MISSING[reason] ?? 'Not available'

export const relationLabel = (relation) => RELATIONS[relation]

export function contextLabel(existing) {
  if (existing.state === 'compared') return AGREEMENT[existing.agreement] ?? 'Compared with earlier research'
  return CONTEXT[existing.state] ?? CONTEXT.none_available
}

// "Randomized trial · 14 people · 13 weeks", leaving out whatever is missing.
export const metaLine = (report) =>
  [report.reported.design, report.reported.people, report.reported.duration]
    .map(part => part?.short)
    .filter(Boolean)
    .join(' · ')

// Links are built from the ids, never taken from the feed.
export const pubmedUrl = (report) => `https://pubmed.ncbi.nlm.nih.gov/${encodeURIComponent(report.paper.pmid)}/`
export const doiUrl = (report) =>
  report.paper.doi ? `https://doi.org/${report.paper.doi.split('/').map(encodeURIComponent).join('/')}` : null
