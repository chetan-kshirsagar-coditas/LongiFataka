// Reports the run to Factory Floor (the buildathon big screen). Everything here is derived from run data
// (state.json, events.jsonl, ticket.md), never from agent claims. Reporting must never break a run.
import fs from 'node:fs';
import path from 'node:path';
import { git } from './util.ts';
import { humanAnswers, loadQuestions } from './questions.ts';
import type { FloorRecord, RunState } from '../shared/types.ts';

// Our stations, in order. 'init' is folded into 'plan'; 'done' is sent as its own message type.
export const STAGES = ['plan', 'install', 'test-author', 'build', 'gates', 'review', 'supervisor', 'final-checks', 'deploy'];
export type FloorStatus = 'working' | 'blocked' | 'waiting_on_human' | 'done';

export interface FloorTarget { url: string; token: string }

// FACTORY_FLOOR_URL is the server address (http://host:8787) or the full endpoint; FACTORY_TOKEN is the team token.
// Without both, reporting is off.
export function floorTarget(env: NodeJS.ProcessEnv = process.env): FloorTarget | null {
  const base = (env.FACTORY_FLOOR_URL || '').trim().replace(/\/+$/, '');
  const token = (env.FACTORY_TOKEN || '').trim();
  if (!base || !token) return null;
  return { url: base.endsWith('/v1/events') ? base : base + '/v1/events', token };
}

// 'done' means the run ended, so it stays on the last real stage; 'init' (and anything unknown) is the first.
// Loads the factory's own .env (gitignored). Variables already set in the shell win. A missing file is fine.
export function loadEnv(file: string): boolean {
  try { process.loadEnvFile(file); return true; } catch { return false; }
}

// The environment a run gets. With reporting switched off the token is blanked, so the run sends nothing (and never a
// "done" that would put a finish time on the big screen). It only affects runs that START after the switch.
export function reportingEnv(on: boolean, env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  return on ? { ...env } : { ...env, FACTORY_TOKEN: '' };
}

// A run that has ended reports the stage it ended in, not "done".
export const stageOf = (s: { station: string; lastStation?: string }): string => floorStage(s.station === 'done' && s.lastStation ? s.lastStation : s.station);
export const floorStage = (station: string): string => (STAGES.includes(station) ? station : station === 'done' ? 'final-checks' : 'plan');

export function floorStatus(s: RunState): FloorStatus {
  if (!s.finished) return s.waitingOnHuman ? 'waiting_on_human' : 'working';
  if (s.result === 'merged' || s.result?.startsWith('pr-open')) return 'done';
  // A contradictory ticket or a task the factory gave up on is a question for a person; anything else is a dead end.
  return s.stuck.length || s.result?.startsWith('needs-human') ? 'waiting_on_human' : 'blocked';
}

const clip = (s: string, n: number): string => (s.length > n ? s.slice(0, n - 1) + '…' : s);

// One line for the big screen (max 200 chars).
export function floorNow(s: RunState): string {
  if (!s.finished && s.waitingOnHuman) return clip('Waiting for a person: ' + (s.stuckOn || 'a question'), 200);
  if (s.finished) return clip(s.stuckOn || s.result || 'finished', 200);
  const t = s.tasks[s.taskIndex];
  const where = t ? `Task ${s.taskIndex + 1}/${s.tasks.length}: ${t.title}` : 'Planning the ticket';
  return clip(s.stuckOn ? `${where} (${s.stuckOn})` : `${where} [${s.station}]`, 200);
}

// Running totals per model from the run's own event trail. We only record a combined token count per call,
// so it goes in input_tokens; cost_usd is exact where the backend reports it (0 for free models).
export function modelUsage(eventsJsonl: string): Array<{ model: string; input_tokens: number; cost_usd: number }> {
  const by = new Map<string, { model: string; input_tokens: number; cost_usd: number }>();
  for (const line of eventsJsonl.split('\n')) {
    if (!line.trim()) continue;
    let e: any; try { e = JSON.parse(line); } catch { continue; }
    if (e.type !== 'agent' || !e.model) continue;
    const m = by.get(e.model) || { model: e.model, input_tokens: 0, cost_usd: 0 };
    m.input_tokens += e.tokens || 0; m.cost_usd += e.costUsd || 0;
    by.set(e.model, m);
  }
  return [...by.values()].map((m) => ({ ...m, cost_usd: Math.round(m.cost_usd * 1e4) / 1e4 }));
}

// Every "## Human hint" a person added to the ticket mid-run counts as one intervention.
export const countInterventions = (ticketMd: string): number => (ticketMd.match(/^## Human hint/gm) || []).length;

const read = (f: string): string => { try { return fs.readFileSync(f, 'utf8'); } catch { return ''; } };

export function floorLinks(s: RunState, repo: string): Record<string, string> {
  const links: Record<string, string> = {};
  const remote = git(['remote', 'get-url', 'origin'], repo);
  if (remote.ok && /^https?:\/\//.test(remote.out)) links.repo = remote.out.replace(/\.git$/, '');
  if (s.prUrl) links.pr = s.prUrl;
  if (s.deploy && /^https?:\/\//.test(s.deploy)) links.deploy = s.deploy;
  return links;
}

export function buildEvent(type: string, s: RunState, runDir: string, repo: string, extra: Record<string, unknown> = {}): Record<string, unknown> {
  const events = read(path.join(runDir, 'events.jsonl'));
  return {
    type,
    stage: stageOf(s),
    status: floorStatus(s),
    now: floorNow(s),
    progress: { done: s.done.length, total: s.tasks.length },
    tests: { passed: s.tests.pass, failed: Math.max(0, s.tests.total - s.tests.pass) },
    agents_active: s.finished ? 0 : 1,
    // Hints a person typed, plus every question a person answered themselves (defaults are not interventions).
    human_interventions: countInterventions(read(path.join(runDir, 'ticket.md'))) + humanAnswers(loadQuestions(runDir)),
    links: floorLinks(s, repo),
    usage: { llm_calls: s.calls, by_model: modelUsage(events) },
    ...extra,
  };
}

// Every message we send is appended here, with the server's answer, so the board can show exactly what went out.
// The token is never written.
export const FLOOR_LOG = path.resolve(import.meta.dirname, '..', 'board', 'floor-sent.jsonl');
const LOG_MAX_BYTES = 2_000_000;

export function logFloor(file: string, rec: FloorRecord): void {
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    if (fs.existsSync(file) && fs.statSync(file).size > LOG_MAX_BYTES) fs.writeFileSync(file, readFloorLog(file, 500).reverse().map((r) => JSON.stringify(r)).join('\n') + '\n');
    fs.appendFileSync(file, JSON.stringify(rec) + '\n');
  } catch { /* logging must never break a run */ }
}

// Newest first.
export function readFloorLog(file: string, limit = 300): FloorRecord[] {
  const out: FloorRecord[] = [];
  const lines = read(file).split('\n');
  for (let i = lines.length - 1; i >= 0 && out.length < limit; i--) {
    if (!lines[i].trim()) continue;
    try { out.push(JSON.parse(lines[i]) as FloorRecord); } catch { /* skip a torn line */ }
  }
  return out;
}

export interface PostOptions { fetchImpl?: typeof fetch; logFile?: string; run?: string }

// Never throws; a short timeout keeps a dead server from stalling the factory.
export async function postFloor(target: FloorTarget | null, event: Record<string, unknown>, o: PostOptions = {}): Promise<boolean> {
  if (!target) return false;
  const rec: FloorRecord = { t: new Date().toISOString(), run: o.run, type: String(event.type), ok: false, status: 0, event };
  try {
    const r = await (o.fetchImpl || fetch)(target.url, {
      method: 'POST',
      headers: { Authorization: `Bearer ${target.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(event),
      signal: AbortSignal.timeout(5000),
    });
    rec.status = r.status; rec.ok = r.status === 202;
    if (!rec.ok) rec.reply = (await r.text().catch(() => '')).slice(0, 500);
  } catch (e) { rec.error = (e as Error).message.slice(0, 200); }
  logFloor(o.logFile || FLOOR_LOG, rec);
  return rec.ok;
}

export const pipelineEvent = (s: RunState): Record<string, unknown> => ({ type: 'pipeline', stages: STAGES, stage: stageOf(s), status: 'working' });

// The finishing message: "done" only when the work really merged or a PR is open. A stuck run reports its
// status instead, so the screen shows it needs a person and is not counted as finished.
export function finalEvent(s: RunState, runDir: string, repo: string): Record<string, unknown> {
  const status = floorStatus(s);
  if (status === 'done') {
    const msg = `${s.result === 'merged' ? 'Merged' : 'PR open'}: ${s.done.length}/${s.tasks.length} tasks, ${s.tests.pass}/${s.tests.total} tests passing`;
    return buildEvent('done', s, runDir, repo, { status: 'done', message: msg });
  }
  return buildEvent('stage_change', s, runDir, repo);
}
