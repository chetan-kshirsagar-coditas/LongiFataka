// Keeps local secret files (.env, keys) out of the agents' reach while they run.
// Agents work in the repo with full tool access, so anything there can be read and sent to the model provider.
// Before each agent call the files move to a stash outside the repo; they come back right after the call,
// so gates, tests and the human's dev server still see them. Mitigation only: an agent that goes looking
// for the stash on disk can still find it.
import fs from 'node:fs';
import path from 'node:path';
import { git, isSecretFile } from './util.ts';

const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', 'build', '.factory', '.next', 'coverage', '.venv', 'venv']);
const MANIFEST = 'manifest.json';

function candidates(dir: string, base: string, depth: number, out: string[]): void {
  if (depth < 0 || !fs.existsSync(dir)) return;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.isDirectory()) { if (!SKIP_DIRS.has(e.name)) candidates(path.join(dir, e.name), base, depth - 1, out); continue; }
    const rel = path.relative(base, path.join(dir, e.name)).split(path.sep).join('/');
    if (isSecretFile(rel)) { out.push(rel); continue; }
    if (e.name === '.npmrc' && /_authToken\s*=/.test(fs.readFileSync(path.join(dir, e.name), 'utf8'))) out.push(rel);
  }
}

// Untracked or ignored secret files only: moving a tracked file would show up as a deletion in the diff.
export function findSecretFiles(repo: string): string[] {
  const found: string[] = [];
  candidates(repo, repo, 4, found);
  return found.filter((rel) => !git(['ls-files', '--error-unmatch', '--', rel], repo).ok);
}

// Put back anything a previous call (or a killed run) left in the stash. Never overwrites a file that exists again.
export function restoreSecretFiles(repo: string, stashDir: string): string[] {
  const mf = path.join(stashDir, MANIFEST);
  if (!fs.existsSync(mf)) return [];
  const files = JSON.parse(fs.readFileSync(mf, 'utf8')) as string[];
  const kept: string[] = [];
  for (const rel of files) {
    const from = path.join(stashDir, 'files', rel), to = path.join(repo, rel);
    if (!fs.existsSync(from)) continue;
    if (fs.existsSync(to)) { kept.push(rel); continue; }
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.renameSync(from, to);
  }
  if (kept.length) fs.writeFileSync(mf, JSON.stringify(kept)); else fs.rmSync(stashDir, { recursive: true, force: true });
  return kept;
}

export function hideSecretFiles(repo: string, stashDir: string): string[] {
  restoreSecretFiles(repo, stashDir);
  const files = findSecretFiles(repo);
  if (!files.length) return [];
  fs.mkdirSync(path.join(stashDir, 'files'), { recursive: true });
  // Write the manifest first, so a crash mid-move can still be recovered.
  fs.writeFileSync(path.join(stashDir, MANIFEST), JSON.stringify(files));
  for (const rel of files) {
    const to = path.join(stashDir, 'files', rel);
    fs.mkdirSync(path.dirname(to), { recursive: true });
    try { fs.renameSync(path.join(repo, rel), to); } catch { fs.copyFileSync(path.join(repo, rel), to); fs.rmSync(path.join(repo, rel), { force: true }); }
  }
  return files;
}

export async function withSecretsHidden<T>(repo: string, stashDir: string, fn: () => Promise<T>): Promise<T> {
  hideSecretFiles(repo, stashDir);
  try { return await fn(); } finally { restoreSecretFiles(repo, stashDir); }
}
