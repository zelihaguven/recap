import { brief, statusTable } from "./brief.js";
import { family, loadAll } from "./model.js";
import * as tasks from "./tasks.js";
import { appendDecision, appendLog, commit, readProject, readTasks, writeTasks, type ProjectMeta } from "./vault.js";

/**
 * Every write in Recap goes through here: read, change one line, write, commit.
 * The answer always ends with what is still open, so the next step is chosen with it in view.
 */

type Result = { text: string; committed?: string };

function finish(vault: string, project: ProjectMeta, files: string[], message: string, text: string): Result {
  const status = commit(vault, files, `recap(${project.slug}): ${message}`);
  const note = status === "failed" ? "\n(Saved, but the git commit failed; commit the vault by hand.)" : "";
  return { text: text + note, committed: status };
}

function withTasks(vault: string, slug: string, change: (file: tasks.TaskFile) => { message: string; text: string }): Result {
  const project = readProject(vault, slug);
  const file = readTasks(project);
  const { message, text } = change(file);
  const written = writeTasks(project, file);
  return finish(vault, project, [written], message, text);
}

export const ops = {
  status(vault: string): string {
    return statusTable(loadAll(vault));
  },

  brief(vault: string, slug: string): string {
    const { state, parent, children } = family(vault, slug);
    return brief(state, { parent, children });
  },

  addTask(vault: string, slug: string, title: string, steps: string[] = []): Result {
    return withTasks(vault, slug, (file) => {
      const task = tasks.addTask(file, title, steps);
      return { message: `add ${task.id} ${task.title}`, text: `Added ${task.id} "${task.title}".\n${tasks.describeOpen(task)}` };
    });
  },

  startTask(vault: string, slug: string, taskId: string, parkReason?: string): Result {
    return withTasks(vault, slug, (file) => {
      const { started, parked } = tasks.startTask(file, taskId, parkReason);
      const parkedNote = parked ? `Parked ${parked.id}: ${parked.parkReason}. Its open steps stay at the top of the brief.\n` : "";
      return { message: `start ${started.id}`, text: `${parkedNote}Active: ${started.id}.\n${tasks.describeOpen(started)}` };
    });
  },

  parkTask(vault: string, slug: string, taskId: string, why: string): Result {
    return withTasks(vault, slug, (file) => {
      const task = tasks.parkTask(file, taskId, why);
      return { message: `park ${task.id}`, text: `Parked ${task.id}: ${task.parkReason}.\n${tasks.describeOpen(task)}` };
    });
  },

  closeTask(vault: string, slug: string, taskId: string): Result {
    return withTasks(vault, slug, (file) => {
      const task = tasks.closeTask(file, taskId);
      const next = file.tasks.filter((item) => item.status === "parked" || item.status === "open");
      const hint = next.length ? `\nWaiting: ${next.map((item) => `${item.id} ${item.title}${item.status === "parked" ? " (parked)" : ""}`).join("; ")}. Start one with start_task.` : "";
      return { message: `close ${task.id}`, text: `Closed ${task.id} "${task.title}".${hint}` };
    });
  },

  addStep(vault: string, slug: string, taskId: string, text: string, foundDuring?: string): Result {
    return withTasks(vault, slug, (file) => {
      const step = tasks.addStep(file, taskId, text, foundDuring);
      const task = tasks.findTask(file, step.taskId);
      return { message: `add ${step.id}`, text: `Added ${step.id} at the end of ${task.id}; the steps already waiting stay ahead of it.\n${tasks.describeOpen(task)}` };
    });
  },

  completeStep(vault: string, slug: string, stepId: string, note?: string): Result {
    const project = readProject(vault, slug);
    const file = readTasks(project);
    const step = tasks.completeStep(file, stepId);
    const task = tasks.findTask(file, step.taskId);
    const files = [writeTasks(project, file)];
    if (note) files.push(appendLog(project, note, step.id).file);
    return finish(vault, project, files, `done ${step.id}`, `Done: ${step.id} ${step.text}.\n${tasks.describeOpen(task)}`);
  },

  deferStep(vault: string, slug: string, stepId: string, why: string): Result {
    return withTasks(vault, slug, (file) => {
      const step = tasks.deferStep(file, stepId, why);
      const task = tasks.findTask(file, step.taskId);
      return { message: `defer ${step.id}`, text: `Deferred ${step.id}: ${step.deferReason}. It stays in tasks.md and can be reopened.\n${tasks.describeOpen(task)}` };
    });
  },

  reopenStep(vault: string, slug: string, stepId: string): Result {
    return withTasks(vault, slug, (file) => {
      const step = tasks.reopenStep(file, stepId);
      const task = tasks.findTask(file, step.taskId);
      return { message: `reopen ${step.id}`, text: `Reopened ${step.id}.\n${tasks.describeOpen(task)}` };
    });
  },

  log(vault: string, slug: string, text: string, step?: string): Result {
    const project = readProject(vault, slug);
    const { file, line, cut } = appendLog(project, text, step);
    return finish(vault, project, [file], "log", `Logged: ${line}${cut ? "\n(Cut to 160 characters. Put longer detail in a decision or a commit message.)" : ""}`);
  },

  decide(vault: string, slug: string, decision: string, why: string): Result {
    const project = readProject(vault, slug);
    const { file, line } = appendDecision(project, decision, why);
    return finish(vault, project, [file], "decision", `Recorded: ${line}`);
  },
};
