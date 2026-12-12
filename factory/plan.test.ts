import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { dropMetaTasks, isMetaTask } from './plan.ts';
import { detectTestFramework, frameworkBlock } from './testframework.ts';
import { alreadySatisfied } from './redcheck.ts';
import * as R from './roles.ts';

const T = (title: string, id = 't') => ({ id, title, criteria: ['c'] });

test('tasks that only write or run tests are recognised, real deliverables are not', () => {
  for (const title of ['Run all tests successfully', 'Create test file for formatPrice', 'Write unit tests for the parser', 'Verify the test suite passes', 'Execute the full test suite', 'Ensure all tests pass', 'Add tests for slugify']) assert.equal(isMetaTask(T(title)), true, title);
  for (const title of ['Create formatPrice function in src/index.js', 'Validate email addresses on signup', 'Run database migrations on startup', 'Add a login screen', 'Handle negative numbers', 'Implement the test runner command for the CLI'.replace('test runner command', 'export command')]) assert.equal(isMetaTask(T(title)), false, title);
});

test('meta tasks are dropped from the plan, the rest keeps its order and ids', () => {
  const plan = [T('Create formatPrice function', 't1'), T('Handle zero and negatives', 't2'), T('Create test file for formatPrice', 't3'), T('Run all tests successfully', 't4')];
  const { tasks, dropped } = dropMetaTasks(plan);
  assert.deepEqual(tasks.map((t) => t.id), ['t1', 't2']);
  assert.deepEqual(dropped.map((t) => t.id), ['t3', 't4']);
});

test('the plan is never emptied: if every task looks like a test task it stays as it was', () => {
  const plan = [T('Write unit tests for the parser', 't1'), T('Run all tests', 't2')];
  const { tasks, dropped } = dropMetaTasks(plan);
  assert.equal(tasks.length, 2);
  assert.deepEqual(dropped, []);
});

const repoWith = (files: Record<string, string>): string => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'lf-fw-'));
  for (const [f, body] of Object.entries(files)) fs.writeFileSync(path.join(d, f), body);
  return d;
};

test('Node built-in test runner: ES module and CommonJS repos get the matching import lines', () => {
  const esm = detectTestFramework(repoWith({ 'package.json': JSON.stringify({ type: 'module', scripts: { test: 'node --test' } }) }));
  assert.match(esm!.name, /node:test/);
  assert.match(esm!.hint, /import \{ test \} from 'node:test'/);
  assert.match(esm!.hint, /no expect and no jest/);
  const cjs = detectTestFramework(repoWith({ 'package.json': JSON.stringify({ scripts: { test: 'node --test test/' } }) }));
  assert.match(cjs!.hint, /require\('node:test'\)/);
});

test('Vitest, Jest and Mocha are detected from dependencies or the test script', () => {
  assert.equal(detectTestFramework(repoWith({ 'package.json': JSON.stringify({ devDependencies: { vitest: '^4' }, scripts: { test: 'vitest run' } }) }))!.name, 'Vitest');
  assert.equal(detectTestFramework(repoWith({ 'package.json': JSON.stringify({ devDependencies: { jest: '^29' } }) }))!.name, 'Jest');
  assert.equal(detectTestFramework(repoWith({ 'package.json': JSON.stringify({ scripts: { test: 'mocha' } }) }))!.name, 'Mocha');
});

test('other stacks: pytest, unittest, go test; and no answer when there is nothing to go on', () => {
  assert.equal(detectTestFramework(repoWith({ 'requirements.txt': 'pytest==8\nflask' }))!.name, 'pytest');
  assert.equal(detectTestFramework(repoWith({ 'pyproject.toml': '[project]\nname="x"' }))!.name, 'unittest');
  assert.equal(detectTestFramework(repoWith({ 'go.mod': 'module x' }))!.name, 'go test');
  assert.equal(detectTestFramework(repoWith({ 'package.json': JSON.stringify({ name: 'x' }) })), null);
  assert.equal(detectTestFramework(repoWith({ 'package.json': '{not json' })), null);
  assert.equal(detectTestFramework(path.join(os.tmpdir(), 'lf-nothing-here')), null);
});

const task = { id: 't1', title: 'Slugify', criteria: ['a'] };
test('the tester prompt names the framework only when one was detected', () => {
  const fw = { name: "Node's built-in test runner (node:test)", hint: 'Import assert yourself.' };
  const withFw = R.testerPrompt(task, 'map', '/h', { test: 'npm test' }, { framework: fw });
  assert.match(withFw, /TEST FRAMEWORK \(detected from the repo, binding\)/);
  assert.match(withFw, /Import assert yourself\./);
  assert.doesNotMatch(R.testerPrompt(task, 'map', '/h', { test: 'npm test' }), /TEST FRAMEWORK/);
  assert.equal(frameworkBlock(null), '');
});

test('the manager is told to plan few, coarse tasks and never test or verify tasks', () => {
  const p = R.managerPrompt('t');
  assert.match(p, /ONE to THREE tasks for most tickets, never more than 5/);
  assert.match(p, /not a single function, edge case or check/);
  assert.match(p, /NEVER plan a task for writing tests, running tests, verifying or building/);
});

test('a task is skipped only when its new tests pass in full AND an earlier task of this run built something', () => {
  const full = { pass: 5, total: 5 };
  assert.equal(alreadySatisfied({ ok: true }, full, 1), true);
  assert.equal(alreadySatisfied({ ok: true }, full, 0), false, 'the first task is never skipped: passing with no code is suspicious');
  assert.equal(alreadySatisfied({ ok: false }, full, 2), false, 'a failing run needs the builder');
  assert.equal(alreadySatisfied({ ok: true }, { pass: 4, total: 5 }, 2), false);
  assert.equal(alreadySatisfied({ ok: true }, { pass: 0, total: 0 }, 2), false, 'no tests ran: nothing is proven');
  assert.equal(alreadySatisfied({ ok: true }, null, 2), false, 'unreadable output proves nothing');
});

test('the tester gets a size budget: at most 5 tests per set by default, compact ones, and the number can be changed', () => {
  const def = R.testerPrompt(task, 'map', '/h', { test: 'npm test' });
  assert.match(def, /SIZE LIMIT/);
  assert.match(def, /at most 5 tests in the visible set and at most 5 in the hidden set/);
  assert.match(def, /one test per function or rule/);
  assert.match(def, /Cover every criterion at least once/);
  assert.match(def, /no comments, no helper functions/);
  assert.match(R.testerPrompt(task, 'map', '/h', { test: 'npm test' }, { maxTests: 3 }), /at most 3 tests in the visible set and at most 3 in the hidden set/);
  assert.equal(R.DEFAULT_MAX_TESTS, 5);
});

test('the manager must ask, not assume, when the ticket says a person decides or leaves visible behaviour open', () => {
  const p = R.managerPrompt('t');
  assert.match(p, /if the ticket says a person decides something/);
  assert.match(p, /do NOT assume: ask it in "questions"/);
  assert.match(p, /what invalid input does/);
});

test('the tester asserts only what the criteria state or clearly imply', () => {
  const p = R.testerPrompt({ id: 't1', title: 'T', criteria: ['a'] }, 'map', '/h', { test: 'npm test' });
  assert.match(p, /Assert ONLY what a criterion states or clearly implies/);
  assert.match(p, /never invent a boundary, limit, error type or output format/);
});

test('only roles whose JSON drives a decision are asked again for it; the builder and tester go straight to the gates', () => {
  for (const r of ['manager', 'reviewer', 'supervisor']) assert.equal(R.needsJson(r), true, r);
  for (const r of ['builder', 'tester']) assert.equal(R.needsJson(r), false, r);
});
