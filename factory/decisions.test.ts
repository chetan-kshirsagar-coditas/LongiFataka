import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { appendDecision, loadDecisions, projectDecisionsFile, projectKey, ticketHints } from './decisions.ts';
import * as R from './roles.ts';
import type { Task } from '../shared/types.ts';

const tmpRoot = () => fs.mkdtempSync(path.join(os.tmpdir(), 'lf-decisions-'));

test('ticketHints extracts every "## Human hint" section', () => {
  const ticket = '# T\n\nbody\n\n## Human hint\nUse option b.\n\n## Human hint\nDrop hot pink.\nTwo lines.\n';
  assert.deepEqual(ticketHints(ticket), ['Use option b.', 'Drop hot pink.\nTwo lines.']);
  assert.deepEqual(ticketHints('# no hints'), []);
});

test('projectKey is the repo folder name, normalised', () => {
  assert.equal(projectKey('C:/x/workspaces/My Tetris'), 'my-tetris');
});

test('loadDecisions combines global, project and ticket decisions; empty when there are none', () => {
  const root = tmpRoot();
  assert.equal(loadDecisions(root, '/w/tetris', ''), '');
  fs.mkdirSync(path.join(root, 'decisions'));
  fs.writeFileSync(path.join(root, 'decisions', 'global.md'), 'G1');
  appendDecision(root, '/w/tetris', 'Allow any in tests', new Date('2026-12-10T00:00:00Z'));
  const all = loadDecisions(root, '/w/tetris', '## Human hint\nT1');
  assert.match(all, /For every project:\nG1/);
  assert.match(all, /For this project \(tetris\):[\s\S]*- 2026-12-10: Allow any in tests/);
  assert.match(all, /For this ticket:\n- T1/);
  assert.doesNotMatch(loadDecisions(root, '/w/other', ''), /Allow any/);
});

test('appendDecision flattens multi-line text and rejects empty text', () => {
  const root = tmpRoot();
  const f = appendDecision(root, '/w/app', 'line one\n  line two', new Date('2026-12-11T00:00:00Z'));
  assert.equal(f, projectDecisionsFile(root, '/w/app'));
  assert.match(fs.readFileSync(f, 'utf8'), /- 2026-12-11: line one line two\n$/);
  assert.throws(() => appendDecision(root, '/w/app', '   '));
});

const task: Task = { id: 't1', title: 'Do it', criteria: ['works'] };
const ctx = { contract: 'api/x.ts exports f(a: string): number', decisions: 'Allow any in tests' };

test('every role prompt carries the contract and the human decisions', () => {
  const prompts = {
    tester: R.testerPrompt(task, 'map', '/hidden', { test: 'npm test' }, ctx),
    builder: R.builderPrompt(task, 'map', { test: 'npm test' }, '', 'RULES', ctx),
    reviewer: R.reviewerPrompt(task, 'diff', 'RULES', ctx),
    supervisor: R.supervisorPrompt(task, 'map', 'ticket', ['failed'], true, ctx),
  };
  for (const [role, p] of Object.entries(prompts)) {
    assert.match(p, /INTERFACE CONTRACT[\s\S]*api\/x\.ts exports f/, role);
    assert.match(p, /HUMAN DECISIONS[\s\S]*Allow any in tests/, role);
  }
  const manager = R.managerPrompt('ticket', { decisions: 'Allow any in tests' });
  assert.match(manager, /HUMAN DECISIONS[\s\S]*Allow any in tests/);
  assert.match(manager, /"interfaces"/);
});

test('prompts stay clean when there is no contract and no decision', () => {
  const p = R.builderPrompt(task, 'map', { test: 'npm test' }, '', 'RULES');
  assert.doesNotMatch(p, /INTERFACE CONTRACT \(/);
  assert.doesNotMatch(p, /HUMAN DECISIONS \(/);
});
