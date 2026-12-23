import { describe, expect, it } from "vitest";
import i18n from "@/i18n";
import {
  effectiveSurfaceStatus,
  formatIssueCode,
  formatPositionsReason,
  issueReasonCode,
} from "./portfolioSourceReason";

const tEn = i18n.getFixedT("en-US") as never;
const tZh = i18n.getFixedT("zh-TW") as never;

const EXPECTED = {
  rebuild: {
    en: "Paper ledger rebuild incomplete: older fills lack required data (such as fees)",
    zh: "紙上帳本重建未完成：舊成交缺少必要資料（例如手續費）",
  },
  loading: {
    en: "Fill history read did not finish (timed out, exceeded a read limit, or was unavailable)",
    zh: "成交歷史讀取未完成（讀取逾時、超過上限或暫時無法讀取）",
  },
  identity: {
    en: "Account identity mismatch: fills do not match the ledger",
    zh: "帳戶身分不一致：成交紀錄與帳本對不上",
  },
  projection: {
    en: "Fill events have not been projected yet",
    zh: "成交事件尚未投影到帳本",
  },
  rowLimit: {
    en: "This account holds more positions than can be shown here",
    zh: "此帳戶的持倉筆數超過可顯示上限",
  },
  ledgerRefused: {
    en: "Official paper ledger cannot be read right now",
    zh: "目前無法讀取正式紙上帳本",
  },
  bookMissing: {
    en: "No official paper ledger is available for this account, so positions are not shown.",
    zh: "這個帳戶沒有可讀的正式帳本，所以不顯示持倉。",
  },
  bookSuperseded: {
    en: "A newer strategy version has taken over this account; its positions are shown on the current version's row.",
    zh: "這個帳戶已由較新的策略版本接手，持倉顯示在目前版本那一列。",
  },
  bookAwaitingSwitch: {
    en: "This account just switched to a new strategy version; positions appear once its first ledger arrives.",
    zh: "剛換成新的策略版本，正在等新版本的第一份帳本，收到後會自動顯示。",
  },
  bookPendingSwitch: {
    en: "The new strategy version is reporting but its ledger has not arrived yet, so positions are withheld.",
    zh: "新的策略版本已開始回報，但帳本還沒送到，所以暫不顯示持倉。",
  },
  neutral: {
    en: "Positions are unavailable for now",
    zh: "持倉暫時無法取得",
  },
} as const;

type ReasonGroup = keyof typeof EXPECTED;

const ALL_MAPPED_CODES: ReadonlyArray<readonly [string, ReasonGroup]> = [
  // Missing fill data (5)
  ["paper_account_fill_costs_missing", "rebuild"],
  ["fill_costs_missing", "rebuild"],
  ["paper_account_futures_recovery_requires_settlement_history", "rebuild"],
  ["paper_account_committed_fill_history_gap", "rebuild"],
  ["paper_account_committed_fill_sequence_gap", "rebuild"],
  ["paper_account_fill_history_incomplete", "rebuild"],
  // History read did not finish (10)
  ["paper_account_history_page_timeout", "loading"],
  ["paper_account_history_byte_limit", "loading"],
  ["paper_account_history_page_limit", "loading"],
  ["history_page_limit", "loading"],
  ["paper_account_history_deadline", "loading"],
  ["paper_account_durable_history_unavailable", "loading"],
  ["paper_account_durable_history_read_failed", "loading"],
  ["durable_history_read_failed", "loading"],
  ["paper_account_history_owner_unavailable", "loading"],
  ["paper_account_projection_history_behind", "loading"],
  ["paper_account_projection_pending_limit", "loading"],
  ["paper_account_projection_byte_limit", "loading"],
  // Account identity (3)
  ["paper_account_fill_account_mismatch", "identity"],
  ["paper_account_history_lineage_mismatch", "identity"],
  ["history_lineage_mismatch", "identity"],
  ["paper_account_history_identity_mismatch", "identity"],
  // Fill events not yet projected (1, no prefix)
  ["fill_event_gap", "projection"],
  ["paper_account_fill_event_gap", "projection"],
  // Too many rows (1)
  ["paper_account_position_row_limit", "rowLimit"],
  // Official ledger refused (5, no paper_account_ prefix)
  ["paper_ledger_load_error", "ledgerRefused"],
  ["paper_ledger_binding_error", "ledgerRefused"],
  ["paper_ledger_persist_error", "ledgerRefused"],
  ["paper_ledger_restore_error", "ledgerRefused"],
  ["paper_ledger_book_unsaved", "ledgerRefused"],
  // No official ledger book to read positions from (4, no prefix)
  ["ledger_book_missing", "bookMissing"],
  ["ledger_book_superseded", "bookSuperseded"],
  ["ledger_book_awaiting_after_binding_switch", "bookAwaitingSwitch"],
  ["ledger_book_pending_after_binding_switch", "bookPendingSwitch"],
  // Invented / unknown codes with either prefix -> neutral (no guessed cause)
  ["paper_account_something_new", "neutral"],
  ["paper_account_invented_unmapped_reason", "neutral"],
  ["paper_ledger_something_new", "neutral"],
];

describe("portfolioSourceReason", () => {
  it.each(ALL_MAPPED_CODES)("maps %s to %s in en-US and zh-TW without leaking internal prefixes", (code, group) => {
    const enText = formatPositionsReason(code, tEn);
    const zhText = formatPositionsReason(code, tZh);
    expect(enText).toBe(EXPECTED[group].en);
    expect(zhText).toBe(EXPECTED[group].zh);
    expect(enText).not.toMatch(/paper_account_|paper_ledger_/);
    expect(zhText).not.toMatch(/paper_account_|paper_ledger_/);
    expect(enText).not.toContain(code);
    expect(zhText).not.toContain(code);
  });

  it("does not promise that a timed-out or over-limit history read will finish by itself", () => {
    const enLoading = formatPositionsReason("paper_account_history_page_timeout", tEn);
    const zhLoading = formatPositionsReason("paper_account_history_page_timeout", tZh);
    expect(enLoading.toLowerCase()).not.toContain("still loading");
    expect(zhLoading).not.toContain("仍在載入");
  });

  it("never maps unknown paper_account_ or paper_ledger_ codes to missing fill data", () => {
    for (const code of ["paper_account_something_new", "paper_ledger_something_new"]) {
      expect(formatPositionsReason(code, tEn)).toBe(EXPECTED.neutral.en);
      expect(formatPositionsReason(code, tEn)).not.toContain("rebuild");
      expect(formatPositionsReason(code, tZh)).toBe(EXPECTED.neutral.zh);
      expect(formatPositionsReason(code, tZh)).not.toContain("缺少必要資料");
    }
  });

  it("passes through a paper_account_ code carried inside a refusal text", () => {
    const extracted = issueReasonCode({
      code: "POSITIONS_UNAVAILABLE",
      message: "paper_ledger_load_error: paper_account_history_page_timeout",
    });
    expect(extracted).toBe("paper_account_history_page_timeout");
    expect(formatPositionsReason(extracted, tEn)).toBe(EXPECTED.loading.en);
    expect(formatPositionsReason("paper_ledger_load_error: paper_account_fill_costs_missing", tEn)).toBe(
      EXPECTED.rebuild.en,
    );
    expect(formatPositionsReason("paper_ledger_load_error: paper_account_unknown_cause", tEn)).toBe(
      EXPECTED.neutral.en,
    );
    expect(
      issueReasonCode({ code: "POSITIONS_UNAVAILABLE", message: "Positions unavailable: paper_ledger_restore_error" }),
    ).toBe("paper_ledger_restore_error");
  });

  it("shows the code after a generic sentence for unknown non-paper codes", () => {
    expect(formatPositionsReason("weird_code", tEn)).toContain("weird_code");
    expect(formatPositionsReason("ledger_book_something_new", tEn)).toBe(
      "Positions are unavailable for now (reason code: ledger_book_something_new)",
    );
    expect(formatPositionsReason("ledger_book_something_new", tZh)).toBe(
      "持倉暫時無法取得（原因代碼：ledger_book_something_new）",
    );
  });

  it("has words for every listed issue code", () => {
    for (const code of ["MISSING_HOLDING_ROW", "MISSING_TELEMETRY", "STALE_TELEMETRY", "DEGRADED_TELEMETRY", "MISSING_PERSONA_BINDING", "POSITIONS_UNAVAILABLE"]) {
      expect(formatIssueCode(code, tEn)).not.toMatch(/[A-Z]+_[A-Z]+/);
      expect(formatIssueCode(code, tEn)).not.toBe("Other source issue");
    }
  });

  it("never reports ok while degraded or stale rows exist", () => {
    expect(effectiveSurfaceStatus("ok", { staleRowCount: 0, degradedSourceCount: 2 })).toBe("degraded");
    expect(effectiveSurfaceStatus("ok", { staleRowCount: 1, degradedSourceCount: 0 })).toBe("stale");
    expect(effectiveSurfaceStatus("ok", { staleRowCount: 0, degradedSourceCount: 0 })).toBe("ok");
  });
});
