import { afterEach, describe, expect, it, vi } from "vitest";
import {
  getTradingIntent,
  submitTradingIntentHandoff,
  tradingIntentProgress,
  withdrawTradingIntent,
  type IntentStage,
  type PaperHandoffAction,
  type PaperHandoffActionProposal,
  type TradingIntentDetail,
} from "./tradingIntents";

const intent = { intent_id: "intent/1", strategy_id: "strategy-1", strategy_spec_registry_id: "registry-1" };
const options = { ifMatch: '"event-v2"', idempotencyKey: "idem-1", requestId: "request-1" };
const detail = { data: intent, status: "draft", lifecycle_state: "draft",
  allowedActions: { submit_handoff: true, withdraw: true },
  handoffs: [{ handoff_id: "h1", requested_stage: "shadow", state: "submitted" }] };
function mockFetch(body: unknown = detail, status = 200) {
  const fetchMock = vi.fn().mockImplementation(async () => new Response(JSON.stringify(body), { status }));
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}
afterEach(() => vi.unstubAllGlobals());

describe("governed trading intent client", () => {
  it("reads full lifecycle envelope and handoffs through the escaped intent endpoint", async () => {
    const fetchMock = mockFetch();
    expect(await getTradingIntent(intent.intent_id)).toEqual(detail);
    const [url, request] = fetchMock.mock.calls[0];
    expect(url).toMatch(/\/bff\/agora\/trading-intents\/intent%2F1$/);
    expect(request.method).toBe("GET");
    expect(request.credentials).toBe("include");
    expect(request.headers["If-Match"]).toBeUndefined();
  });
  it("creates a governed shadow handoff with shadow_start and no action_proposal", async () => {
    const fetchMock = mockFetch({ status: "queued" }, 202);
    await submitTradingIntentHandoff(intent, "shadow", "user-1", options);
    const [url, request] = fetchMock.mock.calls[0];
    expect(url).toMatch(/\/bff\/agora\/trading-intents\/intent%2F1\/handoffs$/);
    expect(request.method).toBe("POST");
    expect(request.headers).toMatchObject({ "If-Match": '"event-v2"', "Idempotency-Key": "idem-1", "X-Request-Id": "request-1" });
    expect(JSON.parse(request.body)).toEqual({
      ...intent,
      spec_version: "1.0",
      handoff_id: expect.any(String),
      created_at: expect.any(String),
      requested_by: { actor_type: "trader", actor_ref: "user-1" },
      requested_stage: "shadow",
      handoff_type: "shadow_start",
      state: "submitted",
      no_order_route_proof: "agora_request_only_no_order_route",
    });
    expect(Number.isNaN(Date.parse(JSON.parse(request.body).created_at))).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
  it.each([
    ["enter", "long"],
    ["add", "long"],
    ["reduce", "reduce"],
    ["exit", "exit"],
  ] as const)(
    "creates a governed paper_execution_request handoff for %s with non_binding action_proposal",
    async (action, expectedDirection) => {
      const fetchMock = mockFetch({ status: "queued" }, 202);
      await submitTradingIntentHandoff(intent, "paper", "user-1", options, {
        action,
        symbol: "2330.TW",
        quantity: 1000,
      });
      const [url, request] = fetchMock.mock.calls[0];
      expect(url).toMatch(/\/bff\/agora\/trading-intents\/intent%2F1\/handoffs$/);
      expect(request.method).toBe("POST");
      expect(request.headers).toMatchObject({ "If-Match": '"event-v2"', "Idempotency-Key": "idem-1", "X-Request-Id": "request-1" });
      const parsed = JSON.parse(request.body);
      expect(parsed).toEqual({
        ...intent,
        spec_version: "1.0",
        handoff_id: expect.any(String),
        created_at: expect.any(String),
        requested_by: { actor_type: "trader", actor_ref: "user-1" },
        requested_stage: "paper",
        handoff_type: "paper_execution_request",
        state: "submitted",
        no_order_route_proof: "agora_request_only_no_order_route",
        action_proposal: {
          action,
          symbol: "2330.TW",
          direction: expectedDirection,
          quantity: 1000,
          non_binding: true,
        },
      });
      expect(parsed.action_proposal.limit_price).toBeUndefined();
      expect(Number.isNaN(Date.parse(parsed.created_at))).toBe(false);
      expect(fetchMock).toHaveBeenCalledTimes(1);
    },
  );
  it("includes optional positive limit_price and explicit direction in paper action_proposal", async () => {
    const fetchMock = mockFetch({ status: "queued" }, 202);
    await submitTradingIntentHandoff(
      { intent_id: "intent/1", strategy_spec_registry_id: "registry-1", subject: { symbol: "2330.TW", strategy_ref: "strategy-1" } },
      "paper",
      "user-1",
      options,
      { action: "enter", symbol: "2330.TW", direction: "long", quantity: 500, limit_price: 912.5 },
    );
    const [, request] = fetchMock.mock.calls[0];
    expect(JSON.parse(request.body)).toMatchObject({
      strategy_id: "strategy-1",
      strategy_spec_registry_id: "registry-1",
      requested_stage: "paper",
      handoff_type: "paper_execution_request",
      action_proposal: {
        action: "enter",
        symbol: "2330.TW",
        direction: "long",
        quantity: 500,
        limit_price: 912.5,
        non_binding: true,
      },
    });
  });
  it.each<{ label: string; proposal?: PaperHandoffActionProposal }>([
    { label: "missing proposal", proposal: undefined },
    { label: "non-executable action", proposal: { action: "review" as PaperHandoffAction, symbol: "2330.TW", quantity: 100 } },
    { label: "missing symbol", proposal: { action: "enter", symbol: "   ", quantity: 100 } },
    { label: "short direction", proposal: { action: "enter", symbol: "2330.TW", direction: "short", quantity: 100 } },
    { label: "zero quantity", proposal: { action: "enter", symbol: "2330.TW", quantity: 0 } },
    { label: "negative quantity", proposal: { action: "enter", symbol: "2330.TW", quantity: -5 } },
    { label: "NaN quantity", proposal: { action: "enter", symbol: "2330.TW", quantity: Number.NaN } },
    { label: "non-positive limit_price", proposal: { action: "enter", symbol: "2330.TW", quantity: 100, limit_price: 0 } },
    { label: "negative limit_price", proposal: { action: "enter", symbol: "2330.TW", quantity: 100, limit_price: -10 } },
  ])("rejects invalid paper handoff ($label) before any request", ({ proposal }) => {
    const fetchMock = mockFetch();
    expect(() => submitTradingIntentHandoff(intent, "paper", "user-1", options, proposal)).toThrow();
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it("rejects paper handoff when action_proposal.symbol mismatches intent.subject.symbol", () => {
    const fetchMock = mockFetch();
    expect(() =>
      submitTradingIntentHandoff(
        { ...intent, subject: { symbol: "2330.TW" } },
        "paper",
        "user-1",
        options,
        { action: "enter", symbol: "AAPL", quantity: 100 },
      ),
    ).toThrow();
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it.each(["canary", "live"])("rejects %s before any request", (stage) => {
    const fetchMock = mockFetch();
    expect(() => submitTradingIntentHandoff(intent, stage as IntentStage, "user-1", options)).toThrow();
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it("withdraws via only the intent endpoint with required headers", async () => {
    const fetchMock = mockFetch({ status: "completed" });
    await withdrawTradingIntent(intent.intent_id, options);
    const [url, request] = fetchMock.mock.calls[0];
    expect(url).toMatch(/\/bff\/agora\/trading-intents\/intent%2F1\/withdraw$/);
    expect(request.method).toBe("POST");
    expect(request.headers["If-Match"]).toBe('"event-v2"');
    expect(request.body).toBeUndefined();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
  it("rejects missing mutation metadata before transport", () => {
    const fetchMock = mockFetch();
    expect(() => withdrawTradingIntent(intent.intent_id, { ...options, ifMatch: "" })).toThrow();
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it.each([403, 404, 409, 412, 422, 503])("preserves HTTP %s failures without fallback", async (status) => {
    mockFetch({ error: { code: "STATE_CONFLICT", message: "intent unavailable" } }, status);
    await expect(getTradingIntent(intent.intent_id)).rejects.toMatchObject({ status });
    await expect(withdrawTradingIntent(intent.intent_id, options)).rejects.toMatchObject({ status });
  });
  it.each([{}, { ...detail, data: { ...intent, intent_id: "foreign" } }, { ...detail, allowedActions: {} }])(
    "fails closed on malformed or mismatched detail", async (body) => {
      mockFetch(body);
      await expect(getTradingIntent(intent.intent_id)).rejects.toThrow();
    },
  );
});

describe("governed trading intent progress (read-only)", () => {
  const base: TradingIntentDetail = { ...detail, handoffs: [] };
  it("reports created only for a fresh draft and no paper-fill field", () => {
    const progress = tradingIntentProgress(base);
    expect(progress.steps.filter((s) => s.reached).map((s) => s.step)).toEqual(["created"]);
    expect(progress.paperFillsReported).toBe(false);
    expect(progress.paperFills).toEqual([]);
    expect(progress.terminal).toBeNull();
  });
  it("advances through accepted paper handoff and shows owner-reported paper fills", () => {
    const progress = tradingIntentProgress({
      ...base,
      lifecycle_state: "submitted",
      handoffs: [{
        handoff_id: "h-paper", requested_stage: "paper", state: "accepted",
        paper_fills: [
          { fill_id: "pf-1", symbol: "2330.TW", side: "buy", quantity: 1000, price: 912.5, filled_at: "2026-11-27T02:00:00Z" },
          { fill_id: "pf-1", symbol: "2330.TW" },
          { fill_id: "live-1", execution_venue: "live_broker" },
          { symbol: "no-id" },
        ],
      }],
    });
    expect(progress.steps.every((s) => s.reached)).toBe(true);
    expect(progress.paperFillsReported).toBe(true);
    expect(progress.paperFills).toEqual([{
      fill_id: "pf-1", symbol: "2330.TW", side: "buy", quantity: 1000, price: 912.5,
      filled_at: "2026-11-27T02:00:00Z", handoff_id: "h-paper",
    }]);
  });
  it.each(["accepted", "partially_filled", "filled"] as const)(
    "treats paper handoff state %s as accepted and paper_running",
    (handoffState) => {
      const progress = tradingIntentProgress({
        ...base,
        lifecycle_state: handoffState,
        handoffs: [{
          handoff_id: "h-paper-exec",
          requested_stage: "paper",
          handoff_type: "paper_execution_request",
          state: handoffState,
          paper_execution: {
            environment: "paper",
            order: { symbol: "2330.TW", action: "enter", side: "buy", quantity: 1000, quantity_type: "SHARES", order_type: "market" },
            result: { environment: "paper", runtime_binding_id: "rb-1", accepted_at: "2026-12-03T02:00:00Z" },
          },
        }],
      });
      expect(progress.steps.filter((s) => s.reached).map((s) => s.step)).toEqual([
        "created", "submitted", "accepted", "paper_running",
      ]);
      expect(progress.paperFillsReported).toBe(false);
      expect(progress.paperFills).toEqual([]);
    },
  );
  it.each([
    ["partially_filled", 400],
    ["filled", 1000],
  ] as const)(
    "extracts read-only paper fills from handoff.paper_execution.result when %s alongside paper_fills",
    (handoffState, fillQty) => {
      const progress = tradingIntentProgress({
        ...base,
        lifecycle_state: handoffState,
        handoffs: [{
          handoff_id: "h-paper-exec",
          requested_stage: "paper",
          handoff_type: "paper_execution_request",
          state: handoffState,
          paper_fills: [
            { fill_id: "ord-1", symbol: "2330.TW", side: "buy", quantity: fillQty, price: 600, filled_at: "2026-12-03T02:01:30Z" },
            { fill_id: "pf-extra", symbol: "2330.TW", side: "buy", quantity: 100, price: 601, filled_at: "2026-12-03T02:01:40Z" },
          ],
          paper_execution: {
            environment: "paper",
            order: { symbol: "2330.TW", action: "enter", side: "buy", quantity: 1000, quantity_type: "SHARES", order_type: "market" },
            result: {
              environment: "paper",
              broker_order_id: "ord-1",
              fill_qty: fillQty,
              fill_price: 600,
              filled_at: "2026-12-03T02:01:30Z",
            },
          },
        }],
      });
      expect(progress.steps.every((s) => s.reached)).toBe(true);
      expect(progress.paperFillsReported).toBe(true);
      expect(progress.paperFills).toEqual([
        {
          fill_id: "ord-1",
          symbol: "2330.TW",
          side: "buy",
          quantity: fillQty,
          price: 600,
          filled_at: "2026-12-03T02:01:30Z",
          handoff_id: "h-paper-exec",
        },
        {
          fill_id: "pf-extra",
          symbol: "2330.TW",
          side: "buy",
          quantity: 100,
          price: 601,
          filled_at: "2026-12-03T02:01:40Z",
          handoff_id: "h-paper-exec",
        },
      ]);
    },
  );
  it("extracts fill directly from handoff.paper_execution.result without paper_fills and rejects non-paper environments", () => {
    const paperProgress = tradingIntentProgress({
      ...base,
      lifecycle_state: "filled",
      handoffs: [{
        handoff_id: "h-pe",
        requested_stage: "paper",
        handoff_type: "paper_execution_request",
        state: "filled",
        action_proposal: { action: "reduce", symbol: "2330.TW", direction: "reduce", quantity: 200, non_binding: true },
        paper_execution: {
          environment: "paper",
          result: {
            environment: "paper",
            broker_order_id: "ord-pe-2",
            fill_qty: 200,
            fill_price: 920.5,
            filled_at: "2026-12-03T03:00:00Z",
          },
        },
      }],
    });
    expect(paperProgress.paperFillsReported).toBe(true);
    expect(paperProgress.paperFills).toEqual([{
      fill_id: "ord-pe-2",
      symbol: "2330.TW",
      side: "sell",
      quantity: 200,
      price: 920.5,
      filled_at: "2026-12-03T03:00:00Z",
      handoff_id: "h-pe",
    }]);

    const nonPaperProgress = tradingIntentProgress({
      ...base,
      lifecycle_state: "submitted",
      handoffs: [{
        handoff_id: "h-live",
        requested_stage: "paper",
        state: "filled",
        paper_execution: {
          environment: "live",
          result: {
            environment: "live",
            broker_order_id: "live-ord-1",
            fill_qty: 100,
            fill_price: 500,
            filled_at: "2026-12-03T03:00:00Z",
          },
        },
      }],
    });
    expect(nonPaperProgress.paperFillsReported).toBe(false);
    expect(nonPaperProgress.paperFills).toEqual([]);
  });
  it("does not fabricate a fill for rejected paper_execution.result carrying only broker_order_id", () => {
    const progress = tradingIntentProgress({
      ...base,
      lifecycle_state: "rejected",
      handoffs: [{
        handoff_id: "h-paper-rejected",
        requested_stage: "paper",
        handoff_type: "paper_execution_request",
        state: "rejected",
        paper_execution: {
          environment: "paper",
          order: { symbol: "2330.TW", action: "enter", side: "buy", quantity: 1000, quantity_type: "SHARES", order_type: "market" },
          result: {
            environment: "paper",
            runtime_binding_id: "rb-1",
            reason_code: "broker_rejected",
            detail: "insufficient buying power",
            broker_order_id: "ord-rej-1",
          },
        },
      }],
    });
    expect(progress.terminal).toBe("rejected");
    expect(progress.paperFillsReported).toBe(false);
    expect(progress.paperFills).toEqual([]);
    expect(progress.steps.filter((s) => s.reached).map((s) => s.step)).toEqual(["created", "submitted"]);
    expect(progress.steps.find((s) => s.step === "paper_running")?.reached).toBe(false);
    expect(progress.steps.find((s) => s.step === "paper_filled")?.reached).toBe(false);
  });
  it("does not fabricate a fill for accepted paper_execution.result carrying only broker_order_id", () => {
    const progress = tradingIntentProgress({
      ...base,
      lifecycle_state: "accepted",
      handoffs: [{
        handoff_id: "h-paper-accepted",
        requested_stage: "paper",
        handoff_type: "paper_execution_request",
        state: "accepted",
        paper_execution: {
          environment: "paper",
          order: { symbol: "2330.TW", action: "enter", side: "buy", quantity: 1000, quantity_type: "SHARES", order_type: "market" },
          result: {
            environment: "paper",
            runtime_binding_id: "rb-1",
            broker_order_id: "ord-acc-1",
            accepted_at: "2026-12-03T02:00:00Z",
          },
        },
      }],
    });
    expect(progress.terminal).toBeNull();
    expect(progress.paperFillsReported).toBe(false);
    expect(progress.paperFills).toEqual([]);
    expect(progress.steps.filter((s) => s.reached).map((s) => s.step)).toEqual([
      "created", "submitted", "accepted", "paper_running",
    ]);
    expect(progress.steps.find((s) => s.step === "paper_filled")?.reached).toBe(false);
  });
  it.each<{ label: string; result: Record<string, unknown>; expectedReported: boolean }>([
    { label: "null fill_qty with broker_order_id", result: { environment: "paper", broker_order_id: "ord-1", fill_qty: null, fill_price: null, filled_at: null }, expectedReported: false },
    { label: "zero fill_qty", result: { environment: "paper", broker_order_id: "ord-1", fill_qty: 0 }, expectedReported: true },
    { label: "negative fill_qty", result: { environment: "paper", broker_order_id: "ord-1", fill_qty: -50 }, expectedReported: false },
    { label: "NaN fill_qty", result: { environment: "paper", broker_order_id: "ord-1", fill_qty: Number.NaN }, expectedReported: false },
    { label: "Infinity fill_qty", result: { environment: "paper", broker_order_id: "ord-1", fill_qty: Number.POSITIVE_INFINITY }, expectedReported: false },
    { label: "fill_price and filled_at without fill_qty", result: { environment: "paper", broker_order_id: "ord-1", fill_price: 910, filled_at: "2026-12-03T02:00:00Z" }, expectedReported: false },
  ])("requires positive finite fill_qty before emitting a result fill ($label)", ({ result, expectedReported }) => {
    const progress = tradingIntentProgress({
      ...base,
      lifecycle_state: "accepted",
      handoffs: [{
        handoff_id: "h-paper-no-fill",
        requested_stage: "paper",
        handoff_type: "paper_execution_request",
        state: "accepted",
        paper_execution: { environment: "paper", result },
      }],
    });
    expect(progress.paperFillsReported).toBe(expectedReported);
    expect(progress.paperFills).toEqual([]);
    expect(progress.steps.find((s) => s.step === "paper_filled")?.reached).toBe(false);
  });
  it("marks an empty owner-reported fill list as reported with no fills", () => {
    const progress = tradingIntentProgress({ ...base, data: { ...intent, paper_fills: [] } });
    expect(progress.paperFillsReported).toBe(true);
    expect(progress.paperFills).toEqual([]);
    expect(progress.steps.find((s) => s.step === "paper_filled")?.reached).toBe(false);
  });
  it("surfaces withdrawn and rejected as terminal states", () => {
    expect(tradingIntentProgress({ ...base, lifecycle_state: "withdrawn" }).terminal).toBe("withdrawn");
    expect(tradingIntentProgress({ ...base, lifecycle_state: "rejected" }).terminal).toBe("rejected");
  });
});

