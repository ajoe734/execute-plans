# FE Trade Lesson Decision Readback & Governance Review Controls

Task: `FE-TRADE-LESSON-DECISION-READBACK-20261203`  
Repository: `ajoe734/execute-plans`  
Owner: `Antigravity` | Reviewer: `Codex`  
Predecessors:
- `BFF-TRADE-LESSON-DECISION-ACTIONS-20261203` (`ajoe734/pantheon` PR #8382, merge `d012459b8f2b0b0d46b680382360f60269603fe4`)
- `TRADE-LESSON-ORIGINAL-GOVERNANCE-REVIEW-20261203` (`ajoe734/pantheon` PR #8389, merge `68a5c8c172b89b60a11e9d5fc6ab3fae1e7fb949`)

Prior Merged Frontend Source Delivery:
- `ajoe734/execute-plans` PR #1188 (reviewed head `6aef560ca3b41f3d6b697d0debb699f7113c4a6a`, merged on `dev` at `e3b902a03b49cc7580b9783c3d97e8a9b06e0cf5`)
- Read-only original-nine browser replay against #8389 BFF enrichment on PR #1188 (`e3b902a03`): `local-original-nine-zh-TW.json` and `local-original-nine-en-US.json` (nine focused original candidates each, `Proposed`/`已提案`, approval required, no decision yet, truthful disabled actions on read-only build; zero business writes).

## Follow-Up Scoped Repair (Existing Browser Spec + Refresh Tab Persistence)

1. **Existing Browser Spec Migration (`e2e/22-persona-trade-journal.spec.ts`)**:
   - Reused the single existing top-level `test(...)` block inside `test.describe("Persona Trade Journal E2E Flows")` (preserving `targetsExternalE2eEnvironment()` skip guard and `public-build-auth-contract.test.ts` `2 skipped` invariant; no duplicate suite or new release gate).
   - Pinned explicit initial `en-US` locale in `localStorage` (`pantheon.locale`) for deterministic browser assertions and verified bilingual `zh-TW` readback after reload.
   - Preserved Trade Journal navigation, episodes table, detail drawer (`2330.TW`), lifecycle timeline, and `ep-failed-reflection` governed retry command (`Idempotency-Key`, real `Command cmd-retry-test-1` + `Audit audit-1` receipt without `undefined`).
   - Verified normal read-only write policy on the default safe build (`VITE_BFF_REAL_WRITES=false`): `lesson-write-access-notice` is shown and all lesson actions remain disabled with zero mutation POSTs.
   - Migrated the Reflections candidate flow to the actual per-candidate Memory/Governance owner contract (two siblings: sensitive Governance-gated `les-complete-paper-long-1` and ordinary paper `les-complete-paper-long-2`), enabling only the loopback-only `sessionStorage.pantheon.e2e.realWrites="true"` override for the controlled mutation steps: `:submit-review` (`receipt_id`, `governance_decision_id`, `audit`), Governance approval readback on `Refresh`, verified `:decide` (`approval_decision_id`, real `receipt_id`, no `commandId`, no `undefined`), persisted owner receipt readback on ONLY the decided candidate while preserving the pending sibling, and full `page.reload()` focus/readback restoration in both `en-US` and `zh-TW`.
   - Aligned `mockPatterns` and Patterns tab assertions with the canonical `TradePattern = PersonaTradeReflection` contract from `AUDIT-JOURNAL-READS-20261005`.

2. **Refresh Tab URL Persistence (`src/management/components/detail/PersonaTradeJournalTab.tsx`, `PersonaTradeJournalTab.test.tsx`)**:
   - Updated `focusLessonInUrl` and the inner Tabs `onValueChange` handler to include `tab=tradeJournal` alongside `journalTab` and `lesson` in URL search parameters, fixing a real browser reload gap where navigating via `/management/personas/:id` -> click `Trade Journal` -> `Reflections` -> decide/reload would fall back to the parent `Overview` tab instead of restoring the focused lesson directly.
   - Added 1 focused unit test verifying `tab=tradeJournal&journalTab=reflections&lesson=<id>` persistence (18/18 tests passed; all 17 existing tests preserved).

## Independent Patterns Failure Provenance (Not a Product Defect)

- On the pre-#1188 parent, `e2e/22-persona-trade-journal.spec.ts` failed its legacy Patterns expectation (`Earnings catalyst sizing drift` / `14 episodes`).
- Root cause: `AUDIT-JOURNAL-READS-20261005` (`1d5bc8812c119635a1566f485c9191326f0980c3`, owner `Codex`, reviewer `PiAstra`) intentionally changed `TradePattern` to `PersonaTradeReflection` so the Patterns tab renders persisted multi-episode reflection provenance (`reflection_id`, `review_state`, `model`, `attribution`, `mistakes`, `facts_snapshot_ref`) without fabricated confidence or sample counts (covered by unit test `PersonaTradeJournalTab.test.tsx` `"renders saved pattern reflection provenance without fabricated confidence or sample size"`).
- `e2e/22-persona-trade-journal.spec.ts` still carried the pre-Oct-5 mock payload (`pattern_id`, `name`, `sample_size: 14`). It was stale fixture drift, not a product defect in `PersonaTradeJournalTab.tsx`, and is now aligned with the canonical `TradePattern` contract while preserving Patterns coverage.

## Runtime Budget

- **Unchanged from PR #1188**: 100% explicit human/operator driven; zero timers, polling intervals, recurring jobs, emitters, or new client/server writers/storage (`0 B/day`).
- **Reads**: 1 `GET /bff/personas/{persona_id}/trade-reflections` on opening Reflections, plus 1 explicit `GET` on manual Refresh or 1 refetch after a successful `:submit-review` / `:decide` command. Zero per-candidate reads.
- **Writes**: At most 1 `POST` (`:submit-review` or `:decide`) per explicit operator confirmation, reusing the same `Idempotency-Key` across retries of the same dialog attempt.

## Validation Summary

- `eslint --max-warnings=0` on `PersonaTradeJournalTab.tsx`, `PersonaTradeJournalTab.test.tsx`, and `e2e/22-persona-trade-journal.spec.ts`: **exit 0** (0 errors, 0 warnings)
- `tsc -p tsconfig.app.json --noEmit` & `tsc -p tsconfig.agora.json --noEmit`: **exit 0**
- `vitest`:
  - `PersonaTradeJournalTab.test.tsx`: **18/18 passed** (17 existing + 1 URL reload tab persistence test)
  - `src/test/public-build-auth-contract.test.ts`: **82/82 passed** (including external-target `2 skipped` guard for `20-portfolio-book-monitor` + `22-persona-trade-journal`)
  - Persona management suite (9 files including `PersonaDetail.test.ts`, `PersonaFleetPage.test.tsx`, etc.): **192/192 passed**
  - `i18nParity.test.ts` (17) + `i18n.guard.test.ts` (8) + `fullOperationAssembly.test.tsx` (16) + `deploy-safe-defaults.test.ts` (25) + `admitted-dev-pair.test.ts` (4) + `paired-release-workflow.test.ts` (41) + `governance-owner-readonly-detail.test.tsx` (15) + `e2e-auth-helper-session.test.ts` (4): **130/130 passed**
- `npx playwright test e2e/22-persona-trade-journal.spec.ts --project=chromium --reporter=list --trace=off --retries=0` (built with `SAFE_BUILD_MODE` `VITE_BFF_REAL_WRITES=false`): **1/1 passed (8.5s)**
- `git diff --check`: **exit 0** (`dist/`, `playwright-report/`, `test-results/` kept out of git)

## Separate Delivery Status (Source vs Served Pair vs Accepted)

- **Source**:
  - Parent implementation PR #1188 is **merged** on `ajoe734/execute-plans` `dev` (`e3b902a03b49cc7580b9783c3d97e8a9b06e0cf5`).
  - This follow-up PR (`e2e/22-persona-trade-journal.spec.ts` migration + `tab=tradeJournal` reload fix) is locally validated on `task/FE-TRADE-LESSON-DECISION-READBACK-20261203` and ready for independent `Codex` review and merge to `dev`.
- **Served hosted dev pair** (read-only public probe at `2026-12-03T23:27:04Z`):
  - FE: `c3e036c5a1b462a501679b81a518a51c3c15dd82`
  - BFF: `8090f759484aee1559fc1ffd09168edc09dbe10d`
  - Neither Pantheon PR #8389 (`68a5c8c172b89b60a11e9d5fc6ab3fae1e7fb949`) nor FE PR #1188 (`e3b902a03b49cc7580b9783c3d97e8a9b06e0cf5`) is served on hosted dev yet.
- **Hosted acceptance (AC3)**: **Not accepted (`external_wait`)** — zero hosted business mutations performed; retains its existing hosted `external_wait` pending exact paired dev deployment serving both PR #8389 and the merged FE commits.
