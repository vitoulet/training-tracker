import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseSession, createState, dispatch, tick, view } from '../src/engine.js';

const t0 = 1_000_000;
const one = (block) => {
  const r = parseSession(JSON.stringify({ blocks: [block] }));
  assert.equal(r.ok, true, r.error);
  return r.session;
};
const fail = (block) => parseSession(JSON.stringify({ blocks: [block] }));
const startAt = (sess) => dispatch(createState(sess), { type: 'start' }, t0);
const at = (s, ms) => view(tick(s, ms), ms);

test('kind is preferred; legacy type still works', () => {
  const a = one({ kind: 'reps', duration: 60, exercises: ['A'] });
  assert.equal(a.blocks[0].kind, 'reps');
  assert.equal(a.blocks[0].type, 'reps');
  const b = one({ type: 'reps', duration: 60, exercises: ['A'] });
  assert.equal(b.blocks[0].kind, 'reps');
});

test('max stores start/step for display and runs like reps', () => {
  const s = one({ kind: 'max', duration: 120, start: 2, step: 3, exercises: [{ name: 'Burpees' }] });
  assert.equal(s.blocks[0].kind, 'max');
  assert.equal(s.blocks[0].start, 2);
  assert.equal(s.blocks[0].step, 3);
  const v = at(startAt(s), t0 + 5_000);
  assert.equal(v.blockType, 'reps');
  assert.deepEqual(v.maxInfo, { start: 2, step: 3 });
  assert.equal(v.blockRemainingMs, 115_000);
  // no setDone event — roundDone is ignored for max
  const st = dispatch(startAt(s), { type: 'roundDone' }, t0 + 5_000);
  assert.equal(st.amrapRounds, 0);
});

test('amrap increments rounds on roundDone and exposes ladder rung', () => {
  const s = one({ kind: 'amrap', duration: 300, ladder: [5, 10, 15], exercises: ['A', 'B'] });
  let st = startAt(s);
  let v = at(st, t0 + 1_000);
  assert.equal(v.amrap.rounds, 0);
  assert.equal(v.amrap.ladderReps, 5);
  st = dispatch(st, { type: 'roundDone' }, t0 + 2_000);
  v = view(st, t0 + 2_000);
  assert.equal(v.amrap.rounds, 1);
  assert.equal(v.amrap.ladderReps, 10);
  st = dispatch(st, { type: 'roundDone' }, t0 + 3_000);
  st = dispatch(st, { type: 'roundDone' }, t0 + 4_000);
  v = view(st, t0 + 4_000);
  assert.equal(v.amrap.rounds, 3);
  assert.equal(v.amrap.ladderReps, 15); // past end → last rung
});

test('emom defaults to 60s work and 0 rest', () => {
  const s = one({ kind: 'emom', duration: 180, exercises: ['Complex'] });
  assert.equal(s.blocks[0].kind, 'emom');
  assert.equal(s.blocks[0].workMs, 60_000);
  assert.equal(s.blocks[0].restMs, 0);
  const st = startAt(s);
  assert.equal(at(st, t0 + 10_000).step.kind, 'work');
  assert.equal(at(st, t0 + 65_000).step.kind, 'work'); // next minute, no rest
  assert.equal(at(st, t0 + 65_000).step.remainingMs, 55_000);
});

test('tabata expands rounds, drops last rest, and ends after last work', () => {
  const s = one({ kind: 'tabata', exercises: ['A', 'B'] });
  const b = s.blocks[0];
  assert.equal(b.kind, 'tabata');
  assert.equal(b.exercises.length, 8);
  assert.equal(b.exercises[0].name, 'A');
  assert.equal(b.exercises[1].name, 'B');
  assert.equal(b.exercises[7].name, 'B');
  assert.equal(b.exercises[7].restMs, 0);
  assert.equal(b.exercises[0].restMs, 10_000);
  assert.equal(b.durationMs, 230_000); // 8×30 − 10
  const st = startAt(s);
  // Last 3s of work (work 0-20): remainingMs present for cues
  let v = at(st, t0 + 17_000);
  assert.equal(v.step.kind, 'work');
  assert.equal(v.step.remainingMs, 3_000);
  assert.equal(v.step.durationMs, 20_000);
  assert.ok(v.step.durationMs >= 3000); // cues() last-3s path applies
  // Last 3s of rest of interval 1 (work 0-20, rest 20-30)
  v = at(st, t0 + 27_000);
  assert.equal(v.step.kind, 'rest');
  assert.equal(v.step.remainingMs, 3_000);
  assert.equal(v.step.durationMs, 10_000);
  assert.ok(v.step.durationMs >= 3000);
  // Last work ends the block
  v = at(st, t0 + 230_000);
  assert.equal(v.status, 'finished');
});

test('tabata custom rounds and work/rest', () => {
  const s = one({ kind: 'tabata', rounds: 4, work: 15, rest: 5, exercises: ['X'] });
  assert.equal(s.blocks[0].exercises.length, 4);
  assert.equal(s.blocks[0].durationMs, 4 * 20_000 - 5_000);
});

test('sections flatten with repeat and section metadata', () => {
  const s = one({
    kind: 'sections', name: 'Corps', repeat: 2,
    blocks: [
      { kind: 'reps', name: 'A', duration: 60, exercises: ['a'] },
      { kind: 'reps', name: 'B', duration: 60, notes: 'x' },
    ],
  });
  assert.equal(s.blocks.length, 4);
  assert.equal(s.blocks[0].name, 'A');
  assert.equal(s.blocks[1].name, 'B');
  assert.equal(s.blocks[2].section.sectionPass, 2);
  assert.equal(s.blocks[2].section.sectionName, 'Corps');
});

test('amrap per-exercise ladder uses current round rung', () => {
  const s = one({
    kind: 'amrap', duration: 300,
    exercises: [
      { name: 'Burpees', reps: [5, 10, 15] },
      { name: 'Squats', ladder: [10, 20, 30] },
    ],
  });
  assert.deepEqual(s.blocks[0].exercises[0].ladder, [5, 10, 15]);
  assert.deepEqual(s.blocks[0].exercises[1].ladder, [10, 20, 30]);
  let st = startAt(s);
  let v = at(st, t0 + 1_000);
  assert.deepEqual(v.amrap.exerciseReps, [5, 10]);
  st = dispatch(st, { type: 'roundDone' }, t0 + 2_000);
  v = view(st, t0 + 2_000);
  assert.deepEqual(v.amrap.exerciseReps, [10, 20]);
});

test('buyIn flattens run + child block', () => {
  const s = one({
    kind: 'buyIn', name: 'Buy-in',
    steps: [
      { run: 'To the hill' },
      { kind: 'reps', name: 'Montées', duration: 120, exercises: [{ name: 'Hill', reps: 3 }] },
    ],
  });
  assert.equal(s.blocks.length, 2);
  assert.equal(s.blocks[0].type, 'run');
  assert.equal(s.blocks[0].label, 'To the hill');
  assert.equal(s.blocks[1].kind, 'reps');
});

test('buyOut flattens its steps', () => {
  const s = one({
    kind: 'buyOut', name: 'Buy-out',
    steps: [{ kind: 'run', label: 'Return run' }],
  });
  assert.equal(s.blocks.length, 1);
  assert.equal(s.blocks[0].type, 'run');
  assert.equal(s.blocks[0].label, 'Return run');
  assert.equal(s.blocks[0].section.sectionName, 'Buy-out');
});

test('top-level run ends on I am back', () => {
  const s = one({ kind: 'run', label: 'Park lap' });
  let st = startAt(s);
  let v = at(st, t0 + 5_000);
  assert.equal(v.step.kind, 'run');
  assert.equal(v.step.runStarted, false);
  assert.equal(v.status, 'running');
  st = dispatch(st, { type: 'runStart' }, t0 + 5_000);
  st = dispatch(st, { type: 'runBack' }, t0 + 90_000);
  assert.equal(view(st, t0 + 90_000).status, 'finished');
});

test('circuit without work is reps; with work is timed', () => {
  const a = one({ kind: 'circuit', duration: 300, rounds: 3, exercises: [{ name: 'A', reps: 10 }] });
  assert.equal(a.blocks[0].type, 'reps');
  const b = one({ kind: 'circuit', duration: 300, work: 30, rest: 10, exercises: ['A', 'B'] });
  assert.equal(b.blocks[0].type, 'timed');
  assert.equal(b.blocks[0].kind, 'circuit');
});

test('hiit is an alias of timed family', () => {
  const s = one({ kind: 'hiit', duration: 120, work: 20, rest: 10, exercises: ['A'] });
  assert.equal(s.blocks[0].type, 'timed');
  assert.equal(s.blocks[0].kind, 'hiit');
});

test('metadata fields are kept', () => {
  const s = one({
    kind: 'reps', duration: 60, exercises: ['A'],
    equipment: 'élastique', partner: 'duo', weatherAlt: 'sans saut',
  });
  assert.equal(s.blocks[0].equipment, 'élastique');
  const v = at(startAt(s), t0 + 1);
  assert.equal(v.equipment, 'élastique');
  assert.equal(v.partner, 'duo');
  assert.equal(v.weatherAlt, 'sans saut');
});

test('invalid ladder / max / amrap', () => {
  assert.match(fail({ kind: 'amrap', duration: 60, ladder: [5, 0], exercises: ['A'] }).error, /ladder/);
  assert.match(fail({ kind: 'max', duration: 60, start: 0, exercises: ['A'] }).error, /start/);
  assert.match(fail({ kind: 'amrap', duration: 60 }).error, /exercises/);
  assert.match(fail({ kind: 'sections', blocks: [] }).error, /blocks/);
  assert.match(fail({ kind: 'buyIn', steps: [] }).error, /steps/);
});
