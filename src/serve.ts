import { existsSync, readdirSync, readFileSync } from "node:fs";
import { createServer, type ServerResponse } from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { brief } from "./brief.js";
import { board, loadAll, type ProjectState, type Tab, type Warning } from "./model.js";
import { openSteps, progress, type Step, type Task } from "./tasks.js";
import { VaultError, type ProjectMeta } from "./vault.js";

/**
 * Read-only local view of the vault, styled with the Recap design (web/recap.css).
 * Listens on 127.0.0.1 only; changes go through the CLI or Claude.
 */

const WEB = fileURLToPath(new URL("../web/", import.meta.url));

const esc = (text: string) => text.replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]!);
/** Escape, then set task and step ids (T2, T2.c) in the id style. */
const withIds = (text: string) => esc(text).replace(/\b(T\d+(?:\.[a-z]+)?)\b/g, '<code class="id">$1</code>');
const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;

const ICON_PATHS: Record<string, string> = {
  dot: '<circle cx="12" cy="12" r="4.5" fill="currentColor"/>',
  pause: '<path d="M9 6v12M15 6v12"/>',
  dashed: '<circle cx="12" cy="12" r="7" stroke-dasharray="3 3"/>',
  check: '<path d="M5.5 12.5l4.2 4.2L18.5 8"/>',
  warn: '<path d="M12 3.6l9.4 16.3H2.6z"/><path d="M12 10v4.4"/><path d="M12 17.3v.2"/>',
  external: '<path d="M14 4.5h5.5V10M19.5 4.5L11 13M17.5 14v4.5a1 1 0 01-1 1h-10a1 1 0 01-1-1v-10a1 1 0 011-1H11"/>',
  next: '<path d="M4 12h15M13 6l6 6-6 6"/>',
  found: '<path d="M5.5 4v7a3 3 0 003 3h9"/><path d="M14 10.5l4 3.5-4 3.5"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5.5M12 7.8v.2"/>',
  chevron: '<path d="M9 5.5l6.5 6.5L9 18.5"/>',
  copy: '<rect x="8.5" y="8.5" width="11" height="11" rx="2"/><path d="M15.5 8.5V6a1.5 1.5 0 00-1.5-1.5H6A1.5 1.5 0 004.5 6v8A1.5 1.5 0 006 15.5h2.5"/>',
  moon: '<path d="M20 14.5A8.5 8.5 0 119.5 4a7 7 0 0010.5 10.5z"/>',
  back: '<path d="M15 5.5L8.5 12l6.5 6.5"/>',
  lock: '<rect x="5" y="10.5" width="14" height="9.5" rx="2"/><path d="M8.5 10.5V8a3.5 3.5 0 017 0v2.5"/>',
};
const icon = (name: string) => `<svg class="ic" viewBox="0 0 24 24" aria-hidden="true">${ICON_PATHS[name]}</svg>`;

const LOGO = `<svg class="ic" viewBox="0 0 32 32" aria-hidden="true" style="stroke-width:1.9"><g transform="rotate(-6 16 17)"><rect x="6" y="6" width="19" height="22" rx="5.5" fill="var(--butter)" stroke="var(--ink)"/><path d="M11 3.6v4.6M15.5 3.6v4.6M20 3.6v4.6" stroke="var(--ink)"/><path d="M10.6 18.2l3.6 3.6 6.4-7.6" stroke="var(--active-solid)" stroke-width="2.6"/></g><path d="M27.4 4.6v4M25.4 6.6h4" stroke="var(--ink)" stroke-width="1.6"/></svg>`;

const STATUS: Record<ProjectMeta["status"], { label: string; cls: string; icon: string }> = {
  active: { label: "Active", cls: "active", icon: "dot" },
  paused: { label: "Paused", cls: "paused", icon: "pause" },
  shipped: { label: "Shipped", cls: "shipped", icon: "check" },
  idea: { label: "Idea", cls: "idea", icon: "dashed" },
  archived: { label: "Archived", cls: "idea", icon: "dashed" },
};
const TASK_BADGE: Record<Task["status"], string> = {
  active: `<span class="badge badge--active">${icon("dot")}Active</span>`,
  parked: `<span class="badge badge--parked">${icon("pause")}Parked</span>`,
  open: `<span class="badge badge--notstarted">${icon("dashed")}Not started</span>`,
  done: `<span class="badge badge--done">${icon("check")}Done</span>`,
};
const statusBadge = (status: ProjectMeta["status"], large = false) => {
  const item = STATUS[status];
  return `<span class="badge badge--${item.cls}${large ? " badge--lg" : ""}">${icon(item.icon)}${item.label}</span>`;
};

function bar(done: number, total: number): string {
  if (!total) return '<span class="progress"><span class="bar bar--empty" aria-hidden="true"></span><span class="progress__n">0/0</span></span>';
  return `<span class="progress" title="${done} of ${total} steps done. Deferred steps are not counted."><span class="bar" aria-hidden="true"><i style="width:${Math.round((done / total) * 100)}%"></i></span><span class="progress__n">${done}/${total}</span></span>`;
}

// Set the theme before the first paint: the viewer's choice, else the system setting.
const THEME_BOOT = `<script>(function(){var t;try{t=localStorage.getItem("recap-theme")}catch(e){}document.documentElement.setAttribute("data-theme",t||(matchMedia("(prefers-color-scheme: dark)").matches?"dark":"light"))})()</script>`;
const THEME_TOGGLE = `<script>document.getElementById("theme").addEventListener("click",function(){var r=document.documentElement,t=r.getAttribute("data-theme")==="dark"?"light":"dark";r.setAttribute("data-theme",t);try{localStorage.setItem("recap-theme",t)}catch(e){}})</script>`;

/** Open steps in tasks that are not done, for a project and (for a tab) its sub-tabs. */
const openCount = (state: ProjectState) => state.tasks.filter((task) => task.status !== "done").reduce((sum, task) => sum + openSteps(task).length, 0);
const tabOpen = (tab: Tab) => openCount(tab.state) + tab.children.reduce((sum, child) => sum + openCount(child), 0);
const hrefOf = (state: ProjectState) => `/p/${encodeURIComponent(state.meta.slug)}`;

type Nav = { tabs: Tab[]; top?: string };

function tabbar(nav: Nav): string {
  const current = (on: boolean) => (on ? ' aria-current="page"' : "");
  const items = nav.tabs.map((tab) => {
    const open = tabOpen(tab);
    return `<a href="${hrefOf(tab.state)}"${current(nav.top === tab.state.meta.slug)}>${esc(tab.state.meta.name)}${open ? `<span class="n" title="${plural(open, "open step")}">${open}</span>` : ""}</a>`;
  });
  return `<nav class="tabbar" aria-label="Tabs"><div class="tabbar__inner"><a href="/"${current(!nav.top)}>Overview</a>${items.join("")}</div></nav>`;
}

function page(title: string, vaultName: string, body: string, scripts = "", nav?: Nav): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title>${THEME_BOOT}<link rel="stylesheet" href="/assets/recap.css"><link rel="stylesheet" href="/assets/local.css"></head>
<body><header class="topbar"><a class="brand" href="/">${LOGO}Recap</a>
<div class="topbar__right"><span class="vault-chip" title="Local vault. This view only reads; change things with the CLI or through Claude."><span class="dot"></span>${esc(vaultName)}<span class="subtle">· local</span></span>
<span class="switch__state" title="This view only reads">${icon("lock")} <span class="ro-label">Read only</span></span>
<button class="icon-btn" id="theme" aria-label="Switch theme">${icon("moon")}</button></div></header>${nav ? tabbar(nav) : ""}
<main class="page">${body}</main>${THEME_TOGGLE}${scripts}</body></html>`;
}

/* ---------- overview ---------- */


function activeCell(state: ProjectState): string {
  if (state.active) {
    const open = openSteps(state.active);
    return `<div class="atask"><span class="id">${state.active.id}</span>${esc(state.active.title)}</div><div class="atask-sub"><b>${plural(open.length, "open step")}</b>${open[0] ? ` · next <span class="id">${open[0].id}</span>` : ""}</div>`;
  }
  const parked = state.parked[0];
  if (parked) return `<div class="none">No active task</div><div class="atask-sub">Parked: <span class="id">${parked.id}</span> ${esc(parked.title)}</div>`;
  const waiting = state.open[0];
  if (waiting) return `<div class="none">No active task</div><div class="atask-sub">Not started: <span class="id">${waiting.id}</span> ${esc(waiting.title)}</div>`;
  return `<div class="none">${state.tasks.length ? "All tasks done" : "No tasks yet"}</div>`;
}

const warnCell = (count: number) => (count ? `<span class="warn-count"><span class="badge badge--warn">${icon("warn")}${plural(count, "warning")}</span></span>` : '<span class="warn-count warn-count--0">0</span>');

function projectRow(state: ProjectState, child: boolean): string {
  return `<tr${child ? ' class="row--child"' : ""}><td>${child ? '<span class="child-mark" aria-hidden="true">└</span>' : ""}<a class="pname" href="${hrefOf(state)}">${esc(state.meta.name)}</a><span class="pslug">${esc(state.meta.github ?? state.meta.slug)}</span></td>
<td>${statusBadge(state.meta.status)}</td><td>${bar(state.progress.done, state.progress.total)}</td><td>${activeCell(state)}</td>
<td><span class="date">${esc(state.lastActivity ?? "—")}</span></td><td>${warnCell(state.warnings.length)}</td></tr>`;
}

function projectCard(state: ProjectState, child: boolean): string {
  return `<a class="pcard${child ? " pcard--child" : ""}" href="${hrefOf(state)}"><div class="pcard__top"><div><span class="pname">${esc(state.meta.name)}</span><span class="pslug">${esc(state.meta.github ?? state.meta.slug)}</span></div>${statusBadge(state.meta.status)}</div>
${bar(state.progress.done, state.progress.total)}<div class="pcard__task">${activeCell(state)}</div>
<div class="pcard__foot"><span class="date">${esc(state.lastActivity ?? "—")}</span>${state.warnings.length ? warnCell(state.warnings.length) : '<span class="subtle">No warnings</span>'}</div></a>`;
}

const TABLE_HEAD = '<thead><tr><th>Project</th><th>Status</th><th title="Done steps out of all steps that are not deferred">Steps done</th><th>Active task</th><th>Last activity</th><th>Warnings</th></tr></thead>';

function projectList(entries: Array<{ state: ProjectState; child: boolean }>): string {
  return `<div class="panel panel--table"><table class="projects">${TABLE_HEAD}<tbody>${entries.map((entry) => projectRow(entry.state, entry.child)).join("")}</tbody></table></div>
<div class="pcards">${entries.map((entry) => projectCard(entry.state, entry.child)).join("")}</div>`;
}

function overview(tabs: Tab[], vaultName: string): string {
  if (!tabs.length) {
    return page("Recap", vaultName, `<div class="empty">${LOGO.replace('class="ic"', 'class="brand-art"')}<h1>This vault has no projects yet</h1>
<p class="lead">Add your first tab from the terminal. Recap creates its folder with project.md, tasks.md and decisions.md.</p>
<pre class="code">recap new my-app --name "My App" --order 1
recap new my-app-docs --name "Docs" --parent my-app
recap task add "First task" --step "First step" -p my-app</pre></div>`, "", { tabs });
  }
  const count = tabs.reduce((sum, tab) => sum + 1 + tab.children.length, 0);
  const entries = tabs.flatMap((tab) => [{ state: tab.state, child: false }, ...tab.children.map((state) => ({ state, child: true }))]);
  return page("Recap", vaultName, `<div class="page-head"><div><h1><span class="scribble">Overview</span></h1>
<p>${plural(tabs.length, "tab")} and ${plural(count, "project")} in <span class="mono" style="font-size:.9em">${esc(vaultName)}</span>. Tabs in your order, sub-tabs under their tab.</p></div></div>
${projectList(entries)}
<p class="footnote">${icon("info")}<span>Steps done counts every step that is not deferred. Last activity is the newest log line or commit in the project's repository. Set a tab's place with <code>order:</code> and a sub-tab's tab with <code>parent:</code> in its project.md.</span></p>`, "", { tabs });
}

/* ---------- project page ---------- */

const BOX = {
  open: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect class="sq" x="2" y="2" width="20" height="20" rx="6"/></svg>',
  done: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect class="sq" x="2" y="2" width="20" height="20" rx="6"/><path class="tick" d="M7 12.4l3.4 3.4L17 8.8"/></svg>',
  deferred: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect class="sq" x="2" y="2" width="20" height="20" rx="6"/><path class="dash" d="M8 12h8"/></svg>',
};
const STATE_LABEL = { open: "Open", done: "Done", deferred: "Deferred" };

function stepRow(step: Step, flags: { next?: boolean; skipped?: boolean }): string {
  const meta = [
    flags.next ? `<span class="tag tag--next">${icon("next")}Next up</span>` : "",
    flags.skipped ? `<span class="tag tag--warn">${icon("warn")}Open while later steps are done</span>` : "",
    step.foundDuring ? `<span class="found">${icon("found")}found during <span class="id">${step.foundDuring}</span></span>` : "",
    step.deferReason ? `<span class="reason"><b>Deferred:</b> ${esc(step.deferReason)}</span>` : "",
  ].join("");
  return `<li class="step step--${step.state}${flags.skipped ? " step--warn" : ""}" id="step-${step.id}"><span class="step__box" role="img" aria-label="${STATE_LABEL[step.state]}">${BOX[step.state]}</span>
<div class="step__body"><div class="step__line"><code class="id">${step.id}</code><span class="step__text">${esc(step.text)}</span></div>${meta ? `<div class="step__meta">${meta}</div>` : ""}</div><span></span></li>`;
}

function skippedIds(task: Task): Set<string> {
  return new Set(task.steps.filter((step, index) => step.state === "open" && task.steps.slice(index + 1).some((later) => later.state === "done")).map((step) => step.id));
}

function taskSide(task: Task): string {
  const { done, total } = progress(task);
  const deferred = task.steps.filter((step) => step.state === "deferred").length;
  return `<div class="task__side">${bar(done, total)}${deferred ? `<span class="hint">${icon("info")}${deferred} deferred, not counted</span>` : ""}</div>`;
}

function fullTask(task: Task): string {
  const open = openSteps(task);
  const skipped = task.status === "active" ? skippedIds(task) : new Set<string>();
  const steps = task.steps.length ? `<ol class="steps">${task.steps.map((step) => stepRow(step, { next: task.status === "active" && step.id === open[0]?.id, skipped: skipped.has(step.id) })).join("")}</ol>` : "";
  const foot = task.status === "active" && open.length
    ? `<footer class="task__foot">${icon("found")}<span>New work goes to the end of the task. <span class="id">${open[0]!.id}</span> stays first in line and is never pushed out.</span></footer>`
    : task.status === "active" ? `<footer class="task__foot">${icon("info")}<span>No open steps left. Close it with <code class="id">recap task close ${task.id}</code>, or add the step that is missing.</span></footer>` : "";
  return `<section class="task task--${task.status}" id="task-${task.id}"><header class="task__head"><div><div class="task__title"><code class="id">${task.id}</code><h3>${esc(task.title)}</h3>${TASK_BADGE[task.status]}</div>
${task.parkReason ? `<p class="task__reason"><b>Parked:</b> ${esc(task.parkReason)}</p>` : ""}</div>${taskSide(task)}</header>${steps}${foot}</section>`;
}

function parkedTask(task: Task): string {
  const open = openSteps(task);
  return `<section class="task task--parked" id="task-${task.id}"><header class="task__head"><div><div class="task__title"><code class="id">${task.id}</code><h3>${esc(task.title)}</h3>${TASK_BADGE.parked}</div>
<p class="task__reason"><b>Parked:</b> ${esc(task.parkReason ?? "no reason given")}</p></div>${taskSide(task)}</header>
${open.length ? `<div class="parked-steps"><span>${plural(open.length, "open step")}</span>${open.map((step) => `<code class="id" title="${esc(step.text)}">${step.id}</code>`).join("")}</div>` : ""}</section>`;
}

function warningBox(warning: Warning): string {
  const cut = warning.text.indexOf(". ");
  const [head, rest] = cut > 0 ? [warning.text.slice(0, cut + 1), warning.text.slice(cut + 2)] : [warning.text, ""];
  return `<div class="warning" role="alert">${icon("warn")}<div class="grow"><strong>${withIds(head)}</strong>${rest ? `<p>${withIds(rest)}</p>` : ""}</div>${warning.step ? `<a class="btn btn--sm" href="#step-${warning.step}">Go to ${warning.step}</a>` : ""}</div>`;
}

function repoDocs(state: ProjectState): string {
  const { repo } = state;
  const describe = (file: string) => {
    if (file === repo.prd) return "Product requirements";
    if (repo.roadmap?.file === file) return `Roadmap: ${repo.roadmap.done}/${repo.roadmap.total} checked`;
    if (repo.changelog?.file === file) return `Latest: ${repo.changelog.latest}`;
    if (file === "README.md") return "Readme";
    if (file === "CLAUDE.md") return "Notes for Claude";
    return "";
  };
  const docs = repo.documents.map((file) => `<li><span class="f">${esc(file)}</span><span class="d">${esc(describe(file))}</span></li>`).join("") || '<li class="empty-li">No markdown documents found.</li>';
  const commits = repo.commits.map((item) => `<li><span class="sha">${esc(item.sha)}</span><span class="d">${esc(item.subject)}</span><span class="when">${esc(item.date)}</span></li>`).join("") || '<li class="empty-li">Not a git repository, or no commits yet.</li>';
  return `<div class="two"><div class="list-card"><h3>Repository documents</h3><ul>${docs}</ul></div><div class="list-card"><h3>Recent commits</h3><ul>${commits}</ul></div></div>`;
}

const RAIL_SCRIPT = `<script>(function(){var links=[].slice.call(document.querySelectorAll(".rail a"));var ids=links.map(function(a){return a.getAttribute("href").slice(1)});
function set(id){links.forEach(function(a){if(a.getAttribute("href")==="#"+id)a.setAttribute("aria-current","true");else a.removeAttribute("aria-current")})}
if(!("IntersectionObserver"in window))return;var seen={};var io=new IntersectionObserver(function(es){es.forEach(function(e){seen[e.target.id]=e.isIntersecting});for(var i=0;i<ids.length;i++){if(seen[ids[i]]){set(ids[i]);break}}},{rootMargin:"0px 0px -60% 0px"});
ids.forEach(function(id){var el=document.getElementById(id);if(el)io.observe(el)})})();
var copy=document.getElementById("copy-brief");if(copy)copy.addEventListener("click",function(){var text=document.getElementById("brief-text").textContent;var done=function(){copy.lastChild.textContent="Copied";copy.classList.add("copied");setTimeout(function(){copy.lastChild.textContent="Copy brief";copy.classList.remove("copied")},1600)};
if(navigator.clipboard)navigator.clipboard.writeText(text).then(done);else{var r=document.createRange();r.selectNodeContents(document.getElementById("brief-text"));getSelection().removeAllRanges();getSelection().addRange(r)}})</script>`;

function project(state: ProjectState, vaultName: string, tabs: Tab[]): string {
  const { meta, repo } = state;
  const tab = tabs.find((item) => item.state.meta.slug === meta.slug || item.children.some((child) => child.meta.slug === meta.slug));
  const parent = tab && tab.state.meta.slug !== meta.slug ? tab.state : undefined;
  const children = tab && !parent ? tab.children : [];
  const unfinishedSteps = state.tasks.filter((task) => task.status !== "done").reduce((sum, task) => sum + openSteps(task).length, 0);
  const activeOpen = state.active ? openSteps(state.active).length : 0;
  const tasks = [...state.tasks].sort((a, b) => a.num - b.num);
  const done = tasks.filter((task) => task.status === "done");

  const links = [
    meta.github ? `<a class="link" href="https://github.com/${esc(meta.github)}">${icon("external")}GitHub <span class="mono">${esc(meta.github)}</span></a>` : "",
    meta.live ? `<a class="link" href="${esc(meta.live)}">${icon("external")}Live site <span class="mono">${esc(meta.live.replace(/^https?:\/\//, "").replace(/\/$/, ""))}</span></a>` : "",
  ].join("");
  const rail = [
    ["unfinished", "Unfinished work", unfinishedSteps ? `${unfinishedSteps} open` : ""],
    ...(children.length ? [["subtabs", "Sub-tabs", String(children.length)]] : []),
    ...(done.length ? [["done", "Done tasks", String(done.length)]] : []),
    ["log", "Log", String(state.log.length)],
    ["decisions", "Decisions", String(state.decisions.length)],
    ...(repo.found ? [["repo", "Repository", ""]] : []),
    ["brief", "Brief", ""],
  ].map(([id, label, n]) => `<a href="#${id}"><span>${label}</span><span class="n">${n}</span></a>`).join("");

  const firstWaiting = state.parked[0] ?? state.open[0];
  const active = state.active ? fullTask(state.active)
    : state.tasks.length === 0 ? `<p class="empty-note">No tasks yet. Add the first one with <code>recap task add "Title" --step "First step" -p ${esc(meta.slug)}</code>, or ask Claude to add it.</p>`
    : firstWaiting ? `<p class="empty-note">No active task. Start one with <code>recap task start ${firstWaiting.id} -p ${esc(meta.slug)}</code> so the brief knows what comes first.</p>`
    : `<p class="empty-note">All tasks are done.</p>`;
  const unfinished = `<section class="section" id="unfinished"><header><h2>Unfinished work</h2><span class="count">${state.active ? `${plural(activeOpen, "open step")} in the active task` : state.tasks.length ? "no active task" : ""}</span></header>
<div class="stack">${active}${state.parked.map(parkedTask).join("")}</div>
${state.open.length ? `<h3 class="h-eyebrow">Not started</h3><ul class="queue">${state.open.map((task) => `<li><div class="t"><code class="id">${task.id}</code>${esc(task.title)}</div>${TASK_BADGE.open}<span class="c">${plural(task.steps.length, "step")}</span></li>`).join("")}</ul>` : ""}</section>`;
  const subtabSection = children.length ? `<section class="section" id="subtabs"><header><h2>Sub-tabs</h2><span class="sub">Each one has its own tasks, log and brief.</span></header>${projectList(children.map((child) => ({ state: child, child: false })))}</section>` : "";
  const subnav = tab && tab.children.length ? `<nav class="subtabs" aria-label="${esc(tab.state.meta.name)} sub-tabs"><a href="${hrefOf(tab.state)}"${parent ? "" : ' aria-current="page"'}>${esc(tab.state.meta.name)}</a>${tab.children.map((child) => `<a href="${hrefOf(child)}"${child.meta.slug === meta.slug ? ' aria-current="page"' : ""}>${esc(child.meta.name)}${openCount(child) ? `<span class="n">${openCount(child)}</span>` : ""}</a>`).join("")}</nav>` : "";
  const doneSection = done.length ? `<section class="section" id="done" style="margin-top:32px"><details class="fold"><summary>${icon("chevron")}<span>Done tasks</span><span class="fold__meta">${plural(done.length, "task")}</span></summary><div class="inner">${done.map(fullTask).join("")}</div></details></section>` : "";
  const log = state.log.slice(0, 40).map((entry) => `<li><span class="date">${entry.date}</span>${entry.step ? `<code class="id">${entry.step}</code>` : '<span aria-hidden="true"></span>'}<span class="tx">${withIds(entry.text)}</span></li>`).join("");
  const decisions = state.decisions.map((item) => `<article class="decision"><h3>${withIds(item.decision)}</h3>${item.why ? `<p><b>Why</b>${withIds(item.why)}</p>` : ""}<span class="date">${item.date}</span></article>`).join("");

  const body = `<div class="with-rail"><aside class="rail"><h2>On this page</h2><nav>${rail}</nav></aside><div>
${subnav}${parent ? `<p style="margin-bottom:16px"><a class="link" href="${hrefOf(parent)}">${icon("back")}${esc(parent.meta.name)}</a></p>` : ""}
<header class="proj-head"><h1><span class="scribble">${esc(meta.name)}</span></h1><div class="row">${statusBadge(meta.status, true)}${links ? `<div class="links">${links}</div>` : ""}</div>
${meta.description ? `<p class="desc">${esc(meta.description.split("\n\n")[0]!)}</p>` : ""}</header>
${state.warnings.length ? `<div class="section section--first stack" id="warnings">${state.warnings.map(warningBox).join("")}</div>` : ""}
${unfinished}${subtabSection}${doneSection}
<section class="section" id="log"><header><h2>Log</h2><span class="sub">Newest first. One line each.</span></header>${log ? `<ul class="log">${log}</ul>` : '<p class="empty-note">Nothing logged yet.</p>'}</section>
<section class="section" id="decisions"><header><h2>Decisions</h2></header>${decisions ? `<div class="decisions">${decisions}</div>` : '<p class="empty-note">No decisions recorded.</p>'}</section>
${repo.found ? `<section class="section" id="repo"><header><h2>Repository</h2><span class="sub">Read from <span class="mono">${esc(meta.path ?? "")}</span></span></header>${repoDocs(state)}</section>` : ""}
<section class="section" id="brief"><header><h2>Brief</h2><span class="sub">Where the project stands, and what is unfinished.</span></header>
<div class="brief-wrap"><header><p>What Claude gets from <code>get_brief</code>. Or paste it and say: <b>read the brief and carry on</b>.</p><button class="btn" id="copy-brief" type="button">${icon("copy")}<span>Copy brief</span></button></header>
<pre class="brief" id="brief-text">${esc(brief(state, { parent, children }))}</pre></div></section>
<p class="footer">Read-only view of <span class="mono">${esc(vaultName)}</span>. Plain text brief: <a class="link" href="/p/${encodeURIComponent(meta.slug)}/brief.txt">brief.txt</a></p>
</div></div>`;
  return page(`Recap · ${meta.name}`, vaultName, body, RAIL_SCRIPT, { tabs, top: tab?.state.meta.slug });
}

/* ---------- server ---------- */

const TYPES: Record<string, string> = { ".css": "text/css; charset=utf-8", ".ttf": "font/ttf" };

function assets(): Map<string, string> {
  const files = new Map<string, string>();
  const add = (dir: string, prefix: string) => {
    if (!existsSync(dir)) return;
    for (const name of readdirSync(dir)) if (TYPES[path.extname(name)]) files.set(prefix + name, path.join(dir, name));
  };
  add(WEB, "");
  add(path.join(WEB, "fonts"), "fonts/");
  return files;
}

function send(res: ServerResponse, status: number, type: string, body: string | Buffer, cache = "no-store") {
  res.writeHead(status, { "content-type": type, "cache-control": cache, "x-content-type-options": "nosniff" });
  res.end(body);
}

export function serve(vault: string, port = 4321) {
  const files = assets();
  const vaultName = path.basename(vault);
  const html = "text/html; charset=utf-8";
  // recap.css loads fonts relative to itself (fonts/…), which resolves to /assets/fonts/….
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    try {
      if (url.pathname.startsWith("/assets/")) {
        const file = files.get(decodeURIComponent(url.pathname.slice("/assets/".length)));
        if (!file) return send(res, 404, "text/plain; charset=utf-8", "Not found");
        return send(res, 200, TYPES[path.extname(file)]!, readFileSync(file), "max-age=3600");
      }
      const tabs = board(loadAll(vault));
      if (url.pathname === "/") return send(res, 200, html, overview(tabs, vaultName));
      const match = /^\/p\/([a-z0-9-]+)(\/brief\.txt)?\/?$/.exec(url.pathname);
      const state = match && tabs.flatMap((tab) => [tab.state, ...tab.children]).find((item) => item.meta.slug === match[1]);
      if (match && state) {
        if (!match[2]) return send(res, 200, html, project(state, vaultName, tabs));
        const tab = tabs.find((item) => item.state === state || item.children.includes(state))!;
        return send(res, 200, "text/plain; charset=utf-8", tab.state === state ? brief(state, { children: tab.children }) : brief(state, { parent: tab.state }));
      }
      send(res, 404, html, page("Recap · Not found", vaultName, `<div class="empty"><h1>Not found</h1><p class="lead">No project ${esc(match?.[1] ?? url.pathname)}.</p><p class="lead"><a class="link" href="/">Overview</a></p></div>`, "", { tabs }));
    } catch (error) {
      if (error instanceof VaultError) return send(res, 404, html, page("Recap · Not found", vaultName, `<div class="empty"><h1>Not found</h1><p class="lead">${esc(error.message)}</p><p class="lead"><a class="link" href="/">Overview</a></p></div>`));
      send(res, 500, "text/plain; charset=utf-8", error instanceof Error ? error.message : "error");
    }
  });
  server.listen(port, "127.0.0.1", () => console.log(`Recap is at http://127.0.0.1:${port} (read-only). Ctrl+C to stop.`));
  return server;
}
