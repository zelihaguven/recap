import { readRepo, type RepoInfo } from "./repo.js";
import { activeTask, openSteps, progress, type Task } from "./tasks.js";
import { listSlugs, readDecisions, readLog, readProject, readTasks, today, type Decision, type LogEntry, type ProjectMeta } from "./vault.js";

/** `step` points at the step the warning is about, so a view can link to it. */
export type Warning = { code: string; text: string; step?: string };

export type ProjectState = {
  meta: ProjectMeta;
  tasks: Task[];
  active?: Task;
  parked: Task[];
  open: Task[];
  done: Task[];
  log: LogEntry[];
  decisions: Decision[];
  repo: RepoInfo;
  lastActivity?: string;
  progress: { done: number; total: number };
  warnings: Warning[];
};

export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000);
}

const latest = (...dates: Array<string | undefined>) => dates.filter((date): date is string => Boolean(date)).sort().at(-1);

export function loadProject(vault: string, slug: string): ProjectState {
  const meta = readProject(vault, slug);
  const file = readTasks(meta);
  const tasks = file.tasks;
  const log = readLog(meta);
  const repo = readRepo(meta.path);
  const steps = tasks.flatMap((task) => task.steps.filter((step) => step.state !== "deferred"));
  const state: ProjectState = {
    meta,
    tasks,
    active: activeTask(file),
    parked: tasks.filter((task) => task.status === "parked"),
    open: tasks.filter((task) => task.status === "open"),
    done: tasks.filter((task) => task.status === "done"),
    log,
    decisions: readDecisions(meta),
    repo,
    lastActivity: latest(log[0]?.date, repo.lastCommit),
    progress: { done: steps.filter((step) => step.state === "done").length, total: steps.length },
    warnings: [],
  };
  state.warnings = checkHealth(state);
  if (meta.parent) {
    const slugs = listSlugs(vault);
    if (!slugs.includes(meta.parent)) state.warnings.push({ code: "bad-parent", text: `Parent "${meta.parent}" is not a project, so this shows as its own tab.` });
    else if (readProject(vault, meta.parent).parent) state.warnings.push({ code: "bad-parent", text: `"${meta.parent}" is itself a sub-tab; sub-tabs go one level deep, so this shows as its own tab.` });
  }
  return state;
}

export function loadAll(vault: string): ProjectState[] {
  return listSlugs(vault).map((slug) => loadProject(vault, slug));
}

/** A tab on the board and its sub-tabs. */
export type Tab = { state: ProjectState; children: ProjectState[] };

const byOrder = (a: ProjectState, b: ProjectState) => (a.meta.order ?? Infinity) - (b.meta.order ?? Infinity) || a.meta.name.localeCompare(b.meta.name);

/**
 * Projects arranged as tabs: those with no parent are tabs, ordered by `order` then name; a project with
 * `parent: <slug>` is a sub-tab of that tab. A parent that is missing, or is itself a sub-tab, makes the project a tab.
 */
export function board(states: ProjectState[]): Tab[] {
  const bySlug = new Map(states.map((state) => [state.meta.slug, state]));
  const isTab = (state: ProjectState) => !state.meta.parent || !bySlug.has(state.meta.parent) || Boolean(bySlug.get(state.meta.parent)!.meta.parent);
  const tabs = states.filter(isTab).sort(byOrder);
  return tabs.map((state) => ({ state, children: states.filter((child) => !isTab(child) && child.meta.parent === state.meta.slug).sort(byOrder) }));
}

/** The tab a project belongs to and its sub-tabs (empty for a sub-tab itself). */
export function family(vault: string, slug: string): { state: ProjectState; parent?: ProjectState; children: ProjectState[] } {
  const all = loadAll(vault);
  for (const tab of board(all)) {
    if (tab.state.meta.slug === slug) return { state: tab.state, children: tab.children };
    const child = tab.children.find((item) => item.meta.slug === slug);
    if (child) return { state: child, parent: tab.state, children: [] };
  }
  return { state: loadProject(vault, slug), children: [] };
}

/** Offline checks. Live-link checks run separately (checkLinks) because they need the network. */
export function checkHealth(state: ProjectState): Warning[] {
  const warnings: Warning[] = [];
  const now = today();
  const { meta, repo } = state;
  const live = meta.status === "active";

  if (state.active) {
    const open = openSteps(state.active);
    const skipped = state.active.steps.filter((step, index) => step.state === "open" && state.active!.steps.slice(index + 1).some((later) => later.state === "done"));
    if (skipped.length) warnings.push({ code: "skipped-step", step: skipped[0]!.id, text: `${skipped.map((step) => step.id).join(", ")} in ${state.active.id} ${skipped.length > 1 ? "are" : "is"} still open while later steps are done. Do ${skipped.length > 1 ? "them" : "it"} next, or defer with a reason.` });
    if (!open.length && state.active.steps.length) warnings.push({ code: "active-finished", text: `${state.active.id} has no open steps. Close it, or add the step that is missing.` });
  } else if (live && (state.open.length || state.parked.length)) {
    warnings.push({ code: "no-active-task", text: "No active task. Start one so the brief knows what comes first." });
  }
  for (const task of state.parked) {
    const left = openSteps(task).length;
    if (left) warnings.push({ code: "parked-open", text: `${task.id} is parked with ${left} open step(s): ${task.parkReason ?? "no reason"}.` });
  }
  if (live && state.lastActivity && daysBetween(state.lastActivity, now) >= 30 && state.tasks.some((task) => openSteps(task).length)) {
    warnings.push({ code: "stale", text: `Nothing logged or committed for ${daysBetween(state.lastActivity, now)} days, but steps are still open. Pause the project or pick it up.` });
  }
  if (meta.path && !repo.found) warnings.push({ code: "repo-missing", text: `Repository folder not found: ${meta.path}` });
  if (repo.found && !repo.prd && meta.status !== "idea") warnings.push({ code: "no-prd", text: "No PRD in the repository (docs/PRD.md or PRD.md)." });
  if (live && repo.roadmap?.changed && repo.roadmap.done < repo.roadmap.total && daysBetween(repo.roadmap.changed, now) >= 60) {
    warnings.push({ code: "stale-roadmap", text: `${repo.roadmap.file} has open items and has not changed for ${daysBetween(repo.roadmap.changed, now)} days.` });
  }
  if (!meta.description) warnings.push({ code: "no-description", text: "project.md has no description yet." });
  return warnings;
}

/** HEAD request to the live URL. Only run on request (recap check --online). */
export async function checkLinks(state: ProjectState): Promise<Warning[]> {
  if (!state.meta.live) return [];
  try {
    const response = await fetch(state.meta.live, { method: "HEAD", redirect: "follow", signal: AbortSignal.timeout(8000) });
    return response.ok ? [] : [{ code: "live-down", text: `${state.meta.live} answered ${response.status}.` }];
  } catch (error) {
    return [{ code: "live-down", text: `${state.meta.live} did not answer (${error instanceof Error ? error.message : "error"}).` }];
  }
}

export function taskProgress(task: Task): string {
  const { done, total } = progress(task);
  return `${done}/${total}`;
}
