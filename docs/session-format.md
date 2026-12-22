# Training Tracker session file format

A training session is one JSON file loaded with **Load session**. It is a tree of **blocks** (nodes). Each node has a `kind` that names the format and how time / steps advance. Nesting (`sections`, `buyIn`, `buyOut`) is flattened into a runnable sequence when the file loads. Before each block, the app shows a preview; you start each block with a tap.

Every example below is a complete file that the app can load. The test suite parses each one (`test/docs.test.mjs`), so this page always matches the app.

**Legacy:** `"type": "reps"|"timed"|"groups"` is still accepted and treated as `"kind"`. New files should use `kind` only.

## File structure

```json
{
  "name": "Séance du mardi",
  "blocks": [
    { "kind": "reps", "name": "Échauffement", "duration": 600, "exercises": [{ "name": "Squats", "reps": 10 }] }
  ]
}
```

| Field | Required | Meaning |
|---|---|---|
| `name` | no | Session name shown on the overview. Default: `"Session"`. |
| `blocks` | **yes** | List of nodes (at least one). Nested nodes may expand to several runnable blocks. |

**All times are in seconds.**

### Fields shared by every node

| Field | Required | Meaning |
|---|---|---|
| `kind` | **yes** | Format name (see catalog below). |
| `name` | no | Display name. Default: `"Block 1"`, … |
| `notes` | no | Free text shown during the block. Use `\n` for a new line. |
| `equipment` | no | Free text (shown in notes area when present). |
| `partner` | no | Free text for partner / duo work. |
| `weatherAlt` | no | Free text for a weather alternative. |

### Exercise entries

An exercise is plain text (`"Burpees"`) or an object:

| Field | Where | Meaning |
|---|---|---|
| `name` | everywhere | Exercise name (required in object form). |
| `reps` | list formats, timed mixed | Reps: a number or text such as `"10d/10g"`. |
| `work` / `rest` | timed family | Per-exercise seconds; override the block defaults. |
| `time` | timed + `reps` | Estimated seconds for those reps. |

A **run** inside a timed block is `{ "run": "1 tour de parc" }`. Tap **Start run** / **I'm back**. The block clock keeps counting.

---

## Kind catalog

| `kind` | Ends when | Behaviour |
|---|---|---|
| `reps` | `duration` | Exercise list + block countdown. |
| `max` | `duration` | Like `reps`; shows progression rule (`start` / `step`). No tap to advance series. |
| `amrap` | `duration` | Like `reps` + round counter (tap **Round done**). Optional `ladder`. |
| `timed` / `hiit` | `duration` or `rounds` | Work / rest cycle through the list. |
| `emom` | `duration` | Every N seconds (default 60); beep each interval. |
| `tabata` | `rounds` × (work+rest) | Alternate exercises; last-3s ticks on **work and rest**. |
| `circuit` | `rounds` or `duration` | With `work` → timed circuit; without → reps circuit. |
| `run` | **I'm back** | Top-level run; clock counts up. |
| `groups` | `duration` | Stations rotate every `switch` seconds. |
| `sections` | children × `repeat` | Nested Bloc A/B/C (flattened at load). |
| `buyIn` / `buyOut` | children done | Sequence of steps (flattened at load). |

---

## 1. Reps — list + block time

```json
{
  "name": "Exemple reps",
  "blocks": [
    {
      "kind": "reps",
      "name": "Échauffement",
      "duration": 600,
      "exercises": [
        { "name": "Talons-Fesses", "reps": 10 },
        { "name": "Genoux Hauts", "reps": 10 },
        { "name": "Élévation latérale élastique", "reps": "10d/10g" },
        "Respiration"
      ]
    }
  ]
}
```

With `rounds` (shown as “3 rounds”); the block still ends when `duration` runs out:

```json
{
  "name": "Exemple reps rounds",
  "blocks": [
    {
      "kind": "reps",
      "name": "Spécial haut",
      "duration": 600,
      "rounds": 3,
      "exercises": [
        { "name": "Biceps", "reps": 10 },
        { "name": "Diamond push-up", "reps": 10 }
      ]
    }
  ]
}
```

Notes only:

```json
{
  "name": "Exemple notes",
  "blocks": [
    {
      "kind": "reps",
      "name": "Étirements",
      "duration": 300,
      "notes": "Étirements libres, tenir chaque position 20–30 s.\nRespirer lentement."
    }
  ]
}
```

---

## 2. Max — +N each set (display only)

Same as `reps`: list + countdown. The app shows the rule (e.g. “Start 1 · +1 each set”). Athletes self-pace; **no tap** to advance the series.

```json
{
  "name": "Exemple max",
  "blocks": [
    {
      "kind": "max",
      "name": "Défi burpees",
      "duration": 600,
      "start": 1,
      "step": 1,
      "exercises": [
        { "name": "Burpees + 4 Genoux Hauts" },
        { "name": "Lunges alternés", "reps": 10 }
      ]
    }
  ]
}
```

| Field | Default | Meaning |
|---|---|---|
| `start` | `1` | First series target. |
| `step` | `1` | Added each series. |

---

## 3. AMRAP — as many rounds as possible

List + countdown, plus a **Round done** control. Optional block `ladder` sets the same rep target for every exercise on the current round. When ladders differ, give each exercise its own ladder as `reps: [5, 10, 15]` (or `ladder: [...]`).

```json
{
  "name": "Exemple amrap",
  "blocks": [
    {
      "kind": "amrap",
      "name": "AMRAP 8 min",
      "duration": 480,
      "ladder": [5, 10, 15, 20],
      "exercises": ["Burpees", "Squats", "Planche"]
    }
  ]
}
```

Per-exercise ladders:

```json
{
  "name": "Exemple amrap ladders",
  "blocks": [
    {
      "kind": "amrap",
      "name": "AMRAP échelle",
      "duration": 480,
      "exercises": [
        { "name": "Burpees", "reps": [5, 10, 15] },
        { "name": "Squats", "reps": [10, 20, 30] },
        { "name": "Mountain climbers", "reps": [20, 30, 40] }
      ]
    }
  ]
}
```

---

## 4. Timed / HIIT — work / rest cycle

`"kind": "timed"` or `"hiit"`: each exercise has **Work** then **Rest**. Without `rounds`, the list loops until `duration`. With `rounds`, the list plays that many times (last rest dropped). If both are set, whichever comes first ends the block.

```json
{
  "name": "Exemple timed",
  "blocks": [
    {
      "kind": "timed",
      "name": "Circuit 40/20",
      "duration": 900,
      "work": 40,
      "rest": 20,
      "exercises": ["Burpees", "Planche", "Jump squats", "Mountain climbers"]
    }
  ]
}
```

Per-exercise times (ladder of work):

```json
{
  "name": "Exemple timed ladder",
  "blocks": [
    {
      "kind": "hiit",
      "name": "Abdos 20/30/40/50",
      "duration": 600,
      "rest": 10,
      "exercises": [
        { "name": "Diamond push-ups", "work": 20 },
        { "name": "Heel touch side crunch", "work": 30 },
        { "name": "Pallof press", "work": 40 },
        { "name": "Planche", "work": 50 }
      ]
    }
  ]
}
```

Fixed rounds (duration computed): 3 × (30+15 + 30+15) − 15 = 255 s.

```json
{
  "name": "Exemple timed rounds",
  "blocks": [
    {
      "kind": "timed",
      "name": "Tabata maison",
      "rounds": 3,
      "work": 30,
      "rest": 15,
      "exercises": ["Jumping Jacks", "Squats"]
    }
  ]
}
```

Timed + run (needs `duration`):

```json
{
  "name": "Exemple timed run",
  "blocks": [
    {
      "kind": "timed",
      "name": "Circuit + course",
      "duration": 900,
      "work": 30,
      "rest": 20,
      "exercises": ["Burpees", "Fentes", { "run": "1 tour de parc" }, "Jump squats"]
    }
  ]
}
```

---

## 5. EMOM — every minute (or every `interval`)

Defaults: `work` / `interval` = 60, `rest` = 0. A beep marks each new interval.

```json
{
  "name": "Exemple emom",
  "blocks": [
    {
      "kind": "emom",
      "name": "Spécial bas",
      "duration": 600,
      "notes": "Les 4 en ≤ 1 min, repos le reste de la minute.",
      "exercises": ["4 squats · 4 jumping squats · 4 reverse lunges · 4 jumping lunges"]
    }
  ]
}
```

---

## 6. Tabata — alternate exercises, 20/10 × 8

Defaults: `work` 20, `rest` 10, `rounds` 8 (eight **work** intervals). Exercises alternate. The last rest is dropped. **Last 3 seconds** of every work **and** every rest are beeped (same cues as timed HIIT).

```json
{
  "name": "Exemple tabata",
  "blocks": [
    {
      "kind": "tabata",
      "name": "Tabata JJ / MC",
      "exercises": ["Jumping Jacks", "Mountain climbers"]
    }
  ]
}
```

---

## 7. Circuit

With `work` → timed circuit. Without → reps circuit (list + `duration`, optional `rounds` / `ladder`).

```json
{
  "name": "Exemple circuit",
  "blocks": [
    {
      "kind": "circuit",
      "name": "Circuit force",
      "duration": 720,
      "rounds": 3,
      "exercises": [
        { "name": "Pompes", "reps": 10 },
        { "name": "Squats", "reps": 15 },
        { "name": "Tirade élastique", "reps": 12 }
      ]
    }
  ]
}
```

---

## 8. Mixed timed + reps

In a `timed` / `hiit` block, contiguous exercises with `reps` form one timed step. Length = sum of `time` (or block `repsTime`).

```json
{
  "name": "Exemple mixte",
  "blocks": [
    {
      "kind": "timed",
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

---

## 9. Run (top-level)

Ends when you tap **I'm back**. Optional `duration` is only an estimate for the overview.

```json
{
  "name": "Exemple run",
  "blocks": [
    { "kind": "run", "name": "Course parc", "label": "1 tour de parc" }
  ]
}
```

---

## 10. Groups — rotating stations

| Field | Required | Meaning |
|---|---|---|
| `stations` | **yes** | ≥ 2 stations: `{ "name", "exercises" }`. |
| `switch` | no | Seconds before rotate. Default: `duration ÷ stations`. |
| `groupNames` | no | Default "Groupe 1", … |
| `work` / `rest` | no | Present → timed groups; absent → reps groups. |

```json
{
  "name": "Exemple groups reps",
  "blocks": [
    {
      "kind": "groups",
      "name": "Jeu de course & force",
      "duration": 600,
      "switch": 300,
      "stations": [
        { "name": "Course", "exercises": [
          { "name": "Slalom cônes + course 20 m" },
          { "name": "Burpees", "reps": 3 }
        ] },
        { "name": "Force", "exercises": [
          { "name": "Pompes", "reps": 10 },
          { "name": "Squats", "reps": 15 }
        ] }
      ]
    }
  ]
}
```

```json
{
  "name": "Exemple groups timed",
  "blocks": [
    {
      "kind": "groups",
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

## 11. Sections — Bloc A / B / C

`repeat` plays the child list that many times. Children become consecutive runnable blocks (with section labels in the UI).

```json
{
  "name": "Exemple sections",
  "blocks": [
    {
      "kind": "sections",
      "name": "Corps",
      "repeat": 2,
      "blocks": [
        {
          "kind": "amrap",
          "name": "Bloc A",
          "duration": 240,
          "exercises": ["Burpees", "Squats"]
        },
        {
          "kind": "tabata",
          "name": "Bloc B",
          "rounds": 4,
          "exercises": ["Jumping Jacks", "Mountain climbers"]
        }
      ]
    }
  ]
}
```

---

## 12. Buy-in / Buy-out

A sequence of steps (any runnable `kind`, or a bare `{ "run": "…" }`). Flattened at load.

```json
{
  "name": "Exemple buyIn",
  "blocks": [
    {
      "kind": "buyIn",
      "name": "Buy-in colline",
      "steps": [
        { "kind": "run", "label": "Course jusqu'à la colline" },
        { "kind": "reps", "name": "Montées", "duration": 180, "exercises": [{ "name": "Montée colline", "reps": 3 }] }
      ]
    },
    {
      "kind": "buyOut",
      "name": "Buy-out",
      "steps": [
        { "kind": "run", "label": "Course retour depuis la colline" }
      ]
    },
    {
      "kind": "reps",
      "name": "Retour au calme",
      "duration": 300,
      "notes": "Étirements au choix."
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
    { "kind": "reps", "name": "Échauffement", "duration": 480, "exercises": [
      { "name": "Talons-Fesses", "reps": 10 }, { "name": "Genoux Hauts", "reps": 10 }, { "name": "Squats", "reps": 10 } ] },
    { "kind": "timed", "name": "Circuit", "duration": 600, "work": 30, "rest": 20,
      "exercises": ["Burpees", { "name": "Pompes", "reps": 10, "time": 30 }, { "run": "1 tour" }, "Planche"] },
    { "kind": "groups", "name": "Ateliers", "duration": 600, "stations": [
      { "name": "Colline", "exercises": [{ "name": "Montée colline", "reps": 3 }] },
      { "name": "Gainage", "exercises": [{ "name": "Planche", "reps": "45 s" }, { "name": "Superman", "reps": 12 }] } ] },
    { "kind": "reps", "name": "Retour au calme", "duration": 300, "notes": "Étirements debout." }
  ]
}
```

## Errors

If a file can't be used, the app shows what's wrong and keeps the previously loaded session, for example:

- `Block 2: "work" is required (on the block or on each exercise)`
- `Block 3: "Pompes" has reps: give it an estimated "time" (or set "repsTime" on the block)`
- `Block 4: needs at least 2 stations in "stations"`

---

## Flowchart from a session JSON (one prompt)

The schema is meant to be turned into a flowchart with a **single prompt** (no built-in generator). Paste the session JSON and ask:

> Draw a Mermaid flowchart of this Training Tracker session.
> - Each node with `kind` + `name` is a box.
> - Sequence follows `blocks` / `steps` order.
> - `sections` with `repeat` → a subgraph looped that many times.
> - `buyIn` / `buyOut` → a subgraph of their steps.
> - `amrap` / `max` / `reps` → diamond “until duration”.
> - `timed` / `hiit` / `emom` / `tabata` / timed `circuit` → loop work→rest (or each minute).
> - `groups` → parallel branches per station that rotate every `switch`.
> - `run` → box ending on “I'm back”.
> Use the `kind` field as the node stereotype.
