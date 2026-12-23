import { useCallback, useMemo, useState } from 'react'

// Every typed word must appear in the name, in any order.
export function nameMatcher(search) {
  const words = search.toLowerCase().split(/\s+/).filter(Boolean)
  return ex => {
    const name = ex.name.toLowerCase()
    return words.every(w => name.includes(w))
  }
}

// Nests variations under their base: [{ exercise, variations }], keeping the order
// given (the API sorts by name). A variation whose base is not in the list, for
// example because it was filtered out, gets its own row so it is never lost.
export function groupVariations(exercises) {
  const groups = new Map()
  for (const ex of exercises) {
    if (!ex.variation_of) groups.set(ex.id, { exercise: ex, variations: [] })
  }
  const rows = []
  for (const ex of exercises) {
    const base = groups.get(ex.variation_of)
    if (base) base.variations.push(ex)
    else rows.push(groups.get(ex.id) ?? { exercise: ex, variations: [] })
  }
  return rows
}

// Search text, grouping and open groups, shared by the Exercises page and the
// program exercise search. `matches` comes from useExerciseFilter().
export function useExerciseList(exercises, matches) {
  const [search, setSearchText] = useState('')
  const [expanded, setExpandedIds] = useState({}) // id -> true/false once tapped

  const results = useMemo(() => {
    const nameMatches = nameMatcher(search)
    return exercises.filter(ex => matches(ex) && nameMatches(ex))
  }, [exercises, matches, search])
  const groups = useMemo(() => groupVariations(results), [results])

  // Forget manual toggles so a new search never starts with a match hidden.
  const setSearch = useCallback(text => {
    setSearchText(text)
    setExpandedIds({})
  }, [])

  const setExpanded = useCallback((id, open) => {
    setExpandedIds(prev => ({ ...prev, [id]: open }))
  }, [])

  const searching = search.trim() !== ''
  const isExpanded = id => expanded[id] ?? searching

  return { search, setSearch, results, groups, isExpanded, setExpanded }
}
