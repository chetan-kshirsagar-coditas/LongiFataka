// Questions the factory asks a person. The manager may ask a few when the ticket leaves something open that changes
// what gets built. The run waits a limited time; unanswered questions fall back to the manager's own default, and the
// outcome (asked, answered or decided by default) is written down in FACTORY.md. Stored in runs/<id>/questions.json,
// so the board, the CLI and the orchestrator can all read and answer it.
import fs from 'node:fs';
import path from 'node:path';
import type { Question } from '../shared/types.ts';

export const DEFAULT_QUESTION_TIMEOUT_MS = 5 * 60 * 1000;
export const MAX_QUESTIONS = 3;
const NO_DEFAULT = 'Use your best judgement';

export const questionsFile = (runDir: string): string => path.join(runDir, 'questions.json');

export function loadQuestions(runDir: string): Question[] {
  try { const j = JSON.parse(fs.readFileSync(questionsFile(runDir), 'utf8')); return Array.isArray(j) ? (j as Question[]) : []; } catch { return []; }
}

// Written to a temp file and renamed, so a reader never sees a half-written file.
export function saveQuestions(runDir: string, qs: Question[]): void {
  fs.mkdirSync(runDir, { recursive: true });
  const tmp = questionsFile(runDir) + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(qs, null, 2));
  fs.renameSync(tmp, questionsFile(runDir));
}

const str = (v: unknown, n: number): string => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, n) : '');

// From the manager's JSON. Keeps at most MAX_QUESTIONS, drops empty ones, and always gives a default.
export function normalizeQuestions(raw: unknown, nowIso: string, max = MAX_QUESTIONS): Question[] {
  if (!Array.isArray(raw)) return [];
  const out: Question[] = [];
  for (const r of raw) {
    const q = str(typeof r === 'string' ? r : (r as any)?.q, 300);
    if (!q) continue;
    const options = Array.isArray((r as any)?.options) ? ((r as any).options as unknown[]).map((o) => str(o, 120)).filter(Boolean).slice(0, 5) : [];
    const def = str((r as any)?.default, 200) || options[0] || NO_DEFAULT;
    out.push({ id: `q${out.length + 1}`, q, options, default: def, why: str((r as any)?.why, 300), askedAt: nowIso, status: 'open' });
    if (out.length >= max) break;
  }
  return out;
}

// A person's answer. Only an open question can be answered. Returns false when it cannot.
export function answerQuestion(runDir: string, id: string, answer: string, nowIso = new Date().toISOString()): boolean {
  const text = str(answer, 500);
  const qs = loadQuestions(runDir);
  const q = qs.find((x) => x.id === id);
  if (!q || q.status !== 'open' || !text) return false;
  Object.assign(q, { status: 'answered', answer: text, answeredAt: nowIso, answeredBy: 'human' });
  saveQuestions(runDir, qs);
  return true;
}

// Questions that waited longer than the timeout take their default. Returns true if anything changed.
export function expireOpen(qs: Question[], nowMs: number, timeoutMs: number): boolean {
  let changed = false;
  for (const q of qs) {
    if (q.status === 'open' && nowMs - new Date(q.askedAt).getTime() >= timeoutMs) {
      Object.assign(q, { status: 'defaulted', answer: q.default, answeredAt: new Date(nowMs).toISOString(), answeredBy: 'default' });
      changed = true;
    }
  }
  return changed;
}

export const openCount = (qs: Question[]): number => qs.filter((q) => q.status === 'open').length;
export const humanAnswers = (qs: Question[]): number => qs.filter((q) => q.answeredBy === 'human').length;
// True when a person chose something other than what the plan already assumed, so the plan must be redone.
export const needsReplan = (qs: Question[]): boolean => qs.some((q) => q.answeredBy === 'human' && q.answer !== q.default);

// Waits until every question is answered or has timed out. Never throws.
export async function waitForAnswers(runDir: string, timeoutMs: number, o: { pollMs?: number; now?: () => number; sleep?: (ms: number) => Promise<void> } = {}): Promise<Question[]> {
  const now = o.now || Date.now;
  const sleep = o.sleep || ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  for (;;) {
    const qs = loadQuestions(runDir);
    if (expireOpen(qs, now(), timeoutMs)) saveQuestions(runDir, qs);
    if (!openCount(qs)) return qs;
    await sleep(o.pollMs ?? 2000);
  }
}

// What every later agent must follow, in the same form as the human decisions block.
export function answersBlock(qs: Question[]): string {
  const done = qs.filter((q) => q.status !== 'open' && q.answer);
  if (!done.length) return '';
  return 'Answers to the questions asked at the start of this ticket:\n' + done.map((q) => `- ${q.q} -> ${q.answer} (${q.answeredBy === 'human' ? 'a person answered' : 'nobody answered in time, so the default was used'})`).join('\n');
}

// One line per question for FACTORY.md.
export function questionLines(qs: Question[]): string[] {
  return qs.filter((q) => q.status !== 'open').map((q) => (q.answeredBy === 'human'
    ? `Asked "${q.q}": a person answered "${q.answer}"${q.answer === q.default ? ' (the recommended default)' : ` instead of the default "${q.default}"`}`
    : `Asked "${q.q}": nobody answered in time, decided on purpose to go with "${q.answer}"${q.why ? ` (${q.why})` : ''}`));
}
