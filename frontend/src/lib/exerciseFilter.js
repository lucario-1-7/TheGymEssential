import { useCallback, useState } from 'react'
import { formatJointActionLabel } from '../constants/jointActions.js'

const LEG_MUSCLES = new Set(['quads', 'hamstrings', 'glutes', 'calves', 'tibialis', 'adductor', 'abductor'])
const UPPER_MUSCLES = new Set(['chest', 'lats', 'traps', 'front delt', 'side delt', 'rear delt', 'biceps', 'triceps'])

// True if an exercise matches the active filter in either tab.
function matchesFilter(ex, filterTab, muscleFilter, activeJoint, activeAction) {
  if (filterTab === 'muscles') {
    if (muscleFilter === 'all') return true
    if (muscleFilter === 'push' || muscleFilter === 'pull' || muscleFilter === 'hinge') {
      return ex.movement_pattern === muscleFilter
    }
    if (muscleFilter === 'legs') {
      return ex.muscle_targets.some(m => m.is_primary && LEG_MUSCLES.has(m.muscle_group?.name))
    }
    if (muscleFilter === 'upper') {
      return ex.muscle_targets.some(m => m.is_primary && UPPER_MUSCLES.has(m.muscle_group?.name))
    }
    return ex.muscle_targets.some(m => m.is_primary && m.muscle_group?.name === muscleFilter)
  }

  if (filterTab === 'joints') {
    if (!activeAction && (!activeJoint || activeJoint === 'all')) return true

    const movements = ex.movements || []
    if (!movements.length) return false

    if (activeAction) {
      return movements.includes(activeAction)
    }

    if (activeJoint && activeJoint !== 'all') {
      const prefix = `${activeJoint}:`
      return movements.some(m => m.startsWith(prefix))
    }
  }

  return true
}

// Filter state shared by the Exercises page and the program exercise search.
// Pass the returned object to the components in components/ExerciseFilter.jsx.
export function useExerciseFilter() {
  // The tab with the filter that applies. Picking one in the other tab switches over, only looking doesn't.
  const [filterTab, setFilterTab] = useState('muscles') // 'muscles' | 'joints'
  const [filter, setMuscleFilter] = useState('all')
  const [selectedJoint, setJoint] = useState('all')
  const [selectedAction, setAction] = useState(null)

  function setFilter(value) {
    setFilterTab('muscles')
    setMuscleFilter(value)
  }

  function setSelectedJoint(joint) {
    setFilterTab('joints')
    setJoint(joint)
    setAction(null)
  }

  function setSelectedAction(action) {
    setFilterTab('joints')
    setAction(action)
  }

  const hasActiveFilter = (filterTab === 'muscles' && filter !== 'all') ||
    (filterTab === 'joints' && (!!selectedAction || selectedJoint !== 'all'))

  const activeFilterLabel = filterTab === 'muscles'
    ? filter
    : selectedAction
      ? formatJointActionLabel(selectedAction)
      : `${selectedJoint} actions`

  function clearFilters() {
    setMuscleFilter('all')
    setJoint('all')
    setAction(null)
  }

  const matches = useCallback(
    ex => matchesFilter(ex, filterTab, filter, selectedJoint, selectedAction),
    [filterTab, filter, selectedJoint, selectedAction]
  )

  return {
    filterTab,
    filter, setFilter,
    selectedJoint, setSelectedJoint,
    selectedAction, setSelectedAction,
    hasActiveFilter, activeFilterLabel, clearFilters, matches,
  }
}
