import { ArrowDownIcon, ArrowUpIcon, PlusIcon } from '@phosphor-icons/react';
import {
  Badge, Button, Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle, Empty, EmptyDescription, EmptyHeader,
  EmptyTitle, Item, ItemActions, ItemContent, ItemDescription, ItemGroup, ItemTitle, NativeSelect, NativeSelectOption, PageHeader,
  Stack, Text, toast,
} from '@coditas-ai/sunset-ui';
import type { BoardResponse, Card as TicketCard, SprintCard } from '../../shared/types.ts';
import { api } from './api.ts';
import { SPRINT_BADGE } from './SprintBar.tsx';

const COL: Record<string, { label: string; badge: 'secondary' | 'info' | 'violet' | 'teal' | 'success' | 'destructive' }> = {
  backlog: { label: 'Queued', badge: 'secondary' },
  planning: { label: 'Planning', badge: 'info' },
  building: { label: 'Building', badge: 'violet' },
  review: { label: 'Review', badge: 'teal' },
  done: { label: 'Merged', badge: 'success' },
  attention: { label: 'Needs you', badge: 'destructive' },
};

export function PlanningView({ board, onOpen, onChange, onNewSprint, onPlan, onComplete }: {
  board: BoardResponse; onOpen: (id: number) => void; onChange: () => void;
  onNewSprint: () => void; onPlan: (s: SprintCard) => void; onComplete: (s: SprintCard) => void;
}) {
  const open = board.sprints.filter((s) => s.status !== 'completed').sort((a, b) => (a.status === 'active' ? -1 : 1) - (b.status === 'active' ? -1 : 1));
  const completed = board.sprints.filter((s) => s.status === 'completed');
  const backlog = board.tickets.filter((t) => !t.sprintId).sort((a, b) => a.order - b.order);
  const targets = board.sprints.filter((s) => s.status !== 'completed');
  const act = (p: Promise<unknown>) => p.then(onChange).catch((e: Error) => toast.error(e.message));

  const Row = ({ c, inSprint }: { c: TicketCard; inSprint: boolean }) => {
    const notStarted = c.column === 'backlog';
    const col = COL[c.column];
    return (
      <Item size="sm" variant="outline" onClick={() => onOpen(c.id)} role="button" tabIndex={0} onKeyDown={(e) => e.target === e.currentTarget && e.key === 'Enter' && onOpen(c.id)}>
        <ItemContent>
          <ItemTitle>{c.title}</ItemTitle>
          <ItemDescription lines={1}>T-{c.id}</ItemDescription>
        </ItemContent>
        <ItemActions>
          <Badge variant={col.badge}>{col.label}</Badge>
          {notStarted && (
            <div className="row-controls" onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
              <Stack direction="row" align="center" gap={1}>
                {inSprint && <>
                  <Button variant="ghost" size="xsmall" square aria-label="Move up" title="Move up" onClick={() => act(api.moveTicket(c.id, 'up'))}><ArrowUpIcon /></Button>
                  <Button variant="ghost" size="xsmall" square aria-label="Move down" title="Move down" onClick={() => act(api.moveTicket(c.id, 'down'))}><ArrowDownIcon /></Button>
                </>}
                <NativeSelect aria-label="Sprint" value={c.sprintId ?? ''} onChange={(e) => act(api.assignSprint(c.id, e.target.value ? Number(e.target.value) : null))}>
                  <NativeSelectOption value="">{inSprint ? 'Move to backlog' : 'Add to sprint…'}</NativeSelectOption>
                  {targets.filter((s) => s.id !== c.sprintId).map((s) => <NativeSelectOption key={s.id} value={s.id}>{s.name}</NativeSelectOption>)}
                </NativeSelect>
              </Stack>
            </div>
          )}
        </ItemActions>
      </Item>
    );
  };

  return (
    <>
      <PageHeader
        title="Backlog and sprints"
        description="Break a big build into sprints. Autopilot works through the active sprint in order, one ticket at a time."
        actions={<Button onClick={onNewSprint}><PlusIcon />New sprint</Button>}
      />

      {open.length === 0 && (
        <Empty variant="dashed">
          <EmptyHeader>
            <EmptyTitle>No sprint yet</EmptyTitle>
            <EmptyDescription>Create one, then add tickets or let the AI plan them from a goal.</EmptyDescription>
          </EmptyHeader>
        </Empty>
      )}

      {open.map((s) => {
        const items = board.tickets.filter((t) => t.sprintId === s.id).sort((a, b) => a.order - b.order);
        return (
          <Card as="section" key={s.id} attention={s.status === 'active'}>
            <CardHeader>
              <CardTitle level={2}>
                <Stack direction="row" align="center" gap={2}>{s.name}<Badge variant={SPRINT_BADGE[s.status]} dot={s.status === 'active'}>{s.status}</Badge></Stack>
              </CardTitle>
              <CardDescription>{s.goal || 'No goal set'} · {s.merged}/{s.total} merged · ${s.costUsd.toFixed(2)}</CardDescription>
              <CardAction>
                <Stack direction="row" gap={2}>
                  <Button variant="secondary" size="small" onClick={() => onPlan(s)}>Plan with AI</Button>
                  {s.status === 'planned' && <Button size="small" onClick={() => act(api.startSprint(s.id))}>Start sprint</Button>}
                  {s.status === 'active' && <Button variant="secondary" size="small" onClick={() => onComplete(s)}>Complete</Button>}
                </Stack>
              </CardAction>
            </CardHeader>
            <CardContent>
              {items.length === 0
                ? <Text size="sm" tone="muted">No tickets. Add from the backlog below or use “Plan with AI”.</Text>
                : <ItemGroup>{items.map((c) => <Row key={c.id} c={c} inSprint />)}</ItemGroup>}
            </CardContent>
          </Card>
        );
      })}

      <Card as="section">
        <CardHeader>
          <CardTitle level={2}>Backlog</CardTitle>
          <CardDescription>Not in any sprint</CardDescription>
          <CardAction><Badge variant="secondary" size="count">{backlog.length}</Badge></CardAction>
        </CardHeader>
        <CardContent>
          {backlog.length === 0
            ? <Text size="sm" tone="muted">Backlog is empty.</Text>
            : <ItemGroup>{backlog.map((c) => <Row key={c.id} c={c} inSprint={false} />)}</ItemGroup>}
        </CardContent>
      </Card>

      {completed.length > 0 && (
        <Card as="section">
          <CardHeader><CardTitle level={2}>Completed sprints</CardTitle></CardHeader>
          <CardContent>
            <ItemGroup>
              {completed.map((s) => (
                <Item size="sm" key={s.id}>
                  <ItemContent>
                    <ItemTitle>{s.name}</ItemTitle>
                    {s.goal && <ItemDescription lines={1}>{s.goal}</ItemDescription>}
                  </ItemContent>
                  <ItemActions><Text size="sm" tone="muted">{s.merged}/{s.total} merged · ${s.costUsd.toFixed(2)}</Text></ItemActions>
                </Item>
              ))}
            </ItemGroup>
          </CardContent>
        </Card>
      )}
    </>
  );
}
