import {
  Alert, AlertDescription, Badge, Button, Card, CardContent, NativeSelect, NativeSelectOption, Progress, Stack, Text,
} from '@coditas-ai/sunset-ui';
import type { SprintCard } from '../../shared/types.ts';

export const SPRINT_BADGE: Record<SprintCard['status'], 'success' | 'info' | 'secondary'> = { active: 'success', planned: 'info', completed: 'secondary' };

export function SprintBar({ sprints, filter, setFilter, selected, autopilot, onComplete, onStart, onOpen }: {
  sprints: SprintCard[]; filter: string; setFilter: (f: string) => void; selected?: SprintCard; autopilot: boolean;
  onComplete: (s: SprintCard) => void; onStart: (s: SprintCard) => void; onOpen: (id: number) => void;
}) {
  const active = sprints.find((s) => s.status === 'active');
  const pct = selected && selected.total ? Math.round((100 * selected.merged) / selected.total) : 0;

  return (
    <>
      <Card size="sm">
        <CardContent>
          <Stack direction="row" wrap align="center" justify="between">
            <Stack direction="row" wrap align="center" gap={3}>
              <NativeSelect value={filter} onChange={(e) => setFilter(e.target.value)} aria-label="Sprint">
                <NativeSelectOption value="auto">{active ? `Active sprint: ${active.name}` : 'All tickets'}</NativeSelectOption>
                {sprints.map((s) => <NativeSelectOption key={s.id} value={String(s.id)}>{s.name} · {s.status}</NativeSelectOption>)}
                <NativeSelectOption value="all">All tickets</NativeSelectOption>
                <NativeSelectOption value="backlog">Backlog (no sprint)</NativeSelectOption>
              </NativeSelect>
              {selected && <Badge variant={SPRINT_BADGE[selected.status]} dot={selected.status === 'active'}>{selected.status}</Badge>}
              {selected?.goal && <div className="sprint-goal"><Text size="sm" tone="muted" truncate>{selected.goal}</Text></div>}
            </Stack>
            {selected && (
              <Stack direction="row" wrap align="center" gap={3}>
                <div className="sprint-progress"><Progress value={pct} aria-label={`${selected.merged} of ${selected.total} merged`} /></div>
                <Text size="sm">{selected.merged}/{selected.total} merged</Text>
                <Text size="sm" tone="muted">${selected.costUsd.toFixed(2)}</Text>
                {selected.status === 'planned' && <Button size="compact" onClick={() => onStart(selected)}>Start sprint</Button>}
                {selected.status === 'active' && <Button size="compact" variant="secondary" onClick={() => onComplete(selected)}>Complete sprint</Button>}
              </Stack>
            )}
          </Stack>
        </CardContent>
      </Card>

      {active?.blockedBy && (
        <Alert variant="destructive">
          <AlertDescription>
            Autopilot paused: <Button variant="link-destructive" size="xsmall" onClick={() => onOpen(active.blockedBy as number)}>T-{active.blockedBy}</Button> needs you.
          </AlertDescription>
        </Alert>
      )}
      {autopilot && !active && sprints.some((s) => s.status === 'planned') && (
        <Alert variant="info"><AlertDescription>Autopilot is on, but no sprint is active. Start a sprint and it will work through its tickets in order.</AlertDescription></Alert>
      )}
    </>
  );
}
