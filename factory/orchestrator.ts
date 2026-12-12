import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fork } from 'node:child_process';
import { callAgent, canResume } from './llm.ts';
import type { AgentResult } from './llm.ts';
import { run, git, gh, gitPorcelain, extractJson, parseTests, isTestFile, scanSecrets, fullDiff, tail, now, statusText } from './util.ts';
import * as R from './roles.ts';
import { withSecretsHidden, restoreSecretFiles } from './secrets.ts';
import { loadDecisions } from './decisions.ts';
import { floorTarget, postFloor, finalEvent } from './floor.ts';
import { logCall, writeTrail } from './trail.ts';
import { alreadySatisfied, diagnoseTestRun, relocateHiddenTests } from './redcheck.ts';
import { dropMetaTasks } from './plan.ts';
import { guardReadOnly } from './guard.ts';
import { detectTestFramework } from './testframework.ts';
import { repoTree } from './tree.ts';
import { DEFAULT_QUESTION_TIMEOUT_MS, answersBlock, loadQuestions, needsReplan, normalizeQuestions, openCount, saveQuestions, waitForAnswers } from './questions.ts';
import { loadRuleFiles, rulesFor, filePack, pathsIn, reviewDiff, fitText, share } from './context.ts';
import { AGENT_NAMES, agentLabel } from '../web/src/agents.ts';
import type { FactoryConfig, RunState, Role, Task, Commands, RunEvent } from '../shared/types.ts';

const ROOT = path.resolve(import.meta.dirname, '..');

export interface RunOptions { repo: string; ticketPath?: string; resume?: string; backend?: string; retryStuck?: boolean; merge?: 'auto' | 'pr'; deploy?: string }

function walk(dir: string, base: string = dir): string[] {
  const out: string[] = [];
  if (!fs.existsSync(dir)) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...walk(p, base)); else out.push(path.relative(base, p));
  }
  return out;
}

interface Gate { gate: string; out: string }

// One-line human-readable comment for the board, derived from an agent's JSON reply.
function summarize(role: Role, json: Record<string, any> | null, text: string): string {
  if (!json) return text.slice(0, 200);
  switch (role) {
    case 'manager': return json.blockers?.length ? `Cannot start, needs a human: ${json.blockers.join(' | ')}`.slice(0, 400) : `Planned ${json.tasks?.length ?? 0} task(s): ${(json.tasks || []).map((t: Task) => t.title).join('; ')}`;
    case 'tester': return `Wrote tests (${json.visibleFiles?.length ?? 0} visible, ${json.hiddenFiles?.length ?? 0} hidden)`;
    case 'builder': return (String(json.summary || '').slice(0, 300) + (json.contractConflict ? ` | CONTRACT CONFLICT: ${json.contractConflict}` : '')).slice(0, 500);
    case 'reviewer': return json.verdict === 'pass' ? 'Approved' : `Rejected: ${(json.issues || []).join(' | ')}`.slice(0, 300);
    case 'supervisor': return `Decision: ${json.action}. ${json.reason || ''} ${json.hint || json.explanation || ''}`.slice(0, 400);
  }
}

export async function runFactory(opts: RunOptions): Promise<RunState> {
  const cfg = JSON.parse(fs.readFileSync(path.join(ROOT, 'factory.json'), 'utf8')) as FactoryConfig;
  if (opts.backend) cfg.backend = opts.backend as FactoryConfig['backend'];
  if (process.env.FACTORY_RETRIES) cfg.retries = Number(process.env.FACTORY_RETRIES); // test hook
  const repo = path.resolve(opts.repo);
  const id = opts.resume || new Date().toISOString().replace(/\D/g, '').slice(0, 14);
  const runDir = path.join(ROOT, 'runs', id);
  const hiddenDir = path.join(runDir, 'hidden');
  // Secret files are stashed outside both the repo and the run folder (the tester is told the run folder's path).
  const stashDir = path.join(os.tmpdir(), 'longifataka-secrets', id);
  fs.mkdirSync(hiddenDir, { recursive: true });
  const statePath = path.join(runDir, 'state.json');
  const resuming = fs.existsSync(statePath);
  const state: RunState = resuming
    ? JSON.parse(fs.readFileSync(statePath, 'utf8'))
    : { id, team: cfg.team, repo, backend: cfg.backend, started: now(), tasks: [], done: [], stuck: [], station: 'init', taskIndex: 0, tests: { pass: 0, total: 0 }, costUsd: 0, tokens: 0, calls: 0, finished: false, stuckOn: '' };
  const save = () => fs.writeFileSync(statePath, JSON.stringify(state, null, 2));
  const station = (s: string) => { state.station = s; save(); };
  const log = (evt: Omit<RunEvent, 't'>) => fs.appendFileSync(path.join(runDir, 'events.jsonl'), JSON.stringify({ t: now(), ...evt }) + '\n');

  state.waitingOnHuman = false; // a run killed while it waited must not look like it is still waiting
  if (resuming && opts.retryStuck) { state.stuck = []; state.finished = false; state.result = ''; state.stuckOn = ''; delete state.ended; }
  if (!resuming) {
    if (!opts.ticketPath) throw new Error('ticketPath required for a new run');
    fs.copyFileSync(opts.ticketPath, path.join(runDir, 'ticket.md'));
  }
  const ticket = fs.readFileSync(path.join(runDir, 'ticket.md'), 'utf8');
  const ruleFiles = loadRuleFiles(ROOT);
  // Only the rule files whose "Applies when" keywords appear in the task (AGENTS.md always applies).
  const rulesForTask = (task: Task): string => fitText(rulesFor(ruleFiles, [task.title, ...task.criteria, state.interfaces || ''].join('\n')), share(cfg, 'rules'), 'rules');
  // Read fresh for every agent call: a human decision or hint added mid-run applies from the next call.
  const ctx = (): R.Ctx => ({ contract: fitText(state.interfaces || '', share(cfg, 'contract'), 'contract'), decisions: [loadDecisions(ROOT, repo, fs.readFileSync(path.join(runDir, 'ticket.md'), 'utf8')), answersBlock(loadQuestions(runDir))].filter(Boolean).join('\n\n') });

  // ---- repo prep
  if (!fs.existsSync(path.join(repo, '.git'))) git(['init'], repo);
  // A commit that fails must never go unnoticed: later steps (the merge, "merged") rely on it. The real git error is logged.
  const commit = (role: string, msg: string) => {
    const add = git(['add', '-A'], repo);
    const r = git(['-c', `user.name=${AGENT_NAMES[role] ? agentLabel(role) : role}`, '-c', `user.email=${role}@factory.local`, 'commit', '-m', `[${role}] ${msg}`, '--allow-empty'], repo);
    if (!add.ok || !r.ok) log({ type: 'error', msg: `git ${add.ok ? 'commit' : 'add'} failed for "[${role}] ${msg}": ${(add.ok ? r.out : add.out).slice(0, 400)}` });
    return r;
  };
  // Connected GitHub repo: start from the latest base branch.
  const hasRemote = git(['remote'], repo).out.split(/\s+/).includes('origin');
  if (!resuming && hasRemote) {
    git(['fetch', 'origin'], repo);
    const cur = git(['branch', '--show-current'], repo).out;
    if (cur && git(['ls-remote', '--heads', 'origin', cur], repo).out) git(['pull', '--ff-only', 'origin', cur], repo);
  }
  fs.mkdirSync(path.join(repo, '.git', 'info'), { recursive: true });
  const excludeFile = path.join(repo, '.git', 'info', 'exclude');
  const excluded = fs.existsSync(excludeFile) ? fs.readFileSync(excludeFile, 'utf8') : '';
  // Never let a factory commit (`git add -A`) pick up local secrets, even in a repo whose .gitignore forgot them.
  const wanted = ['.factory/', '.env', '.env.*', '!.env.example', '!.env.sample', '!.env.template', '*.tsbuildinfo'].filter((l) => !excluded.split(/\r?\n/).includes(l));
  if (wanted.length) fs.appendFileSync(excludeFile, '\n' + wanted.join('\n') + '\n');
  // A killed run can leave secret files in the stash: put them back first.
  const recovered = restoreSecretFiles(repo, stashDir);
  if (recovered.length) log({ type: 'guard', msg: `could not restore stashed secret files, they exist again in the repo: ${recovered.join(', ')}` });
  if (!resuming) {
    if (git(['status', '--porcelain'], repo).out || !git(['rev-parse', 'HEAD'], repo).ok) commit('factory', 'snapshot before run');
    state.baseBranch = git(['branch', '--show-current'], repo).out;
    state.baseSha = git(['rev-parse', 'HEAD'], repo).out;
    git(['checkout', '-b', `factory/${id}`], repo);
  }
  save();

  const reporter = fork(path.join(ROOT, 'factory', 'reporter.ts'), [runDir, repo, String(cfg.statusEveryMs)]);

  // ---- agent call wrapper (cost ledger + event trail)
  function account(role: Role, r: AgentResult, json: Record<string, any> | null, resumed = false) {
    state.costUsd += r.costUsd; state.tokens += r.tokens; state.calls += 1; save();
    // time,role,model,tokens,cost,ms,turns,promptTokens,resumed
    fs.appendFileSync(path.join(runDir, 'cost.csv'), `${now()},${role},${r.model},${r.tokens},${r.costUsd.toFixed(4)},${r.ms},${r.turns ?? ''},${r.promptTokens},${resumed ? 1 : 0}\n`);
    log({ type: 'agent', role, model: r.model, tokens: r.tokens, costUsd: r.costUsd, ms: r.ms, turns: r.turns, promptTokens: r.promptTokens, resumed, hitTurnCap: r.hitTurnCap, preview: r.text.slice(0, 400), summary: summarize(role, json, r.text) });
    if (r.hitTurnCap) log({ type: 'guard', msg: `${role} hit its turn cap after ${r.turns ?? '?'} turns; its file edits are kept` });
  }
  // resume: continue an earlier session of this role with a short prompt (no re-exploring). If the session
  // cannot be resumed, fall back to the full prompt in a fresh session.
  async function agent(role: Role, prompt: string, resume?: { session?: string; prompt: string }): Promise<{ text: string; json: Record<string, any> | null; sessionId?: string }> {
    // Agents never see local secret files (.env, keys): they could read them and send them to the model provider.
    const call = async (p: string, o: { resumeSession?: string; maxTurns?: number } = {}) => {
      const res = await withSecretsHidden(repo, stashDir, () => callAgent(cfg, role, p, repo, o));
      logCall(runDir, role, res.model, p, res.text); // the prompt and reply land in factory-logs/ at the end of the run
      return res;
    };
    let r: AgentResult;
    let resumed = false;
    if (resume?.session && canResume(cfg)) {
      try { r = await call(resume.prompt, { resumeSession: resume.session }); resumed = true; }
      catch (e) { log({ type: 'guard', msg: `${role}: could not resume the previous session (${(e as Error).message.slice(0, 120)}); starting fresh` }); r = await call(prompt); }
    } else r = await call(prompt);
    let json = extractJson(r.text);
    if (!json && R.needsJson(role)) {
      account(role, r, null, resumed);
      // Ask for the JSON in the same session if we can (cheap); otherwise re-send the whole prompt.
      const ask = 'Stop working now. Reply with ONLY the required ```json block describing what you did, nothing else.';
      let again: AgentResult | null = null;
      if (r.sessionId && canResume(cfg)) { try { again = await call(ask, { resumeSession: r.sessionId, maxTurns: 3 }); resumed = true; } catch { again = null; } }
      r = again ?? await call(R.jsonFixPrompt(r.text));
      json = extractJson(r.text);
    }
    account(role, r, json, resumed);
    return { text: r.text, json, sessionId: r.sessionId };
  }

  // Read-only roles must not change the repo. OpenCode cannot forbid tools per role, so whatever a manager, reviewer or
  // supervisor changed is undone after its call, and logged. Work that was already in the tree (the builder's) stays.
  async function guarded<T>(role: Role, fn: () => Promise<T>): Promise<T> {
    const g = await guardReadOnly(repo, fn);
    for (const f of g.undone) log({ type: 'guard', msg: `${role} changed ${f}; undone (the ${role} only reads)` });
    if (g.failed) log({ type: 'error', msg: `could not undo the ${role}'s changes to: ${g.undone.join(', ')}` });
    return g.value;
  }

  // ---- gates
  // Long enough for a real suite; a timeout is reported as such, not as a plain test failure.
  const gateTimeout = cfg.gateTimeoutMs ?? 900000;
  function gates(taskId: string): Gate | null {
    const c = state.commands as Commands;
    const step = (name: string, cmd?: string): Gate | null => {
      if (!cmd) return null;
      const r = run(cmd, repo, gateTimeout);
      log({ type: 'gate', name, ok: r.ok, out: tail(r.out, 1500) });
      return r.ok ? null : { gate: name, out: tail(r.out) };
    };
    // Cheapest check first, and the test suite runs ONCE per attempt, with the hidden tests already in place.
    let f = step('lint', c.lint); if (f) return f;
    f = step('build', c.build); if (f) return f;
    const hits = scanSecrets(fullDiff(repo));
    if (hits.length) return { gate: 'secrets', out: 'Secrets found in diff:\n' + hits.join('\n') };
    const copied: string[] = [];
    try {
      for (const tid of [...state.done, taskId]) {
        const d = path.join(hiddenDir, tid);
        for (const rel of walk(d)) { const dst = path.join(repo, rel); fs.mkdirSync(path.dirname(dst), { recursive: true }); fs.copyFileSync(path.join(d, rel), dst); copied.push(dst); }
      }
      const r = run(c.test, repo, gateTimeout);
      log({ type: 'gate', name: copied.length ? 'tests (visible + hidden)' : 'test', ok: r.ok, out: tail(r.out, 1500) });
      const counts = parseTests(r.out); if (counts) state.tests = counts; save();
      if (!r.ok) return { gate: 'tests', out: tail(r.out) };
    } finally { for (const f2 of copied) fs.rmSync(f2, { force: true }); }
    return null;
  }

  const porcelain = () => gitPorcelain(repo);

  try {
    // ---- 1. manager
    if (!state.tasks.length) {
      station('plan');
      let m = await guarded('manager', () => agent('manager', R.managerPrompt(ticket, ctx())));
      const blockers: string[] = Array.isArray(m.json?.blockers) ? m.json.blockers.map(String).filter(Boolean) : [];
      if (blockers.length) {
        // A contradictory or incomplete ticket is a question for a human, not something to build around.
        state.stuck.push({ id: 'plan', title: 'The ticket needs clarification', reason: blockers.map((b) => '- ' + b).join('\n') });
        state.result = 'needs-human: the ticket needs clarification';
        state.stuckOn = state.result;
        log({ type: 'guard', msg: 'Manager stopped the run: ' + blockers.join(' | ') });
        save();
        return state;
      }
      // Questions for a person: wait a limited time, then take the manager's own default. The plan already follows the defaults.
      const asked = normalizeQuestions(m.json?.questions, now());
      if (asked.length) {
        const timeoutMs = cfg.questionTimeoutMs ?? DEFAULT_QUESTION_TIMEOUT_MS;
        saveQuestions(runDir, asked);
        state.waitingOnHuman = true; state.stuckOn = `waiting for a person to answer ${asked.length} question${asked.length > 1 ? 's' : ''}`; save();
        log({ type: 'guard', msg: `the manager asked ${asked.length} question(s): ${asked.map((q) => q.q).join(' | ')}. Waiting up to ${Math.round(timeoutMs / 60000)} min, then its defaults are used` });
        const settled = await waitForAnswers(runDir, timeoutMs);
        state.waitingOnHuman = false; state.stuckOn = ''; save();
        log({ type: 'guard', msg: `questions settled: ${settled.map((q) => `${q.q} -> ${q.answer} (${q.answeredBy})`).join(' | ')}` });
        // A different answer than the assumed default changes the plan: plan again, now with the answers as binding decisions.
        if (needsReplan(settled) && !openCount(settled)) m = await guarded('manager', () => agent('manager', R.managerPrompt(ticket, ctx())));
      }
      if (!m.json || !m.json.tasks?.length || !m.json.commands?.test) throw new Error('manager produced no usable plan');
      // Tasks that only write or run tests are dropped: the tester and the gates already do that for every task.
      const cleaned = dropMetaTasks(m.json.tasks as Task[]);
      if (cleaned.dropped.length) log({ type: 'guard', msg: `dropped ${cleaned.dropped.length} planned task(s) that only write or run tests: ${cleaned.dropped.map((t) => t.title).join(' | ')}` });
      m.json.tasks = cleaned.tasks;
      Object.assign(state, { tasks: m.json.tasks, commands: m.json.commands, repoMap: m.json.repoMap || '', interfaces: typeof m.json.interfaces === 'string' ? m.json.interfaces : JSON.stringify(m.json.interfaces || '') });
      fs.mkdirSync(path.join(repo, '.factory'), { recursive: true });
      fs.writeFileSync(path.join(repo, '.factory', 'repo-map.md'), state.repoMap || '');
      fs.writeFileSync(path.join(runDir, 'interfaces.md'), state.interfaces || '');
      fs.writeFileSync(path.join(runDir, 'plan.json'), JSON.stringify(m.json, null, 2));
      save();
      if (state.commands?.install) { station('install'); run(state.commands.install, repo, 600000); commit('factory', 'install'); }
    }
    const commands = state.commands as Commands;
    const repoMap = fitText(state.repoMap || '', share(cfg, 'repoMap'), 'repo map');

    // ---- 2. tasks
    // Remove an unfinished task's visible tests so they cannot fail the suite for later tasks.
    const dropTests = (taskId: string, who: string) => {
      // Hidden tests go too: a retried task gets a fresh tester, and stale hidden tests would judge it on old expectations.
      fs.rmSync(path.join(hiddenDir, taskId), { recursive: true, force: true });
      const files = state.testFiles?.[taskId] || [];
      if (!files.length) return;
      for (const f of files) git(['rm', '-q', '-f', '--ignore-unmatch', '--', f], repo);
      commit(who, `drop tests of unfinished task ${taskId}`);
    };

    for (let i = 0; i < state.tasks.length; i++) {
      const task = state.tasks[i];
      state.taskIndex = i; state.stuckOn = '';
      if (state.done.includes(task.id) || state.stuck.some((s) => s.id === task.id)) continue;
      save();

      station('test-author');
      // Hidden tests go in a folder per task: the gates copy in hidden/<task id>/ for every finished task plus this one.
      fs.rmSync(path.join(hiddenDir, task.id), { recursive: true, force: true });
      fs.mkdirSync(path.join(hiddenDir, task.id), { recursive: true });
      const testerPrompt = R.testerPrompt(task, repoMap, path.join(hiddenDir, task.id), commands, { ...ctx(), framework: detectTestFramework(repo), maxTests: cfg.testerMaxTests, tree: repoTree(repo) });
      const revertNonTestEdits = () => {
        for (const f of porcelain()) {
          if (isTestFile(f)) continue;
          // Tracked file: restore it. Untracked file: remove it. (Removing after a restore deleted tracked files.)
          if (git(['ls-files', '--error-unmatch', '--', f], repo).ok) git(['checkout', 'HEAD', '--', f], repo);
          else fs.rmSync(path.join(repo, f), { recursive: true, force: true });
          log({ type: 'guard', msg: `tester touched non-test file ${f}; reverted` });
        }
        fs.mkdirSync(path.join(hiddenDir, task.id), { recursive: true });
      };
      // Hidden tests written in the wrong folder get moved where their imports resolve, whatever the model claims.
      const relocate = () => { for (const mv of relocateHiddenTests(path.join(hiddenDir, task.id))) log({ type: 'guard', msg: `moved hidden test ${mv.from} to ${mv.to}: its imports climbed out of the repo` }); };
      await agent('tester', testerPrompt);
      revertNonTestEdits();
      relocate();

      // Red check: the new tests must fail on the missing feature, not crash on their own setup. The builder never
      // sees hidden tests, so a broken one can only be fixed here, by the tester.
      let satisfied = false;
      for (let fix = 0; ; fix++) {
        const copied: string[] = [];
        let r: ReturnType<typeof run>;
        try {
          for (const rel of walk(path.join(hiddenDir, task.id))) { const dst = path.join(repo, rel); fs.mkdirSync(path.dirname(dst), { recursive: true }); fs.copyFileSync(path.join(path.join(hiddenDir, task.id), rel), dst); copied.push(dst); }
          r = run(commands.test, repo, gateTimeout);
        } finally { for (const f2 of copied) fs.rmSync(f2, { force: true }); }
        const problems = diagnoseTestRun(r.out, repo, parseTests(r.out));
        log({ type: 'gate', name: 'red-check', ok: !problems.length, out: problems.length ? problems.join('\n') + '\n' + tail(r.out, 800) : (r.ok ? 'the new tests already pass' : 'the new tests fail on the missing feature, as they should') });
        if (!problems.length) { satisfied = alreadySatisfied(r, parseTests(r.out), state.done.length); if (satisfied) { const c = parseTests(r.out); if (c) state.tests = c; } break; }
        if (fix >= 2) { log({ type: 'guard', msg: `the tester's tests are still broken after ${fix} fixes: ${problems.join(' | ')}` }); break; }
        await agent('tester', testerPrompt + R.testerFixBlock(problems, tail(r.out, 1500)));
        revertNonTestEdits();
        relocate();
      }
      commit('tester', `tests for ${task.id}: ${task.title}`);
      (state.testFiles ??= {})[task.id] = git(['show', '--name-only', '--format=', 'HEAD'], repo).out.split('\n').filter(Boolean);
      const lockedTests = new Set(git(['ls-files'], repo).out.split('\n').filter(isTestFile));

      // The builder loop: build, gates, review. Fails back to the builder with the error.
      const buildLoop = async (initialFeedback: string, attempts: number): Promise<{ passed: boolean; feedback: string; history: string[] }> => {
        let feedback = initialFeedback;
        let session: string | undefined; // the builder's last session, continued on retry
        const history: string[] = [];
        for (let attempt = 1; attempt <= attempts; attempt++) {
          station('build');
          state.stuckOn = attempt > 1 || initialFeedback ? `task ${task.id}: attempt ${attempt}/${attempts}` : '';
          const taskTests = state.testFiles?.[task.id] || [];
          const files = filePack(repo, [...pathsIn([state.interfaces || '', task.title, ...task.criteria].join('\n')), ...taskTests], share(cfg, 'files'));
          const bctx = { ...ctx(), taskTests, files, tree: repoTree(repo) };
          const fb = fitText(feedback, share(cfg, 'feedback'), 'failure output');
          const b = await agent('builder', R.builderPrompt(task, repoMap, commands, fb, rulesForTask(task), bctx), session && fb ? { session, prompt: R.builderRetryPrompt(fb, bctx) } : undefined);
          session = b.sessionId;
          const tampered = porcelain().filter((f) => lockedTests.has(f));
          for (const f of tampered) git(['checkout', '--', f], repo);
          if (tampered.length) log({ type: 'guard', msg: `builder edited tests; reverted: ${tampered.join(', ')}` });

          station('gates');
          const g = gates(task.id);
          if (g) {
            feedback = `Gate "${g.gate}" failed:\n${g.out}` + (tampered.length ? `\nYou edited protected test files (${tampered.join(', ')}); changes were reverted. Fix the code, not the tests.` : '');
            history.push(feedback.slice(0, 900));
            log({ type: 'retry', task: task.id, attempt, gate: g.gate });
            continue;
          }

          station('review');
          git(['add', '-A'], repo);
          const diff = reviewDiff(repo, share(cfg, 'diff'));
          const rv = await guarded('reviewer', () => agent('reviewer', R.reviewerPrompt(task, diff, rulesForTask(task), ctx())));
          if (!rv.json || rv.json.verdict !== 'pass') {
            feedback = 'Reviewer rejected:\n' + ((rv.json?.issues as string[] | undefined) || ['no verdict given']).map((x) => '- ' + x).join('\n');
            history.push(feedback.slice(0, 900));
            log({ type: 'retry', task: task.id, attempt, gate: 'review' });
            continue;
          }
          commit('builder', `${task.id}: ${task.title}`);
          return { passed: true, feedback: '', history };
        }
        return { passed: false, feedback, history };
      };

      if (satisfied) log({ type: 'guard', msg: `${task.id} is already satisfied: its new tests pass with the code from earlier tasks, so the builder and reviewer are skipped` });
      let res = satisfied ? { passed: true, feedback: '', history: [] as string[] } : await buildLoop('', cfg.retries);

      // Supervisor: one consultation per task. It can direct, re-plan or escalate. It cannot waive a gate.
      if (!res.passed && !task.consults) {
        task.consults = 1; station('supervisor'); save();
        const canReplan = !task.parent;
        const sup = await guarded('supervisor', () => agent('supervisor', R.supervisorPrompt(task, repoMap, ticket, res.history, canReplan, ctx())));
        const d = (sup.json || {}) as Record<string, any>;
        if (typeof d.interfacesAddendum === 'string' && d.interfacesAddendum.trim()) {
          state.interfaces = `${state.interfaces || ''}\n\n### Addendum (supervisor, ${task.id})\n${d.interfacesAddendum.trim()}`.trim();
          fs.writeFileSync(path.join(runDir, 'interfaces.md'), state.interfaces); save();
        }
        const subs: Task[] = canReplan && d.action === 'replan' && Array.isArray(d.tasks)
          ? d.tasks.slice(0, 4).map((t: Task, k: number) => ({ id: `${task.id}.${k + 1}`, title: String(t.title || ''), criteria: Array.isArray(t.criteria) ? t.criteria.map(String) : [], parent: task.id })).filter((t: Task) => t.title && t.criteria.length)
          : [];
        if (d.action === 'retry' && d.hint) {
          res = await buildLoop(`Supervisor guidance: ${d.hint}\n\nLast failure:\n${res.feedback}`, 2);
        } else if (subs.length) {
          git(['reset', '--hard', 'HEAD'], repo); git(['clean', '-fd'], repo);
          dropTests(task.id, 'supervisor');
          (state.replans ??= []).push({ from: task.id, to: subs.map((x) => x.id), reason: String(d.reason || '') });
          state.tasks.splice(i, 1, ...subs);
          save(); i--; continue;
        } else {
          res.feedback = `Supervisor: ${d.explanation || d.reason || 'this needs a human decision'}\n\n${res.feedback}`;
        }
      }

      if (res.passed) { state.done.push(task.id); state.stuckOn = ''; }
      else {
        state.stuck.push({ id: task.id, title: task.title, reason: res.feedback.slice(0, 900) });
        state.stuckOn = `task ${task.id} needs a human`;
        git(['reset', '--hard', 'HEAD'], repo); git(['clean', '-fd'], repo);
        dropTests(task.id, 'factory');
        log({ type: 'stuck', task: task.id });
      }
      save();
    }

    // ---- 3. final regression (+ optional e2e)
    station('final-checks');
    const final = gates('__final__');
    let e2e: ReturnType<typeof run> | null = null;
    if (commands.e2e) { e2e = run(commands.e2e, repo, 900000); log({ type: 'gate', name: 'e2e', ok: e2e.ok, out: tail(e2e.out, 1500) }); }
    const ok = !final && (!e2e || e2e.ok) && state.stuck.length === 0;
    const why = final ? `final gate ${final.gate} failed` : state.stuck.length ? 'stuck tasks' : 'e2e failed';
    // The trail goes into the repo before the push, so it is on the pull request and on main: FACTORY.md plus factory-logs/.
    try {
      writeTrail({ repo, runDir, runId: id, state, decisionsText: loadDecisions(ROOT, repo, fs.readFileSync(path.join(runDir, 'ticket.md'), 'utf8')) }); // the answers to questions are recorded on their own
      commit('factory', 'add the factory trail (FACTORY.md and factory-logs)');
    } catch (e) { log({ type: 'error', msg: 'could not write the factory trail: ' + (e as Error).message }); }
    const base = state.baseBranch as string;
    const branch = `factory/${id}`;
    let merged = false;

    if (hasRemote) {
      // Ticket -> pull request (draft if anything is unfinished) -> merge -> deploy.
      const title = `[factory] ${ticket.split('\n')[0].replace(/^#\s*/, '').replace(/["\r]/g, '').slice(0, 80)}`;
      const bodyFile = path.join(runDir, 'pr-body.md');
      fs.writeFileSync(bodyFile, [
        `Opened by the LongiFataka factory (run \`${id}\`).`, '',
        '## Tasks', ...state.tasks.map((t) => `- [${state.done.includes(t.id) ? 'x' : ' '}] ${t.title}`), '',
        `**Tests:** ${state.tests.pass}/${state.tests.total} passing`,
        `**Cost:** ${state.costUsd.toFixed(2)} (${state.tokens} tokens, ${state.calls} agent calls)`,
        state.stuck.length ? `\n**Needs a human:** ${state.stuck.map((s) => s.id + ' ' + s.title).join(', ')}` : '',
      ].join('\n'));
      if (!git(['ls-remote', '--heads', 'origin', base], repo).out) git(['push', 'origin', `${base}:${base}`], repo);
      const pushed = git(['push', '-u', 'origin', branch], repo);
      log({ type: 'gate', name: 'push', ok: pushed.ok, out: pushed.out.slice(-600) });
      let url = '';
      if (pushed.ok) {
        const args = ['pr', 'create', '--base', base, '--head', branch, '--title', title, '--body-file', bodyFile];
        if (!ok) args.push('--draft');
        const pr = gh(args, repo);
        url = pr.ok ? (pr.out.split('\n').pop() || '').trim() : gh(['pr', 'view', branch, '--json', 'url', '--jq', '.url'], repo).out.trim();
        log({ type: 'gate', name: 'open-pr', ok: !!url.startsWith('http'), out: url || pr.out.slice(-600) });
        if (!url.startsWith('http')) url = '';
      }
      if (url) state.prUrl = url;
      if (ok && url && opts.merge !== 'pr') {
        gh(['pr', 'ready', url], repo);
        const mr = gh(['pr', 'merge', url, '--merge'], repo);
        log({ type: 'gate', name: 'merge-pr', ok: mr.ok, out: mr.out.slice(-600) });
        if (mr.ok) { git(['checkout', base], repo); git(['pull', '--ff-only', 'origin', base], repo); merged = true; }
      }
      state.result = merged ? 'merged' : ok ? (url ? 'pr-open' : 'not merged: could not open the pull request') : 'not merged: ' + why;
    } else {
      let mergeWhy = '';
      if (ok) {
        // Success is only claimed once the branch is really part of the base branch.
        const co = git(['checkout', base], repo);
        const mg = co.ok ? git(['-c', 'user.name=factory', '-c', 'user.email=factory@factory.local', 'merge', '--no-ff', '-m', `[factory] merge run ${id}`, branch], repo) : co;
        merged = mg.ok && git(['merge-base', '--is-ancestor', branch, base], repo).ok;
        if (!merged) { mergeWhy = (co.ok ? 'merge' : 'checkout of ' + base) + ' failed: ' + mg.out.slice(0, 300); log({ type: 'error', msg: mergeWhy }); }
      }
      state.result = merged ? 'merged' : ok ? 'not merged: ' + mergeWhy : 'not merged: ' + why;
    }

    if (merged && opts.deploy) {
      station('deploy');
      const d = run(opts.deploy, repo, 900000);
      log({ type: 'gate', name: 'deploy', ok: d.ok, out: tail(d.out, 1500) });
      state.deploy = d.ok ? 'deployed' : 'deploy failed';
      if (!d.ok) state.stuckOn = 'deploy failed';
    }
    if (!state.result?.startsWith('merged') && !state.result?.startsWith('pr-open')) state.stuckOn = state.result as string;
  } catch (e) {
    state.result = 'error: ' + (e as Error).message; state.stuckOn = state.result; log({ type: 'error', msg: (e as Error).stack });
  } finally {
    restoreSecretFiles(repo, stashDir);
    if (state.station !== 'done') state.lastStation = state.station; // where it was when it ended, for the big screen
    state.finished = true; state.station = 'done'; state.ended = now(); save();
    fs.writeFileSync(path.join(runDir, 'summary.md'), `# Run ${id}\nResult: ${state.result}\nTasks done: ${state.done.length}/${state.tasks.length}\nStuck: ${state.stuck.map((s) => s.id).join(', ') || 'none'}\nCost: $${state.costUsd.toFixed(2)} (${state.tokens} tokens, ${state.calls} calls)\n`);
    reporter.kill('SIGTERM');
    await postFloor(floorTarget(), finalEvent(state, runDir, repo), { run: id }); // compulsory "done" when the work really shipped
    await new Promise((r) => setTimeout(r, 500));
    fs.writeFileSync(path.join(runDir, 'status.md'), statusText(state, git(['rev-list', '--count', `${state.baseSha}..HEAD`], repo).out || '0'));
  }
  return state;
}
