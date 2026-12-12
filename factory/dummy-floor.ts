// A stand-in for the organisers' Factory Floor server, for testing our reporting locally (no dependencies).
// Follows reporting-guide.pdf: POST /v1/events with a bearer token; 202 / 400 / 401 / 429; one tile for the team.
// Run: npm run floor:dummy      then open http://127.0.0.1:8787 to see the tile.
import http from 'node:http';
import { pathToFileURL } from 'node:url';

const TYPES = ['heartbeat', 'pipeline', 'stage_change', 'human_intervention', 'artifact', 'done'];
const STATUSES = ['working', 'blocked', 'waiting_on_human', 'done'];
export const STALL_MS = 3 * 60 * 1000;
export const RATE_PER_MIN = 30;
const MAX_BODY = 32 * 1024;

export interface Tile {
  stages: string[]; stage: string; status: string; now: string; message: string;
  progress?: { done: number; total: number }; tests?: { passed: number; failed: number };
  agents_active?: number; human_interventions?: number; links: Record<string, string>; usage?: unknown;
  lastSeen: number; finishedAt?: number; messages: number;
}

// Returns the list of problems with an event; empty means it is fine.
export function validate(e: any, stages: string[]): string[] {
  const p: string[] = [];
  if (!e || typeof e !== 'object' || Array.isArray(e)) return ['body must be a JSON object'];
  if (!TYPES.includes(e.type)) p.push(`type must be one of ${TYPES.join(', ')}`);
  let effective = stages;
  if (e.stages !== undefined) {
    const s = e.stages;
    if (!Array.isArray(s) || s.length < 1 || s.length > 20) p.push('stages must be 1 to 20 names');
    else {
      if (s.some((x: unknown) => typeof x !== 'string' || !x || x.length > 30)) p.push('each stage name must be a string of 1 to 30 characters');
      else if (new Set(s.map((x: string) => x.toLowerCase())).size !== s.length) p.push('stage names must not repeat');
      else effective = s;
    }
  }
  if (e.stage !== undefined && !effective.some((x) => x.toLowerCase() === String(e.stage).toLowerCase())) p.push(`stage "${e.stage}" is not in your stages`);
  if (e.status !== undefined && !STATUSES.includes(e.status)) p.push(`status must be one of ${STATUSES.join(', ')}`);
  if (e.now !== undefined && (typeof e.now !== 'string' || e.now.length > 200)) p.push('now must be a string of at most 200 characters');
  if (e.message !== undefined && typeof e.message !== 'string') p.push('message must be a string');
  if (e.progress !== undefined && !(Number.isFinite(e.progress?.done) && Number.isFinite(e.progress?.total))) p.push('progress needs numeric done and total');
  if (e.tests !== undefined && !(Number.isFinite(e.tests?.passed) && Number.isFinite(e.tests?.failed))) p.push('tests needs numeric passed and failed');
  if (e.links !== undefined && (typeof e.links !== 'object' || Object.keys(e.links).length > 5)) p.push('links must be an object of up to 5 URLs');
  if (e.usage?.by_model !== undefined && !Array.isArray(e.usage.by_model)) p.push('usage.by_model must be a list');
  return p;
}

export function createFloorServer(opts: { token: string; now?: () => number; log?: (line: string) => void }): { server: http.Server; tile: () => Tile | null; finishPlace: () => number | null } {
  const clock = opts.now || Date.now;
  const log = opts.log || (() => {});
  let tile: Tile | null = null;
  const sent: number[] = [];

  const server = http.createServer((req, res) => {
    const send = (code: number, body: unknown, type = 'application/json') => { res.writeHead(code, { 'content-type': type }); res.end(typeof body === 'string' ? body : JSON.stringify(body)); };
    const url = new URL(req.url || '/', 'http://x');

    if (req.method === 'GET' && url.pathname === '/state') return send(200, { tile: tile && { ...tile, stalled: clock() - tile.lastSeen > STALL_MS } });
    if (req.method === 'GET' && url.pathname === '/') return send(200, page(tile, clock()), 'text/html; charset=utf-8');
    if (!(req.method === 'POST' && url.pathname === '/v1/events')) return send(404, { error: 'not found' });

    if (req.headers.authorization !== `Bearer ${opts.token}`) return send(401, { error: 'token missing or wrong' });
    const t = clock();
    while (sent.length && t - sent[0] > 60000) sent.shift();
    if (sent.length >= RATE_PER_MIN) return send(429, { error: `too many messages, the limit is ${RATE_PER_MIN} a minute` });
    sent.push(t);

    let size = 0; const chunks: Buffer[] = []; let tooBig = false;
    req.on('data', (c: Buffer) => { size += c.length; if (size > MAX_BODY) tooBig = true; else chunks.push(c); });
    req.on('end', () => {
      if (tooBig) return send(400, { problems: ['body is larger than 32 KB'] });
      if (!/application\/json/i.test(String(req.headers['content-type'] || ''))) return send(400, { problems: ['send Content-Type: application/json'] });
      let e: any;
      try { e = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { return send(400, { problems: ['body is not valid JSON'] }); }
      const problems = validate(e, tile?.stages || []);
      if (problems.length) { log(`400 ${e?.type} ${problems.join('; ')}`); return send(400, { problems }); }

      // A field left out keeps its last value.
      const cur: Tile = tile || { stages: [], stage: '', status: 'working', now: '', message: '', links: {}, lastSeen: t, messages: 0 };
      if (e.stages) cur.stages = e.stages;
      if (e.stage) cur.stage = cur.stages.find((x) => x.toLowerCase() === String(e.stage).toLowerCase()) as string;
      for (const k of ['now', 'message', 'progress', 'tests', 'agents_active', 'human_interventions', 'usage'] as const) if (e[k] !== undefined) (cur as any)[k] = e[k];
      if (e.links) cur.links = e.links;
      if (e.status) cur.status = e.status;
      if (e.type === 'done') { cur.status = 'done'; cur.finishedAt = cur.finishedAt ?? t; }
      else if (e.status === 'working') delete cur.finishedAt; // working after done clears the finish time
      cur.lastSeen = t; cur.messages++;
      tile = cur;
      log(`202 ${e.type} ${cur.stage || '-'} ${cur.status} ${cur.now}`);
      send(202, { ok: true, stage: cur.stage, status: cur.status, stages: cur.stages });
    });
  });
  return { server, tile: () => tile, finishPlace: () => (tile?.finishedAt ? 1 : null) };
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] as string);
function page(t: Tile | null, now: number): string {
  const body = !t ? '<p>No messages yet.</p>' : (() => {
    const stalled = now - t.lastSeen > STALL_MS && !t.finishedAt;
    const idx = t.stages.findIndex((s) => s === t.stage);
    return `<h2>${esc(t.stage)} ${idx + 1}/${t.stages.length} · ${stalled ? 'STALLED' : esc(t.status)}${t.finishedAt ? ' · FINISHED #1' : ''}</h2>
      <p>${esc(t.now)}</p><p>${esc(t.stages.join(' → '))}</p>
      <p>tasks ${t.progress ? `${t.progress.done}/${t.progress.total}` : '–'} · tests ${t.tests ? `${t.tests.passed} pass, ${t.tests.failed} fail` : '–'} · interventions ${t.human_interventions ?? 0} · messages ${t.messages}</p>
      <p>last message ${Math.round((now - t.lastSeen) / 1000)}s ago</p><pre>${esc(JSON.stringify(t.links))}</pre>`;
  })();
  return `<!doctype html><meta charset="utf-8"><meta http-equiv="refresh" content="3"><title>Dummy Factory Floor</title><body style="font-family:system-ui;max-width:42rem;margin:2rem auto"><h1>Dummy Factory Floor</h1>${body}`;
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const port = Number(process.env.PORT) || 8787;
  const token = process.env.FACTORY_TOKEN || 'ft_dummy';
  createFloorServer({ token, log: (l) => console.log(new Date().toTimeString().slice(0, 8), l) }).server.listen(port, '127.0.0.1', () =>
    console.log(`Dummy Factory Floor on http://127.0.0.1:${port}  (token: ${token})`));
}
