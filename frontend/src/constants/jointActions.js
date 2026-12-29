// Fixed joint-action taxonomy for the movement filter

export const JOINT_ACTION_TAXONOMY = {
  shoulder: [
    'flexion',
    'extension',
    'abduction',
    'adduction',
    'horizontal abduction',
    'horizontal adduction',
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

// Human-friendly display label, e.g. "Shoulder: Horizontal Adduction"
export function formatJointActionLabel(jointActionStr) {
  if (!jointActionStr || !jointActionStr.includes(':')) return jointActionStr || ''
  const [joint, action] = jointActionStr.split(':')
  const capitalize = (s) => s.charAt(0).toUpperCase() + s.slice(1)
  return `${capitalize(joint)}: ${capitalize(action)}`
}
