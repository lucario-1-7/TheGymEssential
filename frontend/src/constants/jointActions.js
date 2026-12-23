// Fixed joint-action taxonomy for movement-based exercise substitution and filtering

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
  elbow: [
    'flexion',
    'extension',
  ],
  hip: [
    'flexion',
    'extension',
    'abduction',
    'adduction',
    'internal rotation',
    'external rotation',
  ],
  knee: [
    'flexion',
    'extension',
  ],
  ankle: [
    'plantarflexion',
    'dorsiflexion',
  ],
  spine: [
    'flexion',
    'extension',
    'rotation',
    'lateral flexion',
  ],
  scapula: [
    'elevation',
    'depression',
    'retraction',
    'protraction',
  ],
}

export const JOINTS = Object.keys(JOINT_ACTION_TAXONOMY)

// Flat list of canonical string identifiers, e.g. "shoulder:horizontal adduction"
export const ALL_JOINT_ACTIONS = Object.entries(JOINT_ACTION_TAXONOMY).flatMap(
  ([joint, actions]) => actions.map(action => `${joint}:${action}`)
)

// Human-friendly display label, e.g. "Shoulder: Horizontal Adduction"
export function formatJointActionLabel(jointActionStr) {
  if (!jointActionStr || !jointActionStr.includes(':')) return jointActionStr || ''
  const [joint, action] = jointActionStr.split(':')
  const capitalize = (s) => s.charAt(0).toUpperCase() + s.slice(1)
  return `${capitalize(joint)}: ${capitalize(action)}`
}
