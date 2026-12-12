import { spawnSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { RunState, TestCounts } from '../shared/types.ts';

export const now = (): string => new Date().toISOString();

export interface CmdResult { ok: boolean; code: number | null; out: string }

// Run a shell command string synchronously.
export function run(cmd: string, cwd: string, timeout = 300000): CmdResult {
  const r = spawnSync(cmd, { cwd, shell: true, encoding: 'utf8', timeout, maxBuffer: 64 * 1024 * 1024, windowsHide: true });
  const timedOut = (r.error as NodeJS.ErrnoException | undefined)?.code === 'ETIMEDOUT';
  const out = (r.stdout || '') + (r.stderr || '') + (timedOut ? `\n[TIMED OUT: "${cmd}" was killed after ${Math.round(timeout / 1000)} s. Something in it is too slow or never finishes.]` : '');
  return { ok: r.status === 0 && !timedOut, code: r.status, out };
}

export function git(args: string[], cwd: string): { ok: boolean; out: string } {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  return { ok: r.status === 0, out: ((r.stdout || '') + (r.stderr || '')).trim() };
}

// Everything that would be committed (tracked changes, staged changes, new files), as one diff against HEAD,
// built in a throwaway copy of the index so the real staging area is never touched. Resetting the real index
// would undo work such as a staged `git rm`, which tests that read `git ls-files` depend on.
export function fullDiff(cwd: string): string {
  const gitDir = git(['rev-parse', '--absolute-git-dir'], cwd).out;
  const tmp = path.join(os.tmpdir(), `longifataka-index-${process.pid}-${Date.now()}`);
  try {
    if (fs.existsSync(path.join(gitDir, 'index'))) fs.copyFileSync(path.join(gitDir, 'index'), tmp);
    const env = { ...process.env, GIT_INDEX_FILE: tmp };
    spawnSync('git', ['add', '-A'], { cwd, env, encoding: 'utf8' });
    const r = spawnSync('git', ['diff', '--cached'], { cwd, env, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
    return r.stdout || '';
  } finally { fs.rmSync(tmp, { force: true }); }
}

// Parse `git status --porcelain` output into paths. The raw output must NOT be trimmed: the first line starts with a
// space (" M file"), and trimming it makes slice(3) cut the first character of the path.
export function parsePorcelain(raw: string): string[] {
  return raw.split('\n').filter((l) => l.trim()).map((l) => l.slice(3).replace(/^"|"$/g, ''));
}

export function gitPorcelain(cwd: string): string[] {
  const r = spawnSync('git', ['status', '--porcelain', '--untracked-files=all'], { cwd, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  return parsePorcelain(r.stdout || '');
}

// GitHub CLI (no shell, so arguments are never re-parsed).
export function gh(args: string[], cwd: string): { ok: boolean; out: string } {
  const r = spawnSync('gh', args, { cwd, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
  return { ok: r.status === 0, out: ((r.stdout || '') + (r.stderr || '')).trim() };
}

export interface ExecResult { code: number | null; out: string; err: string }

// Spawn an async process with stdin input and a hard timeout (kills the whole tree on Windows).
export function exec(cmd: string, args: string[], opts: { cwd: string; input?: string; timeoutMs: number; env?: NodeJS.ProcessEnv }): Promise<ExecResult> {
  return new Promise((resolve) => {
    const win = process.platform === 'win32';
    const q = (a: string) => (win && /[\s"]/.test(a) ? `"${a.replace(/"/g, '\\"')}"` : a);
    const p = spawn(cmd, win ? args.map(q) : args, { cwd: opts.cwd, shell: win, windowsHide: true, ...(opts.env ? { env: opts.env } : {}) });
    let out = '', err = '', finished = false;
    const finish = (r: ExecResult) => { if (!finished) { finished = true; clearTimeout(t); resolve(r); } };
    const t = setTimeout(() => {
      if (win) spawnSync('taskkill', ['/pid', String(p.pid), '/t', '/f']); else p.kill('SIGKILL');
      finish({ code: -1, out, err: err + '\nTIMEOUT' });
    }, opts.timeoutMs);
    p.stdout.on('data', (d) => (out += d));
    p.stderr.on('data', (d) => (err += d));
    p.on('error', (e) => finish({ code: -1, out, err: String(e) }));
    p.on('close', (code) => finish({ code, out, err }));
    if (opts.input != null) p.stdin.write(opts.input);
    p.stdin.end();
  });
}

// Fixes the mistakes weaker models make most often inside JSON: a double quote inside a string that is not escaped,
// a raw newline or tab inside a string, a backslash before a character that cannot be escaped, and a trailing comma.
// A quote counts as the END of a string only when what follows is structure (, } ] :) or the end of the text.
export function repairJson(src: string): string {
  let out = '';
  let inStr = false;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (!inStr) { out += c; if (c === '"') inStr = true; continue; }
    if (c === '\\') {
      const n = src[i + 1];
      if (n !== undefined && '"\\/bfnrtu'.includes(n)) { out += c + n; i++; } else out += '\\\\';
      continue;
    }
    if (c === '"') {
      let k = i + 1;
      while (k < src.length && /\s/.test(src[k])) k++;
      if (k >= src.length || ',}]:'.includes(src[k])) { out += c; inStr = false; } else out += '\\"';
      continue;
    }
    if (c === '\n') { out += '\\n'; continue; }
    if (c === '\r') { out += '\\r'; continue; }
    if (c === '\t') { out += '\\t'; continue; }
    out += c;
  }
  return out.replace(/,(\s*[}\]])/g, '$1');
}

const tryParse = <T>(s: string): T | null => { try { return JSON.parse(s) as T; } catch { return null; } };

// Pull a JSON object out of model text (fenced block or outermost braces), repairing small mistakes if it must.
export function extractJson<T = Record<string, any>>(text: string): T | null {
  if (!text) return null;
  const fences = [...text.matchAll(/```(?:json)?\s*([\s\S]*?)```/g)].map((m) => m[1]).reverse();
  for (const f of fences) { const j = tryParse<T>(f); if (j) return j; }
  const a = text.indexOf('{'), b = text.lastIndexOf('}');
  const braces = a >= 0 && b > a ? text.slice(a, b + 1) : '';
  if (braces) { const j = tryParse<T>(braces); if (j) return j; }
  // A fence inside a JSON string (a code block in "repoMap") cuts the fenced match short; the braces cover that case.
  for (const f of [...fences, braces]) { if (f) { const j = tryParse<T>(repairJson(f)); if (j && typeof j === 'object') return j; } }
  return null;
}

// Best-effort pass/total from common test runners.
export function parseTests(out: string): TestCounts | null {
  let m: RegExpMatchArray | null;
  if ((m = out.match(/(?:#|ℹ) pass (\d+)[\s\S]*?(?:#|ℹ) fail (\d+)/))) { const p = +m[1], f = +m[2]; return { pass: p, total: p + f }; }
  if ((m = out.match(/Tests:\s+(?:(\d+) failed,\s*)?(?:(\d+) skipped,\s*)?(?:(\d+) passed,\s*)?(\d+) total/))) return { pass: +(m[3] || 0), total: +m[4] };
  const p = out.match(/(\d+) passed/), f = out.match(/(\d+) failed/);
  if (p || f) { const pp = p ? +p[1] : 0, ff = f ? +f[1] : 0; return { pass: pp, total: pp + ff }; }
  return null;
}

export const isTestFile = (f: string): boolean =>
  /(^|[\\/])(tests?|__tests__|spec|e2e)[\\/]/i.test(f) || /\.(test|spec)\.[a-z]+$/i.test(f) || /(^|[\\/])test_[^\\/]*\.py$/.test(f) || /_test\.(go|py)$/.test(f);

const SECRET_PATTERNS: Array<[RegExp, string]> = [
  [/AKIA[0-9A-Z]{16}/, 'AWS access key'],
  [/-----BEGIN (?:RSA |EC |DSA |OPENSSH |PGP )?PRIVATE KEY-----/, 'private key'],
  [/\bsk-(?:ant-|proj-)?[A-Za-z0-9_-]{20,}/, 'API secret key (sk-...)'],
  [/\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{30,}|\bgithub_pat_[A-Za-z0-9_]{40,}/, 'GitHub token'],
  [/\bxox[abposr]-[A-Za-z0-9-]{10,}/, 'Slack token'],
  [/\bAIza[0-9A-Za-z_-]{35}/, 'Google API key'],
  [/_authToken\s*=\s*(?!\$\{)[^\s'"]{12,}/, 'npm registry token'],
];

// A value that is obviously a placeholder, an env reference or a variable, not a real secret.
const PLACEHOLDER = /^(?:<.*>|\$\{.*\}|\$[A-Z_]+|(?:your|my)[-_ ].*|change[-_ ]?me.*|x{3,}.*|\*{3,}|\.{3}|example.*|placeholder.*|dummy.*|redacted.*|todo.*)$|process\.env|import\.meta\.env/i;
const looksReal = (v: string): boolean => v.length >= 16 && /[0-9]/.test(v) && /[A-Za-z]/.test(v) && !PLACEHOLDER.test(v);

// KEY=value or KEY: value where KEY names a credential (.env files, YAML, shell, unquoted config).
const ENV_ASSIGN = /^\s*(?:export\s+)?([A-Za-z0-9_.-]*(?:SECRET|TOKEN|PASSWORD|PASSWD|API_?KEY|PRIVATE_?KEY|ACCESS_?KEY)[A-Za-z0-9_.-]*)\s*[:=]\s*["']?([^\s"'#]+)/i;
// Quoted credential in code: secret = "...", clientSecret: '...', apiKey: "..."
const QUOTED = /(?:password|passwd|secret|api[_-]?key|token)\w*["']?\s*[:=]\s*["']([^"'\s]{8,})["']/i;

// Files that must never be committed, whatever they contain.
export const isSecretFile = (f: string): boolean => {
  const name = f.split(/[\\/]/).pop() || '';
  if (/^\.env(\..+)?$/i.test(name)) return !/\.(example|sample|template|dist|defaults)$/i.test(name);
  return /\.(pem|key|p12|pfx|keystore)$/i.test(name) || /^id_(rsa|ecdsa|ed25519)$/.test(name);
};

// Scan only ADDED lines of a diff. Test files are scanned too, but only for real token formats.
export function scanSecrets(diff: string): string[] {
  const hits: string[] = [];
  let file = '';
  for (const line of diff.split('\n')) {
    if (line.startsWith('+++ ')) {
      file = line.replace(/^\+\+\+ (?:b\/)?/, '').replace(/^"|"$/g, '');
      if (file !== '/dev/null' && isSecretFile(file)) hits.push(`secret file added: ${file}`);
      continue;
    }
    if (!line.startsWith('+')) continue;
    const text = line.slice(1);
    const where = `${file}: ${text.trim().slice(0, 60)}`;
    for (const [re, name] of SECRET_PATTERNS) if (re.test(text)) hits.push(`${name} in ${where}`);
    if (isTestFile(file)) continue;
    const e = text.match(ENV_ASSIGN);
    if (e && looksReal(e[2])) { hits.push(`credential value for ${e[1]} in ${where}`); continue; }
    const q = text.match(QUOTED);
    if (q && looksReal(q[1])) hits.push(`hardcoded credential in ${where}`);
  }
  return [...new Set(hits)];
}

export const tail = (s: string, n = 3500): string => (s.length > n ? '...' + s.slice(-n) : s);

// Stuck tasks are reported from the run state, not only from the transient stuckOn text.
export function stuckLine(state: RunState): string {
  const ids = (state.stuck || []).map((s) => s.id).join(', ');
  return [state.stuckOn, ids ? `stuck tasks: ${ids}` : ''].filter(Boolean).join(' · ') || 'nothing';
}

export function statusText(state: RunState, commits: string): string {
  const hh = new Date().toTimeString().slice(0, 5);
  const t = state.tasks[state.taskIndex];
  const pad = (k: string) => (k + ':').padEnd(10);
  return [
    `# status · team ${state.team} · ${hh}`,
    `${pad('task')}${state.finished ? state.done.length : state.taskIndex + 1} of ${state.tasks.length || '?'} · ${t ? t.title : state.finished ? 'finished' : 'planning'}`,
    `${pad('station')}${state.finished ? 'done' : state.station}`,
    `${pad('tests')}${state.tests.pass} of ${state.tests.total} passing`,
    `${pad('commits')}${commits} so far`,
    `${pad('cost')}$${state.costUsd.toFixed(2)} so far (${state.tokens} tokens, ${state.calls} calls)`,
    `${pad('stuck on')}${stuckLine(state)}`,
    '',
  ].join('\n');
}
