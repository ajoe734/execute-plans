# Original chair review readback

The existing Research row and original issuing/reviewing meeting cards now distinguish a submitted note from a chair review that did not take effect. They explain the recorded criterion mismatch and the chair's next step, retain the original issuing link, and link to the exact reviewing meeting with the same original action focused. Only the optional, matching current-revision diagnostic enables this wording. Effective Research dispositions retain their existing meanings.

Meeting cards expose the frozen meeting snapshot and readable original-ticket progress as “開會當時 / 目前” or “At the meeting / Currently” in the ordinary card body. For Chengchuan's 11/30 meeting, this separates the unsubmitted revision 0 snapshot from the revision 1 submitted on 12/2. Missing current state, version or submission time is explicit. Historical failed attempts are factual meeting records and never become a current disposition by themselves.

The existing `meetingDisplay` aggregate formatting and translation keys are retained. Unclassified rejection counts now say “交辦或審查未生效” / “assignment or review did not take effect”; an aggregate cannot establish a business return. The adjacent `meetings.test.tsx` expectation change is limited to this intended bilingual wording.

## Validation

`evidence.json` records terminal exits and scope. 243 tests passed across eight suites, plus all 16 existing/new meeting follow-through Playwright cases. The four new cases navigate the original Research → issuing meeting → reviewing meeting flow, the meeting history list, and the 11/30 history card in both languages at 390 and 1440 pixels. They assert visible wording, selected locale, destination URLs, source-derived revisions, no horizontal overflow, no business writes, and no per-card ticket read. Existing operator/viewer journeys also pass. Typecheck and scoped ESLint pass; ESLint reports 25 existing Fast Refresh warnings in `Lists.tsx`.

The scoped ESLint command names:

```sh
npx eslint src/lib/bff-v1/meetings.ts \
  src/management/pages/researchPresentation.ts src/management/pages/Lists.tsx \
  src/management/pages/meetings/MeetingActionCards.tsx \
  src/management/pages/ResearchList.test.tsx \
  src/management/pages/meetings/MeetingActionCards.test.tsx \
  src/management/pages/meetings/meetings.test.tsx \
  src/i18n/locales/zh-TW.ts src/i18n/locales/en-US.ts \
  e2e/meeting-action-followthrough.spec.ts
```

Runtime logs and fixture screenshots remain outside git at the directory recorded in the manifest. Fixture screenshots are local contract evidence. They are not hosted proof.

## Exact paired hosted acceptance: pending

The candidate must first pass independent review, merge to `dev`, and travel through the existing Pantheon release mechanism. Do not publish a candidate directly, enable real writes, or treat the current host as this candidate. At the readback recorded in the manifest, deployed FE `244849e91…` advertised backend `56922d9d…`, while `/bff/version` returned `85042466…`. No exact candidate pair or fresh authorized hosted acceptance is claimed.

After the governed release, use the existing authorized credential injection, the exact release FE/BFF hashes, and the existing Playwright hosted login helper. The added opt-in journey blocks business writes, checks both pair identities before/after, disables credentialed screenshots/traces/video, checks the authenticated operator/tenant, and logs out. It navigates the same original work in both languages and widths:

```sh
PANTHEON_FE_BASE_URL=https://app.dev.mvl-cap.tw \
PANTHEON_CREDENTIALED_PLAYWRIGHT_NO_ARTIFACTS=1 \
ORIGINAL_CHAIR_HOSTED=1 \
npx playwright test e2e/meeting-action-followthrough.spec.ts \
  --project=chromium --grep '@approval-hosted original chair readback'
```

Required runtime variables: `MEETING_ACTION_EXPECTED_FE`, `MEETING_ACTION_EXPECTED_BFF`, `MEETING_ACTION_TENANT_ID`, `PANTHEON_BFF_DEV_LOGIN_OPERATOR_A_CLIENT_ID`, and `PANTHEON_BFF_DEV_LOGIN_OPERATOR_A_CLIENT_SECRET`. Credentials remain runtime-only; never put them in this record or command output. The runner fails if original source states changed instead of asserting stale fixture facts as current reality. Read and record the actual source in that case.

Return the release identity, authorized fresh navigation result, original ticket/card text, and any remaining business outcome to `PERSONA-CYCLE-RECONNECT-HOSTED-ACCEPTANCE-20261112`. This UI change does not itself perform or prove an effective chair review. There are no new scheduled runs, stored rows, or product writes (0/day).
