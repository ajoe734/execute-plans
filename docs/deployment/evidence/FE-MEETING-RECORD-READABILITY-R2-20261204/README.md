# Meeting historical record readability R2

Task: FE-MEETING-RECORD-READABILITY-R2-20261204. Owner: Antigravity (reassigned from Codex after durable quota exhaustion; preserves original Codex source trail). Reviewer: Codex2.

Reopen fix (`DEC04_CLOSED_MEETING_WRONGLY_HIDDEN`, after `DEC04_ACTUAL_CENTER_HIDDEN_FAILED_COUNT`): `meetingDisplay.ts` now aligns `isFailedMeeting` and `isTerminalMeetingStatus` with Consultation's `_effective_status` / stored terminal contract. Stored terminal statuses (`closed`, `completed`, `refused`, `cancelled`, `canceled`) are never classified as execution-failed even if a lingering raw `execution_state.status` is `dead_letter` (such as closed MT-1 `mtg-ce73f5966e7f23be` with 2 rounds, 1 proposal, and dissent); when `effective_status` is present on an active meeting it takes precedence, while legacy active responses missing `effective_status` retain raw `execution_state` fallback. Closed meetings stay in History with their real conclusion, while their background execution state remains inspectable inside the existing collapsed `Record details` (`紀錄詳情`) disclosure. `summarizeHiddenFailedMeetings` continues counting disjoint owner-excluded `summary.dead_letter_count` (> 0, ignored for `gate_panel`) plus locally hidden active failed rows matching `typeFilter` (all 2, MT-2 1, MT-6 0), hiding the banner at 0 unless `include_failed=true` and using lower-bound copy when paginated. No new fetch or backend change is introduced. Codex2 must independently review the resulting exact PR #1191 head.

Execution failures now use a neutral bilingual label in the row/detail badge and failed-filter messages. Saved rounds remain readable; no failure-round number is inferred from the last saved position. Explicit round zero is preserved, and absent/invalid round numbers say that the round was not recorded. The existing failed category, list grouping and one-read behavior stay intact.

Closed/failed meeting Search excerpts identify themselves as evidence received at meeting time and state that this record does not include current source verification. Existing unavailable status remains authoritative. Unavailable-reference diagnostics and retained source text live inside the existing source details; excerpt citations remain accessible, including HTTP(S) links. No wording, ID, locale, source name or 404 classifies evidence as test data. Current Search eligibility and formal model admission continue to be decided by their owners.

Only existing frontend render paths and translations change. No new API request, timer, storage write, backend projection or archival mutation is introduced. The existing BFF detail request still supplies every field used here.

## Local evidence

`evidence.json` records validation and the source file digests. `original-shapes.json` is a bounded reconstruction from the supplied operator observation, not a full payload capture or a new hosted read. Original round counts, execution states, item kinds, unavailability reasons and visible archived excerpts are retained; topic, roster and discussion prose in that browser fixture are explicitly synthetic. The focused Vitest cases use the same three original shapes and separately cover late/zero/unknown rounds, closed/REVIEW cards, legitimate same-phrase evidence and operator/viewer protections.

Reproduce after `npm ci --no-audit --no-fund`:

```sh
npm run test -- src/management/pages/meetings/meetings.test.tsx src/management/pages/meetings/MeetingActionCards.test.tsx src/lib/bff-v1/meetings.test.ts src/lib/v5/management/__tests__/i18nParity.test.ts
npm run typecheck
VITE_BFF_MODE=live VITE_BFF_BASE_URL=https://api.dev.mvl-cap.tw VITE_BFF_FALLBACK=strict VITE_BFF_REAL_WRITES=false npm run build
node docs/deployment/evidence/FE-MEETING-RECORD-READABILITY-R2-20261204/browser-check.mjs
```

The browser runner owns and closes its local preview server and Chromium. It uses contained loopback auth and intercepted responses, blocks writes, verifies the actual zero-summary/two-returned unfiltered hidden count (`2`), filtered `type=MT-2` (`1`), `type=MT-6` (`0`), and mixed `closed` + raw `dead_letter` case `mtg-ce73f5966e7f23be` (stays in History before/after toggling, absent from Upcoming, real `proposals_issued` conclusion and `dead_letter` readable in `Record details`), and asserts one detail GET per visit. `browser/readback.json` contains four completed sessions (en-US/zh-TW × 390/1440px); screenshots show the opened historical sources. These results do not establish hosted acceptance or current source eligibility.

## Handoff to existing Persona/meetings hosted acceptance

Use this reviewed PR's immutable source head from the canonical handoff. The supervisor integrator merges after Codex2 approves; the coordinator performs the existing paired hosted acceptance when that source is actually served. Do not create another meeting or redo the original records.

1. Before the signed-in read, fetch `https://app.dev.mvl-cap.tw/deployment.json` and `https://api.dev.mvl-cap.tw/bff/version` with cache disabled. Retain frontendSha, bffCommit, releaseAdmission.controller.runId, and source_commit_sha. Confirm bffCommit equals source_commit_sha; require live/strict mode and real writes false. Verify the served frontend contains the reviewed source (merge ancestry/release provenance). A successful local build or an open PR is insufficient.
2. Start with an operator in zh-TW at `https://app.dev.mvl-cap.tw/management/meetings`. Record the default hidden-failure count/message, expand the existing failed toggle, and inspect the Qinghe failure badge. None may say 未開成. Open its ordinary detail link. Confirm the closed and REVIEW card/outcome categories remain readable. Repeat label checks in en-US; no message may say did not convene.
3. Read these exact original URLs, also exercising direct navigation:
   - `https://app.dev.mvl-cap.tw/management/meetings/mtg-4aa14e1dff8715bf`
   - `https://app.dev.mvl-cap.tw/management/meetings/mtg-b6daec0bc86b1651`
   - `https://app.dev.mvl-cap.tw/management/meetings/mtg-c7bc36c4e4522551`
4. Pair each visible detail with its existing GET `/bff/management/meetings/<id>` response in the same authenticated session. Retain only bounded execution/current-round fields, saved round numbers/position counts, source kinds/status/provenance fields, and the rendered source text. Qinghe's archived observation is in_round + effective execution_failed + dead_letter, missing precise failure round, and two positions in saved round 1. Both saved positions must remain readable; a failure-round claim must not be fabricated. The other two observations have two saved rounds with two positions each. If current owner data differs, record the difference instead of rewriting history to match a fixture.
5. Open each discussion citation and the existing Sources and agenda section. For original Qinghe and Chengchuan, check all three frozen Search excerpts: meeting-time label, current-verification-absent statement, intact original excerpt and accessible citations/source details. For manual redo b6daec0bc86b1651, all three status=unavailable registry entries must show unavailable content; open Source details to inspect the raw 404 diagnostics. Do not treat any of these records as test-origin or ineligible without a trusted explicit owner projection. A legitimate record containing the same phrase must receive the same neutral historical treatment.
6. Repeat both locales at desktop/mobile width, and repeat read-only viewer access. Keep identity reveal, review and other write protections in place. Inspect a known late-round record (original #8215 acceptance register), explicit round-zero record, and a missing-round record if available; preserve their owner values and unknowns. Do not trigger new convening, review submission or source verification requests for this readback.
7. Count request deltas: the page still uses the original list/detail reads; opening sources/citations must not issue additional requests or persist new state. Never enable real writes. Existing shell/auth traffic should be recorded separately from meeting reads.
8. Re-fetch deployment.json and bff/version after all three reads and require the exact same coherent FE/BFF/root pair as before. If it changed, discard that acceptance batch and repeat under one pinned pair. Attach bounded before/after identities, all three URL readbacks, and the reviewer/source head to the existing Persona/meetings hosted acceptance record.

Historical baseline only: Root 47248920073, FE 8f1ad63466512afbe73f6aa7e398a76e11a9e3e0, BFF 1ef7e957ac5489737a103ef44dc6312b6d23bec4. The new deployment is expected to have a new frontend/root identity; do not use the old root as a requirement for the new acceptance.
