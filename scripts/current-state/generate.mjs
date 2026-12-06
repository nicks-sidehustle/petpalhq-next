#!/usr/bin/env node
// Current-state generator.
//
// Reads this repo's code (GitHub Actions workflows, vercel.json, package.json
// scripts, content folders, Claude Code hooks, git) and writes what it finds.
// It reports only what the files say, so it cannot go stale the way a
// hand-written note can: rerun it and it tells you what is true now.
//
//   node scripts/current-state/generate.mjs            writes CURRENT-STATE.md (commit it)
//   node scripts/current-state/generate.mjs --hook     writes .claude/current-state.local.md
//                                                      (gitignored) and prints a short
//                                                      summary for a Claude Code
//                                                      SessionStart hook; never fails
//   node scripts/current-state/generate.mjs --check    exits 1 if CURRENT-STATE.md is out
//                                                      of date with the code
//   node scripts/current-state/generate.mjs --stdout   prints the full report only
//   add --no-live to any mode to skip the GitHub calls
//
// No dependencies: plain Node (18+), fs, git and (if installed and signed in) the
// gh CLI, which supplies "What actually ran": recent merged PRs, the latest run of
// each workflow, whether GitHub has a workflow disabled, and open PRs for the
// "In progress" list. With live data on, it first runs a quick `git fetch --prune`
// so the list of branches with unmerged commits is current (all of GitHub's branches,
// even in a single-branch clone). Each gh call gives up
// after a few seconds; without gh the report says that part is unavailable. It
// cannot see GitHub repo settings or the Vercel dashboard; the report lists those
// under "Outside this repo, unverified".

import fs from "node:fs";
import path from "node:path";
import { execFile, execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const args = new Set(process.argv.slice(2));
const HOOK = args.has("--hook");
const CHECK = args.has("--check");
const STDOUT = args.has("--stdout");
const argv = process.argv.slice(2);
const SESSION_ARG = argv.includes("--session") ? argv[argv.indexOf("--session") + 1] || "" : "";
const LIVE = !args.has("--no-live") && !CHECK && process.env.CURRENT_STATE_NO_LIVE !== "1";

const here = path.dirname(fileURLToPath(import.meta.url));
// The script lives in the repo it describes, so its own location names the repo
// (this also holds inside a git worktree).
const ROOT = path.resolve(here, "..", "..");

const rel = (p) => path.relative(ROOT, p).split(path.sep).join("/");
const exists = (p) => fs.existsSync(path.join(ROOT, p));
const read = (p) => { try { return fs.readFileSync(path.join(ROOT, p), "utf8"); } catch { return null; } };
const readJson = (p) => { const t = read(p); if (t == null) return null; try { return JSON.parse(t); } catch { return undefined; } };
const git = (...a) => {
  try {
    return execFileSync("git", a, { cwd: ROOT, encoding: "utf8", timeout: 4000, stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch { return ""; }
};
const STAMP_FILE = ".claude/current-state.stamp";
const isComment = (line) => /^\s*#/.test(line);
const stripComment = (line) => line.replace(/\s+#.*$/, "");

const NOW = new Date().toISOString().slice(0, 16).replace("T", " ") + " UTC";
function repoName() {
  const url = git("remote", "get-url", "origin");
  const m = url.match(/\/([^/]+?)(\.git)?\/?$/);
  return m ? m[1] : path.basename(ROOT);
}

// ---------- git ----------
function gitInfo() {
  const sha = git("rev-parse", "HEAD");
  const short = sha.slice(0, 7);
  const commitDate = git("log", "-1", "--format=%cs", "HEAD");
  const branch = git("rev-parse", "--abbrev-ref", "HEAD");
  const shallow = git("rev-parse", "--is-shallow-repository") === "true";
  const originMain = git("rev-parse", "--verify", "--quiet", "refs/remotes/origin/main");
  const dirty = git("status", "--porcelain", "--untracked-files=no") !== "";
  return { sha, short, commitDate, branch, shallow, originMain, dirty };
}

// ---------- workflows ----------
function parseOnBlock(lines) {
  // Find the top-level `on:` key (YAML may also spell it "on" or true).
  const idx = lines.findIndex((l) => /^(on|"on"|'on'|true)\s*:/.test(l));
  if (idx === -1) return { triggers: [], crons: [], notes: [] };
  const first = stripComment(lines[idx]).replace(/^(on|"on"|'on'|true)\s*:\s*/, "").trim();
  const triggers = [];
  const crons = [];
  const notes = [];
  if (first) {
    first.replace(/[\[\]]/g, "").split(",").map((s) => s.trim()).filter(Boolean).forEach((t) => triggers.push(t));
    return { triggers, crons, notes };
  }
  let keyIndent = null;
  for (let i = idx + 1; i < lines.length; i++) {
    const l = lines[i];
    if (/^\S/.test(l) && !isComment(l)) break; // next top-level key
    if (!l.trim()) continue;
    if (isComment(l)) {
      const c = l.replace(/^\s*#\s?/, "").trim();
      if (/\b(schedule|cron|dispatch|merge)/i.test(c) && /\b(removed|disabled|retired|manual|no |only|unattended)/i.test(c)) notes.push(c);
      continue;
    }
    const indent = l.match(/^\s*/)[0].length;
    if (keyIndent === null) keyIndent = indent;
    const m = stripComment(l).match(/^\s*([A-Za-z_]+)\s*:/);
    if (indent === keyIndent && m) triggers.push(m[1]);
    const c = stripComment(l).match(/cron:\s*['"]?([^'"]+?)['"]?\s*$/);
    if (c) crons.push(c[1].trim());
  }
  return { triggers, crons, notes };
}

// A line counts as a merge only when it INVOKES one: `gh pr merge` as a command,
// gh called with ["pr", "merge"] arguments, the REST merge endpoint, the GraphQL
// auto-merge mutation, or an auto-merge action. Messages that merely mention
// `gh pr merge` (echo, console.log, "never runs gh pr merge") are not merges.
const MERGE_PATTERNS = [
  /(^\s*|[;&|(`]\s*|\b(then|do|run:)\s+)gh\s+pr\s+merge\b/,
  /["']pr["']\s*,\s*["']merge["']/,
  /\/pulls\/[^\s"'`]*\/merge\b/,
  /enablePullRequestAutoMerge/,
  /uses:\s*\S*(auto-?merge|automerge)\S*/i,
];
const MESSAGE_LINE = /\b(echo|printf|console\.\w+|print)\b|\bnever\b|\bdon'?t\b|\bdo not\b/i;
const isMergeLine = (l) => !MESSAGE_LINE.test(l) && MERGE_PATTERNS.some((re) => re.test(l));

function workflows() {
  const dir = path.join(ROOT, ".github", "workflows");
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir)
    .filter((f) => /\.ya?ml$/.test(f))
    .sort()
    .map((f) => {
      const text = fs.readFileSync(path.join(dir, f), "utf8");
      const lines = text.split(/\r?\n/);
      const name = (lines.find((l) => /^name\s*:/.test(l)) || "").replace(/^name\s*:\s*/, "").replace(/^['"]|['"]$/g, "").trim() || f;
      const { triggers, crons, notes } = parseOnBlock(lines);
      const mergeLines = [];
      lines.forEach((l, i) => {
        if (isComment(l)) return;
        if (isMergeLine(l)) mergeLines.push(`${f}:${i + 1}`);
      });
      const guard = lines.some((l) => !isComment(l) && /ROBOTS_ENABLED/.test(l));
      const vars = [...new Set([...text.matchAll(/\bvars\.([A-Za-z0-9_]+)/g)].map((m) => m[1]))];
      const secrets = [...new Set([...text.matchAll(/\bsecrets\.([A-Za-z0-9_]+)/g)].map((m) => m[1]).filter((n) => n !== "GITHUB_TOKEN"))];
      return { file: f, name, triggers, crons, notes, mergeLines, guard, vars, secrets, text };
    });
}

// ---------- scripts that can merge PRs ----------
function scriptMergers() {
  const out = [];
  const roots = ["scripts", "bin", "tools"].filter(exists);
  const walk = (d, depth) => {
    if (depth > 6) return;
    let entries = [];
    try { entries = fs.readdirSync(path.join(ROOT, d), { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      const p = `${d}/${e.name}`;
      if (e.isDirectory()) { if (e.name !== "node_modules" && !e.name.startsWith(".")) walk(p, depth + 1); continue; }
      if (!/\.(sh|mjs|cjs|js|ts|py)$/.test(e.name)) continue;
      if (p.startsWith("scripts/current-state/")) continue;
      const t = read(p);
      if (!t || t.length > 400_000) continue;
      const lines = t.split(/\r?\n/);
      const hit = lines.findIndex((l) => !/^\s*(#|\/\/|\*)/.test(l) && isMergeLine(l));
      if (hit !== -1) out.push(`${p}:${hit + 1}`);
    }
  };
  roots.forEach((r) => walk(r, 0));
  return out.sort();
}

// ---------- vercel ----------
function routeFileFor(apiPath) {
  const clean = apiPath.replace(/^\//, "").replace(/\?.*$/, "");
  const candidates = [];
  for (const base of ["src/app", "app"]) for (const f of ["route.ts", "route.js", "route.mjs"]) candidates.push(`${base}/${clean}/${f}`);
  for (const base of ["src/pages", "pages"]) for (const ext of [".ts", ".js"]) { candidates.push(`${base}/${clean}${ext}`); candidates.push(`${base}/${clean}/index${ext}`); }
  return candidates.find(exists) || null;
}

function vercel() {
  const v = readJson("vercel.json");
  if (v === null) return null;
  if (v === undefined) return { error: "vercel.json is not valid JSON" };
  const crons = (v.crons || []).map((c) => ({ path: c.path, schedule: c.schedule, route: routeFileFor(c.path || "") }));
  const deploymentEnabled = v.git && v.git.deploymentEnabled;
  return { crons, deploymentEnabled, ignoreCommand: v.ignoreCommand || null };
}

// ---------- package scripts ----------
const KEY_SCRIPT = /price|sync|sitemap|indexnow|index|deploy|preflight|audit|merge|cron|refresh|validate|gate/i;
function pkgScripts() {
  const p = readJson("package.json");
  if (!p || !p.scripts) return { total: 0, key: [] };
  const all = Object.entries(p.scripts);
  const key = all.filter(([k]) => KEY_SCRIPT.test(k)).map(([k, v]) => [k, v.length > 110 ? v.slice(0, 107) + "..." : v]);
  return { total: all.length, key };
}

// ---------- content ----------
function countDocs(dir) {
  let n = 0, drafts = 0;
  const walk = (d) => {
    let entries = [];
    try { entries = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) { if (!e.name.startsWith(".") && e.name !== "node_modules") walk(p); continue; }
      if (!/\.mdx?$/.test(e.name) || e.name.startsWith("_") || /^readme\.md$/i.test(e.name)) continue;
      n++;
      try {
        const head = fs.readFileSync(p, "utf8").slice(0, 4000);
        const fm = head.startsWith("---") ? head.split(/\n---/)[0] : "";
        if (/^\s*(draft|published)\s*:\s*(true|false)/m.test(fm) && (/^\s*draft\s*:\s*true/m.test(fm) || /^\s*published\s*:\s*false/m.test(fm))) drafts++;
      } catch { /* ignore */ }
    }
  };
  walk(dir);
  return { n, drafts };
}

function content() {
  const rows = [];
  for (const base of ["src/content", "content"]) {
    const abs = path.join(ROOT, base);
    if (!fs.existsSync(abs)) continue;
    const top = countDocs(abs);
    if (!top.n) continue;
    const subs = fs.readdirSync(abs, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name).sort();
    let inSubs = 0;
    for (const s of subs) {
      const c = countDocs(path.join(abs, s));
      if (c.n) { rows.push({ dir: `${base}/${s}`, ...c }); inSubs += c.n; }
    }
    if (top.n > inSubs) rows.push({ dir: `${base} (top level)`, n: top.n - inSubs, drafts: 0 });
  }
  return rows;
}

// ---------- price data ----------
function priceFiles(g) {
  const found = [];
  const walk = (d, depth) => {
    if (depth > 4) return;
    let entries = [];
    try { entries = fs.readdirSync(path.join(ROOT, d), { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      const p = d ? `${d}/${e.name}` : e.name;
      if (e.isDirectory()) { if (!["node_modules", ".git", ".next", "public"].includes(e.name) && !e.name.startsWith(".")) walk(p, depth + 1); continue; }
      if (/^amazon-prices.*\.json$/.test(e.name)) found.push(p);
    }
  };
  walk("", 0);
  return found.sort().map((p) => ({ path: p, last: g.shallow ? null : git("log", "-1", "--format=%cs %h %s", "--", p) }));
}

// ---------- hooks ----------
function claudeHooks() {
  const out = [];
  for (const f of [".claude/settings.json", ".claude/settings.local.json"]) {
    const s = readJson(f);
    if (!s || !s.hooks) continue;
    for (const [event, groups] of Object.entries(s.hooks)) {
      for (const g of groups || []) for (const h of g.hooks || []) {
        const cmd = (h.command || "").replace(/\s+/g, " ");
        out.push(`${event}${g.matcher ? ` [${g.matcher}]` : ""}: ${cmd.length > 120 ? cmd.slice(0, 117) + "..." : cmd}`);
      }
    }
  }
  return out;
}

function gitHooks() {
  const p = git("config", "--get", "core.hooksPath");
  const dirs = [".githooks", "scripts/git-hooks", ".husky"].filter(exists);
  return { configured: p || null, dirs: dirs.map((d) => `${d}: ${fs.readdirSync(path.join(ROOT, d)).filter((f) => !f.startsWith(".") && f !== "_").join(", ")}`) };
}


// ---------- docs vs code ----------
// Markdown that people and Claude read as guidance. Generated files are skipped.
function docFiles() {
  const out = [];
  for (const f of ["CLAUDE.md", "AGENTS.md", "README.md"]) if (exists(f)) out.push(f);
  const walk = (d, depth) => {
    if (depth > 5 || out.length > 400) return;
    let entries = [];
    try { entries = fs.readdirSync(path.join(ROOT, d), { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      const p = `${d}/${e.name}`;
      if (e.isDirectory()) { if (!["node_modules", "worktrees", ".git"].includes(e.name)) walk(p, depth + 1); continue; }
      if (!/\.md$/i.test(e.name) || /current-state\.local\.md$/.test(e.name)) continue;
      out.push(p);
    }
  };
  for (const d of [".claude", "docs"]) if (exists(d)) walk(d, 0);
  // Plus every tracked note elsewhere: root-level markdown, and any CLAUDE.md, AGENTS.md or
  // README in a subfolder. Content folders (guides, posts) and vendored code are skipped.
  for (const f of git("ls-files", "-z", "--", "*.md", "*.MD").split("\0")) {
    if (!f || out.includes(f)) continue;
    if (/(^|\/)(node_modules|vendor|dist|build|\.next|out|public)\//.test(f) || /(^|\/)content\//.test(f)) continue;
    if (!f.includes("/") || /(^|\/)(CLAUDE|AGENTS|README)\.md$/i.test(f)) out.push(f);
  }
  return [...new Set(out)].filter((f) => !/^(CURRENT-STATE|DECISIONS)\.md$/.test(f));
}

// A line that says something was removed, is not done, or used to be true is not a claim
// that it happens now.
const NOT_NOW = /\b(no|not|never|removed|disabled|retired|superseded|stale|was|were|used to|previously|historic(al)?|deprecated|instead|without|don'?t|doesn'?t|isn'?t|had|until|before|old|former(ly)?|manual(ly)?|by hand|human|would|could|should|if|unless|option(al)?|flag)\b|~~|--auto-?merge/i;
const AUTOMERGE_CLAIM = /\bauto-?merg(e|es|ed|ing)\b|\bmerges (itself|automatically)\b/i;
// Dated handoffs, session logs and changelogs describe the past; they are summarised per file.
const HISTORICAL = /(^|\/)(handoffs?|sessions?|archive|history)\/|changelog|\d{4}-\d{2}-\d{2}/i;
const SCHEDULE_WORDS = /\b(daily|weekly|hourly|nightly|every \d+ ?(min|minutes|hours?|days?)|every (day|week|hour|night|morning)|on a (cron|schedule)|scheduled|cron)\b/i;
// Things that run or are configured somewhere the code can't show.
const OUTSIDE = /\b(launchd|launchctl|launchagent|crontab|mac ?mini|local cron|cron on (my|the|a) |run (it |this |them )?(by hand|manually)|vercel dashboard|vercel settings|project settings|github settings|branch protection|ruleset|repository variable|repo variable|zapier|n8n|make\.com|pipedream|uptime ?robot|cloudflare dashboard)\b/i;

function docClaims(wfs, vCrons, wfMerge) {
  const conflicts = [];
  const outside = [];
  const wfByFile = new Map(wfs.map((w) => [w.file, w]));
  const cronPaths = new Set(vCrons.map((c) => c.path));
  const snip = (t) => { const c = t.replace(/\s+/g, " ").replace(/`/g, "'").trim(); return c.length > 150 ? c.slice(0, 147) + "..." : c; };
  for (const f of docFiles()) {
    const t = read(f);
    if (!t || t.length > 300_000) continue;
    let fence = false;
    t.split(/\r?\n/).forEach((line, i) => {
      if (/^\s*```/.test(line)) { fence = !fence; return; }
      if (!line.trim()) return;
      // The pointer this kit adds to CLAUDE.md describes the generator itself; don't report it.
      if (/scripts\/current-state\/|current-state\.local/.test(line)) return;
      const at = `${f}:${i + 1}`;
      for (const m of line.matchAll(/\.github\/workflows\/([A-Za-z0-9._-]+\.ya?ml)/g)) {
        if (!wfByFile.has(m[1])) conflicts.push({ at, doc: snip(line), code: `there is no \`.github/workflows/${m[1]}\`` });
      }
      if (!fence && OUTSIDE.test(line)) outside.push({ at, doc: snip(line) });
      if (fence || NOT_NOW.test(line)) return;
      if (AUTOMERGE_CLAIM.test(line) && !wfMerge.length) {
        conflicts.push({ at, doc: snip(line), code: "no workflow merges PRs" });
      } else if (SCHEDULE_WORDS.test(line)) {
        for (const m of line.matchAll(/([A-Za-z0-9._-]+\.ya?ml)\b/g)) {
          const w = wfByFile.get(m[1]);
          if (w && !w.crons.length) conflicts.push({ at, doc: snip(line), code: `\`${m[1]}\` has no schedule (triggers: ${w.triggers.join(", ") || "none"})` });
        }
        for (const m of line.matchAll(/\/api\/cron\/[A-Za-z0-9/_-]+/g)) {
          const route = m[0].replace(/\/route$/, "");
          if (route.includes("__tests__")) continue;
          if (!cronPaths.has(route)) conflicts.push({ at, doc: snip(line), code: `vercel.json has no cron for \`${route}\`` });
        }
      }
    });
  }
  const seen = new Set();
  const dedupe = (a) => a.filter((x) => { const k = x.at + (x.code || ""); if (seen.has(k)) return false; seen.add(k); return true; });
  // One entry per doc line: several mismatches on the same line are joined.
  const byLine = new Map();
  for (const c of dedupe(conflicts)) {
    const prev = byLine.get(c.at);
    if (prev) prev.code += `; ${c.code}`; else byLine.set(c.at, { ...c });
  }
  const all = [...byLine.values()];
  const isHist = (c) => HISTORICAL.test(c.at.replace(/:\d+$/, ""));
  const histByFile = new Map();
  for (const c of all.filter(isHist)) { const f = c.at.replace(/:\d+$/, ""); histByFile.set(f, (histByFile.get(f) || 0) + 1); }
  const out = dedupe(outside);
  return { conflicts: all.filter((c) => !isHist(c)), histConflicts: all.filter(isHist), historical: [...histByFile], conflictCount: all.length, outside: out.filter((o) => !isHist(o)), outsideHist: out.filter(isHist).length };
}

// ---------- scripts nothing runs ----------
const UNATTENDED = /price|sync|indexnow|sitemap|refresh|index-?now|ping|submit|merge|cron/i;
function scriptTexts() {
  const m = new Map();
  const walk = (d, depth) => {
    if (depth > 6) return;
    let entries = [];
    try { entries = fs.readdirSync(path.join(ROOT, d), { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      const p = `${d}/${e.name}`;
      if (e.isDirectory()) { if (!["node_modules", "dist", "build", ".next"].includes(e.name) && !e.name.startsWith(".")) walk(p, depth + 1); continue; }
      if (!/\.(sh|mjs|cjs|js|ts|mts|tsx|py)$/.test(e.name)) continue;
      const t = read(p);
      if (t && t.length < 400_000) m.set(p, t);
    }
  };
  for (const d of ["scripts", "src", "lib", "app"]) if (exists(d)) walk(d, 0);
  return m;
}

function untriggered(wfs, v) {
  const texts = scriptTexts();
  const calledFromOtherCode = (self, needle) => { for (const [p, t] of texts) if (p !== self && t.includes(needle)) return true; return false; };
  const callers = [
    ...wfs.map((w) => w.text),
    read("package.json") || "",
    read("vercel.json") || "",
    read(".claude/settings.json") || "",
    ...[".githooks", ".husky"].filter(exists).flatMap((d) => fs.readdirSync(path.join(ROOT, d)).map((f) => read(`${d}/${f}`) || "")),
  ].join("\n");
  const pkg = readJson("package.json");
  const out = [];
  if (pkg && pkg.scripts) {
    const others = (name) => [...wfs.map((w) => w.text), ...Object.entries(pkg.scripts).filter(([k]) => k !== name).map(([, c]) => c), read(".claude/settings.json") || "", ...[".githooks", ".husky"].filter(exists).flatMap((d) => fs.readdirSync(path.join(ROOT, d)).map((f) => read(`${d}/${f}`) || ""))].join("\n");
    for (const [k] of Object.entries(pkg.scripts)) {
      if (!UNATTENDED.test(k) || /^(pre|post)/.test(k)) continue;
      const re = new RegExp(`(npm run|pnpm( run)?|yarn( run)?|bun run)\\s+${k.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(\\s|$|["'\`;&|)])`);
      if (!re.test(others(k)) && ![...texts.values()].some((t) => re.test(t))) out.push(`npm script \`${k}\``);
    }
  }
  const walk = (d, depth) => {
    if (depth > 4) return;
    let entries = [];
    try { entries = fs.readdirSync(path.join(ROOT, d), { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      const p = `${d}/${e.name}`;
      if (e.isDirectory()) { if (!["node_modules", "current-state", "__tests__", "tests", "fixtures", "dist", "build", "vendor", "lib"].includes(e.name) && !/sdk/i.test(e.name) && !e.name.startsWith(".")) walk(p, depth + 1); continue; }
      if (!/\.(sh|mjs|cjs|js|ts|py)$/.test(e.name) || /\.(test|spec)\./.test(e.name) || !UNATTENDED.test(e.name)) continue;
      const base = e.name.replace(/\.(sh|mjs|cjs|js|ts|py)$/, "");
      if (!callers.includes(p) && !callers.includes(e.name) && !new RegExp(`[/'"\\s]${base.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(\\.|['"\\s])`).test(callers) && !calledFromOtherCode(p, base)) out.push(`\`${p}\``);
    }
  };
  if (exists("scripts")) walk("scripts", 0);
  return out;
}

// ---------- GitHub: what actually ran ----------
function repoSlug() {
  const url = git("remote", "get-url", "origin");
  const m = url.match(/github\.com[/:]([^/]+)\/([^/]+?)(\.git)?\/?$/) || url.match(/\/([^/]+)\/([^/]+?)(\.git)?\/?$/);
  return m ? `${m[1]}/${m[2]}` : null;
}

function ghJson(endpoint) {
  return new Promise((resolve) => {
    execFile("gh", ["api", endpoint], {
      cwd: ROOT, timeout: 6000, maxBuffer: 50 * 1024 * 1024,
      env: { ...process.env, GH_PROMPT_DISABLED: "1", GH_NO_UPDATE_NOTIFIER: "1" },
    }, (err, out) => {
      if (err) return resolve({ error: err.code === "ENOENT" ? "gh is not installed" : err.killed ? "GitHub did not answer in time" : /HTTP 40[13]/.test(String(err.message) + out) ? "gh has no access to this" : "the gh call failed" });
      try { resolve({ data: JSON.parse(out) }); } catch { resolve({ error: "GitHub's answer could not be read" }); }
    });
  });
}

async function live() {
  if (!LIVE) return { skipped: true };
  const slug = repoSlug();
  if (!slug) return { error: "no GitHub remote" };
  const r = `repos/${slug}`;
  await new Promise((resolve) => execFile("git", ["fetch", "-q", "--prune", "origin", "+refs/heads/*:refs/remotes/origin/*"], { cwd: ROOT, timeout: 10000 }, () => resolve()));
  const [pulls, runs, wfState, deps, open] = await Promise.all([
    ghJson(`${r}/pulls?state=closed&sort=updated&direction=desc&per_page=100`),
    ghJson(`${r}/actions/runs?per_page=100&exclude_pull_requests=true`),
    ghJson(`${r}/actions/workflows?per_page=100`),
    ghJson(`${r}/deployments?per_page=1`),
    ghJson(`${r}/pulls?state=open&sort=updated&direction=desc&per_page=100`),
  ]);
  if (pulls.error && runs.error && wfState.error) return { error: pulls.error };
  const out = { slug, at: new Date().toISOString().slice(0, 16).replace("T", " ") + " UTC" };
  if (open.data) out.open = open.data.map((p) => ({ n: p.number, title: p.title, draft: !!p.draft, branch: p.head && p.head.ref, fork: !!(p.head && p.head.repo && p.base && p.base.repo && p.head.repo.full_name !== p.base.repo.full_name), date: (p.updated_at || "").slice(0, 10) }));
  else out.openError = open.error;
  if (pulls.data) out.closedByBranch = new Map(pulls.data.filter((p) => p.head && p.head.ref).map((p) => [p.head.ref, { n: p.number, merged: !!p.merged_at }]).reverse());
  if (pulls.data) out.merged = pulls.data.filter((p) => p.merged_at).sort((a, b) => b.merged_at.localeCompare(a.merged_at)).slice(0, 5)
    .map((p) => ({ n: p.number, title: p.title.length > 90 ? p.title.slice(0, 87) + "..." : p.title, date: p.merged_at.slice(0, 10), branch: p.head && p.head.ref }));
  else out.mergedError = pulls.error;
  if (runs.data) {
    const last = new Map();
    for (const run of runs.data.workflow_runs || []) {
      const f = (run.path || "").replace(/^\.github\/workflows\//, "").replace(/@.*$/, "");
      if (!last.has(f)) last.set(f, { date: run.created_at.slice(0, 10), event: run.event, result: run.conclusion || run.status });
    }
    out.lastRun = last;
    const dep = (runs.data.workflow_runs || []).find((x) => x.event === "deployment_status");
    if (dep) out.lastDeployEvent = dep.created_at.slice(0, 10);
  } else out.runsError = runs.error;
  if (out.lastRun && wfState.data) {
    const missing = (wfState.data.workflows || []).map((w) => w.path.replace(/^\.github\/workflows\//, "")).filter((f) => !out.lastRun.has(f)).slice(0, 12);
    const extra = await Promise.all(missing.map((f) => ghJson(`${r}/actions/workflows/${encodeURIComponent(f)}/runs?per_page=1`)));
    missing.forEach((f, i) => {
      const run = extra[i].data && extra[i].data.workflow_runs && extra[i].data.workflow_runs[0];
      out.lastRun.set(f, run ? { date: run.created_at.slice(0, 10), event: run.event, result: run.conclusion || run.status } : { never: true });
    });
  }
  if (wfState.data) out.state = new Map((wfState.data.workflows || []).map((w) => [w.path.replace(/^\.github\/workflows\//, ""), w.state]));
  if (deps.data && deps.data[0]) out.deploy = { env: deps.data[0].environment, date: deps.data[0].created_at.slice(0, 10), sha: (deps.data[0].sha || "").slice(0, 7) };
  return out;
}

// ---------- notes that make claims about how the repo runs ----------
const RUN_TOPIC = /\b(cron|schedul\w*|daily|weekly|hourly|nightly|auto-?merg\w*|merg(e|es|ed|ing)\b|deploy\w*|price[- ]?sync|sync:prices|pipeline|workflow|github action)/i;
function lastChanged() {
  const map = new Map();
  try {
    const log = execFileSync("git", ["log", "-n", "3000", "--format=@%cs", "--name-only", "--", "*.md"], { cwd: ROOT, encoding: "utf8", timeout: 8000, maxBuffer: 64 * 1024 * 1024, stdio: ["ignore", "pipe", "ignore"] });
    let date = "";
    for (const line of log.split("\n")) {
      if (line.startsWith("@")) date = line.slice(1);
      else if (line && !map.has(line)) map.set(line, date);
    }
  } catch { /* dates shown as unknown */ }
  return map;
}
function notesIndex(dc) {
  const flagged = new Map();
  for (const c of [...dc.conflicts, ...(dc.histConflicts || [])]) { const f = c.at.replace(/:\d+$/, ""); flagged.set(f, (flagged.get(f) || 0) + 1); }
  const dates = lastChanged();
  const rows = [];
  for (const f of docFiles()) {
    const t = read(f);
    if (!t || t.length > 300_000) continue;
    const n = t.split(/\r?\n/).filter((l) => RUN_TOPIC.test(l)).length;
    if (!n) continue;
    rows.push({ f, n, flagged: flagged.get(f) || 0, date: dates.get(f) || "uncommitted or unknown", hist: HISTORICAL.test(f) });
  }
  rows.sort((a, b) => (b.flagged > 0) - (a.flagged > 0) || String(b.date).localeCompare(String(a.date)));
  return rows;
}

// ---------- instruction files ----------
// CLAUDE.md, AGENTS.md and Claude settings in the repo (and, on Nick's own machine, the
// global ~/.claude ones). Lines about pushing to main, auto-merge, merging PRs and
// deploying to production are sorted into "allows" and "forbids"; a topic with both is a
// possible clash worth one look.
const RULE_TOPICS = [
  ["pushing to main", /\bpush\w*\b[^.]{0,40}\b(main|master)\b|\b(commit|push)\w* directly to (main|master)\b|Bash\(git push/i],
  ["auto-merge", /\bauto-?merg\w*|--auto\b/i],
  ["merging PRs", /\bgh pr merge\b|\bmerg(e|es|ing) (the |a |your |this |its |their )?(pr|prs|pull requests?)\b|Bash\(gh pr merge/i],
  ["deploying to production", /\bdeploy\w* to (prod|production)\b|vercel (--prod|deploy)|Bash\(vercel/i],
];
// A line "allows" only when it reads as permission or an instruction to do it; plain
// descriptions ("CI runs on push to main") are neither.
const ALLOWS = /^\s*(?:[-*]|\d+[.)])?\s*(?:\*\*)?(?:run|push|merge|deploy|use|commit|enable|turn on)\b|\b(you may|you can|is allowed|are allowed|ok to|okay to|feel free|go ahead and)\b|auto-?merge (is |stays )?(on|enabled|allowed)/i;
const FORBIDS = /\b(never|don'?t|do not|must not|mustn'?t|no|not|forbidden|prohibited|blocked|rejected|deny|requires? (explicit |the owner'?s? |nick'?s? )?(approval|yes)|only (the )?(owner|nick|a human|human))\b|\b(owner|nick|human|a human) (merges|deploys|pushes)\b/i;
function instructionFiles() {
  const files = [];
  for (const f of git("ls-files", "-z", "--", "*CLAUDE.md", "*AGENTS.md").split("\0")) if (f && !/node_modules\//.test(f)) files.push({ label: f, text: read(f), archived: /(^|\/)\.?(archive|archived|deprecated|old)[^/]*\//i.test(f) });
  for (const f of [".claude/settings.json", ".claude/settings.local.json"]) if (exists(f)) files.push({ label: f, text: read(f), json: true });
  if (!files.some((x) => x.label === "CLAUDE.md") && exists("CLAUDE.md")) files.push({ label: "CLAUDE.md", text: read("CLAUDE.md") });
  const home = process.env.HOME || "";
  const cloud = process.env.CLAUDE_CODE_REMOTE === "true";
  const global = [];
  for (const g of ["CLAUDE.md", "settings.json"]) {
    const p = path.join(home, ".claude", g);
    if (cloud) { global.push({ label: `~/.claude/${g}`, status: "not visible here (cloud session); check it on the Mac" }); continue; }
    let text = null;
    try { text = fs.readFileSync(p, "utf8"); } catch { /* absent */ }
    global.push({ label: `~/.claude/${g}`, status: text == null ? "not present on this machine" : "read" });
    if (text != null) files.push({ label: `~/.claude/${g}`, text, json: g.endsWith(".json") });
  }
  const rules = [];
  for (const f of files) {
    if (!f.text || f.archived) continue;
    let lines = f.text.split(/\r?\n/).map((l, i) => ({ l, i }));
    if (f.json) {
      // Only permission rules and hook commands carry rules in a settings file.
      let s = null; try { s = JSON.parse(f.text); } catch { /* unreadable */ }
      const perm = (s && s.permissions) || {};
      lines = [...(perm.allow || []).map((l) => ({ l, kind: "allow" })), ...(perm.deny || []).map((l) => ({ l, kind: "deny" })), ...(perm.ask || []).map((l) => ({ l, kind: "ask" }))];
    }
    let fence = false;
    for (const { l, i, kind } of lines) {
      if (!f.json && /^\s*```/.test(l)) { fence = !fence; continue; }
      if (fence || /scripts\/current-state\//.test(l)) continue;
      for (const [topic, re] of RULE_TOPICS) {
        if (!re.test(l)) continue;
        const forbids = kind ? kind !== "allow" : FORBIDS.test(l);
        if (!kind && !forbids && !ALLOWS.test(l)) continue;
        const snip = l.replace(/\s+/g, " ").replace(/`/g, "'").trim();
        rules.push({ topic, forbids, at: i == null ? `${f.label} (permissions.${kind})` : `${f.label}:${i + 1}`, text: snip.length > 140 ? snip.slice(0, 137) + "..." : snip });
      }
    }
  }
  const clashes = [];
  for (const [topic] of RULE_TOPICS) {
    const on = rules.filter((r) => r.topic === topic);
    const allow = on.filter((r) => !r.forbids), deny = on.filter((r) => r.forbids);
    if (allow.length && deny.length) clashes.push({ topic, allow: allow.slice(0, 3), deny: deny.slice(0, 3), more: allow.length + deny.length - Math.min(3, allow.length) - Math.min(3, deny.length) });
  }
  return { files: files.map((f) => f.label + (f.archived ? " (archived, not checked)" : "")), global, clashes, ruleCount: rules.length };
}

// ---------- Vercel, read from Vercel itself ----------
// Uses the Vercel CLI when it is installed, signed in and the checkout is linked
// (.vercel/project.json). Reads names only: never environment variable values.
function vercelCli(apiPath) {
  return new Promise((resolve) => {
    execFile("vercel", ["api", apiPath], { cwd: ROOT, timeout: 8000, maxBuffer: 20 * 1024 * 1024, env: { ...process.env, CI: "1", NO_COLOR: "1" } }, (err, out) => {
      if (err) return resolve({ error: err.code === "ENOENT" ? "the Vercel CLI is not installed" : err.killed ? "Vercel did not answer in time" : "the Vercel CLI call failed (not signed in, or no access)" });
      try { resolve({ data: JSON.parse(out) }); } catch { resolve({ error: "Vercel's answer could not be read" }); }
    });
  });
}
async function vercelLive() {
  if (!LIVE) return { skipped: true };
  if (!exists("vercel.json") && !exists(".vercel")) return { none: true };
  const link = readJson(".vercel/project.json");
  if (!link || !link.projectId) return { error: "this checkout isn't linked to a Vercel project (no .vercel/project.json)" };
  const q = link.orgId ? `?teamId=${encodeURIComponent(link.orgId)}` : "";
  const id = encodeURIComponent(link.projectId);
  const [proj, doms, envs] = await Promise.all([
    vercelCli(`/v9/projects/${id}${q}`),
    vercelCli(`/v9/projects/${id}/domains${q}`),
    vercelCli(`/v10/projects/${id}/env${q}`),
  ]);
  if (proj.error) return { error: proj.error };
  const p = proj.data || {};
  const crons = p.crons && Array.isArray(p.crons.definitions) ? p.crons.definitions.map((c) => ({ path: c.path, schedule: c.schedule })) : null;
  return {
    at: new Date().toISOString().slice(0, 16).replace("T", " ") + " UTC",
    name: p.name, framework: p.framework || null, buildCommand: p.buildCommand || null,
    productionBranch: p.link && p.link.productionBranch ? p.link.productionBranch : null,
    cronsEnabled: p.crons ? !!p.crons.enabledAt && !p.crons.disabledAt : null, crons,
    domains: doms.data && Array.isArray(doms.data.domains) ? doms.data.domains.map((d) => d.name) : null,
    envNames: envs.data && Array.isArray(envs.data.envs) ? [...new Set(envs.data.envs.map((e) => `${e.key} (${[].concat(e.target || []).join("/") || "?"})`))].sort() : null,
  };
}

// ---------- in progress ----------
// Open PRs, plus branches (on GitHub or only in this checkout) with commits that are
// not on the default branch and no open PR. Uses local git refs, refreshed by the
// fetch in live().
function inProgress(lv) {
  const head = git("symbolic-ref", "--short", "-q", "refs/remotes/origin/HEAD") || "origin/main";
  const base = git("rev-parse", "--verify", "--quiet", head) ? head : "";
  if (!base) return { error: "no origin default branch in this checkout" };
  const baseName = head.replace(/^origin\//, "");
  const notMerged = new Set(git("branch", "-a", "--no-merged", base, "--format=%(refname)").split("\n").filter(Boolean));
  const remote = new Set();
  const rows = [];
  for (const line of git("for-each-ref", "--format=%(refname)\t%(committerdate:short)\t%(subject)", "refs/remotes/origin", "refs/heads").split("\n")) {
    const [ref, date, ...s] = line.split("\t");
    if (!ref || !notMerged.has(ref)) continue;
    const isRemote = ref.startsWith("refs/remotes/origin/");
    const name = ref.replace(/^refs\/remotes\/origin\/|^refs\/heads\//, "");
    if (name === "HEAD" || name === baseName) continue;
    if (isRemote) remote.add(name);
    rows.push({ name, date, subject: s.join("\t"), isRemote });
  }
  const openBranches = new Set((lv && lv.open ? lv.open : []).map((p) => p.branch));
  const seen = new Set();
  const branches = [];
  for (const r of rows.sort((a, b) => (b.isRemote - a.isRemote))) {
    if (seen.has(r.name) || openBranches.has(r.name)) continue;
    seen.add(r.name);
    const closed = lv && lv.closedByBranch ? lv.closedByBranch.get(r.name) : null;
    branches.push({ ...r, localOnly: !r.isRemote, closed });
  }
  branches.sort((a, b) => b.date.localeCompare(a.date));
  const open = lv && lv.open ? [...lv.open].sort((a, b) => b.date.localeCompare(a.date)) : null;
  return { base: baseName, open, openError: lv && lv.openError, branches };
}

// ---------- build ----------
function build(lv, vl) {
  const g = gitInfo();
  const wfs = workflows();
  const v = vercel();
  const ps = pkgScripts();
  const ct = content();
  const pf = priceFiles(g);
  const ch = claudeHooks();
  const gh = gitHooks();
  const sm = scriptMergers();
  const repo = repoName();
  const stamp = `${repo}@${g.short || "unknown"} ${NOW}`;

  const scheduled = wfs.filter((w) => w.crons.length || w.triggers.includes("schedule"));
  const wfMerge = wfs.flatMap((w) => w.mergeLines);
  const vCrons = v && v.crons ? v.crons : [];
  const dc = docClaims(wfs, vCrons, wfMerge);
  const ut = untriggered(wfs, v);
  const disabled = lv && lv.state ? [...lv.state].filter(([, st]) => st !== "active") : [];
  const missingRoutes = vCrons.filter((c) => !c.route);
  const CAP = STDOUT ? Infinity : 25;
  const capped = (arr, fmt) => {
    const lines = arr.slice(0, CAP).map(fmt);
    if (arr.length > CAP) lines.push(`- ...and ${arr.length - CAP} more (run with --stdout locally to see them all).`);
    return lines;
  };

  const L = [];
  L.push(`Stamp: ${stamp}`);
  L.push("");
  L.push(`# Current state: ${repo}`);
  L.push("");
  L.push(`<!-- GENERATED by scripts/current-state/generate.mjs. Do not edit by hand; rerun the script. -->`);
  L.push(`Generated from commit ${g.short || "unknown"}${g.commitDate ? ` (${g.commitDate})` : ""}${g.branch && g.branch !== "HEAD" ? ` on branch ${g.branch}` : ""}. Cite the stamp above in any recommendation or decision you bring to Nick.`);
  L.push("");
  L.push("Read this before older notes, handoffs or memory. It is written from the code, so it says what the repo does now. Any note that disagrees with it is out of date unless you verify otherwise in the code. It cannot see GitHub settings (rulesets, the repo's allow-auto-merge setting, repo variables), Vercel dashboard settings, or what is actually live: check those at the source before relying on them.");
  L.push("");

  L.push("## At a glance");
  L.push("");
  L.push(`- **Scheduled GitHub Actions:** ${scheduled.length ? scheduled.map((w) => `${w.file} (${w.crons.join("; ") || "schedule"})`).join(", ") : "none"}`);
  L.push(`- **Vercel crons:** ${vCrons.length ? vCrons.map((c) => `${c.path} \`${c.schedule}\`${c.route ? "" : " (no route file found)"}`).join(", ") : "none"}`);
  L.push(`- **Auto-merge in workflows:** ${wfMerge.length ? `yes, at ${wfMerge.join(", ")}` : "none found (no `gh pr merge`, auto-merge action or merge API call in any workflow)"}`);
  L.push(`- **Scripts that merge PRs when someone runs them:** ${sm.length ? sm.join(", ") : "none found"}`);
  L.push(`- **Guides and content files:** ${ct.length ? ct.map((r) => `${r.dir} ${r.n}${r.drafts ? ` (${r.drafts} marked draft)` : ""}`).join(", ") : "no src/content or content folder"}`);
  L.push(`- **Deploy target:** ${v ? "Vercel (vercel.json present)" : exists("netlify.toml") ? "Netlify" : exists("wrangler.toml") ? "Cloudflare" : "not visible in the repo"}`);
  L.push(`- **Recorded decisions:** ${exists("DECISIONS.md") ? "DECISIONS.md (check it before asking Nick how this repo should work)" : "no DECISIONS.md"}`);
  L.push("");

  L.push("## Unclear");
  L.push("");
  L.push("Where the code, GitHub and the notes don't agree, or nothing shows how something runs. Each item lists both sides and picks neither: a recommendation that rests on one of these asks Nick that one question first, then records the answer in DECISIONS.md.");
  L.push("");
  let unclearCount = 0;
  if (dc.conflicts.length) {
    L.push("**Notes that disagree with the code** (the note may be stale, or the code may have drifted from what was intended):");
    L.push("");
    L.push(...capped(dc.conflicts, (c) => `- \`${c.at}\` says: "${c.doc}" Code: ${c.code}.`));
    L.push("");
    unclearCount += dc.conflicts.length;
  }
  if (dc.historical.length) {
    L.push("**Dated handoffs and logs that describe things the code no longer has** (history, not current guidance; don't act on them without checking the code):");
    L.push("");
    L.push(...capped(dc.historical, ([f, n]) => `- \`${f}\`: ${n} mention${n === 1 ? "" : "s"}`));
    L.push("");
    unclearCount += dc.historical.length;
  }
  if (ut.length) {
    L.push("**Scripts that nothing in the repo runs** (no workflow, npm script, Vercel cron or hook calls them, so they run only by hand, from somewhere outside the repo, or not at all):");
    L.push("");
    L.push(...capped(ut, (u) => `- ${u}`));
    L.push("");
    unclearCount += ut.length;
  }
  if (missingRoutes.length) {
    L.push("**Vercel crons with no route file found:** " + missingRoutes.map((c) => `\`${c.path}\``).join(", "));
    L.push("");
    unclearCount += missingRoutes.length;
  }
  const inst = instructionFiles();
  if (inst.clashes.length) {
    L.push("**Instruction files that may contradict each other** (CLAUDE.md, AGENTS.md, Claude settings; one allows what another forbids, or seems to. Read both lines before relying on either):");
    L.push("");
    for (const c of inst.clashes) {
      L.push(`- ${c.topic}: allows at ${c.allow.map((r) => `\`${r.at}\` ("${r.text}")`).join("; ")}. Forbids at ${c.deny.map((r) => `\`${r.at}\` ("${r.text}")`).join("; ")}.${c.more > 0 ? ` (${c.more} more lines on this.)` : ""}`);
    }
    L.push("");
    unclearCount += inst.clashes.length;
  }
  L.push("<!-- live:start -->");
  if (disabled.length) {
    L.push(`**Workflows GitHub shows as not active** (the file is in the repo, but GitHub won't run it; checked ${lv.at}): ` + disabled.map(([f, st]) => `\`${f}\` (${st})`).join(", "));
    L.push("");
  }
  L.push("<!-- live:end -->");
  unclearCount += disabled.length;
  if (!unclearCount) { L.push("Nothing found."); L.push(""); }

  const ip = inProgress(lv);
  const short = (s) => { const c = String(s || "").replace(/\s+/g, " ").replace(/\|/g, "/").trim(); return c.length > 90 ? c.slice(0, 87) + "..." : c; };
  L.push("<!-- live:start -->");
  L.push(`## In progress${lv && lv.at ? ` (from GitHub and git, ${lv.at})` : ""}`);
  L.push("");
  L.push("Half-done work. Before starting something new, look here: if a PR or branch already covers it, resume it there instead of starting over. New work starts on its own branch with a draft PR opened right away.");
  L.push("");
  if (ip.error) L.push(`Not available: ${ip.error}.`);
  else {
    if (ip.open) {
      L.push(`**Open PRs (${ip.open.length}):**${ip.open.length ? "" : " none"}`);
      L.push(...capped(ip.open, (p) => `- #${p.n}${p.draft ? " (draft)" : ""} ${short(p.title)}; branch \`${p.branch}\`${p.fork ? " (from a fork)" : ""}; updated ${p.date}`));
    } else L.push(`**Open PRs:** ${lv && lv.skipped ? "not checked (--no-live)" : `not available (${ip.openError || (lv && lv.error) || "no GitHub data"})`}; check the repo's pull requests page.`);
    L.push("");
    L.push(`**Branches with commits not on ${ip.base} and no open PR (${ip.branches.length}):**${ip.branches.length ? "" : " none"}`);
    L.push(...capped(ip.branches, (b) => `- \`${b.name}\`${b.localOnly ? " (only in this checkout, not pushed)" : ""}: last commit ${b.date}, "${short(b.subject)}"${b.closed ? `; PR #${b.closed.n} was ${b.closed.merged ? "merged (likely a squash-merge leftover)" : "closed without merging"}` : ""}`));
  }
  L.push("");
  L.push("<!-- live:end -->");

  L.push("<!-- live:start -->");
  L.push(`## What actually ran${lv && lv.at ? ` (from GitHub, ${lv.at})` : ""}`);
  L.push("");
  if (!lv || lv.skipped) L.push("Not checked in this run (--no-live). Check the repo's Actions tab and Vercel's deployments page, and say when you checked.");
  else if (lv.error) L.push(`Not available here: ${lv.error}. Check the repo's Actions tab and Vercel's deployments page, and say when you checked.`);
  else {
    L.push("This is what happened, which outranks what the config suggests. It is a snapshot: rerun the script for a fresh one.");
    L.push("");
    if (lv.merged) {
      L.push(`- **Last merged PRs:**${lv.merged.length ? "" : " none in the last 40 closed"}`);
      for (const m of lv.merged) L.push(`  - #${m.n} ${m.title.replace(/\|/g, "/")} (merged ${m.date})`);
    } else L.push(`- **Last merged PRs:** not available (${lv.mergedError})`);
    if (lv.deploy) L.push(`- **Last GitHub deployment record:** ${lv.deploy.env}, ${lv.deploy.date}, commit ${lv.deploy.sha}`);
    else if (lv.lastDeployEvent) L.push(`- **Last deploy GitHub saw:** a deployment_status event on ${lv.lastDeployEvent} (from workflow runs; the deployment records themselves aren't readable here)`);
    else L.push("- **Last deploy:** not visible from here; check Vercel's deployments page.");
    if (lv.lastRun) {
      L.push("- **Latest run of each workflow:**");
      for (const w of wfs) {
        const r = lv.lastRun.get(w.file);
        const st = lv.state && lv.state.get(w.file);
        L.push(`  - \`${w.file}\`: ${!r ? "not checked" : r.never ? "never run" : `${r.date}, ${r.event}, ${r.result}`}${st && st !== "active" ? ` (GitHub: ${st})` : ""}`);
      }
    } else L.push(`- **Workflow runs:** not available (${lv.runsError})`);
  }
  L.push("");
  L.push("<!-- live:end -->");

  L.push("## GitHub Actions workflows");
  L.push("");
  if (!wfs.length) L.push("None.");
  else {
    L.push("| Workflow | Triggers | Schedule | Merges PRs? |");
    L.push("|---|---|---|---|");
    for (const w of wfs) {
      L.push(`| \`${w.file}\` (${w.name.replace(/\|/g, "/")}) | ${w.triggers.join(", ") || "?"}${w.guard ? "; gated by ROBOTS_ENABLED repo variable" : ""} | ${w.crons.length ? w.crons.map((c) => `\`${c}\``).join(", ") : "none"} | ${w.mergeLines.length ? "yes" : "no"} |`);
    }
    const noted = wfs.filter((w) => w.notes.length);
    if (noted.length) {
      L.push("");
      L.push("Comments in the trigger blocks:");
      for (const w of noted) for (const n of w.notes) L.push(`- \`${w.file}\`: ${n}`);
    }
  }
  L.push("");

  L.push("## Vercel");
  L.push("");
  if (!v) L.push("No vercel.json.");
  else if (v.error) L.push(v.error);
  else {
    L.push(`- Crons: ${vCrons.length ? "" : "none"}`);
    for (const c of vCrons) L.push(`  - \`${c.path}\` on \`${c.schedule}\`, route file: ${c.route ? `\`${c.route}\`` : "not found"}`);
    if (v.deploymentEnabled) L.push(`- Branch deploys (git.deploymentEnabled): ${Object.entries(v.deploymentEnabled).map(([k, on]) => `${k} ${on ? "on" : "off"}`).join(", ")}`);
    if (v.ignoreCommand) L.push(`- ignoreCommand: \`${v.ignoreCommand}\``);
  }
  L.push("");

  L.push("## Key package.json scripts");
  L.push("");
  if (!ps.total) L.push("No package.json scripts.");
  else {
    L.push(`${ps.key.length} of ${ps.total} scripts match price, sync, index, deploy, audit, validate or gate:`);
    L.push("");
    for (const [k, c] of ps.key) L.push(`- \`${k}\`: \`${c.replace(/`/g, "'")}\``);
  }
  L.push("");

  L.push("## Price data files");
  L.push("");
  if (!pf.length) L.push("No amazon-prices*.json files.");
  for (const p of pf) L.push(`- \`${p.path}\`: last commit ${p.last || (g.shallow ? "unknown (shallow clone)" : "none")}`);
  L.push("");

  L.push("## Hooks");
  L.push("");
  L.push(`- Claude Code hooks: ${ch.length ? "" : "none"}`);
  for (const h of ch) L.push(`  - ${h.replace(/\|/g, "/")}`);
  L.push(`- Git hook folders: ${gh.dirs.length ? gh.dirs.join("; ") : "none"}`);
  L.push("");

  L.push("## Outside this repo, unverified");
  L.push("");
  L.push("The code can't show these. Treat each as unverified until Nick confirms it or you check it at the source; then record it in DECISIONS.md with the date and where it was checked.");
  L.push("");
  L.push("- GitHub repo settings: branch protection or rulesets, whether the repo allows auto-merge, Actions permissions.");
  const vars = [...new Set(wfs.flatMap((w) => w.vars))].sort();
  const secrets = [...new Set(wfs.flatMap((w) => w.secrets))].sort();
  if (vars.length) L.push(`- Values of repo variables the workflows read: ${vars.map((x) => `\`${x}\``).join(", ")}.`);
  if (secrets.length) L.push(`- Whether these secrets are set and current: ${secrets.map((x) => `\`${x}\``).join(", ")}.`);
  if (v) L.push(`- Vercel project settings: production branch, environment variables, and whether ${vCrons.length ? "the crons above actually fire" : "anything is scheduled in the dashboard"}.`);
  L.push("- What is live on the site right now.");
  if (dc.outside.length) {
    L.push("");
    L.push("Notes in this repo that refer to things outside it:");
    L.push("");
    L.push(...capped(dc.outside, (o) => `- \`${o.at}\`: "${o.doc}"`));
  }
  if (dc.outsideHist) {
    L.push("");
    L.push(`Dated handoffs and logs mention such things ${dc.outsideHist} more times; treat those as history.`);
  }
  L.push("");

  // Notes index
  const notes = notesIndex(dc);
  L.push("## Notes that describe how this repo runs");
  L.push("");
  L.push("Every markdown note (CLAUDE.md, AGENTS.md, READMEs, docs, .claude notes) that mentions schedules, merging, deploys, price sync or pipelines, with when it last changed. This report wins over all of them: a note that disagrees with it is stale unless the code says otherwise. Flagged lines are listed under Unclear.");
  L.push("");
  if (!notes.length) L.push("None found.");
  else L.push(...capped(notes, (n) => `- \`${n.f}\`: last changed ${n.date}; ${n.n} line${n.n === 1 ? "" : "s"} on these topics${n.flagged ? `; **${n.flagged} disagree${n.flagged === 1 ? "s" : ""} with the code**` : ""}${n.hist ? " (dated history)" : ""}`));
  L.push("");

  // Instruction files
  L.push("## Instruction files");
  L.push("");
  L.push(`- In this repo: ${inst.files.length ? inst.files.map((f) => `\`${f}\``).join(", ") : "none"}.`);
  for (const gl of inst.global) L.push(`- \`${gl.label}\`: ${gl.status}.`);
  L.push(`- Possible clashes between them on pushing to main, auto-merge, merging PRs or deploying: ${inst.clashes.length ? `${inst.clashes.length}, listed under Unclear` : "none found"}. Clashes with the code are under "Notes that disagree with the code".`);
  L.push("");

  // Vercel external
  L.push("<!-- live:start -->");
  L.push(`## External: Vercel${vl && vl.at ? ` (read from Vercel, ${vl.at})` : ""}`);
  L.push("");
  if (!vl || vl.skipped) L.push("Not checked in this run (--no-live). Unverified: read the project via the Vercel connector or dashboard before relying on any Vercel setting.");
  else if (vl.none) L.push("No vercel.json or .vercel folder; this repo may not deploy on Vercel.");
  else if (vl.error) L.push(`Unverified: ${vl.error}. Read the project's build command, crons, domains and environment variable names via the Vercel connector or dashboard before relying on them, and say when you read them.`);
  else {
    L.push(`- Project: ${vl.name || "?"}; framework ${vl.framework || "default"}; build command ${vl.buildCommand ? `\`${vl.buildCommand}\`` : "default"}${vl.productionBranch ? `; production branch ${vl.productionBranch}` : ""}.`);
    const vjson = vCrons.map((c) => `${c.path} ${c.schedule}`).sort();
    const vapi = vl.crons ? vl.crons.map((c) => `${c.path} ${c.schedule}`).sort() : null;
    L.push(`- Crons Vercel has: ${vapi ? (vapi.length ? vapi.join(", ") : "none") : "not reported"}${vl.cronsEnabled === false ? " (crons disabled for the project)" : ""}.`);
    if (vapi && vapi.join() !== vjson.join()) L.push(`- **Differs from vercel.json** (${vjson.length ? vjson.join(", ") : "no crons"}): the deployed project and the repo disagree; ask Nick which is meant.`);
    L.push(`- Domains: ${vl.domains ? vl.domains.join(", ") || "none" : "not reported"}.`);
    L.push(`- Environment variable names (values not read): ${vl.envNames ? vl.envNames.join(", ") || "none" : "not reported"}.`);
  }
  L.push("");
  L.push("<!-- live:end -->");

  return { text: L.join("\n"), stamp, repo, g, scheduled, vCrons, wfMerge, sm, ct, wfs, unclearCount, dc, ut, disabled, ip, inst, notes, vl };
}

// The parts that change without a code change (the date, GitHub run data) are left
// out when --check compares the committed file with the code.
function body(text) {
  return text.replace(/<!-- live:start -->[\s\S]*?<!-- live:end -->/g, "").split("\n").filter((l) => !/^Stamp: /.test(l)).join("\n");
}

try {
  const [lvData, vlData] = await Promise.all([live(), vercelLive()]);
  const r = build(lvData, vlData);
  if (STDOUT) { process.stdout.write(r.text + "\n"); process.exit(0); }
  if (CHECK) {
    const cur = read("CURRENT-STATE.md");
    if (cur && body(cur).trim() === body(r.text).trim()) { console.log("CURRENT-STATE.md matches the code."); process.exit(0); }
    console.log("CURRENT-STATE.md is out of date. Run: node scripts/current-state/generate.mjs");
    process.exit(1);
  }
  if (HOOK) {
    const out = ".claude/current-state.local.md";
    // A SessionStart hook gets the session id on stdin; the gate's own message passes it as --session.
    let session = SESSION_ARG;
    if (!session && !process.stdin.isTTY) {
      try { session = (JSON.parse(fs.readFileSync(0, "utf8") || "{}").session_id) || ""; } catch { /* no hook input */ }
    }
    try {
      fs.mkdirSync(path.join(ROOT, ".claude"), { recursive: true });
      fs.writeFileSync(path.join(ROOT, out), r.text + "\n");
      fs.writeFileSync(path.join(ROOT, STAMP_FILE), JSON.stringify({ stamp: r.stamp, repo: r.repo, sha: r.g.sha, session, at: new Date().toISOString() }, null, 2) + "\n");
    } catch { /* read-only checkout: summary below still prints */ }
    const lines = [];
    lines.push(`[current-state] Stamp: ${r.stamp}. Cite this stamp in every recommendation or decision you bring to Nick.`);
    lines.push(`[current-state] Regenerated from the code at commit ${r.g.short || "unknown"}. Full report: ${out}. It outranks older notes, handoffs and memory; anything those say that it contradicts is stale.`);
    lines.push(`[current-state] Scheduled GitHub Actions: ${r.scheduled.length ? r.scheduled.map((w) => `${w.file} (${w.crons.join("; ") || "schedule"})`).join(", ") : "none"}. Vercel crons: ${r.vCrons.length ? r.vCrons.map((c) => `${c.path} ${c.schedule}`).join(", ") : "none"}.`);
    lines.push(`[current-state] Auto-merge in workflows: ${r.wfMerge.length ? r.wfMerge.join(", ") : "none"}. Scripts that merge PRs when run: ${r.sm.length ? r.sm.join(", ") : "none"}.`);
    lines.push(`[current-state] Content files: ${r.ct.length ? r.ct.map((c) => `${c.dir} ${c.n}`).join(", ") : "none"}.`);
    lines.push(`[current-state] Unclear items: ${r.unclearCount}; see the Unclear section of the full report (docs that disagree with the code ${r.dc.conflicts.length}, dated handoffs or logs that do ${r.dc.historical.length}, scripts nothing runs ${r.ut.length}, workflows GitHub has disabled ${r.disabled.length}, instruction-file clashes ${r.inst.clashes.length}). Don't guess on these: ask Nick the one question a recommendation depends on.`);
    if (!r.ip.error) {
      const o = r.ip.open;
      lines.push(`[current-state] In progress: ${o ? `${o.length} open PR${o.length === 1 ? "" : "s"} (${o.filter((p) => p.draft).length} draft)` : "open PRs not available"}, ${r.ip.branches.length} branch${r.ip.branches.length === 1 ? "" : "es"} with unmerged commits and no open PR${r.ip.branches.some((b) => b.localOnly) ? ` (${r.ip.branches.filter((b) => b.localOnly).length} only in this checkout)` : ""}. Before starting new work, check the In progress section and resume matching work instead of restarting; new work starts on its own branch with a draft PR opened right away.`);
    }
    lines.push(`[current-state] Notes about schedules, merging, deploys or pipelines: ${r.notes.length} (${r.notes.filter((n) => n.flagged).length} disagree with the code). This report wins over every note. Instruction-file clashes: ${r.inst.clashes.length}.${r.inst.global.some((x) => /cloud/.test(x.status)) ? " Global ~/.claude files are not visible in a cloud session." : ""}`);
    lines.push(`[current-state] Vercel: ${!r.vl || r.vl.skipped ? "not checked" : r.vl.none ? "no Vercel config" : r.vl.error ? "unverified; read the project via the Vercel connector before relying on a Vercel setting" : `read from Vercel at ${r.vl.at}`}.`);
    lines.push(`[current-state] ${exists("DECISIONS.md") ? "Check DECISIONS.md before asking Nick anything. If a new answer from Nick conflicts with a recorded one, show the old one with its date and ask which stands. If Nick doesn't know, take the safest reversible option, mark it provisional there and say so." : "No DECISIONS.md in this repo."}`);
    const glog = read(".claude/guardrail-log.local.md");
    if (glog) {
      const since = new Date(Date.now() - 30 * 864e5).toISOString().slice(0, 10);
      const n = glog.split("\n").filter((l) => /^- \d{4}-\d{2}-\d{2}/.test(l) && l.slice(2, 12) >= since).length;
      if (n) lines.push(`[current-state] The push/merge/deploy gate blocked ${n} time${n === 1 ? "" : "s"} in the last 30 days (.claude/guardrail-log.local.md).`);
    }
    if (r.g.originMain && r.g.sha && r.g.originMain !== r.g.sha) lines.push("[current-state] HEAD differs from origin/main as last fetched; run git fetch and regenerate if you are judging main.");
    lines.push("[current-state] It cannot see GitHub or Vercel settings or what is live; check those at the source and say where and when you checked.");
    process.stdout.write(lines.join("\n") + "\n");
    process.exit(0);
  }
  fs.writeFileSync(path.join(ROOT, "CURRENT-STATE.md"), r.text + "\n");
  console.log(`Wrote ${rel(path.join(ROOT, "CURRENT-STATE.md"))} from commit ${r.g.short}.`);
} catch (e) {
  if (HOOK) {
    try {
      fs.mkdirSync(path.join(ROOT, ".claude"), { recursive: true });
      fs.writeFileSync(path.join(ROOT, STAMP_FILE), JSON.stringify({ degraded: true, error: String(e && e.message ? e.message : e), session: SESSION_ARG, at: new Date().toISOString() }, null, 2) + "\n");
    } catch { /* ignore */ }
    console.log(`[current-state] The generator failed (${e && e.message ? e.message : e}). Treat CURRENT-STATE.md and older notes as unverified; read .github/workflows, vercel.json and package.json directly.`);
    process.exit(0);
  }
  throw e;
}
