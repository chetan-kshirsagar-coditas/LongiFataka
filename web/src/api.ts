import { useEffect, useRef, useState } from 'react';
import type { BoardResponse, FloorResponse, MergeMode, TicketDetail } from '../../shared/types.ts';

async function call<T>(url: string, body?: unknown): Promise<T> {
  const r = await fetch(url, body === undefined ? undefined : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const j = await r.json();
  if (!r.ok) throw new Error(j.error || r.statusText);
  return j as T;
}

export const api = {
  board: () => call<BoardResponse>('/api/board'),
  floor: () => call<FloorResponse>('/api/floor'),
  ticket: (id: number) => call<TicketDetail>(`/api/tickets/${id}`),
  create: (t: { title: string; body: string; projectId: number; sprintId?: number }) => call<unknown>('/api/tickets', t),
  connect: (p: { source: string; merge: MergeMode; deployCommand: string }) => call<unknown>('/api/projects', p),
  createSprint: (s: { name: string; goal: string }) => call<unknown>('/api/sprints', s),
  startSprint: (id: number) => call<unknown>(`/api/sprints/${id}/start`, {}),
  completeSprint: (id: number, carryTo: number | null) => call<unknown>(`/api/sprints/${id}/complete`, { carryTo }),
  planSprint: (id: number, p: { goal: string; projectId: number }) => call<unknown>(`/api/sprints/${id}/plan`, p),
  assignSprint: (ticketId: number, sprintId: number | null) => call<unknown>(`/api/tickets/${ticketId}/sprint`, { sprintId }),
  moveTicket: (ticketId: number, move: 'up' | 'down') => call<unknown>(`/api/tickets/${ticketId}/sprint`, { move }),
  start: (id: number) => call<unknown>(`/api/tickets/${id}/start`, {}),
  retry: (id: number) => call<unknown>(`/api/tickets/${id}/retry`, {}),
  answer: (id: number, questionId: string, answer: string) => call<unknown>(`/api/tickets/${id}/answer`, { questionId, answer }),
  hint: (id: number, text: string, remember = false) => call<unknown>(`/api/tickets/${id}/hint`, { text, remember }),
  settings: (s: { autopilot?: boolean; floorReporting?: boolean; backend?: string }) => call<unknown>('/api/settings', s),
};

// Poll an async source every `ms`; returns the latest value and a manual refresh.
export function usePoll<T>(fn: () => Promise<T>, ms: number, enabled = true): { data: T | null; error: string; refresh: () => void } {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState('');
  const fnRef = useRef(fn);
  fnRef.current = fn;
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    const go = () => fnRef.current().then((d) => { if (alive) { setData(d); setError(''); } }).catch((e: Error) => { if (alive) setError(e.message); });
    go();
    const h = setInterval(go, ms);
    return () => { alive = false; clearInterval(h); };
  }, [ms, enabled, tick]);
  return { data, error, refresh: () => setTick((n) => n + 1) };
}
