import path from "node:path";
import type { ProjectState } from "./model.js";
import { taskProgress } from "./model.js";
import { openSteps, type Step, type Task } from "./tasks.js";

/** About 1,500 tokens. Lists are cut before the limit; the first section is never cut. */
export const BRIEF_LIMIT = 6000;

const stepLine = (step: Step) => `- [ ] ${step.id} ${step.text}${step.foundDuring ? ` (found during ${step.foundDuring})` : ""}`;

function taskBlock(task: Task, label: string, maxSteps = 12): string[] {
  const open = openSteps(task);
  const head = `**${label}: ${task.id} ${task.title}** (${taskProgress(task)} steps done)${task.status === "parked" ? ` — parked: ${task.parkReason}` : ""}`;
  const lines = [head, ...open.slice(0, maxSteps).map(stepLine)];
  if (open.length > maxSteps) lines.push(`- …and ${open.length - maxSteps} more open steps in tasks.md`);
  if (!open.length) lines.push("- (no open steps)");
  return lines;
}

/**
 * The brief a person or an AI reads to pick a project up. Deterministic: the same files give the same brief.
 * It opens with the unfinished work, so nothing open is missed in favour of whatever is newest.
 */
export function brief(state: ProjectState): string {
  const { meta, repo } = state;
  const rel = (file: string) => path.join("projects", meta.slug, file);
  const out: string[] = [];
  const facts = [`Status: ${meta.status}`, meta.path ? `Repo: ${meta.path}` : undefined, meta.github ? `GitHub: ${meta.github}` : undefined, meta.live ? `Live: ${meta.live}` : undefined].filter(Boolean);
  out.push(`# Recap: ${meta.name}`, "", facts.join(" · "));
  if (meta.description) out.push("", meta.description.split("\n\n")[0]!.slice(0, 400));

  out.push("", `## Unfinished work — do these before anything new  (source: ${rel("tasks.md")})`);
  if (state.active) out.push(...taskBlock(state.active, "Active"));
  else out.push("No active task.");
  for (const task of state.parked) out.push("", ...taskBlock(task, "Parked", 6));
  if (state.open.length) {
    out.push("", "**Not started:**");
    for (const task of state.open.slice(0, 8)) { const count = openSteps(task).length; out.push(`- ${task.id} ${task.title} (${count} open step${count === 1 ? "" : "s"})`); }
    if (state.open.length > 8) out.push(`- …and ${state.open.length - 8} more`);
  }
  out.push("", "Rules: refer to steps by id; a new step joins its task (add_step), it does not jump the queue; finish or defer (with a reason) every open step before closing a task.");

  const optional: string[][] = [];
  if (state.log.length) optional.push(["", `## Recently  (source: ${rel("log/")})`, ...state.log.slice(0, 5).map((entry) => `- ${entry.date}${entry.step ? ` · ${entry.step}` : ""} · ${entry.text}`)]);
  if (state.decisions.length) optional.push(["", `## Decisions  (source: ${rel("decisions.md")})`, ...state.decisions.slice(0, 6).map((item) => `- ${item.date} · ${item.decision}${item.why ? ` — ${item.why}` : ""}`)]);
  if (state.warnings.length) optional.push(["", "## Warnings", ...state.warnings.map((warning) => `- ${warning.text}`)]);
  if (repo.found) {
    const lines = ["", `## Repository  (source: ${meta.path})`];
    if (repo.roadmap) lines.push(`- Roadmap: ${repo.roadmap.file}, ${repo.roadmap.done}/${repo.roadmap.total} items checked${repo.roadmap.changed ? `, last changed ${repo.roadmap.changed}` : ""}`);
    if (repo.changelog) lines.push(`- Latest changelog entry (${repo.changelog.file}): ${repo.changelog.latest}`);
    if (repo.commits.length) lines.push("- Recent commits:", ...repo.commits.map((item) => `  - ${item.date} ${item.subject}`));
    if (repo.documents.length) lines.push(`- Documents: ${repo.documents.join(", ")}${repo.prd ? ` (PRD: ${repo.prd})` : ""}`);
    optional.push(lines);
  }
  if (state.done.length) optional.push(["", "## Done tasks", ...state.done.slice(-5).map((task) => `- ${task.id} ${task.title}`)]);

  let text = out.join("\n");
  for (const block of optional) {
    const next = `${text}\n${block.join("\n")}`;
    if (next.length > BRIEF_LIMIT) { text += "\n\n(Brief cut at its length limit; see the source files for more.)"; break; }
    text = next;
  }
  return `${text}\n`;
}

export function statusTable(states: ProjectState[]): string {
  if (!states.length) return 'No projects yet. Add one with "recap new <slug>".';
  const rows = states.map((state) => {
    const active = state.active ? `${state.active.id} ${state.active.title} (${openSteps(state.active).length} open)` : "—";
    return [state.meta.slug, state.meta.status, `${state.progress.done}/${state.progress.total}`, state.lastActivity ?? "—", active, state.warnings.length ? `${state.warnings.length} ⚠` : ""];
  });
  const head = ["project", "status", "steps", "last", "active task", ""];
  const widths = head.map((title, index) => Math.max(title.length, ...rows.map((row) => row[index]!.length)));
  const fmt = (row: string[]) => row.map((cell, index) => cell.padEnd(widths[index]!)).join("  ").trimEnd();
  return [fmt(head), fmt(widths.map((width) => "-".repeat(width))), ...rows.map(fmt)].join("\n");
}
