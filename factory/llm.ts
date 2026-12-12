// One adapter for every model call. Backends: "claude-cli" (dev, uses your subscription) and "opencode" (free models).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { exec } from './util.ts';
import type { FactoryConfig, Role } from '../shared/types.ts';

export interface AgentResult {
  text: string; costUsd: number; tokens: number; model: string; ms: number;
  turns?: number;          // agent-loop turns this call used (claude-cli only)
  sessionId?: string;      // lets a retry continue this session instead of re-exploring the repo
  hitTurnCap?: boolean;    // stopped by maxTurns: file edits made so far are kept, but there may be no final reply
  promptTokens: number;    // estimated size of the prompt we sent
}
export interface CallOptions {
  maxTurns?: number;
  resumeSession?: string;  // continue an earlier session (backends that support it)
}
type Backend = (cfg: FactoryConfig, role: Role, prompt: string, cwd: string, o: CallOptions) => Promise<Omit<AgentResult, 'ms' | 'promptTokens'>>;

// Roles that must not change the repo. The reviewer also gets no shell: the gates already built, linted and
// tested the change, so re-running them in the review only burns turns.
const NO_EDIT = 'Edit,Write,NotebookEdit';
const DISALLOWED: Partial<Record<Role, string>> = { manager: NO_EDIT, supervisor: NO_EDIT, reviewer: NO_EDIT + ',Bash' };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
export const estimateTokens = (s: string): number => Math.ceil(s.length / 4);

// Turn caps per role. A runaway call fails fast with a clear event instead of a silent 15-minute timeout.
export const DEFAULT_MAX_TURNS: Record<Role, number> = { manager: 40, tester: 35, builder: 60, reviewer: 12, supervisor: 25 };
export const maxTurnsFor = (cfg: FactoryConfig, role: Role): number => cfg.maxTurns?.[role] ?? DEFAULT_MAX_TURNS[role];

const claudeCli: Backend = async (cfg, role, prompt, cwd, o) => {
  const c = cfg['claude-cli'];
  const model = c[role] || c.default;
  const args = ['-p', '--output-format', 'json', '--permission-mode', 'bypassPermissions', '--model', model];
  if (DISALLOWED[role]) args.push('--disallowedTools', DISALLOWED[role] as string);
  if (o.maxTurns) args.push('--max-turns', String(o.maxTurns));
  if (o.resumeSession) args.push('--resume', o.resumeSession);
  const r = await exec('claude', args, { cwd, input: prompt, timeoutMs: cfg.timeoutMs });
  let j: any;
  try { j = JSON.parse(r.out); } catch { throw new Error(`claude: unparseable output (${r.code}) ${r.err.slice(0, 300)} ${r.out.slice(0, 300)}`); }
  const hitTurnCap = j.subtype === 'error_max_turns';
  if (j.is_error && !hitTurnCap) throw new Error(`claude error: ${String(j.result).slice(0, 300)}`);
  const u = j.usage || {};
  const tokens = (u.input_tokens || 0) + (u.output_tokens || 0) + (u.cache_creation_input_tokens || 0) + (u.cache_read_input_tokens || 0);
  return { text: j.result || '', costUsd: j.total_cost_usd || 0, tokens, model: 'claude:' + model, turns: j.num_turns, sessionId: j.session_id, hitTurnCap };
};

// Free models via OpenCode CLI. NOTE: untested until a free model is configured in factory.json.
// It gets no turn cap or session resume here: those flags are unverified for opencode, so retries start fresh.
// Inline OpenCode config that registers the team's OpenAI-compatible endpoint as provider "llm". The key is
// referenced as {env:NAME}, never written out, and the config goes to OpenCode by environment, not by file.
export function opencodeConfig(cfg: FactoryConfig): string | null {
  const l = cfg.llm;
  if (!l) return null;
  return JSON.stringify({
    $schema: 'https://opencode.ai/config.json',
    provider: {
      llm: {
        npm: '@ai-sdk/openai-compatible',
        name: 'Team LLM',
        options: { baseURL: l.baseUrl, apiKey: `{env:${l.apiKeyEnv}}` },
        models: { [l.model]: { name: l.model, tool_call: true, limit: { context: l.context ?? 131072, output: l.output ?? 8192 } } },
      },
    },
  });
}

// The prompt travels as an attached file, and some models then treat the attachment's folder as the working folder
// and create files next to it. Say plainly where the work happens.
export const opencodeMessage = (cwd: string): string =>
  `Follow the instructions in the attached file exactly. Your working directory is ${cwd}. Create and edit every file inside it, using paths relative to it; never next to the attached file.`;

const opencode: Backend = async (cfg, _role, prompt, cwd) => {
  let lastErr: unknown;
  const conf = opencodeConfig(cfg);
  const env = conf ? { ...process.env, OPENCODE_CONFIG_CONTENT: conf } : undefined;
  for (const model of cfg.opencode.chain) {
    const f = path.join(os.tmpdir(), `factory-prompt-${Date.now()}-${Math.random().toString(36).slice(2)}.md`);
    fs.writeFileSync(f, prompt);
    try {
      // The message must come BEFORE -f: -f takes many paths and would swallow the message as a file name.
      // --pure skips plugins and the user's own skills; --auto lets the agent edit files without a prompt.
      const r = await exec('opencode', ['run', opencodeMessage(cwd), '--model', model, '-f', f, '--pure', '--auto', '--dir', cwd], { cwd, timeoutMs: cfg.timeoutMs, env });
      // opencode can exit 0 with no answer when the provider refuses (for example a free-usage limit): that is a failure.
      if (!r.out.trim()) throw new Error(`${model} returned nothing. ${r.err.slice(0, 300) || 'exit ' + r.code}`);
      return { text: r.out, costUsd: 0, tokens: estimateTokens(prompt + r.out), model: 'opencode:' + model };
    } catch (e) { lastErr = e; } finally { fs.rmSync(f, { force: true }); }
  }
  throw lastErr instanceof Error ? lastErr : new Error('no opencode models configured');
};

const BACKENDS: Record<string, Backend> = { 'claude-cli': claudeCli, opencode };
export const canResume = (cfg: FactoryConfig): boolean => cfg.backend === 'claude-cli';

// How long to wait before the next try. The team endpoint recovers from a restarting GPU (502/503) in 10 to 20 s, so for
// opencode a short exponential backoff would burn all attempts before it is back; the Claude CLI keeps the short one.
export const retryDelayMs = (backend: string, attempt: number): number => (backend === 'opencode' ? 15000 : 2000 * 2 ** attempt);

// Retries with backoff; opencode falls through its model chain inside the backend (a chain of one is just retried).

export async function callAgent(cfg: FactoryConfig, role: Role, prompt: string, cwd: string, o: CallOptions = {}, attempts = 3): Promise<AgentResult> {
  const fn = BACKENDS[cfg.backend];
  if (!fn) throw new Error('unknown backend ' + cfg.backend);
  const opts: CallOptions = { maxTurns: o.maxTurns ?? maxTurnsFor(cfg, role), resumeSession: canResume(cfg) ? o.resumeSession : undefined };
  let err: unknown;
  for (let i = 0; i < attempts; i++) {
    const t0 = Date.now();
    try { const r = await fn(cfg, role, prompt, cwd, opts); return { ...r, ms: Date.now() - t0, promptTokens: estimateTokens(prompt) }; }
    catch (e) {
      err = e;
      // A session that cannot be resumed (expired, wrong folder) must not burn the remaining attempts.
      if (opts.resumeSession) throw e;
      await sleep(retryDelayMs(cfg.backend, i));
    }
  }
  throw err;
}
