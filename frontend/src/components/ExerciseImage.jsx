import { useState } from 'react'
import { Dumbbell } from 'lucide-react'

// Square thumbnail for one exercise. Exercises the user made have no picture unless they
// copied one from a base exercise, so they get a "New" tile instead.
export default function ExerciseImage({ exercise: ex }) {
  const [broken, setBroken] = useState(null) // the picture that couldn't be loaded
  if (ex.image && ex.image !== broken) {
    return (
      <img
        loading="lazy" decoding="async" src={ex.image} alt="" onError={() => setBroken(ex.image)}
        className="h-12 w-12 shrink-0 rounded bg-muted object-cover"
      />
    )
  }
  return (
    <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded bg-primary/15 text-xs font-semibold text-primary">
      {ex.is_custom ? 'New' : <Dumbbell className="h-5 w-5" />}
    </div>
  )
}
