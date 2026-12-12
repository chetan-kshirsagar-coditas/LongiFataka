import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { normalizeQuestions, answerQuestion, expireOpen, loadQuestions, saveQuestions, waitForAnswers, needsReplan, answersBlock, questionLines, humanAnswers, openCount } from './questions.ts';
import { floorStatus, floorNow, buildEvent } from './floor.ts';
import { gatherFacts, runBlock } from './trail.ts';
import * as R from './roles.ts';
import type { RunState } from '../shared/types.ts';

const T0 = '2026-12-12T10:00:00.000Z';
const tmp = (): string => fs.mkdtempSync(path.join(os.tmpdir(), 'lf-q-'));
const two = () => normalizeQuestions([{ q: 'USD or EUR?', options: ['USD', 'EUR'], default: 'USD', why: 'money format' }, { q: 'Round up?', options: ['yes', 'no'] }], T0);

test('questions are cleaned: at most three, no empty ones, ids in order, and always a default', () => {
  const qs = normalizeQuestions([{ q: 'one', options: ['a', 'b'] }, { q: '   ' }, 'two as plain text', { q: 'three' }, { q: 'four' }], T0);
  assert.deepEqual(qs.map((q) => q.id), ['q1', 'q2', 'q3']);
  assert.equal(qs[0].default, 'a', 'falls back to the first option');
  assert.equal(qs[1].q, 'two as plain text');
  assert.match(qs[2].default, /best judgement/i, 'falls back to a safe default');
  assert.ok(qs.every((q) => q.status === 'open' && q.askedAt === T0));
  assert.deepEqual(normalizeQuestions('not a list', T0), []);
  assert.deepEqual(normalizeQuestions(undefined, T0), []);
});

test('a person answers an open question once; unknown, empty and repeat answers are refused', () => {
  const d = tmp(); saveQuestions(d, two());
  assert.equal(answerQuestion(d, 'q1', 'EUR', '2026-12-12T10:01:00Z'), true);
  const q = loadQuestions(d)[0];
  assert.deepEqual([q.status, q.answer, q.answeredBy], ['answered', 'EUR', 'human']);
  assert.equal(answerQuestion(d, 'q1', 'USD'), false, 'already answered');
  assert.equal(answerQuestion(d, 'q9', 'x'), false, 'no such question');
  assert.equal(answerQuestion(d, 'q2', '   '), false, 'empty answer');
  assert.equal(openCount(loadQuestions(d)), 1);
});

test('questions that waited too long take their default, and only those', () => {
  const qs = two();
  qs[1].askedAt = '2026-12-12T10:04:00.000Z';
  const now = new Date('2026-12-12T10:05:00.000Z').getTime();
  assert.equal(expireOpen(qs, now, 5 * 60_000), true);
  assert.deepEqual([qs[0].status, qs[0].answer, qs[0].answeredBy], ['defaulted', 'USD', 'default']);
  assert.equal(qs[1].status, 'open', 'asked a minute ago, still waiting');
  assert.equal(expireOpen(qs, now, 5 * 60_000), false, 'nothing more to expire');
});

test('waiting returns as soon as a person has answered everything', async () => {
  const d = tmp(); saveQuestions(d, two());
  let t = new Date(T0).getTime();
  const sleep = async (ms: number) => { t += ms; if (t > new Date(T0).getTime() + 4000) { answerQuestion(d, 'q1', 'EUR'); answerQuestion(d, 'q2', 'no'); } };
  const qs = await waitForAnswers(d, 300_000, { now: () => t, sleep, pollMs: 2000 });
  assert.deepEqual(qs.map((q) => [q.answer, q.answeredBy]), [['EUR', 'human'], ['no', 'human']]);
});

test('waiting gives up after the timeout and uses the defaults', async () => {
  const d = tmp(); saveQuestions(d, two());
  let t = new Date(T0).getTime();
  const qs = await waitForAnswers(d, 300_000, { now: () => t, sleep: async (ms) => { t += ms; }, pollMs: 60_000 });
  assert.deepEqual(qs.map((q) => [q.answer, q.answeredBy]), [['USD', 'default'], ['yes', 'default']]);
  assert.deepEqual(loadQuestions(d).map((q) => q.status), ['defaulted', 'defaulted'], 'and it is saved');
});

test('the plan is redone only when a person chose something other than the default', () => {
  const a = two(); Object.assign(a[0], { status: 'answered', answer: 'EUR', answeredBy: 'human' });
  assert.equal(needsReplan(a), true);
  const b = two(); Object.assign(b[0], { status: 'answered', answer: 'USD', answeredBy: 'human' });
  assert.equal(needsReplan(b), false, 'same as the default the plan already follows');
  const c = two(); expireOpen(c, new Date(T0).getTime() + 999_999, 1);
  assert.equal(needsReplan(c), false, 'defaults never trigger a replan');
});

test('later agents get the answers as decisions, and FACTORY.md gets one honest line per question', () => {
  const qs = two();
  Object.assign(qs[0], { status: 'answered', answer: 'EUR', answeredBy: 'human' });
  expireOpen(qs, new Date(T0).getTime() + 999_999, 1);
  const block = answersBlock(qs);
  assert.match(block, /USD or EUR\? -> EUR \(a person answered\)/);
  assert.match(block, /Round up\? -> yes \(nobody answered in time/);
  assert.equal(answersBlock(two()), '', 'open questions are not decisions yet');
  const lines = questionLines(qs);
  assert.match(lines[0], /a person answered "EUR" instead of the default "USD"/);
  assert.match(lines[1], /nobody answered in time, decided on purpose to go with "yes"/);
  assert.equal(humanAnswers(qs), 1);
});

const state = (o: Partial<RunState> = {}): RunState => ({
  id: 'r1', team: 't', repo: 'x', backend: 'opencode', started: '', tasks: [{ id: 't1', title: 'A', criteria: [] }], done: [], stuck: [], station: 'plan',
  taskIndex: 0, tests: { pass: 0, total: 0 }, costUsd: 0, tokens: 0, calls: 1, finished: false, stuckOn: '', ...o,
});

test('Factory Floor shows waiting_on_human while a question is open, and counts only answers a person gave', () => {
  const s = state({ waitingOnHuman: true, stuckOn: 'waiting for a person to answer 2 questions' });
  assert.equal(floorStatus(s), 'waiting_on_human');
  assert.match(floorNow(s), /^Waiting for a person: waiting for a person to answer 2 questions/);
  assert.equal(floorStatus(state()), 'working');
  const d = tmp(); fs.writeFileSync(path.join(d, 'ticket.md'), '# t\n\n## Human hint\nuse a regex\n');
  const qs = two(); Object.assign(qs[0], { status: 'answered', answer: 'EUR', answeredBy: 'human' }); expireOpen(qs, new Date(T0).getTime() + 999_999, 1);
  saveQuestions(d, qs);
  assert.equal((buildEvent('heartbeat', state(), d, d) as any).human_interventions, 2, 'one hint + one human answer; the default is not an intervention');
});

test('the run record in FACTORY.md lists the questions under the decisions', () => {
  const d = tmp(); fs.writeFileSync(path.join(d, 'ticket.md'), '# t\n'); fs.writeFileSync(path.join(d, 'events.jsonl'), '');
  const qs = two(); Object.assign(qs[0], { status: 'answered', answer: 'EUR', answeredBy: 'human' }); saveQuestions(d, qs);
  const block = runBlock(gatherFacts(state(), d));
  assert.match(block, /Decisions and why/);
  assert.match(block, /Asked "USD or EUR\?": a person answered "EUR" instead of the default "USD"/);
});

test('the manager is told when to ask, to give a default, and that the plan must already follow it', () => {
  const p = R.managerPrompt('a ticket');
  assert.match(p, /"questions": 0 to 3 questions/);
  assert.match(p, /Never ask about naming, style/);
  assert.match(p, /your plan must already follow it/);
  assert.match(p, /"questions":\[\]/);
});
