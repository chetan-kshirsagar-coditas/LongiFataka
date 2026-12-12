import path from 'node:path';
import { loadEnv } from './floor.ts';
import { answerQuestion, loadQuestions } from './questions.ts';
import { runFactory } from './orchestrator.ts';
import { appendDecision } from './decisions.ts';

loadEnv(path.resolve(import.meta.dirname, '..', '.env'));
const args = process.argv.slice(2);
const cmd = args.shift();
const opt = (n: string): string | undefined => { const i = args.indexOf('--' + n); return i >= 0 ? args[i + 1] : undefined; };

if (cmd === 'run') {
  const repo = opt('repo'), ticketPath = opt('ticket'), resume = opt('resume'), backend = opt('backend');
  const retryStuck = args.includes('--retry-stuck');
  const merge = opt('merge') === 'pr' ? 'pr' : 'auto';
  const deploy = opt('deploy');
  if (!repo || (!ticketPath && !resume)) {
    console.error('usage: node factory/cli.ts run --repo <dir> --ticket <file> [--backend claude-cli|opencode] [--resume <runId>] [--retry-stuck] [--merge auto|pr] [--deploy "<cmd>"]');
    process.exit(2);
  }
  const s = await runFactory({ repo, ticketPath, resume, backend, retryStuck, merge, deploy });
  console.log(`\nRun ${s.id}: ${s.result}  tasks ${s.done.length}/${s.tasks.length}  cost $${s.costUsd.toFixed(2)}`);
  process.exit(s.result === 'merged' || s.result?.startsWith('pr-open') ? 0 : 1);
} else if (cmd === 'answer') {
  // Answer a question the factory asked: node factory/cli.ts answer --run <runId> [--question q1] "<answer>"
  const run = opt('run');
  const qid = opt('question');
  const text = args.filter((a, i) => !a.startsWith('--') && !['--run', '--question'].includes(args[i - 1])).join(' ');
  if (!run) { console.error('usage: node factory/cli.ts answer --run <runId> [--question q1] "<answer>"   (without an answer it lists the open questions)'); process.exit(2); }
  const dir = path.resolve(import.meta.dirname, '..', 'runs', run);
  const open = loadQuestions(dir).filter((q) => q.status === 'open');
  if (!text.trim()) { for (const q of open) console.log(`${q.id}: ${q.q}\n   options: ${q.options.join(' | ') || '(free text)'}\n   default: ${q.default}`); if (!open.length) console.log('no open questions'); process.exit(0); }
  const id = qid || open[0]?.id;
  if (!id || !answerQuestion(dir, id, text)) { console.error('no such open question'); process.exit(1); }
  console.log(`answered ${id}`);
} else if (cmd === 'decide') {
  // Record a human decision for a project: every agent of every later call and run must follow it.
  const repo = opt('repo');
  const text = args.filter((a, i) => a !== '--repo' && args[i - 1] !== '--repo').join(' ');
  if (!repo || !text.trim()) { console.error('usage: node factory/cli.ts decide --repo <dir> "<decision>"'); process.exit(2); }
  console.log('Recorded in ' + appendDecision(path.resolve(import.meta.dirname, '..'), repo, text));
} else {
  console.error('usage: node factory/cli.ts run ... | answer --run <id> "<answer>" | decide --repo <dir> "<decision>"   (board: npm start)');
  process.exit(2);
}
