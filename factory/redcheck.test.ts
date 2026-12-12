import { test } from 'node:test';
import assert from 'node:assert/strict';
import { diagnoseTestRun } from './redcheck.ts';
import { testerPrompt, testerFixBlock } from './roles.ts';

const ROOT = 'C:/Users/dev/proj/toy';
const ok = { pass: 1, total: 2 };

// The real failure from the buildathon dry run: a root-level test.js importing ../src/index.js (one folder too high).
const OUTSIDE = `node:internal/modules/esm/resolve:274
Error [ERR_MODULE_NOT_FOUND]: Cannot find module 'C:\\Users\\dev\\proj\\src\\index.js' imported from C:\\Users\\dev\\proj\\toy\\test.js
    at finalizeResolution (node:internal/modules/esm/resolve:274:11) {
  code: 'ERR_MODULE_NOT_FOUND',
  url: 'file:///C:/Users/dev/proj/src/index.js'
}
✖ test.js (122ms)`;

test('an import that resolves outside the repo is a broken test', () => {
  const p = diagnoseTestRun(OUTSIDE, ROOT, ok);
  assert.equal(p.length, 1);
  assert.match(p[0], /outside the repository/);
  assert.match(p[0], /src\\index\.js|src\/index\.js/);
});

test('a module missing INSIDE the repo is a normal red: the builder is about to create it', () => {
  const out = "Error [ERR_MODULE_NOT_FOUND]: Cannot find module 'C:\\Users\\dev\\proj\\toy\\src\\slugify.js' imported from C:\\Users\\dev\\proj\\toy\\test\\a.test.js";
  assert.deepEqual(diagnoseTestRun(out, ROOT, ok), []);
});

test('a relative CommonJS require that climbs out of the repo is caught via its require stack', () => {
  const out = "Error: Cannot find module '../../lib/x.js'\nRequire stack:\n- C:\\Users\\dev\\proj\\toy\\test\\a.test.js\n";
  assert.equal(diagnoseTestRun(out, ROOT, ok).length, 1);
  const inRepo = "Error: Cannot find module '../src/x.js'\nRequire stack:\n- C:\\Users\\dev\\proj\\toy\\test\\a.test.js\n";
  assert.deepEqual(diagnoseTestRun(inRepo, ROOT, ok), []);
});

test('a missing package name is not judged here, and posix paths work too', () => {
  assert.deepEqual(diagnoseTestRun("Cannot find package 'vitest' imported from /w/toy/test/a.test.js", '/w/toy', ok), []);
  assert.equal(diagnoseTestRun("Cannot find module '/w/other/src/i.js' imported from /w/toy/test/a.test.js", '/w/toy', ok).length, 1);
  assert.deepEqual(diagnoseTestRun("Cannot find module '/w/toy/src/i.js' imported from /w/toy/test/a.test.js", '/w/toy', ok), []);
});

test('a real syntax error is broken, but "does not provide an export" is just the missing feature', () => {
  assert.match(diagnoseTestRun('SyntaxError: Unexpected token }', ROOT, ok)[0], /syntax error: Unexpected token/);
  assert.deepEqual(diagnoseTestRun("SyntaxError: The requested module '../src/index.js' does not provide an export named 'slugify'", ROOT, ok), []);
});

test('no tests discovered is broken; ordinary assertion failures are a healthy red', () => {
  assert.match(diagnoseTestRun('ℹ tests 0\nℹ pass 0\nℹ fail 0', ROOT, { pass: 0, total: 0 })[0], /no tests at all/);
  assert.deepEqual(diagnoseTestRun('✖ slugify returns hello-world\n  AssertionError: expected undefined', ROOT, { pass: 0, total: 3 }), []);
  assert.deepEqual(diagnoseTestRun('anything', ROOT, null), []);
});

test('the same problem is reported once', () => {
  assert.equal(diagnoseTestRun(OUTSIDE + '\n' + OUTSIDE, ROOT, ok).length, 1);
});

const task = { id: 't1', title: 'Slugify', criteria: ['a'] };
test('the tester is told where hidden tests live, how to name them, and how to write imports', () => {
  const p = testerPrompt(task, 'map', '/hidden/t1', { test: 'npm test' });
  assert.match(p, /SAME folder as the visible tests/);
  assert.match(p, /Never put a test at the repo root/);
  assert.match(p, /FINAL place in the repo, not for the hidden folder/);
  assert.match(p, /\.\.\/src\/index\.js/);
});

test('the fix block lists every problem and the output, and limits the tester to test files', () => {
  const b = testerFixBlock(['problem one', 'problem two'], 'OUTPUT HERE');
  assert.match(b, /YOUR TESTS ARE BROKEN/);
  assert.match(b, /- problem one\n- problem two/);
  assert.match(b, /OUTPUT HERE/);
  assert.match(b, /ONLY your test files/);
});

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { levelsToFit, relocateHiddenTests } from './redcheck.ts';

test('a ReferenceError in a test is flagged, since it is always a missing import', () => {
  const p = diagnoseTestRun('ReferenceError: assert is not defined\n    at TestContext.<anonymous> (test.js:5:3)', ROOT, ok);
  assert.match(p[0], /uses "assert" without importing/);
});

test('levelsToFit counts how far a test must move down so its relative imports stay inside the repo', () => {
  assert.equal(levelsToFit('index.test.js', "import { a } from '../src/index.js';"), 1);
  assert.equal(levelsToFit('index.test.js', "import { a } from './src/index.js';"), 0);
  assert.equal(levelsToFit('test/x.test.js', "import a from '../src/a.js'; const b = require('../../lib/b.js');"), 1);
  assert.equal(levelsToFit('x.test.js', "import a from '../../a.js'; import b from '../b.js'"), 2);
  assert.equal(levelsToFit('x.test.js', "import { test } from 'node:test'; import fs from 'fs';"), 0, 'packages are not relative imports');
});

test('a hidden test whose imports climb out of the repo is moved into test/, the real failure from the dry run', () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'lf-hid-'));
  fs.writeFileSync(path.join(d, 'index.test.js'), "import { slugify } from '../src/index.js';\nimport { test } from 'node:test';\n");
  fs.mkdirSync(path.join(d, 'test'));
  fs.writeFileSync(path.join(d, 'test', 'fine.test.js'), "import { a } from '../src/a.js';\n");
  fs.writeFileSync(path.join(d, 'notes.md'), "see '../src/x'");
  const moved = relocateHiddenTests(d);
  assert.deepEqual(moved, [{ from: 'index.test.js', to: 'test/index.test.js' }]);
  assert.ok(fs.existsSync(path.join(d, 'test', 'index.test.js')));
  assert.ok(!fs.existsSync(path.join(d, 'index.test.js')));
  assert.ok(fs.existsSync(path.join(d, 'test', 'fine.test.js')), 'a correctly placed test is left alone');
  assert.deepEqual(relocateHiddenTests(d), [], 'nothing left to fix');
});

test('a move never overwrites a file that is already there, and a missing folder is fine', () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'lf-hid2-'));
  fs.mkdirSync(path.join(d, 'test'));
  fs.writeFileSync(path.join(d, 'test', 'a.test.js'), "import x from './x.js';\n");
  fs.writeFileSync(path.join(d, 'a.test.js'), "import x from '../src/x.js';\n");
  assert.deepEqual(relocateHiddenTests(d), []);
  assert.deepEqual(relocateHiddenTests(path.join(d, 'nope')), []);
});
