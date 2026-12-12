// The control screen is unbranded and built on Sunset UI. Run: node --test web/ui.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const WEB = path.dirname(fileURLToPath(import.meta.url));
const read = (f: string) => fs.readFileSync(path.join(WEB, f), 'utf8');
const sources = () => [
  'index.html',
  ...fs.readdirSync(path.join(WEB, 'src')).filter((f) => /\.(tsx?|css)$/.test(f)).map((f) => `src/${f}`),
];

test('no Coditas branding in the factory UI (the Sunset package import is the only mention)', () => {
  for (const f of sources()) {
    const text = read(f).replaceAll('@coditas-ai/sunset-ui', '');
    assert.doesNotMatch(text, /coditas/i, `${f} still mentions Coditas`);
  }
});

test('the app root wraps everything in SunsetProvider and loads both Sunset stylesheets once', () => {
  const main = read('src/main.tsx');
  assert.match(main, /<SunsetProvider theme="light">/);
  assert.match(main, /import '@coditas-ai\/sunset-ui\/styles\.css'/);
  assert.match(main, /import '@coditas-ai\/sunset-ui\/base\.css'/);
  assert.doesNotMatch(main, /themes\//, 'never import a Sunset theme file');
});

test('own CSS sets no colours and overrides no Sunset tokens', () => {
  const css = read('src/styles.css');
  assert.doesNotMatch(css, /#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(/i, 'hard-coded colour');
  assert.doesNotMatch(css, /--(sunset|sn)-[\w-]+\s*:/, 'Sunset tokens are read-only');
});

import { loadSaved, save, sprintFilterStillValid } from './src/persist.ts';

const fakeStore = (init: Record<string, string> = {}) => {
  const m = new Map(Object.entries(init));
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), m };
};

test('the selected sprint and the open view are remembered across a reload', () => {
  const s = fakeStore();
  assert.equal(loadSaved(s, 'lf.filter', 'auto'), 'auto', 'nothing saved yet: the default');
  save(s, 'lf.filter', '3');
  assert.equal(loadSaved(s, 'lf.filter', 'auto'), '3', 'a new page load gets the saved choice back');
  save(s, 'lf.view', 'floor');
  assert.equal(loadSaved(s, 'lf.view', 'board', (v) => ['board', 'planning', 'floor'].includes(v)), 'floor');
});

test('a saved value that is not allowed, a missing store and a throwing store all fall back quietly', () => {
  assert.equal(loadSaved(fakeStore({ 'lf.view': 'nonsense' }), 'lf.view', 'board', (v) => ['board', 'planning', 'floor'].includes(v)), 'board');
  assert.equal(loadSaved(undefined, 'k', 'fallback'), 'fallback');
  const broken = { getItem: () => { throw new Error('blocked'); }, setItem: () => { throw new Error('blocked'); } };
  assert.equal(loadSaved(broken, 'k', 'fallback'), 'fallback');
  assert.doesNotThrow(() => save(broken, 'k', 'v'));
  assert.doesNotThrow(() => save(undefined, 'k', 'v'));
});

test('a saved sprint that no longer exists goes back to auto, the other choices stay', () => {
  assert.equal(sprintFilterStillValid('2', [1, 2, 3]), '2');
  assert.equal(sprintFilterStillValid('9', [1, 2, 3]), 'auto');
  for (const f of ['auto', 'all', 'backlog']) assert.equal(sprintFilterStillValid(f, []), f);
});
