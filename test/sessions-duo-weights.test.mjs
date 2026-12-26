// Indoor duo weights / kettlebell sessions: 52 weeks, 30 min, bank wording, shared KB.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { parseSession, createState, dispatch, tick } from '../src/engine.js';

const dir = new URL('../sessions/duo-weights-kettlebell-inside/', import.meta.url);
const files = readdirSync(dir).filter((f) => f.endsWith('.json')).sort();

function norm(s) {
  return s.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/\s*\([^)]*\)\s*/g, ' ').replace(/[^a-z0-9+]+/g, ' ').trim();
}

function bankIndex() {
  const md = readFileSync(new URL('../docs/banque-entrainements.md', import.meta.url), 'utf8');
  const tokens = new Set();
  const rows = [];
  const add = (s) => {
    const n = norm(s);
    if (n) tokens.add(n);
  };
  for (const line of md.split('\n')) {
    if (!line.startsWith('| ') || line.startsWith('| Exercice') || line.startsWith('|---')) continue;
    const name = line.split('|')[1].trim();
    rows.push(norm(name));
    add(name);
    for (const part of name.split(/[/,]/)) add(part);
  }
  return { tokens, rows };
}

function nameFromBank(name, index) {
  const n = norm(name);
  if (index.tokens.has(n)) return true;
  const words = n.split(' ').filter(Boolean);
  return index.rows.some((row) => words.every((w) => row.split(' ').includes(w)));
}

function exerciseNames(node, out = []) {
  if (!node || typeof node !== 'object') return out;
  if (Array.isArray(node.exercises)) {
    for (const e of node.exercises) out.push(typeof e === 'string' ? e : e.name);
  }
  if (Array.isArray(node.stations)) for (const st of node.stations) exerciseNames(st, out);
  if (Array.isArray(node.blocks)) for (const b of node.blocks) exerciseNames(b, out);
  if (Array.isArray(node.steps)) for (const s of node.steps) exerciseNames(s, out);
  return out;
}

function kettlebellOutsideGroups(node, inKbStation = false, out = []) {
  if (!node || typeof node !== 'object') return out;
  if (Array.isArray(node.stations)) {
    for (const st of node.stations) {
      const kb = /kettlebell/i.test(st.name || '');
      kettlebellOutsideGroups(st, kb, out);
    }
  }
  if (Array.isArray(node.exercises)) {
    for (const e of node.exercises) {
      const name = typeof e === 'string' ? e : e.name;
      if (name && /kettlebell/i.test(name) && !inKbStation) out.push(name);
    }
  }
  if (Array.isArray(node.blocks)) for (const b of node.blocks) kettlebellOutsideGroups(b, false, out);
  if (Array.isArray(node.steps)) for (const s of node.steps) kettlebellOutsideGroups(s, false, out);
  return out;
}

function runThrough(session) {
  let s = createState(session);
  let now = 1_000_000;
  s = dispatch(s, { type: 'start' }, now);
  let guard = 0;
  while (s.status !== 'finished' && guard++ < 800) {
    const block = s.session.blocks[s.blockIndex];
    if (s.status === 'blockDone') {
      s = dispatch(s, { type: 'start' }, now);
      continue;
    }
    if (block.type === 'run') {
      s = dispatch(s, { type: 'runStart' }, now);
      now += block.durationMs || 60_000;
      s = dispatch(s, { type: 'runBack' }, now);
      continue;
    }
    now += Math.max(1, block.durationMs);
    s = tick(s, now);
  }
  return s;
}

test('duo-weights folder has 52 weekly sessions', () => {
  assert.equal(files.length, 52);
  assert.deepEqual(files, Array.from({ length: 52 }, (_, i) => 'semaine-' + String(i + 1).padStart(2, '0') + '.json'));
});

test('duo-weights sessions are all different', () => {
  const names = files.map((f) => JSON.parse(readFileSync(new URL(f, dir), 'utf8')).name);
  assert.equal(new Set(names).size, 52);
  const bodies = files.map((f) => readFileSync(new URL(f, dir), 'utf8'));
  assert.equal(new Set(bodies).size, 52);
});

const bank = bankIndex();

for (const f of files) {
  const raw = JSON.parse(readFileSync(new URL(f, dir), 'utf8'));
  const parsed = parseSession(JSON.stringify(raw));

  test(f + ' loads', () => {
    assert.equal(parsed.ok, true, parsed.error);
  });

  test(f + ' lasts 30 min', () => {
    assert.equal(parsed.ok, true, parsed.error);
    const total = parsed.session.blocks.reduce((t, b) => t + (b.durationMs || 0), 0) / 1000;
    assert.equal(total, 30 * 60, f + ' duration ' + total + ' s');
    for (const b of parsed.session.blocks) {
      assert.ok(b.durationMs > 0, f + ' block "' + b.name + '" needs a duration estimate');
    }
  });

  test(f + ' uses banque-entrainements wording', () => {
    for (const name of exerciseNames(raw)) {
      assert.ok(nameFromBank(name, bank), f + ': "' + name + '" is not in banque-entrainements.md');
    }
  });

  test(f + ' shares the single kettlebell', () => {
    const leaked = kettlebellOutsideGroups(raw);
    assert.deepEqual(leaked, [], f + ' kettlebell exercises outside a Kettlebell station: ' + leaked.join(', '));
  });

  test(f + ' uses the kettlebell', () => {
    const names = exerciseNames(raw);
    assert.ok(names.some((name) => name && /kettlebell/i.test(name)), f + ' has no kettlebell exercise');
  });

  test(f + ' can be run to completion', () => {
    assert.equal(parsed.ok, true, parsed.error);
    const end = runThrough(parsed.session);
    assert.equal(end.status, 'finished');
    assert.equal(end.blockIndex, parsed.session.blocks.length - 1);
  });
}
