/**
 * PositionActionQueueWidget — registry widget `position_action_queue`
 * (部位動作隊列) rendered natively inside the workspace grid.
 *
 * Content is the owner-scoped paper book (GET /bff/agora/trading-room/paper-book
 * through getTradingRoomPaperBook) plus the position summaries: read-only
 * notices, positions and fills lists, and the first-use / error states.
 * Decision support only: this widget never offers an order action.
 */

import React, { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import {
  getTradingRoomPaperBook,
  type TradingRoomPaperBookReadback,
} from "@/lib/bff-v1/agora/tradingRoom";
import { BffError, isTimeoutError } from "@/lib/bff-v1/errors";
import { ensurePaperBook } from "@/lib/bff-v1/agora/paperBook";
import { PaperBookRow } from "@/agora/pages/trading-room/ShadowComparisonPanel";

export const POSITION_ACTION_QUEUE_WIDGET_TYPES = new Set(["position_action_queue"]);

export function isPositionActionQueueWidget(widgetType: string): boolean {
  return POSITION_ACTION_QUEUE_WIDGET_TYPES.has(widgetType);
}

function newUUID(): string {
  return crypto.randomUUID();
}

function safeResolveFn<T>(getter: () => T): T | null {
  try {
    const fn = getter();
    return typeof fn === "function" ? fn : null;
  } catch {
    return null;
  }
}

type NonActivePaperBookBindingStatus = "paused" | "pending_pause" | "draining";

const MARKET_INPUT_STALE_CODES = new Set([
  "market_input_stale",
  "market_input_stale_refresh",
]);

const MARKET_INPUT_MISSING_CODES = new Set([
  "market_input_missing",
  "market_input_insufficient",
]);

const MARKET_INPUT_INVALID_CODES = new Set([
  "market_input_invalid",
  "market_input_bar_mismatch",
  "market_input_non_official_lineage",
  "market_input_calendar_unverifiable",
]);

function normalizeNonActiveBindingStatus(
  status?: string | null,
): NonActivePaperBookBindingStatus | null {
  if (typeof status !== "string") return null;
  const normalized = status.trim().toLowerCase();
  if (
    normalized === "paused" ||
    normalized === "pending_pause" ||
    normalized === "draining"
  ) {
    return normalized;
  }
  return null;
}

function paperBookBindingStatusLabel(
  status: NonActivePaperBookBindingStatus,
  t: TFunction,
): string {
  switch (status) {
    case "paused":
      return t("agora.tradingRoom.page.paperBook.bindingStatus.paused");
    case "pending_pause":
      return t("agora.tradingRoom.page.paperBook.bindingStatus.pendingPause");
    case "draining":
      return t("agora.tradingRoom.page.paperBook.bindingStatus.draining");
  }
}

function paperBookBindingReasonText(
  reasonCode: string | null | undefined,
  t: TFunction,
): string {
  const normalized = typeof reasonCode === "string" ? reasonCode.trim().toLowerCase() : "";
  if (MARKET_INPUT_STALE_CODES.has(normalized)) {
    return t("agora.tradingRoom.page.paperBook.bindingReason.marketDataStale");
  }
  if (MARKET_INPUT_MISSING_CODES.has(normalized)) {
    return t("agora.tradingRoom.page.paperBook.bindingReason.marketDataMissing");
  }
  if (MARKET_INPUT_INVALID_CODES.has(normalized)) {
    return t("agora.tradingRoom.page.paperBook.bindingReason.marketDataInvalid");
  }
  return t("agora.tradingRoom.page.paperBook.bindingReason.generic");
}

export interface PositionActionQueueProps {
  positionSummaries: unknown[];
  paperBook?: TradingRoomPaperBookReadback | null;
}

/** Owner-scoped first-use action, available even before a strategy is ready. */
export function PaperBookPanel({ strategyId, positionSummaries = [] }: {
  strategyId?: string;
  positionSummaries?: unknown[];
}): JSX.Element {
  const { t } = useTranslation();
  const [book, setBook] = useState<TradingRoomPaperBookReadback | null>(null);
  const [state, setState] = useState<"loading" | "missing" | "ready" | "ensuring" | "readError">("loading");
  const [error, setError] = useState<string | null>(null);
  const [revision, setRevision] = useState(0);
  const attempt = useRef<AbortController | null>(null);
  const mounted = useRef(false);

  const describeError = (err: unknown): string => {
    if (isTimeoutError(err)) return t("agora.tradingRoom.page.paperBook.timeout");
    if (err instanceof BffError) {
      const reason = err.details?.reason ?? err.details?.error ?? err.details?.precondition_failed ?? err.envelope.error.cause ?? err.message;
      return `${err.status} · ${err.code} · ${String(reason)}`;
    }
    return err instanceof Error ? err.message : t("agora.tradingRoom.page.paperBook.failed");
  };

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; attempt.current?.abort(); };
  }, []);

  useEffect(() => {
    let cancelled = false;
    setBook(null);
    setState("loading");
    setError(null);
    const read = safeResolveFn(() => getTradingRoomPaperBook);
    if (read) void Promise.resolve(read({ strategyId })).then((result) => {
      if (cancelled) return;
      setBook(result);
      setState(result ? "ready" : "missing");
    }).catch((err) => {
      if (cancelled) return;
      setState("readError");
      setError(describeError(err));
    });
    return () => { cancelled = true; };
    // Error text is captured for this read; language changes must not trigger reads.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [strategyId, revision]);

  const openBook = async () => {
    if (attempt.current || state !== "missing") return;
    const controller = new AbortController();
    attempt.current = controller;
    setState("ensuring");
    setError(null);
    try {
      await ensurePaperBook(newUUID(), controller.signal);
      if (!mounted.current) return;
      // Re-read authoritative state, including the operator's starting capital.
      setRevision((value) => value + 1);
    } catch (err) {
      if (!mounted.current) return;
      setError(describeError(err));
      setState("missing");
    } finally {
      attempt.current = null;
    }
  };

  return <div data-testid="paper-book-panel" style={{ background: "#171b22", minWidth: 0 }}>
    {state !== "ready" && <section aria-busy={state === "ensuring"} style={{ padding: 12, color: "#c5cad2", fontSize: 12 }}>
      <h3>{t("agora.tradingRoom.page.paperBook.setupTitle")}</h3>
      {(state === "missing" || state === "ensuring") && <p>{t("agora.tradingRoom.page.paperBook.startingCapitalNotice")}</p>}
      {(state === "loading" || state === "ensuring") && <p role="status">{t(`agora.tradingRoom.page.paperBook.${state === "ensuring" ? "opening" : "loading"}`)}</p>}
      {error && <p role="alert">{t("agora.tradingRoom.page.paperBook.failed")} {error}</p>}
      {(state === "missing" || state === "ensuring") && <button type="button" disabled={state === "ensuring"} onClick={() => void openBook()} data-testid="paper-book-ensure" className="rounded bg-[#e8b750] px-3 py-2 font-semibold text-[#111417] disabled:opacity-50">
        {t(`agora.tradingRoom.page.paperBook.${error ? "retry" : "open"}`)}
      </button>}
      {state === "readError" && <button type="button" onClick={() => setRevision((value) => value + 1)}>{t("agora.tradingRoom.page.paperBook.reload")}</button>}
    </section>}
    <PositionActionQueue paperBook={book} positionSummaries={positionSummaries} />
  </div>;
}

export function PositionActionQueue({ positionSummaries, paperBook }: PositionActionQueueProps): JSX.Element {
  const { t } = useTranslation();
  const hasPaperPositions = Boolean(paperBook && paperBook.positions.length > 0);
  const hasPaperFills = Boolean(paperBook && paperBook.fills.length > 0);
  const nonActiveBindingStatus = normalizeNonActiveBindingStatus(
    paperBook?.paper_book?.runtime_binding_status,
  );
  return (
    <div
      data-testid="position-action-queue"
      style={{ background: "#171b22", minWidth: 0 }}
    >
      <div style={{ borderBottom: "1px solid #2a2e38", fontSize: 13, fontWeight: 600, padding: "8px 12px" }}>
        <div>{t("agora.tradingRoom.page.positionActions")}</div>
        <div style={{ color: "#e8b750", fontSize: 11, fontWeight: 600, marginTop: 2 }}>
          {t("agora.tradingRoom.page.paperBook.title")}
        </div>
        <div
          data-testid="paper-book-proxy-badge"
          style={{ color: "#38bdf8", fontFamily: "monospace", fontSize: 10, marginTop: 2 }}
        >
          {t("agora.tradingRoom.page.paperBook.proxyBadge")}
        </div>
        <div
          data-testid="paper-book-no-order-action"
          style={{ color: "#43cf94", fontSize: 10, marginTop: 2 }}
        >
          {t("agora.tradingRoom.page.paperBook.noOrderNotice")}
        </div>
        {nonActiveBindingStatus && (
          <div
            data-binding-status={nonActiveBindingStatus}
            data-testid="paper-book-binding-notice"
            style={{
              background: "rgba(232, 183, 80, 0.12)",
              border: "1px solid rgba(232, 183, 80, 0.35)",
              borderRadius: 6,
              color: "#f5d07a",
              fontSize: 11,
              fontWeight: 500,
              lineHeight: 1.45,
              marginTop: 6,
              padding: "6px 8px",
            }}
          >
            <div data-testid="paper-book-binding-status" style={{ fontWeight: 700 }}>
              {paperBookBindingStatusLabel(nonActiveBindingStatus, t)}
            </div>
            <div data-testid="paper-book-binding-reason" style={{ color: "#e6dcc5", marginTop: 2 }}>
              {paperBookBindingReasonText(paperBook?.paper_book?.runtime_binding_reason_code, t)}
            </div>
          </div>
        )}
      </div>

      <div style={{ padding: "8px 12px", borderBottom: "1px solid #2a2e38" }}>
        <div style={{ color: "#8c96a6", fontSize: 11, fontWeight: 600, marginBottom: 4 }}>
          {t("agora.tradingRoom.page.paperBook.positionsHeading", {
            count: hasPaperPositions ? paperBook!.positions.length : positionSummaries.length,
          })}
        </div>
        {hasPaperPositions ? (
          <ul
            data-testid="paper-book-positions-list"
            style={{ listStyle: "none", margin: 0, padding: 0, display: "flex", flexDirection: "column", gap: 6 }}
          >
            {paperBook!.positions.map((pos) => (
              <li
                key={pos.position_id}
                data-testid={`paper-book-position-${pos.symbol}`}
                style={{
                  background: "#12161f",
                  border: "1px solid #2a2e38",
                  borderRadius: 6,
                  fontSize: 11,
                  padding: "6px 8px",
                }}
              >
                <div style={{ color: "#f0ece4", fontWeight: 600 }}>
                  <PaperBookRow value={pos} currency={paperBook?.paper_book?.currency} asOf={paperBook?.as_of} />
                </div>
              </li>
            ))}
          </ul>
        ) : positionSummaries.length === 0 ? (
          <div style={{ color: "#737d8e", fontSize: 13, padding: "4px 0" }}>
            {t("agora.tradingRoom.page.noPositions")}
          </div>
        ) : (
          <ul style={{ listStyle: "none", margin: 0, padding: 0 }}>
            {positionSummaries.map((p, i) => (
              <li key={i} style={{ borderBottom: "1px solid #2a2e38", fontSize: 13, padding: "4px 0" }}>
                <PaperBookRow value={p} />
              </li>
            ))}
          </ul>
        )}
      </div>

      <div style={{ padding: "8px 12px" }}>
        <div style={{ color: "#8c96a6", fontSize: 11, fontWeight: 600, marginBottom: 4 }}>
          {t("agora.tradingRoom.page.paperBook.fillsHeading", {
            count: paperBook?.fills.length ?? 0,
          })}
        </div>
        {hasPaperFills ? (
          <ul
            data-testid="paper-book-fills-list"
            style={{ listStyle: "none", margin: 0, padding: 0, display: "flex", flexDirection: "column", gap: 6 }}
          >
            {paperBook!.fills.map((fill) => (
              <li
                key={fill.fill_id}
                data-testid={`paper-book-fill-${fill.fill_id}`}
                style={{
                  background: "#12161f",
                  border: "1px solid #2a2e38",
                  borderRadius: 6,
                  fontSize: 11,
                  padding: "6px 8px",
                }}
              >
                <div style={{ color: "#f0ece4" }}>
                  <PaperBookRow value={fill} currency={paperBook?.paper_book?.currency} fill />
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <div data-testid="paper-book-fills-empty" style={{ color: "#737d8e", fontSize: 11 }}>
            {t("agora.tradingRoom.page.paperBook.noFills")}
          </div>
        )}
      </div>
    </div>
  );
}

/** Grid-card body for a `position_action_queue` widget. */
export function PositionActionQueueWidget({
  strategyId,
  positionSummaries = [],
}: {
  strategyId?: string;
  positionSummaries?: unknown[];
}): JSX.Element {
  return (
    <div data-testid="position-action-queue-widget" style={{ height: "100%", overflow: "auto" }}>
      <PaperBookPanel strategyId={strategyId} positionSummaries={positionSummaries} />
    </div>
  );
}
