# PetPalHQ — repo law
_Last updated 2026-12-06. Every ruling below carries its date; **when two rules conflict, the one with the later date wins.**_

## Read first: current state, generated from the code
- Every Claude Code session here starts by running `scripts/current-state/generate.mjs --hook` (a SessionStart hook). It rewrites `.claude/current-state.local.md` from the code, git and GitHub: workflows and schedules, auto-merge, Vercel crons, key scripts, content counts, what is **In progress**, what actually ran, an **Unclear** list, every note that describes how the repo runs, the instruction files, Vercel as Vercel reports it, and what lives outside the repo. `CURRENT-STATE.md` is the committed copy.
- That report wins over every note: handoffs, hubs, docs, READMEs, older notes and memory. Where one disagrees with it about how this repo works, the note is stale unless the code says otherwise.
- Cite its stamp (repo@commit and UTC time) in every recommendation or decision you bring to Nick. No stamp, or an old one, means the facts weren't checked.
- Anything under **Unclear**, **Outside this repo, unverified** or an unverified **External: Vercel** section is not settled. If a recommendation rests on one, check it at the source (the Vercel connector for Vercel) or ask Nick that one question first, with your recommendation.
- Before starting any new piece of work, check **In progress**. If an open PR or branch already covers it, resume it there instead of starting over. New work starts on its own branch, with a draft PR opened right away so it is visible from every machine.
- When a Claude Code session ends, `scripts/current-state/session-end.mjs` (a SessionEnd hook) commits and pushes unsaved work to the session's own work branch. It never touches the default branch, main, a protected branch or a file that looks like a secret, and never skips the repo's commit hooks. `CURRENT_STATE_AUTOSAVE=off` in Claude Code's environment turns it off.
- Check `DECISIONS.md` before asking Nick anything about how this repo should work. If a new answer conflicts with a recorded one, show the old one with its date and ask which stands. If Nick doesn't know, take the safest option that is easy to undo, record it there as provisional, and say which you picked.
- When a check catches a wrong fact, or a guardrail blocks or slows real work, add one dated line under "Guardrail log" in `DECISIONS.md`.
- A gate (`scripts/current-state/gate.mjs`, a PreToolUse hook) blocks the first file write of a session, and every push, merge or deploy, until the generator has run in this session for the current commit. If it blocks, run the command it prints and read the output. After a commit, regenerate before pushing.
- If the script is missing or fails, read `.github/workflows/`, `vercel.json` and `package.json` yourself and say that you did.
- It can't see GitHub settings, the Vercel dashboard (unless the Vercel CLI is linked) or what is live. Before a recommendation rests on one of those, check it at the source and say where and when you checked.
- After changing workflows, `vercel.json` or `package.json` scripts, rerun `node scripts/current-state/generate.mjs` and commit `CURRENT-STATE.md` with the change.

_Source: owner 2026-12-06 (Nick: "Add the hook", "Add the stamp and gate", "Gate edits too"), PR from `fix/current-state`. The report settles what the code does; what should be done is still decided by the rulings below (§0, §0a: newest dated ruling wins). Branch names, the PR body's `## Justification` and `## BLAST RADIUS`, the build steps before review and owner-only merge still follow §1. The session-end save versus §1 step 1 (another lane's untracked drafts) is open: see "Unclear" in `DECISIONS.md`._

## 0. Authority
- **This file + `.claude/` are the law for this repo.** Portfolio `LAW.md`, `RUNBOOK.md` §8, PLAYBOOK and briefs under `~/affiliate-site-template/programs/` are reference only (owner ruling 2026-09-16, `programs/2026-09-governance-100x/RULING-SITE-LOCAL-GOVERNANCE-2026-09-16.md`).
- Where a skill, doc or script comment contradicts this file, this file wins. Longer procedure lives in the skills (`content-pipeline-petpal`, `cp-pp-*`, `w4-verify`, `w5b-indexer-audit`).
- Owner-only controls: merging, credentials, deploys beyond the merge. A session proposes; it never self-amends this file's rulings.
- Two floors nothing overrides: **no fabricated citations/attributions**, **no invented ASINs**.

## 0a. Stale rules: read this before acting on any other source (owner 2026-09-26)
This repo's rules changed fast in Sept 2026. Older text still lives in the portfolio RUNBOOK/LAW.md, global skills (`w4-verify`, `w5b-indexer-audit`), memory files, handoffs, old PR bodies, receipts and code comments. A cold session will meet contradictions. Resolve them like this:
- **Dates decide (owner 2026-09-27).** Rules are ranked by the date of the ruling, newest first. A later-dated ruling beats an earlier one wherever each appears: this file, the owner's words in a session, a skill, a memory, a handoff or a PR body. Undated text loses to any dated ruling. When you record a ruling, always write its date and source (owner words / PR #).
- **Source order for same-date or undated conflicts:** this file > the owner's words in the current session > this repo's `.claude/skills` > everything else.
- **Never block, HOLD or fail a PR on a retired rule.** If a verifier or skill check cites one, it doesn't count. Say so in the verdict and move on.
- **Never re-introduce a retired rule** into content, code, tests or skills. That includes "restoring" it because an old doc says so.
- **If a gate, test or CI check still enforces a retired rule and fails:** don't loosen it quietly and don't work around it inside a content PR. Report it to the owner as gate debt and fix it in its own gate PR (§6).
- **If an older rule isn't listed below and conflicts with this file,** this file wins. If this file is silent, ask the owner (≤3 questions, facts first) rather than guessing.
- **Retired, do not apply:**
  - 7-day live-read / receipt expiry (§8rr.3). No timer; the newest dated read wins (2026-09-26, §4).
  - Maker/brand list price on dark cards (the 09-07/09-08 dark-card price ladder: "every card prints a figure"). Dark cards show no figure (#188).
  - Last-read figure on dark cards (#188).
  - Two-read / ≥12h API flip rule. Only a live read flips; the API may only HOLD (§4).
  - SHE Archo D22–D36 as written; LAW-LOCAL.md / PR #184 (folded into this file).
  - §8bb gauntlet.
  - §8pp MSRP-first; §8vv scheduled daily price job.
  - Portfolio lockdown rules 1–8, drift, acclimation and lesson gates (retired 2026-09-16). Owner-only merge stays, and the §6 VERDICT-comment practice stays as this repo's own convention.
  - `vercel --prod`, the `v2-preview` branch, Google Indexing pushes by sessions.
  - Autonomous content cron, `refresh-prices` Vercel cron, `weekly-price-sync.yml`.
  - Padded cons / minimum pick or cons counts; brand promo codes (`activePromo`). (Reddit fetching was re-authorized by the owner on 2026-09-28 under the §5a rules.)
  - W4 on every PR (chore/CI/docs PRs use the self-checklist).
  - Needing a `data/dead-asins.json` `no_offer` entry to darken a card after a live `unavailable` read (fixed in #198, 2026-09-27; a live dark read now darkens on its own).
- **Still binding everywhere:** the §2 AI-grounding rules, the §3 compliance rules, and the two floors above.

## 1. Ship recipe (owner 2026-09-24 · PR #183 `c690c40`, PR #185 `3f21c2a`)
1. Branch `content/<slug>` or `fix/<topic>` off `origin/main`. Never stage another lane's untracked drafts.
2. Local build + Vale: `npm run build` (prebuild = `validate:content`; postbuild = schema + buy-path-floor tests) and `npm run lint:vale` → 0 alerts on the changed guides. CI under-reports; sweep the whole class, not the flagged line.
3. llms.txt parity before the PR opens: `npm run generate:llms-txt` + `npm run generate:llms-full-txt`, committed in the same PR.
4. Open a PR whose body has `## Justification` and `## BLAST RADIUS` (counts of pages/cards/ASINs touched).
5. W4 if in scope (§6). Its verdict lands as a durable PR comment ending `VERDICT: MERGE | MERGE-WITH-NOTES | HOLD`.
6. **Owner merges. Merge = deploy** (push to `main` → Vercel production). Never `vercel --prod`, never `npm run deploy`.
7. IndexNow is submitted by the Post-Deploy workflow. After the merge, read its receipt; run `node scripts/search-index/submit-urls.cjs --slug <slug> [--slug …] --indexnow-only` only for changed URLs the receipt shows missing or skipped. Never double-submit. Google is never pushed by a session.
   - **Over-cap (2026-09-27, #188/#197/#198):** when the receipt says `mode=gate:over-cap` (more than 25 changed guides), the workflow submits nothing by design. Build the changed set (content-edited guides ∪ guides whose cards changed), de-duplicate it against any owed batches, and queue it in `.omc/indexnow-queue/batch-NN` files of ≤25 URLs. Submit one batch per night with `--file … --indexnow-only`, and rename each to `SUBMITTED-<date>-…` once sent.
8. W5b after the merge (§6). Probe live URLs with `curl -sL` (without `-L` the apex→www 307 reads as a false alarm).

## 2. AI-grounding protection (LOCKED 2026-07-16 — Bing grounding-cut post-mortem; reaffirmed 2026-09-24)
Four portfolio sites lost all Copilot/AI citations in May–Jul 2026: a churn trigger × a trust-debt disqualifier.
- **IndexNow: changed URLs only** — never the full sitemap, never per-redeploy, per-site key only. A full-corpus submit is a manual owner baseline action, never automated.
- **No replacement churn while cited** — no corpus teardowns, mass deletions, schema swaps, or author-identity rewrites; stage rebuilds additively. Additive content waves are proven safe.
- **AI-surface parity** — llms.txt + sitemap.xml track the live corpus: right site, no dead/redirect URLs, no missing live pages, moving freshness stamp.
- **No fabricated citations/attributions, ever** (Bing scores source-attribution integrity; dormgear was cut over this class).
- **Citation metric of record = Bing Webmaster Tools AI Performance** (GA4 AI referrals are only the click floor). Two consecutive zero-citation days vs a nonzero baseline = investigate immediately.

## 3. Retail, links and compliance
- **Amazon-only retail links via `/go/<ASIN>`** on every surface; no other retailer purchase link anywhere (owner 2026-09-16, confirmed 2026-09-24). Allowed non-shopping citations: manufacturer spec pages, manuals, vet/research, retailer editorial/education pages. Non-retail services (e.g. pet-insurance carriers) are exempt. Verify on the served destination, not the source string.
- **Buy-path floor** — every card in every state carries a `/go/` or Amazon search link (§8uu · `scripts/test/buy-path-floor.test.ts` in postbuild).
- **No availability language** — no "in stock", "unavailable", "low stock", "out of stock" on any card or surface (§8qq.2 · #180).
- **Amazon Associates** — figures come from a live Amazon page read (owner ruling 2026-09-24); every displayed price carries a dated "checked <date>" notation; "As an Amazon Associate we earn from qualifying purchases" (site footer + `/affiliate-disclosure` exist).
- Note: Associates Program Policies (Participation Requirements §2(b)) (API/Amazon-served sources), IP License §2(h) (24h cache) and the data-mining/robots clause were reviewed 2026-09-24; owner ruled live-read-primary with dated check notation.
- **FTC** — clear disclosure near affiliate links; no misrepresentation of testing, pricing or relationships (owner 2026-09-24, adapted).

## 4. Pricing and product state (owner 2026-09-24 — settles §8vv vs D28)
- **The live Amazon page read is the primary source of every figure.** The Creators/PA API (`amazon-lookup.cjs`, `sync-amazon-prices.ts`) is a hint only. No refresh/cache triggers: no crons, no runtime revalidation.
- **Cards show Amazon's LIST price; every displayed list price carries a date-stamped "checked <date>" notation.** No list price on Amazon → the live offer price, labeled as the current price.
- **Every comparison uses Amazon list price** — tables, "cheaper than", value-pick framing, savings math.
- **Never a maker/brand-sourced figure** (Associates Program Policies (Participation Requirements §2(b))).
- **Dark cards show no figure** — only the Amazon buy path.
- **Prose may state a figure only if it matches the card** (owner 2026-09-24).
- **Only a live page read marks a card DARK or GONE** (`scripts/record-live-read.ts` → `data/live-read-overrides.json`); API reads may only HOLD (`scripts/sync-amazon-prices.ts` HOLD-ONLY block). **No expiry timer; the newest dated read wins** (owner 2026-09-26, retires the §8rr 7-day window): a live read never lapses by age, but a newer read replaces it: a newer live read, or a newer API price for the figure. The API can never darken a card, and a card darkened by a live read relights only on a newer live-New read. Between a live read and a `dead-asins.json` entry, the newer wins. The dated "checked" stamp shows the governing read's age.
- **A truly gone pick is replaced; a product not on Amazon comes off the roster** (§8qq.3, 2026-09-09 · rule-3 batches #170–#182).
- **Price sync is manual** — run `scripts/sync-amazon-prices.ts` by hand and ship the result as a PR (§8nn · #174; the workflow and the refresh-prices cron were retired in #186).
- **No scheduled writers, no crons, no automated sessions** (§8nn · autonomous content cron retired in `04c1e76`; refresh-prices cron + weekly-price-sync retired in #186).
- **No refurbished products** — "Renewed" (refurbished) listings are never picks or alternatives: "we don't promote refurbished" (owner 2026-09-24 · §8l).
- **Dead ASINs** — fix at the generator (regen-source law), plus the dead-ASIN guard (`data/dead-asins.json` + `validate:dead-asin-guard`) (§8m).
- **Grep the product name + ASIN across the repo before changing any fact about it** (owner 2026-09-24).
- **Dark cards carry no price positioning either** (lesson 2026-09-27, #197/#199). That covers no figure and no "cheap/cheapest", "budget", "value", "inexpensive", "lowest/most expensive/priciest", "per dollar", "for the money" or "fraction/half the price", in labels, pros/cons, verdicts, tables, FAQs, source claims or sibling guides. Comparatives that include a dark card ("cheapest here") are unverifiable, so remove them. Set a dark pick's frontmatter `price: ""` so `llms-full.txt` stops printing a figure.
- **How to do a live read** (2026-09-26): open `https://www.amazon.com/dp/<ASIN>` in the owner's Chrome (read-only) and record with `scripts/record-live-read.ts`:
  - `live-new --price <buy-box New price> --merchant <seller>`
  - `unavailable`: no featured offer, "Currently unavailable", or only "See All Buying Options"
  - `used-only`
  - `not-found`: the `/dp/` page redirects to a different ASIN. List these picks for replacement research.
  Stamps use the UTC day of `readAt` (2026-09-27, #198).
- **Sibling sweep on every price change** (lesson 2026-09-26, #193/#194): price rows are per product, so a sync or live read changes that product's card on EVERY guide that carries the ASIN. In the same PR, fix old figures, derived totals, comparatives and positioning on all sibling guides, and prove zero remaining old figures corpus-wide before W4.

## 5. Writing and sourcing (owner 2026-09-14 · PR #184 (superseded by this file; closed 2026-09-24) · proven on #185)
- **Writers never originate facts.** They reference handed-over verified data (pick JSON; fact list with verbatim source sentence + URL + access date). Brief verbatim: "Do not add any citation you have not been handed."
- **Quotes are copy-paste only** — never retyped, tidied, typo-fixed, reordered or trimmed inside quotation marks. Community quotes (`ownerVoice`) are optional; sources and capture rules are in §5a.
- **Counts are data-bounded** — "up to N, minimum = what the data supports." Cons are grounded in the listing or a source and never padded. Five sourced picks beat eight padded.
- **`INSUFFICIENT DATA: <requirement> — <what is missing> — <what would close it>` is a successful outcome.** Research lanes may record UNVERIFIED (owner 2026-09-24).
- **Ship when the page is more honest than it was** — not when the system around it is perfect (owner 2026-09-24).
- **≥2 citations per guide, each fetch-resolved at write time** (owner 2026-09-24 · D35). Citations verified at write time (§8t).
- **No hands-on testing claims** ("we tested", "in our lab", "after using"). PetPalHQ synthesizes expert and listing evidence.
- **Fixer fixes get a delta re-verify** — every line a fixer touched is re-checked by someone other than the fixer (§8n).
- **Writer and verifier are never the same lane** (owner 2026-09-24).

## 5a. Community quotes — `ownerVoice` (owner 2026-09-28; supersedes "owner-pasted only" and the Reddit-fetching retirement)
- **Allowed sources a session may collect itself:** YouTube review transcripts; Reddit threads read-only in the owner's logged-in Chrome; other owner/breed/species forums. Owner-pasted quotes stay allowed.
- **Never:** Amazon customer-review text (Associates policy); sponsored, gifted or brand-channel videos; a quote about a different model or version; a generated, paraphrased, tidied or typo-fixed quote.
- **Capture before use:** store the fetched transcript/page text with its URL and fetch date in `.omc/pipeline/<slug>/community/`. A quote must be an exact substring of that capture; if an auto-caption is garbled, skip it rather than fix it.
- **Attribution:** YouTube → channel name + video URL with timestamp (`&t=<sec>`); Reddit → subreddit + comment permalink, author `community member` (no usernames); forums → forum name + post permalink, author `community member`.
- **Honesty:** the quote must be about that exact product; negative owner experience is quoted as readily as positive; short (about 1–2 sentences); no quota — a pick with no qualifying quote ships with `ownerVoice: []`.
- **Rollout:** starts after the deterministic-gate PR ships (owner 2026-09-28).

## 6. Gates (owner-approved streamlining 2026-09-24)
- **W4 independent adversarial verifier** (skill `w4-verify`) — REQUIRED for PRs touching reader-facing claims, prices, citations, or buy-path/render code. Re-derives every price/spec/ASIN/citation from scratch. Orchestrator-spawned, never lead-spawned, never self-approved. Max 3 fix→re-verify rounds; then escalate to the owner with the open findings.
- **The W4 brief includes CLAUDE.md §3–§5 verbatim. Where ANY w4-verify check disagrees with CLAUDE.md §3–§5, CLAUDE.md governs** (owner 2026-09-24). Known conflicts: Dark-card check, Instrument checks 2, 4 and 5, named-step item 5 (two-read rule), Deal-price-as-MSRP, and its 7-day live-read / receipt validity window (live reads no longer expire, owner 2026-09-26).
- In-lane review (`cp-pp-review` / `petpal-content-review`) is capped at 2 fix→verify rounds; W4 at 3.
- **In-lane review (cp-pp-review) is not optional for new guides** (lesson 2026-11-16, #244). W4 passed verbatim quotes used out of context; the vet/factual lens caught 6 claims stronger than their sources. Run it before W4 on every new-guide PR.
- **Chore/CI/docs-only PRs** use a short self-checklist instead of W4 (scope confirmed docs/CI only; no reader-facing text, price, citation or render path touched; build green). It is posted as a PR **comment** ending with a `VERDICT: MERGE` line — lockdown rule 1 reads PR comments only (not the body) before `gh pr merge`.
- **W5b post-merge audit** — the Post-Deploy workflow's job summary is the W5b and IndexNow receipt — the `W5b verdict` step in `post-deploy-index.yml` is live (#186). After each merge the session confirms its verdict line: changed-set only, Dropped 0, HTTP 200/202, sitemap/llms parity. Run skill `w5b-indexer-audit` when the verdict line is missing or FAIL. A FAIL verdict is a warning annotation; the run stays green so debounce keeps working (owner 2026-09-24).
- **A gate change ships in its own PR, never inside a content PR** (§8gg.3).
- **Render/gate PRs that change card states get a companion content PR** (2026-09-27, #197/#198). The content PR removes text the new card states would contradict. It must be safe on main by itself, so remove figures rather than align them to post-merge values. It merges first. Build and W4-check the two PRs merged together, and W4 scans the merged tree.
- **When W4 hits its 3-round cap** (owner 2026-09-27, #197): bring the open findings to the owner. If the PR makes the site strictly more honest and the open items are pre-existing, the owner may merge and send the open items to a deletion-only follow-up PR with its own W4 (#199).
- **A permission-classifier block on an agent's edit is surfaced to the owner, not worked around** (2026-09-27). Get the owner's OK in the session, then apply it.

## 7. Pacing on a cited site (owner 2026-09-24, adapted)
- ≤2 production deploys (merges to `main`) per night.
- Rollouts in cohorts of ≤25 pages (`GUIDE_CAP=25`, `scripts/search-index/guide-index-gate.mjs`).
- Repair-class fixes (restoring truth) are exempt from pacing but still need a live read + W4 + W5b.
- The owner may override the nightly deploy cap for a specific PR. Record the override as a PR comment (2026-09-26, #195).

## 8. Working with the owner (owner 2026-09-24)
- Questions come after the facts, carry blast-radius counts, max 3 per decision.
- **Lessons learned in a session land in this CLAUDE.md in the same session.**

## 9. Content pipeline
New guides: `/content-pipeline-petpal <slug>` → strategy → research → skeleton → polish → review → ship. Demand gate (owner 2026-09-24, hard gate; method: skill `petpal-demand-gate`, receipts in `.omc/receipts/`): a new guide needs demand validated over the trailing two weeks (Bing Webmaster AI Performance citations/queries, as in #183 #185) and must not cannibalize an existing guide. Hero images: `chatgpt-image-gen` skill → `public/images/guides/<slug>.webp`.

## Reference only (not law)
SHE stage model §8ii · §8ll · §8rr.4 canary · §8bb gauntlet (retired) · xmasgear 16a · 09-12 sister freeze (moot after 2026-09-16).

## Known gaps (updated 2026-09-27, each needs its own PR)
- Renderer vs §4: cards print the Amazon offer price labeled "Current price". No card yet shows Amazon's LIST price first; the list-first rollout is pending.
- The backorder card note ("Ships on a delay…") renders from the API row and is availability language (§3). It needs a render fix (K&H B07HML64HQ).
- Picks to replace (research needed): 5 whose `/dp/` now redirects to another ASIN (B0738L5GNR pvc-reptile, B09MSL1H21 hiking backpacks, B0CVN7V7GG 4th of July, B0DJFXCBTK ball python/bearded dragon kits, B0GVG9W85Y crash-tested harnesses), plus the Lucky Dog kennel B0BMQWP1YP (crates, car-safety how-to).
- `llms-full.txt` generator ignores live reads, prints frontmatter prices (not card figures) and leaves `{{…}}` tokens unresolved. Until that's fixed, keep dark picks' frontmatter `price: ""` and don't use tokens in fields the generator emits.
- The heat-panels guide sends readers to maker sites to buy direct (reptilebasics.com, pro-products.com), which breaks §3 Amazon-only.
- W4 #198 minors: the backorder-suppression branch has no test; there's no future-date guard on the snapshot's `lastChecked`; price-drift-detector skips hard-gated picks before its live-read check.
- Per-factor pick subscores aren't published, so a rank change can't be re-derived by a verifier (#195).
- PromoBadge/`activePromo` still renders (`src/app/guides/[slug]/page.tsx:395`, `src/lib/schema.ts:340`); 1 guide has `promo:` (`best-mothers-day-gifts-pet-moms-2026.md`).
- `scripts/record-live-read.ts --price` records the New buy-box offer price and has no list-price flag.
- `.github/workflows/post-deploy-index.yml` still has a Google Indexing API step.
