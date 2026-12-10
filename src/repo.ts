import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";

/** What Recap reads from a project's own repository. It never writes there. */
export type RepoInfo = {
  found: boolean;
  documents: string[];
  prd?: string;
  roadmap?: { file: string; done: number; total: number; changed?: string };
  changelog?: { file: string; latest: string };
  commits: Array<{ sha: string; date: string; subject: string }>;
  lastCommit?: string;
};

const ROADMAP_FILES = ["TODO.md", "ROADMAP.md", "plan.md", "docs/TODO.md", "docs/ROADMAP.md"];
const PRD_FILES = ["docs/PRD.md", "PRD.md", "docs/prd.md"];
const CHANGELOG_FILES = ["CHANGELOG.md", "docs/CHANGELOG.md"];

function git(dir: string, args: string[]): string | undefined {
  if (!existsSync(path.join(dir, ".git"))) return undefined;
  try { return execFileSync("git", args, { cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim(); } catch { return undefined; }
}

export function readRepo(dir: string | undefined): RepoInfo {
  if (!dir || !existsSync(dir)) return { found: false, documents: [], commits: [] };
  const has = (file: string) => existsSync(path.join(dir, file));
  const documents = [
    ...["README.md", "PRD.md", "TODO.md", "ROADMAP.md", "plan.md", "CHANGELOG.md", "CLAUDE.md"].filter(has),
    ...(existsSync(path.join(dir, "docs")) ? readdirSync(path.join(dir, "docs")).filter((file) => file.endsWith(".md")).sort().map((file) => `docs/${file}`) : []),
  ];

  const info: RepoInfo = { found: true, documents, commits: [] };
  // A PRD can also be a PDF or a document named "PRD – …" in the root or in docs/.
  const named = (folder: string) => (existsSync(path.join(dir, folder)) ? readdirSync(path.join(dir, folder)).filter((file) => /^prd\b/i.test(file)).sort().map((file) => (folder === "." ? file : `${folder}/${file}`)) : []);
  info.prd = PRD_FILES.find(has) ?? [...named("docs"), ...named(".")][0];
  if (info.prd && !documents.includes(info.prd)) documents.push(info.prd);

  const roadmapFile = ROADMAP_FILES.find(has);
  if (roadmapFile) {
    const text = readFileSync(path.join(dir, roadmapFile), "utf8");
    const done = (text.match(/^\s*[-*] \[[xX]\]/gm) ?? []).length;
    const open = (text.match(/^\s*[-*] \[ \]/gm) ?? []).length;
    const changed = git(dir, ["log", "-1", "--format=%ad", "--date=short", "--", roadmapFile]) || undefined;
    if (done + open) info.roadmap = { file: roadmapFile, done, total: done + open, changed };
  }

  const changelogFile = CHANGELOG_FILES.find(has);
  if (changelogFile) {
    const heading = readFileSync(path.join(dir, changelogFile), "utf8").split(/\r?\n/).find((line) => /^##\s+\S/.test(line));
    if (heading) info.changelog = { file: changelogFile, latest: heading.replace(/^##\s+/, "").trim() };
  }

  const log = git(dir, ["log", "-5", "--format=%h\t%ad\t%s", "--date=short"]);
  if (log) info.commits = log.split("\n").filter(Boolean).map((line) => { const [sha, date, ...rest] = line.split("\t"); return { sha: sha!, date: date!, subject: rest.join("\t") }; });
  info.lastCommit = info.commits[0]?.date;
  return info;
}
