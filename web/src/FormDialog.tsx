import type { ReactNode } from 'react';
import {
  Alert, AlertDescription, Button, Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, FieldGroup,
} from '@coditas-ai/sunset-ui';

// One-step create/edit form in a Sunset Dialog: title, fields, an error from the action, Cancel + submit.
export function FormDialog({ title, description, size, busy = false, error, submitLabel, canSubmit = true, onSubmit, onClose, children }: {
  title: string; description?: ReactNode; size?: 'default' | 'md' | 'lg'; busy?: boolean; error?: string;
  submitLabel: string; canSubmit?: boolean; onSubmit: () => void; onClose: () => void; children?: ReactNode;
}) {
  return (
    <Dialog open onOpenChange={(open) => { if (!open && !busy) onClose(); }}>
      <DialogContent size={size} closeDisabled={busy}>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          {description && <DialogDescription>{description}</DialogDescription>}
        </DialogHeader>
        {children && <FieldGroup>{children}</FieldGroup>}
        {error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}
        <DialogFooter>
          <Button variant="secondary" disabled={busy} onClick={onClose}>Cancel</Button>
          <Button loading={busy} disabled={!canSubmit} onClick={onSubmit}>{submitLabel}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
