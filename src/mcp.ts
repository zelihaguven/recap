import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { ops } from "./ops.js";
import { RuleError } from "./tasks.js";
import { VaultError } from "./vault.js";

const INSTRUCTIONS = `Recap keeps the state of the user's software projects: tasks with steps, a one-line log and decisions, in a git vault of markdown files.
Start a session with get_brief for the project you are working on, and treat its "Unfinished work" section as the queue.
Rules: refer to steps by id (T3.c). When new work turns up, add it with add_step to the task it belongs to; it goes after the steps already waiting, so finish those first unless the user says otherwise. Never drop a step: complete it, or defer it with a reason.
Keep log entries to one short line about what changed (they are cut at 160 characters); put reasoning in record_decision.`;

const project = z.string().describe("Project slug, e.g. airgap. list_projects shows them.");

export async function runMcp(vault: string) {
  const server = new McpServer({ name: "recap", version: "0.1.0" }, { instructions: INSTRUCTIONS });

  const reply = (run: () => { text: string } | string) => {
    try {
      const result = run();
      return { content: [{ type: "text" as const, text: typeof result === "string" ? result : result.text }] };
    } catch (error) {
      if (error instanceof RuleError || error instanceof VaultError) return { content: [{ type: "text" as const, text: error.message }], isError: true };
      throw error;
    }
  };

  server.registerTool("list_projects", {
    title: "List projects",
    description: "All projects in the vault, arranged as tabs and sub-tabs (sub-tabs are marked └), with status, step progress, last activity, active task and number of warnings.",
    inputSchema: {},
    annotations: { readOnlyHint: true },
  }, async () => reply(() => ops.status(vault)));

  server.registerTool("get_brief", {
    title: "Project brief",
    description: "Where the project stands: unfinished work first (active task and its open steps, parked tasks, and for a tab with sub-tabs the state of each sub-tab), then recent log, decisions, warnings and repository documents. Read this before working on a project.",
    inputSchema: { project },
    annotations: { readOnlyHint: true },
  }, async ({ project: slug }) => reply(() => ops.brief(vault, slug)));

  server.registerTool("add_task", {
    title: "Add a task",
    description: "Add a new task, optionally with its first steps. It starts as not started; use start_task to make it active.",
    inputSchema: { project, title: z.string(), steps: z.array(z.string()).optional() },
  }, async ({ project: slug, title, steps }) => reply(() => ops.addTask(vault, slug, title, steps ?? [])));

  server.registerTool("start_task", {
    title: "Start a task",
    description: "Make a task the active one. Only one task is active at a time: if another is active, pass park_reason to park it, or finish it first.",
    inputSchema: { project, task: z.string().describe("Task id, e.g. T4"), park_reason: z.string().optional().describe("Why the currently active task is being parked") },
  }, async ({ project: slug, task, park_reason }) => reply(() => ops.startTask(vault, slug, task, park_reason)));

  server.registerTool("park_task", {
    title: "Park a task",
    description: "Pause a task with a one-line reason. Its open steps stay at the top of the brief.",
    inputSchema: { project, task: z.string(), why: z.string() },
  }, async ({ project: slug, task, why }) => reply(() => ops.parkTask(vault, slug, task, why)));

  server.registerTool("close_task", {
    title: "Close a task",
    description: "Mark a task done. Refused while any step is open: complete or defer each one first.",
    inputSchema: { project, task: z.string() },
  }, async ({ project: slug, task }) => reply(() => ops.closeTask(vault, slug, task)));

  server.registerTool("add_step", {
    title: "Add a step",
    description: "Add a step to a task. It goes after the steps already waiting. Returns all open steps of the task, so you can see what was there first.",
    inputSchema: { project, task: z.string(), text: z.string(), found_during: z.string().optional().describe("Step id during which this came up, e.g. T3.b") },
  }, async ({ project: slug, task, text, found_during }) => reply(() => ops.addStep(vault, slug, task, text, found_during)));

  server.registerTool("complete_step", {
    title: "Complete a step",
    description: "Tick a step by id. Optionally log one short line about it. Returns the steps of the task that are still open.",
    inputSchema: { project, step: z.string().describe("Step id, e.g. T3.b"), note: z.string().optional().describe("One short line for the log") },
  }, async ({ project: slug, step, note }) => reply(() => ops.completeStep(vault, slug, step, note)));

  server.registerTool("defer_step", {
    title: "Defer a step",
    description: "Set a step aside with a reason. It is kept, shown as deferred, and can be reopened. Use this instead of dropping a step.",
    inputSchema: { project, step: z.string(), why: z.string() },
  }, async ({ project: slug, step, why }) => reply(() => ops.deferStep(vault, slug, step, why)));

  server.registerTool("log", {
    title: "Log a line",
    description: "Append one short line about what changed (cut at 160 characters).",
    inputSchema: { project, text: z.string(), step: z.string().optional() },
  }, async ({ project: slug, text, step }) => reply(() => ops.log(vault, slug, text, step)));

  server.registerTool("record_decision", {
    title: "Record a decision",
    description: "Record a decision and why, as one line in decisions.md.",
    inputSchema: { project, decision: z.string(), why: z.string() },
  }, async ({ project: slug, decision, why }) => reply(() => ops.decide(vault, slug, decision, why)));

  await server.connect(new StdioServerTransport());
}
