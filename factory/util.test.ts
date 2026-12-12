import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parsePorcelain, statusText, stuckLine, scanSecrets, isSecretFile } from './util.ts';
import type { RunState } from '../shared/types.ts';

// All values below are made up. Never put a real credential in a fixture.
const FAKE_HEX = 'f00dfeed1234abcd5678ef90aa11bb22cc33dd44';
const diff = (file: string, ...lines: string[]) => [`diff --git a/${file} b/${file}`, `+++ b/${file}`, ...lines.map((l) => '+' + l)].join('\n');

test('scanSecrets catches an unquoted .env-style client secret', () => {
  const hits = scanSecrets(diff('config/app.env.txt', `POTATO_CLIENT_SECRET=${FAKE_HEX}`));
  assert.equal(hits.length, 1);
  assert.match(hits[0], /POTATO_CLIENT_SECRET/);
});

test('scanSecrets flags an added .env file but not .env.example placeholders', () => {
  assert.ok(scanSecrets(diff('.env', 'A=1')).some((h) => /secret file added: \.env/.test(h)));
  assert.deepEqual(scanSecrets(diff('.env.example', 'POTATO_CLIENT_SECRET=your-client-secret', 'SESSION_SECRET=change-me-to-a-long-random-string')), []);
});

test('scanSecrets ignores env references and placeholders in code', () => {
  assert.deepEqual(scanSecrets(diff('api/x.ts', 'const clientSecret = process.env.POTATO_CLIENT_SECRET', "token: '<YOUR_TOKEN>'", 'NPM_TOKEN=${NPM_TOKEN}')), []);
});

test('scanSecrets catches quoted credentials and known token formats', () => {
  assert.equal(scanSecrets(diff('src/a.ts', `const clientSecret = '${FAKE_HEX}'`)).length, 1);
  assert.equal(scanSecrets(diff('src/b.ts', 'const k = "ghp_abcdefghijklmnopqrstuvwxyz0123456789"')).length, 1);
  assert.match(scanSecrets(diff('.npmrc', `//registry.example/:_authToken=${FAKE_HEX}`)).join('\n'), /npm registry token/);
});

test('scanSecrets checks test files only for real token formats', () => {
  assert.deepEqual(scanSecrets(diff('src/auth/login.test.ts', `const SECRET = 'v1-secret-${FAKE_HEX}'`)), []);
  assert.equal(scanSecrets(diff('src/auth/login.test.ts', 'const k = "AKIAABCDEFGHIJKLMNOP"')).length, 1);
});

test('isSecretFile', () => {
  for (const f of ['.env', 'a/.env.local', '.env.production', 'certs/server.pem', 'id_rsa']) assert.ok(isSecretFile(f), f);
  for (const f of ['.env.example', '.env.sample', 'src/env.ts', 'README.md']) assert.ok(!isSecretFile(f), f);
});

test('parsePorcelain keeps the first path intact when the first line starts with a space', () => {
  assert.deepEqual(parsePorcelain(' M README.md\n?? src/new.ts\nM  api/a.ts\n'), ['README.md', 'src/new.ts', 'api/a.ts']);
});

test('parsePorcelain unquotes paths and ignores blank lines', () => {
  assert.deepEqual(parsePorcelain('?? "a b.txt"\n\n'), ['a b.txt']);
});

const base = { team: 't', tasks: [{ id: 't1', title: 'one', criteria: [] }], taskIndex: 0, finished: false, station: 'build', tests: { pass: 1, total: 1 }, costUsd: 1, tokens: 2, calls: 3, done: [], stuck: [], stuckOn: '' } as unknown as RunState;

test('stuckLine says nothing when nothing is stuck', () => {
  assert.equal(stuckLine(base), 'nothing');
});

test('stuckLine reports stuck tasks even when stuckOn is empty', () => {
  const s = { ...base, stuck: [{ id: 't3', title: 'x', reason: 'r' }] } as unknown as RunState;
  assert.equal(stuckLine(s), 'stuck tasks: t3');
  assert.match(statusText(s, '4'), /stuck on: +stuck tasks: t3/);
});

test('stuckLine combines the current attempt and stuck tasks', () => {
  const s = { ...base, stuckOn: 'task t4: attempt 2/3', stuck: [{ id: 't3', title: 'x', reason: 'r' }] } as unknown as RunState;
  assert.equal(stuckLine(s), 'task t4: attempt 2/3 · stuck tasks: t3');
});

import { run } from './util.ts';

test('run reports a timeout explicitly instead of as a plain failure', () => {
  const r = run('node -e "setTimeout(()=>{}, 5000)"', process.cwd(), 500);
  assert.equal(r.ok, false);
  assert.match(r.out, /TIMED OUT/);
});

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fullDiff, git } from './util.ts';

test('fullDiff sees staged, unstaged and new files without touching the real staging area', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lf-fulldiff-'));
  try {
    git(['init', '-q'], dir);
    git(['config', 'user.email', 'test@example.com'], dir); git(['config', 'user.name', 'test'], dir);
    fs.writeFileSync(path.join(dir, 'gone.css'), 'a{}\n'); fs.writeFileSync(path.join(dir, 'kept.ts'), 'x\n');
    git(['add', '-A'], dir); git(['commit', '-qm', 'init'], dir);
    git(['rm', '-q', 'gone.css'], dir);
    fs.writeFileSync(path.join(dir, 'kept.ts'), 'y\n'); fs.writeFileSync(path.join(dir, 'new.ts'), 'z\n');
    const before = git(['status', '--porcelain'], dir).out;
    const d = fullDiff(dir);
    assert.match(d, /gone\.css/); assert.match(d, /kept\.ts/); assert.match(d, /new\.ts/);
    assert.equal(git(['status', '--porcelain'], dir).out, before);
    assert.equal(git(['ls-files', 'gone.css'], dir).out, '');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
