#!/usr/bin/env node
// Test for the current-state gate. No dependencies:
//   node scripts/current-state/gate.test.mjs
// It copies the generator and the gate into a throwaway git repo and checks that
// pushes and the first edit are blocked without a fresh stamp and allowed with one,
// then checks the session-end save against a throwaway bare remote.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { isPushMergeDeploy, bashWrites } from "./gate.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "current-state-gate-"));
const sh = (...a) => execFileSync(a[0], a.slice(1), { cwd: tmp, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });

fs.mkdirSync(path.join(tmp, "scripts", "current-state"), { recursive: true });
for (const f of ["generate.mjs", "gate.mjs", "session-end.mjs"]) fs.copyFileSync(path.join(here, f), path.join(tmp, "scripts", "current-state", f));
fs.writeFileSync(path.join(tmp, "package.json"), JSON.stringify({ scripts: { "omega:deploy": "echo deploy", build: "echo build" } }));
sh("git", "init", "-q");
sh("git", "-c", "user.email=t@example.com", "-c", "user.name=t", "add", ".");
sh("git", "-c", "user.email=t@example.com", "-c", "user.name=t", "commit", "-qm", "init");

const gate = (session, tool_name, tool_input) =>
  spawnSync("node", [path.join(tmp, "scripts/current-state/gate.mjs")], {
    input: JSON.stringify({ session_id: session, tool_name, tool_input }),
    encoding: "utf8", env: { ...process.env, CURRENT_STATE_GATE: "" },
  }).status;
const generate = (session) =>
  spawnSync("node", [path.join(tmp, "scripts/current-state/generate.mjs"), "--hook", "--no-live"], {
    input: JSON.stringify({ session_id: session, source: "startup" }), encoding: "utf8",
  });

let failed = 0;
const expect = (name, got, want) => {
  const ok = got === want;
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"} ${name} (exit ${got}, want ${want})`);
};
const push = { command: "cd repo && git push -u origin fix/x" };
const edit = { file_path: path.join(tmp, "README.md"), old_string: "a", new_string: "b" };

// Without a stamp
expect("push blocked with no stamp", gate("S1", "Bash", push), 2);
expect("edit blocked with no stamp", gate("S1", "Edit", edit), 2);
expect("bash write blocked with no stamp", gate("S1", "Bash", { command: "echo hi > notes.md" }), 2);
expect("read-only command allowed", gate("S1", "Bash", { command: "git status && ls" }), 0);
expect("editing the generator itself allowed", gate("S1", "Edit", { file_path: path.join(tmp, "scripts/current-state/generate.mjs") }), 0);

// Fresh stamp from this session
const g = generate("S1");
expect("generator ran (SessionStart hook)", g.status, 0);
expect("push allowed with fresh stamp", gate("S1", "Bash", push), 0);
expect("edit allowed with fresh stamp", gate("S1", "Edit", edit), 0);
expect("deploy script allowed with fresh stamp", gate("S1", "Bash", { command: "npm run omega:deploy" }), 0);

// Another session has not run the generator
expect("push blocked for another session", gate("S2", "Bash", push), 2);
expect("edit blocked for another session", gate("S2", "Write", { file_path: path.join(tmp, "x.md") }), 2);

// After a commit the stamp is stale: writes stay clear, pushes need a regenerate
fs.writeFileSync(path.join(tmp, "README.md"), "changed\n");
sh("git", "add", "README.md");
sh("git", "-c", "user.email=t@example.com", "-c", "user.name=t", "commit", "-qm", "change");
expect("edit still allowed after commit (one check per session)", gate("S1", "Edit", edit), 0);
expect("push blocked after commit until regenerated", gate("S1", "Bash", push), 2);
expect("gh pr merge blocked after commit", gate("S1", "Bash", { command: "gh pr merge 12 --squash" }), 2);
spawnSync("node", [path.join(tmp, "scripts/current-state/generate.mjs"), "--hook", "--no-live", "--session", "S1"], { input: "", encoding: "utf8" });
expect("push allowed after regenerating", gate("S1", "Bash", push), 0);

// Command matching
expect("commit message mentioning push is not a push", isPushMergeDeploy('git commit -m "docs: explain push rules"', []) ? 1 : 0, 0);
expect("git -C dir push is a push", isPushMergeDeploy("git -C /x -c push.negotiate=true push origin b", []) ? 1 : 0, 1);
expect("vercel --prod is a deploy", isPushMergeDeploy("npx vercel --prod", []) ? 1 : 0, 1);
expect("redirect to /dev/null is not a write", bashWrites("npm test > /dev/null 2>&1") ? 1 : 0, 0);
expect("sed -i is a write", bashWrites("sed -i 's/a/b/' file.md") ? 1 : 0, 1);

// Session-end save (a SessionEnd hook, so it never passes through the gate)
const remote = fs.mkdtempSync(path.join(os.tmpdir(), "current-state-remote-"));
execFileSync("git", ["init", "-q", "--bare", remote]);
sh("git", "remote", "add", "origin", remote);
sh("git", "push", "-q", "origin", "HEAD:refs/heads/main");
sh("git", "fetch", "-q", "origin");
sh("git", "remote", "set-head", "origin", "main");
const sessionEnd = () => spawnSync("node", [path.join(tmp, "scripts/current-state/session-end.mjs")], {
  input: JSON.stringify({ session_id: "S1", reason: "exit" }), encoding: "utf8",
  env: { ...process.env, CURRENT_STATE_AUTOSAVE: "", GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com", PATH: process.env.PATH },
});
const remoteSha = (b) => { try { return execFileSync("git", ["--git-dir", remote, "rev-parse", "--verify", "--quiet", `refs/heads/${b}`], { encoding: "utf8" }).trim(); } catch { return ""; } };
sh("git", "checkout", "-q", "-B", "main");
fs.writeFileSync(path.join(tmp, "on-main.md"), "x\n");
const mainBefore = remoteSha("main");
let se = sessionEnd();
expect("session end on main saves nothing", (remoteSha("main") === mainBefore && sh("git", "status", "--porcelain").includes("on-main.md")) ? 0 : 1, 0);
fs.rmSync(path.join(tmp, "on-main.md"));
sh("git", "checkout", "-q", "-b", "work/feature");
fs.writeFileSync(path.join(tmp, "draft.md"), "half done\n");
se = sessionEnd();
expect("session end on a work branch commits and pushes it", (remoteSha("work/feature") && remoteSha("work/feature") === sh("git", "rev-parse", "HEAD").trim() && !sh("git", "status", "--porcelain").trim()) ? 0 : 1, 0);
expect("main on the remote untouched by it", remoteSha("main") === mainBefore ? 0 : 1, 0);
fs.writeFileSync(path.join(tmp, ".env"), "TOKEN=x\n");
const headBefore = sh("git", "rev-parse", "HEAD").trim();
se = sessionEnd();
expect("session end skips when a changed file looks like a secret", sh("git", "rev-parse", "HEAD").trim() === headBefore && /secrets/.test(se.stdout) ? 0 : 1, 0);
fs.rmSync(path.join(tmp, ".env"));
expect("gate leaves the session-end command alone", gate("S2", "Bash", { command: "node scripts/current-state/session-end.mjs" }), 0);
expect("gate still blocks a manual push in a session without a stamp", gate("S2", "Bash", push), 2);
fs.rmSync(remote, { recursive: true, force: true });

fs.rmSync(tmp, { recursive: true, force: true });
console.log(failed ? `\n${failed} failed` : "\nall passed");
process.exit(failed ? 1 : 0);
