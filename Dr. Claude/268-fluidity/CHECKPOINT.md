# Project Fluidity — checkpoint (resume from here, repeat nothing)

Updated: 2026-12-02 evening. Stage: AUDIT ONLY. No production code has been changed.

## Jake's standing instructions
- No more audit workers. Finish the running ones, consolidate, resolve conflicts, save to disk.
- Deliver one comprehensive, actionable, ranked report before any production change.
- The test rig becomes permanent JakeTunes testing infrastructure (also for Fidelity and Cortex).
- Rank by his real usage: smart playlist latency and inconsistent page animations first; the iPod
  playlist rename defect is data integrity, elevated. No visual changes. Smallest maintainable fix.

## Where everything is
- This folder (durable copy): `BRIEF.md` (shared rules + all four briefs condensed), `work/<name>/`
  (each worker's scripts, notes and `REPORT.md` when finished), `work/lead/nav-verdicts.md`
  (verified navigation findings 1–6), `work/lead/nav-contract-draft.md` (proposed contract).
- Live working copy (may vanish on reboot): the session scratchpad
  `/private/tmp/claude-503/-Users-jacobrosenbaum-JakeTunesMobile/3a9012e8-0500-47a9-8785-a0bc23a596d2/scratchpad/fluidity/`
  — also holds `data/` (library copies 15k/30k/50k, private, not copied here), `telemetry/` (19 days
  of raw usage logs + 842 dx.nav rows; re-fetchable from homemini `~/JakeTunesState/usage-log` and
  the MacBook's `main.log`).
- Code under audit: this worktree, branch `fix/fluidity-navigation`, origin/main a47e18b4.

## Workers (re-sync this folder from the scratchpad to see which REPORT.md files exist)
First wave (16): telemetry, state-cache, ui-state, artwork, indexing, sync-net, background,
renderer-state, startup, pages-a, pages-b, harness, cache-renderer, cache-main-fs, cache-backend,
cache-predict.
Second wave (workflow `fluidity-deep-dives`, run wf_171600a7-aff; 9 investigators + a skeptic per
material finding): wf1-smart-latency, wf1-animation-paths, wf1-wrong-target, wf1-regressions,
wf1-test-gaps, wf1-fresh-css-layout, wf1-fresh-interaction-trace, wf1-fresh-idle-cost,
wf1-tap-to-sound; skeptic notes in `work/wf1-verify/`.

## Still to do (in order)
1. Collect every REPORT.md; re-sync here.
2. Consolidate: one finding list, conflicts resolved, ranked by measured impact on Jake's usage.
3. Reproduce the top navigation defects in the harness; capture visual + performance baselines
   (the lead does this directly — no new workers).
4. Move the harness into the repo as permanent infrastructure (proposed home: `tools/renderer-rig/`
   with a README; part of the plan, lands with the first approved change).
5. Write the unified report + ranked incremental plan; give it to Jake for approval.

## SHUTDOWN 2026-12-02 18:39 — all workers and the workflow STOPPED on Jake's order (usage limit). Nothing is running.
No worker finished; each folder holds partial scripts/notes only (REPORT.md exists only where listed below). Resume = restart the unfinished ones from their notes, or have the lead finish from the partial evidence. Do NOT relaunch without Jake's go.

| worker | REPORT.md | files saved |
|---|---|---|
| artwork | no | 120 |
| background | no | 45 |
| cache-backend | no | 974 |
| cache-main-fs | no | 39 |
| cache-predict | no | 45 |
| cache-renderer | no | 25 |
| harness | no | 273 |
| indexing | no | 220 |
| lead | no | 2 |
| pages-a | no | 21 |
| pages-b | no | 60 |
| renderer-state | no | 77 |
| startup | no | 58 |
| state-cache | no | 116 |
| sync-net | no | 68 |
| telemetry | no | 86 |
| ui-state | no | 177 |
| wf1-animation-paths | no | 0 |
| wf1-fresh-css-layout | no | 143 |
| wf1-fresh-idle-cost | no | 12 |
| wf1-fresh-interaction-trace | no | 2 |
| wf1-regressions | no | 12 |
| wf1-smart-latency | no | 214 |
| wf1-test-gaps | no | 7 |
| wf1-wrong-target | no | 0 |

Harness (test rig): partial — renderer builds exist in work/harness/dist and dist-prof, preload/lib/scenarios in progress, no README yet. Preserved here.
Workflow run wf_171600a7-aff can be resumed with its script (cached steps are reused): ~/.claude/projects/-Users-jacobrosenbaum-JakeTunesMobile/3a9012e8-0500-47a9-8785-a0bc23a596d2/workflows/scripts/fluidity-deep-dives-wf_171600a7-aff.js

## RESUMED 2026-12-02 18:43 (Opus 5.5) — report written
PROJECT-FLUIDITY.md is the consolidated report and plan. No workers were relaunched; nothing is running. Next: Jake approves Steps 0-1 (and decides on deleting 3.8 GB of leftover temp files). No production code changed.

## 2026-12-02 evening (Opus 5.5) — Steps 0–1 done and measured; stopped before Step 2
- Rig is permanent in `tools/renderer-rig/` (README, npm scripts, compare.mjs, pixel-diff.py, scenarios baseline / pages / ipod-playlist-wrong-target).
- One rig bug found and fixed while baselining: `h.click` clicked 25 ms after its own scroll, inside the Artists grid's 150 ms no-click window; it now waits 250 ms. That window is itself a real defect (P1-5, reproduced with real wheel events).
- Baselines + Step 1 before/after: `baselines/` (README there). Pictures, runs, frozen builds and the audit's raw `work/`: `~/concert-repair/fluidity-2026-12-02/`.
- Temp files: 14,282 deleted (3.6 GB), none since.
- Next: Jake decides on Step 2. Nothing is running.

## 2026-12-02 night (Opus 5.5) — Steps 0–1 merged; Step 2 done, measured, PR open; stopped before Step 3
- #535 (rig + baselines) and #536 (Step 1) merged on green CI, in order; main = the tested code exactly.
- Step 2: `step2/README.md`. Rig: motion capture, filmstrips, relaunch, h.focus; scenarios nav-identity, jewel-case.
- Formal scope (Jake): P1-5 and P2-1 investigated after Steps 2–3 (Step 4b). Deferred artwork/cache findings stay in the backlog.
- Next: Jake reviews Step 2; Step 3 only on his word. Nothing is running.

## 2026-12-02 late night (Opus 5.5) — Step 2 merged (#537); Step 3 done, measured, PR open; stopped before Step 4
- Step 3: `step3/README.md`. Main bench `tools/save-bench/` (before/after on a copy of the real library, 15k/30k/50k); rig scenarios library-save, quit-flush; mixtape relaunch added to nav-identity.
- Known, not done: the renderer's one copy to the packing worker is still 66–103 ms at 30k/50k (chunking it would remove it; changes the snapshot semantics, so for later). The first library-cache read after a save is a lazy parse on main (30 ms at 15k).
- Next: Jake reviews Step 3; Step 4 only on his word. Nothing is running.

## 2026-12-02 late night (Opus 5.5) — Step 3 merged (#538); #539 green, waits; Step 4 done, measured, PR open; stopped before Step 4b
- #539 (save within 2 s under sustained edits): CI green, not merged, waits for Jake.
- Step 4: `step4/README.md`. Rig: `page-agent.js` traceScroll (survives a relaunch) and an input log; scenarios scroll-restore (P1-4) and jewel-case-clicks (P3-1), each failing on the Step 3 build first.
- The restore's room is a `::after` block (styles/scroll-restore.css), not padding: padding grew the fixed-height border-box page instead of its scroll.
- Rig gotcha: `compare.mjs` reads `<label>-<size>-<n>` folders; renaming new runs onto an existing label nests them (mv into a directory). Use a fresh label.
- Next: Jake reviews Step 4; Step 4b (P1-5, P2-1 investigation) only on his word. Nothing is running.

## 2026-12-03 (Opus 5.5) — #539 and #540 merged; Step 4b done, measured, PR open; stopped before Step 5
- #539 then #540 merged after the combined tree was verified (typecheck, 186 tests, all scenarios of both on one build) and CI was green on it; main b7703275 = that tree.
- Step 4b: `step4b/README.md`. Rig: `h.trace` (Chrome traces) + `trace-summary.mjs`; scenarios artists-open, artists-click, artists-lazy.
- Rig gotchas found: a click aimed at an artist card's middle hits the hover ▶ and plays (aim at the name); shots taken across midnight differ by the Music Man's line of the day; the sidebar's small playlist covers differ run to run.
- Next: Jake reviews Step 4b; Step 5 only on his word. Nothing is running.

## 2026-12-03 (Opus 5.5) — #541 merged; Step 5 done, measured, PR open; stopped before Step 6
- #541 merged on green CI (Auto-fix on); main 7e21c5bf = the tested tree.
- Step 5: `step5/README.md`, `step5/stores.md`. Sources: the audit's brain-pull race harness (concert-repair/.../sync-net/f15), the usage log on homemini (`/api/usage-log/digest` and `/raw`, token from ~/.config/jaketunes/companion-token on stdin), rig scenarios idle and artists-fill.
- Found Step 4b's End/Home shortfall at 50k only through the new artists-fill check; fixed here (idle layout pass + End/Home follow).
- The launch sweep has NOT run on Jake's Mac: it runs when he runs the new build. Dry run after Jake's backup rule: 3 files, 28 KB removable; 2 incomplete backups kept and reported (they were 2 of the first dry run's 5 files, 7.9 MB).
- Next: Jake reviews Step 5; Step 6 only on his word. Nothing is running.

## 2026-12-03 (Opus 5.5) — #542 merged; Step 6 (standards + completion report), PR open; desktop Fluidity ends here
- #542 merged on green CI (Auto-fix on); main a7474fd6 = the tested tree. Rebuilt from main, the renderer bundle is `index-BNvSDVrY.js`, the one measured.
- Step 6: `CLAUDE.md` "Engineering Standards — Project Fluidity" (nine rules, each with its check); `COMPLETION.md` (original vs final through the same rig the same day, `final/`; the three-Mac check, `verify/`, with each Mac's pre-Fluidity baseline from the usage log).
- Found in the final comparison, reported not fixed: 1 of 7 runs of a flick in Artists' first second at 50k had a 151 ms frame, mostly paint (COMPLETION §4, backlog 11). Artists settles 0.1–0.2 s later at 30k/50k while painting 0.1–0.5 s sooner. A save at 50k holds the window 78–97 ms
  (was 442–503) but adds +259 to +444 MB for a moment (was +69 to +164): COMPLETION §4.
- Evidence copies: `~/concert-repair/fluidity-2026-12-02/step6/` (logs, run.json, the three run scripts).
- No Mac runs a Fluidity build yet: every real-world result is pending (COMPLETION §6).
- Next: Jake reviews Step 6. After that, only the backlog; no further optimization round.
