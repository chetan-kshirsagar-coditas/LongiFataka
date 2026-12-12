import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { createFloorServer, validate, RATE_PER_MIN, STALL_MS } from './dummy-floor.ts';
import { floorTarget, postFloor, buildEvent, pipelineEvent, finalEvent } from './floor.ts';
import type { RunState } from '../shared/types.ts';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

async function boot(now?: () => number) {
  const f = createFloorServer({ token: 'ft_ok', now });
  await new Promise<void>((r) => f.server.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${(f.server.address() as AddressInfo).port}`;
  const post = (body: unknown, token = 'ft_ok', type = 'application/json') =>
    fetch(url + '/v1/events', { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': type }, body: typeof body === 'string' ? body : JSON.stringify(body) });
  return { ...f, url, post, close: () => f.server.close() };
}

test('validate follows the guide: stages, stage names, status, now length, links', () => {
  assert.deepEqual(validate({ type: 'heartbeat' }, []), []);
  assert.ok(validate({ type: 'nope' }, []).length);
  assert.ok(validate({ type: 'pipeline', stages: [] }, []).length);
  assert.ok(validate({ type: 'pipeline', stages: ['a', 'A'] }, []).length, 'no repeats, any case');
  assert.ok(validate({ type: 'pipeline', stages: ['x'.repeat(31)] }, []).length);
  assert.ok(validate({ type: 'heartbeat', stage: 'zzz' }, ['a', 'b']).some((p) => /not in your stages/.test(p)));
  assert.deepEqual(validate({ type: 'heartbeat', stage: 'B' }, ['a', 'b']), []);
  assert.ok(validate({ type: 'pipeline', stages: ['a'], stage: 'a' }, []).length === 0, 'stage checked against the new list');
  assert.ok(validate({ type: 'heartbeat', status: 'fine' }, []).length);
  assert.ok(validate({ type: 'heartbeat', now: 'x'.repeat(201) }, []).length);
  assert.ok(validate({ type: 'heartbeat', links: { a: '1', b: '2', c: '3', d: '4', e: '5', f: '6' } }, []).length);
});

test('the server answers 401, 400 and 202 as the guide says', async () => {
  const s = await boot();
  try {
    assert.equal((await s.post({ type: 'heartbeat' }, 'wrong')).status, 401);
    assert.equal((await s.post('not json')).status, 400);
    assert.equal((await s.post({ type: 'heartbeat' }, 'ft_ok', 'text/plain')).status, 400);
    const bad = await s.post({ type: 'heartbeat', stage: 'zzz' });
    assert.equal(bad.status, 400);
    assert.ok(((await bad.json()) as any).problems.length);
    const ok = await s.post({ type: 'pipeline', stages: ['plan', 'build'], stage: 'plan' });
    assert.equal(ok.status, 202);
    assert.deepEqual(await ok.json(), { ok: true, stage: 'plan', status: 'working', stages: ['plan', 'build'] });
  } finally { s.close(); }
});

test('a field left out keeps its last value, and done sets the finish time that working clears', async () => {
  const s = await boot();
  try {
    await s.post({ type: 'pipeline', stages: ['plan', 'build'], stage: 'plan', now: 'planning' });
    await s.post({ type: 'heartbeat', stage: 'BUILD' });
    assert.equal(s.tile()?.stage, 'build');
    assert.equal(s.tile()?.now, 'planning');
    await s.post({ type: 'done', message: 'shipped' });
    assert.equal(s.tile()?.status, 'done');
    assert.ok(s.tile()?.finishedAt);
    await s.post({ type: 'heartbeat', status: 'working' });
    assert.equal(s.tile()?.finishedAt, undefined);
  } finally { s.close(); }
});

test('the 31st message inside a minute gets a 429', async () => {
  let t = 1_000_000;
  const s = await boot(() => t);
  try {
    for (let i = 0; i < RATE_PER_MIN; i++) assert.equal((await s.post({ type: 'heartbeat' })).status, 202, String(i));
    assert.equal((await s.post({ type: 'heartbeat' })).status, 429);
    t += 61_000;
    assert.equal((await s.post({ type: 'heartbeat' })).status, 202);
  } finally { s.close(); }
});

test('the tile reads STALLED after 3 minutes of silence', async () => {
  let t = 5_000_000;
  const s = await boot(() => t);
  try {
    await s.post({ type: 'heartbeat' });
    assert.equal(((await (await fetch(s.url + '/state')).json()) as any).tile.stalled, false);
    t += STALL_MS + 1000;
    assert.equal(((await (await fetch(s.url + '/state')).json()) as any).tile.stalled, true);
  } finally { s.close(); }
});

test('our reporting code is accepted end to end: pipeline, heartbeat, then done', async () => {
  const s = await boot();
  try {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lf-dummy-'));
    fs.writeFileSync(path.join(dir, 'events.jsonl'), ''); fs.writeFileSync(path.join(dir, 'ticket.md'), '# t');
    const st: RunState = { id: 'r', team: 't', repo: dir, backend: 'opencode', started: '', tasks: [{ id: 't1', title: 'A', criteria: [] }], done: [], stuck: [], station: 'build', taskIndex: 0, tests: { pass: 1, total: 2 }, costUsd: 0, tokens: 0, calls: 3, finished: false, stuckOn: '' };
    const target = floorTarget({ FACTORY_FLOOR_URL: s.url, FACTORY_TOKEN: 'ft_ok' });
    const logFile = path.join(dir, 'sent.jsonl');
    assert.equal(await postFloor(target, pipelineEvent(st), { logFile }), true);
    assert.equal(await postFloor(target, buildEvent('heartbeat', st, dir, dir), { logFile }), true);
    assert.equal(s.tile()?.stage, 'build');
    const fin: RunState = { ...st, finished: true, station: 'done', result: 'merged', done: ['t1'] };
    assert.equal(await postFloor(target, finalEvent(fin, dir, dir), { logFile }), true);
    assert.equal(s.tile()?.status, 'done');
    assert.ok(s.finishPlace());
  } finally { s.close(); }
});
