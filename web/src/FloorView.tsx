import { useState } from 'react';
import {
  Alert, AlertDescription, AlertTitle, Badge, CodeBlock, Empty, EmptyDescription, EmptyHeader, EmptyTitle, Field, FieldContent, FieldDescription,
  FieldLabel, NativeSelect, NativeSelectOption, PageHeader, Stack, StatCard, StatCardRow, Switch, Table, TableBody, TableCell, TableExpandButton,
  TableHead, TableHeader, TableRow, Text, toast,
} from '@coditas-ai/sunset-ui';
import type { FloorRecord } from '../../shared/types.ts';
import { api, usePoll } from './api.ts';
import { clock } from './format.ts';

const STATUS_BADGE: Record<string, 'info' | 'success' | 'destructive' | 'violet' | 'secondary'> = {
  working: 'info', done: 'success', blocked: 'destructive', waiting_on_human: 'violet',
};

const ago = (iso: string): string => {
  const s = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 1000));
  return s < 60 ? `${s}s ago` : s < 3600 ? `${Math.floor(s / 60)}m ago` : `${Math.floor(s / 3600)}h ago`;
};

// What Factory Floor answered: 202 is fine; anything else says why.
const answer = (m: FloorRecord): string => (m.ok ? '202 received' : m.status ? `${m.status} rejected` : 'no answer');

export function FloorView() {
  const { data, error, refresh } = usePoll(api.floor, 3000);
  const [type, setType] = useState('all');
  const all = data?.messages ?? [];
  const shown = type === 'all' ? all : all.filter((m) => m.type === type);
  const failed = all.filter((m) => !m.ok).length;
  const last = all[0];
  const types = [...new Set(all.map((m) => m.type))];

  return (
    <Stack gap={6}>
      <PageHeader title="Factory Floor" description="Every message this factory sent to the big screen, and what the screen answered. Newest first, the last 300.">
        <StatCardRow wrap>
          <StatCard value={all.length} label="Messages" loading={!data} />
          <StatCard value={failed} label="Not received" loading={!data} tone={failed ? 'destructive' : undefined} />
          <StatCard value={last ? ago(last.t) : '–'} label="Last sent" loading={!data} />
          <StatCard value={last?.event.stage ?? '–'} label="Stage" loading={!data} />
          <StatCard value={last?.event.status ?? '–'} label="Status" loading={!data} />
        </StatCardRow>
      </PageHeader>

      {data && (
        <Field orientation="horizontal">
          <Switch id="floor-on" checked={data.on} disabled={!data.configured} onCheckedChange={(on) => api.settings({ floorReporting: on }).then(refresh).catch((e: Error) => toast.error(e.message))} />
          <FieldContent>
            <FieldLabel htmlFor="floor-on">Report to Factory Floor</FieldLabel>
            <FieldDescription>On by default. Switching it off stops runs that start from now on from sending anything to the big screen, so test runs do not show up there. A run already going keeps what it started with.</FieldDescription>
          </FieldContent>
        </Field>
      )}
      {error && <Alert variant="destructive"><AlertTitle>Cannot reach the board server</AlertTitle><AlertDescription>{error}</AlertDescription></Alert>}
      {data && !data.configured && (
        <Alert variant="warning">
          <AlertTitle>Reporting is not set up</AlertTitle>
          <AlertDescription>Put FACTORY_FLOOR_URL and FACTORY_TOKEN in the factory's .env file, then restart the board server. Nothing is sent until then.</AlertDescription>
        </Alert>
      )}
      {data && data.configured && !data.on && (
        <Alert variant="warning">
          <AlertTitle>Reporting is switched off</AlertTitle>
          <AlertDescription>Runs started from the board send nothing to the big screen. Switch Factory Floor on in the sidebar before a real run.</AlertDescription>
        </Alert>
      )}
      {data?.enabled && <Text size="sm" tone="muted">Sending to {data.endpoint}</Text>}
      {last && !last.ok && (
        <Alert variant="destructive">
          <AlertTitle>The last message was not received</AlertTitle>
          <AlertDescription>{last.error || last.reply || `The server answered ${last.status}.`}</AlertDescription>
        </Alert>
      )}

      {types.length > 1 && (
        <NativeSelect aria-label="Message type" value={type} onChange={(e) => setType(e.target.value)}>
          <NativeSelectOption value="all">All messages</NativeSelectOption>
          {types.map((t) => <NativeSelectOption key={t} value={t}>{t}</NativeSelectOption>)}
        </NativeSelect>
      )}

      {data && shown.length === 0 ? (
        <Empty>
          <EmptyHeader>
            <EmptyTitle>Nothing sent yet</EmptyTitle>
            <EmptyDescription>Messages appear here as soon as a run starts reporting.</EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        <Table density="compact" stickyHeader>
          <TableHeader>
            <TableRow>
              <TableHead />
              <TableHead>Time</TableHead>
              <TableHead>Type</TableHead>
              <TableHead>Stage</TableHead>
              <TableHead>Status</TableHead>
              <TableHead>Now</TableHead>
              <TableHead>Tasks</TableHead>
              <TableHead>Tests</TableHead>
              <TableHead>Answer</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {shown.map((m, i) => {
              const e = m.event;
              return (
                <TableRow key={`${m.t}-${i}`} highlight={m.ok ? undefined : 'destructive'} detail={<FloorDetail m={m} />}>
                  <TableCell><TableExpandButton aria-label="Show the full message" /></TableCell>
                  <TableCell><span className="mono">{clock(m.t)}</span></TableCell>
                  <TableCell>{m.type}</TableCell>
                  <TableCell>{e.stage ?? '–'}</TableCell>
                  <TableCell>{e.status ? <Badge variant={STATUS_BADGE[e.status] ?? 'secondary'}>{e.status}</Badge> : '–'}</TableCell>
                  <TableCell>{e.now ?? e.message ?? '–'}</TableCell>
                  <TableCell>{e.progress ? `${e.progress.done}/${e.progress.total}` : '–'}</TableCell>
                  <TableCell>{e.tests ? `${e.tests.passed} pass, ${e.tests.failed} fail` : '–'}</TableCell>
                  <TableCell><Badge variant={m.ok ? 'success' : 'destructive'}>{answer(m)}</Badge></TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      )}
    </Stack>
  );
}

// The full JSON as it went out, plus the server's answer when it was not a plain 202.
function FloorDetail({ m }: { m: FloorRecord }) {
  return (
    <Stack gap={3}>
      <Text size="sm" tone="muted">{m.run ? `Run ${m.run} · ` : ''}{new Date(m.t).toLocaleString()}</Text>
      {!m.ok && <Alert variant="destructive"><AlertTitle>{answer(m)}</AlertTitle><AlertDescription><span className="prewrap">{m.error || m.reply || 'No details from the server.'}</span></AlertDescription></Alert>}
      <CodeBlock maxHeight={320}>{JSON.stringify(m.event, null, 2)}</CodeBlock>
    </Stack>
  );
}
