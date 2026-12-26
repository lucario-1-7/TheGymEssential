// Everything only Research needs, loaded the first time it is opened. See loadResearch().
import MarkedRead from './components/MarkedRead'
import NotSaved from './components/NotSaved'
import New from './pages/New'
import Old from './pages/Old'
import Report from './pages/Report'
import Saved from './pages/Saved'

export { refresh } from './feed/store.js'
export { MarkedRead, NotSaved, Report }

// By address, as in researchTabs.
export const tabPages = {
  '/research/new': New,
  '/research/old': Old,
  '/research/saved': Saved,
}
