#!/usr/bin/env node
// Current-state gate: a Claude Code PreToolUse hook.
//
// It stops two things until this session has fresh facts from
// scripts/current-state/generate.mjs (its stamp file, .claude/current-state.stamp):
//
//   1. The first file write of the session (Edit, Write, MultiEdit, NotebookEdit, and
//      Bash commands that plainly write files: redirects, tee, sed -i, cp, mv, rm, ...).
//      It passes once the stamp is from this session and matches HEAD; after that,
//      writes run freely for the rest of the session.
//   2. Every push, merge or deploy (git push, gh pr merge, the GitHub merge API,
//      vercel deploy/--prod/promote, and npm scripts named deploy, rollback, promote,
//      release or ship). Each one needs a stamp from this session that matches HEAD
//      right now, so after a commit you regenerate before pushing.
//
// Anything else runs untouched. A block exits 2 with a message saying how to
// regenerate, and adds a dated line to .claude/guardrail-log.local.md (gitignored).
// Nick can switch the gate off by setting CURRENT_STATE_GATE=off in Claude Code's
// environment; a command can't switch it off for itself.
//
// Test: node scripts/current-state/gate.test.mjs

import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(here, "..", "..");
const STAMP = path.join(ROOT, ".claude", "current-state.stamp");
const LOG = path.join(ROOT, ".claude", "guardrail-log.local.md");
const GENERATE = "scripts/current-state/generate.mjs";

const allow = () => process.exit(0);

function head() {
  try {
    return execFileSync("git", ["rev-parse", "HEAD"], { cwd: ROOT, encoding: "utf8", timeout: 3000, stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch { return ""; }
}

function readStamp() {
  try { return JSON.parse(fs.readFileSync(STAMP, "utf8")); } catch { return null; }
}

// ---------- what counts ----------
// Split a shell command into simple commands and drop leading wrappers, so that
// "cd x && git push" is caught but `git commit -m "about git push"` mostly is not.
function segments(cmd) {
  return cmd
    .split(/&&|\|\||;|\||\n|\$\(|`|\(|\)/)
    .map((s) => s.trim().replace(/^((\w+=\S*|sudo|command|exec|time|then|do|else|nohup|env)\s+)+/, ""))
    .filter(Boolean);
}

function deployScripts() {
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8"));
    return Object.keys(pkg.scripts || {}).filter((k) => /deploy|rollback|promote|release|ship/i.test(k));
  } catch { return []; }
}

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export function isPushMergeDeploy(cmd, scripts = deployScripts()) {
  const runScript = scripts.length ? new RegExp(`^(npm\\s+run|pnpm(\\s+run)?|yarn(\\s+run)?|bun\\s+run)\\s+(${scripts.map(esc).join("|")})(\\s|$)`) : null;
  return segments(cmd).some((s) =>
    /^git(\s+(-C|-c)\s+\S+|\s+--\S+)*\s+push\b/.test(s) ||
    /^gh\s+pr\s+merge\b/.test(s) ||
    (/^gh\s+api\b/.test(s) && /\/pulls\/\d+\/merge\b/.test(s)) ||
    /^(npx\s+)?vercel\b.*(\s--prod\b|\sdeploy\b|\spromote\b|\srollback\b)/.test(s) ||
    (runScript && runScript.test(s)));
}

const OK_TARGET = /^(\/dev\/|\/tmp\/|\$TMPDIR|"?\$\{?TMPDIR)|current-state/;
export function bashWrites(cmd) {
  if (cmd.includes(GENERATE) || cmd.includes("current-state/gate")) return false;
  const redirect = [...cmd.matchAll(/(^|[^0-9&<>])>>?\s*("?[^\s;&|"]+)/g)].some((m) => !OK_TARGET.test(m[2].replace(/^"/, "")));
  if (redirect) return true;
  return segments(cmd).some((s) =>
    /^(tee|touch|cp|mv|rm|mkdir|rmdir|ln|truncate|install|patch)\b/.test(s) && !/^(tee|touch|cp|mv|rm|mkdir|ln)\b.*\s(\/tmp\/|\/dev\/)\S*\s*$/.test(s) ||
    /^(sed|perl)\b.*\s-[a-zA-Z]*i/.test(s) ||
    /^git\s+(apply|checkout\s+--|restore|stash\s+pop|am)\b/.test(s));
}

function insideRepo(file) {
  if (!file) return false;
  const abs = path.resolve(ROOT, file);
  const r = path.relative(ROOT, abs);
  return !r.startsWith("..") && !path.isAbsolute(r);
}

// ---------- decide ----------
function block(session, what, why) {
  const fix = `node ${GENERATE} --hook --session ${session || "<session id>"} < /dev/null`;
  try {
    fs.mkdirSync(path.dirname(LOG), { recursive: true });
    if (!fs.existsSync(LOG)) fs.writeFileSync(LOG, "# Guardrail log (local, gitignored)\n\nOne line per time the current-state gate blocked something.\n\n");
    fs.appendFileSync(LOG, `- ${new Date().toISOString().slice(0, 16).replace("T", " ")} UTC: blocked ${what} (${why}); session ${session || "unknown"}\n`);
  } catch { /* logging is best effort */ }
  process.stderr.write(
    `Current-state gate: blocked ${what} because ${why}.\n` +
    `Run this, read its summary, then try again:\n  ${fix}\n` +
    `If that output shows a fact you had wrong, or this block cost real time, add one dated line under "Guardrail log" in DECISIONS.md.\n`);
  process.exit(2);
}

function main() {
  if (process.env.CURRENT_STATE_GATE === "off") allow();
  let input;
  try { input = JSON.parse(fs.readFileSync(0, "utf8") || "{}"); } catch { allow(); }
  const tool = input.tool_name || "";
  const ti = input.tool_input || {};
  const session = input.session_id || "";

  let kind = null;
  if (tool === "Bash") {
    const cmd = String(ti.command || "");
    if (isPushMergeDeploy(cmd)) kind = "push";
    else if (bashWrites(cmd)) kind = "write";
  } else if (["Edit", "Write", "MultiEdit", "NotebookEdit"].includes(tool)) {
    const file = ti.file_path || ti.notebook_path || "";
    // The generated output and the generator itself stay writable, so a broken generator can be fixed.
    if (insideRepo(file) && !/(^|\/)(\.claude\/current-state|scripts\/current-state\/)|CURRENT-STATE\.md$/.test(file)) kind = "write";
  }
  if (!kind) allow();

  const st = readStamp();
  const now = head();
  const what = kind === "push" ? "this push, merge or deploy" : "the first file write of this session";
  if (!st) block(session, what, "the current-state generator has not run in this checkout");
  if (st.degraded) block(session, what, "the current-state generator failed last time it ran, so the facts are unverified (scripts/current-state/ stays editable so it can be fixed)");
  if (session && st.session !== session) block(session, what, "the current-state generator has not run in this session");

  if (kind === "write") {
    if (st.writesClear === session && session) allow();
    if (now && st.sha !== now) block(session, what, `the stamp is for commit ${String(st.sha).slice(0, 7)} but HEAD is ${now.slice(0, 7)}`);
    try { fs.writeFileSync(STAMP, JSON.stringify({ ...st, writesClear: session }, null, 2) + "\n"); } catch { /* ignore */ }
    allow();
  }
  if (now && st.sha !== now) block(session, what, `the stamp is for commit ${String(st.sha).slice(0, 7)} but HEAD is ${now.slice(0, 7)} (regenerate after committing)`);
  allow();
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
