import { useEffect, useState } from 'react'
import { onDataProblem } from '../lib/dataProblem.js'
import Popup from './Popup'

export default function DataProblem() {
  const [count, setCount] = useState(0) // a new problem starts the message over
  useEffect(() => onDataProblem(() => setCount(n => n + 1)), [])
  return (
    <Popup key={count} show={count > 0} onClose={() => setCount(0)}>
      <span role="alert" className="text-sm">
        That didn't work: the phone's storage can't be used right now. Try again, or restart the app.
      </span>
    </Popup>
  )
}
