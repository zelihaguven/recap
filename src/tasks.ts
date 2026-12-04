/**
 * tasks.md: tasks and their steps, with stable ids.
 *
 *   ## T3 Publish the case studies [active]
 *   - [x] T3.a Write the Airgap case study
 *   - [ ] T3.c Check every link on the live site
 *   - [ ] T3.d Fix the cut-off fairy (found during T3.b)
 *   - [-] T3.e Add a video — deferred: no recording yet
 *
 * Every change rewrites or inserts exactly one line, so two sessions working on
 * different steps do not produce a merge conflict. Steps are never deleted.
 */

export type TaskStatus = "active" | "open" | "parked" | "done";
export type StepState = "open" | "done" | "deferred";

export type Step = {
  id: string;
  taskId: string;
  state: StepState;
  text: string;
  foundDuring?: string;
  deferReason?: string;
  line: number;
};

export type Task = {
  id: string;
  num: number;
  title: string;
  status: TaskStatus;
  parkReason?: string;
  line: number;
  steps: Step[];
};

export type TaskFile = { lines: string[]; tasks: Task[] };

export class RuleError extends Error {}

const HEADER = /^## (T\d+) (.+?) \[(active|open|done|parked)(?:: (.*))?\]\s*$/;
const STEP = /^- \[( |x|-)\] (T\d+\.[a-z]+) (.*)$/;
const FOUND = /\s*\(found during (T\d+\.[a-z]+)\)\s*$/;
const DEFERRED = /\s+— deferred: (.*)$/;

export const EMPTY_TASKS = "# Tasks\n";

export function parseTasks(content: string): TaskFile {
  const lines = content.replace(/\r\n/g, "\n").split("\n");
  const tasks: Task[] = [];
  let current: Task | undefined;
  lines.forEach((line, index) => {
    const header = HEADER.exec(line);
    if (header) {
      current = {
        id: header[1]!,
        num: Number(header[1]!.slice(1)),
        title: header[2]!.trim(),
        status: header[3] as TaskStatus,
        parkReason: header[4]?.trim() || undefined,
        line: index,
        steps: [],
      };
      tasks.push(current);
      return;
    }
    if (line.startsWith("## ")) { current = undefined; return; }
    const step = STEP.exec(line);
    if (!step || !current) return;
    let text = step[3]!;
    let deferReason: string | undefined;
    const deferred = DEFERRED.exec(text);
    if (deferred) { deferReason = deferred[1]!.trim(); text = text.slice(0, deferred.index); }
    let foundDuring: string | undefined;
    const found = FOUND.exec(text);
    if (found) { foundDuring = found[1]; text = text.slice(0, found.index); }
    const mark = step[1];
    current.steps.push({
      id: step[2]!,
      taskId: current.id,
      state: mark === "x" ? "done" : mark === "-" ? "deferred" : "open",
      text: text.trim(),
      foundDuring,
      deferReason,
      line: index,
    });
  });
  return { lines, tasks };
}

export function serialize(file: TaskFile): string {
  const text = file.lines.join("\n");
  return text.endsWith("\n") ? text : `${text}\n`;
}

function headerLine(task: Pick<Task, "id" | "title" | "status" | "parkReason">): string {
  const status = task.status === "parked" ? `parked: ${task.parkReason ?? "no reason given"}` : task.status;
  return `## ${task.id} ${task.title} [${status}]`;
}

function stepLine(step: Pick<Step, "id" | "state" | "text" | "foundDuring" | "deferReason">): string {
  const mark = step.state === "done" ? "x" : step.state === "deferred" ? "-" : " ";
  const found = step.foundDuring ? ` (found during ${step.foundDuring})` : "";
  const deferred = step.state === "deferred" ? ` — deferred: ${step.deferReason ?? "no reason given"}` : "";
  return `- [${mark}] ${step.id} ${oneLine(step.text)}${found}${deferred}`;
}

export function oneLine(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

/** a, b, …, z, aa, ab, … */
function letters(index: number): string {
  let n = index;
  let out = "";
  do { out = String.fromCharCode(97 + (n % 26)) + out; n = Math.floor(n / 26) - 1; } while (n >= 0);
  return out;
}

function letterIndex(value: string): number {
  return [...value].reduce((total, char) => total * 26 + (char.charCodeAt(0) - 96), 0) - 1;
}

export function findTask(file: TaskFile, id: string): Task {
  const task = file.tasks.find((item) => item.id.toLowerCase() === id.toLowerCase());
  if (!task) throw new RuleError(`No task ${id}. Tasks: ${file.tasks.map((item) => item.id).join(", ") || "none yet"}.`);
  return task;
}

export function findStep(file: TaskFile, id: string): Step {
  const step = file.tasks.flatMap((task) => task.steps).find((item) => item.id.toLowerCase() === id.toLowerCase());
  if (!step) throw new RuleError(`No step ${id}.`);
  return step;
}

export const openSteps = (task: Task) => task.steps.filter((step) => step.state === "open");
export const activeTask = (file: TaskFile) => file.tasks.find((task) => task.status === "active");

export function addTask(file: TaskFile, title: string, steps: string[] = []): Task {
  const num = Math.max(0, ...file.tasks.map((task) => task.num)) + 1;
  const id = `T${num}`;
  const block = [headerLine({ id, title: oneLine(title), status: "open" }), ...steps.map((text, index) => stepLine({ id: `${id}.${letters(index)}`, state: "open", text }))];
  while (file.lines.length && file.lines[file.lines.length - 1] === "") file.lines.pop();
  file.lines.push("", ...block, "");
  const parsed = parseTasks(file.lines.join("\n"));
  file.tasks = parsed.tasks;
  return findTask(file, id);
}

/** New steps join the end of their task: the steps that were already waiting stay ahead of them. */
export function addStep(file: TaskFile, taskId: string, text: string, foundDuring?: string): Step {
  const task = findTask(file, taskId);
  if (task.status === "done") throw new RuleError(`${task.id} is done. Add a new task instead, or reopen ${task.id} first.`);
  if (foundDuring) findStep(file, foundDuring);
  const next = Math.max(-1, ...task.steps.map((step) => letterIndex(step.id.split(".")[1]!))) + 1;
  const id = `${task.id}.${letters(next)}`;
  const at = task.steps.length ? task.steps[task.steps.length - 1]!.line + 1 : task.line + 1;
  file.lines.splice(at, 0, stepLine({ id, state: "open", text, foundDuring }));
  file.tasks = parseTasks(file.lines.join("\n")).tasks;
  return findStep(file, id);
}

function setStep(file: TaskFile, step: Step, change: Partial<Step>) {
  file.lines[step.line] = stepLine({ ...step, ...change });
  file.tasks = parseTasks(file.lines.join("\n")).tasks;
}

function setTask(file: TaskFile, task: Task, change: Partial<Task>) {
  file.lines[task.line] = headerLine({ ...task, ...change });
  file.tasks = parseTasks(file.lines.join("\n")).tasks;
}

export function completeStep(file: TaskFile, stepId: string): Step {
  const step = findStep(file, stepId);
  if (step.state === "done") throw new RuleError(`${step.id} is already done.`);
  setStep(file, step, { state: "done", deferReason: undefined });
  return findStep(file, step.id);
}

export function deferStep(file: TaskFile, stepId: string, why: string): Step {
  const step = findStep(file, stepId);
  if (!oneLine(why)) throw new RuleError("Deferring a step needs a reason, so it is not silently dropped.");
  if (step.state === "done") throw new RuleError(`${step.id} is done; there is nothing to defer.`);
  setStep(file, step, { state: "deferred", deferReason: oneLine(why) });
  return findStep(file, step.id);
}

export function reopenStep(file: TaskFile, stepId: string): Step {
  const step = findStep(file, stepId);
  setStep(file, step, { state: "open", deferReason: undefined });
  return findStep(file, step.id);
}

/** One active task at a time: starting another one means parking the current one, with a reason. */
export function startTask(file: TaskFile, taskId: string, parkReason?: string): { started: Task; parked?: Task } {
  const task = findTask(file, taskId);
  if (task.status === "done") throw new RuleError(`${task.id} is done.`);
  if (task.status === "active") return { started: task };
  const current = activeTask(file);
  let parked: Task | undefined;
  if (current) {
    const open = openSteps(current);
    if (!parkReason || !oneLine(parkReason)) {
      throw new RuleError(`${current.id} "${current.title}" is active with ${open.length} open step(s): ${open.map((step) => step.id).join(", ") || "none"}. Finish it, close it, or park it with a reason before starting ${task.id}.`);
    }
    setTask(file, current, { status: "parked", parkReason: oneLine(parkReason) });
    parked = findTask(file, current.id);
  }
  setTask(file, findTask(file, task.id), { status: "active", parkReason: undefined });
  return { started: findTask(file, task.id), parked };
}

export function parkTask(file: TaskFile, taskId: string, why: string): Task {
  const task = findTask(file, taskId);
  if (!oneLine(why)) throw new RuleError("Parking a task needs a reason.");
  if (task.status === "done") throw new RuleError(`${task.id} is done.`);
  setTask(file, task, { status: "parked", parkReason: oneLine(why) });
  return findTask(file, task.id);
}

/** A task cannot be closed while any of its steps is open: finish or defer each one first. */
export function closeTask(file: TaskFile, taskId: string): Task {
  const task = findTask(file, taskId);
  const open = openSteps(task);
  if (open.length) throw new RuleError(`${task.id} still has open steps: ${open.map((step) => `${step.id} ${step.text}`).join("; ")}. Finish or defer each one first.`);
  setTask(file, task, { status: "done", parkReason: undefined });
  return findTask(file, task.id);
}

export function progress(task: Task): { done: number; total: number } {
  const counted = task.steps.filter((step) => step.state !== "deferred");
  return { done: counted.filter((step) => step.state === "done").length, total: counted.length };
}

/** Plain-text view of what is still open in a task, oldest step first. Used after every change. */
export function describeOpen(task: Task): string {
  const open = openSteps(task);
  const { done, total } = progress(task);
  if (!open.length) return `${task.id} "${task.title}": no open steps (${done}/${total} done).${task.status !== "done" ? ` Close it with close_task ${task.id} when it is finished.` : ""}`;
  return [`${task.id} "${task.title}" — still open, oldest first (${done}/${total} done):`, ...open.map((step) => `- ${step.id} ${step.text}${step.foundDuring ? ` (found during ${step.foundDuring})` : ""}`)].join("\n");
}
