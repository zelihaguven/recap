#!/usr/bin/env node
import path from "node:path";
import { loadAll, loadProject, checkLinks } from "./model.js";
import { ops } from "./ops.js";
import { RuleError } from "./tasks.js";
import { VaultError, createProject, findVault, initVault, listSlugs, projectForDirectory, commit } from "./vault.js";

const HELP = `recap — where does this project stand?

Usage: recap <command> [options]          (-p <project> or run inside the project's repo)

  init [dir]                         Create a vault (default: current folder)
  new <slug> [--name N] [--parent TAB] [--order N] [--path DIR] [--live URL] [--github owner/repo]
  status                             All projects at a glance
  brief [project]                    The brief for a person or an AI
  check [project] [--online]         Health warnings (--online also checks live links)

  task add "title" [--step "text"]…  Add a task (optionally with steps)
  task start T3 [--park "why"]       Make T3 the active task (park the current one)
  task park T3 "why"                 Pause a task with a reason
  task close T3                      Close a task (refused while steps are open)

  step add T3 "text" [--found-during T3.b]
  step done T3.b [--note "one line"]
  step defer T3.c "why"
  step reopen T3.c

  log "one line" [--step T3.b]       Append to this month's log (max 160 chars)
  decide "decision" "why"            Record a decision

  mcp                                Run the MCP server for Claude (stdio)
  serve [--port 4321]                Local web view

Vault: --vault DIR, or RECAP_VAULT, or the nearest folder with recap.json.`;

type Args = { positional: string[]; flags: Record<string, string[]> };

function parse(argv: string[]): Args {
  const args: Args = { positional: [], flags: {} };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]!;
    if (arg === "-p") { (args.flags.project ??= []).push(argv[++i] ?? ""); continue; }
    if (arg.startsWith("--")) {
      const [key, inline] = arg.slice(2).split("=", 2) as [string, string | undefined];
      const takesValue = !["online", "help"].includes(key);
      (args.flags[key] ??= []).push(inline ?? (takesValue ? argv[++i] ?? "" : "true"));
      continue;
    }
    args.positional.push(arg);
  }
  return args;
}

const flag = (args: Args, key: string) => args.flags[key]?.at(-1);

function need(value: string | undefined, what: string): string {
  if (!value) throw new VaultError(`Missing ${what}. Run "recap --help".`);
  return value;
}

function resolveProject(vault: string, args: Args, positional?: string): string {
  const named = flag(args, "project") ?? positional;
  if (named) return named;
  const here = projectForDirectory(vault);
  if (here) return here;
  const slugs = listSlugs(vault);
  if (slugs.length === 1) return slugs[0]!;
  throw new VaultError(`Which project? Pass -p <project> or run inside its repository. Projects: ${slugs.join(", ") || "none yet"}.`);
}

async function main(argv: string[]) {
  const args = parse(argv);
  const [command, sub, ...rest] = args.positional;
  if (!command || command === "help" || flag(args, "help")) { console.log(HELP); return; }

  if (command === "init") {
    const dir = sub ?? ".";
    const created = initVault(dir);
    const where = path.resolve(dir);
    console.log(created.length ? `Vault ready in ${where}. Created: ${created.join(", ")}` : `${where} is already a vault.`);
    return;
  }

  const vault = findVault(flag(args, "vault"));
  const print = (result: { text: string } | string) => console.log(typeof result === "string" ? result : result.text);

  switch (command) {
    case "new": {
      const slug = need(sub, "project slug");
      const order = flag(args, "order");
      if (order !== undefined && !Number.isFinite(Number(order))) throw new VaultError("--order takes a number, e.g. --order 3.");
      const files = createProject(vault, slug, { name: flag(args, "name"), path: flag(args, "path"), live: flag(args, "live"), github: flag(args, "github"), parent: flag(args, "parent"), order: order === undefined ? undefined : Number(order) });
      commit(vault, files, `recap(${slug}): new project`);
      console.log(`Created projects/${slug}. Write a sentence about it in project.md, then: recap task add "First task" -p ${slug}`);
      return;
    }
    case "status": return print(ops.status(vault));
    case "brief": return print(ops.brief(vault, resolveProject(vault, args, sub)));
    case "check": {
      const states = sub || flag(args, "project") ? [loadProject(vault, resolveProject(vault, args, sub))] : loadAll(vault);
      let count = 0;
      for (const state of states) {
        const warnings = [...state.warnings, ...(flag(args, "online") ? await checkLinks(state) : [])];
        count += warnings.length;
        if (warnings.length) console.log(`${state.meta.slug}\n${warnings.map((warning) => `  ⚠ ${warning.text}`).join("\n")}`);
      }
      if (!count) console.log("No warnings.");
      process.exitCode = count ? 1 : 0;
      return;
    }
    case "task": {
      const slug = resolveProject(vault, args);
      if (sub === "add") return print(ops.addTask(vault, slug, need(rest[0], "task title"), args.flags.step ?? []));
      if (sub === "start") return print(ops.startTask(vault, slug, need(rest[0], "task id"), flag(args, "park")));
      if (sub === "park") return print(ops.parkTask(vault, slug, need(rest[0], "task id"), need(rest[1], "reason")));
      if (sub === "close") return print(ops.closeTask(vault, slug, need(rest[0], "task id")));
      throw new VaultError('Use: recap task add|start|park|close. Run "recap --help".');
    }
    case "step": {
      const slug = resolveProject(vault, args);
      if (sub === "add") return print(ops.addStep(vault, slug, need(rest[0], "task id"), need(rest[1], "step text"), flag(args, "found-during")));
      if (sub === "done") return print(ops.completeStep(vault, slug, need(rest[0], "step id"), flag(args, "note")));
      if (sub === "defer") return print(ops.deferStep(vault, slug, need(rest[0], "step id"), need(rest[1], "reason")));
      if (sub === "reopen") return print(ops.reopenStep(vault, slug, need(rest[0], "step id")));
      throw new VaultError('Use: recap step add|done|defer|reopen. Run "recap --help".');
    }
    case "log": return print(ops.log(vault, resolveProject(vault, args), need(sub, "log text"), flag(args, "step")));
    case "decide": return print(ops.decide(vault, resolveProject(vault, args), need(sub, "decision"), need(rest[0], "why")));
    case "mcp": { const { runMcp } = await import("./mcp.js"); await runMcp(vault); return; }
    case "serve": { const { serve } = await import("./serve.js"); serve(vault, Number(flag(args, "port") ?? 4321)); return; }
    default: throw new VaultError(`Unknown command "${command}". Run "recap --help".`);
  }
}

main(process.argv.slice(2)).catch((error) => {
  if (error instanceof RuleError || error instanceof VaultError) { console.error(error.message); process.exitCode = 2; return; }
  throw error;
});
