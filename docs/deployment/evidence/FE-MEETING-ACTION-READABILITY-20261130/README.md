# Meeting action readability — candidate evidence

Task: FE-MEETING-ACTION-READABILITY-20261130. Owner: Codex2. Current independent reviewer: Codex.

## Reopened outer-page header repair

The coordinator's full-page candidate witness (`candidate-browser-full.json`, `roles.operator.headingContext`, beside the source records below) rejected head `83feefce9`: the shared card was neutral, but the actual h1 still said `research_note` and its subtitle presented the chair's Persona ID as a required human role with decision type `single`.

The existing `HumanGateDetail` outer header now uses the shared deliverable formatter for the work title and the authorized action row's localized state. Authored titles remain intact. Original work IDs, title, summary, owner and required actor are available in explicitly labelled expandable details. Generic required-role/decision-type defaults, approval blockers, consequences, signatures and decision history are omitted for `meeting_action`. This avoids labelling the fallback's synthetic `single` default as an original source decision. The shared action card continues to show the actual ownership, next actor, requirements, evidence and permitted response controls. Raw owner material follows the shared unrevealed-identity boundary. Other gate kinds retain their existing header and decision rendering.

The added regressions inspect the actual level-one heading and its subtitle for the ordinary operator canonical-ticket fallback and both human submission and Persona input-request DTOs in both locales. Normal-route browser coverage includes the outer header, human response permission, submitted readback, original W48 link and criterion, unrelated viewer 404, expanded audit values, and no overflow at 1440/390. The same opt-in hosted check now inspects the full-page h1/status and denied viewer page. This candidate still requires Codex's independent final-head proof and supervisor integration; no worker merge or hosted acceptance is claimed.

## Reopened response-prompt repair

The coordinator's settled candidate read (`candidate-browser-settled.json` beside the source witnesses below) reproduced a false personal call to action on the original open Persona work order. Its owner and next actor were correctly shown as the chair, and the operator had no response form, but the heading still said the work needed the reader's response. That candidate failed acceptance; the earlier browser assertions checked the form and missed the misleading heading.

The canonical Inbox fallback now avoids inventing a human-input transition for a non-actionable Persona ticket. The shared card uses the same permitted-response condition for its heading and form, including after a successful response. A readable ticket or transition name alone grants no permission. Human assignee `submit` and requested human `provide_input` still use the BFF's scoped `can_respond` projection. Other readers see the neutral work-order heading and the actual next actor in the existing shared row. No ACL or write behavior changed.

New regressions exercise the ordinary operator deep link with the redacted hosted Persona ticket, genuine human submission and input-request recipient projections versus denied readers, both locales, and the return to a neutral heading after input is saved. The existing normal-route and opt-in hosted browser checks now explicitly reject a personal response heading on the open Persona work order. Revision commands and terminal outcomes are in `evidence.json`; previous candidate checks are retained as historical evidence. The revised candidate still requires independent review, integration and a credentialed read of the actually served pair.

The existing meeting action row now resolves the authorized returned name or the same role/number used by the discussion, labels Persona versus human execution, translates known deliverables and capability reasons, and shows due/review, result and next actor before the full source requirements. Each source sentence remains visible; the complete unchanged acceptance criterion is expandable. Dates use the existing UTC formatter. A structured relative next review stays relative, with its source scope and no invented deadline. Authored titles, criteria, reasons and other free text remain source text; there is no model translation or hardcoded W48 requirement in product code.

Prior/adopted actions and the existing Human Inbox form use the same row. Inbox list DTOs retain returned owner/next-actor names and roles. Inbox detail reuses its existing single meeting-detail read to obtain the authorized meeting context, including after canonical ticket fallback. This adds no per-row lookup, participant enumeration, endpoint, persistence, queue or business write. Existing transitions, revision/idempotency handling and readback remain in place. Submitted evidence remains distinct from independent acceptance. Original action/ticket IDs, source state, enum values and owner-permitted identities remain in expandable technical details. Unrevealed owner and next actor are projected before rendering those details.

## Source witness and fixture boundary

Inspected coordinator source records under `/home/chloe_ong_dev_cctech_support_com/pantheon-acceptance-evidence/meeting-followthrough-20261130.1uo81kGt`: `browser-journey.json`, `original-owner-display.json`, `cap-and-schedule.json`, `hosted-read.json`, and the source execution packet. They establish the actual seven-sentence criterion (baseline lookup, reproducible pool-health calculation with missing-input fallback, traceable existing evaluation or documented absence, and the reporting/evidence distinction and prohibition on new backtests/trading writes), owner=chair, allowed research note versus advisory-only risk reviewer, and the original Human Inbox link target. `w48-redacted.json` preserves that criterion wording with only the artifact identifier redacted and uses redacted meeting/ticket/persona identifiers. Operator and unrelated-viewer responses are separate projections. The historical fixture retains W47 minutes without manufacturing an adopted action. These fixtures are local response-boundary coverage, not a fresh live replay.

The public hosted identity was re-read on 2026-11-30: FE `14c5441fe09d57f30cd089f7512811bb9b72f431`, BFF `7a71cef60ddde06310ca479e5b2e7843a23965fc`, Root `46279698137`. This is the pre-change served pair. The candidate is not claimed deployed. Fresh credentialed hosted browsing was unavailable in this worker: the GCP CLI could not refresh credentials without interactive reauthentication, and direct SSH to the active VM timed out. No retired host was used. Coordinator must repeat the original meeting and Inbox journey on the actually served candidate pair after integration/deployment.

## Runnable hosted read-only check

Use the existing Playwright runner on the actually served exact FE/BFF. Supply the existing operator and unrelated-viewer dev-login client ID/secret through the protected runtime environment (never commit them). Required credential keys are `PANTHEON_BFF_DEV_LOGIN_OPERATOR_A_CLIENT_ID`, `PANTHEON_BFF_DEV_LOGIN_OPERATOR_A_CLIENT_SECRET`, `PANTHEON_BFF_DEV_LOGIN_VIEWER_CLIENT_ID`, and `PANTHEON_BFF_DEV_LOGIN_VIEWER_CLIENT_SECRET`.

```sh
PANTHEON_FE_BASE_URL=https://app.dev.mvl-cap.tw \
PANTHEON_CREDENTIALED_PLAYWRIGHT_NO_ARTIFACTS=1 \
MEETING_ACTION_HOSTED=1 \
MEETING_ACTION_EXPECTED_FE="$SERVED_FE_SHA" \
MEETING_ACTION_EXPECTED_BFF="$SERVED_BFF_SHA" \
MEETING_ACTION_MEETING_ID="$ORIGINAL_MEETING_ID" \
MEETING_ACTION_TICKET_ID="$ORIGINAL_TICKET_ID" \
MEETING_ACTION_OWNER_ID="$ORIGINAL_OWNER_PERSONA_ID" \
MEETING_ACTION_TENANT_ID="$EXPECTED_TENANT_ID" \
npx playwright test e2e/meeting-action-followthrough.spec.ts \
  --project=chromium --grep '@approval-hosted meeting action readability' \
  --output=/tmp/meeting-action-hosted-results
```

The check runs both locales at 1440 and 390 for both real principals. It binds deployment/version before and after, verifies tenant and role, reads full criteria from the actual meeting and ticket, follows the exact original ticket URL, checks the localized outer h1 and action-state subtitle plus the neutral card heading/no form for a Persona action outside human input, viewer 404/no form/no owner details and hidden owner in expanded meeting details, and checks overflow. It permits only auth login/refresh/logout writes and records zero business writes. Hosted screenshots, trace and video are disabled; the attachment records only the pair, principal, viewport, source state and checks. It does not create research work or submit a response. The ordinary local run leaves this opt-in suite out of fixture CI.

## Verification

Exact commands, terminal outcomes, source commit, candidate/browser evidence and hosted limitations are recorded in `evidence.json`. Local browser captures use redacted fixtures. All generated `dist`, reports and unsanitized runtime logs remain outside this commit.
