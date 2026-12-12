// The factory's trail, written INTO the repo it worked on: factory-logs/<run>/ (every prompt and reply, the event
// trail, cost and state) and FACTORY.md (how it works, how it tested itself, what it decided, where it got stuck).
// Everything is derived from run data, never from what an agent claims. Written after the final checks, so the
// per-task secret scan never sees it; secrets are redacted here with the same scanner.
import fs from 'node:fs';
import path from 'node:path';
import { scanSecrets } from './util.ts';
import { ticketHints } from './decisions.ts';
import { loadQuestions, questionLines } from './questions.ts';
import type { RunState } from '../shared/types.ts';

export const LOGS_DIR = 'factory-logs';
export const MAX_RUNS_IN_FACTORY_MD = 10;

const read = (f: string): string => { try { return fs.readFileSync(f, 'utf8'); } catch { return ''; } };

// ---- prompts and replies, saved as they happen (in the run folder, outside the repo)
export function logCall(runDir: string, role: string, model: string, prompt: string, reply: string): void {
  try {
    const dir = path.join(runDir, 'calls');
    fs.mkdirSync(dir, { recursive: true });
    const n = String(fs.readdirSync(dir).filter((f) => f.endsWith('.prompt.md')).length + 1).padStart(3, '0');
    fs.writeFileSync(path.join(dir, `${n}-${role}.prompt.md`), `<!-- model: ${model} -->\n${prompt}\n`);
    fs.writeFileSync(path.join(dir, `${n}-${role}.reply.md`), `<!-- model: ${model} -->\n${reply}\n`);
  } catch { /* logging must never break a run */ }
}

// ---- secrets: a line the scanner would block in a diff is withheld from the trail
export function redactSecrets(text: string, file = `${LOGS_DIR}/x.md`): string {
  return text.split('\n').map((line) => (scanSecrets(`+++ b/${file}\n+${line}`).length ? '[line withheld: matched the secret scanner]' : line)).join('\n');
}

const COPY = ['ticket.md', 'plan.json', 'interfaces.md', 'events.jsonl', 'cost.csv', 'state.json', 'summary.md'];
// Never the hidden tests: the builder must not be able to read them in a later run.
export function copyTrail(runDir: string, repo: string, runId: string): string[] {
  const out = path.join(repo, LOGS_DIR, runId);
  fs.rmSync(out, { recursive: true, force: true });
  fs.mkdirSync(out, { recursive: true });
  const written: string[] = [];
  const put = (rel: string, body: string) => {
    const dst = path.join(out, rel);
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.writeFileSync(dst, redactSecrets(body, `${LOGS_DIR}/${runId}/${rel}`));
    written.push(`${LOGS_DIR}/${runId}/${rel}`);
  };
  for (const f of COPY) { const body = read(path.join(runDir, f)); if (body) put(f, body); }
  const calls = path.join(runDir, 'calls');
  if (fs.existsSync(calls)) for (const f of fs.readdirSync(calls).sort()) put(`calls/${f}`, read(path.join(calls, f)));
  return written;
}

// ---- FACTORY.md
export interface RunFacts {
  id: string; title: string; models: string[]; calls: number; tokens: number; costUsd: number;
  tasks: Array<{ id: string; title: string; done: boolean; stuck: boolean }>;
  tests: { pass: number; total: number };
  gatesFailed: number; gatesRun: number; reviewsRejected: number; reviews: number; guardReverts: number; retries: number;
  assumptions: string[]; replans: string[]; humanDecisions: string[]; hints: string[]; questions: string[];
  stuck: Array<{ id: string; title: string; reason: string }>;
}

const clip = (s: string, n: number): string => { const t = s.replace(/\s+/g, ' ').trim(); return t.length > n ? t.slice(0, n - 1) + '…' : t; };

export function gatherFacts(state: RunState, runDir: string, decisionsText = ''): RunFacts {
  const events: any[] = read(path.join(runDir, 'events.jsonl')).split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
  const ticket = read(path.join(runDir, 'ticket.md'));
  let plan: any = {}; try { plan = JSON.parse(read(path.join(runDir, 'plan.json'))); } catch { /* none yet */ }
  const reviewEvents = events.filter((e) => e.type === 'agent' && e.role === 'reviewer');
  const gates = events.filter((e) => e.type === 'gate' && typeof e.ok === 'boolean');
  return {
    id: state.id,
    title: clip((ticket.split('\n').find((l) => l.trim()) || state.id).replace(/^#+\s*/, ''), 100),
    models: [...new Set(events.filter((e) => e.type === 'agent' && e.model).map((e) => String(e.model)))],
    calls: state.calls, tokens: state.tokens, costUsd: state.costUsd,
    tasks: state.tasks.map((t) => ({ id: t.id, title: t.title, done: state.done.includes(t.id), stuck: state.stuck.some((s) => s.id === t.id) })),
    tests: state.tests,
    gatesRun: gates.length, gatesFailed: gates.filter((e) => !e.ok).length,
    reviews: reviewEvents.length, reviewsRejected: reviewEvents.filter((e) => /^Rejected/.test(e.summary || '')).length,
    guardReverts: events.filter((e) => e.type === 'guard' && /reverted/.test(e.msg || '')).length,
    retries: events.filter((e) => e.type === 'retry').length,
    assumptions: (Array.isArray(plan.assumptions) ? plan.assumptions : []).map((a: unknown) => clip(String(a), 200)),
    replans: (state.replans || []).map((r) => `${r.from} was split into ${r.to.join(', ')}: ${clip(r.reason, 160)}`),
    humanDecisions: decisionsText.split('\n').map((l) => l.replace(/^[-\s]+/, '').trim()).filter((l) => l && !/^#/.test(l) && !/^Binding for every agent/i.test(l) && !/^For (every project|this project|this ticket)/.test(l)).map((l) => clip(l, 200)),
    hints: ticketHints(ticket).map((h) => clip(h, 200)),
    questions: questionLines(loadQuestions(runDir)).map((l) => clip(l, 300)),
    stuck: state.stuck.map((s) => ({ id: s.id, title: s.title, reason: clip(s.reason, 240) })),
  };
}

const HEADER = `# FACTORY.md

This repository was changed by an automated software factory. This page says how it works, how it tested its own
work, which decisions it made and why, and where it got stuck. The full trail (every prompt and reply) is in
\`factory-logs/\`, and every change is a commit by one of the factory's own agents.

## How it works

A ticket goes through fixed stages, each done by a different agent so that nobody marks their own homework:

1. **plan**: the manager reads the ticket and the repo, finds the install, build, test and lint commands, splits the
   work into small tasks with acceptance criteria, and lists its assumptions. An unclear ticket stops here as a question for a person.
2. **test-author**: the tester writes tests for one task from its acceptance criteria only, never from the code.
   Those tests are kept hidden from the builder.
3. **build**: the builder implements the task. If it touches the tests, the change is reverted.
4. **gates**: build, lint and the full test suite run, plus a secret scan of the diff. A failure goes back to the builder with the output.
5. **review**: a separate reviewer checks the diff against the project rules.
6. **supervisor**: when a task keeps failing, a supervisor retries with guidance, splits the task, or asks a person.
7. **final-checks**: the whole suite runs again on the finished branch. Then the factory opens a pull request and merges it.

## How it tests its own work

- Tests come from the acceptance criteria, written by an agent that does not write the code.
- Every task must pass its own tests and the whole existing suite before the next one starts.
- A second agent reviews every change. Test edits by the builder and non-test edits by the tester are reverted.
- The numbers below are read from the run record, not from what an agent says.

## Runs
`;

export function runBlock(f: RunFacts): string {
  const L: string[] = [];
  L.push(`<!-- run:${f.id} -->`, `### Run ${f.id}: ${f.title}`, '');
  L.push(`- Models: ${f.models.join(', ') || 'none recorded'}; ${f.calls} calls, ${f.tokens.toLocaleString('en-US')} tokens, $${f.costUsd.toFixed(2)}`);
  L.push(`- Tasks: ${f.tasks.filter((t) => t.done).length} of ${f.tasks.length} done`);
  for (const t of f.tasks) L.push(`  - [${t.done ? 'x' : ' '}] ${t.id} ${t.title}${t.stuck ? ' (stuck)' : ''}`);
  L.push(`- Tests: ${f.tests.pass} of ${f.tests.total} passing; ${f.gatesFailed} of ${f.gatesRun} gate runs failed and were sent back; reviewer rejected ${f.reviewsRejected} of ${f.reviews} reviews; ${f.guardReverts} guarded edits reverted; ${f.retries} retries`);
  if (f.assumptions.length || f.replans.length || f.humanDecisions.length || f.questions.length) {
    L.push('- Decisions and why:');
    for (const a of f.assumptions) L.push(`  - Assumed: ${a}`);
    for (const q of f.questions) L.push(`  - ${q}`);
    for (const r of f.replans) L.push(`  - Replanned: ${r}`);
    for (const d of f.humanDecisions) L.push(`  - A person decided: ${d}`);
  }
  if (f.stuck.length || f.hints.length) {
    L.push('- Where it got stuck, and what a person did:');
    for (const s of f.stuck) L.push(`  - Stuck on ${s.id} (${s.title}): ${s.reason}`);
    for (const h of f.hints) L.push(`  - A person hinted: ${h}`);
  }
  L.push(`- Full prompts and replies: \`${LOGS_DIR}/${f.id}/\``, `<!-- /run:${f.id} -->`);
  return L.join('\n');
}

// Rebuilds the page: fixed header, then this run's block replaced (or added), newest last, capped to the last few runs.
export function renderFactoryMd(existing: string, f: RunFacts, max = MAX_RUNS_IN_FACTORY_MD): string {
  const blocks = new Map<string, string>();
  for (const m of existing.matchAll(/<!-- run:(\S+) -->[\s\S]*?<!-- \/run:\1 -->/g)) blocks.set(m[1], m[0]);
  blocks.delete(f.id);
  blocks.set(f.id, runBlock(f));
  const kept = [...blocks.values()].slice(-max);
  return HEADER + '\n' + kept.join('\n\n') + '\n';
}

export function writeTrail(o: { repo: string; runDir: string; runId: string; state: RunState; decisionsText?: string }): string[] {
  const written = copyTrail(o.runDir, o.repo, o.runId);
  const file = path.join(o.repo, 'FACTORY.md');
  fs.writeFileSync(file, renderFactoryMd(read(file), gatherFacts(o.state, o.runDir, o.decisionsText)));
  return [...written, 'FACTORY.md'];
}
