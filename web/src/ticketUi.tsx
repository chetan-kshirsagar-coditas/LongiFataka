import type { Column } from '../../shared/types.ts';
import { AGENT_NAMES, agentInitial } from './agents.ts';

export type BadgeVariant = 'secondary' | 'info' | 'violet' | 'teal' | 'success' | 'destructive' | 'warning';

// One place that says what each board column is called and how it is badged. Colours live in tickets.css (.s-<column>).
export const COLUMNS: Array<{ key: Column; title: string; hint: string; badge: BadgeVariant }> = [
  { key: 'backlog', title: 'Queued', hint: 'Waiting for its turn', badge: 'secondary' },
  { key: 'planning', title: 'Planning', hint: 'Manager breaks it down', badge: 'info' },
  { key: 'building', title: 'Building', hint: 'Tests, code and gates', badge: 'violet' },
  { key: 'review', title: 'Review', hint: 'Final checks and merge', badge: 'teal' },
  { key: 'done', title: 'Merged', hint: 'Shipped by the factory', badge: 'success' },
  { key: 'attention', title: 'Needs you', hint: 'Stuck or interrupted', badge: 'destructive' },
];

export const COLUMN: Record<Column, (typeof COLUMNS)[number]> = Object.fromEntries(COLUMNS.map((c) => [c.key, c])) as Record<Column, (typeof COLUMNS)[number]>;

export const STATION: Record<string, string> = {
  init: 'Starting', plan: 'Planning', install: 'Installing', 'test-author': 'Writing tests', build: 'Building',
  gates: 'Running gates', review: 'Reviewing', 'final-checks': 'Final checks', done: 'Done',
};

// Which agent holds the ticket at each station (gates and installs are plain commands, nobody is "working").
const STATION_AGENT: Record<string, string> = { plan: 'manager', 'test-author': 'tester', build: 'builder', review: 'reviewer', 'final-checks': 'reviewer' };
export const agentAt = (station?: string): string | undefined => (station ? STATION_AGENT[station] : undefined);

/** An agent as a coloured disc with its initial; the ring spins while it is working. */
export function AgentAvatar({ role, working, large }: { role: string; working?: boolean; large?: boolean }) {
  return <span className={`av a-${role}${working ? " work" : ""}${large ? " lg" : ""}`} aria-hidden="true">{agentInitial(role)}</span>;
}

/** The agent working on a ticket right now: avatar plus its name. */
export function AgentChip({ role, working }: { role: string; working?: boolean }) {
  return <span className={`ag a-${role}`}><AgentAvatar role={role} working={working} />{AGENT_NAMES[role] ?? role}</span>;
}

/** "just now", "5m ago", "3h ago", "2d ago". */
export function ago(iso?: string, nowMs: number = Date.now()): string {
  if (!iso) return '';
  const s = Math.max(0, Math.round((nowMs - new Date(iso).getTime()) / 1000));
  if (s < 45) return 'just now';
  if (s < 3600) return `${Math.max(1, Math.round(s / 60))}m ago`;
  if (s < 86400) return `${Math.round(s / 3600)}h ago`;
  return `${Math.round(s / 86400)}d ago`;
}

/** "42s", "7m 05s", "2h 14m": how long a span of time was. */
export function span(from?: string, to?: string, nowMs: number = Date.now()): string {
  if (!from) return '';
  const s = Math.max(0, Math.round(((to ? new Date(to).getTime() : nowMs) - new Date(from).getTime()) / 1000));
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, '0')}s`;
  return `${Math.floor(s / 3600)}h ${String(Math.floor((s % 3600) / 60)).padStart(2, '0')}m`;
}

export const when = (iso?: string): string => (iso ? new Date(iso).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '');
