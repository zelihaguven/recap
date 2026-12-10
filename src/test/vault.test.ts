import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { brief, BRIEF_LIMIT } from "../brief.js";
import { board, loadAll, loadProject } from "../model.js";
import { ops } from "../ops.js";
import { appendLog, createProject, findVault, initVault, readLog, readProject } from "../vault.js";

process.env.RECAP_TODAY = "2026-12-04";

function vault(git = false): string {
  const dir = mkdtempSync(path.join(tmpdir(), "recap-"));
  if (!git) process.env.RECAP_NO_COMMIT = "1";
  initVault(dir);
  if (git) {
    delete process.env.RECAP_NO_COMMIT;
    const run = (...args: string[]) => execFileSync("git", args, { cwd: dir, stdio: "ignore" });
    run("config", "user.email", "test@example.com");
    run("config", "user.name", "Test");
    run("add", "-A");
    run("commit", "-qm", "init");
  }
  return dir;
}

test("init and find the vault from a sub-folder", () => {
  const dir = vault();
  createProject(dir, "demo", { name: "Demo" });
  assert.equal(findVault(undefined, path.join(dir, "projects", "demo")), dir);
  assert.match(readFileSync(path.join(dir, ".gitattributes"), "utf8"), /projects\/\*\/log\/\*\.md merge=union/);
  assert.match(readFileSync(path.join(dir, "CLAUDE.md"), "utf8"), /Never delete a step/);
});

test("a log entry is one line in this month's file, cut at 160 characters", () => {
  const dir = vault();
  createProject(dir, "demo", {});
  const project = readProject(dir, "demo");
  const long = `${"word ".repeat(60)}\nsecond line`;
  const { file, line, cut } = appendLog(project, long, "T1.b");
  assert.ok(cut);
  assert.equal(path.basename(file), "2026-12.md");
  assert.ok(!line.includes("\n"));
  const entry = readLog(project)[0]!;
  assert.equal(entry.step, "T1.b");
  assert.ok(entry.text.length <= 160);
  assert.ok(entry.text.endsWith("…"));
});

test("the brief opens with unfinished work and stays under its limit", () => {
  const dir = vault();
  createProject(dir, "demo", { description: "A demo project." });
  ops.addTask(dir, "demo", "Ship it", ["a", "b", "c"]);
  ops.startTask(dir, "demo", "T1");
  ops.completeStep(dir, "demo", "T1.a");
  ops.completeStep(dir, "demo", "T1.b", "b is done");
  ops.addStep(dir, "demo", "T1", "extra found while doing b", "T1.b");
  for (let i = 0; i < 80; i += 1) ops.log(dir, "demo", `entry ${i} ${"x".repeat(150)}`);
  const text = brief(loadProject(dir, "demo"));
  assert.ok(text.length <= BRIEF_LIMIT + 200);
  const unfinished = text.indexOf("## Unfinished work");
  assert.ok(unfinished > 0 && unfinished < text.indexOf("## Recently"));
  assert.match(text, /- \[ \] T1\.c c\n- \[ \] T1\.d extra found while doing b \(found during T1\.b\)/);
});

test("completing a step answers with what is still open", () => {
  const dir = vault();
  createProject(dir, "demo", {});
  ops.addTask(dir, "demo", "Ship it", ["a", "b", "c"]);
  const result = ops.completeStep(dir, "demo", "T1.b");
  assert.match(result.text, /still open, oldest first[\s\S]*T1\.a a[\s\S]*T1\.c c/);
});

test("the skipped-step warning names c when d is done first", () => {
  const dir = vault();
  createProject(dir, "demo", { description: "Demo." });
  ops.addTask(dir, "demo", "Ship it", ["a", "b", "c"]);
  ops.startTask(dir, "demo", "T1");
  ops.addStep(dir, "demo", "T1", "d");
  for (const id of ["T1.a", "T1.b", "T1.d"]) ops.completeStep(dir, "demo", id);
  const state = loadProject(dir, "demo");
  assert.ok(state.warnings.some((warning) => warning.code === "skipped-step" && warning.text.startsWith("T1.c")));
});

test("each write is its own commit, and parallel log lines merge without a conflict", () => {
  const dir = vault(true);
  const files = createProject(dir, "demo", {});
  execFileSync("git", ["add", ...files], { cwd: dir });
  execFileSync("git", ["commit", "-qm", "project"], { cwd: dir });
  ops.log(dir, "demo", "first line");
  const git = (...args: string[]) => execFileSync("git", args, { cwd: dir, encoding: "utf8" }).trim();
  assert.equal(git("log", "-1", "--format=%s"), "recap(demo): log");
  const base = git("rev-parse", "--abbrev-ref", "HEAD");

  git("checkout", "-qb", "other");
  ops.log(dir, "demo", "line from the other machine");
  git("checkout", "-q", base);
  ops.log(dir, "demo", "line from this machine");
  git("merge", "-q", "--no-edit", "other");

  const content = readFileSync(path.join(dir, "projects/demo/log/2026-12.md"), "utf8");
  assert.ok(!content.includes("<<<<<<<"));
  assert.match(content, /line from this machine/);
  assert.match(content, /line from the other machine/);
});

test("two sessions ticking different steps merge cleanly", () => {
  const dir = vault(true);
  const files = createProject(dir, "demo", {});
  execFileSync("git", ["add", ...files], { cwd: dir });
  execFileSync("git", ["commit", "-qm", "project"], { cwd: dir });
  ops.addTask(dir, "demo", "Ship it", ["a", "b", "c", "d"]);
  const git = (...args: string[]) => execFileSync("git", args, { cwd: dir, encoding: "utf8" }).trim();
  const base = git("rev-parse", "--abbrev-ref", "HEAD");
  git("checkout", "-qb", "other");
  ops.completeStep(dir, "demo", "T1.a");
  git("checkout", "-q", base);
  ops.completeStep(dir, "demo", "T1.d");
  git("merge", "-q", "--no-edit", "other");
  const tasks = readFileSync(path.join(dir, "projects/demo/tasks.md"), "utf8");
  assert.match(tasks, /- \[x\] T1\.a a\n- \[ \] T1\.b b\n- \[ \] T1\.c c\n- \[x\] T1\.d d/);
});

test("project.md frontmatter is read and paths resolve against the vault", () => {
  const dir = vault();
  createProject(dir, "demo", { name: "Demo", path: "../code/demo", live: "https://example.com" });
  writeFileSync(path.join(dir, "projects/demo/project.md"), readFileSync(path.join(dir, "projects/demo/project.md"), "utf8").replace("tags: []", "tags: [web, ai]"));
  const meta = readProject(dir, "demo");
  assert.equal(meta.name, "Demo");
  assert.equal(meta.path, path.resolve(dir, "../code/demo"));
  assert.deepEqual(meta.tags, ["web", "ai"]);
  assert.ok(loadProject(dir, "demo").warnings.some((warning) => warning.code === "repo-missing"));
});

test("files saved with CRLF line endings (Windows) read the same", () => {
  const dir = vault();
  createProject(dir, "demo", { name: "Demo", description: "A demo project." });
  ops.addTask(dir, "demo", "Ship it", ["a", "b"]);
  ops.log(dir, "demo", "first line", "T1.a");
  ops.decide(dir, "demo", "Use LF", "fewer diffs");
  const toCrlf = (file: string) => writeFileSync(file, readFileSync(file, "utf8").replace(/\r?\n/g, "\r\n"));
  for (const file of ["project.md", "tasks.md", "decisions.md", "log/2026-12.md"]) toCrlf(path.join(dir, "projects/demo", file));
  const state = loadProject(dir, "demo");
  assert.equal(state.meta.name, "Demo");
  assert.equal(state.meta.description, "A demo project.");
  assert.equal(state.tasks[0]?.steps.length, 2);
  assert.deepEqual(state.log.map((entry) => [entry.step, entry.text]), [["T1.a", "first line"]]);
  assert.deepEqual(state.decisions.map((item) => [item.decision, item.why]), [["Use LF", "fewer diffs"]]);
  ops.completeStep(dir, "demo", "T1.a");
  ops.log(dir, "demo", "second line");
  assert.equal(readLog(readProject(dir, "demo")).length, 2);
});

test("with no path, the code folder is found next to the vault by its GitHub name", () => {
  const parent = mkdtempSync(path.join(tmpdir(), "recap-side-"));
  const dir = path.join(parent, "vault");
  process.env.RECAP_NO_COMMIT = "1";
  initVault(dir);
  createProject(dir, "site", { github: "someone/my-site" });
  createProject(dir, "gone", { github: "someone/not-cloned" });
  assert.equal(readProject(dir, "site").path, undefined);
  mkdirSync(path.join(parent, "my-site"));
  assert.equal(readProject(dir, "site").path, path.join(parent, "my-site"));
  assert.equal(readProject(dir, "gone").path, undefined);
  assert.ok(!loadProject(dir, "gone").warnings.some((warning) => warning.code === "repo-missing"));
});

test("tabs follow their order, sub-tabs sit under their tab, and the tab's brief lists them", () => {
  const dir = vault();
  createProject(dir, "french", { name: "French", order: 3, description: "Learning French." });
  createProject(dir, "vr", { name: "VR", order: 1, description: "VR lab." });
  createProject(dir, "mentiguide", { name: "MentiGuide", order: 2, description: "Community." });
  createProject(dir, "podcast", { name: "Podcast", parent: "mentiguide", order: 1, description: "Episodes." });
  createProject(dir, "collabs", { name: "Collaborations", parent: "mentiguide", order: 2, description: "Partners." });
  assert.throws(() => createProject(dir, "too-deep", { parent: "podcast" }), /one level deep/);
  assert.throws(() => createProject(dir, "orphan", { parent: "nope" }), /No project "nope"/);

  const tabs = board(loadAll(dir));
  assert.deepEqual(tabs.map((tab) => tab.state.meta.slug), ["vr", "mentiguide", "french"]);
  assert.deepEqual(tabs[1]!.children.map((child) => child.meta.slug), ["podcast", "collabs"]);

  ops.addTask(dir, "podcast", "Episode 3", ["Book the guest", "Record"]);
  ops.startTask(dir, "podcast", "T1");
  const text = ops.brief(dir, "mentiguide");
  assert.match(text, /\*\*Sub-tabs\*\*/);
  assert.match(text, /- Podcast \(podcast\) · active · T1 Episode 3, 2 open, next T1\.a Book the guest/);
  assert.match(ops.brief(dir, "podcast"), /Tab: MentiGuide › Podcast/);
  assert.match(ops.status(dir), /\n {2}└ podcast/);
});

test("a parent that is missing or is itself a sub-tab makes the project a tab, with a warning", () => {
  const dir = vault();
  createProject(dir, "a", { description: "A." });
  createProject(dir, "b", { parent: "a", description: "B." });
  createProject(dir, "c", { description: "C." });
  const file = path.join(dir, "projects/c/project.md");
  writeFileSync(file, readFileSync(file, "utf8").replace("status: active", "status: active\nparent: b"));
  const tabs = board(loadAll(dir));
  assert.deepEqual(tabs.map((tab) => tab.state.meta.slug), ["a", "c"]);
  assert.ok(loadProject(dir, "c").warnings.some((warning) => warning.code === "bad-parent"));
});

test("a PRD kept as a PDF in docs/ counts as the PRD", () => {
  const parent = mkdtempSync(path.join(tmpdir(), "recap-prd-"));
  const dir = path.join(parent, "vault");
  process.env.RECAP_NO_COMMIT = "1";
  initVault(dir);
  mkdirSync(path.join(parent, "robot", "docs"), { recursive: true });
  writeFileSync(path.join(parent, "robot", "docs", "PRD – Servis Robotu.pdf"), "%PDF");
  writeFileSync(path.join(parent, "robot", "README.md"), "# Robot\n");
  createProject(dir, "robotics", { github: "someone/robot", description: "Robot." });
  const state = loadProject(dir, "robotics");
  assert.equal(state.repo.prd, "docs/PRD – Servis Robotu.pdf");
  assert.ok(!state.warnings.some((warning) => warning.code === "no-prd"));
});
