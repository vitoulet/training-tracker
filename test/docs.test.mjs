// Every ```json block in docs/session-format.md must be a session the app can load.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { parseSession } from '../src/engine.js';

const md = readFileSync(new URL('../docs/session-format.md', import.meta.url), 'utf8');
const blocks = [...md.matchAll(/```json\n([\s\S]*?)```/g)].map((m) => m[1]);

test('format page has examples', () => assert.ok(blocks.length >= 10));

blocks.forEach((json, i) => {
  test('format page example ' + (i + 1) + ' loads', () => {
    const r = parseSession(json);
    assert.equal(r.ok, true, r.error);
  });
});

test('format page timed-rounds example duration is 255 s', () => {
  const r = parseSession(blocks.find((b) => b.includes('Exemple timed rounds')));
  assert.equal(r.session.blocks[0].durationMs, 255_000);
});

test('format page tabata default duration is 230 s', () => {
  const r = parseSession(blocks.find((b) => b.includes('Exemple tabata')));
  assert.equal(r.ok, true, r.error);
  assert.equal(r.session.blocks[0].durationMs, 230_000);
  assert.equal(r.session.blocks[0].kind, 'tabata');
  assert.equal(r.session.blocks[0].exercises.length, 8);
});

test('format page sections flatten with repeat', () => {
  const r = parseSession(blocks.find((b) => b.includes('Exemple sections')));
  assert.equal(r.ok, true, r.error);
  // repeat 2 × (amrap + tabata) => 4 runnable blocks
  assert.equal(r.session.blocks.length, 4);
  assert.equal(r.session.blocks[0].kind, 'amrap');
  assert.equal(r.session.blocks[1].kind, 'tabata');
  assert.equal(r.session.blocks[0].section.sectionPass, 1);
  assert.equal(r.session.blocks[2].section.sectionPass, 2);
});

// app/examples, plus the training sessions kept at the repo root (if present).
for (const dir of ['../examples/', '../../sessions/']) {
  const url = new URL(dir, import.meta.url);
  if (!existsSync(url)) continue;
  for (const f of readdirSync(url).filter((f) => f.endsWith('.json'))) {
    test(dir.replace(/^(\.\.\/)+/, '') + f + ' loads', () => {
      const r = parseSession(readFileSync(new URL(f, url), 'utf8'));
      assert.equal(r.ok, true, r.error);
    });
  }
}
