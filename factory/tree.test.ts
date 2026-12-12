import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { listFiles, treeLines, repoTree } from './tree.ts';
import * as R from './roles.ts';

const sh = (cwd: string, ...a: string[]) => spawnSync('git', a, { cwd, encoding: 'utf8' });
const put = (d: string, rel: string, body = 'x\n') => { fs.mkdirSync(path.dirname(path.join(d, rel)), { recursive: true }); fs.writeFileSync(path.join(d, rel), body); };
const repo = (): string => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'lf-tree-'));
  sh(d, 'init', '-q'); sh(d, 'config', 'user.name', 't'); sh(d, 'config', 'user.email', 't@t');
  put(d, '.gitignore', 'node_modules/\n.env\n');
  put(d, 'package.json', JSON.stringify({ scripts: { test: 'node --test', build: 'vite build' }, dependencies: { react: '^19' }, devDependencies: { vitest: '^4' } }));
  put(d, 'package-lock.json', '{}'); put(d, 'src/index.js'); put(d, 'src/util.js'); put(d, 'test/index.test.js');
  sh(d, 'add', '-A'); sh(d, 'commit', '-q', '-m', 'init');
  return d;
};

test('the list is the real files: tracked and new untracked ones, without noise', () => {
  const d = repo();
  put(d, 'src/new.js');                       // untracked but not ignored: it exists, so it is listed
  put(d, 'node_modules/pkg/index.js'); put(d, '.env', 'S=1');   // ignored
  put(d, 'factory-logs/r1/x.md'); put(d, 'FACTORY.md'); put(d, '.factory/repo-map.md');  // the factory's own trail
  const files = listFiles(d);
  assert.deepEqual(files, ['.gitignore', 'package.json', 'src/index.js', 'src/new.js', 'src/util.js', 'test/index.test.js']);
});

test('a folder that is not a git repo, or an empty repo, gives no block at all', () => {
  assert.equal(repoTree(fs.mkdtempSync(path.join(os.tmpdir(), 'lf-nogit-'))), '');
  const e = fs.mkdtempSync(path.join(os.tmpdir(), 'lf-empty-')); sh(e, 'init', '-q');
  assert.equal(repoTree(e), '');
});

test('the block names the scripts, the dependencies and where the existing tests live', () => {
  const t = repoTree(repo());
  assert.match(t, /^\.gitignore$/m);
  assert.match(t, /^src\/index\.js$/m);
  assert.match(t, /package\.json scripts: test: node --test \| build: vite build/);
  assert.match(t, /package\.json dependencies: react, vitest/);
  assert.match(t, /Existing tests live in: test\//);
  assert.doesNotMatch(t, /package-lock/);
});

test('a big repo is shown folder by folder, within the line limit, and says it was shortened', () => {
  const files: string[] = [];
  for (let a = 0; a < 6; a++) for (let b = 0; b < 8; b++) for (let c = 0; c < 8; c++) files.push(`packages/p${a}/src/m${b}/deep/f${c}.ts`);
  files.push('package.json', 'README.md');
  const { lines, collapsed } = treeLines(files, 40);
  assert.equal(collapsed, true);
  assert.ok(lines.length <= 40, String(lines.length));
  assert.ok(lines.some((l) => /\/ \(\d+ files\)$/.test(l)), 'deep folders are counted, not listed');
  assert.ok(lines.includes('package.json') && lines.includes('README.md'), 'top-level files stay');
  assert.deepEqual(treeLines(['a.js', 'b.js'], 40), { lines: ['a.js', 'b.js'], collapsed: false });
});

test('the repoTree note tells the model a shortened list is not the whole repo', () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'lf-big-')); sh(d, 'init', '-q'); sh(d, 'config', 'user.name', 't'); sh(d, 'config', 'user.email', 't@t');
  for (let i = 0; i < 60; i++) put(d, `src/mod${i % 6}/deep/inner/file${i}.js`);
  const t = repoTree(d, 20);
  assert.match(t, /the list is shortened: 60 files in all/);
  assert.ok(t.split('\n').length < 30);
});

const task = { id: 't1', title: 'T', criteria: ['a'] };
test('the tester and the builder both get the block, with a clear instruction, and only when there is one', () => {
  const tree = 'src/index.js\ntest/index.test.js';
  const tp = R.testerPrompt(task, 'map', '/h', { test: 'npm test' }, { tree });
  const bp = R.builderPrompt(task, 'map', { test: 'npm test' }, '', 'rules', { tree });
  for (const p of [tp, bp]) {
    assert.match(p, /FILES IN THE REPO \(factual, from git right now/);
    assert.match(p, /never invent a path that is not here unless you are creating it/);
    assert.match(p, /src\/index\.js\ntest\/index\.test\.js/);
  }
  assert.doesNotMatch(R.testerPrompt(task, 'map', '/h', { test: 'npm test' }), /FILES IN THE REPO/);
  assert.doesNotMatch(R.builderPrompt(task, 'map', { test: 'npm test' }, '', 'rules'), /FILES IN THE REPO/);
  assert.equal(R.treeBlock('   '), '');
});

test('the reviewer and the manager are not given the block (they read the repo themselves)', () => {
  const tree = 'src/index.js';
  assert.doesNotMatch(R.managerPrompt('t', { tree }), /FILES IN THE REPO/);
  assert.doesNotMatch(R.reviewerPrompt(task, 'diff', 'rules', { tree }), /FILES IN THE REPO/);
});
