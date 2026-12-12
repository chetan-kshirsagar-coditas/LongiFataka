// A factual picture of the repo for the tester and the builder: the real file list from git, the package scripts and
// dependency names, and where the existing tests live. The repo map and the interface contract are written by the manager
// (a model) and can contain a path that does not exist; this block is computed, so it cannot.
import fs from 'node:fs';
import path from 'node:path';
import { git, isTestFile } from './util.ts';
import { GENERATED } from './context.ts';

export const TREE_MAX_LINES = 150;
const NOISE = [/^node_modules\//, /(^|\/)node_modules\//, /^\.git\//, /^\.factory\//, /^factory-logs\//, /^FACTORY\.md$/, /(^|\/)dist\//, /(^|\/)build\//, /\.map$/, /\.min\.js$/];

export function listFiles(repo: string): string[] {
  const r = git(['ls-files', '--cached', '--others', '--exclude-standard'], repo);
  if (!r.ok) return [];
  return [...new Set(r.out.split('\n').map((f) => f.trim().replace(/\\/g, '/')).filter(Boolean))]
    .filter((f) => !NOISE.some((re) => re.test(f)) && !GENERATED.includes(path.posix.basename(f)))
    .sort();
}

// At most `max` lines. A big repo is shown folder by folder: paths deeper than the chosen depth collapse into
// "folder/ (N files)", and the depth shrinks until it fits. The note says so, so nobody mistakes it for the full list.
export function treeLines(files: string[], max = TREE_MAX_LINES): { lines: string[]; collapsed: boolean } {
  if (files.length <= max) return { lines: files, collapsed: false };
  for (let depth = 5; depth >= 1; depth--) {
    const counts = new Map<string, number>(); const order: string[] = [];
    for (const f of files) {
      const parts = f.split('/');
      const key = parts.length > depth + 1 ? parts.slice(0, depth).join('/') + '/' : f;
      if (!counts.has(key)) order.push(key);
      counts.set(key, (counts.get(key) || 0) + 1);
    }
    const lines = order.map((k) => (k.endsWith('/') ? `${k} (${counts.get(k)} files)` : k));
    if (lines.length <= max || depth === 1) return { lines: lines.slice(0, max), collapsed: true };
  }
  return { lines: files.slice(0, max), collapsed: true };
}

function manifest(repo: string): string[] {
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(repo, 'package.json'), 'utf8'));
    const out: string[] = [];
    const scripts = Object.entries(pkg.scripts || {}).slice(0, 15).map(([k, v]) => `${k}: ${String(v).slice(0, 90)}`);
    if (scripts.length) out.push('package.json scripts: ' + scripts.join(' | '));
    const deps = [...Object.keys(pkg.dependencies || {}), ...Object.keys(pkg.devDependencies || {})];
    if (deps.length) out.push('package.json dependencies: ' + deps.slice(0, 40).join(', ') + (deps.length > 40 ? `, … (${deps.length - 40} more)` : ''));
    return out;
  } catch { return []; }
}

// The text block, or '' when there is nothing to say (not a git repo, empty repo).
export function repoTree(repo: string, max = TREE_MAX_LINES): string {
  const files = listFiles(repo);
  if (!files.length) return '';
  const { lines, collapsed } = treeLines(files, max);
  const testDirs = [...new Set(files.filter(isTestFile).map((f) => path.posix.dirname(f) + '/'))].slice(0, 6);
  return [
    ...lines,
    ...(collapsed ? [`(the list is shortened: ${files.length} files in all, deep folders are collapsed)`] : []),
    ...manifest(repo),
    ...(testDirs.length ? [`Existing tests live in: ${testDirs.join(', ')}`] : []),
  ].join('\n');
}
