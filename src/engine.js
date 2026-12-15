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
    const r = parseBlock(raw.blocks[i] || {}, label);
    if (r.error) return { ok: false, error: label + ': ' + r.error };
    blocks.push(r.block);
  }
  return { ok: true, session: { name: typeof raw.name === 'string' ? raw.name : 'Session', blocks } };
}

function exName(e) {
  const ex = typeof e === 'string' ? { name: e } : e;
  if (!ex || typeof ex !== 'object' || typeof ex.name !== 'string' || !ex.name.trim()) return null;
  return ex;
}

function parseBlock(b, label) {
  const name = typeof b.name === 'string' && b.name.trim() ? b.name : label;
  if (b.duration !== undefined && !isPos(b.duration)) return { error: '"duration" must be a positive number of seconds' };
  if (b.rounds !== undefined && !(Number.isInteger(b.rounds) && b.rounds > 0)) return { error: '"rounds" must be a whole number above 0' };
  if (b.notes !== undefined && typeof b.notes !== 'string') return { error: '"notes" must be text' };
  const extra = {};
  if (b.rounds !== undefined) extra.rounds = b.rounds;
  if (b.notes) extra.notes = b.notes;

  if (b.type === 'reps') {
    if (!isPos(b.duration)) return { error: '"duration" must be a positive number of seconds' };
    const list = b.exercises === undefined ? [] : b.exercises;
    if (!Array.isArray(list)) return { error: '"exercises" must be a list' };
    if (list.length === 0 && !b.notes) return { error: 'needs "exercises" or "notes"' };
    const exercises = [];
    for (const e of list) {
      const ex = exName(e);
      if (!ex) return { error: 'each exercise needs a "name"' };
      const out = { name: ex.name };
      if (ex.reps !== undefined) out.reps = ex.reps;
      exercises.push(out);
    }
    return { block: { type: 'reps', name, durationMs: b.duration * S, exercises, ...extra } };
  }

  if (b.type === 'timed') {
    if (!Array.isArray(b.exercises) || b.exercises.length === 0) return { error: '"exercises" must be a non-empty list' };
    if (b.work !== undefined && !isPos(b.work)) return { error: '"work" must be a positive number of seconds' };
    if (b.rest !== undefined && !isNonNeg(b.rest)) return { error: '"rest" must be 0 or more seconds' };
    if (b.repsTime !== undefined && !isPos(b.repsTime)) return { error: '"repsTime" must be a positive number of seconds' };
    const workMs = b.work !== undefined ? b.work * S : null;
    const restMs = (b.rest || 0) * S;
    const exercises = [];
    let group = null; // current run of contiguous reps exercises
    for (const e of b.exercises) {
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
    let durationMs;
    if (b.duration !== undefined) durationMs = b.duration * S;
    else if (b.rounds !== undefined) {
      if (exercises.some((e) => e.kind === 'run')) return { error: '"duration" is required when the block has a run' };
      const cycle = exercises.reduce((t, e) => t + e.workMs + e.restMs, 0);
      durationMs = b.rounds * cycle - exercises[exercises.length - 1].restMs;
    } else return { error: '"duration" is required (or "rounds" to compute it)' };
    return { block: { type: 'timed', name, durationMs, workMs, restMs, exercises, ...extra } };
  }

  if (b.type === 'groups') {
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
    return { block: { type: 'groups', name, durationMs: b.duration * S, switchMs,
      mode: timed ? 'timed' : 'reps', workMs: timed ? b.work * S : null, restMs: (b.rest || 0) * S,
      stations, groupNames, ...extra } };
  }

  return { error: 'unknown "type" ' + JSON.stringify(b.type) + ' (use "reps", "timed" or "groups")' };
}

// ---- Timing engine ----
// State is a plain object; every function returns a new one.
// blockMs: block-clock ms accumulated up to `anchor` (wall ms) while running.

function createState(session) {
  return {
    session, blockIndex: 0, status: 'ready',
    blockMs: 0, anchor: null,
    step: null, groupKey: null, changeId: 0,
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
    blockMs: blockMs !== undefined ? blockMs : block.durationMs, anchor: null, step: null, groupKey: null,
    changeId: s.changeId + 1, pausedAt: null, pausedTotal,
    endedAt: last ? now : null,
  };
}

function tick(s, now) {
  if (s.status !== 'running') return s;
  const block = s.session.blocks[s.blockIndex];
  const b = blockClock(s, now);
  const cap = Math.min(b, block.durationMs);
  const r = advanceSteps(s, cap);
  s = r.s;
  // end at the exact wall time the block ran out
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
  return {
    ...s, blockIndex: index, status: 'running', blockMs: 0, anchor: now,
    step: block.type === 'timed' ? stepAt(block, 0, 0, 0) : null,
    groupKey: block.type === 'groups' ? groupsAt(block, 0).key : null,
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
    case 'runStart':
      if (s.status !== 'running' || !s.step || s.step.kind !== 'run' || s.step.runStartMs !== null) return s;
      return { ...s, step: { ...s.step, runStartMs: blockClock(s, now) } };
    case 'runBack': {
      if (s.status !== 'running' || !s.step || s.step.kind !== 'run') return s;
      const block = s.session.blocks[s.blockIndex];
      const b = blockClock(s, now);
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
  const blockRemainingMs = Math.max(0, block.durationMs - b);
  const nextBlockName = s.blockIndex < blocks.length - 1 ? blocks[s.blockIndex + 1].name : null;
  let step = null, next = null, groups = null;
  if (s.step) {
    const ex = block.exercises[s.step.exIdx];
    const round = s.step.round + 1, rounds = block.rounds !== undefined ? block.rounds : null;
    if (s.step.kind === 'run') {
      step = { kind: 'run', name: ex.label, round, rounds, runStarted: s.step.runStartMs !== null,
        runElapsedMs: s.step.runStartMs !== null ? b - s.step.runStartMs : 0 };
    } else {
      const len = s.step.kind === 'rest' ? ex.restMs : ex.workMs;
      step = { kind: s.step.kind, name: s.step.kind === 'rest' ? 'Rest' : entryLabel(ex), round, rounds,
        remainingMs: Math.min(s.step.startMs + len - b, blockRemainingMs), durationMs: len };
      if (s.step.kind === 'reps') step.items = ex.items;
    }
    next = isLastOfRounds(block, s.step) ? null : entryLabel(block.exercises[(s.step.exIdx + 1) % block.exercises.length]);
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
  return {
    status: s.status, sessionElapsedMs,
    blockIndex: s.blockIndex, blockCount: blocks.length,
    blockName: block.name, blockType: block.type,
    blockRemainingMs, blockDurationMs: block.durationMs,
    exercises: block.exercises, rounds: block.rounds !== undefined ? block.rounds : null,
    notes: block.notes || null,
    step, groups, next, changeId: s.changeId,
    upcoming: s.status === 'ready' ? blocks[0]
      : s.status === 'blockDone' ? blocks[s.blockIndex + 1] : null,
  };
}

export { parseSession, createState, dispatch, tick, view };
