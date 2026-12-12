// Human decisions that every agent must respect, kept across tickets and runs.
// Sources, in order: decisions/global.md, decisions/<project>.md (project = the target repo's folder name),
// and the "## Human hint" sections appended to the current run's ticket. Read fresh on every agent call,
// so a decision recorded while a run is going applies from the next call.
import fs from 'node:fs';
import path from 'node:path';

export const decisionsDir = (root: string): string => path.join(root, 'decisions');
export const projectKey = (repo: string): string => path.basename(path.resolve(repo)).toLowerCase().replace(/[^a-z0-9._-]+/g, '-');
export const projectDecisionsFile = (root: string, repo: string): string => path.join(decisionsDir(root), `${projectKey(repo)}.md`);

const read = (f: string): string => (fs.existsSync(f) ? fs.readFileSync(f, 'utf8').trim() : '');

// "## Human hint" sections of a ticket, without the heading.
export function ticketHints(ticket: string): string[] {
  return ticket.split(/^## Human hint[ \t]*$/m).slice(1).map((s) => s.split(/^## /m)[0].trim()).filter(Boolean);
}

export function loadDecisions(root: string, repo: string, ticket = ''): string {
  const parts: string[] = [];
  const g = read(path.join(decisionsDir(root), 'global.md'));
  const p = read(projectDecisionsFile(root, repo));
  const h = ticketHints(ticket);
  if (g) parts.push(`For every project:\n${g}`);
  if (p) parts.push(`For this project (${projectKey(repo)}):\n${p}`);
  if (h.length) parts.push(`For this ticket:\n${h.map((x) => '- ' + x.replace(/\n+/g, ' ')).join('\n')}`);
  return parts.join('\n\n');
}

export function appendDecision(root: string, repo: string, text: string, date = new Date()): string {
  const clean = text.trim().replace(/\s*\n\s*/g, ' ');
  if (!clean) throw new Error('empty decision');
  const f = projectDecisionsFile(root, repo);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  if (!fs.existsSync(f)) fs.writeFileSync(f, `# Human decisions: ${projectKey(repo)}\n\n`);
  fs.appendFileSync(f, `- ${date.toISOString().slice(0, 10)}: ${clean}\n`);
  return f;
}
