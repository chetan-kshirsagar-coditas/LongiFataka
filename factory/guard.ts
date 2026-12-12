// Read-only roles (manager, reviewer, supervisor) must not change the repo. The Claude CLI can be told which tools a role
// may not use; OpenCode cannot, so a model that decides to "just fix it" would edit code behind the pipeline's back.
// Instead the repo is snapshotted before the call and put back after it, whatever state it was in (including the
// builder's uncommitted work, which the reviewer sees). The real index is not touched while measuring.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { git } from './util.ts';

// A tree hash of everything in the working directory (tracked and untracked, ignored files left out).
export function snapshotTree(repo: string): string | null {
  const gitDir = git(['rev-parse', '--absolute-git-dir'], repo).out;
  if (!gitDir) return null;
  const tmp = path.join(os.tmpdir(), `longifataka-snap-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}`);
  try {
    if (fs.existsSync(path.join(gitDir, 'index'))) fs.copyFileSync(path.join(gitDir, 'index'), tmp);
    const env = { ...process.env, GIT_INDEX_FILE: tmp };
    const add = spawnSync('git', ['add', '-A'], { cwd: repo, env, encoding: 'utf8' });
    if (add.status !== 0) return null;
    const wt = spawnSync('git', ['write-tree'], { cwd: repo, env, encoding: 'utf8' });
    return wt.status === 0 ? wt.stdout.trim() : null;
  } finally { fs.rmSync(tmp, { force: true }); }
}

export const changedBetween = (repo: string, a: string, b: string): string[] =>
  git(['diff-tree', '-r', '--name-only', '--no-commit-id', a, b], repo).out.split('\n').map((s) => s.trim()).filter(Boolean);

// Makes the working directory and the index match `tree` again: changed and deleted files come back, files that were
// not there before are removed. Ignored files (node_modules, .env) are never touched.
export function restoreTree(repo: string, tree: string): boolean {
  const r = git(['read-tree', '--reset', '-u', tree], repo);
  git(['clean', '-fdq'], repo);
  return r.ok;
}

// Runs `fn`, then undoes any change it made to the repo. Returns what it had to undo (empty = it behaved).
export async function guardReadOnly<T>(repo: string, fn: () => Promise<T>): Promise<{ value: T; undone: string[]; failed?: boolean }> {
  const before = snapshotTree(repo);
  const value = await fn();
  if (!before) return { value, undone: [] }; // not a git repo or git unavailable: nothing we can safely do
  const after = snapshotTree(repo);
  if (!after || after === before) return { value, undone: [] };
  const undone = changedBetween(repo, before, after);
  const ok = restoreTree(repo, before);
  return { value, undone, failed: !ok };
}
