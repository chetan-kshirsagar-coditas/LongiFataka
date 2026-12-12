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
