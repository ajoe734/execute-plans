import { describe, expect, it } from "vitest";
import i18n from "@/i18n";
import {
  effectiveSurfaceStatus,
  formatIssueCode,
  formatPositionsReason,
} from "./portfolioSourceReason";

const t = i18n.getFixedT("en-US") as never;

describe("portfolioSourceReason", () => {
  it.each([
    ["fill_costs_missing", "rebuild incomplete"],
    ["paper_account_futures_recovery_requires_settlement_history", "rebuild incomplete"],
    ["history_page_limit", "still loading"],
    ["durable_history_read_failed", "still loading"],
    ["history_lineage_mismatch", "identity mismatch"],
    ["fill_event_gap", "not been projected"],
    ["paper_account_something_new", "rebuild incomplete"],
  ])("maps %s to words", (code, words) => {
    expect(formatPositionsReason(code, t)).toContain(words);
    expect(formatPositionsReason(code, t)).not.toContain("paper_account_");
  });

  it("shows the code after a generic sentence for unknown non-paper codes", () => {
    expect(formatPositionsReason("weird_code", t)).toContain("weird_code");
  });

  it("has words for every listed issue code", () => {
    for (const code of ["MISSING_HOLDING_ROW", "MISSING_TELEMETRY", "STALE_TELEMETRY", "DEGRADED_TELEMETRY", "MISSING_PERSONA_BINDING", "POSITIONS_UNAVAILABLE"]) {
      expect(formatIssueCode(code, t)).not.toMatch(/[A-Z]+_[A-Z]+/);
      expect(formatIssueCode(code, t)).not.toBe("Other source issue");
    }
  });

  it("never reports ok while degraded or stale rows exist", () => {
    expect(effectiveSurfaceStatus("ok", { staleRowCount: 0, degradedSourceCount: 2 })).toBe("degraded");
    expect(effectiveSurfaceStatus("ok", { staleRowCount: 1, degradedSourceCount: 0 })).toBe("stale");
    expect(effectiveSurfaceStatus("ok", { staleRowCount: 0, degradedSourceCount: 0 })).toBe("ok");
  });
});
