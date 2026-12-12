# LongiFataka factory

An automated software factory. You give it a ticket and a git repository; a team of AI agents plans the work,
writes tests from the ticket, builds the feature, checks it, and merges it, leaving a full trail behind.

- **Plan**: a manager splits the ticket into small tasks with acceptance criteria. An unclear ticket becomes a question for a person.
- **Test first**: a tester writes tests from the criteria only, and keeps them hidden from the builder.
- **Build**: a builder implements one task at a time.
- **Check**: build, lint and the full test suite run, a secret scanner checks the diff, and a separate reviewer approves it.
- **Unstick**: a supervisor retries with guidance, splits a task, or asks a person.
- **Ship**: the factory opens a pull request and merges it. Only the factory commits, under its own agent names.
- **Trail**: every run writes `FACTORY.md` and `factory-logs/` into the repo it worked on, and reports live to Factory Floor.

It works with any model reachable through [OpenCode](https://opencode.ai), including free and open-weight models,
and with the Claude CLI for development.

## Quick start

```bash
npm install
npm run build          # builds the control screen
cp .env.example .env   # then fill in the Factory Floor address and token
npm start              # the board: http://localhost:4747
```

Then connect a repository on the board, create a ticket and start it. The full steps are in
[INSTRUCTION.md](INSTRUCTION.md).

## Layout

| Path | What it is |
| --- | --- |
| `factory/` | The factory: orchestrator, agent roles, model adapter, reporting, trail |
| `server/` | The board server (tickets, sprints, runs), localhost only |
| `web/` | The control screen: board, backlog and sprints, Factory Floor log |
| `shared/` | Types shared by all three |
| `rules/` | Rule files injected into agent prompts, together with `AGENTS.md` |
| `decisions/` | Decisions a person recorded that every agent must follow |
| `factory.json` | Backend, model chain, timeouts and limits |
| `examples/` | A tiny project and ticket to try the factory on |

## Develop

```bash
npm test               # unit tests
npm run typecheck
npm run lint
npm run floor:dummy    # a local stand-in for the Factory Floor server
```

## Licence

MIT, see [LICENSE](LICENSE).
