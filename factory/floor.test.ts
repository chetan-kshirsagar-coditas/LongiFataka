import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { reportingEnv, logFloor, readFloorLog, loadEnv, floorTarget, floorStage, floorStatus, floorNow, modelUsage, countInterventions, buildEvent, finalEvent, postFloor, STAGES } from './floor.ts';
import type { RunState } from '../shared/types.ts';

const state = (o: Partial<RunState> = {}): RunState => ({
  id: 'r1', team: 't', repo: 'x', backend: 'opencode', started: '', tasks: [{ id: 't1', title: 'Slugify', criteria: [] }, { id: 't2', title: 'Count', criteria: [] }],
  done: ['t1'], stuck: [], station: 'build', taskIndex: 1, tests: { pass: 8, total: 10 }, costUsd: 0, tokens: 0, calls: 6, finished: false, stuckOn: '', ...o,
});
const runDir = (events = '', ticket = ''): string => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'lf-floor-'));
  fs.writeFileSync(path.join(d, 'events.jsonl'), events); fs.writeFileSync(path.join(d, 'ticket.md'), ticket);
  return d;
};

test('reporting is off without both a server and a token, and accepts a base URL or the full endpoint', () => {
  assert.equal(floorTarget({}), null);
  assert.equal(floorTarget({ FACTORY_FLOOR_URL: 'http://h:8787' }), null);
  assert.equal(floorTarget({ FACTORY_TOKEN: 'ft_x' }), null);
  assert.deepEqual(floorTarget({ FACTORY_FLOOR_URL: 'http://h:8787/', FACTORY_TOKEN: 'ft_x' }), { url: 'http://h:8787/v1/events', token: 'ft_x' });
  assert.equal(floorTarget({ FACTORY_FLOOR_URL: 'http://h:8787/v1/events', FACTORY_TOKEN: 'ft_x' })?.url, 'http://h:8787/v1/events');
});

test('every station maps to a declared stage', () => {
  for (const s of ['init', 'plan', 'install', 'test-author', 'build', 'gates', 'review', 'supervisor', 'final-checks', 'deploy', 'done', 'weird']) assert.ok(STAGES.includes(floorStage(s)), s);
  assert.equal(floorStage('build'), 'build');
  assert.equal(floorStage('init'), 'plan');
});

test('status: working until finished; merged or a PR is done; stuck tasks wait on a human; other failures are blocked', () => {
  assert.equal(floorStatus(state()), 'working');
  assert.equal(floorStatus(state({ finished: true, result: 'merged' })), 'done');
  assert.equal(floorStatus(state({ finished: true, result: 'pr-open: http://x' })), 'done');
  assert.equal(floorStatus(state({ finished: true, result: 'not merged: gates', stuck: [{ id: 't1', title: 'a', reason: 'b' }] })), 'waiting_on_human');
  assert.equal(floorStatus(state({ finished: true, result: 'needs-human: the ticket needs clarification' })), 'waiting_on_human');
  assert.equal(floorStatus(state({ finished: true, result: 'error: boom' })), 'blocked');
});

test('"now" is one line of at most 200 characters', () => {
  assert.match(floorNow(state()), /Task 2\/2: Count \[build\]/);
  assert.equal(floorNow(state({ tasks: [], taskIndex: 0 })).startsWith('Planning'), true);
  assert.ok(floorNow(state({ finished: true, stuckOn: 'x'.repeat(500) })).length <= 200);
});

test('usage is summed per model from agent events, ignoring other events and bad lines', () => {
  const ev = [
    { type: 'agent', model: 'opencode:a', tokens: 100, costUsd: 0 },
    { type: 'agent', model: 'opencode:a', tokens: 50, costUsd: 0 },
    { type: 'agent', model: 'claude:opus', tokens: 10, costUsd: 0.25 },
    { type: 'gate', name: 'tests' },
  ].map((e) => JSON.stringify(e)).join('\n') + '\nnot json\n';
  assert.deepEqual(modelUsage(ev), [{ model: 'opencode:a', input_tokens: 150, cost_usd: 0 }, { model: 'claude:opus', input_tokens: 10, cost_usd: 0.25 }]);
  assert.deepEqual(modelUsage(''), []);
});

test('human interventions count the hints a person added to the ticket', () => {
  assert.equal(countInterventions('# T\n\nbody'), 0);
  assert.equal(countInterventions('# T\n\n## Human hint\na\n\n## Human hint\nb\n'), 2);
});

test('a heartbeat carries progress, tests, calls and usage taken from run data', () => {
  const d = runDir(JSON.stringify({ type: 'agent', model: 'm', tokens: 7, costUsd: 0 }) + '\n', '# T\n\n## Human hint\nx\n');
  const e = buildEvent('heartbeat', state(), d, d) as any;
  assert.equal(e.type, 'heartbeat');
  assert.equal(e.stage, 'build');
  assert.equal(e.status, 'working');
  assert.deepEqual(e.progress, { done: 1, total: 2 });
  assert.deepEqual(e.tests, { passed: 8, failed: 2 });
  assert.equal(e.human_interventions, 1);
  assert.equal(e.usage.llm_calls, 6);
  assert.equal(e.usage.by_model[0].model, 'm');
  assert.ok(JSON.stringify(e).length < 32 * 1024);
});

test('the final message is "done" only when the work shipped; a stuck run reports its status instead', () => {
  const d = runDir();
  const ok = finalEvent(state({ finished: true, station: 'done', result: 'merged', done: ['t1', 't2'] }), d, d) as any;
  assert.equal(ok.type, 'done');
  assert.equal(ok.status, 'done');
  assert.match(ok.message, /2\/2 tasks/);
  const stuck = finalEvent(state({ finished: true, station: 'done', result: 'not merged: x', stuck: [{ id: 't1', title: 'a', reason: 'b' }] }), d, d) as any;
  assert.equal(stuck.type, 'stage_change');
  assert.equal(stuck.status, 'waiting_on_human');
});

const tmpLog = (): string => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'lf-flog-')), 'sent.jsonl');

test('posting sends the bearer token, and never throws on a bad answer, a dead server or no target', async () => {
  let seen: any;
  const ok = (async (url: string, init: any) => { seen = { url, init }; return { status: 202 }; }) as unknown as typeof fetch;
  const target = { url: 'http://h/v1/events', token: 'ft_secret' };
  const logFile = tmpLog();
  assert.equal(await postFloor(target, { type: 'heartbeat' }, { fetchImpl: ok, logFile }), true);
  assert.equal(seen.init.headers.Authorization, 'Bearer ft_secret');
  assert.equal(seen.init.method, 'POST');
  assert.equal(await postFloor(target, { type: 'heartbeat' }, { fetchImpl: (async () => ({ status: 401 })) as unknown as typeof fetch, logFile }), false);
  assert.equal(await postFloor(target, { type: 'heartbeat' }, { fetchImpl: (async () => { throw new Error('down'); }) as unknown as typeof fetch, logFile }), false);
  assert.equal(await postFloor(null, { type: 'heartbeat' }, { fetchImpl: ok, logFile }), false);
});

test('every send is logged with the server answer, newest first, and the token is never written', async () => {
  const logFile = tmpLog();
  const target = { url: 'http://h/v1/events', token: 'ft_secret' };
  const answer = (status: number, body = '') => (async () => ({ status, text: async () => body })) as unknown as typeof fetch;
  await postFloor(target, { type: 'pipeline', stages: ['a'] }, { fetchImpl: answer(202), logFile, run: 'r1' });
  await postFloor(target, { type: 'heartbeat', stage: 'zzz' }, { fetchImpl: answer(400, '{"problems":["stage not in stages"]}'), logFile, run: 'r1' });
  await postFloor(target, { type: 'heartbeat' }, { fetchImpl: (async () => { throw new Error('connect refused'); }) as unknown as typeof fetch, logFile, run: 'r1' });
  const log = readFloorLog(logFile);
  assert.deepEqual(log.map((r) => [r.type, r.ok, r.status]), [['heartbeat', false, 0], ['heartbeat', false, 400], ['pipeline', true, 202]]);
  assert.match(log[0].error || '', /connect refused/);
  assert.match(log[1].reply || '', /problems/);
  assert.equal(log[2].run, 'r1');
  assert.doesNotMatch(fs.readFileSync(logFile, 'utf8'), /ft_secret/);
  assert.equal(readFloorLog(logFile, 2).length, 2);
  assert.deepEqual(readFloorLog(path.join(os.tmpdir(), 'lf-nope', 'x.jsonl')), []);
});

test('the log skips a torn line and trims itself when it grows too large', () => {
  const logFile = tmpLog();
  fs.writeFileSync(logFile, '{"t":"a","type":"heartbeat","ok":true,"status":202,"event":{}}\n{"t":"b","typ');
  assert.equal(readFloorLog(logFile).length, 1);
  fs.writeFileSync(logFile, ('{"t":"x","type":"heartbeat","ok":true,"status":202,"event":{"pad":"' + 'p'.repeat(1000) + '"}}\n').repeat(2100));
  logFloor(logFile, { t: 'new', type: 'done', ok: true, status: 202, event: {} });
  const log = readFloorLog(logFile, 1000);
  assert.equal(log[0].type, 'done');
  assert.ok(log.length <= 501, String(log.length));
});

test('loadEnv reads a .env file, keeps variables already set, and tolerates a missing file', () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'lf-env-'));
  const f = path.join(d, '.env');
  fs.writeFileSync(f, 'LF_TEST_NEW=from-file\nLF_TEST_SET=from-file\n');
  process.env.LF_TEST_SET = 'from-shell';
  assert.equal(loadEnv(f), true);
  assert.equal(process.env.LF_TEST_NEW, 'from-file');
  assert.equal(process.env.LF_TEST_SET, 'from-shell');
  assert.equal(loadEnv(path.join(d, 'missing.env')), false);
  delete process.env.LF_TEST_NEW; delete process.env.LF_TEST_SET;
});

test('switching Factory Floor off blanks the token for new runs, and leaves everything else alone', () => {
  const env = { FACTORY_FLOOR_URL: 'http://h', FACTORY_TOKEN: 'ft_secret', LLM_API_KEY: 'k', PATH: '/bin' };
  assert.deepEqual(reportingEnv(true, env), env);
  const off = reportingEnv(false, env);
  assert.equal(off.FACTORY_TOKEN, '');
  assert.equal(off.FACTORY_FLOOR_URL, 'http://h');
  assert.equal(off.LLM_API_KEY, 'k');
  assert.equal(env.FACTORY_TOKEN, 'ft_secret', 'the original environment is not modified');
  assert.equal(floorTarget(off), null, 'a blank token means no reporting at all');
  assert.notEqual(floorTarget(reportingEnv(true, env)), null);
});
