import { useEffect, useState } from 'react';
import { PlusIcon } from '@phosphor-icons/react';
import {
  Alert, AlertDescription, AlertTitle, Breadcrumb, BreadcrumbItem, BreadcrumbList, BreadcrumbPage, Button,
  Page, PageHeader, SidebarInset, SidebarProvider, StatCard, StatCardRow, TopBar, toast,
} from '@coditas-ai/sunset-ui';
import type { BoardResponse, SprintCard } from '../../shared/types.ts';
import { api, usePoll } from './api.ts';
import { loadSaved, save, sprintFilterStillValid } from './persist.ts';
import { FactorySidebar, type View } from './Sidebar.tsx';
import { Board } from './Board.tsx';
import { Drawer } from './Drawer.tsx';
import { NewTicket } from './NewTicket.tsx';
import { ConnectRepo } from './ConnectRepo.tsx';
import { SprintBar } from './SprintBar.tsx';
import { PlanningView } from './PlanningView.tsx';
import { FloorView } from './FloorView.tsx';
import { NewSprint, PlanWithAI, CompleteSprint } from './SprintModals.tsx';

const VIEWS: string[] = ['board', 'planning', 'floor'];
const store = typeof window !== 'undefined' ? window.localStorage : undefined;
const TITLES: Record<View, string> = { board: 'Board', planning: 'Backlog and sprints', floor: 'Factory Floor' };

export function App() {
  const { data: board, error, refresh } = usePoll(api.board, 2500);
  // The open view and the selected sprint survive a page reload.
  const [view, setViewState] = useState<View>(() => loadSaved(store, 'lf.view', 'board', (v) => VIEWS.includes(v)) as View);
  const [filter, setFilterState] = useState(() => loadSaved(store, 'lf.filter', 'auto')); // auto = active sprint, else everything
  const setView = (v: View) => { setViewState(v); save(store, 'lf.view', v); };
  const setFilter = (f: string) => { setFilterState(f); save(store, 'lf.filter', f); };
  const [openId, setOpenId] = useState<number | null>(null);
  const [creating, setCreating] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [newSprint, setNewSprint] = useState(false);
  const [planning, setPlanning] = useState<SprintCard | null>(null);
  const [completing, setCompleting] = useState<SprintCard | null>(null);

  const sprints = board?.sprints ?? [];
  // A saved sprint that is gone (completed or removed) falls back to the active one, once the board has loaded.
  useEffect(() => {
    if (!board) return;
    const ok = sprintFilterStillValid(filter, board.sprints.map((x) => x.id));
    if (ok !== filter) setFilter(ok);
  }, [board, filter]);
  const cards = board?.tickets ?? [];
  const active = sprints.find((s) => s.status === 'active');
  const selected = filter === 'auto' ? active : sprints.find((s) => String(s.id) === filter);
  const visible =
    filter === 'all' ? cards
    : filter === 'backlog' ? cards.filter((c) => !c.sprintId)
    : filter === 'auto' ? (active ? cards.filter((c) => c.sprintId === active.id) : cards)
    : cards.filter((c) => String(c.sprintId) === filter);

  const done = () => { setNewSprint(false); setPlanning(null); setCompleting(null); refresh(); };
  const startSprint = (s: SprintCard) => api.startSprint(s.id).then(refresh).catch((e: Error) => toast.error(e.message));

  return (
    <SidebarProvider width="17rem">
      <FactorySidebar board={board} view={view} onView={setView} onChange={refresh} onConnect={() => setConnecting(true)} />
      <SidebarInset>
        <TopBar
          breadcrumb={
            <Breadcrumb>
              <BreadcrumbList>
                <BreadcrumbItem><BreadcrumbPage>{TITLES[view]}</BreadcrumbPage></BreadcrumbItem>
              </BreadcrumbList>
            </Breadcrumb>
          }
          actions={<Button onClick={() => setCreating(true)}><PlusIcon />New ticket</Button>}
        />
        <Page>
          {error && (
            <Alert variant="destructive">
              <AlertTitle>Cannot reach the board server</AlertTitle>
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          )}

          {view === 'board' ? (
            <>
              <PageHeader title="Board" description="Every ticket the factory is working on, from queued to merged.">
                <Stats board={board} />
              </PageHeader>
              <SprintBar sprints={sprints} filter={filter} setFilter={setFilter} selected={selected} autopilot={board?.autopilot ?? false} onComplete={setCompleting} onStart={startSprint} onOpen={setOpenId} />
              <Board cards={visible} onOpen={setOpenId} />
            </>
          ) : view === 'floor' ? (
            <FloorView />
          ) : board ? (
            <PlanningView board={board} onOpen={setOpenId} onChange={refresh} onNewSprint={() => setNewSprint(true)} onPlan={setPlanning} onComplete={setCompleting} />
          ) : null}
        </Page>
      </SidebarInset>

      {openId !== null && <Drawer id={openId} onClose={() => setOpenId(null)} onChange={refresh} />}
      {creating && <NewTicket projects={board?.projects ?? []} sprints={sprints} defaultSprint={selected && selected.status !== 'completed' ? selected.id : undefined} onClose={() => setCreating(false)} onCreated={() => { setCreating(false); refresh(); }} onConnect={() => { setCreating(false); setConnecting(true); }} />}
      {connecting && <ConnectRepo onClose={() => setConnecting(false)} onConnected={() => { setConnecting(false); refresh(); }} />}
      {newSprint && <NewSprint onClose={() => setNewSprint(false)} onDone={done} />}
      {planning && <PlanWithAI sprint={planning} projects={board?.projects ?? []} onClose={() => setPlanning(null)} onDone={done} />}
      {completing && <CompleteSprint sprint={completing} planned={sprints.filter((s) => s.status === 'planned')} onClose={() => setCompleting(null)} onDone={done} />}
    </SidebarProvider>
  );
}

function Stats({ board }: { board: BoardResponse | null }) {
  const tickets = board?.tickets ?? [];
  const merged = tickets.filter((t) => t.column === 'done').length;
  const attention = tickets.filter((t) => t.column === 'attention').length;
  const cost = tickets.reduce((s, t) => s + t.costUsd, 0);
  const running = tickets.filter((t) => t.running).length;
  const finished = tickets.filter((t) => t.column === 'done' || t.column === 'attention').length;
  const rate = finished ? `${Math.round((100 * merged) / finished)}%` : '–';
  return (
    <StatCardRow wrap>
      <StatCard value={tickets.length} label="Tickets" loading={!board} />
      <StatCard value={running} label="In progress" loading={!board} tone={running ? 'info' : undefined} />
      <StatCard value={merged} label="Merged" loading={!board} tone={merged ? 'success' : undefined} />
      <StatCard value={rate} label="Merge rate" loading={!board} />
      <StatCard value={attention} label="Need you" loading={!board} tone={attention ? 'destructive' : undefined} />
      <StatCard value={`$${cost.toFixed(2)}`} label="Spent" loading={!board} />
    </StatCardRow>
  );
}
