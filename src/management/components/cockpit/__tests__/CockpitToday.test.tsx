// FE-COCKPIT-DECISION-STATUS-LABELS-20261202
import { render, screen, within } from "@testing-library/react";
import { I18nextProvider } from "react-i18next";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it } from "vitest";
import i18n from "@/i18n";
import type { CockpitTodayItem } from "@/lib/v5/management/cockpit";
import { CockpitToday } from "../CockpitToday";

const row = (id: string, name: string, d: Partial<CockpitTodayItem["decision"]>): CockpitTodayItem => ({
  personaId: id, personaName: name, runtimeStatus: "running", symbol: d.symbol ?? null,
  cycle: { status: "completed", updatedAt: "2026-12-02T01:00:00Z", failureReason: null },
  decision: { action: null, quantity: null, status: null, reason: null, occurredAt: null, symbol: null, journeyId: null, ...d },
});

const items: CockpitTodayItem[] = [
  row("p1", "衡岳", { action: "sell", quantity: 215, status: "open", reason: "pending_settlement", symbol: "0050.TWSE" }),
  row("p2", "澄川", { action: null, quantity: 1, status: "open", reason: "pending_settlement", symbol: "2317.TWSE" }),
  row("p3", "青禾", { action: "buy", quantity: 6, status: "open", reason: "pending_settlement", symbol: "2330.TWSE" }),
  row("p4", "A", { action: "buy", quantity: 10, status: "filled" }),
  row("p5", "B", { action: "buy", quantity: 10, status: "rejected", reason: "single_name_limit" }),
  row("p6", "C", { action: "buy", quantity: 3, status: "open", reason: "zzz_unknown_code" }),
  row("p7", "D", { action: "buy", quantity: 3, status: "expired", reason: "expired_no_price" }),
  row("p8", "E", { action: "sell", quantity: 3, status: "expired", reason: "superseded_by_publication" }),
];

const renderToday = async (lng: string) => {
  await i18n.changeLanguage(lng);
  render(<I18nextProvider i18n={i18n}><MemoryRouter><CockpitToday items={items} loading={false} incomplete={false} /></MemoryRouter></I18nextProvider>);
  return screen.getAllByTestId("cockpit-today-row");
};

describe("CockpitToday decision labels", () => {
  beforeEach(() => { document.body.innerHTML = ""; });

  it("pending_settlement rows never claim risk control; null action never reads as 下單", async () => {
    const rows = await renderToday("zh-TW");
    for (const i of [0, 1, 2]) {
      expect(rows[i]).toHaveTextContent("等待隔日開盤價成交");
      expect(rows[i]).not.toHaveTextContent("風控規則");
      expect(rows[i]).not.toHaveTextContent("處理中");
    }
    expect(rows[0]).toHaveTextContent("賣出 215 股");
    expect(rows[1]).toHaveTextContent("未提供動作");
    expect(rows[1]).toHaveTextContent("1 股");
    expect(rows[1]).not.toHaveTextContent("下單");
  });

  it("filled, risk-refused, unknown and lapsed rows", async () => {
    const rows = await renderToday("zh-TW");
    expect(rows[3]).toHaveTextContent("買進 10 股 已成交");
    expect(rows[4]).toHaveTextContent("被拒絕：超過單一標的上限");
    expect(rows[5]).toHaveTextContent("其他原因");
    expect(rows[5]).not.toHaveTextContent("風控");
    expect(rows[5]).not.toHaveTextContent("zzz_unknown_code");
    expect(rows[6]).toHaveTextContent("已失效：等不到開盤價");
    expect(rows[7]).toHaveTextContent("已失效：被較新的發布取代");
  });

  it("prototype-named reason/status codes never leak translation keys or object strings (zh-TW and en-US)", async () => {
    const { decisionText } = await import("../CockpitToday");
    for (const lng of ["zh-TW", "en-US"]) {
      await i18n.changeLanguage(lng);
      const t = i18n.getFixedT(lng);
      const cases = [
        { status: "open", reason: "constructor" },
        { status: "open", reason: "__proto__" },
        { status: "rejected", reason: "toString" },
        { status: "constructor", reason: null },
        { status: "__proto__", reason: null },
        { status: "hasOwnProperty", reason: "constructor" },
      ];
      for (const c of cases) {
        const text = decisionText(t, { action: "buy", quantity: 1, symbol: "2330.TWSE", journeyId: null, ...c } as never);
        expect(text).not.toMatch(/mgmt\.cockpit|\[object|native code|undefined|風控規則/);
      }
    }
  });

  it("en-US has labels without raw codes", async () => {
    const rows = await renderToday("en-US");
    expect(rows[0]).toHaveTextContent("waiting for the next session open price to fill");
    expect(rows[1]).toHaveTextContent("Action not provided");
    for (const r of rows) expect(within(r).getByRole("link").textContent).not.toMatch(/pending_settlement|zzz_unknown/);
  });

  it("backend terminal, no-order and unobserved statuses are named exactly; adversarial codes stay neutral (zh-TW and en-US)", async () => {
    const mk = (status: string, reason: string | null = null) => row("x" + status, "X", { action: "buy", quantity: 2, status, reason });
    const cases: [string, string | null, string, string][] = [
      ["completed", null, "已完成", "completed"],
      ["completed_with_variance", "cash_variance", "已完成，對帳有差異：對帳有差異", "completed with variance"],
      ["no_order", "reason_not_recorded", "未下單：原因未記錄", "no order placed"],
      ["unreconciled", "reconciliation_evidence_incomplete", "尚未完成對帳：對帳證據不完整，無法確認", "reconciliation evidence incomplete"],
      ["unreconciled", "reconciliation_identity_unverified", "尚未完成對帳：對帳身分無法確認", "reconciliation identity unverified"],
      ["unreconciled", "reconciliation_failed", "尚未完成對帳：對帳失敗", "reconciliation failed"],
      ["unreconciled", null, "尚未完成對帳", "not yet reconciled"],
      ["executing", null, "已送單，執行中", "order submitted, executing"],
      ["incomplete", null, "資料不完整", "journey data incomplete"],
      ["not_observed", null, "尚未觀測到決策", "No decision observed yet"],
      ["open", "risk_gate_new_unrecognised_code", "處理中：其他原因", "other reason"],
      ["brand_new_status", "risk_gate_x", "其他狀態", "other status"],
    ];
    for (const lng of ["zh-TW", "en-US"]) {
      await i18n.changeLanguage(lng);
      for (const [status, reason, zh, en] of cases) {
        document.body.innerHTML = "";
        render(<I18nextProvider i18n={i18n}><MemoryRouter><CockpitToday items={[mk(status, reason)]} loading={false} incomplete={false} /></MemoryRouter></I18nextProvider>);
        const text = screen.getByTestId("cockpit-today-row").textContent ?? "";
        expect(text).toContain(lng === "zh-TW" ? zh : en);
        expect(text).not.toMatch(/風控|risk|_/);
      }
    }
  });
});
