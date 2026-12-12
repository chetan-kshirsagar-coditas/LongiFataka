import { test } from 'node:test';
import assert from 'node:assert/strict';
import { idleEvent, lastReportedStatus, shouldSendIdle } from './idle.ts';
import type { FloorRecord } from '../shared/types.ts';

const rec = (type: string, ok: boolean, status?: string): FloorRecord => ({ t: 'x', type, ok, status: ok ? 202 : 0, event: { type, status } });

test('the board says "idle" when nothing is running and nobody is needed', () => {
  const e = idleEvent({ needYou: 0 })!;
  assert.equal(e.type, 'heartbeat');
  assert.equal(e.status, 'working');
  assert.match(String(e.now), /Idle/);
  assert.equal(e.agents_active, 0);
  assert.ok(!('stage' in e), 'no stage: the tile keeps the last one it knew');
});

test('tickets that need a person show as waiting_on_human, with the right grammar', () => {
  assert.equal(idleEvent({ needYou: 1 })!.status, 'waiting_on_human');
  assert.equal(idleEvent({ needYou: 1 })!.now, 'Waiting for a person: 1 ticket needs you');
  assert.equal(idleEvent({ needYou: 3 })!.now, 'Waiting for a person: 3 tickets need you');
});

test('after a done the board stays silent, so the finish time is never cleared', () => {
  assert.equal(idleEvent({ needYou: 0, lastStatus: 'done' }), null);
  assert.equal(idleEvent({ needYou: 2, lastStatus: 'done' }), null);
});

test('the last status is that of the newest message the server accepted', () => {
  assert.equal(lastReportedStatus([rec('heartbeat', true, 'working'), rec('done', true, 'done')]), 'working');
  assert.equal(lastReportedStatus([rec('done', true, 'working')]), 'done', 'a message of type done counts as done');
  assert.equal(lastReportedStatus([rec('heartbeat', false, 'blocked'), rec('heartbeat', true, 'waiting_on_human')]), 'waiting_on_human', 'rejected messages are ignored');
  assert.equal(lastReportedStatus([]), undefined);
  assert.equal(lastReportedStatus([rec('heartbeat', false)]), undefined);
});

test('the board only steps in when reporting is set up, switched on, and no reporting run is active', () => {
  const base = { configured: true, on: true, reportingRunActive: false };
  assert.equal(shouldSendIdle(base), true);
  assert.equal(shouldSendIdle({ ...base, reportingRunActive: true }), false, 'a run sends its own heartbeats');
  assert.equal(shouldSendIdle({ ...base, on: false }), false, 'switched off');
  assert.equal(shouldSendIdle({ ...base, configured: false }), false, 'no address or token');
});
