import { motion } from 'motion/react';
import { ArrowSquareOutIcon, CheckCircleIcon, CoinIcon, FlaskIcon, GitPullRequestIcon, WarningCircleIcon } from '@phosphor-icons/react';
import type { Card } from '../../shared/types.ts';
import { repoName } from './format.ts';
import { AgentChip, STATION, agentAt, ago, span } from './ticketUi.tsx';

/** One segment per task: done, stuck, the one being worked on, and the ones still waiting. */
function Segments({ c }: { c: Card }) {
  if (!c.total) return null;
  const stuck = Math.min(c.stuck.length, Math.max(0, c.total - c.done));
  const segs = Array.from({ length: c.total }, (_, i) => (i < c.done ? 'd' : i < c.done + stuck ? 'x' : i === c.done + stuck && c.running ? 'c' : ''));
  return <div className="seg" role="img" aria-label={`${c.done} of ${c.total} tasks done`}>{segs.map((k, i) => <i key={i} className={k} />)}</div>;
}

export function TicketCard({ c, onOpen }: { c: Card; onOpen: (id: number) => void }) {
  const agent = c.running ? agentAt(c.station) : undefined;
  const merged = c.column === 'done';
  const attention = c.column === 'attention';
  const testsOk = !!c.tests && c.tests.total > 0 && c.tests.pass === c.tests.total;
  const stateText = c.running ? STATION[c.station ?? ''] ?? 'Working' : merged ? 'Merged' : attention ? (c.stuck.length ? 'Needs you' : 'Interrupted') : c.column === 'backlog' ? 'Queued' : 'Paused';

  return (
    <motion.div
      layout
      layoutId={`tk-${c.id}`}
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, scale: 0.96 }}
      transition={{ type: 'spring', stiffness: 420, damping: 36 }}
    >
      <div
        className={`tk s-${c.column}${c.running ? ' is-running' : ''}${attention ? ' is-attention' : ''}`}
        role="button"
        tabIndex={0}
        aria-label={`Open T-${c.id}: ${c.title}`}
        onClick={() => onOpen(c.id)}
        onKeyDown={(e) => e.key === 'Enter' && onOpen(c.id)}
      >
        <div className="tk-top">
          <span className="key">T-{c.id}</span>
          <span className="proj"><span>{c.project ?? repoName(c.repo)}</span></span>
          <span className="state">{c.running && <i className="pulse" />}{stateText}</span>
        </div>

        <h3 className="tk-title">{c.title}</h3>

        <Segments c={c} />

        {(c.total > 0 || (c.tests && c.tests.total > 0) || c.costUsd > 0 || c.deploy) && (
          <div className="pills">
            {c.total > 0 && <span className="pill">{merged ? <CheckCircleIcon weight="duotone" /> : null}{c.done}/{c.total} tasks</span>}
            {c.tests && c.tests.total > 0 && <span className={`pill ${testsOk ? 'ok' : 'warn'}`}><FlaskIcon weight="duotone" />{c.tests.pass}/{c.tests.total} tests</span>}
            {c.costUsd > 0 && <span className="pill" title={`${(c.tokens ?? 0).toLocaleString()} tokens · ${c.calls ?? 0} agent calls`}><CoinIcon weight="duotone" />${c.costUsd.toFixed(2)}</span>}
            {c.deploy && <span className={`pill ${c.deploy === 'deployed' ? 'ok' : 'bad'}`}>{c.deploy}</span>}
          </div>
        )}

        {attention && (c.stuckOn || c.result) && <div className="why"><WarningCircleIcon weight="duotone" /> {c.stuckOn || c.result}</div>}

        <div className="tk-foot">
          {agent ? <AgentChip role={agent} working /> : null}
          {c.prUrl && (
            <a className="prlink" href={c.prUrl} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
              <GitPullRequestIcon weight="duotone" />PR<ArrowSquareOutIcon />
            </a>
          )}
          <span className="when">
            {merged && c.ended ? `Merged ${ago(c.ended)}` : c.running && c.started ? `Running ${span(c.started)}` : c.created ? `Filed ${ago(c.created)}` : ''}
          </span>
        </div>
      </div>
    </motion.div>
  );
}
