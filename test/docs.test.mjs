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

test('format page example 2c duration is 255 s', () => {
  const r = parseSession(blocks.find((b) => b.includes('Exemple 2c')));
  assert.equal(r.session.blocks[0].durationMs, 255_000);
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
