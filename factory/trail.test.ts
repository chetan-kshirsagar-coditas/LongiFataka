import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { logCall, redactSecrets, copyTrail, gatherFacts, runBlock, renderFactoryMd, writeTrail } from './trail.ts';
import type { RunState } from '../shared/types.ts';

const tmp = (p: string) => fs.mkdtempSync(path.join(os.tmpdir(), p));
const state = (o: Partial<RunState> = {}): RunState => ({
  id: 'r1', team: 't', repo: 'x', backend: 'opencode', started: '', tasks: [{ id: 't1', title: 'Slugify', criteria: [] }, { id: 't2', title: 'Count words', criteria: [] }],
  done: ['t1'], stuck: [{ id: 't2', title: 'Count words', reason: 'tests keep failing on tabs' }], station: 'final-checks', taskIndex: 1,
  tests: { pass: 8, total: 10 }, costUsd: 0.5, tokens: 1234, calls: 6, finished: false, stuckOn: '', ...o,
});
const runDirWith = (events: object[] = [], ticket = '# Text utilities\n\nAdd slugify.\n'): string => {
  const d = tmp('lf-run-');
  fs.writeFileSync(path.join(d, 'events.jsonl'), events.map((e) => JSON.stringify(e)).join('\n') + '\n');
  fs.writeFileSync(path.join(d, 'ticket.md'), ticket);
  fs.writeFileSync(path.join(d, 'plan.json'), JSON.stringify({ assumptions: ['empty string slugifies to an empty string'] }));
  return d;
};

test('every call is saved as a numbered prompt and reply, and numbering carries on', () => {
  const d = tmp('lf-calls-');
  logCall(d, 'manager', 'opencode:m1', 'PROMPT ONE', 'REPLY ONE');
  logCall(d, 'builder', 'opencode:m2', 'PROMPT TWO', 'REPLY TWO');
  const files = fs.readdirSync(path.join(d, 'calls')).sort();
  assert.deepEqual(files, ['001-manager.prompt.md', '001-manager.reply.md', '002-builder.prompt.md', '002-builder.reply.md']);
  assert.match(fs.readFileSync(path.join(d, 'calls', '002-builder.prompt.md'), 'utf8'), /opencode:m2[\s\S]*PROMPT TWO/);
  assert.doesNotThrow(() => logCall(path.join(d, 'nope', '\0bad'), 'x', 'm', 'p', 'r'), 'logging never throws');
});

test('lines the secret scanner would block are withheld, normal lines are kept', () => {
  const out = redactSecrets('const a = 1;\nAWS key AKIAABCDEFGHIJKLMNOP here\nplain text');
  assert.match(out, /const a = 1;/);
  assert.match(out, /plain text/);
  assert.doesNotMatch(out, /AKIAABCDEFGHIJKLMNOP/);
  assert.match(out, /line withheld/);
});

test('the trail copy has the run record and every call, never the hidden tests, and redacts secrets', () => {
  const d = runDirWith([{ type: 'gate', ok: true }]);
  fs.mkdirSync(path.join(d, 'hidden', 'test'), { recursive: true });
  fs.writeFileSync(path.join(d, 'hidden', 'test', 'a.hidden.test.js'), 'secret hidden test');
  logCall(d, 'builder', 'm', 'use key AKIAABCDEFGHIJKLMNOP', 'ok');
  const repo = tmp('lf-repo-');
  fs.mkdirSync(path.join(repo, 'factory-logs', 'r1'), { recursive: true });
  fs.writeFileSync(path.join(repo, 'factory-logs', 'r1', 'stale.txt'), 'old');
  const written = copyTrail(d, repo, 'r1');
  assert.ok(written.includes('factory-logs/r1/ticket.md'));
  assert.ok(written.includes('factory-logs/r1/events.jsonl'));
  assert.ok(written.includes('factory-logs/r1/calls/001-builder.prompt.md'));
  assert.ok(!written.some((w) => w.includes('hidden')));
  assert.equal(fs.existsSync(path.join(repo, 'factory-logs', 'r1', 'stale.txt')), false, 'a rerun replaces the old copy');
  assert.doesNotMatch(fs.readFileSync(path.join(repo, 'factory-logs', 'r1', 'calls', '001-builder.prompt.md'), 'utf8'), /AKIAABCDEFGHIJKLMNOP/);
});

test('facts come from the run record: gates, reviews, guards, retries, assumptions, replans, hints', () => {
  const d = runDirWith([
    { type: 'agent', role: 'builder', model: 'opencode:a' }, { type: 'agent', role: 'reviewer', model: 'opencode:a', summary: 'Rejected: x' },
    { type: 'agent', role: 'reviewer', model: 'opencode:b', summary: 'Approved' },
    { type: 'gate', ok: false }, { type: 'gate', ok: true }, { type: 'guard', msg: 'builder edited tests; reverted: a.test.js' }, { type: 'retry' }, { type: 'retry' },
  ], '# Text utilities\n\nbody\n\n## Human hint\nuse a regex\n');
  const f = gatherFacts(state({ replans: [{ from: 't2', to: ['t2a', 't2b'], reason: 'too big' }] }), d, 'For every project:\n- never use lodash');
  assert.equal(f.title, 'Text utilities');
  assert.deepEqual(f.models.sort(), ['opencode:a', 'opencode:b']);
  assert.deepEqual([f.gatesRun, f.gatesFailed, f.reviews, f.reviewsRejected, f.guardReverts, f.retries], [2, 1, 2, 1, 1, 2]);
  assert.deepEqual(f.assumptions, ['empty string slugifies to an empty string']);
  assert.match(f.replans[0], /t2 was split into t2a, t2b: too big/);
  assert.deepEqual(f.humanDecisions, ['never use lodash']);
  assert.deepEqual(f.hints, ['use a regex']);
});

test('FACTORY.md has the four things the judges read, and a run block says where it got stuck', () => {
  const md = renderFactoryMd('', gatherFacts(state(), runDirWith([{ type: 'agent', role: 'builder', model: 'm' }])));
  assert.match(md, /## How it works/);
  assert.match(md, /## How it tests its own work/);
  assert.match(md, /Decisions and why/);
  assert.match(md, /Where it got stuck, and what a person did/);
  assert.match(md, /Stuck on t2 \(Count words\): tests keep failing on tabs/);
  assert.match(md, /\[x\] t1 Slugify/);
  assert.match(md, /\[ \] t2 Count words \(stuck\)/);
  assert.match(md, /factory-logs\/r1\//);
  assert.doesNotMatch(md, /coditas/i);
});

test('rendering again replaces the same run, adds a new one, and keeps only the most recent runs', () => {
  const d = runDirWith();
  let md = renderFactoryMd('', gatherFacts(state({ id: 'a' }), d));
  md = renderFactoryMd(md, gatherFacts(state({ id: 'b' }), d));
  md = renderFactoryMd(md, gatherFacts(state({ id: 'a', done: ['t1', 't2'], stuck: [] }), d));
  assert.equal((md.match(/<!-- run:a -->/g) || []).length, 1);
  assert.ok(md.indexOf('run:b') < md.indexOf('run:a'), 'the re-run moves to the end');
  assert.match(runBlock(gatherFacts(state({ id: 'a', done: ['t1', 't2'], stuck: [] }), d)), /2 of 2 done/);
  for (const id of ['c', 'd', 'e']) md = renderFactoryMd(md, gatherFacts(state({ id }), d), 3);
  assert.deepEqual([...md.matchAll(/<!-- run:(\S+) -->/g)].map((m) => m[1]), ['c', 'd', 'e']);
});

test('writeTrail puts FACTORY.md and factory-logs into the repo', () => {
  const d = runDirWith([{ type: 'agent', role: 'manager', model: 'm' }]);
  logCall(d, 'manager', 'm', 'p', 'r');
  const repo = tmp('lf-repo2-');
  const files = writeTrail({ repo, runDir: d, runId: 'r1', state: state(), decisionsText: '' });
  assert.ok(files.includes('FACTORY.md'));
  assert.ok(fs.existsSync(path.join(repo, 'FACTORY.md')));
  assert.ok(fs.existsSync(path.join(repo, 'factory-logs', 'r1', 'calls', '001-manager.reply.md')));
});

test('human decisions in FACTORY.md skip headings and the template boilerplate, and never repeat the question answers', () => {
  const d = runDirWith();
  const decisions = ['For every project:', '# Human decisions: every project', 'Binding for every agent. Add a line with `decide` for one project.', '- never use lodash', 'For this ticket:', '- use a regex'].join('\n');
  const f = gatherFacts(state({ stuck: [] }), d, decisions);
  assert.deepEqual(f.humanDecisions, ['never use lodash', 'use a regex']);
});
