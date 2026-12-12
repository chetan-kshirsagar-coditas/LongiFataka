# Factory rules (injected into builder and reviewer prompts, with rules/*.md)

- Every change has tests. The gate blocks a merge without them.
- No passwords, tokens or keys in code. A scanner checks every diff.
- Follow the repo's existing conventions, structure and style.
- Smallest change that satisfies the task. No unrelated refactors.
- Handle errors and edge cases the ticket implies.
- Update the README when you change something a user or developer needs to know (how to run, configure or use it).
