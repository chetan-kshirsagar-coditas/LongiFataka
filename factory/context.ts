// What goes into a prompt, and how much of it. The goal is fewer agent turns and prompts that fit small
// free-model context windows: hand the agent what it needs up front instead of letting it explore, and
// leave out what it does not need.
import fs from 'node:fs';
import path from 'node:path';
import { git } from './util.ts';
import type { FactoryConfig } from '../shared/types.ts';

// ---- prompt budget
const DEFAULT_CONTEXT_TOKENS: Record<string, number> = { 'claude-cli': 200000, opencode: 32000 };
// The first prompt may use 40% of the window; the rest is left for the agent's own turns.
export function promptBudgetChars(cfg: FactoryConfig): number {
  const tokens = cfg.contextTokens?.[cfg.backend] ?? DEFAULT_CONTEXT_TOKENS[cfg.backend] ?? 32000;
  return Math.floor(tokens * 4 * 0.4);
}
// Shares of the budget per prompt part. The file pack (builder) and the diff (reviewer) never share a prompt.
export const SHARE = { repoMap: 0.08, rules: 0.15, contract: 0.15, files: 0.35, diff: 0.45, feedback: 0.1 } as const;
export const share = (cfg: FactoryConfig, part: keyof typeof SHARE): number => Math.floor(promptBudgetChars(cfg) * SHARE[part]);

export function fitText(s: string, maxChars: number, label = 'text'): string {
  if (!s || s.length <= maxChars) return s;
  const keep = Math.max(0, maxChars - 80);
  return s.slice(0, keep) + `\n…[${label} cut: ${s.length - keep} more characters not shown]`;
}

// ---- rules: only the ones that apply to this task
// A rule file may contain a line "Applies when: word, word, ...". It is included only if one of those words
// appears in the task (title, criteria, contract). Files without that line always apply (AGENTS.md).
export interface RuleFile { name: string; text: string; keywords: string[] }

export function parseRuleFile(name: string, text: string): RuleFile {
  const m = text.match(/^Applies when:\s*(.+)$/im);
  const keywords = m ? m[1].split(',').map((k) => k.trim().toLowerCase()).filter(Boolean) : [];
  return { name, text, keywords };
}

export function loadRuleFiles(root: string): RuleFile[] {
  const files: RuleFile[] = [];
  const agents = path.join(root, 'AGENTS.md');
  if (fs.existsSync(agents)) files.push(parseRuleFile('AGENTS.md', fs.readFileSync(agents, 'utf8')));
  const rd = path.join(root, 'rules');
  if (fs.existsSync(rd)) for (const f of fs.readdirSync(rd).filter((x) => x.endsWith('.md')).sort()) files.push(parseRuleFile(`rules/${f}`, fs.readFileSync(path.join(rd, f), 'utf8')));
  return files;
}

const mentions = (hay: string, kw: string): boolean => {
  const esc = kw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  // Word boundaries only on the sides where the keyword itself is alphanumeric ("api/" must match "api/auth").
  const pre = /^[a-z0-9]/i.test(kw) ? '(^|[^a-z0-9])' : '';
  const post = /[a-z0-9]$/i.test(kw) ? '([^a-z0-9]|$)' : '';
  return new RegExp(`${pre}${esc}${post}`, 'i').test(hay);
};

export function rulesFor(files: RuleFile[], about: string): string {
  return files.filter((f) => !f.keywords.length || f.keywords.some((k) => mentions(about, k))).map((f) => f.text.trim()).join('\n\n');
}

// ---- file pack for the builder
const PATH_RE = /(?:^|[\s`'"(\[])((?:\.\/)?[A-Za-z0-9_@][A-Za-z0-9_.\-/]*\.(?:ts|tsx|js|jsx|mjs|cjs|json|py|go|rs|java|kt|cs|rb|php|css|scss|html|vue|svelte|sql|yml|yaml|toml))(?=$|[\s`'"),:;\]])/gm;

export function pathsIn(text: string): string[] {
  const out = new Set<string>();
  for (const m of text.matchAll(PATH_RE)) {
    const p = m[1].replace(/^\.\//, '');
    if (!/^https?:/.test(p) && !p.includes('node_modules/')) out.add(p);
  }
  return [...out];
}

// Current content of files the task names (contract, criteria) plus the task's own tests. Missing files are
// listed as "to create". Stops at maxChars, largest-last, so small files are always shown whole.
export function filePack(repo: string, paths: string[], maxChars: number): string {
  const existing: Array<{ p: string; body: string }> = [];
  const missing: string[] = [];
  for (const p of [...new Set(paths)]) {
    const abs = path.join(repo, p);
    if (fs.existsSync(abs) && fs.statSync(abs).isFile()) existing.push({ p, body: fs.readFileSync(abs, 'utf8') });
    else missing.push(p);
  }
  existing.sort((a, b) => a.body.length - b.body.length);
  const parts: string[] = [];
  let used = 0;
  const skipped: string[] = [];
  for (const { p, body } of existing) {
    const block = `--- ${p}\n${body}\n`;
    if (used + block.length > maxChars) { skipped.push(p); continue; }
    parts.push(block); used += block.length;
  }
  if (missing.length) parts.push(`Not created yet: ${missing.join(', ')}`);
  if (skipped.length) parts.push(`Too large to include, read them yourself if needed: ${skipped.join(', ')}`);
  return parts.join('\n');
}

// ---- reviewer diff without generated noise
export const GENERATED = ['package-lock.json', 'npm-shrinkwrap.json', 'pnpm-lock.yaml', 'yarn.lock', 'bun.lockb', 'Cargo.lock', 'poetry.lock', 'Pipfile.lock', 'go.sum', 'composer.lock', 'Gemfile.lock'];
const GENERATED_GLOBS = [...GENERATED.map((f) => `**/${f}`), '**/dist/**', '**/build/**', '**/*.min.js', '**/*.map', '**/__snapshots__/**'];

export function reviewDiff(repo: string, maxChars: number): string {
  const exclude = GENERATED_GLOBS.map((g) => `:(exclude,glob)${g}`);
  const diff = git(['diff', '--cached', '--', '.', ...exclude], repo).out;
  const numstat = git(['diff', '--cached', '--numstat', '--', ...GENERATED_GLOBS.map((g) => `:(glob)${g}`)], repo).out;
  const noise = numstat.split('\n').filter(Boolean).map((l) => { const [a, d, f] = l.split('\t'); return `${f}: +${a} -${d}`; });
  const head = noise.length ? `Generated files changed (not shown): ${noise.join(', ')}\n\n` : '';
  return head + fitText(diff, Math.max(1000, maxChars - head.length), 'diff');
}
