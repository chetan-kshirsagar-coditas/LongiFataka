import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { guardReadOnly, snapshotTree } from './guard.ts';

const sh = (cwd: string, ...args: string[]) => spawnSync('git', args, { cwd, encoding: 'utf8' });
const repo = (): string => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'lf-guard-'));
  sh(d, 'init', '-q'); sh(d, 'config', 'user.name', 't'); sh(d, 'config', 'user.email', 't@t');
  fs.writeFileSync(path.join(d, '.gitignore'), 'node_modules/\n.env\n');
  fs.writeFileSync(path.join(d, 'a.js'), 'export const a = 1;\n');
  fs.writeFileSync(path.join(d, 'b.js'), 'export const b = 2;\n');
  sh(d, 'add', '-A'); sh(d, 'commit', '-q', '-m', 'init');
  return d;
};
const read = (d: string, f: string) => fs.readFileSync(path.join(d, f), 'utf8').replace(/\r\n/g, '\n'); // git on Windows may restore CRLF

test('a role that changes nothing is left alone', async () => {
  const d = repo();
  const r = await guardReadOnly(d, async () => 'ok');
  assert.deepEqual(r.undone, []);
  assert.equal(r.value, 'ok');
});

test('edits, new files and deleted files made by a read-only role are all undone', async () => {
  const d = repo();
  const r = await guardReadOnly(d, async () => {
    fs.writeFileSync(path.join(d, 'a.js'), 'export const a = 999;\n');   // edit
    fs.writeFileSync(path.join(d, 'new.js'), 'oops\n');                   // new file
    fs.mkdirSync(path.join(d, 'sub')); fs.writeFileSync(path.join(d, 'sub', 'x.js'), 'x\n'); // new folder
    fs.rmSync(path.join(d, 'b.js'));                                      // delete
  });
  assert.deepEqual(r.undone.sort(), ['a.js', 'b.js', 'new.js', 'sub/x.js']);
  assert.equal(read(d, 'a.js'), 'export const a = 1;\n');
  assert.equal(read(d, 'b.js'), 'export const b = 2;\n');
  assert.ok(!fs.existsSync(path.join(d, 'new.js')));
  assert.ok(!fs.existsSync(path.join(d, 'sub')));
});

test("the builder's uncommitted work, which the reviewer reads, survives untouched, and only the reviewer's edit is undone", async () => {
  const d = repo();
  fs.writeFileSync(path.join(d, 'a.js'), 'export const a = "builder work";\n');   // uncommitted change by the builder
  fs.writeFileSync(path.join(d, 'feature.js'), 'export const f = 1;\n');         // new file by the builder
  const r = await guardReadOnly(d, async () => { fs.writeFileSync(path.join(d, 'feature.js'), 'REVIEWER WAS HERE\n'); fs.writeFileSync(path.join(d, 'stray.txt'), 's'); });
  assert.deepEqual(r.undone.sort(), ['feature.js', 'stray.txt']);
  assert.equal(read(d, 'a.js'), 'export const a = "builder work";\n');
  assert.equal(read(d, 'feature.js'), 'export const f = 1;\n');
  assert.ok(!fs.existsSync(path.join(d, 'stray.txt')));
});

test('ignored files (node_modules, .env) are never touched, in either direction', async () => {
  const d = repo();
  fs.mkdirSync(path.join(d, 'node_modules')); fs.writeFileSync(path.join(d, 'node_modules', 'pkg.js'), 'dep\n'); fs.writeFileSync(path.join(d, '.env'), 'SECRET=1\n');
  const r = await guardReadOnly(d, async () => { fs.writeFileSync(path.join(d, '.env'), 'SECRET=changed\n'); fs.writeFileSync(path.join(d, 'node_modules', 'new.js'), 'n\n'); });
  assert.deepEqual(r.undone, [], 'changes to ignored files are not the role\'s business');
  assert.equal(read(d, '.env'), 'SECRET=changed\n');
  assert.ok(fs.existsSync(path.join(d, 'node_modules', 'pkg.js')));
});

test('the real index is not disturbed while the guard measures', async () => {
  const d = repo();
  fs.writeFileSync(path.join(d, 'a.js'), 'changed\n');
  const before = sh(d, 'status', '--porcelain').stdout;
  assert.match(before, /^ M a\.js/m, 'unstaged');
  await guardReadOnly(d, async () => {});
  assert.equal(sh(d, 'status', '--porcelain').stdout, before, 'still unstaged, nothing got staged by the snapshot');
});

test('a folder that is not a git repo is skipped without failing', async () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'lf-nogit-'));
  assert.equal(snapshotTree(d), null);
  const r = await guardReadOnly(d, async () => 7);
  assert.deepEqual([r.value, r.undone], [7, []]);
});
