// Our "Multica": a board where tickets are assigned to the factory. Zero runtime deps. localhost only.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { callAgent } from '../factory/llm.ts';
import { loadEnv, floorTarget, readFloorLog, reportingEnv, postFloor, STAGES, FLOOR_LOG } from '../factory/floor.ts';
import { idleEvent, lastReportedStatus, shouldSendIdle } from '../factory/idle.ts';
import { DEFAULT_QUESTION_TIMEOUT_MS, answerQuestion, loadQuestions, openCount } from '../factory/questions.ts';
import { extractJson } from '../factory/util.ts';
import { epicPrompt } from '../factory/roles.ts';
import { appendDecision } from '../factory/decisions.ts';
import type { FloorResponse, BoardResponse, Card, Column, EventType, FactoryConfig, MergeMode, Project, RunEvent, RunState, Sprint, SprintCard, Ticket, TicketDetail } from '../shared/types.ts';

const ROOT = path.resolve(import.meta.dirname, '..');
loadEnv(path.join(ROOT, '.env')); // FACTORY_FLOOR_URL / FACTORY_TOKEN; children (CLI runs, reporter) inherit them
const RUNS = path.join(ROOT, 'runs');
const BOARD = path.join(ROOT, 'board');
const WEB = path.join(ROOT, 'web', 'dist');
const WORK = path.join(ROOT, 'workspaces');
const CLI = path.join(ROOT, 'factory', 'cli.ts');
const PORT = Number(process.env.PORT) || 4747;
fs.mkdirSync(path.join(BOARD, 'tickets'), { recursive: true });

interface Db { next: number; nextProject: number; nextSprint: number; nextOrder: number; autopilot: boolean; floorReporting: boolean; backend: string; projects: Project[]; sprints: Sprint[]; tickets: Ticket[] }

const readJson = <T>(f: string): T | null => { try { return JSON.parse(fs.readFileSync(f, 'utf8')) as T; } catch { return null; } };
const readTxt = (f: string): string => { try { return fs.readFileSync(f, 'utf8'); } catch { return ''; } };
const dbFile = path.join(BOARD, 'db.json');
const db: Db = Object.assign({ next: 1, nextProject: 1, nextSprint: 1, nextOrder: 1, autopilot: false, floorReporting: true, backend: 'claude-cli', projects: [], sprints: [], tickets: [] }, readJson<Partial<Db>>(dbFile) || {});
for (const t of db.tickets) if (t.order == null) t.order = db.nextOrder++;
const save = () => fs.writeFileSync(dbFile, JSON.stringify(db, null, 2));
const procs = new Map<number, ChildProcess>();
const reporting = new Map<number, boolean>(); // per running ticket: does its run report to Factory Floor itself?
const stateOf = (t: Ticket): RunState | null => (t.runId ? readJson<RunState>(path.join(RUNS, t.runId, 'state.json')) : null);

// Recover after a server restart: runs that never finished are "interrupted".
for (const t of db.tickets) { const s = stateOf(t); if (t.runId && s && !s.finished) t.interrupted = true; }
save();

function columnOf(t: Ticket, s: RunState | null): Column {
  if (!t.runId) return 'backlog';
  if (!s) return procs.has(t.id) ? 'planning' : 'attention';
  if (s.waitingOnHuman && !s.finished && procs.has(t.id)) return 'attention'; // paused on a question for a person
  if (s.finished) return s.result === 'merged' ? 'done' : s.result?.startsWith('pr-open') ? 'review' : 'attention';
  if (t.interrupted && !procs.has(t.id)) return 'attention';
  if (['plan', 'install', 'init'].includes(s.station)) return 'planning';
  if (['review', 'final-checks'].includes(s.station)) return 'review';
  return 'building';
}

function cardOf(t: Ticket): Card {
  const s = stateOf(t);
  return {
    id: t.id, sprintId: t.sprintId, order: t.order, title: t.title, repo: t.repo, runId: t.runId, project: db.projects.find((p) => p.id === t.projectId)?.name, prUrl: s?.prUrl, deploy: s?.deploy, column: columnOf(t, s), station: s?.station, running: procs.has(t.id),
    tests: s?.tests, costUsd: s?.costUsd || 0, done: s?.done.length || 0, total: s?.tasks.length || 0,
    openQuestions: t.runId ? openCount(loadQuestions(path.join(RUNS, t.runId))) : 0,
    stuck: s?.stuck || [], stuckOn: s?.stuckOn || (t.interrupted && !procs.has(t.id) ? 'interrupted' : ''), result: s?.result || '',
    created: t.created, started: s?.started, ended: s?.ended, tokens: s?.tokens, calls: s?.calls, branch: t.runId ? `factory/${t.runId}` : undefined,
  };
}

function start(t: Ticket, retry: boolean): void {
  if (procs.has(t.id)) return;
  t.runId = t.runId || `T${t.id}-${Date.now().toString(36)}`;
  t.interrupted = false;
  const ticketFile = path.join(BOARD, 'tickets', `${t.id}.md`);
  if (!fs.existsSync(ticketFile)) fs.writeFileSync(ticketFile, `# ${t.title}\n\n${t.body}\n`);
  const args = [CLI, 'run', '--repo', t.repo, '--resume', t.runId, '--ticket', ticketFile, '--backend', db.backend];
  const proj = db.projects.find((p) => p.id === t.projectId);
  if (proj) { args.push('--merge', proj.merge); if (proj.deployCommand) args.push('--deploy', proj.deployCommand); }
  if (retry) args.push('--retry-stuck');
  const out = fs.openSync(path.join(BOARD, 'tickets', `${t.id}.log`), 'a');
  const child = spawn(process.execPath, args, { stdio: ['ignore', out, out], windowsHide: true, env: reportingEnv(db.floorReporting !== false) });
  procs.set(t.id, child);
  reporting.set(t.id, db.floorReporting !== false && !!floorTarget());
  child.on('exit', () => { procs.delete(t.id); reporting.delete(t.id); });
  save();
}

// Connect a GitHub repo (owner/name or URL, cloned into ./workspaces) or an existing local folder.
function addProject(source: string, merge: MergeMode, deployCommand?: string): Project {
  source = source.trim();
  if (!source || source.startsWith('-')) throw new Error('Enter a GitHub repo (owner/name or URL) or a local folder');
  let repo: string;
  if (fs.existsSync(source) && fs.statSync(source).isDirectory()) repo = path.resolve(source);
  else {
    const name = source.replace(/\.git$/, '').split(/[/:\\]/).filter(Boolean).pop() as string;
    repo = path.join(WORK, name);
    if (!fs.existsSync(path.join(repo, '.git'))) {
      fs.mkdirSync(WORK, { recursive: true });
      const r = spawnSync('gh', ['repo', 'clone', source, repo], { encoding: 'utf8' });
      if (r.status !== 0) throw new Error('Clone failed: ' + ((r.stderr || r.stdout || '') as string).trim().slice(0, 300));
    }
  }
  const origin = spawnSync('git', ['remote', 'get-url', 'origin'], { cwd: repo, encoding: 'utf8' });
  const p: Project = { id: db.nextProject++, name: path.basename(repo), repo, remote: origin.status === 0 ? origin.stdout.trim() : undefined, merge, deployCommand: deployCommand?.trim() || undefined };
  db.projects.push(p); save();
  return p;
}

const byOrder = (a: Ticket, b: Ticket) => a.order - b.order;
const activeSprint = (): Sprint | undefined => db.sprints.find((s) => s.status === 'active');

function sprintCard(s: Sprint): SprintCard {
  const cards = db.tickets.filter((t) => t.sprintId === s.id).sort(byOrder).map(cardOf);
  const blocked = s.status === 'active' ? cards.find((c) => c.column === 'attention' && !c.running) : undefined;
  return { ...s, total: cards.length, merged: cards.filter((c) => c.column === 'done').length, running: cards.filter((c) => c.running).length, attention: cards.filter((c) => c.column === 'attention').length, costUsd: cards.reduce((n, c) => n + c.costUsd, 0), blockedBy: blocked?.id };
}

// Autopilot: runs the ACTIVE SPRINT in order, one ticket at a time. It pauses while a ticket needs a human,
// because the tickets after it usually build on it.
setInterval(() => {
  if (!db.autopilot || procs.size) return;
  const s = activeSprint();
  if (!s || sprintCard(s).blockedBy) return;
  const next = db.tickets.filter((t) => t.sprintId === s.id && !t.runId).sort(byOrder)[0];
  if (next) start(next, false);
}, 3000);

// Planner: turn one goal into an ordered set of tickets for a sprint.
async function planSprint(sprint: Sprint, goal: string, projectId: number): Promise<Ticket[]> {
  const proj = db.projects.find((p) => p.id === projectId);
  if (!proj) throw new Error('Choose a project first');
  const cfg = JSON.parse(fs.readFileSync(path.join(ROOT, 'factory.json'), 'utf8')) as FactoryConfig;
  cfg.backend = db.backend as FactoryConfig['backend'];
  const existing = db.tickets.filter((t) => t.sprintId === sprint.id).map((t) => t.title);
  const r = await callAgent(cfg, 'manager', epicPrompt(goal, existing), proj.repo);
  const json = extractJson<{ tickets?: Array<{ title?: string; body?: string }> }>(r.text);
  const items = (json?.tickets || []).filter((t) => t.title).slice(0, 12);
  if (!items.length) throw new Error('The planner returned no tickets. Try rewording the goal.');
  const made: Ticket[] = items.map((t) => ({ id: db.next++, projectId: proj.id, sprintId: sprint.id, order: db.nextOrder++, title: String(t.title), body: String(t.body || ''), repo: proj.repo, created: new Date().toISOString() }));
  db.tickets.push(...made); save();
  return made;
}

const readBody = (req: http.IncomingMessage): Promise<Record<string, any>> =>
  new Promise((resolve) => {
    let b = '';
    req.on('data', (c) => (b += c));
    req.on('end', () => { try { resolve(JSON.parse(b || '{}')); } catch { resolve({}); } });
  });

const COMMENT_TYPES = new Set<EventType>(['agent', 'gate', 'retry', 'stuck', 'guard', 'error']);
const MIME: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json' };

function serveStatic(urlPath: string, res: http.ServerResponse): void {
  let file = path.join(WEB, urlPath === '/' ? 'index.html' : urlPath);
  if (!file.startsWith(WEB) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(WEB, 'index.html');
  if (!fs.existsSync(file)) { res.writeHead(503, { 'content-type': 'text/plain' }); res.end('UI not built. Run: npm run build'); return; }
  res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream' });
  fs.createReadStream(file).pipe(res);
}

// Factory Floor heartbeat while no run is reporting (idle, between tickets, waiting on a person). A reporting run sends its own.
async function idleBeat(first = false): Promise<void> {
  const target = floorTarget();
  const reportingRunActive = [...reporting.values()].some(Boolean);
  if (!target || !shouldSendIdle({ configured: true, on: db.floorReporting !== false, reportingRunActive })) return;
  const lastStatus = lastReportedStatus(readFloorLog(FLOOR_LOG, 20));
  const needYou = db.tickets.filter((t) => columnOf(t, stateOf(t)) === 'attention').length;
  const ev = idleEvent({ needYou, lastStatus });
  if (!ev) return;
  if (first) await postFloor(target, { type: 'pipeline', stages: STAGES }, { run: 'board' }); // the tile learns our stages as soon as the board starts
  await postFloor(target, ev, { run: 'board' });
}
setTimeout(() => void idleBeat(true), 5000);
setInterval(() => void idleBeat(), 60000);

http.createServer(async (req, res) => {
  const url = new URL(req.url || '/', 'http://x');
  const send = (o: unknown, code = 200) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)); };
  try {
    if (!url.pathname.startsWith('/api/')) return serveStatic(url.pathname, res);

    if (url.pathname === '/api/board') {
      const body: BoardResponse = { autopilot: db.autopilot, floorReporting: db.floorReporting !== false, backend: db.backend, busy: procs.size > 0, projects: db.projects, sprints: db.sprints.map(sprintCard), tickets: db.tickets.map(cardOf) };
      return send(body);
    }
    if (url.pathname === '/api/floor') {
      // What the factory sent to Factory Floor and what it answered. The token is never part of this.
      const target = floorTarget();
      const on = db.floorReporting !== false;
      const body: FloorResponse = { enabled: !!target && on, configured: !!target, on, endpoint: target?.url || '', messages: readFloorLog(FLOOR_LOG, 300) };
      return send(body);
    }
    if (url.pathname === '/api/tickets' && req.method === 'POST') {
      const b = await readBody(req);
      const proj = db.projects.find((p) => p.id === Number(b.projectId));
      const repo = proj?.repo || (b.repo ? String(b.repo) : '');
      if (!b.title || !repo) return send({ error: 'title and a project are required' }, 400);
      const sprint = db.sprints.find((x) => x.id === Number(b.sprintId) && x.status !== 'completed');
      const t: Ticket = { id: db.next++, projectId: proj?.id, sprintId: sprint?.id, order: db.nextOrder++, title: String(b.title), body: String(b.body || ''), repo, created: new Date().toISOString() };
      db.tickets.push(t); save();
      return send(cardOf(t));
    }
    if (url.pathname === '/api/sprints' && req.method === 'POST') {
      const b = await readBody(req);
      if (!b.name) return send({ error: 'Give the sprint a name' }, 400);
      const s: Sprint = { id: db.nextSprint++, name: String(b.name), goal: String(b.goal || ''), status: 'planned', created: new Date().toISOString() };
      db.sprints.push(s); save();
      return send(sprintCard(s));
    }
    const sm = url.pathname.match(/^\/api\/sprints\/(\d+)\/(start|complete|plan)$/);
    if (sm && req.method === 'POST') {
      const s = db.sprints.find((x) => x.id === +sm[1]);
      if (!s) return send({ error: 'sprint not found' }, 404);
      const b = await readBody(req);
      if (sm[2] === 'start') {
        if (s.status !== 'planned') return send({ error: 'Only a planned sprint can be started' }, 400);
        const other = activeSprint();
        if (other) return send({ error: `Complete "${other.name}" first. Only one sprint runs at a time.` }, 400);
        s.status = 'active'; s.started = new Date().toISOString(); save();
        return send({ ok: true });
      }
      if (sm[2] === 'complete') {
        if (s.status !== 'active') return send({ error: 'Only the active sprint can be completed' }, 400);
        if (db.tickets.some((t) => t.sprintId === s.id && procs.has(t.id))) return send({ error: 'A ticket is still running. Wait for it to finish.' }, 400);
        const carry = db.sprints.find((x) => x.id === Number(b.carryTo) && x.status === 'planned');
        for (const t of db.tickets) {
          if (t.sprintId !== s.id) continue;
          const c = cardOf(t);
          if (c.column !== 'done') t.sprintId = carry?.id; // unfinished work moves on, finished work stays in this sprint's history
        }
        s.status = 'completed'; s.ended = new Date().toISOString(); save();
        return send({ ok: true });
      }
      if (s.status === 'completed') return send({ error: 'This sprint is completed' }, 400);
      try { return send({ created: (await planSprint(s, String(b.goal || s.goal), Number(b.projectId))).length }); }
      catch (e) { return send({ error: (e as Error).message }, 400); }
    }
    const tm = url.pathname.match(/^\/api\/tickets\/(\d+)\/sprint$/);
    if (tm && req.method === 'POST') {
      const t = db.tickets.find((x) => x.id === +tm[1]);
      if (!t) return send({ error: 'not found' }, 404);
      if (procs.has(t.id)) return send({ error: 'This ticket is running' }, 400);
      const b = await readBody(req);
      if (b.move === 'up' || b.move === 'down') {
        const peers = db.tickets.filter((x) => x.sprintId === t.sprintId && !x.runId === !t.runId).sort(byOrder);
        const i = peers.findIndex((x) => x.id === t.id), j = b.move === 'up' ? i - 1 : i + 1;
        if (peers[j]) { const tmp = peers[j].order; peers[j].order = t.order; t.order = tmp; }
      } else {
        const target = b.sprintId == null ? undefined : db.sprints.find((x) => x.id === Number(b.sprintId) && x.status !== 'completed');
        if (b.sprintId != null && !target) return send({ error: 'Choose a sprint that is not completed' }, 400);
        t.sprintId = target?.id; t.order = db.nextOrder++;
      }
      save();
      return send({ ok: true });
    }
    if (url.pathname === '/api/projects' && req.method === 'POST') {
      const b = await readBody(req);
      try { return send(addProject(String(b.source || ''), b.merge === 'pr' ? 'pr' : 'auto', b.deployCommand ? String(b.deployCommand) : undefined)); }
      catch (e) { return send({ error: (e as Error).message }, 400); }
    }
    let m = url.pathname.match(/^\/api\/tickets\/(\d+)$/);
    if (m) {
      const t = db.tickets.find((x) => x.id === +m![1]);
      if (!t) return send({ error: 'not found' }, 404);
      const d = path.join(RUNS, t.runId || '_');
      const events = readTxt(path.join(d, 'events.jsonl')).trim().split('\n')
        .map((l): RunEvent | null => { try { return JSON.parse(l) as RunEvent; } catch { return null; } })
        .filter((e): e is RunEvent => !!e && COMMENT_TYPES.has(e.type)).slice(-150);
      const questionTimeoutMs = readJson<FactoryConfig>(path.join(ROOT, 'factory.json'))?.questionTimeoutMs ?? DEFAULT_QUESTION_TIMEOUT_MS;
      const detail: TicketDetail = { ticket: t, questions: loadQuestions(d), questionTimeoutMs, card: cardOf(t), state: stateOf(t), status: readTxt(path.join(d, 'status.md')), events, log: readTxt(path.join(BOARD, 'tickets', `${t.id}.log`)).slice(-2000) };
      return send(detail);
    }
    m = url.pathname.match(/^\/api\/tickets\/(\d+)\/answer$/);
    if (m && req.method === 'POST') {
      const t = db.tickets.find((x) => x.id === +m![1]);
      if (!t || !t.runId) return send({ error: 'not found' }, 404);
      const b = await readBody(req);
      if (!answerQuestion(path.join(RUNS, t.runId), String(b.questionId || ''), String(b.answer || ''))) return send({ error: 'that question is not open any more, or the answer is empty' }, 409);
      return send({ ok: true });
    }
    m = url.pathname.match(/^\/api\/tickets\/(\d+)\/(start|retry|hint)$/);
    if (m && req.method === 'POST') {
      const t = db.tickets.find((x) => x.id === +m![1]);
      if (!t) return send({ error: 'not found' }, 404);
      const b = await readBody(req);
      if (m[2] === 'hint' && b.text && t.runId) fs.appendFileSync(path.join(RUNS, t.runId, 'ticket.md'), `\n\n## Human hint\n${String(b.text)}\n`);
      // "Remember": keep the decision for every later ticket of this project, not just this run.
      if (m[2] === 'hint' && b.text && b.remember) appendDecision(ROOT, t.repo, String(b.text));
      start(t, m[2] !== 'start');
      return send({ ok: true });
    }
    if (url.pathname === '/api/settings' && req.method === 'POST') {
      const b = await readBody(req);
      if (typeof b.autopilot === 'boolean') db.autopilot = b.autopilot;
      if (typeof b.floorReporting === 'boolean') db.floorReporting = b.floorReporting;
      if (b.backend === 'claude-cli' || b.backend === 'opencode') db.backend = b.backend;
      save();
      return send({ ok: true });
    }
    res.writeHead(404); res.end();
  } catch (e) { send({ error: String(e) }, 500); }
}).listen(PORT, '127.0.0.1', () => console.log(`LongiFataka board: http://localhost:${PORT}`));
