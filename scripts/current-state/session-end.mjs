#!/usr/bin/env node
// Session-end save: a Claude Code SessionEnd hook.
//
// When a Claude Code session ends, unsaved work on this checkout's own work branch is
// committed and pushed to that branch on GitHub, so it isn't stranded on one machine.
// The next session's "In progress" list (scripts/current-state/generate.mjs) shows it.
//
// It does nothing, and says why, when:
//   - the checkout is on the default branch, main, master, production, release*,
//     gh-pages or staging, or on no branch (detached HEAD)
//   - a merge, rebase, cherry-pick or revert is half done
//   - a changed file looks like a secret (.env*, *.pem, *.key, id_rsa*, credentials,
//     secrets) or is over 10 MB
//   - GitHub says the branch is protected (checked with gh when it is installed)
//   - CURRENT_STATE_AUTOSAVE=off is set in Claude Code's environment
// It never force-pushes, never pushes anywhere but origin/<the same branch>, and never
// skips the repo's own commit hooks: if a hook rejects the commit, nothing is saved and
// the changes stay in the working tree.
//
// Why SessionEnd and not Stop: Stop runs after every reply, so it would push a work-in-
// progress commit (and start CI and preview builds) many times a session.
//
// Test: node scripts/current-state/gate.test.mjs

import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(here, "..", "..");

const git = (args, timeout = 20000) =>
  execFileSync("git", args, { cwd: ROOT, encoding: "utf8", timeout, stdio: ["ignore", "pipe", "pipe"] }).trim();
const tryGit = (args, timeout) => { try { return git(args, timeout); } catch { return ""; } };
const say = (m) => process.stdout.write(`[session-end] ${m}\n`);
const done = (m) => { if (m) say(m); process.exit(0); };

export const PROTECTED_NAME = /^(main|master|production|prod|staging|gh-pages|release([/-].*)?|HEAD)$/;
export const SECRET_PATH = /(^|\/)(\.env(\..*)?|[^/]*\.(pem|key|p12|pfx)|id_(rsa|ed25519|ecdsa)[^/]*|[^/]*credentials[^/]*|[^/]*secrets?[^/]*\.(json|ya?ml|txt|env))$/i;

function main() {
  if (process.env.CURRENT_STATE_AUTOSAVE === "off") done("CURRENT_STATE_AUTOSAVE=off; nothing saved.");
  let session = "";
  try { session = (JSON.parse(fs.readFileSync(0, "utf8") || "{}").session_id) || ""; } catch { /* no hook input */ }

  if (!tryGit(["rev-parse", "--is-inside-work-tree"])) done();
  const branch = tryGit(["symbolic-ref", "--short", "-q", "HEAD"]);
  if (!branch) done("Not on a branch (detached HEAD); nothing saved.");
  const def = tryGit(["symbolic-ref", "--short", "-q", "refs/remotes/origin/HEAD"]).replace(/^origin\//, "");
  if (branch === def || PROTECTED_NAME.test(branch)) done(`On ${branch}; work is only saved on a work branch, so nothing was saved.`);
  const gitDir = tryGit(["rev-parse", "--git-dir"]);
  for (const f of ["MERGE_HEAD", "CHERRY_PICK_HEAD", "REVERT_HEAD", "rebase-merge", "rebase-apply"]) {
    if (gitDir && fs.existsSync(path.resolve(ROOT, gitDir, f))) done(`A merge, rebase, cherry-pick or revert is in progress on ${branch}; nothing saved.`);
  }

  // 1. Commit what is unsaved.
  const status = tryGit(["status", "--porcelain", "-z", "--untracked-files=all"]);
  const changed = status.split("\0").filter(Boolean).map((e) => e.slice(3)).filter(Boolean);
  if (changed.length) {
    const risky = changed.filter((f) => SECRET_PATH.test(f));
    if (risky.length) done(`Changed files that look like secrets (${risky.slice(0, 3).join(", ")}); nothing saved. Commit by hand what should be kept.`);
    const big = changed.filter((f) => { try { return fs.statSync(path.join(ROOT, f)).size > 10 * 1024 * 1024; } catch { return false; } });
    if (big.length) done(`Files over 10 MB (${big.slice(0, 3).join(", ")}); nothing saved. Commit by hand what should be kept.`);
    try {
      git(["add", "-A"]);
      git(["commit", "-q", "-m", `wip: auto-save at session end (${new Date().toISOString().slice(0, 16).replace("T", " ")} UTC)`,
        "-m", `Saved by scripts/current-state/session-end.mjs so this work isn't stranded on one machine.${session ? ` Claude Code session ${session}.` : ""}`], 60000);
      say(`Committed ${changed.length} changed file${changed.length === 1 ? "" : "s"} on ${branch}.`);
    } catch (e) {
      tryGit(["reset", "-q"]);
      done(`The commit was rejected (${String(e.stderr || e.message).trim().split("\n").pop()}); the changes are still in the working tree, unsaved.`);
    }
  }

  // 2. Push commits GitHub doesn't have yet, to this branch only.
  const remoteHas = tryGit(["rev-parse", "--verify", "--quiet", `refs/remotes/origin/${branch}`]);
  const ahead = remoteHas ? Number(tryGit(["rev-list", "--count", `refs/remotes/origin/${branch}..HEAD`]) || 0) : Number(tryGit(["rev-list", "--count", "HEAD", "--not", "--remotes=origin"]) || 0);
  if (!ahead) done(changed.length ? "" : `Nothing unsaved on ${branch}.`);
  try {
    const slug = (tryGit(["remote", "get-url", "origin"]).match(/github\.com[/:]([^/]+\/[^/]+?)(\.git)?\/?$/) || [])[1];
    if (slug) {
      const prot = execFileSync("gh", ["api", `repos/${slug}/branches/${encodeURIComponent(branch)}`, "--jq", ".protected"], { cwd: ROOT, encoding: "utf8", timeout: 8000, stdio: ["ignore", "pipe", "ignore"] }).trim();
      if (prot === "true") done(`GitHub protects ${branch}; not pushed. The commit is saved locally.`);
    }
  } catch { /* gh missing, or the branch isn't on GitHub yet: name rules above still apply */ }
  try {
    git(["push", "-q", "-u", "origin", `HEAD:refs/heads/${branch}`], 60000);
    say(`Pushed ${ahead} commit${ahead === 1 ? "" : "s"} to origin/${branch}.`);
  } catch (e) {
    say(`Push failed (${String(e.stderr || e.message).trim().split("\n").pop()}); the commit is saved locally on ${branch}.`);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
