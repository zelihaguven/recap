# Recap

A project notebook for developers and their AI assistant. Each project keeps its tasks, a one-line log and its decisions in plain markdown, in one git repository (the *vault*). Recap reads each project's own repository too (README, PRD, TODO, changelog, recent commits) and turns all of it into a short **brief**: where the project stands, what is unfinished, what comes next.

You can then tell Claude "read the brief for airgap and carry on" instead of explaining the project again.

Recap is built around three problems:

- **The forgotten step.** A task has steps a, b, c. While doing b, two more things turn up. They get done, and c is forgotten. In Recap, new steps join the end of their task, every change answers with the steps still open (oldest first), a task cannot be closed while a step is open, and a step is never deleted: it is done or deferred with a reason.
- **Logs that grow and collide.** A log entry is one line of at most 160 characters, appended to a monthly file. Git merges parallel appends with the `union` driver, so two machines logging on the same day do not conflict.
- **Every session starts from zero.** The brief is deterministic, about 1,500 tokens, and opens with the unfinished work. Claude reads it through an MCP server, or you paste it.

The product document is in [docs/PRD.md](docs/PRD.md).

## Install

Requires Node.js 22 or later and git.

```bash
npm install -g github:zelihaguven/recap
```

Or from a clone:

```bash
npm install && npm run build && npm link
```

## Quick start

```bash
recap init ~/recap-vault
```

```bash
export RECAP_VAULT=~/recap-vault
```

```bash
recap new airgap --name "Airgap" --path ~/code/airgap --github zelihaguven/airgap
```

```bash
recap task add "Publish the case study" --step "Write it" --step "Add links" --step "Check the live site" -p airgap
```

```bash
recap task start T1 -p airgap
```

```bash
recap step done T1.b --note "Links added to the modal" -p airgap
```

```bash
recap brief airgap
```

Leave out `--path` when you clone your repositories side by side with the vault: a project with `github: owner/name` and no `path` reads the folder `../name` next to the vault, so the same vault works on every machine.

Inside a project's repository you can leave out `-p`: Recap finds the project whose `path` contains the current folder.

To look around first, use the sample vault in [examples/vault](examples/vault):

```bash
recap --vault examples/vault brief pocket-weather
```

## Commands

| Command | What it does |
| --- | --- |
| `init [dir]` | Create a vault: `recap.json`, `.gitattributes`, `inbox.md`, `git init`. |
| `new <slug>` | Add a project or a tab (`--name`, `--parent TAB` for a sub-tab, `--order N`, `--path`, `--live`, `--github`). |
| `status` | All projects: status, steps done, last activity, active task, warnings. |
| `brief [project]` | The brief, as markdown. |
| `check [project] [--online]` | Health warnings. `--online` also checks that the live URL answers. Exits 1 when there are warnings. |
| `task add "title" [--step "text"]…` | Add a task, optionally with steps. |
| `task start T3 [--park "why"]` | Make T3 the active task. If another is active, it is parked with the reason; without a reason the switch is refused. |
| `task park T3 "why"` | Pause a task. |
| `task close T3` | Close a task. Refused while any step is open. |
| `step add T3 "text" [--found-during T3.b]` | Add a step at the end of T3. |
| `step done T3.b [--note "…"]` | Tick a step; the note goes to the log. |
| `step defer T3.c "why"` | Set a step aside with a reason. It stays in the file and can be reopened. |
| `step reopen T3.c` | Reopen a done or deferred step. |
| `log "one line" [--step T3.b]` | Append to this month's log. |
| `decide "decision" "why"` | Record a decision. |
| `mcp` | Run the MCP server (stdio). |
| `serve [--port 4321]` | Read-only web view on 127.0.0.1, in light and dark. |

The vault is found from `--vault`, then `RECAP_VAULT`, then the nearest folder upwards that holds `recap.json`, then `~/.config/recap/config.json` (`{ "vault": "~/recap-vault" }`).

## Using it with Claude

### Claude Code (MCP)

```bash
claude mcp add recap -- recap mcp --vault ~/recap-vault
```

The server gives Claude these tools: `list_projects`, `get_brief`, `add_task`, `start_task`, `park_task`, `close_task`, `add_step`, `complete_step`, `defer_step`, `log` and `record_decision`. Its instructions tell Claude to start with the brief and to treat the unfinished work as the queue.

For Claude Desktop or another MCP client, add a server with the command `recap` and the arguments `["mcp", "--vault", "/full/path/to/recap-vault"]`.

### A line for a project's CLAUDE.md

```markdown
This project is tracked in Recap as `airgap`. At the start of a session, call get_brief for it.
When something new comes up, add it with add_step to the task it belongs to; do not drop open steps.
```

### Claude Code on the web (cloud sessions)

A cloud session cannot reach an MCP server on your computer. Add the vault repository to the session instead. `recap init` writes a `CLAUDE.md` into the vault that tells Claude how to read the brief (`recap brief <slug>`, or the files directly) and how to change the files without breaking the rules: ids, new steps at the end of their task, no deleted steps, one-line logs, one commit per change.

### Without MCP

```bash
recap brief airgap | pbcopy
```

Paste the brief at the start of the chat.

## The vault

```
recap-vault/
  recap.json
  .gitattributes              projects/*/log/*.md merge=union
  inbox.md                    loose ideas, link projects with [[slug]]
  projects/
    airgap/
      project.md              frontmatter (name, status, path, github, live, tags) and a short description
      tasks.md                tasks and steps
      decisions.md            - 2026-11-18 · decision — why
      log/2026-12.md          - 2026-12-04 · T1.b · one line
```

`tasks.md` is ordinary markdown, so you can open the vault in Obsidian or any editor:

```markdown
## T2 Offline mode [active]
- [x] T2.a Cache the last forecast
- [x] T2.b Show the cached forecast with its age
- [ ] T2.c Test on a slow 3G profile
- [ ] T2.d Handle an empty cache on first launch (found during T2.b)
- [-] T2.e Background sync — deferred: not supported in Safari yet

## T3 Hourly chart [parked: waiting for the design]
```

Task status is one of `active`, `open`, `parked: reason` and `done`. Only one task is active at a time.

Every write through the CLI or MCP changes or adds one line and makes one commit (`recap(airgap): done T1.b`). Recap never writes to a project's own repository.

## The board: tabs and sub-tabs

Recap works for any kind of work, not only code: a course, a language, an internship application. A project with no `parent` is a tab; `parent: mentiguide` in its project.md makes it a sub-tab of MentiGuide. `order: 3` sets its place. `recap status` and the web view show tabs in order with their sub-tabs underneath, and a tab's brief includes the state of each sub-tab.

```bash
recap new mentiguide --name "MentiGuide" --order 3
```

```bash
recap new mentiguide-podcast --name "Podcast" --parent mentiguide
```

## Health checks

`recap check` and the brief warn when:

- a step is still open while later steps in the active task are done (the forgotten c);
- the active task has no open steps left but is not closed;
- an active project has tasks but none is active;
- a task is parked with open steps;
- an active project has open steps but nothing was logged or committed for 30 days;
- the repository folder is missing, or it has no PRD;
- the repository roadmap has open items and has not changed for 60 days;
- `project.md` has no description.

## Design

The web view uses the Recap design: tokens and components in [web/recap.css](web/recap.css), fonts in [web/fonts](web/fonts) (Fraunces, Figtree and JetBrains Mono, all under the SIL Open Font License). The mockups, including the v0.2 write mode and its confirmation dialog, are in [docs/design](docs/design); start with [contact_sheet.png](docs/design/contact_sheet.png).

## Limits in v0.1

- The web view is local and read-only. A web version that reads the vault from GitHub is planned for v0.2 (see the PRD).
- Two machines that tick two *adjacent* steps of the same task before syncing get an ordinary git conflict, because git needs one unchanged line between edits. Pull before you start, and push after you stop.

## Windows

Use PowerShell or Windows Terminal. If PowerShell says that running scripts is disabled, run `npm.cmd` instead of `npm` and `recap.cmd` instead of `recap`. Recap reads files with either LF or CRLF line endings; new vaults get a `.gitattributes` that keeps them LF.

## Development

```bash
npm install
```

```bash
npm test
```

Tests use `RECAP_TODAY` to fix the date and `RECAP_NO_COMMIT=1` to skip commits.

## License

MIT
