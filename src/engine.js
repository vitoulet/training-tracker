// Training Tracker timing engine — pure, no DOM. Times in ms. Session format: docs/session-format.md

const S = 1000;

function isPos(v) { return typeof v === 'number' && v > 0; }
function isNonNeg(v) { return typeof v === 'number' && v >= 0; }

function parseSession(text) {
  let raw;
  try { raw = JSON.parse(text); } catch (e) {
    return { ok: false, error: 'Invalid JSON: ' + e.message };
  }
  if (!raw || typeof raw !== 'object') return { ok: false, error: 'Session must be a JSON object' };
  if (!Array.isArray(raw.blocks) || raw.blocks.length === 0) return { ok: false, error: 'Session has no blocks' };
  const blocks = [];
  for (let i = 0; i < raw.blocks.length; i++) {
    const label = 'Block ' + (i + 1);
    const r = expandNode(raw.blocks[i] || {}, label, null);
    if (r.error) return { ok: false, error: label + ': ' + r.error };
    for (const b of r.blocks) blocks.push(b);
  }
  if (blocks.length === 0) return { ok: false, error: 'Session has no runnable blocks' };
  return { ok: true, session: { name: typeof raw.name === 'string' ? raw.name : 'Session', blocks } };
}

function nodeKind(b) {
  if (typeof b.kind === 'string' && b.kind.trim()) return b.kind.trim();
  if (typeof b.type === 'string' && b.type.trim()) return b.type.trim(); // legacy
  return null;
}

function exName(e) {
  const ex = typeof e === 'string' ? { name: e } : e;
  if (!ex || typeof ex !== 'object' || typeof ex.name !== 'string' || !ex.name.trim()) return null;
  return ex;
}

function metaFields(b) {
  const extra = {};
  if (b.notes !== undefined) {
    if (typeof b.notes !== 'string') return { error: '"notes" must be text' };
    if (b.notes) extra.notes = b.notes;
  }
  for (const k of ['equipment', 'partner', 'weatherAlt']) {
    if (b[k] !== undefined) {
      if (typeof b[k] !== 'string') return { error: `"${k}" must be text` };
      if (b[k]) extra[k] = b[k];
    }
  }
  return { extra };
}

function parseLadder(v) {
  if (v === undefined) return { ladder: null };
  if (!Array.isArray(v) || v.length === 0 || !v.every((n) => Number.isInteger(n) && n > 0)) {
    return { error: '"ladder" must be a non-empty list of whole numbers above 0' };
  }
  return { ladder: v };
}

/** Per-exercise ladder: `reps: [5, 10, 15]` or `ladder: [5, 10, 15]`. */
function parseExerciseLadder(ex) {
  if (ex.ladder !== undefined) return parseLadder(ex.ladder);
  if (Array.isArray(ex.reps)) return parseLadder(ex.reps);
  return { ladder: null };
}

/** Expand a node into one or more flat runnable blocks (sections / buyIn / buyOut flatten here). */
function expandNode(b, label, sectionMeta) {
  const kind = nodeKind(b);
  if (!kind) return { error: 'missing "kind" (or legacy "type")' };

  if (kind === 'sections') {
    const list = b.blocks || b.steps;
    if (!Array.isArray(list) || list.length === 0) return { error: '"sections" needs a non-empty "blocks" list' };
    const repeat = b.repeat !== undefined ? b.repeat : 1;
    if (!(Number.isInteger(repeat) && repeat > 0)) return { error: '"repeat" must be a whole number above 0' };
    const name = typeof b.name === 'string' && b.name.trim() ? b.name : label;
    const out = [];
    for (let r = 0; r < repeat; r++) {
      for (let i = 0; i < list.length; i++) {
        const childLabel = name + ' · ' + (list[i].name || ('Part ' + (i + 1)));
        const meta = {
          sectionName: name,
          sectionRepeat: repeat,
          sectionPass: r + 1,
          sectionPart: i + 1,
          sectionPartCount: list.length,
        };
        const res = expandNode(list[i] || {}, childLabel, meta);
        if (res.error) return { error: (list[i] && list[i].name ? list[i].name : 'part ' + (i + 1)) + ': ' + res.error };
        out.push(...res.blocks);
      }
    }
    return { blocks: out };
  }

  if (kind === 'buyIn' || kind === 'buyOut') {
    const list = b.steps || b.blocks;
    if (!Array.isArray(list) || list.length === 0) return { error: `"${kind}" needs a non-empty "steps" list` };
    const name = typeof b.name === 'string' && b.name.trim() ? b.name : (kind === 'buyIn' ? 'Buy-in' : 'Buy-out');
    const out = [];
    for (let i = 0; i < list.length; i++) {
      const step = list[i] || {};
      const normalized = (step.run !== undefined && !nodeKind(step))
        ? { kind: 'run', label: String(step.run || 'Run'), name: step.name }
        : step;
      const childLabel = name + ' · ' + (normalized.name || normalized.label || ('Step ' + (i + 1)));
      const meta = sectionMeta || {
        sectionName: name,
        sectionRepeat: 1,
        sectionPass: 1,
        sectionPart: i + 1,
        sectionPartCount: list.length,
      };
      const res = expandNode(normalized, childLabel, meta);
      if (res.error) return { error: (normalized.name || normalized.label || 'step ' + (i + 1)) + ': ' + res.error };
      out.push(...res.blocks);
    }
    return { blocks: out };
  }

  const parsed = parseRunnable(b, kind, label);
  if (parsed.error) return { error: parsed.error };
  if (sectionMeta) parsed.block.section = sectionMeta;
  return { blocks: [parsed.block] };
}

function parseRunnable(b, kind, label) {
  const name = typeof b.name === 'string' && b.name.trim() ? b.name : label;
  if (b.duration !== undefined && !isPos(b.duration)) return { error: '"duration" must be a positive number of seconds' };
  if (b.rounds !== undefined && !(Number.isInteger(b.rounds) && b.rounds > 0)) return { error: '"rounds" must be a whole number above 0' };
  const m = metaFields(b);
  if (m.error) return { error: m.error };
  const extra = { ...m.extra };
  if (b.rounds !== undefined) extra.rounds = b.rounds;

  // ---- list + clock: reps / max / amrap / circuit(without work) ----
  if (kind === 'reps' || kind === 'max' || kind === 'amrap' || (kind === 'circuit' && b.work === undefined)) {
    if (!isPos(b.duration)) return { error: '"duration" must be a positive number of seconds' };
    const list = b.exercises === undefined ? [] : b.exercises;
    if (!Array.isArray(list)) return { error: '"exercises" must be a list' };
    if (list.length === 0 && !b.notes && kind !== 'amrap') return { error: 'needs "exercises" or "notes"' };
    if (kind === 'amrap' && list.length === 0) return { error: '"amrap" needs "exercises"' };
    const exercises = [];
    for (const e of list) {
      const ex = exName(e);
      if (!ex) return { error: 'each exercise needs a "name"' };
      const out = { name: ex.name };
      const exLad = parseExerciseLadder(ex);
      if (exLad.error) return { error: `"${ex.name}": ${exLad.error}` };
      if (exLad.ladder) out.ladder = exLad.ladder;
      else if (ex.reps !== undefined && !Array.isArray(ex.reps)) out.reps = ex.reps;
      exercises.push(out);
    }
    const block = { type: 'reps', kind, name, durationMs: b.duration * S, exercises, ...extra };
    if (kind === 'max') {
      const start = b.start !== undefined ? b.start : 1;
      const step = b.step !== undefined ? b.step : 1;
      if (!(Number.isInteger(start) && start > 0)) return { error: '"start" must be a whole number above 0' };
      if (!(Number.isInteger(step) && step > 0)) return { error: '"step" must be a whole number above 0' };
      block.start = start;
      block.step = step;
    }
    if (kind === 'amrap') {
      block.amrap = true;
      const lad = parseLadder(b.ladder);
      if (lad.error) return { error: lad.error };
      if (lad.ladder) block.ladder = lad.ladder;
    }
    if (kind === 'circuit') {
      const lad = parseLadder(b.ladder);
      if (lad.error) return { error: lad.error };
      if (lad.ladder) block.ladder = lad.ladder;
    }
    return { block };
  }

  // ---- top-level run ----
  if (kind === 'run') {
    const labelText = b.label !== undefined ? String(b.label)
      : (b.run !== undefined ? String(b.run) : (typeof b.name === 'string' ? b.name : 'Run'));
    if (!String(labelText).trim()) return { error: '"run" needs a "label"' };
    const durationMs = b.duration !== undefined ? b.duration * S : 0;
    return {
      block: {
        type: 'run', kind: 'run',
        name: typeof b.name === 'string' && b.name.trim() ? b.name : labelText,
        label: labelText, durationMs, ...extra,
      },
    };
  }

  // ---- timed family: timed / hiit / emom / tabata / circuit(with work) ----
  if (kind === 'timed' || kind === 'hiit' || kind === 'emom' || kind === 'tabata' || kind === 'circuit') {
    return parseTimedFamily(b, kind, name, extra);
  }

  if (kind === 'groups') {
    return parseGroups(b, name, extra);
  }

  return { error: 'unknown "kind"/"type" ' + JSON.stringify(kind) + ' (use reps, timed, hiit, emom, tabata, amrap, max, circuit, run, groups, sections, buyIn, buyOut)' };
}

function parseTimedFamily(b, kind, name, extra) {
  let work = b.work;
  let rest = b.rest;
  let rounds = b.rounds;
  let exercisesIn = b.exercises;
  let tabataRounds = null;

  if (kind === 'emom') {
    if (work === undefined) work = b.interval !== undefined ? b.interval : 60;
    if (rest === undefined) rest = 0;
  }
  if (kind === 'tabata') {
    if (work === undefined) work = 20;
    if (rest === undefined) rest = 10;
    if (rounds === undefined) rounds = 8;
    tabataRounds = rounds;
  }

  if (!Array.isArray(exercisesIn) || exercisesIn.length === 0) return { error: '"exercises" must be a non-empty list' };
  if (work !== undefined && !isPos(work)) return { error: '"work" must be a positive number of seconds' };
  if (rest !== undefined && !isNonNeg(rest)) return { error: '"rest" must be 0 or more seconds' };
  if (b.repsTime !== undefined && !isPos(b.repsTime)) return { error: '"repsTime" must be a positive number of seconds' };
  if (b.interval !== undefined && !isPos(b.interval)) return { error: '"interval" must be a positive number of seconds' };

  // Tabata: expand N work intervals alternating through the exercise list (classic 8 × 20/10).
  if (kind === 'tabata') {
    if (!(Number.isInteger(rounds) && rounds > 0)) return { error: '"rounds" must be a whole number above 0' };
    const names = [];
    for (const e of exercisesIn) {
      if (e && typeof e === 'object' && 'run' in e) return { error: 'tabata cannot include a run' };
      const ex = exName(e);
      if (!ex) return { error: 'each exercise needs a "name"' };
      if (ex.reps !== undefined) return { error: 'tabata exercises cannot use "reps" (use timed/hiit for mixed)' };
      names.push(ex.name);
    }
    const expanded = [];
    for (let i = 0; i < rounds; i++) expanded.push(names[i % names.length]);
    exercisesIn = expanded;
    rounds = undefined;
    extra = { ...extra };
    delete extra.rounds;
  }

  const workMs = work !== undefined ? work * S : null;
  const restMs = (rest || 0) * S;
  const exercises = [];
  let group = null;
  for (const e of exercisesIn) {
    if (e && typeof e === 'object' && 'run' in e) {
      group = null;
      exercises.push({ kind: 'run', label: String(e.run || 'Run') });
      continue;
    }
    const ex = exName(e);
    if (!ex) return { error: 'each exercise needs a "name"' };
    if (ex.rest !== undefined && !isNonNeg(ex.rest)) return { error: `"${ex.name}": "rest" must be 0 or more` };
    const exRest = ex.rest !== undefined ? ex.rest * S : restMs;
    if (ex.reps !== undefined) {
      if (ex.time !== undefined && !isPos(ex.time)) return { error: `"${ex.name}": "time" must be positive` };
      const t = ex.time !== undefined ? ex.time * S : (b.repsTime ? b.repsTime * S : null);
      if (t === null) return { error: `"${ex.name}" has reps: give it an estimated "time" (or set "repsTime" on the block)` };
      if (!group) { group = { kind: 'reps', items: [], workMs: 0, restMs: exRest }; exercises.push(group); }
      group.items.push({ name: ex.name, reps: ex.reps });
      group.workMs += t;
      group.restMs = exRest;
      continue;
    }
    group = null;
    if (ex.work !== undefined && !isPos(ex.work)) return { error: `"${ex.name}": "work" must be positive` };
    const w = ex.work !== undefined ? ex.work * S : workMs;
    if (w === null) return { error: '"work" is required (on the block or on each exercise)' };
    exercises.push({ kind: 'exercise', name: ex.name, workMs: w, restMs: exRest });
  }

  if (rounds !== undefined) extra.rounds = rounds;

  let durationMs;
  if (b.duration !== undefined) durationMs = b.duration * S;
  else if (rounds !== undefined || kind === 'tabata') {
    if (exercises.some((e) => e.kind === 'run')) return { error: '"duration" is required when the block has a run' };
    const cycle = exercises.reduce((t, e) => t + e.workMs + e.restMs, 0);
    const r = rounds !== undefined ? rounds : 1;
    durationMs = r * cycle - exercises[exercises.length - 1].restMs;
  } else return { error: '"duration" is required (or "rounds" to compute it)' };

  if (kind === 'tabata') {
    // Drop final rest so the set ends on the last work beep; mid-set rests keep remainingMs for cues.
    exercises[exercises.length - 1] = { ...exercises[exercises.length - 1], restMs: 0 };
  }

  const lad = parseLadder(b.ladder);
  if (lad.error) return { error: lad.error };
  const block = { type: 'timed', kind, name, durationMs, workMs, restMs, exercises, ...extra };
  if (lad.ladder) block.ladder = lad.ladder;
  if (kind === 'emom') block.intervalMs = workMs;
  if (tabataRounds !== null) block.tabataRounds = tabataRounds;
  return { block };
}

function parseGroups(b, name, extra) {
  if (!isPos(b.duration)) return { error: '"duration" must be a positive number of seconds' };
  if (!Array.isArray(b.stations) || b.stations.length < 2) return { error: 'needs at least 2 stations in "stations"' };
  const timed = b.work !== undefined;
  if (timed && !isPos(b.work)) return { error: '"work" must be a positive number of seconds' };
  if (b.rest !== undefined && !isNonNeg(b.rest)) return { error: '"rest" must be 0 or more seconds' };
  const n = b.stations.length;
  const switchMs = b.switch !== undefined ? b.switch * S : Math.round(b.duration * S / n);
  if (!isPos(switchMs) || switchMs > b.duration * S) return { error: '"switch" must be positive and not longer than "duration"' };
  const stations = [];
  for (let k = 0; k < n; k++) {
    const st = b.stations[k] || {};
    const sName = typeof st.name === 'string' && st.name.trim() ? st.name : 'Station ' + String.fromCharCode(65 + k);
    if (!Array.isArray(st.exercises) || st.exercises.length === 0) return { error: `station "${sName}" needs "exercises"` };
    const exercises = [];
    for (const e of st.exercises) {
      const ex = exName(e);
      if (!ex) return { error: `station "${sName}": each exercise needs a "name"` };
      if (ex.work !== undefined || ex.rest !== undefined) return { error: `"${ex.name}": "work"/"rest" go on the block so all groups stay in sync` };
      if (timed && ex.reps !== undefined) return { error: `"${ex.name}": no "reps" in a timed groups block (all exercises must be the same type)` };
      const out = { name: ex.name };
      if (!timed && ex.reps !== undefined) out.reps = ex.reps;
      exercises.push(out);
    }
    stations.push({ name: sName, exercises });
  }
  let groupNames = Array.isArray(b.groupNames) ? b.groupNames.map(String) : [];
  for (let k = groupNames.length; k < n; k++) groupNames.push('Groupe ' + (k + 1));
  groupNames = groupNames.slice(0, n);
  return { block: { type: 'groups', kind: 'groups', name, durationMs: b.duration * S, switchMs,
    mode: timed ? 'timed' : 'reps', workMs: timed ? b.work * S : null, restMs: (b.rest || 0) * S,
    stations, groupNames, ...extra } };
}

// ---- Timing engine ----
// State is a plain object; every function returns a new one.
// blockMs: block-clock ms accumulated up to `anchor` (wall ms) while running.

function createState(session) {
  return {
    session, blockIndex: 0, status: 'ready',
    blockMs: 0, anchor: null,
    step: null, groupKey: null, changeId: 0,
    amrapRounds: 0,
    startedAt: null, endedAt: null, pausedAt: null, pausedTotal: 0,
  };
}

function blockClock(s, now) {
  return s.blockMs + (s.status === 'running' && s.anchor !== null ? now - s.anchor : 0);
}

function stepAt(block, exIdx, round, startMs) {
  const ex = block.exercises[exIdx];
  if (ex.kind === 'run') return { kind: 'run', exIdx, round, startMs, runStartMs: null };
  return { kind: ex.kind === 'reps' ? 'reps' : 'work', exIdx, round, startMs };
}

function nextStep(block, step, at) {
  let idx = step.exIdx + 1, round = step.round;
  if (idx >= block.exercises.length) { idx = 0; round++; }
  return stepAt(block, idx, round, at);
}

function isLastOfRounds(block, step) {
  return block.rounds !== undefined && step.round === block.rounds - 1 && step.exIdx === block.exercises.length - 1;
}

// Advance timed steps up to block-clock time b. Returns { s, endB } (endB: block time the rounds ran out).
function advanceSteps(s, b) {
  const block = s.session.blocks[s.blockIndex];
  if (block.type !== 'timed' || !s.step) return { s, endB: null };
  let step = s.step, changes = 0, endB = null;
  for (;;) {
    if (step.kind === 'run') break;
    const ex = block.exercises[step.exIdx];
    if (step.kind === 'rest') {
      const end = step.startMs + ex.restMs;
      if (b < end) break;
      step = nextStep(block, step, end);
    } else { // work or reps
      const end = step.startMs + ex.workMs;
      if (b < end) break;
      if (isLastOfRounds(block, step)) { endB = end; break; }
      // Tabata: finite expanded list — end after the last work interval.
      if (block.kind === 'tabata' && step.exIdx === block.exercises.length - 1) { endB = end; break; }
      step = ex.restMs > 0 ? { kind: 'rest', exIdx: step.exIdx, round: step.round, startMs: end } : nextStep(block, step, end);
    }
    changes++;
  }
  return { s: changes ? { ...s, step, changeId: s.changeId + changes } : s, endB };
}

function groupsAt(block, b) {
  const rot = Math.min(Math.floor(b / block.switchMs), Math.ceil(block.durationMs / block.switchMs) - 1);
  const t = b - rot * block.switchMs;
  const switchEnd = Math.min((rot + 1) * block.switchMs, block.durationMs);
  let k = 0, phase = null, phaseEnd = switchEnd;
  if (block.mode === 'timed') {
    const len = block.workMs + block.restMs;
    k = Math.floor(t / len);
    const inLen = t - k * len;
    phase = inLen < block.workMs ? 'work' : 'rest';
    phaseEnd = Math.min(rot * block.switchMs + k * len + (phase === 'work' ? block.workMs : len), switchEnd);
  }
  return { rot, k, phase, phaseEnd, switchEnd, key: rot + ':' + k + ':' + phase };
}

function endBlock(s, now, blockMs) {
  const block = s.session.blocks[s.blockIndex];
  const last = s.blockIndex >= s.session.blocks.length - 1;
  const pausedTotal = s.status === 'paused' ? s.pausedTotal + (now - s.pausedAt) : s.pausedTotal;
  return {
    ...s, status: last ? 'finished' : 'blockDone',
    blockMs: blockMs !== undefined ? blockMs : (block.durationMs || blockClock(s, now)),
    anchor: null, step: null, groupKey: null, amrapRounds: 0,
    changeId: s.changeId + 1, pausedAt: null, pausedTotal,
    endedAt: last ? now : null,
  };
}

function tick(s, now) {
  if (s.status !== 'running') return s;
  const block = s.session.blocks[s.blockIndex];
  if (block.type === 'run') return s; // ends only on runBack
  const b = blockClock(s, now);
  const cap = Math.min(b, block.durationMs);
  const r = advanceSteps(s, cap);
  s = r.s;
  if (r.endB !== null) return endBlock(s, now - (b - r.endB), r.endB);
  if (b >= block.durationMs) return endBlock(s, now - (b - block.durationMs));
  if (block.type === 'groups') {
    const key = groupsAt(block, cap).key;
    if (key !== s.groupKey) s = { ...s, groupKey: key, changeId: s.changeId + 1 };
  }
  return s;
}

function beginBlock(s, index, now) {
  const block = s.session.blocks[index];
  let step = null;
  if (block.type === 'timed') step = stepAt(block, 0, 0, 0);
  if (block.type === 'run') step = { kind: 'run', exIdx: 0, round: 0, startMs: 0, runStartMs: null };
  return {
    ...s, blockIndex: index, status: 'running', blockMs: 0, anchor: now,
    step,
    groupKey: block.type === 'groups' ? groupsAt(block, 0).key : null,
    amrapRounds: 0,
    changeId: s.changeId + 1,
    startedAt: s.startedAt === null ? now : s.startedAt,
  };
}

function dispatch(s, event, now) {
  s = tick(s, now);
  switch (event.type) {
    case 'start':
      if (s.status === 'ready') return beginBlock(s, 0, now);
      if (s.status === 'blockDone') return beginBlock(s, s.blockIndex + 1, now);
      if (s.status === 'paused') return { ...s, status: 'running', anchor: now, pausedTotal: s.pausedTotal + (now - s.pausedAt), pausedAt: null };
      return s;
    case 'pause':
      if (s.status !== 'running') return s;
      return { ...s, status: 'paused', blockMs: blockClock(s, now), anchor: null, pausedAt: now };
    case 'skipBlock':
      if (s.status !== 'running' && s.status !== 'paused') return s;
      return endBlock(s, now);
    case 'restart':
      return createState(s.session);
    case 'roundDone': {
      const block = s.session.blocks[s.blockIndex];
      if (s.status !== 'running' && s.status !== 'paused') return s;
      if (!block.amrap) return s;
      return { ...s, amrapRounds: s.amrapRounds + 1, changeId: s.changeId + 1 };
    }
    case 'runStart':
      if (s.status !== 'running' || !s.step || s.step.kind !== 'run' || s.step.runStartMs !== null) return s;
      return { ...s, step: { ...s.step, runStartMs: blockClock(s, now) } };
    case 'runBack': {
      if (s.status !== 'running' || !s.step || s.step.kind !== 'run') return s;
      const block = s.session.blocks[s.blockIndex];
      const b = blockClock(s, now);
      if (block.type === 'run') return endBlock(s, now, b);
      if (isLastOfRounds(block, s.step)) return endBlock(s, now, b);
      return { ...s, step: nextStep(block, s.step, b), changeId: s.changeId + 1 };
    }
    default:
      return s;
  }
}

function entryLabel(ex) {
  if (ex.kind === 'run') return 'Run: ' + ex.label;
  if (ex.kind === 'reps') return ex.items.map((i) => i.name + (i.reps !== undefined ? ' ×' + i.reps : '')).join(', ');
  return ex.name;
}

function view(s, now) {
  const blocks = s.session.blocks;
  const block = blocks[s.blockIndex];
  const b = blockClock(s, now);
  let sessionElapsedMs = 0;
  if (s.startedAt !== null) {
    const end = s.endedAt !== null ? s.endedAt : now;
    sessionElapsedMs = end - s.startedAt - s.pausedTotal - (s.pausedAt !== null ? now - s.pausedAt : 0);
  }
  const durationMs = block.durationMs || 0;
  const blockRemainingMs = durationMs > 0 ? Math.max(0, durationMs - b) : 0;
  const nextBlockName = s.blockIndex < blocks.length - 1 ? blocks[s.blockIndex + 1].name : null;
  let step = null, next = null, groups = null;
  if (s.step) {
    const round = s.step.round + 1, rounds = block.rounds !== undefined ? block.rounds : null;
    if (s.step.kind === 'run') {
      const runName = block.type === 'run' ? block.label : block.exercises[s.step.exIdx].label;
      step = { kind: 'run', name: runName, round, rounds, runStarted: s.step.runStartMs !== null,
        runElapsedMs: s.step.runStartMs !== null ? b - s.step.runStartMs : 0 };
      if (block.type === 'run') next = nextBlockName;
      else next = isLastOfRounds(block, s.step) ? null : entryLabel(block.exercises[(s.step.exIdx + 1) % block.exercises.length]);
    } else {
      const ex = block.exercises[s.step.exIdx];
      const len = s.step.kind === 'rest' ? ex.restMs : ex.workMs;
      const rawLeft = s.step.startMs + len - b;
      step = {
        kind: s.step.kind,
        name: s.step.kind === 'rest' ? 'Rest' : entryLabel(ex),
        round, rounds,
        remainingMs: durationMs > 0 ? Math.min(rawLeft, blockRemainingMs) : rawLeft,
        durationMs: len,
      };
      if (s.step.kind === 'reps') step.items = ex.items;
      if (block.kind === 'tabata') {
        step.tabataIndex = s.step.exIdx + 1;
        step.tabataTotal = block.exercises.length;
      }
      if (block.kind === 'tabata' && s.step.exIdx >= block.exercises.length - 1 && s.step.kind !== 'rest') {
        next = null;
      } else {
        next = isLastOfRounds(block, s.step) ? null : entryLabel(block.exercises[(s.step.exIdx + 1) % block.exercises.length]);
      }
    }
  } else if (s.status === 'ready') {
    next = blocks[0].name;
  } else if (s.status !== 'finished') {
    next = nextBlockName;
  }
  if (block.type === 'groups' && (s.status === 'running' || s.status === 'paused')) {
    const g = groupsAt(block, Math.min(b, block.durationMs));
    const n = block.stations.length, rotationCount = Math.ceil(block.durationMs / block.switchMs);
    groups = {
      mode: block.mode, rotation: g.rot + 1, rotationCount,
      switchRemainingMs: Math.max(0, g.switchEnd - b),
      phase: g.phase, phaseRemainingMs: g.phase ? Math.max(0, g.phaseEnd - b) : null,
      assignments: block.groupNames.map((group, i) => {
        const st = block.stations[(i + g.rot) % n];
        return {
          group, station: st.name, exercises: st.exercises,
          exercise: block.mode === 'timed' ? st.exercises[g.k % st.exercises.length].name : null,
          nextStation: g.rot + 1 < rotationCount ? block.stations[(i + g.rot + 1) % n].name : null,
        };
      }),
    };
  }

  let amrap = null;
  if (block.amrap && (s.status === 'running' || s.status === 'paused')) {
    const roundsDone = s.amrapRounds || 0;
    let ladderReps = null;
    if (block.ladder && block.ladder.length) {
      ladderReps = roundsDone < block.ladder.length ? block.ladder[roundsDone] : block.ladder[block.ladder.length - 1];
    }
    const exerciseReps = (block.exercises || []).map((ex) => {
      if (ex.ladder && ex.ladder.length) {
        return roundsDone < ex.ladder.length ? ex.ladder[roundsDone] : ex.ladder[ex.ladder.length - 1];
      }
      if (ladderReps != null) return ladderReps;
      return ex.reps !== undefined ? ex.reps : null;
    });
    amrap = { rounds: roundsDone, ladderReps, ladder: block.ladder || null, exerciseReps };
  }

  let maxInfo = null;
  if (block.kind === 'max') maxInfo = { start: block.start, step: block.step };

  return {
    status: s.status, sessionElapsedMs,
    blockIndex: s.blockIndex, blockCount: blocks.length,
    blockName: block.name, blockType: block.type, blockKind: block.kind || block.type,
    blockRemainingMs, blockDurationMs: durationMs,
    exercises: block.exercises || [], rounds: block.rounds !== undefined ? block.rounds : null,
    notes: block.notes || null,
    equipment: block.equipment || null,
    partner: block.partner || null,
    weatherAlt: block.weatherAlt || null,
    section: block.section || null,
    step, groups, amrap, maxInfo, next, changeId: s.changeId,
    upcoming: s.status === 'ready' ? blocks[0]
      : s.status === 'blockDone' ? blocks[s.blockIndex + 1] : null,
  };
}

export { parseSession, createState, dispatch, tick, view };
