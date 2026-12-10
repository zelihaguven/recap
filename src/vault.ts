import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { EMPTY_TASKS, oneLine, parseTasks, serialize, type TaskFile } from "./tasks.js";

export const MARKER = "recap.json";
export const LOG_LIMIT = 160;

export type ProjectMeta = {
  slug: string;
  name: string;
  status: "idea" | "active" | "paused" | "shipped" | "archived";
  path?: string;
  github?: string;
  live?: string;
  tags: string[];
  description: string;
  dir: string;
  /** Slug of the tab this project sits under (a sub-tab). One level only. */
  parent?: string;
  /** Position among its siblings on the board; projects without one come after, by name. */
  order?: number;
};

export type LogEntry = { date: string; step?: string; text: string; file: string };
export type Decision = { date: string; decision: string; why: string };

export class VaultError extends Error {}

/** Local date, YYYY-MM-DD. RECAP_TODAY overrides it for tests. */
export function today(): string {
  if (process.env.RECAP_TODAY) return process.env.RECAP_TODAY;
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

export function expandHome(value: string): string {
  return value === "~" || value.startsWith("~/") || value.startsWith("~\\") ? path.join(homedir(), value.slice(1)) : value;
}

/** Lines of a text file, whether it was saved with LF or CRLF (Windows checkouts often use CRLF). */
export const linesOf = (content: string) => content.split(/\r?\n/);

/** On Windows, paths compare without regard to case. */
const samePathKey = (value: string) => (process.platform === "win32" ? value.toLowerCase() : value);

/** --vault, then RECAP_VAULT, then the nearest folder upwards holding recap.json, then ~/.config/recap/config.json. */
export function findVault(explicit?: string, from = process.cwd()): string {
  const given = explicit ?? process.env.RECAP_VAULT;
  if (given) {
    const dir = path.resolve(expandHome(given));
    if (!existsSync(path.join(dir, MARKER))) throw new VaultError(`${dir} is not a Recap vault (no ${MARKER}). Run "recap init ${given}" to create one.`);
    return dir;
  }
  let dir = path.resolve(from);
  for (;;) {
    if (existsSync(path.join(dir, MARKER))) return dir;
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  const config = path.join(homedir(), ".config", "recap", "config.json");
  if (existsSync(config)) {
    const vault = JSON.parse(readFileSync(config, "utf8")).vault as string | undefined;
    if (vault) return findVault(vault);
  }
  throw new VaultError('No Recap vault found. Pass --vault <dir>, set RECAP_VAULT, or run "recap init <dir>".');
}

/** Read by Claude when the vault is opened in a session (for example a cloud session with no MCP server). */
export const VAULT_CLAUDE_MD = `# Recap vault

This repository is a [Recap](https://github.com/zelihaguven/recap) vault: the state of my software projects, one folder per project under \`projects/\`.

## At the start of a session

1. Find the project: \`projects/<slug>/project.md\` (its \`path\` or \`github\` names the code repository).
2. Read its brief. With the CLI: \`recap brief <slug>\` (or \`npx -y github:zelihaguven/recap brief <slug>\` from this folder). Without it, read \`projects/<slug>/tasks.md\`, then the newest lines of \`projects/<slug>/log/\`.
3. Treat the unfinished work as the queue: the active task's open steps, oldest first, then parked tasks.

## Rules when you change these files

- Refer to steps by id (\`T3.c\`). Ids never change and are never reused.
- New work goes at the end of the task it belongs to, with the next free letter, e.g. \`- [ ] T3.e Fix the fairy (found during T3.b)\`. It does not jump ahead of steps that were already waiting.
- Never delete a step. Tick it (\`- [x]\`) or defer it with a reason (\`- [-] T3.c Text — deferred: why\`).
- One task is \`[active]\` at a time. Pausing one means \`[parked: reason]\`. A task becomes \`[done]\` only when none of its steps is open.
- Log: one line of at most 160 characters, appended to \`projects/<slug>/log/YYYY-MM.md\` as \`- YYYY-MM-DD · T3.b · what changed\`. Reasoning goes to \`decisions.md\` as \`- YYYY-MM-DD · decision — why\`.
- Change or add one line at a time and commit each change: \`recap(<slug>): done T3.b\`.
`;

export function initVault(dir: string): string[] {
  const root = path.resolve(expandHome(dir));
  mkdirSync(path.join(root, "projects"), { recursive: true });
  const created: string[] = [];
  const write = (file: string, content: string) => {
    const full = path.join(root, file);
    if (existsSync(full)) return;
    writeFileSync(full, content);
    created.push(file);
  };
  write(MARKER, `${JSON.stringify({ version: 1 }, null, 2)}\n`);
  write(".gitattributes", "# Keep LF line endings on every system, so Windows and macOS edits do not touch every line.\n* text=auto eol=lf\n# Log lines are only ever appended: when two sessions add lines at once, keep both.\nprojects/*/log/*.md merge=union\n");
  write("inbox.md", "# Inbox\n\nLoose ideas. Link a project with [[slug]].\n");
  write("CLAUDE.md", VAULT_CLAUDE_MD);
  write("README.md", "# Recap vault\n\nProject notes for [Recap](https://github.com/zelihaguven/recap). One folder per project under `projects/`.\n");
  if (!existsSync(path.join(root, ".git"))) {
    try { execFileSync("git", ["init", "-q"], { cwd: root }); created.push(".git"); } catch { /* git is optional */ }
  }
  return created;
}

function parseFrontmatter(raw: string): { data: Record<string, string>; body: string } {
  const content = raw.replace(/\r\n/g, "\n");
  const match = /^---\n([\s\S]*?)\n---\n?/.exec(content);
  if (!match) return { data: {}, body: content };
  const data: Record<string, string> = {};
  for (const line of match[1]!.split("\n")) {
    const pair = /^([A-Za-z_][\w-]*):\s*(.*)$/.exec(line);
    if (pair) data[pair[1]!] = pair[2]!.replace(/^["']|["']$/g, "").trim();
  }
  return { data, body: content.slice(match[0].length) };
}

const STATUSES = ["idea", "active", "paused", "shipped", "archived"] as const;
const DESCRIPTION_PLACEHOLDER = "One or two sentences: what this project is and who it is for.";

/**
 * With no `path`, a project's code is looked for next to the vault, in a folder named after its GitHub repository
 * (../portfolio for zelihaguven/portfolio). The same vault then works on any machine that clones repos side by side.
 */
function siblingCheckout(vault: string, github?: string): string | undefined {
  const name = github?.split("/")[1];
  if (!name) return undefined;
  const candidate = path.resolve(vault, "..", name);
  return existsSync(candidate) ? candidate : undefined;
}

export function readProject(vault: string, slug: string): ProjectMeta {
  const dir = path.join(vault, "projects", slug);
  const file = path.join(dir, "project.md");
  if (!existsSync(file)) throw new VaultError(`No project "${slug}". Projects: ${listSlugs(vault).join(", ") || "none yet"}.`);
  const { data, body } = parseFrontmatter(readFileSync(file, "utf8"));
  const status = (STATUSES as readonly string[]).includes(data.status ?? "") ? data.status as ProjectMeta["status"] : "active";
  const text = body.replace(/^#.*\n/m, "").trim();
  const description = text === DESCRIPTION_PLACEHOLDER ? "" : text;
  const order = Number(data.order);
  return {
    slug,
    name: data.name || slug,
    status,
    path: data.path ? path.resolve(vault, expandHome(data.path)) : siblingCheckout(vault, data.github),
    github: data.github || undefined,
    live: data.live || undefined,
    tags: (data.tags ?? "").replace(/^\[|\]$/g, "").split(",").map((tag) => tag.trim()).filter(Boolean),
    description,
    dir,
    parent: data.parent && data.parent !== slug ? data.parent : undefined,
    order: data.order && Number.isFinite(order) ? order : undefined,
  };
}

export function listSlugs(vault: string): string[] {
  const root = path.join(vault, "projects");
  if (!existsSync(root)) return [];
  return readdirSync(root).filter((name) => existsSync(path.join(root, name, "project.md"))).sort();
}

/** The project whose repository folder contains `cwd`, so "recap brief" works with no argument inside a repo. */
export function projectForDirectory(vault: string, cwd = process.cwd()): string | undefined {
  let here: string;
  try { here = samePathKey(realpathSync(cwd)); } catch { return undefined; }
  let best: { slug: string; length: number } | undefined;
  for (const slug of listSlugs(vault)) {
    const project = readProject(vault, slug);
    if (!project.path || !existsSync(project.path)) continue;
    const repo = samePathKey(realpathSync(project.path));
    if ((here === repo || here.startsWith(repo + path.sep)) && (!best || repo.length > best.length)) best = { slug, length: repo.length };
  }
  return best?.slug;
}

export function createProject(vault: string, slug: string, options: { name?: string; path?: string; live?: string; github?: string; description?: string; parent?: string; order?: number }): string[] {
  if (!/^[a-z0-9][a-z0-9-]*$/.test(slug)) throw new VaultError("Use lowercase letters, digits and hyphens for the project slug, e.g. last-fuse.");
  const dir = path.join(vault, "projects", slug);
  if (existsSync(path.join(dir, "project.md"))) throw new VaultError(`Project "${slug}" already exists.`);
  if (options.parent) {
    const parent = readProject(vault, options.parent);
    if (parent.parent) throw new VaultError(`"${parent.slug}" is itself a sub-tab of "${parent.parent}". Sub-tabs go one level deep: use --parent ${parent.parent}.`);
  }
  mkdirSync(path.join(dir, "log"), { recursive: true });
  const front = [
    "---",
    `name: ${options.name ?? slug}`,
    "status: active",
    options.path ? `path: ${options.path}` : undefined,
    options.github ? `github: ${options.github}` : undefined,
    options.live ? `live: ${options.live}` : undefined,
    options.parent ? `parent: ${options.parent}` : undefined,
    options.order !== undefined ? `order: ${options.order}` : undefined,
    "tags: []",
    "---",
  ].filter(Boolean).join("\n");
  writeFileSync(path.join(dir, "project.md"), `${front}\n\n${options.description ?? DESCRIPTION_PLACEHOLDER}\n`);
  writeFileSync(path.join(dir, "tasks.md"), EMPTY_TASKS);
  writeFileSync(path.join(dir, "decisions.md"), "# Decisions\n\nOne line each: date · decision — why.\n");
  return ["project.md", "tasks.md", "decisions.md"].map((file) => path.join("projects", slug, file));
}

export function readTasks(project: ProjectMeta): TaskFile {
  const file = path.join(project.dir, "tasks.md");
  return parseTasks(existsSync(file) ? readFileSync(file, "utf8") : EMPTY_TASKS);
}

export function writeTasks(project: ProjectMeta, tasks: TaskFile): string {
  const file = path.join(project.dir, "tasks.md");
  writeFileSync(file, serialize(tasks));
  return file;
}

const LOG_LINE = /^- (\d{4}-\d{2}-\d{2}) · (?:(T\d+\.[a-z]+|T\d+) · )?(.*)$/;

export function readLog(project: ProjectMeta): LogEntry[] {
  const dir = path.join(project.dir, "log");
  if (!existsSync(dir)) return [];
  const entries: Array<LogEntry & { order: number }> = [];
  let order = 0;
  for (const name of readdirSync(dir).filter((file) => /^\d{4}-\d{2}\.md$/.test(file)).sort()) {
    for (const line of linesOf(readFileSync(path.join(dir, name), "utf8"))) {
      const match = LOG_LINE.exec(line);
      if (match) entries.push({ date: match[1]!, step: match[2], text: match[3]!, file: path.join("log", name), order: order++ });
    }
  }
  // Newest first; lines of the same day keep the order they were written in, newest first.
  return entries.sort((a, b) => b.date.localeCompare(a.date) || b.order - a.order).map(({ order: _order, ...entry }) => entry);
}

/** One line, at most LOG_LIMIT characters of text, appended to this month's file. */
export function appendLog(project: ProjectMeta, text: string, step?: string): { file: string; line: string; cut: boolean } {
  const clean = oneLine(text);
  if (!clean) throw new VaultError("A log entry needs some text.");
  const cut = clean.length > LOG_LIMIT;
  const body = cut ? `${clean.slice(0, LOG_LIMIT - 1).trimEnd()}…` : clean;
  const date = today();
  const dir = path.join(project.dir, "log");
  mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${date.slice(0, 7)}.md`);
  const line = `- ${date} · ${step ? `${step} · ` : ""}${body}`;
  const existing = existsSync(file) ? readFileSync(file, "utf8") : `# ${date.slice(0, 7)}\n\n`;
  writeFileSync(file, `${existing}${existing.endsWith("\n") ? "" : "\n"}${line}\n`);
  return { file, line, cut };
}

const DECISION_LINE = /^- (\d{4}-\d{2}-\d{2}) · (.*?)(?: — (.*))?$/;

export function readDecisions(project: ProjectMeta): Decision[] {
  const file = path.join(project.dir, "decisions.md");
  if (!existsSync(file)) return [];
  return linesOf(readFileSync(file, "utf8")).map((line) => DECISION_LINE.exec(line)).filter((match): match is RegExpExecArray => Boolean(match))
    .map((match) => ({ date: match[1]!, decision: match[2]!.trim(), why: (match[3] ?? "").trim() }))
    .reverse();
}

export function appendDecision(project: ProjectMeta, decision: string, why: string): { file: string; line: string } {
  if (!oneLine(decision) || !oneLine(why)) throw new VaultError("A decision needs both the decision and why.");
  const file = path.join(project.dir, "decisions.md");
  const existing = existsSync(file) ? readFileSync(file, "utf8") : "# Decisions\n\n";
  const line = `- ${today()} · ${oneLine(decision)} — ${oneLine(why)}`;
  writeFileSync(file, `${existing}${existing.endsWith("\n") ? "" : "\n"}${line}\n`);
  return { file, line };
}

export function lastChange(file: string): string | undefined {
  try { return statSync(file).mtime.toISOString().slice(0, 10); } catch { return undefined; }
}

/** Commit the given files in the vault, one change per commit. Silent if the vault is not a git repo. */
export function commit(vault: string, files: string[], message: string): "committed" | "not-a-repo" | "failed" {
  if (process.env.RECAP_NO_COMMIT === "1" || !existsSync(path.join(vault, ".git"))) return "not-a-repo";
  try {
    const relative = files.map((file) => path.relative(vault, path.resolve(vault, file)));
    execFileSync("git", ["add", "--", ...relative], { cwd: vault, stdio: "ignore" });
    execFileSync("git", ["commit", "-q", "-m", message, "--", ...relative], { cwd: vault, stdio: "ignore" });
    return "committed";
  } catch {
    return "failed";
  }
}
