import { useCallback, useMemo, useState } from 'react'
import { Navigate, Routes, Route, useLocation, useNavigate } from 'react-router-dom'
import Dashboard from './pages/Dashboard'
import Exercises from './pages/Exercises'
import Session from './pages/Session'
import Layout from './components/Layout'
import Workouts from './pages/Workouts'
import ProgramBuilder from './pages/ProgramBuilder'
import Progress from './pages/Progress'
import Bodyweight from './pages/Bodyweight'
import History from './pages/History'
import Outlines from './pages/Outlines'
import Backup from './pages/Backup'
import More from './pages/More'
import DataProblem from './components/DataProblem'
import Onboarding from './components/Onboarding'
import ResearchLayer from './research/ResearchLayer'
import { isResearch, ResearchContext } from './lib/researchMode.js'

function App() {
  const location = useLocation()
  const navigate = useNavigate()
  const inResearch = isResearch(location.pathname)

  // The tracker never sees a Research address. It stays at its last one, with its page mounted
  // as it was left.
  const [trackerLocation, setTrackerLocation] = useState(location)
  if (!inResearch && location !== trackerLocation) setTrackerLocation(location)

  // Research wipes in and out over the tracker. moving: until it has landed.
  const [research, setResearch] = useState({ open: false, moving: false })
  if (inResearch !== research.open) setResearch({ open: inResearch, moving: true })
  const onLanded = useCallback(open => {
    setResearch(r => (r.open === open ? { open, moving: false } : r))
  }, [])
  // While Research wipes in, only the switch still answers, on either side of the edge. Chrome
  // can run the wipe without the page knowing how far it is, so a tap may land on either one.
  let state
  if (research.open) state = research.moving ? 'pointer-events-none' : 'invisible'

  // Goes up when the welcome screen brings data back, so that Home behind it reads everything again.
  const [restored, setRestored] = useState(0)

  const context = useMemo(() => ({ ...research, navigate }), [research, navigate])

  // Kept, so that the tracker doesn't render again when the wipe has landed.
  const tracker = useMemo(() => (
    <Routes location={trackerLocation}>
      <Route path="/" element={<Layout />}>
        <Route index element={<Dashboard key={restored} />} />
        <Route path="exercises" element={<Exercises />} />
        <Route path="session/:sessionId" element={<Session />} />
        <Route path="workouts" element={<Workouts />} />
        <Route path="workouts/new" element={<ProgramBuilder />} />
        <Route path="workouts/:programId/edit" element={<ProgramBuilder />} />
        <Route path="progress" element={<Progress />} />
        <Route path="bodyweight" element={<Bodyweight />} />
        <Route path="history" element={<History />} />
        <Route path="outlines" element={<Outlines />} />
        <Route path="backup" element={<Backup />} />
        <Route path="more" element={<More />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  ), [trackerLocation, restored])

  return (
    <ResearchContext.Provider value={context}>
      <Onboarding onRestored={() => setRestored(n => n + 1)} />
      <DataProblem />
      <div inert={state === 'invisible'} className={state}>
        {tracker}
      </div>
      <ResearchLayer open={research.open} moving={research.moving} onLanded={onLanded} />
    </ResearchContext.Provider>
  )
}

export default App
