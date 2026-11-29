import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import i18n from "@/i18n";
import { TradeJourneyDetailPage, TradeJourneysPage } from "./TradeJourneysPage";
import * as api from "@/lib/bff-v1/tradeJourneys";
import { instrumentFiguresText } from "./journeyReadable";
import detailBody from "./__fixtures__/recorded/detail_tj_e6eb7d82_quantity_adjustment.json";
import listRow from "./__fixtures__/recorded/list_row_tj_e6eb7d82_quantity_adjustment.json";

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


const detail = detailBody as api.JourneyDetailEnvelope;
const row = listRow as api.JourneyRow;
const figures = "決策 46 股 · 下單時調整為 45 股 · @ 217.5 · 成交 45 股";
const explanation = "決策 46 股，下單時調整為 45 股。調整原因：單一標的持股上限。";

function renderList(item: api.JourneyRow = row) {
  vi.mocked(api.listTradeJourneys).mockResolvedValue({
    data: { items: [item] }, page_info: { total: 1, page_size: 25 }, meta: detail.meta,
  });
  return render(<MemoryRouter initialEntries={["/management/trade-journeys"]}>
    <Routes><Route path="/management/trade-journeys" element={<TradeJourneysPage />} /></Routes>
  </MemoryRouter>);
}
function renderDetail(item: api.JourneyDetail = detail.data) {
  vi.mocked(api.getTradeJourney).mockResolvedValue({ ...detail, data: item });
  vi.mocked(api.getTradeJourneyTimeline).mockResolvedValue({
    data: { items: Object.values(item.stage_events ?? {}) },
    page_info: { total: Object.keys(item.stage_events ?? {}).length, page_size: 100 }, meta: detail.meta,
  });
  vi.mocked(api.getTradeJourneyEvidence).mockResolvedValue({ data: { recorded: true }, meta: detail.meta });
  return render(<MemoryRouter initialEntries={[`/management/trade-journeys/${item.journey_id}`]}>
    <Routes><Route path="/management/trade-journeys/:journeyId" element={<TradeJourneyDetailPage />} /></Routes>
  </MemoryRouter>);
}
const summary = () => screen.getByRole("region", { name: "這筆旅程的情況" });

beforeEach(async () => { vi.clearAllMocks(); await i18n.changeLanguage("zh-TW"); });
afterEach(cleanup);

describe("recorded tj_e6eb7d82 submission quantity adjustment", () => {
  it("shows decision, submitted and filled quantities together in the list with a completed explanation", async () => {
    renderList();
    const tr = (await screen.findByText(row.journey_id)).closest("tr")!;
    expect(within(tr).getByText(figures)).toBeInTheDocument();
    expect(tr).toHaveTextContent(`已完成；${explanation}`);
    expect(tr).not.toHaveTextContent("已正常完成，沒有異常");
    expect(api.listTradeJourneys).toHaveBeenCalledTimes(1);
  });
  it("shows the recorded detail quantities and explains why in 發生什麼 without adding requests", async () => {
    renderDetail();
    expect(await screen.findByText(figures, { exact: false })).toBeInTheDocument();
    expect(summary()).toHaveTextContent(`發生什麼已完成；${explanation}`);
    expect(summary()).not.toHaveTextContent("沒有異常");
    expect(api.getTradeJourney).toHaveBeenCalledTimes(1);
    expect(api.getTradeJourneyTimeline).toHaveBeenCalledTimes(1);
    expect(api.getTradeJourneyEvidence).toHaveBeenCalledTimes(1);
  });
  it.each([
    ["max_single_name_weight", "單一標的持股上限"],
    ["available_holding_quantity", "只能賣出現有持股"],
    ["holdings_reduced_preserve_risk_reducing_exit", "持股已減少而保留降低風險的出場"],
    ["submission_risk_budget_recheck", "送單前重新檢查風險預算"],
    ["reason_not_recorded", "系統沒有記錄調整原因"],
    ["future_resize_reason", "下單時依風控上限調整股數"],
  ])("explains %s in words and keeps its code only in raw data", async (reason_code, label) => {
    renderDetail({ ...detail.data, quantity_adjustment: { ...detail.data.quantity_adjustment!, reason_code } });
    await screen.findByText(figures, { exact: false });
    expect(summary()).toHaveTextContent(`調整原因：${label}。`);
    const raw = screen.getByLabelText("證據");
    expect(raw.closest("details")).toHaveTextContent("原始資料");
    expect(raw).toHaveTextContent(reason_code);
    const readable = document.body.cloneNode(true) as HTMLElement;
    readable.querySelectorAll("details, pre, code").forEach(n => n.remove());
    expect(readable.textContent).not.toContain(reason_code);
  });
  it.each([null, undefined])("preserves existing detail copy when quantity_adjustment is %s", async quantity_adjustment => {
    renderDetail({ ...detail.data, quantity_adjustment });
    expect(await screen.findByText("買 46 · @ 217.5 · 成交 45 股", { exact: false })).toBeInTheDocument();
    expect(summary()).toHaveTextContent("已正常完成，沒有異常。");
    expect(summary()).not.toHaveTextContent("下單時調整");
  });
  it("preserves the existing list status without a quantity adjustment", async () => {
    renderList({ ...row, quantity_adjustment: null });
    const tr = (await screen.findByText(row.journey_id)).closest("tr")!;
    expect(tr).toHaveTextContent("買 46 · @ 217.5 · 成交 45 股");
    expect(tr).toHaveTextContent("已完成");
    expect(tr).not.toHaveTextContent("調整原因");
  });
  it("does not hide an adverse outcome when a quantity adjustment is present", async () => {
    renderDetail({ ...detail.data, outcome: { kind: "rejected", reason_code: "reason_not_recorded" } });
    await screen.findByText(figures, { exact: false });
    expect(summary()).toHaveTextContent("駁回");
    expect(summary()).toHaveTextContent(explanation);
  });
  it("uses adjustment quantities from the contract and displays absent quantities as unknown", () => {
    const t = (key: string, params?: Record<string, unknown>) => String(i18n.t(key, params));
    expect(instrumentFiguresText({ ...row, quantity_adjustment: {
      requested_quantity: 100, adjusted_quantity: 0, reason_code: "reason_not_recorded",
    } }, t)).toContain("決策 100 股 · 下單時調整為 0 股");
    expect(instrumentFiguresText({ ...row, quantity_adjustment: {
      requested_quantity: null, adjusted_quantity: null, reason_code: "reason_not_recorded",
    } }, t)).toContain("決策 — 股 · 下單時調整為 — 股");
  });
  it("renders matching English figures and the adjustment explanation", async () => {
    await i18n.changeLanguage("en-US");
    renderDetail();
    expect(await screen.findByText("decision 46 shares · adjusted to 45 shares at submission · @ 217.5 · filled 45 shares", { exact: false })).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "What happened to this journey" })).toHaveTextContent(
      "Completed; Decision 46 shares, adjusted to 45 shares at submission. Reason: single-name holding weight limit.",
    );
  });
});
