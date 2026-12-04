import { createServer, type ServerResponse } from "node:http";
import { brief } from "./brief.js";
import { loadAll, loadProject, type ProjectState } from "./model.js";
import { openSteps, progress, type Task } from "./tasks.js";
import { VaultError } from "./vault.js";

/** Read-only local view of the vault. Listens on 127.0.0.1 only; edits go through the CLI or Claude. */

const esc = (text: string) => text.replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]!);

const CSS = `
:root{--bg:#fbfaf7;--fg:#1d1c1a;--muted:#6b6862;--line:#e4e0d8;--card:#fff;--accent:#2f5d50;--warn:#9a5b00;--warn-bg:#fff4e0}
@media (prefers-color-scheme:dark){:root{--bg:#161514;--fg:#ecebe8;--muted:#a19d96;--line:#2f2d2a;--card:#1e1d1b;--accent:#8cc5b3;--warn:#f0b65a;--warn-bg:#2d2414}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--fg);font:15px/1.55 system-ui,-apple-system,"Segoe UI",sans-serif}
main{max-width:920px;margin:0 auto;padding:28px 16px 64px}a{color:var(--accent)}h1{font-size:26px;margin:0 0 4px}h2{font-size:17px;margin:28px 0 10px}
.muted{color:var(--muted)}.facts{color:var(--muted);font-size:14px}.card{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:14px 16px;margin:10px 0}
table{width:100%;border-collapse:collapse;font-size:14px}th,td{text-align:left;padding:8px 6px;border-bottom:1px solid var(--line);vertical-align:top}th{color:var(--muted);font-weight:500}
ul.steps{list-style:none;margin:6px 0 0;padding:0}ul.steps li{padding:3px 0;display:flex;gap:8px}.mark{font-family:ui-monospace,monospace;color:var(--muted);flex:none}
.done{color:var(--muted);text-decoration:line-through}.deferred{color:var(--muted)}.id{font-family:ui-monospace,monospace;font-size:13px;color:var(--accent);flex:none}
.tag{display:inline-block;font-size:12px;border:1px solid var(--line);border-radius:99px;padding:0 8px;margin-left:6px;color:var(--muted)}
.tag.active{border-color:var(--accent);color:var(--accent)}.warn{background:var(--warn-bg);color:var(--warn);border-radius:8px;padding:8px 12px;margin:6px 0;font-size:14px}
pre{white-space:pre-wrap;font:13px/1.5 ui-monospace,monospace;background:var(--card);border:1px solid var(--line);border-radius:10px;padding:14px}
details summary{cursor:pointer;color:var(--muted)}.bar{height:6px;background:var(--line);border-radius:99px;overflow:hidden;width:90px;display:inline-block;vertical-align:middle}.bar i{display:block;height:100%;background:var(--accent)}
`;

function page(title: string, body: string): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title><style>${CSS}</style></head><body><main>${body}</main></body></html>`;
}

const bar = (done: number, total: number) => `<span class="bar"><i style="width:${total ? Math.round((done / total) * 100) : 0}%"></i></span> <span class="muted">${done}/${total}</span>`;

function overview(states: ProjectState[]): string {
  const rows = states.map((state) => `<tr>
    <td><a href="/p/${encodeURIComponent(state.meta.slug)}">${esc(state.meta.name)}</a></td>
    <td>${esc(state.meta.status)}</td>
    <td>${bar(state.progress.done, state.progress.total)}</td>
    <td>${state.active ? `<span class="id">${state.active.id}</span> ${esc(state.active.title)} <span class="muted">(${openSteps(state.active).length} open)</span>` : '<span class="muted">—</span>'}</td>
    <td class="muted">${esc(state.lastActivity ?? "—")}</td>
    <td>${state.warnings.length ? `<span class="tag" style="color:var(--warn)">${state.warnings.length} ⚠</span>` : ""}</td></tr>`).join("");
  const table = states.length
    ? `<table><thead><tr><th>Project</th><th>Status</th><th>Steps</th><th>Active task</th><th>Last</th><th></th></tr></thead><tbody>${rows}</tbody></table>`
    : '<p class="muted">No projects yet. Run <code>recap new &lt;slug&gt;</code>.</p>';
  return page("Recap", `<h1>Recap</h1><p class="muted">Where every project stands. Read-only; change things with the CLI or through Claude.</p>${table}`);
}

function taskCard(task: Task): string {
  const { done, total } = progress(task);
  const status = task.status === "parked" ? `parked: ${task.parkReason ?? ""}` : task.status;
  const steps = task.steps.map((step) => {
    const mark = step.state === "done" ? "[x]" : step.state === "deferred" ? "[-]" : "[ ]";
    const extra = `${step.foundDuring ? ` <span class="muted">(found during ${step.foundDuring})</span>` : ""}${step.deferReason ? ` <span class="muted">— deferred: ${esc(step.deferReason)}</span>` : ""}`;
    return `<li><span class="mark">${mark}</span><span class="id">${step.id}</span><span class="${step.state === "open" ? "" : step.state}">${esc(step.text)}</span>${extra}</li>`;
  }).join("");
  return `<div class="card"><strong><span class="id">${task.id}</span> ${esc(task.title)}</strong><span class="tag ${task.status === "active" ? "active" : ""}">${esc(status)}</span> ${bar(done, total)}<ul class="steps">${steps || '<li class="muted">No steps yet.</li>'}</ul></div>`;
}

function project(state: ProjectState): string {
  const { meta, repo } = state;
  const facts = [meta.status, meta.github && `<a href="https://github.com/${esc(meta.github)}">${esc(meta.github)}</a>`, meta.live && `<a href="${esc(meta.live)}">${esc(meta.live)}</a>`, meta.path && esc(meta.path)].filter(Boolean).join(" · ");
  const order = (task: Task) => ({ active: 0, parked: 1, open: 2, done: 3 })[task.status];
  const tasks = [...state.tasks].sort((a, b) => order(a) - order(b) || a.num - b.num);
  const unfinished = tasks.filter((task) => task.status !== "done").map(taskCard).join("") || '<p class="muted">Nothing open.</p>';
  const finished = tasks.filter((task) => task.status === "done");
  const log = state.log.slice(0, 30).map((entry) => `<li><span class="muted">${entry.date}</span>${entry.step ? ` <span class="id">${entry.step}</span>` : ""} ${esc(entry.text)}</li>`).join("");
  const decisions = state.decisions.map((item) => `<li><span class="muted">${item.date}</span> <strong>${esc(item.decision)}</strong>${item.why ? ` — ${esc(item.why)}` : ""}</li>`).join("");
  const docs = repo.found ? `<ul>${repo.documents.map((doc) => `<li>${esc(doc)}</li>`).join("")}</ul>${repo.commits.length ? `<p class="muted">Recent commits</p><ul>${repo.commits.map((item) => `<li><span class="muted">${item.date}</span> ${esc(item.subject)}</li>`).join("")}</ul>` : ""}` : "";
  return page(`${meta.name} · Recap`, `
    <p><a href="/">← All projects</a></p>
    <h1>${esc(meta.name)}</h1><p class="facts">${facts}</p>
    ${meta.description ? `<p>${esc(meta.description.split("\n\n")[0]!)}</p>` : ""}
    ${state.warnings.map((warning) => `<div class="warn">⚠ ${esc(warning.text)}</div>`).join("")}
    <h2>Unfinished work</h2>${unfinished}
    ${finished.length ? `<details><summary>${finished.length} done task(s)</summary>${finished.map(taskCard).join("")}</details>` : ""}
    <h2>Log</h2>${log ? `<ul>${log}</ul>` : '<p class="muted">Nothing logged yet.</p>'}
    <h2>Decisions</h2>${decisions ? `<ul>${decisions}</ul>` : '<p class="muted">No decisions recorded.</p>'}
    ${repo.found ? `<h2>Repository</h2>${docs}` : ""}
    <h2>Brief</h2><p class="muted">What Claude gets from <code>get_brief</code>. Plain text at <a href="/p/${encodeURIComponent(meta.slug)}/brief.txt">brief.txt</a>.</p><pre>${esc(brief(state))}</pre>`);
}

function send(res: ServerResponse, status: number, type: string, body: string) {
  res.writeHead(status, { "content-type": `${type}; charset=utf-8`, "cache-control": "no-store" });
  res.end(body);
}

export function serve(vault: string, port = 4321) {
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    try {
      if (url.pathname === "/") return send(res, 200, "text/html", overview(loadAll(vault)));
      const match = /^\/p\/([a-z0-9-]+)(\/brief\.txt)?\/?$/.exec(url.pathname);
      if (match) {
        const state = loadProject(vault, match[1]!);
        return match[2] ? send(res, 200, "text/plain", brief(state)) : send(res, 200, "text/html", project(state));
      }
      send(res, 404, "text/html", page("Not found", '<p>Not found. <a href="/">All projects</a></p>'));
    } catch (error) {
      if (error instanceof VaultError) return send(res, 404, "text/html", page("Not found", `<p>${esc(error.message)}</p><p><a href="/">All projects</a></p>`));
      send(res, 500, "text/plain", error instanceof Error ? error.message : "error");
    }
  });
  server.listen(port, "127.0.0.1", () => console.log(`Recap is at http://127.0.0.1:${port} (read-only). Ctrl+C to stop.`));
  return server;
}
