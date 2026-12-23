import { formatJointActionLabel } from '../constants/jointActions.js'

// Image, name, equipment, muscles and joint movements for one exercise in a list.
export default function ExerciseDetails({ exercise: ex }) {
  return (
    <div className="flex min-w-0 items-center gap-4">
      {ex.image ? (
        <img loading="lazy" src={ex.image} alt={ex.name} className="w-12 h-12 shrink-0 rounded object-cover bg-muted" />
      ) : (
        <div className="w-12 h-12 shrink-0 rounded bg-muted flex items-center justify-center">
          <span className="text-xs text-muted-foreground">No img</span>
        </div>
      )}
      <div className="min-w-0">
        <p className="text-sm font-medium">{ex.name}</p>
        <p className="text-xs text-muted-foreground mt-0.5">
          {ex.movement_pattern} · {ex.equipment}
          {ex.is_unilateral ? ' · unilateral' : ''}
          {' · '}
          {ex.muscle_targets
            .filter(m => m.is_primary)
            .map(m => m.muscle_group.name)
            .join(', ')}
        </p>
        {ex.movements && ex.movements.length > 0 && (
          <div className="mt-1 flex flex-wrap gap-1">
            {ex.movements.slice(0, 4).map(m => (
              <span
                key={m}
                className="rounded bg-primary/10 px-1.5 py-0.5 text-[10px] text-primary"
              >
                {formatJointActionLabel(m)}
              </span>
            ))}
            {ex.movements.length > 4 && (
              <span className="text-[10px] text-muted-foreground self-center">
                +{ex.movements.length - 4}
              </span>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
