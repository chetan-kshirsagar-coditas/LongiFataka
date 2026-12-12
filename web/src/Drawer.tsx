import { useEffect, useRef, useState } from 'react';
import { ArrowSquareOutIcon, CheckIcon, RobotIcon, XIcon } from '@phosphor-icons/react';
import {
  Alert, AlertDescription, AlertTitle, Badge, Button, Card, CardContent, Checkbox, CodeBlock, Field, FieldLabel, Sheet, SheetBody, SheetContent,
  SheetDescription, SheetHeader, SheetTitle, Spinner, Stack, Tabs, TabsContent, TabsList, TabsTrigger, Text, Textarea, Timeline,
  TimelineItem,
} from '@coditas-ai/sunset-ui';
import type { RunEvent, TicketDetail } from '../../shared/types.ts';
import { api, usePoll } from './api.ts';
import { clock, repoName, secs } from './format.ts';
import { agentLabel } from './agents.ts';
import { Questions } from './Questions.tsx';
import { AgentChip, COLUMN, STATION, agentAt, ago, span, when } from './ticketUi.tsx';

export function Drawer({ id, onClose, onChange }: { id: number; onClose: () => void; onChange: () => void }) {
  const { data: d, refresh } = usePoll(() => api.ticket(id), 2000);
  const [hint, setHint] = useState('');
  const [remember, setRemember] = useState(false);
  const feedEnd = useRef<HTMLDivElement>(null);
  const nEvents = d?.events.length ?? 0;

  useEffect(() => { feedEnd.current?.scrollIntoView({ behavior: 'smooth' }); }, [nEvents]);

  const act = (p: Promise<unknown>) => p.then(() => { setHint(''); setRemember(false); refresh(); onChange(); });

  return (
    <Sheet open onOpenChange={(open) => { if (!open) onClose(); }}>
      <SheetContent side="right" size="3xl">
        {!d ? (
          <>
            <SheetHeader><SheetTitle>T-{id}</SheetTitle><SheetDescription>Loading…</SheetDescription></SheetHeader>
            <SheetBody><Spinner /></SheetBody>
          </>
        ) : (
          <DrawerBody d={d} hint={hint} setHint={setHint} remember={remember} setRemember={setRemember} act={act} feedEnd={feedEnd} />
        )}
      </SheetContent>
    </Sheet>
  );
}

function DrawerBody({ d, hint, setHint, remember, setRemember, act, feedEnd }: {
  d: TicketDetail; hint: string; setHint: (s: string) => void; remember: boolean; setRemember: (b: boolean) => void;
  act: (p: Promise<unknown>) => void; feedEnd: React.RefObject<HTMLDivElement | null>;
}) {
  const { ticket, card, state } = d;
  const id = ticket.id;
  const col = COLUMN[card.column];
  const agent = card.running ? agentAt(card.station) : undefined;
  const stateText = card.running ? STATION[card.station ?? ''] ?? col.title : col.title;
  return (
    <>
      <SheetHeader>
        <SheetTitle>{ticket.title}</SheetTitle>
        <SheetDescription>T-{id} · {card.project ?? repoName(ticket.repo)}</SheetDescription>
      </SheetHeader>

      <SheetBody>
        <div className="lf">
        <Stack gap={4}>
          <div className={`lf-hero s-${card.column}`}>
            <div className="row">
              <span className="big-state">{card.running && <i className="pulse" />}{stateText}</span>
              <span className="key">T-{id}</span>
              {agent && <AgentChip role={agent} working />}
              {card.stuck.length > 0 && <span className="pill bad">{card.stuck.length} stuck</span>}
              {card.deploy && <span className={`pill ${card.deploy === 'deployed' ? 'ok' : 'bad'}`}>{card.deploy}</span>}
            </div>
            <div className="meters">
              <div className="meter"><b>{card.total ? `${card.done}/${card.total}` : '–'}</b><span>tasks done</span></div>
              <div className="meter"><b>{card.tests?.total ? `${card.tests.pass}/${card.tests.total}` : '–'}</b><span>tests passing</span></div>
              <div className="meter"><b>${card.costUsd.toFixed(2)}</b><span>{(card.tokens ?? 0).toLocaleString()} tokens</span></div>
              <div className="meter"><b>{card.started ? span(card.started, card.ended) : '–'}</b><span>{card.ended ? 'run time' : card.running ? 'running' : 'not running'}</span></div>
            </div>
          </div>

          <div className="issue">
            <div className="issue-main">
              <Stack gap={6}>
                {(card.prUrl || card.deploy) && (
                  <Alert variant={card.result === 'merged' ? 'success' : 'info'}>
                    <AlertTitle>{card.result === 'pr-open' ? 'Waiting for a human to review and merge' : card.result === 'merged' ? 'Merged by the factory' : 'Pull request'}</AlertTitle>
                    <AlertDescription>
                      <Stack direction="row" wrap gap={2} align="center">
                        {card.prUrl && <Button variant="link" size="small" href={card.prUrl} target="_blank" rel="noreferrer" trailing={<ArrowSquareOutIcon />}>Open pull request</Button>}
                        {card.deploy && <Badge variant={card.deploy === 'deployed' ? 'success' : 'destructive'}>{card.deploy}</Badge>}
                      </Stack>
                    </AlertDescription>
                  </Alert>
                )}

                {card.column === 'backlog' && (
                  <Alert variant="info">
                    <AlertTitle>This ticket is in the backlog</AlertTitle>
                    <AlertDescription>
                      <Stack gap={2} align="start">
                        <span>Turn on Autopilot or start it now.</span>
                        <Button size="small" onClick={() => act(api.start(id))}>Start now</Button>
                      </Stack>
                    </AlertDescription>
                  </Alert>
                )}

                {d.questions.length > 0 && <Questions id={id} questions={d.questions} timeoutMs={d.questionTimeoutMs} onAnswered={() => act(Promise.resolve())} />}

                {card.column === 'attention' && !card.openQuestions && (
                  <Stack gap={4}>
                    <Alert variant="destructive">
                      <AlertTitle>The factory needs you</AlertTitle>
                      <AlertDescription>{card.stuckOn || card.result}</AlertDescription>
                    </Alert>
                    {card.stuck.map((s) => (
                      <Stack gap={2} key={s.id}>
                        <Text size="sm"><b>{s.id} · {s.title}</b></Text>
                        <CodeBlock maxHeight={200}>{s.reason}</CodeBlock>
                      </Stack>
                    ))}
                    <Field>
                      <FieldLabel htmlFor="hint">Hint for the factory (optional)</FieldLabel>
                      <Textarea id="hint" placeholder="Which file to look at, a missing requirement…" value={hint} onChange={(e) => setHint(e.target.value)} rows={3} />
                    </Field>
                    {hint.trim() && (
                      <Field orientation="horizontal">
                        <Checkbox id="remember" checked={remember} onCheckedChange={(v) => setRemember(v === true)} />
                        <FieldLabel htmlFor="remember">Remember this decision for every later ticket of this project</FieldLabel>
                      </Field>
                    )}
                    <div>
                      <Button onClick={() => act(hint.trim() ? api.hint(id, hint.trim(), remember) : api.retry(id))}>{hint.trim() ? 'Retry with hint' : 'Retry'}</Button>
                    </div>
                  </Stack>
                )}

                {state?.replans && state.replans.length > 0 && (
                  <Alert variant="info">
                    <AlertTitle>Supervisor re-planned</AlertTitle>
                    <AlertDescription>
                      {state.replans.map((r) => <div key={r.from}>{r.from} was split into {r.to.join(', ')}. {r.reason}</div>)}
                    </AlertDescription>
                  </Alert>
                )}

                <Tabs defaultValue={state && state.tasks.length > 0 ? 'plan' : ticket.body ? 'description' : 'activity'}>
                  <TabsList variant="line">
                    <TabsTrigger value="description">Description</TabsTrigger>
                    <TabsTrigger value="plan">Plan{state && state.tasks.length > 0 ? ` (${state.done.length}/${state.tasks.length})` : ''}</TabsTrigger>
                    <TabsTrigger value="activity">Activity ({d.events.length})</TabsTrigger>
                    <TabsTrigger value="report">Status report</TabsTrigger>
                  </TabsList>

                  <TabsContent value="description">
                    {ticket.body
                      ? <Card variant="outline" size="sm"><CardContent><div className="prewrap">{ticket.body}</div></CardContent></Card>
                      : <Text size="sm" tone="muted">This ticket has no description.</Text>}
                  </TabsContent>

                  <TabsContent value="plan">
                    {state && state.tasks.length > 0 ? (
                      <ol className="steps">
                        {state.tasks.map((t, i) => {
                          const done = state.done.includes(t.id);
                          const stuck = state.stuck.some((x) => x.id === t.id);
                          const current = !state.finished && i === state.taskIndex && !done;
                          return (
                            <li key={t.id} className={`step${done ? ' done' : stuck ? ' bad' : current ? ' cur' : ''}`}>
                              <span className="dot">{done ? <CheckIcon /> : stuck ? <XIcon /> : i + 1}</span>
                              <div>
                                <h4>{t.title}{t.parent && <span className="tag">split from {t.parent}</span>}<span className="tag">{t.id}</span></h4>
                                <ul>{t.criteria.map((c, k) => <li key={k}>{c}</li>)}</ul>
                              </div>
                            </li>
                          );
                        })}
                      </ol>
                    ) : <Text size="sm" tone="muted">The manager has not planned this ticket yet.</Text>}
                  </TabsContent>

                  <TabsContent value="activity">
                    {d.events.length === 0 ? <Text size="sm" tone="muted">No activity yet.</Text> : (
                      <Timeline variant="log">
                        {d.events.map((e, i) => <FeedItem e={e} key={i} last={i === d.events.length - 1} />)}
                      </Timeline>
                    )}
                    <div ref={feedEnd} />
                  </TabsContent>

                  <TabsContent value="report">
                    {d.status ? <CodeBlock maxHeight={420}>{d.status}</CodeBlock> : <Text size="sm" tone="muted">No status report yet.</Text>}
                  </TabsContent>
                </Tabs>
              </Stack>
            </div>

            <aside className="issue-side" aria-label="Details">
              <div className="side-card">
                <div className="kv"><span>Status</span><span>{col.title}</span></div>
                <div className="kv"><span>Working now</span><span>{agent ? <AgentChip role={agent} working /> : 'Nobody'}</span></div>
                <div className="kv"><span>Project</span><span>{card.project ?? repoName(ticket.repo)}</span></div>
                {card.branch && <div className="kv"><span>Branch</span><span className="mono">{card.branch}</span></div>}
                <div className="kv"><span>Pull request</span><span>{card.prUrl ? <a href={card.prUrl} target="_blank" rel="noreferrer">#{card.prUrl.split('/').pop()}</a> : 'None yet'}</span></div>
                <div className="kv"><span>Tests</span><span>{card.tests?.total ? `${card.tests.pass} of ${card.tests.total} pass` : 'Not run yet'}</span></div>
                <div className="kv"><span>Agent calls</span><span>{card.calls ?? 0}</span></div>
                <div className="kv"><span>Filed</span><span>{when(card.created)}</span></div>
                <div className="kv"><span>{card.ended ? 'Run took' : 'Running for'}</span><span>{!card.started ? 'Not started' : card.ended || card.running ? span(card.started, card.ended) : 'Stopped early'}</span></div>
              </div>
            </aside>
          </div>
        </Stack>
        </div>
      </SheetBody>
    </>
  );
}

function FeedItem({ e, last }: { e: RunEvent; last: boolean }) {
  if (e.type === 'agent' && e.role) {
    return (
      <TimelineItem icon={<RobotIcon weight="duotone" />} actor={agentLabel(e.role)} title={e.summary || e.preview || 'finished'} time={clock(e.t)} current={last}>
        {[e.model, secs(e.ms), e.tokens != null ? `${e.tokens.toLocaleString()} tokens` : '', e.costUsd ? `$${e.costUsd.toFixed(3)}` : ''].filter(Boolean).join(' · ')}
      </TimelineItem>
    );
  }
  if (e.type === 'gate') {
    const title = `Gate “${e.name}” ${e.ok ? 'passed' : 'failed'}`;
    return e.out
      ? <TimelineItem tone={e.ok ? 'success' : 'destructive'} title={title} time={clock(e.t)} collapsible><CodeBlock maxHeight={240}>{e.out}</CodeBlock></TimelineItem>
      : <TimelineItem tone={e.ok ? 'success' : 'destructive'} title={title} time={clock(e.t)} />;
  }
  const text = e.type === 'retry' ? `Sent back to the builder (attempt ${e.attempt}) · ${e.gate}` : e.type === 'stuck' ? `Task ${e.task} is stuck, moving on` : e.msg || e.type;
  return <TimelineItem tone={e.type === 'retry' ? 'warning' : 'destructive'} title={text} time={clock(e.t)} />;
}
