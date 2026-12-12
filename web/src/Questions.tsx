import { useEffect, useState } from 'react';
import { Alert, AlertDescription, AlertTitle, Badge, Button, Card, CardContent, Stack, Text, Textarea, toast } from '@coditas-ai/sunset-ui';
import type { Question } from '../../shared/types.ts';
import { api } from './api.ts';

// Time left before the factory takes the manager's default, as m:ss.
const left = (q: Question, timeoutMs: number, nowMs: number): string => {
  const s = Math.max(0, Math.round((new Date(q.askedAt).getTime() + timeoutMs - nowMs) / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

// The factory's questions for a person. Answer with a button or in your own words. Unanswered questions fall back to
// the recommended default when the time runs out, and the answer is written down in FACTORY.md.
export function Questions({ id, questions, timeoutMs, onAnswered }: { id: number; questions: Question[]; timeoutMs: number; onAnswered: () => void }) {
  const [now, setNow] = useState(Date.now());
  const [text, setText] = useState<Record<string, string>>({});
  const open = questions.filter((q) => q.status === 'open');
  useEffect(() => { if (!open.length) return; const h = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(h); }, [open.length]);

  const send = (q: Question, answer: string) => {
    if (!answer.trim()) return;
    api.answer(id, q.id, answer.trim()).then(() => { setText((t) => ({ ...t, [q.id]: '' })); onAnswered(); }).catch((e: Error) => toast.error(e.message));
  };

  return (
    <Stack gap={3}>
      {open.length > 0 && (
        <Alert variant="info">
          <AlertTitle>The factory has {open.length === 1 ? 'a question' : `${open.length} questions`} for you</AlertTitle>
          <AlertDescription>It keeps working on the plan while it waits. If nobody answers in time it goes with the recommended answer and writes that down.</AlertDescription>
        </Alert>
      )}
      {questions.map((q) => (
        <Card variant="outline" size="sm" key={q.id}>
          <CardContent>
            <Stack gap={3}>
              <Stack direction="row" wrap gap={2} align="center">
                <Text size="sm"><b>{q.q}</b></Text>
                {q.status === 'answered' && <Badge variant="success">You answered</Badge>}
                {q.status === 'defaulted' && <Badge variant="secondary">Default used</Badge>}
              </Stack>
              {q.why && <Text size="sm" tone="muted">{q.why}</Text>}
              {q.status === 'open' ? (
                <>
                  {q.options.length > 0 && (
                    <Stack direction="row" wrap gap={2}>
                      {q.options.map((o) => (
                        <Button key={o} size="small" variant={o === q.default ? 'default' : 'primary-outline'} onClick={() => send(q, o)}>{o}{o === q.default ? ' (recommended)' : ''}</Button>
                      ))}
                    </Stack>
                  )}
                  <Textarea aria-label="Your own answer" placeholder="Or answer in your own words…" rows={2} value={text[q.id] || ''} onChange={(e) => setText((t) => ({ ...t, [q.id]: e.target.value }))} />
                  <Stack direction="row" gap={3} align="center">
                    <Button size="small" variant="secondary" disabled={!(text[q.id] || '').trim()} onClick={() => send(q, text[q.id] || '')}>Send my answer</Button>
                    <Text size="sm" tone="muted">Default in {left(q, timeoutMs, now)}: {q.default}</Text>
                  </Stack>
                </>
              ) : (
                <Text size="sm">{q.answer}</Text>
              )}
            </Stack>
          </CardContent>
        </Card>
      ))}
    </Stack>
  );
}
