# LongiFataka Factory: Spec (v0.1, draft)

Goal: a ticket goes in, tested software comes out, with nobody touching code. Built for the AI FwD Buildathon, Sat 12 Dec. Solo, zero spend.

## 1. Constraints (from the session slides)

| Rule | What it means for us |
|---|---|
| Build with anything, Claude included | We may use Claude Code (subscription) to write the factory. |
| Run on free or open models. No Claude, no Opus | On Saturday the factory's agents call only free/open models. |
| Hands off after the problem is revealed | We may only watch, restart, and answer the factory's questions. |
| Leave a trail | Commits, logs, and cost per run, kept in the repo. |
| Status every few minutes, same shape for all teams | Reporter writes `status.md` in the slide's format (draft format). |
| Judged: hidden tests pass (by far the heaviest), then the organisers' standards, runs alone, agent team, self-checking, codebase understanding, cost/time, control screen | Spend effort in that order. |

Cost: $0. Free-tier model APIs, open-source tools, local machine only.

## 2. Design principle: swappable model backend

All LLM use goes through one adapter. Two backends, same interface (`run_agent(role, prompt, workdir) -> result`):

- `claude-cli` (dev only): shells out to `claude -p` on the subscription. Fast iteration while building. Never used on Saturday.
- `opencode` (final): OpenCode CLI pointed at a free OpenAI-compatible endpoint, with a fallback chain across providers.

Risk: free models are weaker and flakier than Claude. A factory that only works with Claude fails Saturday. So from Thursday on, every test run uses the free backend. The Claude backend is only for building the factory itself.

## 3. Architecture

Orchestrator: one small Python program (stdlib plus git), restart-safe via `runs/<id>/state.json`. Agents are separate invocations with different prompts and, where possible, different models.

```
ticket.md
  -> MANAGER   reads ticket + repo map, writes spec.md and tasks.json
                 (each task has acceptance criteria)
  -> TESTER    writes tests from the ticket/criteria only, never from code
                 visible tests -> repo; HIDDEN tests -> stored outside builder's reach
  -> per task:
     BUILDER   implements ONE task in its own git worktree; may not edit tests
     GATES     build, unit tests, lint, secrets scan, hidden tests, regression
     REVIEWER  different prompt/model; checks diff against rules/*.md
     fail -> back to BUILDER with the failure text (max N retries, then mark stuck)
     pass -> commit, next task
  -> FINAL     full regression + e2e (Playwright: phone and desktop screenshots,
               real clicks, a11y check) -> merge to main
REPORTER   separate process; every ~3 min writes status.md from run state, not from agents
```

Key mechanisms:
- **No self-grading:** tester never sees builder output; builder never sees hidden tests; reviewer is a separate call. A guard rejects any builder diff that touches test files.
- **Failure goes back, never forward:** a gate failure always returns to the builder. After N retries the task is marked "stuck" and reported, and the factory moves on.
- **Honest numbers:** tests, commits, and cost are read from git and the cost ledger, not agent claims.
- **Repo understanding:** the manager builds a repo map first (tree, entry points, test commands, conventions) and saves it to `.factory/repo-map.md` for all agents.
- **Resilience for free models:** per-call timeout, retry with backoff on rate limits, provider fallback chain, loop detection (same diff or same error three times means escalate), tolerance for malformed tool calls.
- **Stack-generic:** the manager detects the stack and writes `.factory/commands.json` (install, build, test, lint, e2e). Gates read that file.

## 4. Rules (each needs: the rule, where it is written, who checks it)

| Rule | Written in | Checked by |
|---|---|---|
| Login uses Potato | `rules/potato.md` | reviewer + login test |
| Screens use Sunset UI | `rules/sunset-ui.md` | reviewer + screenshot check |
| Every change has tests | `AGENTS.md` | gate blocks merge without tests |
| No secrets in code | `AGENTS.md` | scanner (gitleaks or regex fallback) |

Open: I do not know what Potato and Sunset UI require. We need those docs from the organisers.

## 5. Trail and visibility

- `runs/<id>/`: `events.jsonl` (every agent call, role, model, tokens, duration), `cost.csv`, gate outputs, screenshots.
- Git: one commit per task, author set to the agent role (`manager`, `builder`, `tester`, `reviewer`).
- `status.md` format (draft from the slides): task n of N and name, station, tests passing, commits so far, cost so far, stuck on.
- Control screen (lowest weight, do last): one static HTML page reading `status.json` and `events.jsonl`, with Start/Restart buttons and a box for answering the factory's questions.

## 6. Repo layout (proposed)

```
Software Factory/   (folder; the product is called LongiFataka)
  SPEC.md
  AGENTS.md              repo rules for agents
  rules/                 potato.md, sunset-ui.md, ...
  factory/
    orchestrator.py      state machine
    llm.py               backend adapter (claude-cli | opencode)
    roles/               manager.md, builder.md, tester.md, reviewer.md
    gates.py             build/test/lint/secrets/hidden-test runners
    reporter.py          status writer
    ui/index.html        control screen
  factory.toml           backend, model chain, retry limits, timeouts
  examples/toy-ticket/   dry-run target
  runs/                  per-run trail (gitignored except summaries)
```

## 7. Timeline (competition Sat morning; today is Wed 10 Dec)

| When | Deliverable |
|---|---|
| Wed (today) | Register. Approve this spec. Pick the free model sources. Collect Potato and Sunset UI docs. |
| Thu | Skeleton: adapter, orchestrator loop, manager, builder, one gate. A toy ticket passes end to end on the free backend. |
| Fri day | Tester with hidden tests, reviewer, full gates, Playwright harness, rules files, reporter. |
| Fri evening | Dry runs on 2 or 3 different toy tickets and stacks, free models only, zero hand edits. Fix what breaks. Control screen if time remains. |
| Sat morning | Freeze code. Check API keys and rate limits. Run. |

## 8. Decisions needed

1. Free model sources and API keys (the organiser is sharing a list). I have not verified current free-tier limits and model quality, and we should test tool-calling on each candidate.
2. Base coding agent for the `opencode` backend. Default: OpenCode.
3. Potato and Sunset UI documentation.
4. Whether the Saturday problem is an existing codebase or greenfield (the slides say "one codebase"). This affects how much the repo-map step matters.
5. Machine setup: confirm Python, Node, git, and Playwright are installed, and whether to use WSL.
