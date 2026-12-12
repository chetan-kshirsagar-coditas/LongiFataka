import { useState } from 'react';
import { Field, FieldContent, FieldDescription, FieldLabel, FieldSet, FieldLegend, FieldTitle, Input, RadioGroup, RadioGroupItem } from '@coditas-ai/sunset-ui';
import type { MergeMode } from '../../shared/types.ts';
import { api } from './api.ts';
import { FormDialog } from './FormDialog.tsx';

export function ConnectRepo({ onClose, onConnected }: { onClose: () => void; onConnected: () => void }) {
  const [source, setSource] = useState('');
  const [merge, setMerge] = useState<MergeMode>('auto');
  const [deploy, setDeploy] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    setBusy(true); setErr('');
    try { await api.connect({ source: source.trim(), merge, deployCommand: deploy.trim() }); onConnected(); }
    catch (e) { setErr((e as Error).message); setBusy(false); }
  };

  return (
    <FormDialog
      title="Connect a GitHub repo"
      description="The factory clones it, works on a branch per ticket and opens a pull request."
      size="md" busy={busy} error={err} submitLabel="Connect" canSubmit={!!source.trim()} onSubmit={submit} onClose={onClose}
    >
      <Field>
        <FieldLabel htmlFor="cr-source" required>Repository</FieldLabel>
        <Input id="cr-source" required autoFocus value={source} onChange={(e) => setSource(e.target.value)} placeholder="owner/name or https://github.com/owner/name" />
      </Field>

      <FieldSet>
        <FieldLegend variant="label">When every gate passes</FieldLegend>
        <RadioGroup value={merge} onValueChange={(v) => setMerge(v as MergeMode)}>
          <FieldLabel htmlFor="cr-auto">
            <Field orientation="horizontal">
              <RadioGroupItem value="auto" id="cr-auto" />
              <FieldContent>
                <FieldTitle>Autonomous</FieldTitle>
                <FieldDescription>Merge the PR automatically</FieldDescription>
              </FieldContent>
            </Field>
          </FieldLabel>
          <FieldLabel htmlFor="cr-pr">
            <Field orientation="horizontal">
              <RadioGroupItem value="pr" id="cr-pr" />
              <FieldContent>
                <FieldTitle>Open PR only</FieldTitle>
                <FieldDescription>A human reviews and merges</FieldDescription>
              </FieldContent>
            </Field>
          </FieldLabel>
        </RadioGroup>
      </FieldSet>

      <Field>
        <FieldLabel htmlFor="cr-deploy">Deploy command</FieldLabel>
        <Input id="cr-deploy" value={deploy} onChange={(e) => setDeploy(e.target.value)} placeholder="npm run deploy" />
        <FieldDescription>Optional. Runs after merge. Leave empty if pushing to main already deploys.</FieldDescription>
      </Field>
    </FormDialog>
  );
}
