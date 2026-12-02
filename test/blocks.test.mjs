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

// ---- reps blocks: rounds + notes ----
test('reps block keeps rounds and notes', () => {
  const s = one({ type: 'reps', duration: 600, rounds: 3, notes: 'Bien gainer', exercises: [{ name: 'A', reps: 10 }] });
  assert.equal(s.blocks[0].rounds, 3);
  assert.equal(s.blocks[0].notes, 'Bien gainer');
  const v = at(startAt(s), t0 + 1000);
  assert.equal(v.rounds, 3);
  assert.equal(v.notes, 'Bien gainer');
});

test('reps block with only notes (no exercises)', () => {
  const s = one({ type: 'reps', duration: 300, notes: 'Étirements libres' });
  assert.deepEqual(s.blocks[0].exercises, []);
});

test('reps block needs exercises or notes', () => {
  assert.match(fail({ type: 'reps', duration: 300 }).error, /exercises/);
});

test('rounds must be a positive integer', () => {
  assert.match(fail({ type: 'reps', duration: 300, rounds: 0, notes: 'x' }).error, /rounds/);
  assert.match(fail({ type: 'reps', duration: 300, rounds: 1.5, notes: 'x' }).error, /rounds/);
});

// ---- timed blocks: rounds ----
test('timed block with rounds computes its duration and skips the last rest', () => {
  const s = one({ type: 'timed', rounds: 2, work: 30, rest: 10, exercises: ['A', 'B'] });
  assert.equal(s.blocks[0].durationMs, 2 * 80_000 - 10_000);
});

test('timed block shows round number and ends after the last round', () => {
  const s = one({ type: 'timed', rounds: 2, work: 30, rest: 10, exercises: ['A', 'B'] });
  const st = startAt(s);
  let v = at(st, t0 + 5_000);
  assert.equal(v.step.round, 1);
  assert.equal(v.step.rounds, 2);
  v = at(st, t0 + 85_000); // A round 2
  assert.equal(v.step.name, 'A');
  assert.equal(v.step.round, 2);
  v = at(st, t0 + 145_000); // B round 2 (120-150), the last exercise
  assert.equal(v.step.name, 'B');
  assert.equal(v.next, null);
  v = at(st, t0 + 150_000);
  assert.equal(v.status, 'finished');
});

test('rounds end the block early when duration is longer', () => {
  const s = one({ type: 'timed', duration: 600, rounds: 1, work: 20, exercises: ['A', 'B'] });
  assert.equal(s.blocks[0].durationMs, 600_000);
  assert.equal(at(startAt(s), t0 + 40_000).status, 'finished');
});

test('duration is required with rounds when the block has a run', () => {
  assert.match(fail({ type: 'timed', rounds: 2, work: 30, exercises: ['A', { run: 'tour' }] }).error, /duration/);
});

test('timed block without duration or rounds is an error', () => {
  assert.match(fail({ type: 'timed', work: 30, exercises: ['A'] }).error, /duration/);
});

test('run as last exercise of the last round ends the block on I am back', () => {
  const s = one({ type: 'timed', duration: 600, rounds: 1, work: 20, exercises: ['A', { run: 'tour' }] });
  let st = startAt(s);
  st = dispatch(st, { type: 'runStart' }, t0 + 25_000);
  st = dispatch(st, { type: 'runBack' }, t0 + 90_000);
  assert.equal(view(st, t0 + 90_000).status, 'finished');
});

// ---- mixed blocks: contiguous reps grouped ----
test('contiguous reps exercises in a timed block become one timed group', () => {
  const s = one({ type: 'timed', duration: 600, work: 30, rest: 15, exercises: [
    'Jumping jacks',
    { name: 'Pompes', reps: 10, time: 30 },
    { name: 'Squats', reps: 15, time: 40 },
    'Planche',
    { name: 'Burpees', reps: 5 },
  ], repsTime: 20 });
  const ex = s.blocks[0].exercises;
  assert.equal(ex.length, 4);
  assert.deepEqual(ex[1], { kind: 'reps', items: [{ name: 'Pompes', reps: 10 }, { name: 'Squats', reps: 15 }], workMs: 70_000, restMs: 15_000 });
  assert.deepEqual(ex[3], { kind: 'reps', items: [{ name: 'Burpees', reps: 5 }], workMs: 20_000, restMs: 15_000 });
});

test('reps exercise in a timed block needs time or repsTime', () => {
  assert.match(fail({ type: 'timed', duration: 60, work: 30, exercises: ['A', { name: 'B', reps: 5 }] }).error, /time/);
});

test('reps group runs as a timed step with its items', () => {
  const s = one({ type: 'timed', duration: 600, work: 30, exercises: ['A', { name: 'Pompes', reps: 10, time: 45 }] });
  const st = startAt(s);
  assert.equal(at(st, t0 + 20_000).next, 'Pompes ×10');
  const v = at(st, t0 + 40_000);
  assert.equal(v.step.kind, 'reps');
  assert.deepEqual(v.step.items, [{ name: 'Pompes', reps: 10 }]);
  assert.equal(v.step.remainingMs, 35_000);
});

// ---- groups blocks ----
const groupsReps = {
  type: 'groups', name: 'Ateliers', duration: 600,
  stations: [
    { name: 'Course', exercises: [{ name: 'Slalom', reps: 2 }, { name: 'Step-up', reps: 8 }] },
    { name: 'Force', exercises: [{ name: 'Pompes', reps: 10 }] },
  ],
};

test('groups block defaults switch to duration / stations and names groups', () => {
  const b = one(groupsReps).blocks[0];
  assert.equal(b.switchMs, 300_000);
  assert.equal(b.mode, 'reps');
  assert.deepEqual(b.groupNames, ['Groupe 1', 'Groupe 2']);
});

test('groups rotate stations at each switch', () => {
  const st = startAt(one(groupsReps));
  let v = at(st, t0 + 10_000);
  assert.equal(v.groups.rotation, 1);
  assert.equal(v.groups.rotationCount, 2);
  assert.equal(v.groups.switchRemainingMs, 290_000);
  assert.deepEqual(v.groups.assignments.map((a) => a.station), ['Course', 'Force']);
  assert.deepEqual(v.groups.assignments.map((a) => a.nextStation), ['Force', 'Course']);
  const c1 = v.changeId;
  v = at(st, t0 + 310_000);
  assert.equal(v.groups.rotation, 2);
  assert.deepEqual(v.groups.assignments.map((a) => a.station), ['Force', 'Course']);
  assert.deepEqual(v.groups.assignments.map((a) => a.nextStation), [null, null]);
  assert.notEqual(v.changeId, c1);
});

test('timed groups share work/rest and show each group its current exercise', () => {
  const st = startAt(one({
    type: 'groups', duration: 480, switch: 240, work: 40, rest: 20,
    groupNames: ['Rouges', 'Bleus'],
    stations: [
      { name: 'Haut', exercises: ['Pompes', 'Dips'] },
      { name: 'Bas', exercises: ['Squats', 'Fentes', 'Chaise'] },
    ],
  }));
  let v = at(st, t0 + 70_000); // interval 2 (60-120), work
  assert.equal(v.groups.phase, 'work');
  assert.equal(v.groups.phaseRemainingMs, 30_000);
  assert.deepEqual(v.groups.assignments.map((a) => a.group), ['Rouges', 'Bleus']);
  assert.deepEqual(v.groups.assignments.map((a) => a.exercise), ['Dips', 'Fentes']);
  v = at(st, t0 + 110_000);
  assert.equal(v.groups.phase, 'rest');
  v = at(st, t0 + 245_000); // after switch: interval restarts
  assert.deepEqual(v.groups.assignments.map((a) => a.station), ['Bas', 'Haut']);
  assert.deepEqual(v.groups.assignments.map((a) => a.exercise), ['Squats', 'Pompes']);
  assert.equal(v.groups.phaseRemainingMs, 35_000);
});

test('groups phase interval is capped by the switch', () => {
  const st = startAt(one({ type: 'groups', duration: 100, switch: 50, work: 40, rest: 20,
    stations: [{ name: 'A', exercises: ['a'] }, { name: 'B', exercises: ['b'] }] }));
  const v = at(st, t0 + 45_000); // rest would end at 60 but switch is at 50
  assert.equal(v.groups.phase, 'rest');
  assert.equal(v.groups.phaseRemainingMs, 5_000);
});

test('groups validation', () => {
  assert.match(fail({ type: 'groups', duration: 60, stations: [{ name: 'A', exercises: ['a'] }] }).error, /2 stations/);
  assert.match(fail({ type: 'groups', duration: 60, work: 20, stations: [
    { name: 'A', exercises: [{ name: 'a', reps: 3 }] }, { name: 'B', exercises: ['b'] }] }).error, /reps/);
  assert.match(fail({ type: 'groups', duration: 60, stations: [
    { name: 'A', exercises: [{ name: 'a', work: 20 }] }, { name: 'B', exercises: ['b'] }] }).error, /work/);
  assert.match(fail({ type: 'groups', duration: 60, switch: 90, stations: [
    { name: 'A', exercises: ['a'] }, { name: 'B', exercises: ['b'] }] }).error, /switch/);
});
