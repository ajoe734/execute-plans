import type { TFunction } from "i18next";
import type {
  PortfolioHoldingMonitorRow,
  PortfolioIncident,
  PortfolioSourceIssue,
} from "@/lib/v5/management/portfolio";

// Presentation-only helpers: turn BFF source codes into words. The wire
// fields are never altered; unknown codes fall back to a generic sentence.

const PAPER_PREFIX = "paper_account_";
const PAPER_LEDGER_PREFIX = "paper_ledger_";

const REASON_GROUPS: Record<string, string> = {};
const addGroup = (group: string, codes: string[]) => codes.forEach((c) => { REASON_GROUPS[c] = group; });
addGroup("rebuild", [
  "fill_costs_missing", "futures_recovery_requires_settlement_history",
  "committed_fill_history_gap", "committed_fill_sequence_gap", "fill_history_incomplete",
]);
addGroup("loading", [
  "history_page_timeout", "history_byte_limit", "history_page_limit", "history_deadline",
  "durable_history_unavailable", "durable_history_read_failed", "history_owner_unavailable",
  "projection_history_behind", "projection_pending_limit", "projection_byte_limit",
]);
addGroup("identity", ["fill_account_mismatch", "history_lineage_mismatch", "history_identity_mismatch"]);
addGroup("projection", ["fill_event_gap"]);
addGroup("rowLimit", ["position_row_limit"]);
addGroup("bookMissing", ["ledger_book_missing"]);
addGroup("bookSuperseded", ["ledger_book_superseded"]);
addGroup("bookAwaitingSwitch", ["ledger_book_awaiting_after_binding_switch"]);
addGroup("bookPendingSwitch", ["ledger_book_pending_after_binding_switch"]);

const LEDGER_REFUSED_CODES = new Set([
  "paper_ledger_load_error",
  "paper_ledger_binding_error",
  "paper_ledger_persist_error",
  "paper_ledger_restore_error",
  "paper_ledger_book_unsaved",
]);

const REASON_KEY: Record<string, string> = {
  rebuild: "positionsReasonRebuild",
  loading: "positionsReasonLoading",
  identity: "positionsReasonIdentity",
  projection: "positionsReasonProjection",
  rowLimit: "positionsReasonRowLimit",
  ledgerRefused: "positionsReasonLedgerRefused",
  bookMissing: "positionsReasonBookMissing",
  bookSuperseded: "positionsReasonBookSuperseded",
  bookAwaitingSwitch: "positionsReasonBookAwaitingSwitch",
  bookPendingSwitch: "positionsReasonBookPendingSwitch",
};

export function normalizeReasonCode(code: string | null | undefined): string {
  return (code ?? "").trim().toLowerCase();
}

const KNOWN_REASON_TOKEN = /[a-z][a-z0-9_]*[a-z0-9]/g;

/** Best-effort reason extraction for responses that lack the structured fields. */
function reasonFromText(text: string | undefined): string | null {
  if (!text) return null;
  const tokens: string[] = text.toLowerCase().match(KNOWN_REASON_TOKEN) ?? [];
  const paperAccount = tokens.find((token) => token.startsWith(PAPER_PREFIX));
  if (paperAccount) return paperAccount;
  const ledgerRefusal = tokens.find(
    (token) => LEDGER_REFUSED_CODES.has(token) || token.startsWith(PAPER_LEDGER_PREFIX),
  );
  if (ledgerRefusal) return ledgerRefusal;
  return tokens.find((token) => Boolean(REASON_GROUPS[token])) ?? null;
}

/** Words for why positions are withheld. Never returns a paper_account_ or paper_ledger_ code. */
export function formatPositionsReason(code: string | null | undefined, t: TFunction): string {
  const value = normalizeReasonCode(code);
  if (!value) return t("mgmt.portfolio.positionsReasonUnknown");
  if (LEDGER_REFUSED_CODES.has(value)) {
    return t(`mgmt.portfolio.${REASON_KEY.ledgerRefused}`);
  }
  const isPaperAccount = value.startsWith(PAPER_PREFIX);
  const isPaperLedger = value.startsWith(PAPER_LEDGER_PREFIX);
  const bare = isPaperAccount ? value.slice(PAPER_PREFIX.length) : value;
  const group = isPaperLedger ? undefined : REASON_GROUPS[bare];
  if (group) return t(`mgmt.portfolio.${REASON_KEY[group]}`);
  if (value.includes(PAPER_PREFIX) || value.includes(PAPER_LEDGER_PREFIX)) {
    const embedded = reasonFromText(value);
    if (embedded && embedded !== value) return formatPositionsReason(embedded, t);
    return t("mgmt.portfolio.positionsReasonUnknown");
  }
  return t("mgmt.portfolio.positionsReasonOther", { code: value });
}

export function issueReasonCode(issue: PortfolioSourceIssue): string | null {
  return issue.reason?.trim() || reasonFromText(issue.detail) || reasonFromText(issue.message);
}

export function hasPositionsUnavailableIssue(issues: PortfolioSourceIssue[]): boolean {
  return issues.some((issue) => issue.code === "POSITIONS_UNAVAILABLE");
}

/** A placeholder row stands in for a runtime whose positions are withheld. */
export function isPositionsPlaceholder(row: PortfolioHoldingMonitorRow): boolean {
  // An empty symbol is a placeholder even when an older BFF omits the new
  // fields; positions_status / POSITIONS_UNAVAILABLE only add the reason.
  // The adapter renders an absent symbol as "—".
  const symbol = row.symbol?.trim();
  return !symbol || symbol === "—";
}

export function placeholderReasonText(row: PortfolioHoldingMonitorRow, t: TFunction): string {
  const issue = row.sourceIssues.find((i) => i.code === "POSITIONS_UNAVAILABLE");
  const code =
    row.positionsUnavailableReason?.trim() ||
    (issue ? issueReasonCode(issue) : null) ||
    row.sourceIssues.map(issueReasonCode).find(Boolean) ||
    null;
  return formatPositionsReason(code, t);
}

const ISSUE_KEY: Record<string, string> = {
  MISSING_HOLDING_ROW: "issueMissingHoldingRow",
  MISSING_TELEMETRY: "issueMissingTelemetry",
  STALE_TELEMETRY: "issueStaleTelemetry",
  DEGRADED_TELEMETRY: "issueDegradedTelemetry",
  MISSING_PERSONA_BINDING: "issueMissingPersonaBinding",
  POSITIONS_UNAVAILABLE: "issuePositionsUnavailable",
};

export function formatIssueCode(code: string, t: TFunction): string {
  const key = ISSUE_KEY[code];
  return key ? t(`mgmt.portfolio.${key}`) : t("mgmt.portfolio.issueOther");
}

export function formatIssueList(issues: PortfolioSourceIssue[], t: TFunction): string {
  return Array.from(new Set(issues.map((issue) => formatIssueCode(issue.code, t)))).join(" · ");
}

const STATUS_KEY: Record<string, string> = {
  ok: "sourceStatusOk",
  partial: "sourceStatusPartial",
  degraded: "sourceStatusDegraded",
  stale: "sourceStatusStale",
  unavailable: "sourceStatusUnavailable",
};

export function formatSourceStatus(status: string, t: TFunction): string {
  const key = STATUS_KEY[status];
  return key ? t(`mgmt.portfolio.${key}`) : t("mgmt.portfolio.sourceStatusUnknown");
}

/** Top badge status: never "ok" while the summary reports degraded or stale rows. */
export function effectiveSurfaceStatus(
  status: string,
  coverage: { staleRowCount: number; degradedSourceCount: number },
): string {
  if (status === "ok") {
    if (coverage.degradedSourceCount > 0) return "degraded";
    if (coverage.staleRowCount > 0) return "stale";
  }
  return status;
}

const humanize = (value: string) => value.replace(/[_-]+/g, " ").trim();

export function formatSeverity(severity: string, t: TFunction): string {
  const known = ["critical", "high", "medium", "low", "info"];
  return known.includes(severity)
    ? t(`mgmt.portfolio.severity_${severity}`)
    : t("mgmt.portfolio.severityUnknown");
}

const RISK_KEY: Record<string, string> = {
  ok: "riskOk",
  watch: "riskWatch",
  breach: "riskBreach",
  frozen: "riskFrozen",
  missing_binding: "riskMissingBinding",
  degraded_source: "riskDegradedSource",
  stale_telemetry: "riskStaleTelemetry",
  unknown: "riskUnknown",
};

export function formatRiskState(state: string, t: TFunction): string {
  const key = RISK_KEY[state];
  return key ? t(`mgmt.portfolio.${key}`) : humanize(state);
}

/** One sentence for an incident card, instead of the raw BFF message. */
export function incidentSentence(incident: PortfolioIncident, t: TFunction): string {
  const positions = incident.sourceIssues.find((issue) => issue.code === "POSITIONS_UNAVAILABLE");
  if (positions) {
    return t("mgmt.portfolio.incidentPositionsWithheld", {
      reason: formatPositionsReason(issueReasonCode(positions), t),
    });
  }
  const first = incident.sourceIssues[0];
  switch (first?.code) {
    case "MISSING_HOLDING_ROW": return t("mgmt.portfolio.incidentMissingHoldingRow");
    case "MISSING_TELEMETRY": return t("mgmt.portfolio.incidentMissingTelemetry");
    case "STALE_TELEMETRY": return t("mgmt.portfolio.incidentStaleTelemetry");
    case "DEGRADED_TELEMETRY": return t("mgmt.portfolio.incidentDegradedTelemetry");
    case "MISSING_PERSONA_BINDING": return t("mgmt.portfolio.incidentMissingPersonaBinding");
    default: return t("mgmt.portfolio.incidentGeneric");
  }
}
