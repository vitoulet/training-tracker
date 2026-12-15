# Training Tracker session file format

A training session is one JSON file loaded with **Load session**. It holds a list of **blocks** that run one after another. Each block has its own countdown, and you start each block with a tap. Before each block, the app shows a preview of what's coming.

Every example below is a complete file that the app can load. The test suite parses each one (`test/docs.test.mjs`), so this page always matches the app.

## File structure

```json
{
  "name": "Séance du mardi",
  "blocks": [
    { "type": "reps", "name": "Échauffement", "duration": 600, "exercises": [{ "name": "Squats", "reps": 10 }] }
  ]
}
```

| Field | Required | Meaning |
|---|---|---|
| `name` | no | Session name shown on the overview. Default: `"Session"`. |
| `blocks` | **yes** | List of blocks (at least one). |

**All times are in seconds.**

### Fields shared by every block

| Field | Required | Meaning |
|---|---|---|
| `type` | **yes** | `"reps"`, `"timed"` or `"groups"`; see below. |
| `name` | no | Block name. Default: `"Block 1"`, `"Block 2"`, … |
| `duration` | yes (except a `timed` block with `rounds`) | Block length. The block ends when it runs out. |
| `rounds` | no | How many times to repeat the exercises (whole number ≥ 1). |
| `notes` | no | Free text shown during the block (instructions, cues). Use `\n` for a new line. |

### Exercise entries

An exercise is written either as plain text (`"Burpees"`) or as an object with these fields:

| Field | Where | Meaning |
|---|---|---|
| `name` | everywhere | Exercise name (required in object form). |
| `reps` | `reps`, `timed`, reps `groups` | Number of repetitions: a number or text such as `"10d/10g"` or `"1 min"`. |
| `work` | `timed` | Seconds of effort for this exercise. Overrides the block's `work`. |
| `rest` | `timed` | Seconds of rest after this exercise. Overrides the block's `rest`. |
| `time` | `timed` (with `reps`) | Estimated seconds to do these reps. See [Mixed block](#3-mixed-block-timed--reps). |

A **run** inside a `timed` block is written `{ "run": "1 tour de parc" }`. When you reach it, tap **Start run** as you leave and **I'm back** when you return. The block clock keeps counting down meanwhile.

---

## 1. Reps block: only the block time counts

`"type": "reps"`: one countdown for the whole block, with the exercise list on screen. Exercises aren't tracked one by one.

### 1a. List of exercises with reps

```json
{
  "name": "Exemple 1a",
  "blocks": [
    {
      "type": "reps",
      "name": "Échauffement",
      "duration": 600,
      "exercises": [
        { "name": "Talons-Fesses", "reps": 10 },
        { "name": "Genoux Hauts", "reps": 10 },
        { "name": "Élévation latérale élastique", "reps": "10d/10g" },
        { "name": "Rotations de bras", "reps": "1 min" },
        "Respiration"
      ]
    }
  ]
}
```

### 1b. Repeat the whole list a number of times, within the block time

`rounds` is shown as "3 rounds". The block still ends when `duration` runs out, even if the rounds aren't finished.

```json
{
  "name": "Exemple 1b",
  "blocks": [
    {
      "type": "reps",
      "name": "Spécial haut",
      "duration": 600,
      "rounds": 3,
      "exercises": [
        { "name": "Biceps", "reps": 10 },
        { "name": "Biceps marteau", "reps": 10 },
        { "name": "Diamond push-up", "reps": 10 }
      ]
    }
  ]
}
```

### 1c. Instructions only, no reps

Use `notes` with no `exercises` (or add `exercises` without `reps`).

```json
{
  "name": "Exemple 1c",
  "blocks": [
    {
      "type": "reps",
      "name": "Étirements",
      "duration": 300,
      "notes": "Étirements libres, tenir chaque position 20–30 s.\nRespirer lentement."
    },
    {
      "type": "reps",
      "name": "Défi burpees",
      "duration": 600,
      "notes": "+1 burpee à chaque série. Noter son score final.",
      "exercises": [
        { "name": "Burpees + 4 Genoux Hauts", "reps": "1, +1/série" },
        { "name": "Lunges alternés", "reps": 10 }
      ]
    }
  ]
}
```

---

## 2. Timed block: each exercise has its own timer

`"type": "timed"`: the app runs each exercise with its own countdown (**Work**), then the rest (**Rest**), then the next exercise. The block countdown stays visible at the top.

| Field | Meaning |
|---|---|
| `work` | Default seconds of effort for every exercise. Optional when every exercise has its own `work`. |
| `rest` | Default seconds of rest after each exercise. Default `0` (no rest). |

Without `rounds`, the exercise list loops until the block time is up. With `rounds`, the list is played that many times and the block ends after the last exercise (no final rest). If you also give `duration`, the block ends at whichever comes first.

### 2a. Same work/rest for all, with rest

```json
{
  "name": "Exemple 2a",
  "blocks": [
    {
      "type": "timed",
      "name": "Circuit 40/20",
      "duration": 900,
      "work": 40,
      "rest": 20,
      "exercises": ["Burpees", "Planche", "Jump squats", "Mountain climbers"]
    }
  ]
}
```

### 2b. No rest, and a time per exercise (ladder)

```json
{
  "name": "Exemple 2b",
  "blocks": [
    {
      "type": "timed",
      "name": "Abdos 20/30/40/50",
      "duration": 600,
      "exercises": [
        { "name": "Diamond push-ups", "work": 20 },
        { "name": "Heel touch side crunch", "work": 30 },
        { "name": "Pallof press", "work": 40, "rest": 10 },
        { "name": "Planche", "work": 50, "rest": 10 }
      ]
    }
  ]
}
```

### 2c. A fixed number of rounds (block time is computed)

With no `duration`, the block length is `rounds × (work + rest of every exercise)` minus the last rest. Here: 3 × (30+15 + 30+15) − 15 = 255 s.

```json
{
  "name": "Exemple 2c",
  "blocks": [
    {
      "type": "timed",
      "name": "Tabata maison",
      "rounds": 3,
      "work": 30,
      "rest": 15,
      "exercises": ["Jumping Jacks", "Squats"]
    }
  ]
}
```

### 2d. Timed exercises with a run

A block with a run needs a `duration`, because a run has no fixed length.

```json
{
  "name": "Exemple 2d",
  "blocks": [
    {
      "type": "timed",
      "name": "Circuit + course",
      "duration": 900,
      "work": 30,
      "rest": 20,
      "exercises": ["Burpees", "Fentes", { "run": "1 tour de parc" }, "Jump squats"]
    }
  ]
}
```

### 2e. Every minute (EMOM)

One step of 60 s, repeated. A beep marks each new minute.

```json
{
  "name": "Exemple 2e",
  "blocks": [
    {
      "type": "timed",
      "name": "Spécial bas (chaque minute)",
      "duration": 600,
      "work": 60,
      "notes": "Les 4 en ≤ 1 min, repos le reste de la minute.",
      "exercises": ["4 squats · 4 jumping squats · 4 reverse lunges · 4 jumping lunges"]
    }
  ]
}
```

---

## 3. Mixed block: timed + reps

In a `timed` block, any exercise with `reps` is a **reps exercise**. **Contiguous reps exercises are grouped into one step**, shown as a list with a single countdown. The group's length is the sum of each exercise's estimated `time`. For exercises without `time`, the block's `repsTime` is used. After the group comes its rest (the block's `rest`, or the `rest` of the group's last exercise).

| Field | Where | Meaning |
|---|---|---|
| `time` | reps exercise | Estimated seconds to do these reps. |
| `repsTime` | block | Default estimate for reps exercises without `time`. |

Here the steps are: **Jumping Jacks** 30 s → rest 15 s → **[Pompes ×10, Squats ×15]** 60 s → rest 15 s → **Planche** 30 s → rest 15 s → **[Burpees ×5]** 20 s → rest 15 s → loop.

```json
{
  "name": "Exemple 3",
  "blocks": [
    {
      "type": "timed",
      "name": "Mixte",
      "duration": 900,
      "work": 30,
      "rest": 15,
      "repsTime": 20,
      "exercises": [
        "Jumping Jacks",
        { "name": "Pompes", "reps": 10, "time": 25 },
        { "name": "Squats", "reps": 15, "time": 35 },
        "Planche",
        { "name": "Burpees", "reps": 5 }
      ]
    }
  ]
}
```

`rounds` and runs work in mixed blocks too.

---

## 4. Groups block: stations that switch

`"type": "groups"`: the participants are split into groups, one per **station**. Each group works on its station, and every `switch` seconds the groups move to the next station. With stations A and B, group 1 does A then B while group 2 does B then A. The screen shows every group, its station, its exercises, and where it goes next.

| Field | Required | Meaning |
|---|---|---|
| `stations` | **yes** | At least 2 stations: `{ "name": "...", "exercises": [...] }`. There are as many groups as stations. |
| `switch` | no | Seconds before the groups switch. Default: `duration ÷ number of stations` (each group visits each station once). Must not exceed `duration`. |
| `groupNames` | no | Names of the groups, e.g. `["Rouges", "Bleus"]`. Default: "Groupe 1", "Groupe 2", … |
| `work`, `rest` | no | Present → **timed** groups block. Absent → **reps** groups block. |

To keep everyone in sync, **all exercises of a groups block are the same type**:

- **Reps groups (no `work`):** exercises may have `reps`. A countdown runs until the switch.
- **Timed groups (with `work`):** exercises have no `reps`, `work` or `rest` of their own. All groups follow the same Work/Rest timer, and each group cycles through its own station's exercises. At each switch, the timer restarts.

### 4a. Reps stations

```json
{
  "name": "Exemple 4a",
  "blocks": [
    {
      "type": "groups",
      "name": "Jeu de course & force",
      "duration": 600,
      "switch": 300,
      "stations": [
        { "name": "Course", "exercises": [
          { "name": "Slalom cônes + course 20 m" },
          { "name": "Step-up sur banc", "reps": "8/jambe" },
          { "name": "Burpees", "reps": 3 }
        ] },
        { "name": "Force", "exercises": [
          { "name": "Pompes", "reps": 10 },
          { "name": "Tirade élastique", "reps": 15 },
          { "name": "Squats", "reps": 15 }
        ] }
      ]
    }
  ]
}
```

### 4b. Timed stations

```json
{
  "name": "Exemple 4b",
  "blocks": [
    {
      "type": "groups",
      "name": "Ateliers 40/20",
      "duration": 720,
      "switch": 240,
      "work": 40,
      "rest": 20,
      "groupNames": ["Rouges", "Bleus", "Verts"],
      "stations": [
        { "name": "Haut", "exercises": ["Pompes", "Dips sur banc"] },
        { "name": "Bas", "exercises": ["Squats", "Fentes", "Chaise"] },
        { "name": "Cardio", "exercises": ["Jumping Jacks", "Mountain climbers"] }
      ]
    }
  ]
}
```

---

## Complete session

```json
{
  "name": "Séance complète",
  "blocks": [
    { "type": "reps", "name": "Échauffement", "duration": 480, "exercises": [
      { "name": "Talons-Fesses", "reps": 10 }, { "name": "Genoux Hauts", "reps": 10 }, { "name": "Squats", "reps": 10 } ] },
    { "type": "timed", "name": "Circuit", "duration": 600, "work": 30, "rest": 20,
      "exercises": ["Burpees", { "name": "Pompes", "reps": 10, "time": 30 }, { "run": "1 tour" }, "Planche"] },
    { "type": "groups", "name": "Ateliers", "duration": 600, "stations": [
      { "name": "Colline", "exercises": [{ "name": "Montée colline", "reps": 3 }] },
      { "name": "Gainage", "exercises": [{ "name": "Planche", "reps": "45 s" }, { "name": "Superman", "reps": 12 }] } ] },
    { "type": "reps", "name": "Retour au calme", "duration": 300, "notes": "Étirements debout." }
  ]
}
```

## Errors

If a file can't be used, the app shows what's wrong and keeps the previously loaded session, for example:

- `Block 2: "work" is required (on the block or on each exercise)`
- `Block 3: "Pompes" has reps: give it an estimated "time" (or set "repsTime" on the block)`
- `Block 4: needs at least 2 stations in "stations"`
