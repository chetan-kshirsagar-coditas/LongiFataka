// Finds out which test framework a repo uses, so the tester does not guess. A weaker model writing Jest-style tests
// (expect, describe) in a repo that uses Node's built-in test runner produces tests that crash, and the builder is
// then blamed for it.
import fs from 'node:fs';
import path from 'node:path';

export interface Framework { name: string; hint: string }

const read = (f: string): string => { try { return fs.readFileSync(f, 'utf8'); } catch { return ''; } };

export function detectTestFramework(repo: string): Framework | null {
  const pkgText = read(path.join(repo, 'package.json'));
  if (pkgText) {
    let pkg: any = {};
    try { pkg = JSON.parse(pkgText); } catch { /* an unreadable manifest: fall through to the other checks */ }
    const deps = { ...(pkg.dependencies || {}), ...(pkg.devDependencies || {}) } as Record<string, string>;
    const script = String(pkg.scripts?.test || '');
    const esm = pkg.type === 'module';
    if (deps.vitest || /\bvitest\b/.test(script)) return { name: 'Vitest', hint: "import { describe, it, expect } from 'vitest'; use expect(...).toBe(...) and friends. Do not use jest.fn: use vi.fn." };
    if (deps.jest || /\bjest\b/.test(script)) return { name: 'Jest', hint: 'describe, it and expect are globals; use expect(...).toBe(...) and friends.' };
    if (deps.mocha || /\bmocha\b/.test(script)) return { name: 'Mocha', hint: "describe and it are globals; assert with Node's assert (or chai if it is installed)." };
    if (/\bnode\b(?:\s+--[\w=./-]+)*\s+--test\b/.test(script) || /node:test/.test(script)) {
      return {
        name: "Node's built-in test runner (node:test)",
        hint: esm
          ? "Write ES modules: import { test } from 'node:test'; import assert from 'node:assert/strict'; then test('name', () => { assert.equal(...) }). Import assert yourself. There is no expect and no jest."
          : "Write CommonJS: const { test } = require('node:test'); const assert = require('node:assert/strict'); then test('name', () => { assert.equal(...) }). Require assert yourself. There is no expect and no jest.",
      };
    }
  }
  const py = read(path.join(repo, 'pyproject.toml')) + read(path.join(repo, 'requirements.txt')) + read(path.join(repo, 'requirements-dev.txt')) + read(path.join(repo, 'setup.cfg'));
  if (py) return /pytest/i.test(py) ? { name: 'pytest', hint: 'Files named test_*.py, plain assert statements, no unittest.TestCase.' } : { name: 'unittest', hint: 'Subclass unittest.TestCase in files named test_*.py.' };
  if (fs.existsSync(path.join(repo, 'go.mod'))) return { name: 'go test', hint: 'Files named *_test.go, package testing, func TestXxx(t *testing.T).' };
  return null;
}

export const frameworkBlock = (f?: Framework | null): string => (f
  ? `\nTEST FRAMEWORK (detected from the repo, binding): ${f.name}. ${f.hint} Use only this framework's API. Never mix in another framework's functions.\n`
  : '');
