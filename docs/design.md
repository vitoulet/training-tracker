# Training Tracker — training session timer (design)

## Intent
A single HTML file, usable offline on a phone, that guides a training session in real time:
shows the time, what to do now, and switches between exercises automatically.

## Goals
- Load a session from a JSON file via the phone's file picker; remember the last one loaded.
- Run blocks in sequence. Each node has a `kind` that names the training format
  (reps, max, amrap, timed/hiit, emom, tabata, circuit, run, groups, plus nested
  sections / buyIn / buyOut — see `docs/session-format.md`).
- Nested nodes are flattened at load into a linear runnable list with section labels.
- The JSON control flow is explicit enough that a single LLM prompt can turn a session
  into a flowchart (no in-app chart generator).

## Non-goals
- No in-page session editor, no accounts, no history/stats, no server.
- No built-in Mermaid/flowchart renderer.

## Constraints
- One self-contained `.html` file, no external resources. Hosted on GitHub Pages (HTTPS),
  installable to the Android home screen, works offline via a service worker.
- Target: Chrome on Android. Screen kept on with the Wake Lock API.
- Phone-first: big text and buttons, readable at arm's length.

## Approaches considered
1. File picker — **chosen**: works offline on iOS/Android, no setup.
2. Paste JSON — dropped (not needed).
3. Auto-load `session.json` beside the page — blocked by phone browsers on `file://`.

## JSON format
```json
{
  "name": "Tuesday circuit",
  "blocks": [
    { "kind": "reps", "name": "Warm-up", "duration": 600,
      "exercises": [{ "name": "Push-ups", "reps": 15 }, { "name": "Squats", "reps": 20 }] },
    { "kind": "timed", "name": "HIIT", "duration": 900, "work": 40, "rest": 20,
      "exercises": ["Burpees", "Plank", { "run": "400 m" }, "Lunges"] }
  ]
}
```
Durations in seconds. Invalid JSON shows a clear error. Legacy `"type"` is still accepted as `"kind"`.

## Behaviour
- Screen shows: session elapsed time, current block (name, countdown, n/N), current step
  (exercise or rest with its countdown), and what's next.
- Format chrome: AMRAP round counter + Round done; per-exercise ladder rung when set;
  max progression formula (display only); Tabata/EMOM labels; section pass labels.
- Controls: Start/Pause, Skip to next block, Restart; Round done on AMRAP; Start run / I'm back.
- Beeps + vibration on each switch and in the last 3 s of an interval (including Tabata rest).
- Screen kept awake (Wake Lock) while running, where supported.
- Timer driven by wall-clock timestamps, so it stays correct if the phone throttles the page.

## Decided
- **The block clock keeps counting down during a run.** The run's own duration is shown.
  When the block's time is up, the block ends. Top-level `run` ends only on I'm back.
- The page doesn't advance between blocks on its own: when a block ends, you tap to start the next one,
  so you get a breather. (Alternative: chain automatically.)
- No rest between a run and the next exercise; the next work interval starts when you tap "I'm back".
- **Max** shows the +N rule but does not require a tap per series.
