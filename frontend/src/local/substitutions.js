// Exercise substitution ranking based on Jaccard overlap of joint actions

/**
 * Calculates Jaccard similarity coefficient between two sets of movements:
 * J(A, B) = |A ∩ B| / |A ∪ B|
 * Returns a value between 0.0 (no overlap) and 1.0 (identical movements).
 */
export function jaccardSimilarity(movementsA = [], movementsB = []) {
  if (!movementsA?.length || !movementsB?.length) return 0

  const setA = new Set(movementsA)
  const setB = new Set(movementsB)

  let intersectionCount = 0
  for (const item of setA) {
    if (setB.has(item)) {
      intersectionCount++
    }
  }

  const unionCount = setA.size + setB.size - intersectionCount
  if (unionCount === 0) return 0

  return intersectionCount / unionCount
}

/**
 * Ranks substitute exercises for a target exercise.
 * 
 * @param {Object} targetExercise - The exercise to find alternatives for
 * @param {Array<Object>} catalog - Full list of available exercises
 * @param {Object} [options]
 * @param {Array<string>|Set<string>} [options.availableEquipment] - Filter to available gear
 * @param {number} [options.limit=10] - Max results
 * @param {number} [options.minScore=0.01] - Minimum similarity threshold
 * @returns {Array<Object>} Ranked substitutes with similarity score & overlapping actions
 */
export function rankSubstitutes(targetExercise, catalog = [], options = {}) {
  const {
    availableEquipment = null,
    limit = 10,
    minScore = 0.01,
  } = options

  const targetMovements = targetExercise?.movements || []
  if (!targetMovements.length) return []

  const targetSet = new Set(targetMovements)
  const equipFilter = availableEquipment
    ? new Set(Array.from(availableEquipment).map(e => e.toLowerCase()))
    : null

  const targetPrimaryMuscles = new Set(
    (targetExercise.muscle_targets || [])
      .filter(m => m.is_primary)
      .map(m => m.muscle_group?.name || m.muscle_group_id)
  )

  const scored = []

  for (const candidate of catalog) {
    if (candidate.id === targetExercise.id) continue
    if (equipFilter && !equipFilter.has(candidate.equipment?.toLowerCase())) continue

    const candidateMovements = candidate.movements || []
    if (!candidateMovements.length) continue

    const score = jaccardSimilarity(targetMovements, candidateMovements)
    if (score < minScore) continue

    // Count overlap for explainability
    const overlapping = candidateMovements.filter(m => targetSet.has(m))
    const candidateSet = new Set(candidateMovements)
    const missing = targetMovements.filter(m => !candidateSet.has(m))

    // Check shared primary muscles as tie-breaker
    const candidatePrimaryMuscles = (candidate.muscle_targets || [])
      .filter(m => m.is_primary)
      .map(m => m.muscle_group?.name || m.muscle_group_id)
    const sharedPrimaryCount = candidatePrimaryMuscles.filter(m => targetPrimaryMuscles.has(m)).length

    scored.push({
      exercise: candidate,
      score: Math.round(score * 100) / 100,
      overlapping,
      missing,
      sharedPrimaryCount,
    })
  }

  // Sort descending: primary key similarity score, secondary key shared primary muscles
  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score
    return b.sharedPrimaryCount - a.sharedPrimaryCount
  })

  return scored.slice(0, limit)
}
