# Feature: Exercise Catalog

> The library of all exercises the user can pick from. Seeded with ~60 exercises on first launch, and users can add their own.

---

## What the user does

1. Go to **Exercises** (`/exercises`)
2. Browse/filter exercises by movement pattern, muscle group, or category
3. Create a new custom exercise with name, movement pattern, equipment, and muscle targets
4. Delete exercises (only if they're not used in any program or session)

---

## The seed data (local/seed.js)

The exercise catalog comes pre-loaded. Here's what `seed.js` defines:

```js
export const MUSCLE_GROUPS = [
  'chest', 'lats', 'traps', 'quads', 'hamstrings', 'front delt', 'side delt',
  'rear delt', 'biceps', 'triceps', 'glutes', 'calves', 'abs', 'adductor', 'abductor',
]

export const EXERCISES = [
  {
    name: 'Barbell bench press',
    movement_pattern: 'push',       // push | pull | hinge | squat | carry
    equipment: 'barbell',           // barbell | dumbbell | cable | machine | bodyweight
    is_unilateral: false,
    primary: ['chest'],             // primary muscle targets
    secondary: ['triceps', 'front delt'],  // secondary targets
  },
  // ... ~60 exercises total
]
```

### How seeding works (db.js, `ensureSeeded()`)

Called **once on app startup** (triggered lazily by the first API call):

```js
export async function ensureSeeded() {
  // 1. Add any missing muscle groups (by name)
  const mgByName = {}
  for (const m of await db.muscleGroups.toArray()) mgByName[m.name] = m.id
  const missingMg = MUSCLE_GROUPS.filter(name => !mgByName[name])
  if (missingMg.length) {
    // Add them inside a transaction
    for (const name of missingMg) {
      const id = uuid()
      mgByName[name] = id
      await db.muscleGroups.add({ id, name })
    }
  }

  // 2. Add any missing exercises (matched by name, case-insensitive)
  const have = new Set((await db.exercises.toArray()).map(e => e.name.toLowerCase()))
  const toAdd = EXERCISES.filter(e => !have.has(e.name.toLowerCase()))
  if (!toAdd.length) return  // nothing to add

  // For each new exercise, also add its muscle target links
  for (const e of toAdd) {
    const exId = uuid()
    await db.exercises.add({ id: exId, name: e.name, ... })
    for (const m of e.primary) {
      await db.exerciseMuscles.add({ ..., is_primary: true })
    }
    for (const m of e.secondary) {
      await db.exerciseMuscles.add({ ..., is_primary: false })
    }
  }
}
```

**Key property: additive and idempotent.** This means:
- It only adds exercises that don't already exist (by name)
- Running it multiple times is safe — it never duplicates
- If you add a new exercise to `seed.js`, it will appear on the user's next app launch
- It never deletes user-created exercises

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

## Creating an exercise (Exercises.jsx)

### The muscle toggle (3-state cycle)

This is a clever UX pattern. Each muscle button cycles through 3 states:

```jsx
function toggleMuscle(id) {
  const exists = f.muscles.find(m => m.muscle_group_id === id)
  if (!exists) {
    // Click 1: Not selected → Primary (highlighted, labeled "primary")
    return { muscles: [...f.muscles, { muscle_group_id: id, is_primary: true }] }
  } else if (exists.is_primary) {
    // Click 2: Primary → Secondary (dimmer highlight, labeled "secondary")
    return { muscles: f.muscles.map(m => m.id === id ? { ...m, is_primary: false } : m) }
  } else {
    // Click 3: Secondary → Removed (back to unselected)
    return { muscles: f.muscles.filter(m => m.id !== id) }
  }
}
```

### The save handler

```jsx
async function handleSubmit() {
  if (!form.name || form.muscles.length === 0) return  // both required

  const created = await post('/exercises/', form)
  // form looks like:
  // {
  //   name: "Incline DB Curl",
  //   movement_pattern: "pull",
  //   equipment: "dumbbell",
  //   is_unilateral: true,
  //   muscles: [
  //     { muscle_group_id: "abc-123", is_primary: true },
  //     { muscle_group_id: "def-456", is_primary: false },
  //   ]
  // }

  setExercises(prev => [...prev, created])
  // Reset form
}
```

### The handler (localApi.js, `handlers.createExercise`, line 194)

```js
createExercise: async (body) => {
  const exId = uuid()
  await db.exercises.add({
    id: exId,
    name: body.name,
    movement_pattern: body.movement_pattern,
    equipment: body.equipment,
    is_unilateral: body.is_unilateral,
  })
  // Write each muscle target as a separate row in the junction table
  for (const m of body.muscles || []) {
    await db.exerciseMuscles.add({
      id: uuid(),
      exercise_id: exId,
      muscle_group_id: m.muscle_group_id,
      is_primary: m.is_primary,
    })
  }
  return hydrateExercise(exId)  // return the full nested object
},
```

---

## Deleting an exercise (localApi.js, `handlers.deleteExercise`, line 205)

Deletion has a **safety check**:

```js
deleteExercise: async (id) => {
  if (!(await db.exercises.get(id)))
    throw new LocalError('Exercise not found', 404)

  // Can't delete if it's used in a program or a session
  const usedInProgram = await db.programExercises
    .where('exercise_id').equals(id).count()
  const usedInSession = await db.sessionExercises
    .where('exercise_id').equals(id).count()

  if (usedInProgram || usedInSession) {
    throw new LocalError(
      'Cannot delete this exercise because it is used in a program or session.',
      400
    )
  }

  // Safe to delete: remove muscle links first, then the exercise
  await db.exerciseMuscles.where('exercise_id').equals(id).delete()
  await db.exercises.delete(id)
  return { detail: 'Deleted' }
},
```

**Why it checks:** If you deleted an exercise that's in a session, the session would reference a non-existent exercise and break. This is the equivalent of a foreign key constraint in a relational database.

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
| `exercises` | Exercise name, movement pattern, equipment, unilateral flag |
| `muscleGroups` | Muscle names (chest, lats, etc.) |
| `exerciseMuscles` | Junction table: which muscles each exercise targets, primary or secondary |

---

## Files to edit for common changes

| Change | File(s) |
|---|---|
| Add a new default exercise | `seed.js` → add to `EXERCISES` array |
| Add a new muscle group | `seed.js` → add to `MUSCLE_GROUPS` array |
| Add exercise editing (not just create/delete) | New handler in `localApi.js`, new UI in `Exercises.jsx` |
| Add exercise categories/tags | New field in `db.js` schema, new column in `localApi.js` handlers, new filter in `Exercises.jsx` |
| Change filter behavior | `lib/exerciseFilter.js` → `matchesFilter()` function |
