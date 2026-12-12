// Heartbeats from the board itself, for the times when no run is reporting. Without them the tile turns STALLED after
// 3 minutes whenever the factory is idle, between tickets, or waiting on a person after a run ended stuck.
// Never sends once a "done" has been accepted: the guide says a "working" message after done clears the finish time.
import type { FloorRecord } from '../shared/types.ts';

// The status of the most recent message the server accepted (newest first), or undefined when nothing was sent yet.
export function lastReportedStatus(newestFirst: FloorRecord[]): string | undefined {
  for (const r of newestFirst) if (r.ok) return r.type === 'done' ? 'done' : (r.event?.status as string | undefined);
  return undefined;
}

// A reporting run sends its own heartbeats, so the board only steps in when none is active.
export const shouldSendIdle = (o: { configured: boolean; on: boolean; reportingRunActive: boolean }): boolean => o.configured && o.on && !o.reportingRunActive;

// What the board says while no run is reporting. null means: say nothing.
export function idleEvent(o: { needYou: number; lastStatus?: string }): Record<string, unknown> | null {
  if (o.lastStatus === 'done') return null;
  if (o.needYou > 0) {
    const n = o.needYou;
    return { type: 'heartbeat', status: 'waiting_on_human', now: `Waiting for a person: ${n} ticket${n === 1 ? '' : 's'} need${n === 1 ? 's' : ''} you`, agents_active: 0 };
  }
  return { type: 'heartbeat', status: 'working', now: 'Idle: ready for the next ticket', agents_active: 0 };
}
