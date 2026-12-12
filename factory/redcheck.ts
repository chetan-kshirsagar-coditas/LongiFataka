// Sanity check for freshly written tests, run BEFORE the builder starts. Before a feature exists its tests must fail
// on an assertion or on the missing feature. A test that crashes on its own setup (an import that points outside the
// repo, a syntax error, nothing discovered) cannot be fixed by the builder, who never sees hidden tests, so it goes
// back to the tester instead.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { TestCounts } from '../shared/types.ts';

const norm = (p: string): string => path.resolve(p).replace(/\\/g, '/').toLowerCase();
const inside = (file: string, root: string): boolean => (norm(file) + '/').startsWith(norm(root) + '/');
const toPath = (s: string): string => (s.startsWith('file:') ? fileURLToPath(s) : s);
const isAbs = (s: string): boolean => /^(?:[a-zA-Z]:[\\/]|\/)/.test(s);

// Returns what is wrong with the test run, one short sentence each. Empty means the run looks like a healthy "red".
export function diagnoseTestRun(out: string, repoRoot: string, counts: TestCounts | null): string[] {
  const problems: string[] = [];

  // A module that cannot be found at a path OUTSIDE the repo is a wrong relative import. (A missing file inside the
  // repo may simply be the file the builder is about to create, so that is a normal red.)
  const importedFrom = out.match(/imported from ([^\r\n]+)/)?.[1]?.trim() || out.match(/Require stack:\s*[\r\n]+\s*-\s*([^\r\n]+)/)?.[1]?.trim();
  for (const m of out.matchAll(/Cannot find (?:module|package) '([^']+)'/g)) {
    let spec = m[1];
    try {
      if (!isAbs(spec) && !spec.startsWith('file:')) {
        if (!spec.startsWith('.') || !importedFrom) continue; // a package name, or no way to resolve it
        spec = path.resolve(path.dirname(toPath(importedFrom.replace(/^['"]|['"]$/g, ''))), spec);
      }
      const p = toPath(spec);
      if (!inside(p, repoRoot)) problems.push(`a test imports "${m[1]}", which resolves outside the repository (${p}). Relative imports must be written for the file's final place in the repo.`);
    } catch { /* an odd path: skip it */ }
  }

  // A real syntax error in a test. Not "does not provide an export named X": that is just the feature not existing yet.
  for (const m of out.matchAll(/^\s*(?:SyntaxError|ParseError)\b[: ]*([^\r\n]*)/gm)) {
    if (/does not provide an export named|requested module/i.test(m[1])) continue;
    problems.push(`a test file has a syntax error: ${m[1].trim().slice(0, 140)}`);
    break;
  }

  // A ReferenceError inside a test is always the test's own bug: something used without importing it (assert, the function under test).
  for (const m of out.matchAll(/ReferenceError: ([\w$.]+) is not defined/g)) { problems.push(`a test uses "${m[1]}" without importing or defining it`); break; }

  if (counts && counts.total === 0) problems.push('the test command ran no tests at all, so the new tests are not being picked up');

  return [...new Set(problems)];
}

// A task whose new tests already pass, once an earlier task of this run has built things, is already satisfied. Calling the
// builder and reviewer for it would only burn minutes ("implementation already complete"). The first task of a run is never
// skipped this way: tests that pass with no new code at all are more likely empty than right. The final regression still runs.
export function alreadySatisfied(run: { ok: boolean }, counts: TestCounts | null, tasksDone: number): boolean {
  return run.ok && !!counts && counts.total > 0 && counts.pass === counts.total && tasksDone > 0;
}

// ---- deterministic repair for the most common mistake of weaker models: a hidden test written in the wrong folder,
// so its relative imports climb out of the repo (a root-level test importing ../src/index.js). The file is moved down
// into test/ (deeper if needed), where the same imports resolve. The hidden folder is laid out like the repo root.
const SOURCE = /\.(?:[cm]?[jt]sx?)$/i;
const SPEC = /(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire\s*\(\s*)['"](\.{1,2}(?:\/[^'"]*)?)['"]/g;

function listFiles(dir: string, base = dir): string[] {
  const out: string[] = [];
  for (const e of fs.existsSync(dir) ? fs.readdirSync(dir, { withFileTypes: true }) : []) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...listFiles(p, base)); else out.push(path.relative(base, p).replace(/\\/g, '/'));
  }
  return out;
}

// How many folder levels a test at `rel` must move down so that none of its relative imports leave the repo root.
export function levelsToFit(rel: string, source: string): number {
  const dir = path.posix.dirname(rel);
  let need = 0;
  for (const m of source.matchAll(SPEC)) {
    const resolved = path.posix.normalize(path.posix.join(dir, m[1]));
    const up = resolved.split('/').filter((p, i, a) => p === '..' && a.slice(0, i).every((q) => q === '..')).length;
    need = Math.max(need, up);
  }
  return need;
}

export function relocateHiddenTests(hiddenDir: string): Array<{ from: string; to: string }> {
  const moved: Array<{ from: string; to: string }> = [];
  for (const rel of listFiles(hiddenDir)) {
    if (!SOURCE.test(rel)) continue;
    const need = levelsToFit(rel, fs.readFileSync(path.join(hiddenDir, rel), 'utf8'));
    if (!need) continue;
    const to = [...['test', ...Array(need - 1).fill('unit')], rel].join('/');
    const dst = path.join(hiddenDir, to);
    if (fs.existsSync(dst)) continue;
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.renameSync(path.join(hiddenDir, rel), dst);
    moved.push({ from: rel, to });
  }
  return moved;
}
