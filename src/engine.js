// Moov timing engine — pure, no DOM. Times in ms.

const S = 1000;

function parseSession(text) {
  let raw;
  try { raw = JSON.parse(text); } catch (e) {
    return { ok: false, error: 'Invalid JSON: ' + e.message };
  }
  if (!raw || typeof raw !== 'object') return { ok: false, error: 'Session must be a JSON object' };
  if (!Array.isArray(raw.blocks) || raw.blocks.length === 0) return { ok: false, error: 'Session has no blocks' };
  const blocks = [];
  for (let i = 0; i < raw.blocks.length; i++) {
    const b = raw.blocks[i] || {};
    const label = 'Block ' + (i + 1);
    const fail = (msg) => ({ ok: false, error: label + ': ' + msg });
    const name = typeof b.name === 'string' && b.name.trim() ? b.name : label;
    if (!(typeof b.duration === 'number' && b.duration > 0)) return fail('"duration" must be a positive number of seconds');
    if (!Array.isArray(b.exercises) || b.exercises.length === 0) return fail('"exercises" must be a non-empty list');
    if (b.type === 'reps') {
      const exercises = [];
      for (const e of b.exercises) {
        const ex = typeof e === 'string' ? { name: e } : e;
        if (!ex || typeof ex.name !== 'string') return fail('each exercise needs a "name"');
        const out = { name: ex.name };
        if (ex.reps !== undefined) out.reps = ex.reps;
        exercises.push(out);
      }
      blocks.push({ type: 'reps', name, durationMs: b.duration * S, exercises });
    } else if (b.type === 'timed') {
      const hasWork = typeof b.work === 'number' && b.work > 0;
      if (b.work !== undefined && !hasWork) return fail('"work" must be a positive number of seconds');
      if (b.rest !== undefined && !(typeof b.rest === 'number' && b.rest >= 0)) return fail('"rest" must be 0 or more seconds');
      const workMs = hasWork ? b.work * S : null;
      const restMs = (b.rest || 0) * S;
      const exercises = [];
      for (const e of b.exercises) {
        if (e && typeof e === 'object' && 'run' in e) {
          exercises.push({ kind: 'run', label: String(e.run || 'Run') });
          continue;
        }
        const ex = typeof e === 'string' ? { name: e } : e;
        if (!ex || typeof ex.name !== 'string') return fail('each exercise needs a "name"');
        if (ex.work !== undefined && !(typeof ex.work === 'number' && ex.work > 0)) return fail(`"${ex.name}": "work" must be positive`);
        if (ex.rest !== undefined && !(typeof ex.rest === 'number' && ex.rest >= 0)) return fail(`"${ex.name}": "rest" must be 0 or more`);
        const w = ex.work !== undefined ? ex.work * S : workMs;
        if (w === null) return fail('"work" is required (on the block or on each exercise)');
        exercises.push({ kind: 'exercise', name: ex.name, workMs: w, restMs: ex.rest !== undefined ? ex.rest * S : restMs });
      }
      blocks.push({ type: 'timed', name, durationMs: b.duration * S, workMs, restMs, exercises });
    } else {
      return fail('unknown "type" ' + JSON.stringify(b.type) + ' (use "reps" or "timed")');
    }
  }
  return { ok: true, session: { name: typeof raw.name === 'string' ? raw.name : 'Session', blocks } };
}

// ---- Timing engine ----
// State is a plain object; every function returns a new one.
// blockMs: block-clock ms accumulated up to `anchor` (wall ms) while running.

function createState(session) {
  return {
    session, blockIndex: 0, status: 'ready',
    blockMs: 0, anchor: null,
    step: null, changeId: 0,
    startedAt: null, endedAt: null, pausedAt: null, pausedTotal: 0,
  };
}

function blockClock(s, now) {
  return s.blockMs + (s.status === 'running' && s.anchor !== null ? now - s.anchor : 0);
}

function stepAt(block, exIdx, startMs) {
  const ex = block.exercises[exIdx];
  return ex.kind === 'run'
    ? { kind: 'run', exIdx, startMs, runStartMs: null }
    : { kind: 'work', exIdx, startMs };
}

function nextIdx(block, exIdx) { return (exIdx + 1) % block.exercises.length; }

// Advance timed steps up to block-clock time b.
function advanceSteps(s, b) {
  const block = s.session.blocks[s.blockIndex];
  if (block.type !== 'timed' || !s.step) return s;
  let step = s.step, changes = 0;
  for (;;) {
    if (step.kind === 'run') break;
    const ex = block.exercises[step.exIdx];
    if (step.kind === 'work') {
      const end = step.startMs + ex.workMs;
      if (b < end) break;
      step = ex.restMs > 0 ? { kind: 'rest', exIdx: step.exIdx, startMs: end } : stepAt(block, nextIdx(block, step.exIdx), end);
    } else { // rest
      const end = step.startMs + ex.restMs;
      if (b < end) break;
      step = stepAt(block, nextIdx(block, step.exIdx), end);
    }
    changes++;
  }
  return changes ? { ...s, step, changeId: s.changeId + changes } : s;
}

function endBlock(s, now) {
  const last = s.blockIndex >= s.session.blocks.length - 1;
  const pausedTotal = s.status === 'paused' ? s.pausedTotal + (now - s.pausedAt) : s.pausedTotal;
  return {
    ...s, status: last ? 'finished' : 'blockDone',
    blockMs: s.session.blocks[s.blockIndex].durationMs, anchor: null, step: null,
    changeId: s.changeId + 1, pausedAt: null, pausedTotal,
    endedAt: last ? now : null,
  };
}

function tick(s, now) {
  if (s.status !== 'running') return s;
  const block = s.session.blocks[s.blockIndex];
  const b = blockClock(s, now);
  s = advanceSteps(s, Math.min(b, block.durationMs));
  if (b >= block.durationMs) {
    // end at the exact wall time the block ran out
    return endBlock(s, now - (b - block.durationMs));
  }
  return s;
}

function beginBlock(s, index, now) {
  const block = s.session.blocks[index];
  return {
    ...s, blockIndex: index, status: 'running', blockMs: 0, anchor: now,
    step: block.type === 'timed' ? stepAt(block, 0, 0) : null,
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
      return { ...s, step: stepAt(block, nextIdx(block, s.step.exIdx), blockClock(s, now)), changeId: s.changeId + 1 };
    }
    default:
      return s;
  }
}

function nextLabel(block, exIdx) {
  const ex = block.exercises[nextIdx(block, exIdx)];
  return ex.kind === 'run' ? 'Run: ' + ex.label : ex.name;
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
  let step = null, next = null;
  if (s.step) {
    const ex = block.exercises[s.step.exIdx];
    if (s.step.kind === 'run') {
      step = { kind: 'run', name: ex.label, runStarted: s.step.runStartMs !== null,
        runElapsedMs: s.step.runStartMs !== null ? b - s.step.runStartMs : 0 };
    } else {
      const len = s.step.kind === 'work' ? ex.workMs : ex.restMs;
      step = { kind: s.step.kind, name: s.step.kind === 'work' ? ex.name : 'Rest',
        remainingMs: Math.min(s.step.startMs + len - b, blockRemainingMs), durationMs: len };
    }
    next = nextLabel(block, s.step.exIdx);
  } else if (s.status === 'ready') {
    next = blocks[0].name;
  } else if (s.status === 'blockDone' || (block.type === 'reps' && s.blockIndex < blocks.length - 1)) {
    next = s.blockIndex < blocks.length - 1 ? blocks[s.blockIndex + 1].name : null;
  }
  return {
    status: s.status, sessionElapsedMs,
    blockIndex: s.blockIndex, blockCount: blocks.length,
    blockName: block.name, blockType: block.type,
    blockRemainingMs, blockDurationMs: block.durationMs,
    exercises: block.exercises, step, next, changeId: s.changeId,
    upcoming: s.status === 'ready' ? blocks[0]
      : s.status === 'blockDone' ? blocks[s.blockIndex + 1] : null,
  };
}

export { parseSession, createState, dispatch, tick, view };
