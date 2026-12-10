# Recap — Product requirements (draft)

**Owner:** Zeliha Ilgın Güven · **Status:** draft for review · **Date:** 4 December 2026 · **Name:** Recap

## 1. Summary

Recap is a project notebook for developers, built on markdown files in git. It works like Obsidian (plain notes, links between them, my own folder), but it knows what a software project is: a PRD, a roadmap with checkboxes, a changelog, decisions, a repository with commits.

Its main job is to answer one question for me **and for an AI assistant**: *where does this project stand?* What it is, what is done, what is next, what was decided and why. I want to be able to tell Claude "read Recap, here is the state of the project" and have that be enough.

Since December 2026 it is also a **board of all my work**, not only software: each area of my work is a tab (VR, robotics, MentiGuide, internships, IELTS, French, side projects), and a tab can have sub-tabs (MentiGuide: podcast, content plan, collaborations). Every tab and sub-tab is a project with the same tasks, steps, log and brief.

It runs in two ways from the same files: **locally** (command line, local web view, an MCP server for Claude) and **on the web** (the same view, reading the notes from GitHub).

## 2. Problem

- **My planning is spread across 20+ repositories.** `PRD.md` in one, `plan.md` and `TODO.md` in another, a `CHANGELOG.md` in a third, decisions only in commit messages or chat history. There is no single view of what I am working on.
- **Steps get forgotten.** A task has steps a, b, c; new steps turn up during b, and c is never done. Claude in particular moves to whatever is newest.
- **Logs pile up and collide.** Long daily logs written over each other, and merge conflicts when two sessions write the same file.
- **Every AI session starts from zero.** To continue a project with Claude, I explain it again: what it is, what we did, what is left. The answer lives in files Claude could read, but nothing gathers them.
- **Plans go stale quietly.** A TODO untouched for three months, a README linking to a dead demo, a project with no PRD: nobody notices until a reviewer does.
- **The documents stay hidden.** A profile review said it directly: my PRDs sit inside repos, not where anyone sees them.

Obsidian and Notion can hold the notes, but they do not read repositories, do not know what a roadmap checkbox or a release means, and give an AI assistant nothing structured to read.

## 3. Users

| Who | Need |
|---|---|
| Me, as the developer and PM of my projects | One place to see and update every project; a quick start each day |
| Claude (Claude Code, the Claude app) | A short, trustworthy brief of a project, and a way to log what we did |
| A reviewer or recruiter | Readable case studies that link to the real documents |

Later, if it works: other solo developers and small teams with many repositories.

## 4. Goals and success measures

| Goal | Measure |
|---|---|
| No step gets forgotten | Every open step of the active task appears in every brief and after every completed step; none can be deleted |
| Claude picks up a project without re-explaining | In a new session, "read the Recap brief for X" is enough to continue work. Brief fits in ~1,500 tokens |
| One view of everything | All my active projects on one page, each with status, progress and last activity |
| Plans stay honest | Health checks flag stale roadmaps, missing PRDs and broken live links |
| Notes stay mine | Everything is plain markdown in git. Deleting Recap loses nothing |
| Documents become visible | A project's PRD can be turned into a portfolio case study in one step |

## 5. How it works

### Files are the source of truth

A **vault** is one git repository of markdown notes (mine would be a private `recap-vault`). Each project has a folder:

```
projects/
  airgap/
    project.md      # frontmatter: name, repo, live URL, status, tags; then a short description
    tasks.md        # tasks and their steps, with stable ids (see "Tasks" below)
    decisions.md    # one line per decision: date, decision, why
    log/
      2026-12.md    # one line per entry, one file per month
  last-fuse/
    ...
inbox.md            # loose ideas, [[links]] to projects
.gitattributes      # log files merge by union, so parallel sessions never conflict
```

Notes link with `[[wikilinks]]`, like Obsidian. A vault can be opened in Obsidian too.

### Tasks: nothing gets dropped

The problem this solves: a task has steps a, b, c. While doing b, new steps turn up. The assistant jumps to the new steps and c is forgotten.

```markdown
## T3 Publish the case studies  [active]
- [x] T3.a Write the Airgap case study
- [x] T3.b Add document links to the project window
- [ ] T3.c Check every link on the live site
- [ ] T3.d Fix the fairy that is cut off on phones   (found during T3.b)
```

Rules, enforced by the tools, not by good intentions:

1. **Every step has a stable id** (`T3.c`). Claude refers to steps by id, never by rewriting their text.
2. **One active task at a time.** Starting another task means parking the current one with a one-line reason; the parked task stays at the top of the brief.
3. **Finishing a step returns what is still open.** `complete_step(T3.b)` answers with the open steps of T3 (`T3.c`), so the next move is chosen with c in view.
4. **New steps join the task, not the front of the queue.** `add_step(T3, text, found_during=T3.b)` adds T3.d next to T3.c and returns the full open list to order. Nothing jumps ahead silently.
5. **Nothing disappears.** A step is either done or deferred with a reason (`defer_step(T3.c, why)`); deleting is not offered. A task cannot be closed while it has open steps.
6. **The brief opens with the unfinished work:** the active task and its open steps, oldest first, then parked tasks, then everything else.

### The log: short, and never in conflict

The earlier problem: long daily logs written on top of each other, and merge conflicts between sessions. So:

- **One line per entry**, at most 160 characters: `2026-12-04 · T3.b · Added document links to the project window`. The tool cuts anything longer; detail belongs in a commit or a decision.
- **One file per month** (`log/2026-12.md`), so no file grows forever; the brief shows only the last 5 entries.
- **Append-only, and merged by union** (`.gitattributes`: `log/*.md merge=union`): when two sessions add lines at the same time, git keeps both lines instead of raising a conflict.
- **Tasks change by id, line by line.** Ticking `T3.c` touches one line, so two sessions working on different steps do not collide either.

### Repositories are read, not copied

### The project model

From the vault and the repository, Recap builds one model per project:

- **What it is:** description, links, stack
- **Status:** idea / active / paused / shipped / archived
- **Progress:** done ÷ total steps, per task, plus checkboxes in the repository roadmap
- **Done recently:** last log entries, changelog entries, commits
- **Open work:** the active task with its open steps, parked tasks, then the rest
- **Decisions:** from `decisions.md` and PRD sections named decisions or trade-offs
- **Health:** warnings (see "Health checks")

### The board: tabs and sub-tabs

A project with no `parent` is a tab; `parent: <slug>` in project.md makes it a sub-tab of that tab, one level deep. `order:` sets the position; projects without it follow by name. Folders stay flat (`projects/<slug>/`), so ids and links do not change when a project moves between tabs. A tab's brief lists the state of each sub-tab (active task, next step, open count), so "read the MentiGuide brief" covers the podcast and the content plan too. A sub-tab's brief names its tab.

### The brief

`brief` turns the model into a short markdown document for a person or an AI: what it is, the unfinished work first (active task and its open steps, parked tasks), the last 5 log lines, key decisions, open warnings, and where the full documents are. Every section names its source file, so Claude can open the original when it needs more.

### Two ways to run it

| | Local | Web |
|---|---|---|
| Reads from | Folders on my computer | GitHub (vault + repositories), token kept in the browser |
| Interfaces | CLI, local web view, MCP server | Web view |
| Writes | Appends to vault files, commits | Off until I allow it; then the same one-line changes, as commits through the GitHub API, each confirmed first |
| For | Daily work with Claude Code | Checking from anywhere; public demo with a sample vault |

### Health checks

- Roadmap has not changed in 60+ days while status is active
- No PRD or description
- README or `project.md` links to a live URL that does not answer
- Many open items, none done in 30 days
- Repository is private but listed as public in the portfolio

### Claude integration

- **Claude Code:** `recap brief <project>` prints the brief; a line in a repo's `CLAUDE.md` can tell Claude to run it at the start of a session.
- **MCP server** (`recap mcp`), so Claude can call:
  - `list_projects()` → name, status, progress, last activity
  - `get_brief(project)` → the brief
  - `start_task(task)` / `park_task(task, why)`
  - `add_step(task, text, found_during?)` → returns the task's open steps
  - `complete_step(step)` → returns the task's open steps
  - `defer_step(step, why)`
  - `log(project, text)` → one line, cut at 160 characters
  - `record_decision(project, decision, why)`
- **Web:** a "Copy brief for Claude" button.

Writes from Claude change one line or add one line, never rewrite a file, and each is committed with a clear message so I can review it in git.

## 6. Scope

### v0.1 (first build)
1. Vault format and a parser (frontmatter, checkboxes, dated log, wikilinks)
2. Repository document reader (local folders first)
3. Project model, health checks, brief generator
4. Task model with the six rules under "Tasks", and the short, union-merged log
5. CLI: `init`, `new`, `status`, `brief`, `task`, `step`, `log`, `check`
6. MCP server with the tools above
7. Local web view: all projects on one page, project page with brief, tasks, log, decisions, documents
8. A sample vault (fictional projects) for the demo and tests

### v0.2
- Web version reading GitHub; public demo
- Writing from the web, with permission: read-only until I connect a token that can write to the vault repo and turn writing on; every change shows the line it changes and its commit message, and is committed only after I confirm it. The task rules are the same as in the CLI and MCP.
- Obsidian-style note editing in the web view
- "Make a case study" export for the portfolio

### Not now
Team accounts, real-time sync, a database, issue tracker sync (GitHub Issues, Linear), mobile app, an LLM inside Recap. Claude is the assistant; Recap is what it reads.

## 7. Key decisions

| Decision | Why | Cost |
|---|---|---|
| Plain markdown in git, no database | The notes outlive the tool; Obsidian and any editor can open them; history comes free | Queries are computed on read; large vaults may need a cache later |
| Read repository documents, never rewrite them | My repos stay as they are; Recap adds a view, not a second copy | Two places to write (vault and repo); the brief always shows which is which |
| Deterministic brief, no LLM inside | Same input, same brief; Claude reads facts, not a summary of a summary | The brief is less fluent; Claude does the interpreting |
| Claude changes one line at a time, by id, and commits | I can review and undo every change; parallel sessions do not conflict | Rewording a task needs me |
| Steps cannot be deleted, only done or deferred with a reason | The forgotten step c was the problem; making loss impossible fixes it | Lists carry some deferred clutter, shown folded |
| One-line log, monthly files, union merge | Logs stay readable and never block a merge | Long explanations go to commits or decisions |
| Local first, web second | Daily use is with Claude Code on my machine | The public demo comes in v0.2 |
| A board of all my work, tabs one level deep | My work is more than repositories; one more level (MentiGuide → podcast) is enough, deeper trees hide work | A sub-tab cannot have its own sub-tabs |
| The web version writes only with my permission | Checking and ticking a step from my phone is useful, but a browser tab should never change the vault on its own | Writing needs a write-scoped token and one confirmation per change |

## 8. Open questions

None at the moment. Settled on 4 December 2026: the v0.2 web version may write to the vault, only with my permission (see Scope and Key decisions).

## 9. Risks

| Risk | Mitigation |
|---|---|
| Another notes app nobody needs | Build for my own 20+ repos first; it has to save me time every day or it fails |
| Briefs grow too long for Claude | Hard length limit; details stay in linked files |
| Claude writes something wrong into notes | Append-only, one commit per write, visible in git |
| GitHub token in the browser | Fine-grained and limited to the vault repo; read-only unless I turn writing on; stored only in the browser; explained on the page |
| A web write I did not mean | Writing is off by default; every change is shown and confirmed before the commit; it is one line and can be reverted in git |
