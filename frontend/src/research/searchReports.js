import { CATEGORIES, categoryLabel } from './labels.js'

// Letters that stay whole when accents are split off, but that people type without them.
const PLAIN = { ø: 'o', ł: 'l', đ: 'd', ð: 'd', ı: 'i', ß: 'ss', æ: 'ae', œ: 'oe', þ: 'th' }

// NFKD also turns VO₂ into VO2.
const fold = (text) =>
  text.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[øłđðıßæœþ]/g, letter => PLAIN[letter])

// Folding a year of reports on every key press would be felt while typing.
const folded = new WeakMap()
function searchText(report) {
  let text = folded.get(report)
  if (text === undefined) {
    const { analysis, paper, reported, categories } = report
    text = fold([
      analysis.headline, analysis.summary, analysis.card_line, paper.title, ...(paper.authors ?? []),
      paper.journal, ...categories.map(categoryLabel), reported.question?.text,
    ].filter(Boolean).join('\n'))
    folded.set(report, text)
  }
  return text
}

// Reports that contain every word of the query, in the order given. Punctuation is ignored, so
// "10-rep" finds "10 reps".
export function searchReports(reports, query, category = null) {
  const words = fold(query).split(/[^\p{L}\p{N}]+/u).filter(Boolean)
  return reports.filter(report =>
    (!category || report.categories.includes(category)) &&
    words.every(word => searchText(report).includes(word)))
}

// The categories that occur, in the order of the labels. Ones this version doesn't know go last.
export function categoriesIn(reports) {
  const found = new Set(reports.flatMap(report => report.categories))
  const known = Object.keys(CATEGORIES).filter(category => found.has(category))
  return [...new Set([...known, ...found])]
}
