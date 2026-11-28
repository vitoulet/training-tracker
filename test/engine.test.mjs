import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseSession, createState, dispatch, tick, view } from '../src/engine.js';

const example = {
  name: 'Tuesday circuit',
  blocks: [
    { type: 'reps', duration: 600,
      exercises: [{ name: 'Push-ups', reps: 15 }, { name: 'Squats', reps: 20 }] },
    { type: 'timed', duration: 900, work: 40, rest: 20,
      exercises: ['Burpees', 'Plank', { run: '400 m' }, 'Lunges'] },
  ],
};
export const exampleText = JSON.stringify(example);

test('parses the spec example', () => {
  const r = parseSession(exampleText);
  assert.equal(r.ok, true);
  assert.equal(r.session.name, 'Tuesday circuit');
  assert.equal(r.session.blocks[0].durationMs, 600_000);
  assert.equal(r.session.blocks[0].name, 'Block 1');
  assert.deepEqual(r.session.blocks[0].exercises[0], { name: 'Push-ups', reps: 15 });
  assert.equal(r.session.blocks[1].workMs, 40_000);
  assert.equal(r.session.blocks[1].restMs, 20_000);
  assert.deepEqual(r.session.blocks[1].exercises[0], { kind: 'exercise', name: 'Burpees', workMs: 40_000, restMs: 20_000 });
  assert.deepEqual(r.session.blocks[1].exercises[2], { kind: 'run', label: '400 m' });
});

test('invalid JSON', () => {
  const r = parseSession('{');
  assert.equal(r.ok, false);
  assert.match(r.error, /JSON/);
});

test('no blocks', () => {
  const r = parseSession('{"blocks":[]}');
  assert.equal(r.ok, false);
  assert.match(r.error, /no blocks/);
});

test('timed block missing work', () => {
  const r = parseSession(JSON.stringify({ blocks: [{ type: 'timed', duration: 60, exercises: ['A'] }] }));
  assert.equal(r.ok, false);
  assert.match(r.error, /Block 1/);
  assert.match(r.error, /work/);
});

test('rest defaults to 0', () => {
  const r = parseSession(JSON.stringify({ blocks: [{ type: 'timed', duration: 60, work: 20, exercises: ['A'] }] }));
  assert.equal(r.ok, true);
  assert.equal(r.session.blocks[0].restMs, 0);
});

test('unknown type', () => {
  const r = parseSession(JSON.stringify({ blocks: [{ type: 'foo', duration: 60, exercises: ['A'] }] }));
  assert.equal(r.ok, false);
  assert.match(r.error, /type/);
});

test('per-exercise work/rest override', () => {
  const r = parseSession(JSON.stringify({ blocks: [{ type: 'timed', duration: 600, work: 30, rest: 10,
    exercises: [{ name: 'A', work: 20 }, { name: 'B', work: 50, rest: 0 }] }] }));
  assert.equal(r.ok, true);
  assert.equal(r.session.blocks[0].exercises[0].workMs, 20_000);
  assert.equal(r.session.blocks[0].exercises[0].restMs, 10_000);
  assert.equal(r.session.blocks[0].exercises[1].restMs, 0);
});

test('block-level work optional when every exercise sets its own', () => {
  const r = parseSession(JSON.stringify({ blocks: [{ type: 'timed', duration: 600,
    exercises: [{ name: 'A', work: 20 }, { run: 'tour' }] }] }));
  assert.equal(r.ok, true);
});

// ---- Timing engine ----
const t0 = 1_000_000;
const session = parseSession(exampleText).session;
const at = (s, ms) => view(tick(s, ms), ms);

function startedBlock1() {
  let s = dispatch(createState(session), { type: 'start' }, t0);
  s = dispatch(s, { type: 'skipBlock' }, t0 + 1000);
  const t1 = t0 + 2000;
  s = dispatch(s, { type: 'start' }, t1);
  return { s, t1 };
}

test('reps block counts down', () => {
  const s = dispatch(createState(session), { type: 'start' }, t0);
  const v = at(s, t0 + 10_000);
  assert.equal(v.status, 'running');
  assert.equal(v.blockType, 'reps');
  assert.equal(v.blockRemainingMs, 590_000);
  assert.equal(v.exercises.length, 2);
  assert.equal(v.step, null);
});

test('reps block ends, start goes to next block', () => {
  let s = dispatch(createState(session), { type: 'start' }, t0);
  s = tick(s, t0 + 600_000);
  let v = view(s, t0 + 600_000);
  assert.equal(v.status, 'blockDone');
  assert.equal(v.blockIndex, 0);
  assert.equal(v.next, 'Block 2');
  s = dispatch(s, { type: 'start' }, t0 + 700_000);
  v = view(s, t0 + 700_000);
  assert.equal(v.blockIndex, 1);
  assert.equal(v.status, 'running');
  assert.equal(v.step.kind, 'work');
  assert.equal(v.step.name, 'Burpees');
  assert.equal(v.step.remainingMs, 40_000);
});

test('timed block alternates work, rest and reaches run', () => {
  const { s, t1 } = startedBlock1();
  let v = at(s, t1 + 45_000);
  assert.equal(v.step.kind, 'rest');
  assert.equal(v.step.remainingMs, 15_000);
  assert.equal(v.next, 'Plank');
  v = at(s, t1 + 65_000);
  assert.equal(v.step.kind, 'work');
  assert.equal(v.step.name, 'Plank');
  v = at(s, t1 + 120_000);
  assert.equal(v.step.kind, 'run');
  assert.equal(v.step.name, '400 m');
  assert.equal(v.step.runStarted, false);
});

test('run start / back, block clock keeps counting', () => {
  let { s, t1 } = startedBlock1();
  s = dispatch(s, { type: 'runStart' }, t1 + 130_000);
  let v = at(s, t1 + 190_000);
  assert.equal(v.step.runStarted, true);
  assert.equal(v.step.runElapsedMs, 60_000);
  assert.equal(v.blockRemainingMs, 900_000 - 190_000);
  s = dispatch(s, { type: 'runBack' }, t1 + 190_000);
  v = view(s, t1 + 190_000);
  assert.equal(v.step.kind, 'work');
  assert.equal(v.step.name, 'Lunges');
  assert.equal(v.step.remainingMs, 40_000);
});

test('catch-up over many intervals in one tick', () => {
  const sess = parseSession(JSON.stringify({ blocks: [{ type: 'timed', duration: 900, work: 40, rest: 20, exercises: ['A', 'B'] }] })).session;
  const s = dispatch(createState(sess), { type: 'start' }, t0);
  const v = at(s, t0 + 310_000); // 5 full 60 s cycles → B (index 5 mod 2), 10 s into work
  assert.equal(v.step.kind, 'work');
  assert.equal(v.step.name, 'B');
  assert.equal(v.step.remainingMs, 30_000);
});

test('pause during run freezes run and block clocks', () => {
  let { s, t1 } = startedBlock1();
  s = dispatch(s, { type: 'runStart' }, t1 + 120_000);
  s = dispatch(s, { type: 'pause' }, t1 + 130_000);
  let v = at(s, t1 + 190_000);
  assert.equal(v.status, 'paused');
  assert.equal(v.step.runElapsedMs, 10_000);
  assert.equal(v.blockRemainingMs, 900_000 - 130_000);
  s = dispatch(s, { type: 'start' }, t1 + 190_000);
  v = at(s, t1 + 195_000);
  assert.equal(v.step.runElapsedMs, 15_000);
  assert.equal(v.blockRemainingMs, 900_000 - 135_000);
});

test('pause excludes time from session elapsed', () => {
  let s = dispatch(createState(session), { type: 'start' }, t0);
  s = dispatch(s, { type: 'pause' }, t0 + 10_000);
  s = dispatch(s, { type: 'start' }, t0 + 70_000);
  assert.equal(at(s, t0 + 80_000).sessionElapsedMs, 20_000);
});

test('block time expires while waiting for run', () => {
  const sess = parseSession(JSON.stringify({ blocks: [{ type: 'timed', duration: 60, work: 40, exercises: ['A', { run: 'tour' }] }] })).session;
  let s = dispatch(createState(sess), { type: 'start' }, t0);
  let v = at(s, t0 + 50_000);
  assert.equal(v.step.kind, 'run');
  s = dispatch(s, { type: 'runStart' }, t0 + 50_000);
  s = tick(s, t0 + 60_000);
  v = view(s, t0 + 60_000);
  assert.equal(v.status, 'finished');
  assert.equal(v.step, null);
});

test('rest 0 chains work steps', () => {
  const sess = parseSession(JSON.stringify({ blocks: [{ type: 'timed', duration: 600, work: 30, exercises: ['A', 'B'] }] })).session;
  const s = dispatch(createState(sess), { type: 'start' }, t0);
  const v = at(s, t0 + 31_000);
  assert.equal(v.step.kind, 'work');
  assert.equal(v.step.name, 'B');
  assert.equal(at(s, t0 + 29_000).next, 'B');
});

test('per-exercise durations are used', () => {
  const sess = parseSession(JSON.stringify({ blocks: [{ type: 'timed', duration: 600, rest: 10,
    exercises: [{ name: 'A', work: 20 }, { name: 'B', work: 50 }] }] })).session;
  const s = dispatch(createState(sess), { type: 'start' }, t0);
  const v = at(s, t0 + 35_000); // A 0-20, rest 20-30, B 30-80
  assert.equal(v.step.name, 'B');
  assert.equal(v.step.remainingMs, 45_000);
});

test('interval remaining is capped by block remaining', () => {
  const sess = parseSession(JSON.stringify({ blocks: [{ type: 'timed', duration: 50, work: 40, rest: 20, exercises: ['A'] }] })).session;
  const s = dispatch(createState(sess), { type: 'start' }, t0);
  assert.equal(at(s, t0 + 45_000).step.remainingMs, 5_000);
});

test('skipBlock ends block; last block finishes; restart resets', () => {
  let s = dispatch(createState(session), { type: 'start' }, t0);
  s = dispatch(s, { type: 'skipBlock' }, t0 + 5_000);
  let v = view(s, t0 + 5_000);
  assert.equal(v.status, 'blockDone');
  assert.equal(v.blockIndex, 0);
  s = dispatch(s, { type: 'start' }, t0 + 6_000);
  assert.equal(view(s, t0 + 6_000).blockIndex, 1);
  s = dispatch(s, { type: 'skipBlock' }, t0 + 7_000);
  v = view(s, t0 + 7_000);
  assert.equal(v.status, 'finished');
  assert.equal(view(s, t0 + 99_000).sessionElapsedMs, 7_000);
  s = dispatch(s, { type: 'restart' }, t0 + 8_000);
  v = view(s, t0 + 8_000);
  assert.equal(v.status, 'ready');
  assert.equal(v.blockIndex, 0);
});

test('changeId increments on step changes only', () => {
  const { s, t1 } = startedBlock1();
  const a = view(tick(s, t1 + 10_000), t1 + 10_000).changeId;
  const b = view(tick(s, t1 + 20_000), t1 + 20_000).changeId;
  const c = view(tick(s, t1 + 41_000), t1 + 41_000).changeId;
  assert.equal(a, b);
  assert.notEqual(b, c);
});

test('dispatch and tick do not mutate input state', () => {
  const s = dispatch(createState(session), { type: 'start' }, t0);
  const copy = JSON.stringify(s);
  tick(s, t0 + 700_000);
  dispatch(s, { type: 'pause' }, t0 + 1);
  assert.equal(JSON.stringify(s), copy);
});

test('view exposes the upcoming block before it starts', () => {
  let s = createState(session);
  assert.equal(view(s, t0).upcoming.name, 'Block 1');
  assert.equal(view(s, t0).upcoming.exercises.length, 2);
  s = dispatch(s, { type: 'start' }, t0);
  assert.equal(view(s, t0 + 1).upcoming, null);
  s = dispatch(s, { type: 'skipBlock' }, t0 + 1000);
  const v = view(s, t0 + 1000);
  assert.equal(v.upcoming.name, 'Block 2');
  assert.equal(v.upcoming.workMs, 40_000);
  assert.equal(v.upcoming.exercises[2].kind, 'run');
  s = dispatch(s, { type: 'start' }, t0 + 2000);
  s = dispatch(s, { type: 'skipBlock' }, t0 + 3000);
  assert.equal(view(s, t0 + 3000).upcoming, null);
});
