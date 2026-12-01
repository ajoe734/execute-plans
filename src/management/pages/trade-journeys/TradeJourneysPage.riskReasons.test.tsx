import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import i18n from "@/i18n";
import { TradeJourneyDetailPage, TradeJourneysPage } from "./TradeJourneysPage";
import * as api from "@/lib/bff-v1/tradeJourneys";
import { reasonText } from "./journeyReadable";
import detailBody from "./__fixtures__/recorded/detail_tj_2079f9fc_single_name_limit.json";
import listRow from "./__fixtures__/recorded/list_row_tj_2079f9fc_single_name_limit.json";
import evidence from "./__evidence__/FE-TRADE-JOURNEY-RISK-REASON-LABELS-20261201.evidence.json";

vi.mock("@/lib/auth/AuthProvider", async importOriginal => {
  const actual = await importOriginal<typeof import("@/lib/auth/AuthProvider")>();
  return { ...actual, useAuth: () => ({ session: null, user: null, bffSession: null,
    bffError: null, loading: false, retryBffSession: vi.fn(), signOut: vi.fn(), devLogin: vi.fn() }) };
});
vi.mock("@/lib/bff-v1/tradeJourneys", async importOriginal => {
  const actual = await importOriginal<typeof api>();
  return { ...actual, listTradeJourneys: vi.fn(), getTradeJourney: vi.fn(),
    getTradeJourneyTimeline: vi.fn(), getTradeJourneyEvidence: vi.fn(), resolveTradeJourney: vi.fn(),
    subscribeTradeJourneys: vi.fn(() => ({ close() {} })) };
});

const detail = detailBody as api.JourneyDetailEnvelope;
const row = listRow as api.JourneyRow;
const recordedTimeline = evidence.recorded_timeline as api.JourneyTimelineEnvelope;
const t = (key: string, params?: Record<string, unknown>) => String(i18n.t(key, params));
const singleName = "單一標的持股上限 10%：買進後會到 20.2%、權益 100,309、委託 45 股";
const labels = [
  ["single_name_limit", "單一標的持股上限"],
  ["max_sector_exposure", "產業曝險上限"],
  ["sector_exposures_unavailable", "缺少產業曝險資料"],
  ["turnover_limit", "週轉率上限"],
  ["turnover_unavailable", "缺少週轉率資料"],
  ["liquidity_order_pct_adv_breach", "委託量超過日均量比例上限"],
  ["liquidity_min_adv_breach", "日均成交量低於下限"],
  ["liquidity_unavailable", "缺少流動性資料"],
  ["leverage_limit", "槓桿上限"],
  ["max_leverage", "槓桿上限"],
  ["gross_limit", "總曝險上限"],
  ["net_limit", "淨曝險上限"],
  ["cash_reserve", "現金保留下限"],
  ["max_single_name_weight", "單一標的持股上限"],
  ["available_cash_after_fees", "扣除費用後現金不足"],
  ["competing_reservation", "其他委託已預留額度"],
  ["initial_margin", "初始保證金不足"],
  ["no_feasible_instrument", "沒有可下單的商品"],
  ["already_at_target", "已達目標部位，不需下單"],
  ["position_already_closed", "部位已平倉"],
  ["target_notional", "已達目標金額"],
  ["existing_holdings_target_notional", "現有持股已達目標金額"],
  ["flat_view", "策略沒有方向"],
];

function renderList(item: api.JourneyRow = row) {
  vi.mocked(api.listTradeJourneys).mockResolvedValue({ data: { items: [item] },
    page_info: { total: 1, page_size: 25 }, meta: detail.meta });
  return render(<MemoryRouter initialEntries={["/management/trade-journeys"]}>
    <Routes><Route path="/management/trade-journeys" element={<TradeJourneysPage />} /></Routes>
  </MemoryRouter>);
}
function renderDetail(item = detail.data, timeline = recordedTimeline) {
  vi.mocked(api.getTradeJourney).mockResolvedValue({ ...detail, data: item });
  vi.mocked(api.getTradeJourneyTimeline).mockResolvedValue(timeline);
  // Raw outcome/timeline must remain available even if the evidence endpoint omits them.
  vi.mocked(api.getTradeJourneyEvidence).mockResolvedValue({ data: { recorded: true }, meta: detail.meta });
  return render(<MemoryRouter initialEntries={[`/management/trade-journeys/${item.journey_id}`]}>
    <Routes><Route path="/management/trade-journeys/:journeyId" element={<TradeJourneyDetailPage />} /></Routes>
  </MemoryRouter>);
}
const summary = () => screen.getByRole("region", { name: "這筆旅程的情況" });
function readable() {
  const copy = document.body.cloneNode(true) as HTMLElement;
  copy.querySelectorAll("details, pre, code").forEach(node => node.remove());
  return copy.textContent;
}
beforeEach(async () => { vi.clearAllMocks(); await i18n.changeLanguage("zh-TW"); });
afterEach(cleanup);

describe("recorded tj_2079f9fc risk rejection", () => {
  it("explains the single-name cap and post-buy weight in the list without adding requests", async () => {
    renderList();
    const tr = (await screen.findByText(row.journey_id)).closest("tr")!;
    expect(tr).toHaveTextContent(singleName);
    expect(tr).not.toHaveTextContent("single_name_limit");
    expect(api.listTradeJourneys).toHaveBeenCalledTimes(1);
    expect(api.getTradeJourney).not.toHaveBeenCalled();
  });
  it("uses the same sentence in detail, risk stage and recorded timeline; preserves exact raw values", async () => {
    renderDetail();
    await screen.findByRole("region", { name: "這筆旅程的情況" });
    expect(summary()).toHaveTextContent(singleName);
    expect(screen.getByLabelText("風險評估: 風控駁回")).toHaveTextContent(singleName);
    expect(screen.getAllByText(singleName).length).toBeGreaterThanOrEqual(2);
    expect(readable()).not.toContain("single_name_limit");
    expect(readable()).not.toContain("原因代碼");
    const raw = screen.getByLabelText("證據");
    expect(raw.closest("details")).toHaveTextContent("原始資料");
    const parsed = JSON.parse(raw.textContent!);
    expect(parsed.outcome).toEqual(detail.data.outcome);
    expect(parsed.stages).toEqual(detail.data.stages);
    expect(parsed.stage_events).toEqual(detail.data.stage_events);
    expect(parsed.timeline).toEqual(recordedTimeline.data.items);
    expect(parsed.evidence).toEqual({ recorded: true });
    expect(api.getTradeJourney).toHaveBeenCalledTimes(1);
    expect(api.getTradeJourneyTimeline).toHaveBeenCalledTimes(1);
    expect(api.getTradeJourneyEvidence).toHaveBeenCalledTimes(1);
  });
  it("renders matching English labels and units", async () => {
    await i18n.changeLanguage("en-US");
    renderDetail();
    expect(await screen.findByRole("region", { name: "What happened to this journey" })).toHaveTextContent(
      "Single-name holding weight limit 10%: after buying, would reach 20.2%, Equity 100,309, requested 45 shares",
    );
  });
});

describe("risk and no-trade reason contracts", () => {
  it("has matching English strings for every new risk figure key", () => {
    const zh = i18n.getResource("zh-TW", "translation", "tradeJourneys.riskFigures");
    const en = i18n.getResource("en-US", "translation", "tradeJourneys.riskFigures");
    expect(Object.keys(en).sort()).toEqual(Object.keys(zh).sort());
    for (const value of Object.values(en)) expect(value).toEqual(expect.any(String));
  });
  it.each(labels)("names %s in both locales", async (code, label) => {
    expect(reasonText(code, undefined, t)).toBe(label);
    await i18n.changeLanguage("en-US");
    expect(reasonText(code, undefined, t)).not.toMatch(/Reason code|tradeJourneys\.|[\u3400-\u9fff]/);
  });
  it.each([
    ["max_sector_exposure", { required: 0.3, available: 100000, limit: 0.2 }, "交易後比重 30%、權益 100,000、上限 20%"],
    ["sector_exposures_unavailable", { required: 0.1, available: 100000, limit: 0.2 }, "委託比重 10%、權益 100,000、上限 20%"],
    ["turnover_limit", { required: 0.3, available: 100000, limit: 0.2 }, "週轉率 30%、權益 100,000、上限 20%"],
    ["turnover_unavailable", { required: 0.1, available: 100000, limit: 0.2 }, "委託比重 10%、權益 100,000、上限 20%"],
    ["leverage_limit", { required: 2.1, available: 100000, limit: 2 }, "交易後曝險 2.1 倍、權益 100,000、上限 2 倍"],
    ["gross_limit", { required: 1.5, available: 100000, limit: 1 }, "交易後曝險 1.5 倍、權益 100,000、上限 1 倍"],
    ["net_limit", { required: -1.5, available: 100000, limit: 1 }, "交易後曝險 -1.5 倍、權益 100,000、上限 1 倍"],
    ["liquidity_order_pct_adv_breach", { required: 0.2, available: 1000, limit: 0.1 }, "委託量占日均量 20%、日均成交量 1,000 股、上限 10%"],
    ["liquidity_min_adv_breach", { required: 1000, available: 500, limit: 1000 }, "最低日均成交量 1,000 股、日均成交量 500 股、下限 1,000 股"],
    ["liquidity_unavailable", { required: 45, available: 0, limit: 1000 }, "委託量 45 股、日均成交量 0 股、限制 1,000 股"],
    ["cash_reserve", { required: 1000, available: 100000, limit: 500 }, "應保留金額 1,000、權益 100,000、可動用現金 500"],
  ] as const)("renders the dimensions of %s in detail", async (code, figures, sentence) => {
    renderDetail({ ...detail.data, outcome: { kind: "rejected", reason_code: code, reason_detail: figures },
      stages: {}, stage_events: {} }, { ...recordedTimeline, data: { ...recordedTimeline.data, items: [] } });
    await screen.findByRole("region", { name: "這筆旅程的情況" });
    expect(summary()).toHaveTextContent(sentence);
    expect(summary()).not.toHaveTextContent("原因代碼");
    expect(JSON.parse(screen.getByLabelText("證據").textContent!).outcome.reason_detail).toEqual(figures);
  });
  it.each(["list", "detail"])("explains an already-at-target paper_order_simulated no-trade in %s", async surface => {
    const event = { event_id: "at-target-event", stage: "trade_decision", stage_status: "succeeded",
      event_type: "paper_order_simulated", broker_submission_status: "no_trade_at_submission",
      reason_code: "already_at_target", source: "execution.paper_runtime" };
    const noTrade: api.JourneyDetail = { ...detail.data, status: "completed", current_stage: "trade_decision",
      outcome: { kind: "no_trade", reason_code: "already_at_target" },
      stages: { trade_decision: { status: "succeeded" } }, stage_events: { trade_decision: event } };
    if (surface === "list") renderList(noTrade);
    else renderDetail(noTrade, { ...recordedTimeline, data: { ...recordedTimeline.data, items: [event] } });
    await screen.findByText(noTrade.journey_id);
    expect(readable()).toContain("已達目標部位，不需下單");
    expect(readable()).not.toMatch(/風控駁回|原因代碼|already_at_target|no_trade_at_submission/);
  });
  it("preserves unknown and previously labelled sentences exactly", () => {
    const figures = { required: 0.2018759515954928, available: 100309.12468749999, limit: 0.1 };
    expect(reasonText("future_risk_code", figures, t)).toBe("原因代碼 future_risk_code：需要 0.2019、可用 100,309.1247、限額 0.1");
    expect(reasonText("insufficient_cash", { required: 1200, available: 1000 }, t)).toBe("現金不足：需要 1,200、可用 1,000");
    expect(reasonText("hold_signal", undefined, t)).toBe("策略訊號為持有，本日不下單");
  });
  it("does not invent missing figures and preserves explicit insufficient-evidence copy", () => {
    expect(reasonText("single_name_limit", { required: null, available: false, limit: undefined }, t)).toBe("單一標的持股上限");
    expect(reasonText("leverage_limit", { required: "2.5", available: 0, limit: 2 }, t, ["reject_reason"]))
      .toBe("槓桿上限：交易後曝險 2.5 倍、權益 0、上限 2 倍 · 證據不足（缺少：駁回原因）");
    expect(reasonText("single_name_limit", { required: 0.2, limit: 0.1 }, t, undefined, "sell"))
      .toBe("單一標的持股上限 10%：賣出後會到 20%");
  });
});
