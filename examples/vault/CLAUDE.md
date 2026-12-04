# Recap vault

This repository is a [Recap](https://github.com/zelihaguven/recap) vault: the state of my software projects, one folder per project under `projects/`.

## At the start of a session

1. Find the project: `projects/<slug>/project.md` (its `path` or `github` names the code repository).
2. Read its brief. With the CLI: `recap brief <slug>` (or `npx -y github:zelihaguven/recap brief <slug>` from this folder). Without it, read `projects/<slug>/tasks.md`, then the newest lines of `projects/<slug>/log/`.
3. Treat the unfinished work as the queue: the active task's open steps, oldest first, then parked tasks.

## Rules when you change these files

- Refer to steps by id (`T3.c`). Ids never change and are never reused.
- New work goes at the end of the task it belongs to, with the next free letter, e.g. `- [ ] T3.e Fix the fairy (found during T3.b)`. It does not jump ahead of steps that were already waiting.
- Never delete a step. Tick it (`- [x]`) or defer it with a reason (`- [-] T3.c Text — deferred: why`).
- One task is `[active]` at a time. Pausing one means `[parked: reason]`. A task becomes `[done]` only when none of its steps is open.
- Log: one line of at most 160 characters, appended to `projects/<slug>/log/YYYY-MM.md` as `- YYYY-MM-DD · T3.b · what changed`. Reasoning goes to `decisions.md` as `- YYYY-MM-DD · decision — why`.
- Change or add one line at a time and commit each change: `recap(<slug>): done T3.b`.
