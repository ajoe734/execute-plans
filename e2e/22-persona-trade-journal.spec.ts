import { expect, test } from "@playwright/test";
import {
  DEFAULT_FE_OPERATOR_ID,
  LOCAL_FIXTURE_AUTH_TOKEN,
  installOidcDevLogin,
  targetsExternalE2eEnvironment,
} from "./helpers/auth";

const PERSONA_ID = "per_quant";
const SENSITIVE_LESSON_ID = "les-complete-paper-long-1";
const SIBLING_LESSON_ID = "les-complete-paper-long-2";
const GOVERNANCE_DECISION_ID = "gov-dec-complete-paper-long-1";

const mockPersona = {
  id: PERSONA_ID,
  name: "Quantitative Trader",
  archetype: "Quant",
  owner: "alice",
  updatedAt: new Date().toISOString(),
  state: "deployed",
  risk: "low",
  successRate: 0.85,
  routedStrategies: 2,
};

const mockEpisodes = [
  {
    trade_episode_id: "ep-complete-paper-long",
    persona_id: PERSONA_ID,
    environment: "paper",
    strategy_id: "strategy-winner-branch",
    artifact_id: "model-v11",
    instrument_id: "2330.TW",
    side: "long",
    status: "reflected",
    opened_at: new Date(Date.now() - 3600 * 1000 * 48).toISOString(),
    closed_at: new Date(Date.now() - 3600 * 1000 * 24).toISOString(),
    requested_qty: 10000,
    filled_qty: 10000,
    vwap: 950.0,
    fees: 150.0,
    slippage: 20.0,
    realized_pnl: 150000.0,
    unrealized_pnl: 0.0,
    thesis: "TSMC Q3 earnings anticipation, strong demand for 3nm wafer fabrication.",
    coverage: {
      execution: { state: "complete", missing_refs: [], as_of: new Date().toISOString(), source_system: "runtime" },
    },
    timeline: [
      { event_id: "evt-1", event_type: "proposed", occurred_at: new Date(Date.now() - 3600 * 1000 * 48).toISOString(), details: { message: "proposed long" } },
      { event_id: "evt-2", event_type: "closed", occurred_at: new Date(Date.now() - 3600 * 1000 * 24).toISOString(), details: { message: "closed long" } },
    ],
  },
  {
    trade_episode_id: "ep-missing-refs",
    persona_id: PERSONA_ID,
    environment: "paper",
    strategy_id: "strategy-winner-branch",
    instrument_id: "2454.TW",
    side: "long",
    status: "open",
    opened_at: new Date(Date.now() - 3600 * 1000 * 12).toISOString(),
    requested_qty: 5000,
    filled_qty: 2000,
    vwap: 1380.0,
    realized_pnl: 0.0,
    unrealized_pnl: 12000.0,
    coverage: {
      rationale: { state: "partial", missing_refs: ["rationale_thesis_ref"], as_of: new Date().toISOString(), source_system: "decision" },
    },
  },
  {
    trade_episode_id: "ep-force-closed",
    persona_id: PERSONA_ID,
    environment: "paper",
    strategy_id: "strategy-winner-branch",
    instrument_id: "2317.TW",
    side: "short",
    status: "force_closed",
    opened_at: new Date(Date.now() - 3600 * 1000 * 72).toISOString(),
    closed_at: new Date(Date.now() - 3600 * 1000 * 60).toISOString(),
    requested_qty: 30000,
    filled_qty: 30000,
    vwap: 210.0,
    fees: 400.0,
    slippage: 80.0,
    realized_pnl: -240000.0,
    unrealized_pnl: 0.0,
    exit_actor: "risk_manager",
    exit_reason: "Drawdown limit reached",
    coverage: {
      execution: { state: "complete", missing_refs: [], as_of: new Date().toISOString(), source_system: "runtime" },
    },
  },
  {
    trade_episode_id: "ep-failed-reflection",
    persona_id: PERSONA_ID,
    environment: "paper",
    strategy_id: "strategy-winner-branch",
    instrument_id: "2603.TW",
    side: "long",
    status: "reflection_failed",
    opened_at: new Date(Date.now() - 3600 * 1000 * 96).toISOString(),
    closed_at: new Date(Date.now() - 3600 * 1000 * 84).toISOString(),
    requested_qty: 8000,
    filled_qty: 8000,
    vwap: 190.0,
    realized_pnl: -8000.0,
    coverage: {
      reflection: { state: "degraded", missing_refs: ["reflection_api_failed"], as_of: new Date().toISOString(), source_system: "persona" },
    },
  },
];

interface ReflectionCandidateFixture {
  id: string;
  lesson_candidate_id: string;
  scope: string;
  proposed_change: string;
  confidence: number;
  reflection_version: number;
  target_env: string;
  review_state: string;
  receipt: {
    operator_id: string;
    decided_at: string;
    action: string;
    reason: string;
    audit_receipt_id: string;
  } | null;
  memory_review: {
    status: string;
    source: string;
    reason: string | null;
  };
  governance_review: {
    required: boolean;
    status: string;
    source: string;
    decision_id: string | null;
    decision_state: string | null;
    endorsement_ready: boolean;
    reused?: boolean;
    reason: string | null;
  };
}

function createReflectionsFixture() {
  const candidates: ReflectionCandidateFixture[] = [
    {
      id: SENSITIVE_LESSON_ID,
      lesson_candidate_id: SENSITIVE_LESSON_ID,
      scope: "routing_rules",
      proposed_change: "Increase priority of hardware-focused alpha models during quarterly earnings weeks",
      confidence: 0.88,
      reflection_version: 1,
      target_env: "paper",
      review_state: "proposed",
      receipt: null,
      memory_review: {
        status: "ok",
        source: "memory_trade_lessons",
        reason: null,
      },
      governance_review: {
        required: true,
        status: "not_requested",
        source: "governance_decisions",
        decision_id: null,
        decision_state: null,
        endorsement_ready: false,
        reason: "governance_approval_missing",
      },
    },
    {
      id: SIBLING_LESSON_ID,
      lesson_candidate_id: SIBLING_LESSON_ID,
      scope: "execution",
      proposed_change: "Split closing auction entries above 5,000 shares into two tranches",
      confidence: 0.76,
      reflection_version: 1,
      target_env: "paper",
      review_state: "proposed",
      receipt: null,
      memory_review: {
        status: "ok",
        source: "memory_trade_lessons",
        reason: null,
      },
      governance_review: {
        required: false,
        status: "not_required",
        source: "governance_policy",
        decision_id: null,
        decision_state: null,
        endorsement_ready: true,
        reason: null,
      },
    },
  ];

  return {
    candidates,
    reflections: [
      {
        reflection_id: "ref-complete-paper-long",
        trade_episode_id: "ep-complete-paper-long",
        persona_id: PERSONA_ID,
        reflection_version: 1,
        trigger: "episode_closed",
        facts_snapshot_ref: "facts://sha256/ep-complete-paper-long",
        facts_snapshot_hash: "sha256:ep-complete-paper-long",
        attribution: "Process and market driven earnings catalyst correctly analyzed",
        mistakes: [],
        what_worked: ["Staged entry ahead of earnings"],
        unknowns: [],
        followups: [],
        counterfactuals: [],
        expected_vs_actual: {
          thesis: "Strong earnings expectation (Actual: stock rallied 3.2%)",
        },
        lesson_candidates: candidates,
        model: "claude-3-5-sonnet",
        provider: "anthropic",
        prompt_version: "v1",
        generated_at: new Date(Date.now() - 3600 * 1000 * 20).toISOString(),
        review_state: "proposed",
      },
    ],
  };
}

// TradePattern is a persisted PersonaTradeReflection artifact (AUDIT-JOURNAL-READS-20261005).
const mockPatterns = [
  {
    reflection_id: "pat-earnings-overconfidence",
    trade_episode_id: "ep-complete-paper-long",
    persona_id: PERSONA_ID,
    reflection_version: 1,
    trigger: "scheduled_pattern",
    facts_snapshot_ref: "facts://sha256/earnings-sizing-drift",
    facts_snapshot_hash: "sha256:earnings-sizing-drift",
    expected_vs_actual: {},
    counterfactuals: [],
    attribution: "Earnings catalyst sizing drift across recent quarterly earnings weeks",
    mistakes: ["Oversized entries ahead of earnings announcements"],
    what_worked: [],
    unknowns: [],
    followups: [],
    lesson_candidates: [],
    model: "claude-3-5-sonnet",
    provider: "anthropic",
    prompt_version: "v1",
    generated_at: new Date(Date.now() - 3600 * 1000 * 12).toISOString(),
    review_state: "proposed",
  },
];

test.describe("Persona Trade Journal E2E Flows", () => {
  test.skip(
    targetsExternalE2eEnvironment(),
    "route-mocked fixture coverage is loopback-only; hosted candidates use live acceptance specs",
  );

  let reflectionsFixture: ReturnType<typeof createReflectionsFixture>;
  let lessonMutationPosts = 0;

  test.beforeEach(async ({ page }) => {
    reflectionsFixture = createReflectionsFixture();
    lessonMutationPosts = 0;

    // Pin explicit initial locale to en-US so browser assertions are deterministic
    // regardless of the app's zh-TW default, while allowing an explicit zh-TW switch later.
    await page.addInitScript(() => {
      try {
        if (!window.localStorage.getItem("pantheon.locale")) {
          window.localStorage.setItem("pantheon.locale", "en-US");
        }
      } catch {
        // Ignore inaccessible storage prior to origin load.
      }
    });

    await installOidcDevLogin(page, {
      goto: false,
      token: LOCAL_FIXTURE_AUTH_TOKEN,
    });

    await page.route("**/bff/agora/identity/capabilities**", async (route) => {
      await route.fulfill({
        contentType: "application/json",
        body: JSON.stringify({
          data: {
            capabilities: ["agora.workshop.v1", "agora.persona.interaction.v1"],
          },
        }),
      });
    });

    // Route standard persona queries
    await page.route(`**/bff/personas/${PERSONA_ID}`, async (route) => {
      await route.fulfill({ contentType: "application/json", body: JSON.stringify({ data: mockPersona }) });
    });
    await page.route("**/bff/strategies**", async (route) => {
      await route.fulfill({ contentType: "application/json", body: JSON.stringify({ data: [] }) });
    });
    await page.route("**/bff/audit**", async (route) => {
      await route.fulfill({ contentType: "application/json", body: JSON.stringify({ data: [] }) });
    });
    await page.route("**/bff/personas", async (route) => {
      await route.fulfill({ contentType: "application/json", body: JSON.stringify({ data: [mockPersona] }) });
    });

    // Route Trade Journal API queries
    await page.route(`**/bff/personas/${PERSONA_ID}/trade-journal**`, async (route) => {
      const url = new URL(route.request().url());
      const status = url.searchParams.get("status");
      let filtered = mockEpisodes;
      if (status) {
        filtered = filtered.filter((x) => x.status === status);
      }
      const matchDetail = route.request().url().match(/\/trade-journal\/([a-zA-Z0-9-]+)/);
      if (matchDetail) {
        const id = matchDetail[1];
        const row = mockEpisodes.find((x) => x.trade_episode_id === id);
        if (row) {
          await route.fulfill({ contentType: "application/json", body: JSON.stringify({ data: row, meta: { source: "telemetry" } }) });
          return;
        }
      }
      await route.fulfill({
        contentType: "application/json",
        body: JSON.stringify({
          data: filtered,
          page_info: { next_cursor: null, has_more: false },
          meta: { coverage_state: "complete", count: filtered.length },
        }),
      });
    });

    await page.route(`**/bff/personas/${PERSONA_ID}/trade-reflections**`, async (route) => {
      await route.fulfill({
        contentType: "application/json",
        body: JSON.stringify({
          data: reflectionsFixture.reflections,
          page_info: { next_cursor: null },
          meta: { source: "reflections" },
        }),
      });
    });

    await page.route(`**/bff/personas/${PERSONA_ID}/trade-patterns**`, async (route) => {
      await route.fulfill({
        contentType: "application/json",
        body: JSON.stringify({
          data: mockPatterns,
          meta: { source: "persona_reflection", coverage_state: "complete" },
        }),
      });
    });
  });

  test("proves navigation, timelines, failed reflection retry and candidate lesson decision", async ({ page }) => {
    await test.step("navigate to Trade Journal, verify episodes, timeline and failed reflection retry", async () => {
      await page.goto(`/management/personas/${PERSONA_ID}`);
      await page.waitForSelector("button:has-text('Trade Journal')");

      await page.click("button:has-text('Trade Journal')");

      await expect(page.getByText(/Live BFF Mode|Mock Mode/)).toBeVisible();
      await expect(page.locator("a:has-text('Attribution')")).toBeVisible();

      await expect(page.getByText("2330.TW")).toBeVisible();
      await expect(page.getByText("2454.TW")).toBeVisible();
      await expect(page.getByText("2317.TW")).toBeVisible();

      // Open TSMC Long episode detail drawer & verify timeline
      await page.click("tr:has-text('ep-complete-paper-long')");
      await expect(page.getByText(/TSMC.*earnings/i)).toBeVisible();
      await expect(page.getByText("VWAP Price")).toBeVisible();
      await expect(page.getByText("proposed").first()).toBeVisible();

      await page.getByRole("dialog").getByRole("button", { name: "Close" }).click();
      await expect(page.getByRole("dialog")).toHaveCount(0);

      // Open Reflection Failed episode & submit governed retry command
      await page.click("tr:has-text('ep-failed-reflection')");
      await expect(page.getByText("Retry Reflection")).toBeVisible();

      await page.route(`**/bff/personas/${PERSONA_ID}/trade-journal/ep-failed-reflection/reflection:retry`, async (route) => {
        expect(route.request().method()).toBe("POST");
        expect(route.request().headers()["idempotency-key"]).toMatch(/^idem-retry-ep-failed-reflection-/);
        const body = JSON.parse(route.request().postData() || "{}");
        expect(body.reason).toBe("linage settles");
        await route.fulfill({
          contentType: "application/json",
          body: JSON.stringify({
            data: { status: "accepted", commandId: "cmd-retry-test-1" },
            meta: { audit: { durable: true, record_ref: "audit-1" } },
          }),
        });
      });

      await page.click("button:has-text('Retry Reflection')");
      await page.fill("textarea", "linage settles");
      await page.click("button:has-text('Submit Command')");

      const retryToast = page.locator("[data-sonner-toast]").filter({ hasText: "Reflection retry command accepted" });
      await expect(retryToast).toBeVisible();
      await expect(retryToast).toContainText("Command cmd-retry-test-1");
      await expect(retryToast).toContainText("Audit audit-1");
      await expect(retryToast).not.toContainText("undefined");

      await page.getByRole("dialog").getByRole("button", { name: "Close" }).click();
      await expect(page.getByRole("dialog")).toHaveCount(0);
    });

    await test.step("enforce normal read-only write policy before enabling loopback write testing", async () => {
      await page.click("button:has-text('Reflections')");
      await expect(page.getByText("Attribution Analysis:").first()).toBeVisible();
      await expect(page.getByText("Proposed Lesson Candidates:").first()).toBeVisible();

      await expect(page.getByTestId("lesson-write-access-notice")).toContainText(
        "Writes are disabled by deployment policy or session mode",
      );

      const sensitiveCard = page.getByTestId(`lesson-candidate-${SENSITIVE_LESSON_ID}`);
      const siblingCard = page.getByTestId(`lesson-candidate-${SIBLING_LESSON_ID}`);

      await expect(sensitiveCard.getByTestId(`lesson-state-badge-${SENSITIVE_LESSON_ID}`)).toHaveText("Proposed");
      await expect(sensitiveCard.getByTestId(`lesson-governance-review-${SENSITIVE_LESSON_ID}`)).toContainText(
        "Governance approval is required before endorsement",
      );
      await expect(sensitiveCard.getByRole("button", { name: "Submit for Governance review" })).toBeDisabled();
      await expect(sensitiveCard.getByRole("button", { name: "Reject" })).toBeDisabled();
      await expect(sensitiveCard.getByRole("button", { name: "Quarantine" })).toBeDisabled();
      await expect(sensitiveCard.getByRole("button", { name: "Endorse" })).toBeDisabled();

      await expect(siblingCard.getByTestId(`lesson-state-badge-${SIBLING_LESSON_ID}`)).toHaveText("Proposed");
      await expect(siblingCard.getByRole("button", { name: "Endorse" })).toBeDisabled();
      expect(lessonMutationPosts).toBe(0);
    });

    await test.step("submit Governance review, read back approval, endorse exact candidate with real receipt and preserve sibling", async () => {
      // Enable the loopback-only dev/e2e write override for controlled mutation testing.
      await page.evaluate(() => {
        window.sessionStorage.setItem("pantheon.e2e.realWrites", "true");
      });
      await page.reload();

      await expect(page.getByTestId("lesson-write-access-notice")).toHaveCount(0);

      const sensitiveCard = page.getByTestId(`lesson-candidate-${SENSITIVE_LESSON_ID}`);
      const siblingCard = page.getByTestId(`lesson-candidate-${SIBLING_LESSON_ID}`);

      // Sensitive candidate requires Governance approval before Endorse is enabled.
      await expect(sensitiveCard.getByRole("button", { name: "Submit for Governance review" })).toBeEnabled();
      await expect(sensitiveCard.getByRole("button", { name: "Reject" })).toBeEnabled();
      await expect(sensitiveCard.getByRole("button", { name: "Quarantine" })).toBeEnabled();
      await expect(sensitiveCard.getByRole("button", { name: "Endorse" })).toBeDisabled();

      // Ordinary paper sibling can be endorsed independently.
      await expect(siblingCard.getByRole("button", { name: "Endorse" })).toBeEnabled();

      await page.route(`**/bff/personas/${PERSONA_ID}/trade-lessons/${SENSITIVE_LESSON_ID}:submit-review`, async (route) => {
        lessonMutationPosts += 1;
        expect(route.request().method()).toBe("POST");
        expect(route.request().headers()["idempotency-key"]).toMatch(new RegExp(`^idem-submit-${SENSITIVE_LESSON_ID}-`));
        const body = JSON.parse(route.request().postData() || "{}");
        expect(body.reason).toBe("Submit earnings routing rule for Governance approval");

        const target = reflectionsFixture.candidates.find((c) => c.lesson_candidate_id === SENSITIVE_LESSON_ID)!;
        target.review_state = "pending_review";
        target.governance_review = {
          required: true,
          status: "pending",
          source: "governance_decisions",
          decision_id: GOVERNANCE_DECISION_ID,
          decision_state: "pending",
          endorsement_ready: false,
          reused: false,
          reason: "governance_approval_pending",
        };

        await route.fulfill({
          contentType: "application/json",
          body: JSON.stringify({
            data: {
              status: "accepted",
              receipt_id: "rcpt-submit-test-1",
              review_state: "pending_review",
              governance_decision_id: GOVERNANCE_DECISION_ID,
              governance_decision: target.governance_review,
            },
            meta: {
              idempotent_replay: false,
              audit: {
                durable: true,
                record_ref: "audit-submit-1",
                governance_decision_id: GOVERNANCE_DECISION_ID,
              },
            },
          }),
        });
      });

      await sensitiveCard.getByRole("button", { name: "Submit for Governance review" }).click();
      await page.locator("#submit-review-reason").fill("Submit earnings routing rule for Governance approval");
      await page.getByTestId("submit-review-confirm-button").click();

      const submitToast = page.locator("[data-sonner-toast]").filter({ hasText: "Governance review submitted" });
      await expect(submitToast).toBeVisible();
      await expect(submitToast).toContainText("Receipt rcpt-submit-test-1");
      await expect(submitToast).toContainText(`Governance ${GOVERNANCE_DECISION_ID}`);
      await expect(submitToast).toContainText("Audit audit-submit-1");
      await expect(submitToast).not.toContainText("undefined");

      await expect(sensitiveCard.getByTestId(`lesson-state-badge-${SENSITIVE_LESSON_ID}`)).toHaveText("Pending review");
      await expect(sensitiveCard).toHaveAttribute("data-focused", "true");
      await expect(sensitiveCard.getByTestId(`lesson-governance-link-${SENSITIVE_LESSON_ID}`)).toHaveAttribute(
        "href",
        `/management/governance/${GOVERNANCE_DECISION_ID}`,
      );
      await expect(sensitiveCard.getByRole("button", { name: "Endorse" })).toBeDisabled();
      await expect(siblingCard.getByTestId(`lesson-state-badge-${SIBLING_LESSON_ID}`)).toHaveText("Proposed");

      // Simulate independent human Governance approval on the owner, then refresh reflections.
      const targetAfterGovernance = reflectionsFixture.candidates.find((c) => c.lesson_candidate_id === SENSITIVE_LESSON_ID)!;
      targetAfterGovernance.governance_review = {
        required: true,
        status: "approved",
        source: "governance_decisions",
        decision_id: GOVERNANCE_DECISION_ID,
        decision_state: "approved",
        endorsement_ready: true,
        reason: null,
      };

      await page.getByTestId("reflections-refresh-button").click();
      await expect(sensitiveCard.getByTestId(`lesson-governance-review-${SENSITIVE_LESSON_ID}`)).toContainText(
        `Governance approved (${GOVERNANCE_DECISION_ID}) — ready to endorse.`,
      );
      await expect(sensitiveCard.getByRole("button", { name: "Endorse" })).toBeEnabled();

      // Endorse the exact Governance-approved candidate with a real receipt_id (no commandId).
      await page.route(`**/bff/personas/${PERSONA_ID}/trade-lessons/${SENSITIVE_LESSON_ID}:decide`, async (route) => {
        lessonMutationPosts += 1;
        expect(route.request().method()).toBe("POST");
        expect(route.request().headers()["idempotency-key"]).toMatch(new RegExp(`^idem-decide-${SENSITIVE_LESSON_ID}-`));
        const body = JSON.parse(route.request().postData() || "{}");
        expect(body.decision).toBe("endorsed");
        expect(body.reason).toBe("sizing homogenous rules");
        expect(body.approval_decision_id).toBe(GOVERNANCE_DECISION_ID);

        const decidedReceipt = {
          operator_id: DEFAULT_FE_OPERATOR_ID,
          decided_at: "2026-12-03T12:00:00Z",
          action: "endorse",
          reason: "sizing homogenous rules",
          audit_receipt_id: GOVERNANCE_DECISION_ID,
        };
        const target = reflectionsFixture.candidates.find((c) => c.lesson_candidate_id === SENSITIVE_LESSON_ID)!;
        target.review_state = "endorsed";
        target.receipt = decidedReceipt;

        await route.fulfill({
          contentType: "application/json",
          body: JSON.stringify({
            data: {
              status: "accepted",
              receipt_id: "rcpt-decide-test-1",
              review_state: "endorsed",
              receipt: decidedReceipt,
              governance_decision_id: GOVERNANCE_DECISION_ID,
            },
            meta: {
              idempotent_replay: false,
              audit: {
                durable: true,
                record_ref: "audit-2",
                governance_decision_id: GOVERNANCE_DECISION_ID,
              },
            },
          }),
        });
      });

      await sensitiveCard.getByRole("button", { name: "Endorse" }).click();
      await expect(page.getByTestId("decide-dialog-verified-governance")).toContainText(GOVERNANCE_DECISION_ID);
      await page.locator("#decide-lesson-reason").fill("sizing homogenous rules");
      await page.getByTestId("decide-confirm-button").click();

      const decideToast = page.locator("[data-sonner-toast]").filter({ hasText: "Owner confirmed lesson state: Endorsed" });
      await expect(decideToast).toBeVisible();
      await expect(decideToast).toContainText("Receipt rcpt-decide-test-1");
      await expect(decideToast).toContainText("Audit audit-2");
      await expect(decideToast).not.toContainText("undefined");

      // Owner GET readback transitions ONLY the decided candidate while sibling stays pending.
      await expect(sensitiveCard.getByTestId(`lesson-state-badge-${SENSITIVE_LESSON_ID}`)).toHaveText("Endorsed");
      await expect(sensitiveCard.getByTestId(`lesson-actions-${SENSITIVE_LESSON_ID}`)).toHaveCount(0);
      const receiptCard = sensitiveCard.getByTestId(`lesson-receipt-${SENSITIVE_LESSON_ID}`);
      await expect(receiptCard).toBeVisible();
      await expect(receiptCard).toContainText(DEFAULT_FE_OPERATOR_ID);
      await expect(receiptCard).toContainText("sizing homogenous rules");
      await expect(receiptCard).toContainText(GOVERNANCE_DECISION_ID);

      await expect(siblingCard.getByTestId(`lesson-state-badge-${SIBLING_LESSON_ID}`)).toHaveText("Proposed");
      await expect(siblingCard.getByTestId(`lesson-actions-${SIBLING_LESSON_ID}`)).toBeVisible();
      await expect(siblingCard.getByRole("button", { name: "Endorse" })).toBeEnabled();
      expect(lessonMutationPosts).toBe(2);
    });

    await test.step("preserve focus and persisted owner receipt across full page refresh in en-US and zh-TW", async () => {
      const urlBeforeReload = new URL(page.url());
      expect(urlBeforeReload.searchParams.get("tab")).toBe("tradeJournal");
      expect(urlBeforeReload.searchParams.get("journalTab")).toBe("reflections");
      expect(urlBeforeReload.searchParams.get("lesson")).toBe(SENSITIVE_LESSON_ID);

      await page.reload();

      const reloadedSensitive = page.getByTestId(`lesson-candidate-${SENSITIVE_LESSON_ID}`);
      const reloadedSibling = page.getByTestId(`lesson-candidate-${SIBLING_LESSON_ID}`);

      await expect(reloadedSensitive).toHaveAttribute("data-focused", "true");
      await expect(reloadedSensitive).toContainText("Focused lesson");
      await expect(reloadedSensitive.getByTestId(`lesson-state-badge-${SENSITIVE_LESSON_ID}`)).toHaveText("Endorsed");
      await expect(reloadedSensitive.getByTestId(`lesson-receipt-${SENSITIVE_LESSON_ID}`)).toContainText("sizing homogenous rules");
      await expect(reloadedSensitive.getByTestId(`lesson-actions-${SENSITIVE_LESSON_ID}`)).toHaveCount(0);

      await expect(reloadedSibling).toHaveAttribute("data-focused", "false");
      await expect(reloadedSibling.getByTestId(`lesson-state-badge-${SIBLING_LESSON_ID}`)).toHaveText("Proposed");
      await expect(reloadedSibling.getByTestId(`lesson-actions-${SIBLING_LESSON_ID}`)).toBeVisible();

      // Verify translated zh-TW readback for the same focused candidate and pending sibling.
      await page.evaluate(() => {
        window.localStorage.setItem("pantheon.locale", "zh-TW");
      });
      await page.reload();

      const zhSensitive = page.getByTestId(`lesson-candidate-${SENSITIVE_LESSON_ID}`);
      const zhSibling = page.getByTestId(`lesson-candidate-${SIBLING_LESSON_ID}`);
      await expect(zhSensitive).toHaveAttribute("data-focused", "true");
      await expect(zhSensitive).toContainText("目前聚焦教訓");
      await expect(zhSensitive.getByTestId(`lesson-state-badge-${SENSITIVE_LESSON_ID}`)).toHaveText("已認可");
      await expect(zhSensitive.getByTestId(`lesson-receipt-${SENSITIVE_LESSON_ID}`)).toContainText("主控端已保存決策收據");
      await expect(zhSibling.getByTestId(`lesson-state-badge-${SIBLING_LESSON_ID}`)).toHaveText("已提案");
    });

    await test.step("verify Patterns tab renders saved multi-episode reflection provenance without fabricated counts", async () => {
      await page.click("button:has-text('Patterns')");
      await expect(page.getByText("pat-earnings-overconfidence")).toBeVisible();
      await expect(page.getByText("Earnings catalyst sizing drift across recent quarterly earnings weeks")).toBeVisible();
      await expect(page.getByText("Oversized entries ahead of earnings announcements")).toBeVisible();
      await expect(page.getByText(/facts:\/\/sha256\/earnings-sizing-drift/)).toBeVisible();
      await expect(page.getByText("14 episodes")).toHaveCount(0);
    });
  });
});
