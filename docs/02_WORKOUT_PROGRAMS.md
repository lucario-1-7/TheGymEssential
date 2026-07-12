# Feature: Workout Programs

> Programs are your weekly training plans (PPL, Upper/Lower, etc.). The active program determines what exercises auto-populate when you start a session.

---

## What the user does

1. Go to **My Workouts** (`/workouts`)
2. Click **"New program"** → give it a name (e.g. "Push Pull Legs")
3. For each day of the week, toggle rest/training, add a label ("Push"), and pick exercises
4. Set target sets and rep ranges for each exercise
5. Click **"Save program"**
6. Click **"Set active"** on the program you want to use

---

## Data model

```
Program (e.g. "PPL")
  └─ ProgramDay (Monday, day_of_week: 0)
  │    ├─ is_rest: false
  │    ├─ label: "Push"
  │    └─ ProgramExercise: Bench Press, 3 sets, 6-10 reps
  │    └─ ProgramExercise: Overhead Press, 3 sets, 6-10 reps
  │
  └─ ProgramDay (Tuesday, day_of_week: 1)
       ├─ is_rest: false
       ├─ label: "Pull"
       └─ ...
```

**Tables:** `programs`, `programDays`, `programExercises`

---

## Creating a program

### The UI (Workouts.jsx)

The `ProgramBuilder` component (line 129) manages the form state:

```jsx
// State: 7 days, each with rest flag, label, and exercise list
const [days, setDays] = useState(
  DAYS.map((_, i) => ({
    day_of_week: i,       // 0=Monday ... 6=Sunday
    is_rest: true,         // starts as rest; user toggles
    label: '',             // "Push", "Pull", "Legs"
    exercises: [],         // starts empty; user adds
  }))
)
```

When the user adds an exercise to a day:

```jsx
function addExercise(exercise) {
  setDays(prev => prev.map((d, i) =>
    i === activeDay ? {
      ...d,
      exercises: [...d.exercises, {
        exercise_id: exercise.id,
        exercise_name: exercise.name,   // for display only
        order_index: d.exercises.length, // position in the list
        target_sets: 2,                  // defaults
        target_reps_min: 4,
        target_reps_max: 8,
      }]
    } : d
  ))
}
```

### Save button → API call (Workouts.jsx, lines 32-42)

```jsx
async function handleSaveProgram(program) {
  if (editingProgram) {
    // EDIT mode: PUT request
    const updated = await put(`/programs/${USER_ID}/${editingProgram.id}`, program)
    setPrograms(prev => prev.map(p => p.id === updated.id ? updated : p))
  } else {
    // CREATE mode: POST request
    const created = await post(`/programs/${USER_ID}`, program)
    setPrograms(prev => [...prev, created])
  }
}
```

### The handler (localApi.js)

**Creating** (`handlers.createProgram`, line 151):

```js
createProgram: async (body) => {
  // Auto-activate if this is the first program
  const isActive = (await db.programs.count()) === 0

  const pid = uuid()
  await db.programs.add({ id: pid, name: body.name, is_active: isActive })

  // Write all the days and their exercises
  await writeProgramDays(pid, body.days || [])

  return hydrateProgram(await db.programs.get(pid))
},
```

**`writeProgramDays`** (line 437):

```js
async function writeProgramDays(pid, days) {
  for (const din of days) {
    const dayId = uuid()
    await db.programDays.add({
      id: dayId, program_id: pid,
      day_of_week: din.day_of_week,
      is_rest: din.is_rest ?? false,
      label: din.label ?? null,
    })
    // Add each exercise for this day
    for (const exin of din.exercises || []) {
      await db.programExercises.add({
        id: uuid(),
        program_day_id: dayId,
        exercise_id: exin.exercise_id,
        order_index: exin.order_index,
        target_sets: exin.target_sets ?? null,
        target_reps_min: exin.target_reps_min ?? null,
        target_reps_max: exin.target_reps_max ?? null,
      })
    }
  }
}
```

**Editing** (`handlers.updateProgram`, line 158): Deletes all old days then re-creates them:

```js
updateProgram: async (pid, body) => {
  program.name = body.name
  await db.programs.put(program)
  await deleteProgramDays(pid)     // wipe old days
  await writeProgramDays(pid, body.days || [])  // write new days
  return hydrateProgram(...)
},
```

This "delete all + recreate" approach is simpler than tracking which days/exercises changed.

---

## Activating a program (localApi.js, line 167)

Only one program can be active at a time:

```js
activateProgram: async (pid) => {
  // Deactivate all programs, then activate the target
  for (const p of await db.programs.toArray()) {
    if (p.is_active !== (p.id === pid)) {
      p.is_active = p.id === pid
      await db.programs.put(p)
    }
  }
  return { detail: 'Activated' }
},
```

In the UI (Workouts.jsx, line 22):

```jsx
async function handleActivate(programId) {
  await patch(`/programs/${USER_ID}/activate/${programId}`, {})
  // Optimistic update: mark this one active, all others inactive
  setPrograms(prev => prev.map(p => ({ ...p, is_active: p.id === programId })))
}
```

---

## Today's plan (how the Dashboard uses it)

The Dashboard fetches today's plan:

```jsx
// Dashboard.jsx, line 55
get(`/programs/${USER_ID}/today`).then(data => setTodayPlan(data))
```

This calls `handlers.todaysPlan` (localApi.js, line 142):

```js
todaysPlan: async () => {
  // Find the active program
  const active = (await db.programs.toArray()).find(p => p.is_active)
  if (!active) throw new LocalError('No active program found', 404)

  // What day of the week is it? (Python-style: Mon=0, Sun=6)
  const dow = pyWeekday(todayLocal())

  // Find the matching day
  const day = (await db.programDays.where('program_id')
    .equals(active.id).toArray()).find(d => d.day_of_week === dow)

  // Return just today's day from the full hydrated program
  const full = await hydrateProgram(active)
  return full.days.find(d => d.id === day.id)
},
```

**Important:** `pyWeekday()` converts JavaScript's weekday (Sun=0...Sat=6) to Python's (Mon=0...Sun=6):

```js
// analytics.js, line 137
export function pyWeekday(dateStr) {
  return (parseDate(dateStr).getDay() + 6) % 7
}
```

This matters because the program stores `day_of_week` using Python's convention (they matched the backend's original format).

---

## Hydration pattern

When `localApi.js` returns a program, it **hydrates** it — meaning it fetches the related data and nests it together into a rich object. The raw database has flat tables, but the UI expects nested objects.

```js
// localApi.js — hydrateProgram() builds this structure:
{
  id: "abc",
  name: "PPL",
  is_active: true,
  days: [
    {
      id: "day1",
      day_of_week: 0,
      is_rest: false,
      label: "Push",
      exercises: [
        {
          id: "pe1",
          exercise: {           // ← hydrated from exercises table
            id: "ex1",
            name: "Bench Press",
            movement_pattern: "push",
            muscle_targets: [   // ← hydrated from exerciseMuscles table
              { muscle_group: { id: "mg1", name: "chest" }, is_primary: true }
            ]
          },
          order_index: 0,
          target_sets: 3,
          target_reps_min: 6,
          target_reps_max: 10
        }
      ]
    }
  ]
}
```

This hydration chain: `hydrateProgram` → `hydrateExercise` → `hydrateExercises` → `muscleGroupMap` is used by multiple features.

---

## The exercise picker sub-component

Both `Workouts.jsx` and `Session.jsx` have exercise pickers. The one in Workouts is a separate component:

```jsx
// Workouts.jsx, ExercisePicker component (line 330)
function ExercisePicker({ exercises, onSelect }) {
  const [search, setSearch] = useState('')
  const filtered = exercises.filter(ex =>
    ex.name.toLowerCase().includes(search.toLowerCase())
  )
  // Renders a search input + scrollable list of exercises
}
```

---

## Editing a program (Workouts.jsx, lines 44-47)

When you click "Edit", the existing program data is passed to `ProgramBuilder` as `initialProgram`:

```jsx
function handleEditStart(p) {
  setEditingProgram(p)     // stores the program object
  setShowCreate(true)      // opens the builder
}
```

The `ProgramBuilder` initializes its state from that object:

```jsx
const [days, setDays] = useState(() => {
  if (initialProgram) {
    return DAYS.map((_, i) => {
      const pDay = initialProgram.days.find(d => d.day_of_week === i)
      if (pDay) {
        return {
          day_of_week: i,
          is_rest: pDay.is_rest,
          label: pDay.label || '',
          exercises: pDay.exercises.map(ex => ({
            exercise_id: ex.exercise.id,
            exercise_name: ex.exercise.name,
            // ... copy all fields
          }))
        }
      }
      return { day_of_week: i, is_rest: true, label: '', exercises: [] }
    })
  }
  // No initial program → all days start as rest
  return DAYS.map((_, i) => ({ day_of_week: i, is_rest: true, label: '', exercises: [] }))
})
```

---

## Deleting a program (localApi.js, line 175)

```js
deleteProgram: async (pid) => {
  if (!(await db.programs.get(pid))) throw new LocalError('Program not found', 404)
  await deleteProgramDays(pid)   // delete all days + their exercises first
  await db.programs.delete(pid)  // then delete the program itself
  return { detail: 'Deleted' }
},
```

`deleteProgramDays` (line 453) cleans up the child records:

```js
async function deleteProgramDays(pid) {
  const days = await db.programDays.where('program_id').equals(pid).toArray()
  for (const d of days)
    await db.programExercises.where('program_day_id').equals(d.id).delete()
  await db.programDays.where('program_id').equals(pid).delete()
}
```

---

## Files to edit for common changes

| Change | File(s) |
|---|---|
| Add a field to programs (e.g. description) | `localApi.js` → `createProgram` + `updateProgram` + `hydrateProgram`, then `Workouts.jsx` |
| Change default rep ranges | `Workouts.jsx` → `ProgramBuilder.addExercise()` (line 170) |
| Add reordering of exercises | `Workouts.jsx` → `ProgramBuilder` state management |
| Show program details on Dashboard differently | `Dashboard.jsx` → the "Today" card section |
