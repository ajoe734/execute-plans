# FE Trade Lesson Decision Readback & Governance Review Controls

Task: `FE-TRADE-LESSON-DECISION-READBACK-20261203`  
Repository: `ajoe734/execute-plans`  
Owner: `Antigravity` | Reviewer: `Codex`  
Predecessors:
- `BFF-TRADE-LESSON-DECISION-ACTIONS-20261203` (`ajoe734/pantheon` PR #8382, merge `d012459b8f2b0b0d46b680382360f60269603fe4`)
- `TRADE-LESSON-ORIGINAL-GOVERNANCE-REVIEW-20261203` (`ajoe734/pantheon` PR #8389, merge `68a5c8c172b89b60a11e9d5fc6ab3fae1e7fb949`)

## What Changed

1. **Typed client (`src/lib/bff-v1/tradeJournal.ts`)**:
   - Added typed per-candidate owner fields (`review_state`, `receipt`, `memory_review`, `governance_review`, `lesson_candidate_id`, `reflection_version`, `target_env`) and canonical candidate ID resolution (`lesson_candidate_id || id`).
   - Kept `CommandReceipt` / `CommandResponse` backwards-compatible with older command consumers while exposing `receipt_id`, `review_state`, `receipt`, `governance_decision_id`, `governance_decision`, and `meta.audit`.
   - Extended `submitLessonReview`, `decideLesson` (retaining legacy 5th string `varianceAttribution` signature), and `retry` to accept optional `idempotencyKey`, `approvalDecisionId`, and `deploymentPlanRef`. Canonical decision verb normalization (`endorsed` -> `endorse`, etc.) remains strictly in the BFF.

2. **Reflections Controls & Owner Readback (`src/management/components/detail/PersonaTradeJournalTab.tsx`)**:
   - Replaced parent `ref.review_state === "proposed"` gating with per-candidate owner readback (`c.review_state` + `c.memory_review`). Handled siblings display their translated state and persisted owner receipt (`operator_id`, `action`, `decided_at`, `reason`, `audit_receipt_id`) with zero mutation controls while pending siblings keep their own actions.
   - Missing or unavailable Memory owner state fails closed with actionable translated feedback and zero mutation buttons (never inventing candidate states or falling back to `ref.review_state`).
   - Exposed the already-exported `tradeJournal.submitLessonReview` action for authorized operators on qualifying sensitive candidates (`governance_review.required === true` and not yet pending/approved), accepting natural `zh-TW` or `en-US` rationales, linking directly to `/management/governance/:decisionId`, and persisting `journalTab=reflections&lesson=<candidateId>` in URL query params so reload/return focuses the exact original lesson.
   - Verified endorsement forwards only the owner-confirmed `governance_review.decision_id` when Governance approval is required and ready; Reject and Quarantine remain independent; `deployment_plan_ref` input appears only for `canary`/`live` promotion.
   - Command toasts use real `receipt_id` / `commandId` / `audit_receipt_id` / `governance_decision_id` / `meta.audit.record_ref` (never `undefined`), confirm persisted state only when returned by the owner, reuse the same `Idempotency-Key` across retries of a failed attempt, translate BFF/Memory denial codes, and warn on post-command readback failure.
   - Preserved operator-role (`operator|approver|admin|reviewer`) and `writeAllowed` write-gate defaults so read-only viewers see zero mutation controls and write-disabled deployments render read-only actionable state.

3. **Bilingual Translations (`src/i18n/locales/en-US.ts`, `src/i18n/locales/zh-TW.ts`)**:
   - Reused existing labels (`status.*`, `actions.*`, `personaTools.enum.state.*`, `memoryReview.statuses.merged`, `agora.learning.memory.quarantine`) and added 1:1 symmetric `persona.tradeJournal.*` translations.

4. **Focused Tests (`src/management/components/detail/PersonaTradeJournalTab.test.tsx`)**:
   - Preserved all 7 existing tests and added 10 focused tests covering sibling gating (en-US/zh-TW), real `receipt_id` without `undefined`, URL refresh return, async/older consumers & `retry`, Governance submission -> link -> return -> endorsement, retry `Idempotency-Key` stability & readback warning, missing/unavailable Memory & Governance owners, read-only & write-disabled defaults, canary `deployment_plan_ref` + denial translation, and ordinary `tradeJournal` client HTTP behavior.

## Runtime Budget

- **Cadence**: 100% explicit human/operator driven; zero timers, polling intervals, recurring jobs, emitters, or new client/server writers.
- **Reads**: 1 `GET /bff/personas/{persona_id}/trade-reflections` on Reflections tab load, plus 1 `GET` on manual Refresh or 1 refetch after a successful `:submit-review` / `:decide` command (plus existing episode `GET` only if the detail drawer is open). Zero per-candidate reads.
- **Writes**: At most 1 `POST` (`:submit-review` or `:decide`) per explicit operator confirmation, reusing the same `Idempotency-Key` across retries of the same dialog attempt.
- **Storage**: 0 B/day added (no `localStorage`/`sessionStorage`/IndexedDB writes; lesson return focus uses URL query parameters only).

## Validation Summary

- `eslint --max-warnings=0` on all 5 touched TS/TSX files: **exit 0** (0 errors, 0 warnings)
- `tsc -p tsconfig.app.json --noEmit` & `tsc -p tsconfig.agora.json --noEmit`: **exit 0**
- `vitest` (`PersonaTradeJournalTab.test.tsx` 17, `i18nParity.test.ts` 17, `i18n.guard.test.ts` 8, `fullOperationAssembly.test.tsx` 16, `governance-owner-readonly-detail.test.tsx` 15, `admitted-dev-pair` / `deploy-safe-defaults` / `paired-release-workflow` 70): **143/143 passed**
- `VITE_BFF_MODE=live VITE_BFF_BASE_URL=https://api.dev.mvl-cap.tw VITE_BFF_FALLBACK=strict VITE_BFF_REAL_WRITES=false npm run build`: **exit 0** (`dist/` removed afterwards)
- `git diff --check`: **exit 0**

## Separate Delivery Status (Source vs Served Pair vs Accepted)

- **Source**: Implemented and locally validated on `task/FE-TRADE-LESSON-DECISION-READBACK-20261203`; awaiting independent `Codex` review and merge to `ajoe734/execute-plans` `dev`.
- **Served hosted dev pair** (read-only public probe at `2026-12-03T21:52:43Z`):
  - FE: `c3e036c5a1b462a501679b81a518a51c3c15dd82`
  - BFF: `8090f759484aee1559fc1ffd09168edc09dbe10d`
  - Neither PR #8389 (`68a5c8c172b89b60a11e9d5fc6ab3fae1e7fb949`) nor this FE PR is served yet.
- **Hosted acceptance**: **Not accepted** (zero hosted mutations performed). Must be verified read-only on an exact paired dev release serving both PR #8389 and this FE merge commit.
