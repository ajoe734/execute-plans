# FE Trade Lesson Decision Readback & Governance Review Controls

Task: `FE-TRADE-LESSON-DECISION-READBACK-20261203`  
Repository: `ajoe734/execute-plans`  
Owner: `Antigravity` | Reviewer: `Codex`  
Predecessors:
- `BFF-TRADE-LESSON-DECISION-ACTIONS-20261203` (`ajoe734/pantheon` PR #8382, merge `d012459b8f2b0b0d46b680382360f60269603fe4` — verified ancestor of hosted BFF `468294c346e43efaa19beb8d00b2954da4873487`)
- `TRADE-LESSON-ORIGINAL-GOVERNANCE-REVIEW-20261203` (`ajoe734/pantheon` PR #8389, merge `68a5c8c172b89b60a11e9d5fc6ab3fae1e7fb949` — verified ancestor of hosted BFF `468294c346e43efaa19beb8d00b2954da4873487`)

Merged Frontend Source Deliveries:
- `ajoe734/execute-plans` PR #1188 (reviewed head `6aef560ca3b41f3d6b697d0debb699f7113c4a6a`, merged on `dev` at `e3b902a03b49cc7580b9783c3d97e8a9b06e0cf5` — verified ancestor of hosted FE `1f228445b71639d45729e6420c54a040d8726f6b`)
  - Read-only original-nine browser replay against #8389 BFF enrichment on PR #1188 (`e3b902a03`): `local-original-nine-zh-TW.json` and `local-original-nine-en-US.json` (nine focused original candidates each, `Proposed`/`已提案`, approval required, no decision yet, truthful disabled actions on read-only build; zero business writes).
- `ajoe734/execute-plans` PR #1189 (reviewed head `a2561e1c8df8939d0f6e1562919e29b0d339982a`, merged on `dev` at `8f1ad63466512afbe73f6aa7e398a76e11a9e3e0` — verified ancestor of hosted FE `1f228445b71639d45729e6420c54a040d8726f6b`; zero source changes to touched Trade Journal files between `8f1ad6346` and `1f228445b`).

## Hosted Acceptance Proof (AC3, 2026-12-08)

Both `functional` and `hosted` canonical completion tracks are `done` (`hosted` recorded by `Human/Ops` at `2026-12-08T13:22:25Z`).

### Served Hosted Dev Pair & Bookend Integrity

- **Observed at**: `2026-12-08T13:21:28.281Z` (bookend pre/post identical) and re-checked read-only at `2026-12-08T13:25:21Z`
- **Frontend (`https://app.dev.mvl-cap.tw/deployment.json`)**:
  - `frontendSha`: `1f228445b71639d45729e6420c54a040d8726f6b` (ancestor of PR #1188 `e3b902a03` and PR #1189 `8f1ad6346`)
  - `deploymentState`: `accepted` (`deployedAt`: `20261208T122401Z`, `acceptedAt`: `2026-12-08T12:27:32Z`, `probes`: `candidatePreSwitch=passed`, `postSwitch=passed`, `rollbackRequired=false`)
  - `profile`: `operator-live` (`VITE_BFF_MODE=live`, `VITE_BFF_FALLBACK=strict`, `VITE_BFF_REAL_WRITES=true`, `VITE_BFF_ALLOW_DEV_STUB_WRITES=false`, `VITE_BFF_EMBEDDED_BEARER_TOKEN=false`)
  - `pairId`: `dc0ad8c7e3e80fce056b56aa7db5ed1f79876c12a75507add3d9f1f4724f2f35`
  - `releaseCandidateId`: `e46aaa68da9cd782d5d84e9c98dd2ede961dfb97aa6509f504f78e1e0525a2d1`
  - `Pantheon FE-BFF Integration Gate`: run [`48050598380`](https://github.com/ajoe734/execute-plans/actions/runs/48050598380) (`success`)
- **Backend (`https://api.dev.mvl-cap.tw/bff/version`)**:
  - `source_commit_sha`: `468294c346e43efaa19beb8d00b2954da4873487` (ancestor of Pantheon PR #8382 `d012459b8` and PR #8389 `68a5c8c17`)
  - `image_digest`: `sha256:be83e0497f77bcfaea19dc3fcdca08293bb755e93206ab2433e9a984ce5d364c`
- **Controller run reference**: [`ajoe734/pantheon` run `48039381445`](https://github.com/ajoe734/pantheon/actions/runs/48039381445) (`Deploy dev under shared environment lease`: `success`; see Residual Findings below for the outer `Admit and switch exact FE/BFF release` job conclusion).

### Read-Only Chromium Readback Results

- **Session**: Authenticated `operator` in `tenant-dev` (`GET /bff/me` -> `200`).
- **Strict read-only enforcement**: `read_only_enforced: true`, `non_read_attempts: []`, `bff_non_200_404: []`, `bff_request_count: 64`, `bookend_identical: true`. Zero hosted business mutations were executed.
- **Original candidates verified (9/9 matched against backend Memory/Governance probe `backend-probe-hosted-readback.json`)**:
  - `persona-6507750312870d03a241` (`zh-TW`, 5/5 original candidates: `04bb1caa-c074-496e-ba15-1dfac47201d5`, `4150a6d6-c6bf-42ef-8bad-a1a2f678ffc7`, `51dc4653-f5b9-4549-923d-70ee0ab3f1f1`, `5297cf82-77c6-481d-9627-0fcef0a6423f`, `b931d813-c4d1-4fb9-8e7e-801f14c1c973`): every candidate rendered badge `已提案` (`review_state=proposed`), Governance notice `認可前須先取得治理核准。請先提交治理審查；駁回與隔離仍可獨立執行。` (`governance_status=not_requested`, `endorsement_ready=false`), actionable controls (`提交治理審查`, `駁回`, `隔離` enabled on `operator-live`; `認可` gated/disabled), `has_receipt_el=false`, zero crash / `undefined` / `NaN` / unavailable banners.
  - `persona-2448c7053e33ea48da47` (`zh-TW`, 4/4 original candidates out of 6 total cards: `0a2121e9-a9c8-4ac6-8450-d84fbeeb4d0f`, `3bbdf2e9-2c4b-4ca7-afc8-6a32d42d23da`, `851b15ae-f49c-4ce6-8437-eb4941a2123d`, `afd6f770-7b2c-4fe2-a32b-ee748b0cb3ce`): every original candidate matched backend Memory/Governance state with badge `已提案`, identical Governance notice, gated `認可` control, `has_receipt_el=false`, and zero UI errors.
- **Full `page.reload()` focus persistence**:
  - URL `/management/personas/persona-6507750312870d03a241?tab=tradeJournal&journalTab=reflections&lesson=04bb1caa-c074-496e-ba15-1dfac47201d5` preserved Trade Journal -> Reflections -> focused lesson after `page.reload()` (`focusedRenderedAfterReload: true`, zero crash / `undefined` / `NaN`).
  - Note: Although the screenshot file is named `03-trade-journal-reload-en-US.png`, the browser rendered in the default `zh-TW` locale (`badgeText="已提案"`). Bilingual `en-US` and `zh-TW` rendering is verified by `PersonaTradeJournalTab.test.tsx`, `e2e/22-persona-trade-journal.spec.ts`, and the local original-nine replay (`local-original-nine-en-US.json`).

### Hosted Proof Artifact Manifest

- **Committed verbatim summary (in this directory)**:
  - `docs/deployment/evidence/FE-TRADE-LESSON-DECISION-READBACK-20261203/frontend-browser-readback-summary.json` — SHA-256 `c439ee44f121bee266e27652f29f9bf5f0d92faf4e7acc3326a531c076543e39`
- **External host artifacts (kept outside git)**:
  - `/home/chloe_ong_dev_cctech_support_com/code/pantheon-artifacts/TRADE-LESSON-HOSTED-ACCEPTANCE-20261208/frontend-browser-readback-summary.json` — SHA-256 `c439ee44f121bee266e27652f29f9bf5f0d92faf4e7acc3326a531c076543e39`
  - `/home/chloe_ong_dev_cctech_support_com/code/pantheon-artifacts/TRADE-LESSON-HOSTED-ACCEPTANCE-20261208/backend-probe-hosted-readback.json` — SHA-256 `fd8e1e538583285b3fb8dabafeb82a4f2f970590cbb0eb073b30167ee3233bf1`
  - `/home/chloe_ong_dev_cctech_support_com/code/pantheon-artifacts/TRADE-LESSON-HOSTED-ACCEPTANCE-20261208/01-trade-journal-persona-650775-zh-TW.png` — SHA-256 `75d0855ac280b4ca7e5c4e2c7ce5268a34909115d37ed352cd9f175e92753c73`
  - `/home/chloe_ong_dev_cctech_support_com/code/pantheon-artifacts/TRADE-LESSON-HOSTED-ACCEPTANCE-20261208/02-trade-journal-persona-2448c7-zh-TW.png` — SHA-256 `6645df10a68f7fec1491fea296f83a7d6fa2b0629037dcad4bbbac16186819d3`
  - `/home/chloe_ong_dev_cctech_support_com/code/pantheon-artifacts/TRADE-LESSON-HOSTED-ACCEPTANCE-20261208/03-trade-journal-reload-en-US.png` — SHA-256 `4b18ca678eec4b83a75f596bf9bd923ac371a4b95337d481a77cf1873691c5f9`

## Prior Scoped Repair Summary (PR #1189, Merged `8f1ad6346`)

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
- `e2e/22-persona-trade-journal.spec.ts` was aligned with the canonical `TradePattern` contract in PR #1189 while preserving Patterns coverage.

## Runtime Budget

- **Unchanged from PR #1188 / #1189**: 100% explicit human/operator driven; zero timers, polling intervals, recurring jobs, emitters, or new client/server writers/storage (`0 B/day`).
- **Reads**: 1 `GET /bff/personas/{persona_id}/trade-reflections` on opening Reflections, plus 1 explicit `GET` on manual Refresh or 1 refetch after a successful `:submit-review` / `:decide` command. Zero per-candidate reads. Hosted read-only Chromium check across two personas + reload observed 64 total read-only BFF requests (including shared shell chrome) and 0 mutation requests.
- **Writes**: At most 1 `POST` (`:submit-review` or `:decide`) per explicit operator confirmation, reusing the same `Idempotency-Key` across retries of the same dialog attempt. Zero writes during hosted AC3 acceptance.

## Validation Summary

- **PR #1189 merged source validation** (`a2561e1c8`, zero changes to touched product/test files since):
  - `eslint --max-warnings=0` on `PersonaTradeJournalTab.tsx`, `PersonaTradeJournalTab.test.tsx`, `e2e/22-persona-trade-journal.spec.ts`: **exit 0**
  - `tsc -p tsconfig.app.json --noEmit` & `tsc -p tsconfig.agora.json --noEmit`: **exit 0**
  - `vitest`: `PersonaTradeJournalTab.test.tsx` (**18/18**), `public-build-auth-contract.test.ts` (**82/82**), persona management suite (**192/192**), i18n/assembly/deploy guards (**130/130**)
  - `npx playwright test e2e/22-persona-trade-journal.spec.ts --project=chromium`: **1/1 passed (8.5s)**
- **This hosted-proof record PR** (on `dev` `1f228445b`, docs/evidence-only, zero product/test source changes):
  - `python3` JSON parse on `evidence.json` + `frontend-browser-readback-summary.json`: **exit 0**
  - SHA-256 byte-identity check on `frontend-browser-readback-summary.json`: **exact match** (`c439ee44f121bee266e27652f29f9bf5f0d92faf4e7acc3326a531c076543e39`)
  - Ancestry checks (`git merge-base` for FE PR #1188/#1189 in `1f228445b`, GitHub compare API for BFF PR #8382/#8389 in `468294c34`, `git log` confirming 0 commits on touched Trade Journal files since PR #1189): **exit 0**
  - `python3 scripts/git/check_generated_files.py` on all 3 scoped files: **exit 0**
  - `git diff --check`: **exit 0** (full `Branch CI Gate` runs on the PR in GitHub Actions)

## Separate Delivery Status (Source vs Served Pair vs Accepted)

- **Source**:
  - PR #1188 (`e3b902a03b49cc7580b9783c3d97e8a9b06e0cf5`) and PR #1189 (`8f1ad63466512afbe73f6aa7e398a76e11a9e3e0`) are **merged** on `ajoe734/execute-plans` `dev`.
  - This PR records the AC3 hosted acceptance proof under `docs/deployment/evidence/FE-TRADE-LESSON-DECISION-READBACK-20261203/` for independent `Codex` review and merge before final owner `done`.
- **Served hosted dev pair**:
  - FE: `1f228445b71639d45729e6420c54a040d8726f6b` (`app.dev.mvl-cap.tw/deployment.json` reports `deploymentState: "accepted"`, `acceptedAt: 2026-12-08T12:27:32Z`, FE integration gate `48050598380` passed; ancestor of PR #1188 and PR #1189).
  - BFF: `468294c346e43efaa19beb8d00b2954da4873487` (`/bff/version` live; ancestor of Pantheon PR #8382 and PR #8389).
- **Hosted acceptance (AC3)**:
  - **Accepted (read-only)** (`completion_tracks.hosted = done`, verified `2026-12-08T13:21:28Z` in real headless Chromium across 9/9 original candidates and full `page.reload()` focus persistence, 0 non-read requests, 0 non-200/404 BFF errors, bookend identical).

## Residual Findings

1. **Outside-scope deploy-controller finding (RC1 / `nonprod-deploy.yml`)**: While `https://app.dev.mvl-cap.tw/deployment.json` reports `deploymentState: "accepted"` (`acceptedAt: 2026-12-08T12:27:32Z`, `candidatePreSwitch=passed`, `postSwitch=passed`, `rollbackRequired=false`) and `Deploy dev under shared environment lease` succeeded, the outer `ajoe734/pantheon` `nonprod-deploy.yml` run `48039381445` job `Admit and switch exact FE/BFF release` concluded `failure` on steps `Verify and seal admitted final candidate`, `Compensate rejected release to exact hosted baseline`, and `Enforce accepted or proven compensated outcome`. Recorded explicitly for coordinator RC1 tracking.
2. **Non-blocking screenshot locale naming note**: `03-trade-journal-reload-en-US.png` rendered in default `zh-TW` locale (`已提案`) during the reload focus check; bilingual `en-US` and `zh-TW` rendering remains verified by unit tests, Playwright E2E, and local loopback replay.
