import { useState } from 'react';
import { DescriptionItem, DescriptionList, Field, FieldDescription, FieldLabel, Input, NativeSelect, NativeSelectOption, Textarea } from '@coditas-ai/sunset-ui';
import type { Project, SprintCard } from '../../shared/types.ts';
import { api } from './api.ts';
import { FormDialog } from './FormDialog.tsx';

export function NewSprint({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const [name, setName] = useState('');
  const [goal, setGoal] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const go = () => { setBusy(true); setErr(''); api.createSprint({ name: name.trim(), goal: goal.trim() }).then(onDone).catch((e: Error) => { setErr(e.message); setBusy(false); }); };
  return (
    <FormDialog title="New sprint" busy={busy} error={err} submitLabel="Create sprint" canSubmit={!!name.trim()} onSubmit={go} onClose={onClose}>
      <Field>
        <FieldLabel htmlFor="ns-name" required>Name</FieldLabel>
        <Input id="ns-name" required autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="Sprint 1: core gameplay" />
      </Field>
      <Field>
        <FieldLabel htmlFor="ns-goal">Goal</FieldLabel>
        <Textarea id="ns-goal" rows={3} value={goal} onChange={(e) => setGoal(e.target.value)} placeholder="What should be true when this sprint is done?" />
      </Field>
    </FormDialog>
  );
}

// One goal in, an ordered set of tickets out.
export function PlanWithAI({ sprint, projects, onClose, onDone }: { sprint: SprintCard; projects: Project[]; onClose: () => void; onDone: () => void }) {
  const [goal, setGoal] = useState(sprint.goal);
  const [projectId, setProjectId] = useState(projects[0]?.id ?? 0);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const go = () => { setBusy(true); setErr(''); api.planSprint(sprint.id, { goal: goal.trim(), projectId }).then(onDone).catch((e: Error) => { setErr(e.message); setBusy(false); }); };
  return (
    <FormDialog
      title={`Plan “${sprint.name}” with AI`}
      description="Describe what you want built. The planner reads the repo and writes an ordered list of small tickets into this sprint."
      size="md" busy={busy} error={err} submitLabel={busy ? 'Planning… (about a minute)' : 'Generate tickets'}
      canSubmit={!!goal.trim() && projects.length > 0} onSubmit={go} onClose={onClose}
    >
      <Field>
        <FieldLabel htmlFor="pa-project">Project</FieldLabel>
        <NativeSelect id="pa-project" fullWidth disabled={!projects.length} value={projectId} onChange={(e) => setProjectId(Number(e.target.value))}>
          {projects.map((p) => <NativeSelectOption key={p.id} value={p.id}>{p.name}</NativeSelectOption>)}
        </NativeSelect>
        {!projects.length && <FieldDescription>Connect a repo first.</FieldDescription>}
      </Field>
      <Field>
        <FieldLabel htmlFor="pa-goal" required>Goal</FieldLabel>
        <Textarea id="pa-goal" required autoFocus rows={5} value={goal} onChange={(e) => setGoal(e.target.value)} placeholder="Build a playable Tetris game in React: board, pieces, rotation, line clears, score, game over, touch controls." />
      </Field>
    </FormDialog>
  );
}

export function CompleteSprint({ sprint, planned, onClose, onDone }: { sprint: SprintCard; planned: SprintCard[]; onClose: () => void; onDone: () => void }) {
  const [carry, setCarry] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const left = sprint.total - sprint.merged;
  const go = () => { setBusy(true); setErr(''); api.completeSprint(sprint.id, carry ? Number(carry) : null).then(onDone).catch((e: Error) => { setErr(e.message); setBusy(false); }); };
  return (
    <FormDialog title={`Complete “${sprint.name}”`} busy={busy} error={err} submitLabel="Complete sprint" onSubmit={go} onClose={onClose}>
      <DescriptionList layout="split">
        <DescriptionItem label="Merged">{sprint.merged}</DescriptionItem>
        <DescriptionItem label="Unfinished">{left}</DescriptionItem>
        <DescriptionItem label="Spent" summary>${sprint.costUsd.toFixed(2)}</DescriptionItem>
      </DescriptionList>
      {left > 0 && (
        <Field>
          <FieldLabel htmlFor="cs-carry">Move the {left} unfinished ticket{left > 1 ? 's' : ''} to</FieldLabel>
          <NativeSelect id="cs-carry" fullWidth value={carry} onChange={(e) => setCarry(e.target.value)}>
            <NativeSelectOption value="">Backlog</NativeSelectOption>
            {planned.map((s) => <NativeSelectOption key={s.id} value={s.id}>{s.name}</NativeSelectOption>)}
          </NativeSelect>
        </Field>
      )}
    </FormDialog>
  );
}
