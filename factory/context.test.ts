import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { filePack, fitText, parseRuleFile, pathsIn, promptBudgetChars, reviewDiff, rulesFor, share } from './context.ts';
import { DEFAULT_MAX_TURNS, maxTurnsFor } from './llm.ts';
import * as R from './roles.ts';
import type { FactoryConfig, Task } from '../shared/types.ts';

const cfg = (backend: 'claude-cli' | 'opencode', extra: Partial<FactoryConfig> = {}) =>
  ({ team: 't', backend, retries: 1, timeoutMs: 1, statusEveryMs: 1, 'claude-cli': {}, opencode: { chain: [] }, ...extra }) as FactoryConfig;

test('prompt budget follows the backend context window and can be overridden', () => {
  assert.equal(promptBudgetChars(cfg('claude-cli')), 320000);
  assert.equal(promptBudgetChars(cfg('opencode')), 51200);
  assert.equal(promptBudgetChars(cfg('opencode', { contextTokens: { opencode: 128000 } })), 204800);
  assert.ok(share(cfg('opencode'), 'diff') < share(cfg('claude-cli'), 'diff'));
});

test('fitText keeps short text and marks what it cut', () => {
  assert.equal(fitText('abc', 10), 'abc');
  const cut = fitText('x'.repeat(500), 200, 'diff');
  assert.ok(cut.length <= 260);
  assert.match(cut, /diff cut: \d+ more characters not shown/);
});

test('rulesFor includes always-on rules and only the keyword rules that match', () => {
  const files = [
    parseRuleFile('AGENTS.md', 'Every change has tests.'),
    parseRuleFile('rules/potato.md', '# Potato\nApplies when: login, auth\nUse PKCE.'),
    parseRuleFile('rules/sunset.md', '# Sunset\nApplies when: ui, button\nNo className.'),
    parseRuleFile('rules/vercel.md', '# Vercel\nApplies when: api/, vercel\n.js imports.'),
  ];
  const ui = rulesFor(files, 'Add a Login button to the header');
  assert.match(ui, /Every change has tests/);
  assert.match(ui, /Use PKCE/);
  assert.match(ui, /No className/);
  assert.doesNotMatch(ui, /\.js imports/);
  assert.match(rulesFor(files, 'export handler from api/auth/me.ts'), /\.js imports/);
  assert.doesNotMatch(rulesFor(files, 'refactor the builder'), /No className/); // "ui" must be a whole word, not part of "builder"
});

test('pathsIn finds file paths in contracts and criteria, but not URLs or node_modules', () => {
  const text = 'api/_lib/config.ts exports loadConfig. Tests in `src/auth/login.test.ts`. See https://x.org/a.json and node_modules/x/y.js. ./vite.config.ts';
  assert.deepEqual(pathsIn(text).sort(), ['api/_lib/config.ts', 'src/auth/login.test.ts', 'vite.config.ts']);
});

function repo(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lf-context-'));
  spawnSync('git', ['init', '-q'], { cwd: dir });
  spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', 'init'], { cwd: dir });
  return dir;
}

test('filePack shows small files whole, lists missing ones and stops at the budget', () => {
  const dir = repo();
  fs.mkdirSync(path.join(dir, 'src'));
  fs.writeFileSync(path.join(dir, 'src/a.ts'), 'export const a = 1');
  fs.writeFileSync(path.join(dir, 'src/big.ts'), 'x'.repeat(5000));
  const pack = filePack(dir, ['src/a.ts', 'src/big.ts', 'src/new.ts'], 1000);
  assert.match(pack, /--- src\/a\.ts\nexport const a = 1/);
  assert.match(pack, /Not created yet: src\/new\.ts/);
  assert.match(pack, /Too large to include, read them yourself if needed: src\/big\.ts/);
});

test('reviewDiff leaves lockfiles and build output out of the diff, with a one-line summary', () => {
  const dir = repo();
  fs.writeFileSync(path.join(dir, 'app.ts'), 'export const x = 1\n');
  fs.writeFileSync(path.join(dir, 'package-lock.json'), '{\n"a": 1,\n"b": 2\n}\n');
  fs.mkdirSync(path.join(dir, 'dist'));
  fs.writeFileSync(path.join(dir, 'dist/out.js'), 'minified\n');
  spawnSync('git', ['add', '-A'], { cwd: dir });
  const d = reviewDiff(dir, 100000);
  assert.match(d, /Generated files changed \(not shown\): .*package-lock\.json: \+4 -0/);
  assert.match(d, /\+export const x = 1/);
  assert.doesNotMatch(d, /"a": 1/);
  assert.doesNotMatch(d, /minified/);
});

test('turn caps have per-role defaults and can be overridden', () => {
  assert.equal(maxTurnsFor(cfg('claude-cli'), 'reviewer'), DEFAULT_MAX_TURNS.reviewer);
  assert.equal(maxTurnsFor(cfg('claude-cli', { maxTurns: { builder: 10 } }), 'builder'), 10);
});

const task: Task = { id: 't1', title: 'x', criteria: ['y'] };

test('builder prompt carries the file pack and targets only its own tests', () => {
  const p = R.builderPrompt(task, 'map', { test: 'npm test' }, '', 'RULES', { files: '--- src/a.ts\nexport const a = 1', taskTests: ['src/a.test.ts'] });
  assert.match(p, /FILES FOR THIS TASK[\s\S]*export const a = 1/);
  assert.match(p, /run ONLY this task's tests \(src\/a\.test\.ts\)/);
  assert.match(p, /Do NOT run the full test suite/);
});

test('builder retry prompt is short and carries the failure', () => {
  const p = R.builderRetryPrompt('Gate "tests" failed: boom', { taskTests: ['src/a.test.ts'] });
  assert.match(p, /FAILED[\s\S]*boom/);
  assert.ok(p.length < 1500);
});

test('reviewer is told the gates passed and not to run anything', () => {
  assert.match(R.reviewerPrompt(task, 'diff', 'RULES'), /gates already PASSED[\s\S]*no shell/i);
});
