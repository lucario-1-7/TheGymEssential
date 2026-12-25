import Popup from '@/components/Popup'
import { hideNotSaved, useResearch } from '../feed/store'

// Says why a bookmark went back to how it was.
export default function NotSaved() {
  const { notSaved } = useResearch()
  return (
    <Popup show={notSaved} onClose={hideNotSaved}>
      <span role="alert" className="text-sm">Couldn't save that change. Your phone may be out of storage.</span>
    </Popup>
  )
}
