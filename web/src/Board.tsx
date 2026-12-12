import { useMemo, useState } from 'react';
import { MagnifyingGlassIcon } from '@phosphor-icons/react';
import { AnimatePresence, LayoutGroup } from 'motion/react';
import type { Card as TicketCardData } from '../../shared/types.ts';
import { repoName } from './format.ts';
import { COLUMNS, STATION } from './ticketUi.tsx';
import { TicketCard } from './TicketCard.tsx';

export { STATION };

type Quick = 'all' | 'running' | 'attention' | 'pr';

const matches = (c: TicketCardData, q: string): boolean => {
  const hay = `t-${c.id} ${c.id} ${c.title} ${c.project ?? ''} ${repoName(c.repo)} ${c.branch ?? ''}`.toLowerCase();
  return q.split(/\s+/).filter(Boolean).every((w) => hay.includes(w));
};

export function Board({ cards, onOpen }: { cards: TicketCardData[]; onOpen: (id: number) => void }) {
  const [query, setQuery] = useState('');
  const [quick, setQuick] = useState<Quick>('all');
  const [project, setProject] = useState('');

  const projects = useMemo(() => [...new Set(cards.map((c) => c.project ?? repoName(c.repo)))].sort(), [cards]);
  const counts = useMemo(() => ({
    all: cards.length,
    running: cards.filter((c) => c.running).length,
    attention: cards.filter((c) => c.column === 'attention').length,
    pr: cards.filter((c) => c.prUrl).length,
  }), [cards]);

  const shown = cards.filter((c) =>
    matches(c, query)
    && (!project || (c.project ?? repoName(c.repo)) === project)
    && (quick === 'all' || (quick === 'running' && c.running) || (quick === 'attention' && c.column === 'attention') || (quick === 'pr' && !!c.prUrl)));

  const chip = (key: Quick, label: string, dot?: string) => (
    <button type="button" className={`chip ${dot ?? ''}`} aria-pressed={quick === key} onClick={() => setQuick(quick === key ? 'all' : key)}>
      {dot && <i className="d" />}{label}<span className="n">{counts[key]}</span>
    </button>
  );

  return (
    <div className="lf">
      <div className="bar">
        <label className="search">
          <MagnifyingGlassIcon weight="duotone" />
          <input placeholder="Search by number, title or project" aria-label="Search tickets" value={query} onChange={(e) => setQuery(e.target.value)} />
        </label>
        {chip('all', 'All')}
        {chip('running', 'Running', 's-planning')}
        {chip('attention', 'Needs you', 's-attention')}
        {chip('pr', 'Has PR', 's-done')}
        {projects.length > 1 && (
          <select className="pick" value={project} onChange={(e) => setProject(e.target.value)} aria-label="Project">
            <option value="">All projects</option>
            {projects.map((p) => <option key={p} value={p}>{p}</option>)}
          </select>
        )}
      </div>

      <div className="scroll">
        <LayoutGroup>
          <div className="cols">
            {COLUMNS.map((col) => {
              const items = shown.filter((c) => c.column === col.key).sort((a, b) => a.order - b.order);
              const spent = items.reduce((s, c) => s + c.costUsd, 0);
              return (
                <section key={col.key} className={`col s-${col.key}`} aria-label={col.title}>
                  <div className="col-head">
                    <i className="col-dot" />
                    <span className="col-title">{col.title}</span>
                    <span className="col-count">{items.length}</span>
                  </div>
                  <div className="col-sub">{col.hint}{spent > 0 ? ` · $${spent.toFixed(2)}` : ''}</div>
                  <div className="stack">
                    <AnimatePresence initial={false} mode="popLayout">
                      {items.map((c) => <TicketCard key={c.id} c={c} onOpen={onOpen} />)}
                    </AnimatePresence>
                    {!items.length && <div className="empty">{cards.length && !shown.length ? 'No match' : 'Nothing here'}</div>}
                  </div>
                </section>
              );
            })}
          </div>
        </LayoutGroup>
      </div>
    </div>
  );
}
