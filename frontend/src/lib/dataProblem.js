// Tells the app that a call to the phone's storage failed, as when it is full. The pages can't do
// anything about that, but without a message a set would look saved when it isn't.
const listeners = new Set()

export function onDataProblem(listener) {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

export function reportDataProblem() {
  for (const listener of listeners) listener()
}
