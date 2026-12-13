import React from "react";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import i18n from "@/i18n";
import * as tradingRoomModule from "@/lib/bff-v1/agora/tradingRoom";
import {
  PositionActionQueueWidget,
  isPositionActionQueueWidget,
} from "./PositionActionQueueWidget";

vi.mock("@/lib/bff-v1/agora/paperBook", () => ({ ensurePaperBook: vi.fn() }));
vi.mock("@/lib/bff-v1/agora/tradingRoom", () => ({
  getTradingRoomPaperBook: vi.fn(),
}));

/** Recorded owner-scoped paper-book readback shape (GET /bff/agora/trading-room/paper-book). */
const PAPER_BOOK = {
  status: "ok",
  environment: "paper",
  agora_user_id: "admintest",
  as_of: "2026-11-27T08:00:00Z",
  settlement_source: "pantheon_paper_proxy",
  execution_authority: "none",
  execution_observation_kind: "pantheon_paper_proxy",
  no_order_route_proof: "agora_paper_book_readback_only",
  paper_book: {
    capital_pool_id: "pool-persona-paper-001",
    runtime_binding_id: "rb-001",
    runtime_id: "rt-001",
    starting_capital: 10000000,
    currency: "TWD",
  },
  summary: { open_position_count: 1, fill_count: 1, realized_pnl: 0, unrealized_pnl: 15000 },
  positions: [
    {
      position_id: "pos-2330",
      symbol: "2330.TW",
      side: "long",
      quantity: 1000,
      avg_entry_price: 940,
      mark_price: 955,
      unrealized_pnl: 15000,
      settlement_source: "pantheon_paper_proxy",
    },
  ],
  fills: [
    {
      fill_id: "fill-2330-01",
      symbol: "2330.TW",
      side: "buy",
      quantity: 1000,
      price: 940,
      filled_at: "2026-11-27T01:30:00Z",
      settlement_source: "pantheon_paper_proxy",
    },
  ],
} as unknown as tradingRoomModule.TradingRoomPaperBookReadback;

describe("PositionActionQueueWidget (position_action_queue registry widget)", () => {
  const read = vi.mocked(tradingRoomModule.getTradingRoomPaperBook);

  beforeEach(async () => {
    await i18n.changeLanguage("zh-TW");
    read.mockReset();
  });
  afterEach(() => cleanup());

  it("recognises only the registry type", () => {
    expect(isPositionActionQueueWidget("position_action_queue")).toBe(true);
    expect(isPositionActionQueueWidget("signal_decision_queue")).toBe(false);
  });

  it("renders the read-only notices, positions list and fills list from the paper-book read, with no order action", async () => {
    read.mockResolvedValue(PAPER_BOOK);
    render(<PositionActionQueueWidget positionSummaries={[]} />);

    expect(await screen.findByTestId("paper-book-positions-list")).toHaveTextContent("2330.TW");
    expect(screen.getByTestId("paper-book-fills-list")).toHaveTextContent("買入 · 數量 1,000 股 · 成交價 940");
    expect(screen.getByTestId("paper-book-proxy-badge")).toHaveTextContent("Pantheon 紙上交易模擬成交（非實際成交）");
    expect(screen.getByTestId("paper-book-no-order-action")).toHaveTextContent("僅供唯讀檢視 · 無任何下單按鈕");
    expect(screen.getByTestId("position-action-queue-widget").querySelectorAll("button").length).toBe(0);
    expect(read).toHaveBeenCalledTimes(1);
    expect(read).toHaveBeenCalledWith({ strategyId: undefined });
  });

  it("passes the strategy scope through for strategy workspaces", async () => {
    read.mockResolvedValue(PAPER_BOOK);
    render(<PositionActionQueueWidget strategyId="strat-001" positionSummaries={[]} />);
    await screen.findByTestId("paper-book-positions-list");
    expect(read).toHaveBeenCalledWith({ strategyId: "strat-001" });
  });

  it("keeps the first-use state for a missing book and does not fill the widget with fabricated rows", async () => {
    read.mockResolvedValue(null);
    render(<PositionActionQueueWidget positionSummaries={[]} />);
    expect(await screen.findByTestId("paper-book-ensure")).toBeEnabled();
    expect(screen.queryByTestId("paper-book-positions-list")).toBeNull();
    expect(screen.getByTestId("position-action-queue")).toHaveTextContent("沒有未平倉部位。");
  });

  it("shows the read error with a reload action", async () => {
    read.mockRejectedValue(new Error("boom"));
    render(<PositionActionQueueWidget positionSummaries={[]} />);
    expect(await screen.findByRole("alert")).toHaveTextContent("boom");
  });
});
