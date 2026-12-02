# Moov — training session timer (design)

## Intent
A single HTML file, usable offline on a phone, that guides a training session in real time:
shows the time, what to do now, and switches between exercises automatically.

## Goals
- Load a session from a JSON file via the phone's file picker; remember the last one loaded.
- Run blocks in sequence, each with a fixed duration.
- **Reps blocks:** show the list of exercises with rep counts and the block countdown. No per-exercise tracking.
- **Timed blocks:** cycle work / rest intervals through the exercise list until the block time is up.
- **Run steps** inside timed blocks: "Start run" → "I'm back" → timed exercises resume.

## Non-goals
- No in-page session editor, no accounts, no history/stats, no server.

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
    { "type": "reps", "name": "Warm-up", "duration": 600,
      "exercises": [{ "name": "Push-ups", "reps": 15 }, { "name": "Squats", "reps": 20 }] },
    { "type": "timed", "name": "HIIT", "duration": 900, "work": 40, "rest": 20,
      "exercises": ["Burpees", "Plank", { "run": "400 m" }, "Lunges"] }
  ]
}
```
Durations in seconds. Invalid JSON shows a clear error.

## Behaviour
- Screen shows: session elapsed time, current block (name, countdown, n/N), current step
  (exercise or rest with its countdown), and what's next.
- Controls: Start/Pause, Skip to next block, Restart.
- Beeps + vibration on each switch and in the last 3 s of an interval.
- Screen kept awake (Wake Lock) while running, where supported.
- Timer driven by wall-clock timestamps, so it stays correct if the phone throttles the page.

## Decided
- **The block clock keeps counting down during a run.** The run's own duration is shown.
  When the block's time is up, the block ends.

## Builder's calls (correct me)
- The page doesn't advance between blocks on its own: when a block ends, you tap to start the next one,
  so you get a breather. (Alternative: chain automatically.)
- No rest between a run and the next exercise; the next work interval starts when you tap "I'm back".
