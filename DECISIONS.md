# Decisions: petpalhq-next

What Nick has decided about how this repo works, with dates, so a later session reads the intent instead of rediscovering it or asking again. `CURRENT-STATE.md` says what the code does; this file says what Nick chose.

## How to use this file

- Before asking Nick anything about how this repo should work, check here. If it's answered, use it and cite the entry's date.
- If a new answer from Nick conflicts with an entry, show the old entry with its date and ask which stands. Never overwrite either silently: once Nick picks, mark the other one superseded, with the date.
- When Nick doesn't know, take the safest option that is easy to undo, add it here marked provisional, and say which you picked.
- Each entry gives the date decided, the decision, its status (decided, provisional or superseded), and where and when it was verified.
- Something the code can't show (a Vercel or GitHub setting, a cron on a computer, a habit of running something by hand) goes here only once Nick confirms it or it's checked at the source, with that date.
- `CLAUDE.md` is this repo's law (§0), and lessons learned go there (§8). Where an entry here and a `CLAUDE.md` ruling disagree, `CLAUDE.md` §0a decides: the newer dated ruling wins, and on the same date `CLAUDE.md` wins.

## Decisions

None recorded yet.

## Unclear

### 2026-12-06: Session-end save versus "never stage another lane's untracked drafts"
- Status: open; needs Nick's decision.
- One side: `CLAUDE.md` §1 step 1 (owner 2026-09-24): "Never stage another lane's untracked drafts."
- Other side: `scripts/current-state/session-end.mjs` (added in the same PR as this entry, at Nick's request, Dec 6, 2026) runs `git add -A`, untracked files included, when a session ends on a work branch, then commits and pushes to that branch. If another lane's untracked drafts sit in the same checkout (for example a guide under `src/content/guides/`), they would be committed and pushed with this session's work. `.omc/` is gitignored, so pipeline working files there are not affected.
- Options: keep it as is; have it save tracked files only; or turn it off by default here (`CURRENT_STATE_AUTOSAVE=off`).
- Checked in this repo, Dec 6, 2026 (`.gitignore`, `scripts/current-state/session-end.mjs`).

## Guardrail log

One dated line each time a check caught a wrong fact, or a guardrail blocked or slowed real work, so the cost of the guardrails stays visible. Every block the gate makes is also logged automatically in `.claude/guardrail-log.local.md` (gitignored); only the ones that mattered go here.

Nothing logged yet.
