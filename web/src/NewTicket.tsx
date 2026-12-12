import { useState } from 'react';
import { Field, FieldLabel, Input, NativeSelect, NativeSelectOption, Textarea } from '@coditas-ai/sunset-ui';
import type { Project, SprintCard } from '../../shared/types.ts';
import { api } from './api.ts';
import { FormDialog } from './FormDialog.tsx';

const LAST_PROJECT = 'factory.lastProject';

export function NewTicket({ projects, sprints, defaultSprint, onClose, onCreated, onConnect }: { projects: Project[]; sprints: SprintCard[]; defaultSprint?: number; onClose: () => void; onCreated: () => void; onConnect: () => void }) {
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const saved = Number(localStorage.getItem(LAST_PROJECT));
  const [projectId, setProjectId] = useState<number>(projects.find((p) => p.id === saved)?.id ?? projects[0]?.id ?? 0);
  const [sprintId, setSprintId] = useState<number | ''>(defaultSprint ?? '');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    setBusy(true); setErr('');
    try { await api.create({ title: title.trim(), body: body.trim(), projectId, sprintId: sprintId === '' ? undefined : sprintId }); localStorage.setItem(LAST_PROJECT, String(projectId)); onCreated(); }
    catch (e) { setErr((e as Error).message); setBusy(false); }
  };

  if (!projects.length) {
    return (
      <FormDialog
        title="Connect a repo first"
        description="Tickets run against a GitHub repo. Connect one and the factory will open pull requests on it."
        submitLabel="Connect a GitHub repo"
        onSubmit={onConnect}
        onClose={onClose}
      />
    );
  }

  return (
    <FormDialog title="New ticket" size="md" busy={busy} error={err} submitLabel="Create ticket" canSubmit={!!title.trim()} onSubmit={submit} onClose={onClose}>
      <Field>
        <FieldLabel htmlFor="nt-project">Project</FieldLabel>
        <NativeSelect id="nt-project" fullWidth value={projectId} onChange={(e) => setProjectId(Number(e.target.value))}>
          {projects.map((p) => <NativeSelectOption key={p.id} value={p.id}>{p.name} · {p.merge === 'auto' ? 'autonomous' : 'PR only'}</NativeSelectOption>)}
        </NativeSelect>
      </Field>
      <Field>
        <FieldLabel htmlFor="nt-sprint">Sprint</FieldLabel>
        <NativeSelect id="nt-sprint" fullWidth value={sprintId} onChange={(e) => setSprintId(e.target.value ? Number(e.target.value) : '')}>
          <NativeSelectOption value="">Backlog (no sprint)</NativeSelectOption>
          {sprints.filter((s) => s.status !== 'completed').map((s) => <NativeSelectOption key={s.id} value={s.id}>{s.name} · {s.status}</NativeSelectOption>)}
        </NativeSelect>
      </Field>
      <Field>
        <FieldLabel htmlFor="nt-title" required>Title</FieldLabel>
        <Input id="nt-title" required autoFocus value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Add a pricing page that works on a phone" />
      </Field>
      <Field>
        <FieldLabel htmlFor="nt-body">Requirement</FieldLabel>
        <Textarea id="nt-body" rows={8} maxHeight={360} value={body} onChange={(e) => setBody(e.target.value)} placeholder="Describe what to build. Be concrete: inputs, expected outputs, edge cases." />
      </Field>
    </FormDialog>
  );
}
