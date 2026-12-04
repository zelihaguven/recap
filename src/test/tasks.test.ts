import assert from "node:assert/strict";
import { test } from "node:test";
import * as t from "../tasks.js";

const SAMPLE = `# Tasks

## T1 Publish the case studies [active]
- [x] T1.a Write the Airgap case study
- [x] T1.b Add document links to the modal
- [ ] T1.c Check every link on the live site

## T2 Phone layout [open]
- [ ] T2.a Test the grove at 375px
`;

test("parses tasks, steps, found-during and deferred reasons", () => {
  const file = t.parseTasks(`${SAMPLE}- [ ] T2.b Fix the fairy (found during T1.b)\n- [-] T2.c Add a video — deferred: no recording yet\n`);
  assert.equal(file.tasks.length, 2);
  assert.equal(t.activeTask(file)?.id, "T1");
  const fairy = t.findStep(file, "T2.b");
  assert.equal(fairy.text, "Fix the fairy");
  assert.equal(fairy.foundDuring, "T1.b");
  const video = t.findStep(file, "T2.c");
  assert.equal(video.state, "deferred");
  assert.equal(video.deferReason, "no recording yet");
  assert.equal(t.serialize(file), `${SAMPLE}- [ ] T2.b Fix the fairy (found during T1.b)\n- [-] T2.c Add a video — deferred: no recording yet\n`);
});

test("a step found during b goes after c, so c is still first in line", () => {
  const file = t.parseTasks(SAMPLE);
  const added = t.addStep(file, "T1", "Fix the cut-off fairy on phones", "T1.b");
  assert.equal(added.id, "T1.d");
  const open = t.openSteps(t.findTask(file, "T1")).map((step) => step.id);
  assert.deepEqual(open, ["T1.c", "T1.d"]);
  assert.match(t.describeOpen(t.findTask(file, "T1")), /T1\.c Check every link[\s\S]*T1\.d Fix the cut-off fairy/);
  // The new line sits right under c, before T2.
  const lines = t.serialize(file).split("\n");
  assert.equal(lines.indexOf("- [ ] T1.d Fix the cut-off fairy on phones (found during T1.b)"), lines.findIndex((line) => line.startsWith("- [ ] T1.c")) + 1);
});

test("adding a step changes one line and nothing else", () => {
  const file = t.parseTasks(SAMPLE);
  const before = t.serialize(file).split("\n");
  t.addStep(file, "T1", "New thing");
  const after = t.serialize(file).split("\n");
  assert.equal(after.length, before.length + 1);
  assert.deepEqual(after.filter((line) => !before.includes(line)), ["- [ ] T1.d New thing"]);
});

test("a task cannot be closed while a step is open", () => {
  const file = t.parseTasks(SAMPLE);
  assert.throws(() => t.closeTask(file, "T1"), /T1\.c Check every link/);
  t.completeStep(file, "T1.c");
  assert.equal(t.closeTask(file, "T1").status, "done");
});

test("deferring needs a reason and keeps the step", () => {
  const file = t.parseTasks(SAMPLE);
  assert.throws(() => t.deferStep(file, "T1.c", "  "), /reason/);
  t.deferStep(file, "T1.c", "site is down today");
  assert.match(t.serialize(file), /- \[-\] T1\.c Check every link on the live site — deferred: site is down today/);
  assert.equal(t.closeTask(file, "T1").status, "done");
  t.reopenStep(file, "T1.c");
  assert.equal(t.findStep(file, "T1.c").state, "open");
});

test("only one active task; switching needs a park reason", () => {
  const file = t.parseTasks(SAMPLE);
  assert.throws(() => t.startTask(file, "T2"), /T1 .* active with 1 open step\(s\): T1\.c/);
  const { started, parked } = t.startTask(file, "T2", "waiting for the deploy");
  assert.equal(started.status, "active");
  assert.equal(parked?.id, "T1");
  assert.equal(t.findTask(file, "T1").parkReason, "waiting for the deploy");
  assert.match(t.serialize(file), /## T1 Publish the case studies \[parked: waiting for the deploy\]/);
});

test("new tasks get the next id and go at the end", () => {
  const file = t.parseTasks(SAMPLE);
  const task = t.addTask(file, "Write the README", ["Install", "Usage"]);
  assert.equal(task.id, "T3");
  assert.deepEqual(task.steps.map((step) => step.id), ["T3.a", "T3.b"]);
  assert.equal(task.status, "open");
  assert.ok(t.serialize(file).trimEnd().endsWith("- [ ] T3.b Usage"));
});

test("step ids run past z", () => {
  const file = t.parseTasks("# Tasks\n");
  const task = t.addTask(file, "Many", Array.from({ length: 27 }, (_, index) => `step ${index}`));
  assert.equal(task.steps.at(-1)?.id, `${task.id}.aa`);
  assert.equal(t.addStep(file, task.id, "one more").id, `${task.id}.ab`);
});

test("done tasks take no new steps", () => {
  const file = t.parseTasks("# Tasks\n\n## T1 Old [done]\n- [x] T1.a Thing\n");
  assert.throws(() => t.addStep(file, "T1", "late"), /done/);
});
