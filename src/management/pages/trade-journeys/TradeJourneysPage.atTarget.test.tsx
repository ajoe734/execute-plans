import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import i18n from "@/i18n";
import * as api from "@/lib/bff-v1/tradeJourneys";
import { TradeJourneyDetailPage, TradeJourneysPage } from "./TradeJourneysPage";
import { formatMoney, instrumentFiguresText, reasonText, reconciliationAnalysisView } from "./journeyReadable";
import detailBody from "./__fixtures__/recorded/detail_tj_2079f9fc_single_name_limit.json";
import listRow from "./__fixtures__/recorded/list_row_tj_2079f9fc_single_name_limit.json";
import riskEvidence from "./__evidence__/FE-TRADE-JOURNEY-RISK-REASON-LABELS-20261201.evidence.json";

vi.mock("@/lib/auth/AuthProvider", async importOriginal => {
  const actual = await importOriginal<typeof import("@/lib/auth/AuthProvider")>();
  return {
    ...actual,
    useAuth: () => ({
      session: null,
      user: null,
      bffSession: null,
      bffError: null,
      loading: false,
      retryBffSession: vi.fn(),
      signOut: vi.fn(),
      devLogin: vi.fn(),
    }),
  };
});

vi.mock("@/lib/bff-v1/tradeJourneys", async importOriginal => {
  const actual = await importOriginal<typeof api>();
  return {
    ...actual,
    listTradeJourneys: vi.fn(),
    getTradeJourney: vi.fn(),
    getTradeJourneyTimeline: vi.fn(),
    getTradeJourneyEvidence: vi.fn(),
    resolveTradeJourney: vi.fn(),
    subscribeTradeJourneys: vi.fn(() => ({ close() {} })),
  };
});

const recordedDetail = detailBody as api.JourneyDetailEnvelope;
const recordedRow = listRow as api.JourneyRow;
const recordedTimeline = riskEvidence.recorded_timeline as api.JourneyTimelineEnvelope;
const t = (key: string, params?: Record<string, unknown>) => String(i18n.t(key, params));

function renderList(item: api.JourneyRow) {
  vi.mocked(api.listTradeJourneys).mockResolvedValue({
    data: { items: [item] },
    page_info: { total: 1, page_size: 25 },
    meta: recordedDetail.meta,
  });
  return render(
    <MemoryRouter initialEntries={["/management/trade-journeys"]}>
      <Routes>
        <Route path="/management/trade-journeys" element={<TradeJourneysPage />} />
      </Routes>
    </MemoryRouter>,
  );
}

function renderDetail(item: api.JourneyDetail, timelineItems: api.JourneyTimelineEvent[] = []) {
  vi.mocked(api.getTradeJourney).mockResolvedValue({ ...recordedDetail, data: item });
  vi.mocked(api.getTradeJourneyTimeline).mockResolvedValue({
    ...recordedTimeline,
    data: { ...recordedTimeline.data, items: timelineItems },
  });
  vi.mocked(api.getTradeJourneyEvidence).mockResolvedValue({ data: { recorded: true }, meta: recordedDetail.meta });
  return render(
    <MemoryRouter initialEntries={[`/management/trade-journeys/${item.journey_id}`]}>
      <Routes>
        <Route path="/management/trade-journeys/:journeyId" element={<TradeJourneyDetailPage />} />
      </Routes>
    </MemoryRouter>,
  );
}

const summary = () => screen.getByRole("region", { name: "這筆旅程的情況" });

function readable() {
  const copy = document.body.cloneNode(true) as HTMLElement;
  copy.querySelectorAll("details, pre, code").forEach(node => node.remove());
  return copy.textContent ?? "";
}

function makeAtTargetJourney(
  journeyId: string,
  reasonDetail: api.JourneyAtTargetReasonDetail | Record<string, unknown> | null | undefined,
): { detail: api.JourneyDetail; timeline: api.JourneyTimelineEvent[] } {
  const event: api.JourneyTimelineEvent = {
    event_id: `ev-${journeyId}`,
    source_event_id: `ev-${journeyId}`,
    stage: "trade_decision",
    event_type: "paper_order_simulated",
    stage_status: "succeeded",
    status: "succeeded",
    broker_submission_status: "no_trade_at_submission",
    reason_code: "already_at_target",
    ...(reasonDetail !== undefined ? { reason_detail: reasonDetail } : {}),
    source: "execution.paper_runtime",
  };
  const detail: api.JourneyDetail = {
    ...recordedDetail.data,
    journey_id: journeyId,
    status: "completed",
    current_stage: "trade_decision",
    severity: "info",
    side: "buy",
    quantity: 45,
    outcome: {
      kind: "no_trade",
      reason_code: "already_at_target",
      ...(reasonDetail !== undefined ? { reason_detail: reasonDetail } : {}),
      source_event_id: `ev-${journeyId}`,
    },
    stages: {
      signal_generation: { status: "succeeded" },
      trade_decision: {
        status: "succeeded",
        reason_code: "already_at_target",
        ...(reasonDetail !== undefined ? { reason_detail: reasonDetail } : {}),
        source_event_id: `ev-${journeyId}`,
      },
    },
    stage_events: { trade_decision: event },
  };
  return { detail, timeline: [event] };
}

beforeEach(async () => {
  vi.clearAllMocks();
  await i18n.changeLanguage("zh-TW");
});

afterEach(cleanup);

describe("money amount rounding in recorded tj_2079f9fc and close comparisons", () => {
  it("renders recorded tj_2079f9fc equity 100309.12468749999 as whole 100,309 in list and detail while preserving raw data", async () => {
    const expected = "單一標的持股上限 10%：買進後會到 20.2%、權益 100,309、委託 45 股";
    renderList(recordedRow);
    const tr = (await screen.findByText(recordedRow.journey_id)).closest("tr")!;
    expect(tr).toHaveTextContent(expected);
    expect(tr).not.toHaveTextContent("100,309.1247");
    expect(api.listTradeJourneys).toHaveBeenCalledTimes(1);
    expect(api.getTradeJourney).not.toHaveBeenCalled();

    cleanup();
    renderDetail(recordedDetail.data, recordedTimeline.data.items);
    await screen.findByRole("region", { name: "這筆旅程的情況" });
    expect(summary()).toHaveTextContent(expected);
    expect(screen.getByLabelText("風險評估: 風控駁回")).toHaveTextContent(expected);
    expect(readable()).not.toContain("100,309.1247");
    const raw = JSON.parse(screen.getByLabelText("證據").textContent!);
    expect(raw.outcome.reason_detail.available).toBe(100309.12468749999);
    expect(api.getTradeJourney).toHaveBeenCalledTimes(1);
    expect(api.getTradeJourneyTimeline).toHaveBeenCalledTimes(1);
    expect(api.getTradeJourneyEvidence).toHaveBeenCalledTimes(1);
  });

  it("renders two decimals on a cash rejection when whole units would hide the shortfall, keeping raw values intact", async () => {
    const closeDetail = { required: 10000.4, available: 10000.2, requested_quantity: 45 };
    const closeEvent: api.JourneyTimelineEvent = {
      event_id: "ev-close-cash",
      source_event_id: "ev-close-cash",
      stage: "risk_evaluation",
      event_type: "order_rejection",
      stage_status: "rejected",
      status: "rejected",
      reason_code: "insufficient_cash",
      reason_detail: closeDetail,
      submitted_to_broker: false,
      order_status: "not_submitted",
      source: "execution.paper_runtime",
    };
    const closeRow: api.JourneyDetail = {
      ...recordedDetail.data,
      journey_id: "tj_close_cash_shortfall",
      outcome: {
        kind: "rejected",
        rejected_stage: "risk_evaluation",
        reason_code: "insufficient_cash",
        reason_detail: closeDetail,
        submitted_to_broker: false,
        order_status: "not_submitted",
        source_event_id: "ev-close-cash",
      },
      stages: {
        risk_evaluation: {
          status: "rejected",
          reason_code: "insufficient_cash",
          reason_detail: closeDetail,
          source_event_id: "ev-close-cash",
        },
        order_submission: { status: "not_submitted", order_status: "not_submitted", submitted_to_broker: false },
      },
      stage_events: { risk_evaluation: closeEvent },
    };

    const expected = "現金不足：需要 10,000.40、可用 10,000.20、委託 45 股";
    renderList(closeRow);
    const tr = (await screen.findByText(closeRow.journey_id)).closest("tr")!;
    expect(tr).toHaveTextContent(expected);

    cleanup();
    renderDetail(closeRow, [closeEvent]);
    await screen.findByRole("region", { name: "這筆旅程的情況" });
    expect(summary()).toHaveTextContent(expected);
    expect(screen.getByLabelText("風險評估: 風控駁回")).toHaveTextContent(expected);
    const raw = JSON.parse(screen.getByLabelText("證據").textContent!);
    expect(raw.outcome.reason_detail).toEqual(closeDetail);
  });

  it("rounds money amounts across all cash rejection codes and cash_reserve while falling back to 2 decimals for close pairs", () => {
    expect(reasonText("insufficient_cash", { required: 100034.3461, available: 100000.12 }, t)).toBe(
      "現金不足：需要 100,034、可用 100,000",
    );
    expect(reasonText("insufficient_buying_power", { required: 50000.75, available: 42000.25 }, t)).toBe(
      "購買力不足：需要 50,001、可用 42,000",
    );
    expect(reasonText("insufficient_buying_power", { required: 10000.4, available: 10000.2 }, t)).toBe(
      "購買力不足：需要 10,000.40、可用 10,000.20",
    );
    expect(reasonText("insufficient_initial_margin", { required: 25000.8, available: 20000.3 }, t)).toBe(
      "初始保證金不足：需要 25,001、可用 20,000",
    );
    expect(reasonText("insufficient_initial_margin", { required: 10000.05, available: 10000 }, t)).toBe(
      "初始保證金不足：需要 10,000.05、可用 10,000.00",
    );
    expect(
      reasonText("cash_reserve", { required: 1000.4, available: 100309.1247, limit: 1000.2 }, t),
    ).toBe("現金保留下限：應保留金額 1,000.40、權益 100,309、可動用現金 1,000.20");
    expect(
      reasonText("cash_reserve", { required: 1000.4, available: 100309.1247, limit: 500.2 }, t),
    ).toBe("現金保留下限：應保留金額 1,000、權益 100,309、可動用現金 500");
    expect(formatMoney(-0.01, 0)).toBe("0");
  });

  it("keeps existing formatting for quantities, prices, percentages, multiples, and reconciliation variance amounts", () => {
    expect(
      instrumentFiguresText(
        { ...recordedRow, side: "buy", quantity: 45.5, price: 217.5331, filled_quantity: 45.5 },
        t,
      ),
    ).toBe("買 45.5 · @ 217.5331 · 成交 45.5 股");
    expect(reasonText("leverage_limit", { required: 2.15, available: 100309.1247, limit: 2 }, t)).toBe(
      "槓桿上限：交易後曝險 2.15 倍、權益 100,309、上限 2 倍",
    );
    const variance = reconciliationAnalysisView(
      {
        kind: "variance",
        classification: "accounting_variance",
        accounting_variance: true,
        comparison_completed: true,
        reason_code: "cash_variance",
        discrepancies: [{ check: "cash_change", status: "failed", expected: 217.5331, actual: 172.5331, delta: -45 }],
      },
      t,
    );
    expect(variance.sentence).toBe(
      "對帳差異（現金餘額與成交後應有的金額不符）：現金變動（預期 217.5331、實際 172.5331、差額 -45）",
    );
  });
});

describe("already_at_target no-trade figures (constructed fixtures)", () => {
  const fullDetail: api.JourneyAtTargetReasonDetail = {
    target_notional: 10000,
    existing_same_direction_exposure: 10125,
    existing_same_direction_weight: 0.101,
    requested_quantity: 45,
    also_zero_caps: ["max_single_name_weight"],
  };

  it("renders full already_at_target figures in list and detail (zh-TW and en-US) and keeps raw payload", async () => {
    const { detail, timeline } = makeAtTargetJourney("tj_at_target_full", fullDetail);
    const expectedZh =
      "已達目標部位，不需下單：目標金額 10,000、現有部位 10,125（10.1%）、委託 45 股、同時已達 單一標的持股上限";

    renderList(detail);
    const tr = (await screen.findByText(detail.journey_id)).closest("tr")!;
    expect(tr).toHaveTextContent(expectedZh);
    expect(tr).not.toHaveTextContent(/already_at_target|max_single_name_weight|風控駁回/);
    expect(api.listTradeJourneys).toHaveBeenCalledTimes(1);

    cleanup();
    renderDetail(detail, timeline);
    await screen.findByRole("region", { name: "這筆旅程的情況" });
    expect(summary()).toHaveTextContent(expectedZh);
    expect(screen.getAllByText(expectedZh).length).toBeGreaterThanOrEqual(2);
    expect(readable()).not.toMatch(/already_at_target|max_single_name_weight|NaN|undefined/);
    const raw = JSON.parse(screen.getByLabelText("證據").textContent!);
    expect(raw.outcome.reason_detail).toEqual(fullDetail);

    cleanup();
    await i18n.changeLanguage("en-US");
    renderDetail(detail, timeline);
    expect(await screen.findByRole("region", { name: "What happened to this journey" })).toHaveTextContent(
      "Already at the target position; no order needed: target notional 10,000, existing position 10,125 (10.1%), requested 45 shares, also reached single-name holding weight limit",
    );
  });

  it("maps every documented also_zero_caps label including max_leverage and shows raw names for unknown caps", async () => {
    const allCaps = [
      "max_single_name_weight",
      "max_sector_exposure",
      "gross_limit",
      "net_limit",
      "max_leverage",
      "available_cash_after_fees",
      "initial_margin",
      "future_unknown_cap",
    ];
    expect(reasonText("already_at_target", { also_zero_caps: allCaps }, t)).toBe(
      "已達目標部位，不需下單：同時已達 單一標的持股上限、產業曝險上限、總曝險上限、淨曝險上限、槓桿上限、扣除費用後現金不足、初始保證金不足、future_unknown_cap",
    );

    await i18n.changeLanguage("en-US");
    const enSentence = reasonText("already_at_target", { also_zero_caps: allCaps }, t);
    expect(enSentence).toContain("also reached");
    expect(enSentence).toContain("Leverage limit");
    expect(enSentence).toContain("future_unknown_cap");
    expect(enSentence).not.toMatch(/[\u3400-\u9fff]|tradeJourneys\./);
  });

  it("shows two decimals when target_notional and existing_same_direction_exposure would round to the same whole unit", () => {
    expect(
      reasonText(
        "already_at_target",
        {
          target_notional: 10000.2,
          existing_same_direction_exposure: 10000.4,
          existing_same_direction_weight: 0.1,
        },
        t,
      ),
    ).toBe("已達目標部位，不需下單：目標金額 10,000.20、現有部位 10,000.40（10%）");
  });

  it("renders partial already_at_target reason_detail without NaN, undefined, or empty placeholders", async () => {
    const partialNoTarget = {
      existing_same_direction_exposure: 10125.4,
      existing_same_direction_weight: 0.101,
    };
    const { detail, timeline } = makeAtTargetJourney("tj_at_target_partial", partialNoTarget);
    renderDetail(detail, timeline);
    await screen.findByRole("region", { name: "這筆旅程的情況" });
    expect(summary()).toHaveTextContent("已達目標部位，不需下單：現有部位 10,125（10.1%）");
    expect(readable()).not.toMatch(/目標金額|NaN|undefined|—|（）/);

    expect(reasonText("already_at_target", { existing_same_direction_exposure: 10125 }, t)).toBe(
      "已達目標部位，不需下單：現有部位 10,125",
    );
    expect(reasonText("already_at_target", { existing_same_direction_weight: 0.101 }, t)).toBe(
      "已達目標部位，不需下單：現有部位比重 10.1%",
    );
    expect(reasonText("already_at_target", { target_notional: 10000, requested_quantity: 45 }, t)).toBe(
      "已達目標部位，不需下單：目標金額 10,000、委託 45 股",
    );
    expect(
      reasonText(
        "already_at_target",
        {
          target_notional: Number.NaN,
          existing_same_direction_exposure: undefined,
          existing_same_direction_weight: "",
          requested_quantity: null,
          also_zero_caps: [],
        },
        t,
      ),
    ).toBe("已達目標部位，不需下單");
  });

  it("renders missing reason_detail as today's sentence in list and detail", async () => {
    const { detail, timeline } = makeAtTargetJourney("tj_at_target_missing", undefined);
    renderList(detail);
    const tr = (await screen.findByText(detail.journey_id)).closest("tr")!;
    expect(tr).toHaveTextContent("已達目標部位，不需下單");
    expect(tr).not.toHaveTextContent(/目標金額|現有部位|同時已達|NaN|undefined/);

    cleanup();
    renderDetail(detail, timeline);
    await screen.findByRole("region", { name: "這筆旅程的情況" });
    expect(summary()).toHaveTextContent("已達目標部位，不需下單");
    expect(readable()).not.toMatch(/目標金額|現有部位|同時已達|NaN|undefined/);
  });

  it("has matching en-US strings for every new atTarget key and max_leverage", () => {
    const zhAtTarget = i18n.getResource("zh-TW", "translation", "tradeJourneys.atTarget") as Record<string, unknown>;
    const enAtTarget = i18n.getResource("en-US", "translation", "tradeJourneys.atTarget") as Record<string, unknown>;
    expect(Object.keys(enAtTarget).sort()).toEqual(Object.keys(zhAtTarget).sort());
    for (const value of Object.values(enAtTarget)) {
      expect(value).toEqual(expect.any(String));
    }
    expect(i18n.getResource("zh-TW", "translation", "tradeJourneys.reasons.max_leverage")).toBe("槓桿上限");
    expect(i18n.getResource("en-US", "translation", "tradeJourneys.reasons.max_leverage")).toBe("Leverage limit");
  });
});
