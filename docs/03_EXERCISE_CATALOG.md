# Feature: Exercise Catalog

> The library of all exercises the user can pick from: 256 built in (103 of them variations of another exercise), plus any the user adds.

---

## What the user does

1. Go to **Exercises** (`/exercises`)
2. Search by name, or filter by movement pattern, muscle group, or joint movement
3. Tap "N variations" under an exercise to see the same machine or lift with other grips, attachments or stances
4. Create an exercise, or a variation of an existing one
5. Edit or delete exercises they created (delete only works if it isn't used in a program or session)

---

## The seed data (local/seed.js)

```js
{
  name: 'Close-grip lat pulldown', variation_of: 'Lat pulldown',
  movement_pattern: 'pull',        // push | pull | hinge | squat | carry
  equipment: 'cable',              // barbell | dumbbell | cable | machine | bodyweight
  is_unilateral: false,            // true logs left and right separately
  primary: ['lats'],               // counted in weekly volume
  secondary: ['biceps', 'rear delt'],
  movements: ['shoulder:extension', ...],  // from constants/jointActions.js
  image: '/exercises/.../0.webp',  // or null
  aliases: ['Close-Grip Front Lat Pulldown'],  // earlier names of this same exercise
}
```

### How changes reach installed apps (db.js, `ensureSeeded()`)

It runs once per app launch (on the first API call) and after restoring a backup. Everything
happens in one transaction, so it either fully applies or changes nothing.

| In the catalog | On the phone |
|---|---|
| New exercise | Added |
| Name or alias matches an existing row | That row is updated in place, so its id and history stay |
| Several rows match one entry | Merged into the most used row; sessions and programs are repointed to it |
| Name in `retiredExercises.js` | Deleted only if no session or program uses it |
| `is_custom: true` rows (the user's own) | Never renamed, merged or deleted |

`is_unilateral` is left alone on exercises already in use, so the way someone logs a lift doesn't change under them.

### Changing the catalog safely

- **Rename:** change `name` and add the old name to `aliases`. Without the alias, it becomes a new exercise with no history.
- **Remove:** move the name to `retiredExercises.js`.
- **Never** alias two different lifts together. Merging history can't be undone.

---

## Variations

Each variation is its own exercise, because loads on different grips or stances aren't
comparable and need separate history and suggestions. `variation_of` only groups them in lists.

- In `seed.js` it holds the base exercise's name; in the database, its id.
- Groups are one level deep: a base is never a variation itself.
- `lib/exerciseGroups.js` does the grouping, and `components/ExerciseGroup.jsx` draws it.
- `components/ExerciseForm.jsx` copies the base's details for a new variation and names it `Lat pulldown (neutral grip)`.

---

## Filtering exercises (Exercises.jsx)

The page has filter chips for quick categories:

```jsx
const CATEGORIES = ['push', 'pull', 'upper', 'legs', 'hinge']
const LEG_MUSCLES = new Set(['quads', 'hamstrings', 'glutes', 'calves', 'adductor', 'abductor'])
const UPPER_MUSCLES = new Set(['chest', 'lats', 'traps', ...])

function matchesFilter(ex, filter) {
  if (filter === 'all') return true

  // Movement pattern filters
  if (filter === 'push' || filter === 'pull' || filter === 'hinge')
    return ex.movement_pattern === filter

  // Body region filters (check if any primary muscle is in the set)
  if (filter === 'legs')
    return ex.muscle_targets.some(m => m.is_primary && LEG_MUSCLES.has(m.muscle_group?.name))
  if (filter === 'upper')
    return ex.muscle_targets.some(m => m.is_primary && UPPER_MUSCLES.has(m.muscle_group?.name))

  // Individual muscle group (e.g. "chest", "biceps")
  return ex.muscle_targets.some(m => m.muscle_group?.name === filter)
}
```

The chip buttons toggle a `filter` state variable, then the exercise list is filtered:

```jsx
{exercises.filter(ex => matchesFilter(ex, filter)).map(ex => ( ... ))}
```

---

## Creating and editing (ExerciseForm.jsx)

One form covers a new exercise, a new variation, and editing an exercise the user created.

- **Variation of:** picking a base copies its equipment, muscles, movements and picture, and the name becomes "What's different?". When editing, picking a base only changes the grouping.
- **Muscles:** each button cycles through primary, secondary and off. Only primary muscles count towards weekly volume.
- Problems (no name, no muscle, name already used) show in the shared `Popup`.

The handlers are `createExercise` (POST `/exercises/`) and `updateExercise` (PATCH `/exercises/:id`) in
`localApi.js`. Names must be unique, ignoring case. Built-in exercises can't be edited, because
`ensureSeeded()` would put them back on the next launch.

---

## Deleting an exercise (`deleteExercise`)

Refused if a program or session uses the exercise, as those rows would point at nothing (the
equivalent of a foreign key constraint). Otherwise its muscle links go too, and its variations
become standalone exercises.

---

## The hydration chain for exercises (localApi.js)

Every time exercises are returned, they're hydrated with their muscle targets:

```js
async function hydrateExercises(exs) {
  if (!exs.length) return []
  const mgMap = await muscleGroupMap()  // { muscle_group_id: { id, name } }

  // Batch fetch all muscle links for these exercises
  const ids = exs.map(e => e.id)
  const ems = await db.exerciseMuscles.where('exercise_id').anyOf(ids).toArray()

  // Group by exercise
  const byEx = {}
  for (const em of ems) (byEx[em.exercise_id] ||= []).push(em)

  // Build the nested structure
  return exs.map(ex => ({
    id: ex.id,
    name: ex.name,
    movement_pattern: ex.movement_pattern,
    equipment: ex.equipment,
    is_unilateral: ex.is_unilateral,
    muscle_targets: (byEx[ex.id] || []).map(em => ({
      muscle_group: mgMap[em.muscle_group_id],  // { id, name }
      is_primary: em.is_primary,
    })),
  }))
}
```

---

## Database tables involved

| Table | Role |
|---|---|
| `exercises` | Exercise name, movement pattern, equipment, unilateral flag, movements, picture, `variation_of` |
| `muscleGroups` | Muscle names (chest, lats, etc.) |
| `exerciseMuscles` | Junction table: which muscles each exercise targets, primary or secondary |

---

## Files to edit for common changes

| Change | File(s) |
|---|---|
| Add, rename or remove a default exercise | See "Changing the catalog safely" above |
| Add a new muscle group | `seed.js` → add to `MUSCLE_GROUPS` array |
| Change the create/edit form | `components/ExerciseForm.jsx`, `createExercise`/`updateExercise` in `localApi.js` |
| Add exercise categories/tags | New field in `db.js` schema, new column in `localApi.js` handlers, new filter in `Exercises.jsx` |
| Change filter behavior | `lib/exerciseFilter.js` → `matchesFilter()` function |
