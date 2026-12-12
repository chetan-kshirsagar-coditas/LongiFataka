# How to run the factory

## 1. Set up once

You need Node.js 22 or later, git, and the GitHub CLI signed in (`gh auth login`) so the factory can clone and push.

```bash
npm install
npm run build
```

**Models.** Set `"backend"` in `factory.json`:

- `opencode`: any model OpenCode can reach, including free and open-weight ones. Install OpenCode, run
  `opencode auth login` once to store a provider key, then list models in the `opencode.chain` array of `factory.json`
  (for example `openrouter/<vendor>/<model>:free`). The factory tries them in order and falls through when one fails or is rate limited.
- `claude-cli`: the Claude CLI, for development only.

**Any OpenAI-compatible endpoint.** Set the `llm` block in `factory.json` (`baseUrl`, `model`, and `apiKeyEnv`, the
name of the environment variable that holds the key), put the key in `.env`, and list `llm/<model>` first in
`opencode.chain`. Switching to another provider is a change to those three lines. The key is handed to OpenCode by
reference and is never written to a file or to the repository being worked on.

The chain is tried in order for every call. It is currently `openrouter/deepseek/deepseek-v4.1-flash`, then
`openrouter/z-ai/glm-5.3-flash`, both on the team's OpenRouter credit (key stored with `opencode auth login` and as
`OPENROUTER_API_KEY` in `.env`). The `llm` block (the team GPU model) stays configured and can be put back in the chain.

You can also pick the backend per run with `--backend`, or on the board.

**Secrets.** Copy `.env.example` to `.env` and fill it in. `.env` is never committed.

| Variable | Meaning |
| --- | --- |
| `FACTORY_FLOOR_URL` | Address of the Factory Floor server, for example `http://SERVER:8787` |
| `FACTORY_TOKEN` | Your team token for Factory Floor |
| `LLM_API_KEY` | Key for the OpenAI-compatible model in `factory.json` |

Without both, live reporting is switched off and the factory still works. While a run is going it sends a heartbeat every
minute. When no run is going, the board itself sends one every minute ("Idle", or "Waiting for a person" when a ticket needs
you), so the tile never turns red just because the factory is quiet. After a `done` it sends nothing, so your finish time is
never cleared. The **Factory Floor** tab has a switch to turn all reporting on or off.

The tester writes at most 5 tests per set (visible and hidden) by default, because writing tests is the slowest call of a run.
Change it with `testerMaxTests` in `factory.json`.

## 2. Start a job

**On the board** (recommended)

1. `npm start`, then open http://localhost:4747.
2. Connect a repository (the plus next to Projects): `owner/name`, a GitHub URL, or a local folder. Choose whether the
   factory merges on its own or only opens pull requests.
3. Create a ticket with the problem statement, and press Start. Or put tickets in a sprint and switch Autopilot on, and the factory works through them in order.

**From the command line**

```bash
node factory/cli.ts run --repo <folder> --ticket <ticket.md> --backend opencode
```

Try it on the bundled example: copy `examples/toy` to a new git repository and use `examples/toy-ticket.md` as the ticket.

## 3. Follow the job through each stage

| Stage | What happens |
| --- | --- |
| `plan` | The manager reads the ticket and repo, finds the commands, and splits the work into tasks |
| `install` | Dependencies are installed |
| `test-author` | The tester writes hidden tests from the acceptance criteria |
| `build` | The builder implements the task |
| `gates` | Build, lint, the full test suite and the secret scan run |
| `review` | A separate reviewer checks the diff against the rules |
| `supervisor` | Called in when a task keeps failing |
| `final-checks` | The whole suite runs again, then the pull request is opened and merged |
| `deploy` | Optional deploy command |

Where to watch:

- **Board**: each ticket moves through Queued, Planning, Building, Review and Merged. Open a ticket for its live status, events and comments.
- **Factory Floor tab**: every message sent to the big screen and the server's answer.
- **Run folder**: `runs/<id>/` holds `status.md`, `events.jsonl`, `cost.csv` and the saved prompts and replies.

## 4. When it asks you a question

If the ticket leaves something open that changes what gets built, the manager asks up to three questions, each with options
and a recommended default, and plans as if you had picked the default. The ticket then shows in **Needs you** with the
questions at the top of its panel. Click an option or type your own answer.

- If you answer with something other than the default, the manager plans again with your answer.
- If nobody answers within `questionTimeoutMs` (5 minutes by default, set in `factory.json`), the factory goes with the
  recommended default.
- Either way, the question, the answer and who gave it are written to `FACTORY.md`, and answers you gave count as human interventions.
- Without the board: `node factory/cli.ts answer --run <runId>` lists the open questions, and
  `node factory/cli.ts answer --run <runId> --question q1 "<answer>"` answers one.

## 5. When it needs you

A ticket in **Needs you** is stuck or has a question. Open it, read why, and either:

- add a **hint** (optionally remembered for the project), then retry, or
- record a standing decision: `node factory/cli.ts decide --repo <folder> "<decision>"`.

Retrying continues the same run, and a restarted run resumes where it stopped
(`node factory/cli.ts run --repo <folder> --resume <runId> --retry-stuck`). You never write code or commit.

## 6. What you get

In the repository the factory worked on:

- the working feature and the tests the factory added;
- `FACTORY.md`: how the factory works, how it tested its own work, the decisions it made and why, and where it got stuck;
- `factory-logs/<run>/`: every prompt and reply, the event trail, cost and state;
- a README kept up to date.
