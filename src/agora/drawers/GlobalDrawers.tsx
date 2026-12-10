import React, { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { ShadowComparisonPanel } from "@/agora/pages/trading-room/ShadowComparisonPanel";
import { WorkspaceWidgetRevisionDrawer } from "@/agora/trading-room/WorkspaceWidgetRevisionDrawer";
import {
  getAgoraJournalTimeline,
  getChangeLog,
  type AgoraJournalEntry,
  type ChangeLog,
} from "@/lib/bff-v1/agora/learning";
import {
  interaction,
  type ContextRef,
  type PersonaEligibility,
  type SubmitInteractionResponse,
} from "@/lib/bff-v1/agora/interaction";
import {
  createServantTraderReport,
  getServantHabits,
  getServantSession,
  getServantSessionStream,
  listServantTraderReports,
  patchServantHabits,
  sendServantSessionMessage,
  terminateServantSession,
  type ServantClarificationCard,
  type ServantClarificationOption,
  type ServantHabitsResponse,
  type ServantSessionStreamSnapshot,
  type ServantTraderReport,
} from "@/lib/bff-v1/agora/servant";
import {
  getTradingRoom,
  getTradingRoomDeskWorkspaceWithMeta,
  getTradingRoomWorkspaceByStrategyWithMeta,
  listDecisionEvents,
  listTradingRoomWorkspaceVersions,
  type TradingDecisionEvent,
} from "@/lib/bff-v1/agora/tradingRoom";
import type {
  TradingRoomDashboardVersion,
  TradingRoomViewSpec,
  TradingRoomWidgetSpec,
  TradingRoomWorkspace,
} from "@/lib/bff-v1/agora/tradingRoomTypes";
import { ServantCorrectionSection } from "./ServantCorrectionSection";
import { LibraryBrowserPanel } from "@/agora/library/LibraryBrowserPanel";
import { libraryCopy } from "@/agora/i18n";
import type { LibraryWorkspaceApplyResult } from "@/lib/bff-v1/agora/library";

function safeResolveFn<T>(getter: () => T): T | null {
  try {
    const fn = getter();
    return typeof fn === "function" ? fn : null;
  } catch {
    return null;
  }
}

export type GlobalDrawerId =
  | "servant"
  | "shadow"
  | "journal"
  | "expert-review"
  | "layout"
  | "personalization"
  | "library";

export interface ServantSessionTaskItem {
  id: string;
  command: string;
  status: "submitting" | "completed" | "degraded" | "error";
  sessionId: string | null;
  answer: string | null;
  errorMessage: string | null;
  contextSnapshot: {
    page: string;
    route?: string;
    strategy?: string | null;
    selectedWidget?: string | null;
  };
}

// ─── 1. Servant Tasks Session Extension (inside 交易僕人任務 drawer) ────────

export interface ServantSessionTasksSectionProps {
  tasks: ServantSessionTaskItem[];
  commandDisabledReason: string | null;
  commandSubmitting: boolean;
  onSubmitCommand: (text: string) => Promise<void>;
}

interface SessionLiveDetail {
  loading: boolean;
  terminating: boolean;
  state: string | null;
  stream: ServantSessionStreamSnapshot | null;
  error: string | null;
}

export function ServantSessionTasksSection({
  tasks,
  commandDisabledReason,
  commandSubmitting,
  onSubmitCommand,
}: ServantSessionTasksSectionProps): JSX.Element {
  const { t } = useTranslation();
  const [messageInput, setMessageInput] = useState("");
  const [detailsBySession, setDetailsBySession] = useState<Record<string, SessionLiveDetail>>({});
  const [sentClarificationBySession, setSentClarificationBySession] = useState<Record<string, string>>({});
  const [quickReports, setQuickReports] = useState<ServantTraderReport[]>([]);
  const [requestingReport, setRequestingReport] = useState(false);
  const [reportError, setReportError] = useState<string | null>(null);

  useEffect(() => {
    const listReportsFn = safeResolveFn(() => listServantTraderReports);
    if (!listReportsFn) return;
    let active = true;
    void Promise.resolve(listReportsFn({ limit: 3 }))
      .then((res) => {
        if (active && Array.isArray(res?.items)) {
          setQuickReports(res.items);
        }
      })
      .catch(() => {
        // Optional quick report preview inside drawer.
      });
    return () => {
      active = false;
    };
  }, []);

  const handleRequestQuickReport = useCallback(async () => {
    if (requestingReport) return;
    const createReportFn = safeResolveFn(() => createServantTraderReport);
    if (!createReportFn) {
      setReportError("目前無法使用報表整理服務，請稍後再試。");
      return;
    }
    setRequestingReport(true);
    setReportError(null);
    try {
      const report = await createReportFn({ report_kind: "on_demand" });
      if (report) {
        setQuickReports((prev) => [
          report,
          ...prev.filter((item) => item.report_id !== report.report_id),
        ]);
      } else {
        setReportError("報表整理未回傳結果，請稍後再試。");
      }
    } catch (err) {
      setReportError(
        err instanceof Error ? err.message : "報表整理失敗，請稍後再試。",
      );
    } finally {
      setRequestingReport(false);
    }
  }, [requestingReport]);

  const refreshSessionDetail = useCallback(async (sessionId: string) => {
    setDetailsBySession((prev) => ({
      ...prev,
      [sessionId]: {
        loading: true,
        terminating: prev[sessionId]?.terminating ?? false,
        state: prev[sessionId]?.state ?? null,
        stream: prev[sessionId]?.stream ?? null,
        error: null,
      },
    }));
    try {
      const [sessionRes, streamRes] = await Promise.all([
        getServantSession(sessionId),
        getServantSessionStream(sessionId),
      ]);
      setDetailsBySession((prev) => ({
        ...prev,
        [sessionId]: {
          loading: false,
          terminating: false,
          state: sessionRes.state || streamRes.sessionStatus || "active",
          stream: streamRes,
          error: null,
        },
      }));
    } catch (err) {
      const reason = err instanceof Error ? err.message : "unknown_error";
      setDetailsBySession((prev) => ({
        ...prev,
        [sessionId]: {
          loading: false,
          terminating: false,
          state: prev[sessionId]?.state ?? null,
          stream: prev[sessionId]?.stream ?? null,
          error: reason,
        },
      }));
    }
  }, []);

  const handleTerminateSession = useCallback(async (sessionId: string) => {
    setDetailsBySession((prev) => ({
      ...prev,
      [sessionId]: {
        loading: prev[sessionId]?.loading ?? false,
        terminating: true,
        state: prev[sessionId]?.state ?? null,
        stream: prev[sessionId]?.stream ?? null,
        error: null,
      },
    }));
    try {
      const terminated = await terminateServantSession(sessionId);
      setDetailsBySession((prev) => ({
        ...prev,
        [sessionId]: {
          loading: false,
          terminating: false,
          state: terminated.state || "canceled",
          stream: prev[sessionId]?.stream ?? null,
          error: null,
        },
      }));
    } catch (err) {
      const reason = err instanceof Error ? err.message : "unknown_error";
      setDetailsBySession((prev) => ({
        ...prev,
        [sessionId]: {
          loading: false,
          terminating: false,
          state: prev[sessionId]?.state ?? null,
          stream: prev[sessionId]?.stream ?? null,
          error: reason,
        },
      }));
    }
  }, []);

  const handleStreamClarificationOption = useCallback(
    async (
      sessionId: string,
      card: ServantClarificationCard,
      option: ServantClarificationOption,
    ) => {
      const sendMsgFn = safeResolveFn(() => sendServantSessionMessage);
      if (!sendMsgFn) {
        setDetailsBySession((prev) => ({
          ...prev,
          [sessionId]: {
            loading: prev[sessionId]?.loading ?? false,
            terminating: prev[sessionId]?.terminating ?? false,
            state: prev[sessionId]?.state ?? null,
            stream: prev[sessionId]?.stream ?? null,
            error: "clarification_service_unavailable",
          },
        }));
        return;
      }
      setSentClarificationBySession((prev) => ({
        ...prev,
        [sessionId]: option.label,
      }));
      try {
        await sendMsgFn(sessionId, {
          content: option.label,
          clarification_choice: {
            decision_id: card.decision_id ?? undefined,
            question_id: card.question_id ?? undefined,
            option_id: option.option_id,
            selected_option_id: option.option_id,
            option_label: option.label,
            resolves: card.resolves,
          },
        });
        await refreshSessionDetail(sessionId);
      } catch (err) {
        const reason = err instanceof Error ? err.message : "clarification_send_failed";
        setDetailsBySession((prev) => ({
          ...prev,
          [sessionId]: {
            loading: false,
            terminating: false,
            state: prev[sessionId]?.state ?? null,
            stream: prev[sessionId]?.stream ?? null,
            error: reason,
          },
        }));
      }
    },
    [refreshSessionDetail],
  );

  return (
    <div
      data-testid="servant-drawer-session-controls"
      style={{ display: "flex", flexDirection: "column", gap: 10 }}
    >
      <div style={{ color: "#e8b750", fontSize: 12, fontWeight: 700 }}>
        {t("agora.drawers.servantTasks.heading")}
      </div>

      <form
        data-testid="servant-drawer-message-form"
        onSubmit={(e) => {
          e.preventDefault();
          const trimmed = messageInput.trim();
          if (!trimmed || commandDisabledReason || commandSubmitting) return;
          setMessageInput("");
          void onSubmitCommand(trimmed);
        }}
        style={{
          background: "#171b22",
          border: "1px solid #2a2e38",
          borderRadius: 6,
          padding: 10,
          display: "flex",
          flexDirection: "column",
          gap: 6,
        }}
      >
        <label
          htmlFor="servant-drawer-message-input"
          style={{ color: "#8c96a6", fontSize: 11, fontWeight: 600 }}
        >
          {t("agora.drawers.servantTasks.composerLabel")}
        </label>
        <div style={{ display: "flex", gap: 6 }}>
          <input
            id="servant-drawer-message-input"
            type="text"
            data-testid="servant-drawer-message-input"
            value={messageInput}
            disabled={Boolean(commandDisabledReason) || commandSubmitting}
            onChange={(e) => setMessageInput(e.target.value)}
            placeholder={t("agora.drawers.servantTasks.composerPlaceholder")}
            style={{
              flex: 1,
              background: "#12161f",
              border: "1px solid #2a2e38",
              borderRadius: 6,
              color: "#f0ece4",
              fontSize: 12,
              padding: "5px 8px",
            }}
          />
          <button
            type="submit"
            data-testid="servant-drawer-message-submit"
            disabled={Boolean(commandDisabledReason) || commandSubmitting || !messageInput.trim()}
            style={{
              background: "#e8b750",
              border: "1px solid #e8b750",
              borderRadius: 6,
              color: "#111417",
              cursor:
                commandDisabledReason || commandSubmitting || !messageInput.trim()
                  ? "not-allowed"
                  : "pointer",
              fontSize: 12,
              fontWeight: 700,
              padding: "5px 10px",
              whiteSpace: "nowrap",
            }}
          >
            {commandSubmitting
              ? t("agora.drawers.servantTasks.composerSubmitting")
              : t("agora.drawers.servantTasks.composerSubmit")}
          </button>
        </div>
      </form>

      {tasks.map((task) => {
        if (!task.sessionId) return null;
        const sid = task.sessionId;
        const detail = detailsBySession[sid];
        const isCanceled = detail?.state === "canceled" || detail?.state === "closed";
        return (
          <div
            key={`session-ctrl-${task.id}`}
            data-testid={`servant-session-panel-${sid}`}
            style={{
              background: "#171b22",
              border: "1px solid #2a2e38",
              borderRadius: 6,
              padding: 10,
              display: "flex",
              flexDirection: "column",
              gap: 6,
              fontSize: 12,
            }}
          >
            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 6,
                flexWrap: "wrap",
              }}
            >
              <span style={{ color: "#8c96a6", fontFamily: "monospace", fontSize: 11 }}>
                {t("agora.drawers.servantTasks.sessionStateLabel", {
                  state: detail?.state ?? task.status,
                })}
              </span>
              <div style={{ display: "flex", gap: 6 }}>
                <button
                  type="button"
                  data-testid={`servant-session-refresh-${sid}`}
                  disabled={detail?.loading}
                  onClick={() => {
                    void refreshSessionDetail(sid);
                  }}
                  style={{
                    background: "#12161f",
                    border: "1px solid #2a2e38",
                    borderRadius: 4,
                    color: "#c5cad2",
                    cursor: detail?.loading ? "wait" : "pointer",
                    fontSize: 11,
                    padding: "3px 8px",
                  }}
                >
                  {detail?.loading
                    ? t("agora.drawers.servantTasks.refreshingSession")
                    : t("agora.drawers.servantTasks.refreshSession")}
                </button>
                <button
                  type="button"
                  data-testid={`servant-session-terminate-${sid}`}
                  disabled={detail?.terminating || isCanceled}
                  onClick={() => {
                    void handleTerminateSession(sid);
                  }}
                  style={{
                    background: "#231418",
                    border: "1px solid #5c2b33",
                    borderRadius: 4,
                    color: "#f87171",
                    cursor: detail?.terminating || isCanceled ? "not-allowed" : "pointer",
                    fontSize: 11,
                    padding: "3px 8px",
                  }}
                >
                  {detail?.terminating
                    ? t("agora.drawers.servantTasks.terminatingSession")
                    : isCanceled
                      ? t("agora.drawers.servantTasks.sessionTerminated")
                      : t("agora.drawers.servantTasks.terminateSession")}
                </button>
              </div>
            </div>

            {detail?.error ? (
              <div
                data-testid={`servant-session-error-${sid}`}
                role="alert"
                style={{ color: "#f87171", fontSize: 11 }}
              >
                {t("agora.drawers.servantTasks.streamError", { reason: detail.error })}
              </div>
            ) : null}

            {detail?.stream ? (
              <div
                data-testid={`servant-session-stream-${sid}`}
                style={{ display: "flex", flexDirection: "column", gap: 6 }}
              >
                <div style={{ color: "#8c96a6", fontSize: 11, fontWeight: 600 }}>
                  {t("agora.drawers.servantTasks.runningTurnsTitle")}
                </div>
                {detail.stream.runningTurns.length === 0 ? (
                  <div style={{ color: "#8c96a6", fontSize: 11 }}>
                    {t("agora.drawers.servantTasks.noRunningTurns")}
                  </div>
                ) : (
                  <ul style={{ margin: 0, paddingLeft: 16, color: "#e8b750", fontSize: 11 }}>
                    {detail.stream.runningTurns.map((turn) => (
                      <li key={turn.turn_id}>
                        {t("agora.drawers.servantTasks.runningTurnItem", {
                          turnId: turn.turn_id,
                          status: turn.status,
                        })}
                      </li>
                    ))}
                  </ul>
                )}

                <div style={{ color: "#8c96a6", fontSize: 11, fontWeight: 600 }}>
                  {t("agora.drawers.servantTasks.streamMessagesTitle")}
                </div>
                {detail.stream.messages.length === 0 ? (
                  <div style={{ color: "#8c96a6", fontSize: 11 }}>
                    {t("agora.drawers.servantTasks.streamEmpty")}
                  </div>
                ) : (
                  <ul
                    data-testid={`servant-session-messages-${sid}`}
                    style={{
                      listStyle: "none",
                      margin: 0,
                      padding: 0,
                      display: "flex",
                      flexDirection: "column",
                      gap: 4,
                    }}
                  >
                    {detail.stream.messages.map((msg) => (
                      <li
                        key={msg.message_id}
                        style={{
                          background: "#12161f",
                          border: "1px solid #2a2e38",
                          borderRadius: 4,
                          padding: "4px 8px",
                          fontSize: 11,
                        }}
                      >
                        <strong
                          style={{
                            color: msg.role === "assistant" ? "#e8b750" : "#38bdf8",
                          }}
                        >
                          {msg.role === "assistant"
                            ? t("agora.drawers.servantTasks.roleAssistant")
                            : t("agora.drawers.servantTasks.roleUser")}
                        </strong>
                        : {msg.content ?? "—"}
                        {msg.citations && msg.citations.length > 0 ? (
                          <div
                            data-testid={`servant-stream-citations-${msg.message_id}`}
                            style={{
                              marginTop: 4,
                              paddingTop: 4,
                              borderTop: "1px solid #2a2e38",
                              color: "#8c96a6",
                              fontSize: 10,
                            }}
                          >
                            <div style={{ color: "#e8b750", fontWeight: 600 }}>
                              {t("agora.drawers.servantTasks.citationsHeading")}
                            </div>
                            <ul style={{ margin: "2px 0 0", paddingLeft: 14 }}>
                              {msg.citations.map((cit, cIdx) => (
                                <li key={`${msg.message_id}-cit-${cIdx}`}>
                                  {t("agora.drawers.servantTasks.citationBadge", {
                                    source: cit.source,
                                    asOf: cit.as_of,
                                    freshness: cit.freshness,
                                  })}
                                </li>
                              ))}
                            </ul>
                          </div>
                        ) : null}
                        {msg.clarification ? (
                          <div
                            data-testid={`servant-stream-clarification-${msg.message_id}`}
                            style={{
                              marginTop: 6,
                              padding: 6,
                              borderRadius: 4,
                              border: "1px solid rgba(232,183,80,0.4)",
                              background: "#171b22",
                              display: "flex",
                              flexDirection: "column",
                              gap: 4,
                            }}
                          >
                            <div style={{ color: "#e8b750", fontWeight: 700, fontSize: 10 }}>
                              {t("agora.drawers.servantTasks.clarificationHeading")}
                            </div>
                            <div style={{ color: "#f0ece4", fontSize: 11 }}>
                              {msg.clarification.question}
                            </div>
                            <div style={{ display: "flex", flexWrap: "wrap", gap: 4 }}>
                              {msg.clarification.options.map((opt) => (
                                <button
                                  key={opt.option_id}
                                  type="button"
                                  data-testid={`servant-stream-clarification-option-${opt.option_id}`}
                                  onClick={() => {
                                    void handleStreamClarificationOption(
                                      sid,
                                      msg.clarification!,
                                      opt,
                                    );
                                  }}
                                  style={{
                                    background: "#12161f",
                                    border: "1px solid #e8b750",
                                    borderRadius: 4,
                                    color: "#e8b750",
                                    cursor: "pointer",
                                    fontSize: 10,
                                    padding: "2px 6px",
                                  }}
                                >
                                  {opt.label}
                                </button>
                              ))}
                            </div>
                            {sentClarificationBySession[sid] ? (
                              <div
                                data-testid={`servant-stream-clarification-sent-${sid}`}
                                style={{ color: "#43cf94", fontSize: 10 }}
                              >
                                {t("agora.drawers.servantTasks.clarificationSent", {
                                  label: sentClarificationBySession[sid],
                                })}
                              </div>
                            ) : null}
                          </div>
                        ) : null}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            ) : null}
          </div>
        );
      })}

      <div
        data-testid="servant-drawer-report-card"
        style={{
          background: "#171b22",
          border: "1px solid #2a2e38",
          borderRadius: 6,
          padding: 10,
          display: "flex",
          flexDirection: "column",
          gap: 6,
          fontSize: 11,
        }}
      >
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 6,
            flexWrap: "wrap",
          }}
        >
          <strong style={{ color: "#e8b750", fontSize: 11 }}>
            {t("agora.drawers.servantTasks.reportQuickTitle")}
          </strong>
          <button
            type="button"
            data-testid="servant-drawer-request-report"
            disabled={requestingReport}
            onClick={() => {
              void handleRequestQuickReport();
            }}
            style={{
              background: "#e8b750",
              border: "1px solid #e8b750",
              borderRadius: 4,
              color: "#111417",
              cursor: requestingReport ? "wait" : "pointer",
              fontSize: 11,
              fontWeight: 700,
              padding: "3px 8px",
            }}
          >
            {requestingReport
              ? t("agora.drawers.servantTasks.reportQuickRequesting")
              : t("agora.drawers.servantTasks.reportQuickRequest")}
          </button>
        </div>
        {reportError ? (
          <div
            data-testid="servant-drawer-report-error"
            role="alert"
            style={{ color: "#f87171", fontSize: 11 }}
          >
            {reportError}
          </div>
        ) : null}
        {quickReports.length === 0 ? (
          <div style={{ color: "#8c96a6", fontSize: 11 }}>
            {t("agora.drawers.servantTasks.reportQuickEmpty")}
          </div>
        ) : (
          <div
            data-testid="servant-drawer-latest-report"
            style={{
              background: "#12161f",
              border: "1px solid #2a2e38",
              borderRadius: 4,
              padding: "6px 8px",
              color: "#c5cad2",
            }}
          >
            <div style={{ color: "#f0ece4", fontWeight: 600 }}>
              {quickReports[0].title}
            </div>
            <div style={{ marginTop: 2, color: "#8c96a6", fontSize: 10 }}>
              {quickReports[0].narrative}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

// ─── 2. Shadow Global Drawer (Shadow 四方對照) ──────────────────────────────

export interface ShadowGlobalDrawerProps {
  onClose: () => void;
  isNarrowViewport: boolean;
}

export function ShadowGlobalDrawer({
  onClose,
  isNarrowViewport,
}: ShadowGlobalDrawerProps): JSX.Element {
  const { t } = useTranslation();
  const [events, setEvents] = useState<TradingDecisionEvent[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  const loadEvents = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await listDecisionEvents();
      const list = Array.isArray(res) ? res : (res?.items ?? []);
      setEvents(list);
    } catch (err) {
      setError(err instanceof Error ? err.message : "decision_events_unavailable");
      setEvents([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadEvents();
  }, [loadEvents]);

  return (
    <DrawerContainer
      testId="trading-desk-shadow-drawer"
      title={t("agora.drawers.shadow.title")}
      description={t("agora.drawers.shadow.description")}
      onClose={onClose}
      isNarrowViewport={isNarrowViewport}
    >
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        {loading ? (
          <span data-testid="shadow-drawer-events-loading" style={{ color: "#8c96a6", fontSize: 12 }}>
            {t("agora.drawers.shadow.loadingEvents")}
          </span>
        ) : error ? (
          <span
            data-testid="shadow-drawer-events-error"
            role="status"
            style={{ color: "#f87171", fontSize: 12 }}
          >
            {t("agora.drawers.shadow.eventsError", { reason: error })}
          </span>
        ) : events.length === 0 ? (
          <span data-testid="shadow-drawer-events-empty" style={{ color: "#8c96a6", fontSize: 12 }}>
            {t("agora.drawers.shadow.eventsEmpty")}
          </span>
        ) : (
          <span style={{ color: "#8c96a6", fontSize: 12 }}>
            {events.length}
          </span>
        )}
        <button
          type="button"
          data-testid="shadow-drawer-refresh-events"
          onClick={() => {
            void loadEvents();
          }}
          style={{
            background: "#171b22",
            border: "1px solid #2a2e38",
            borderRadius: 6,
            color: "#c5cad2",
            cursor: "pointer",
            fontSize: 11,
            padding: "4px 8px",
          }}
        >
          {t("agora.drawers.shadow.refreshEvents")}
        </button>
      </div>

      <ShadowComparisonPanel decisionEvents={events} />
    </DrawerContainer>
  );
}

// ─── 3. Journal/Replay Global Drawer (/bff/agora/journal & /bff/agora/decision-journal) ───

export interface JournalReplayGlobalDrawerProps {
  onClose: () => void;
  isNarrowViewport: boolean;
}

export function JournalReplayGlobalDrawer({
  onClose,
  isNarrowViewport,
}: JournalReplayGlobalDrawerProps): JSX.Element {
  const { t } = useTranslation();
  const [entries, setEntries] = useState<AgoraJournalEntry[]>([]);
  const [journalCount, setJournalCount] = useState<number>(0);
  const [decisionCount, setDecisionCount] = useState<number>(0);
  const [selectedIndex, setSelectedIndex] = useState<number>(0);
  const [loading, setLoading] = useState<boolean>(true);
  const [errorReason, setErrorReason] = useState<string | null>(null);

  const loadTimeline = useCallback(async () => {
    setLoading(true);
    setErrorReason(null);
    try {
      const res = await getAgoraJournalTimeline();
      if (res.state === "unavailable") {
        setErrorReason(res.reason);
        setEntries([]);
      } else {
        setEntries(res.data.entries);
        setJournalCount(res.data.journalCount);
        setDecisionCount(res.data.decisionJournalCount);
        setSelectedIndex(0);
      }
    } catch (err) {
      setErrorReason(err instanceof Error ? err.message : "journal_unavailable");
      setEntries([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadTimeline();
  }, [loadTimeline]);

  const selectedEntry = entries[selectedIndex] ?? null;
  const noneLabel = t("agora.drawers.journal.noneValue");

  return (
    <DrawerContainer
      testId="trading-desk-journal-drawer"
      title={t("agora.drawers.journal.title")}
      description={t("agora.drawers.journal.description")}
      onClose={onClose}
      isNarrowViewport={isNarrowViewport}
    >
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          flexWrap: "wrap",
          gap: 8,
        }}
      >
        <span
          data-testid="journal-drawer-source-counts"
          style={{ color: "#8c96a6", fontSize: 11, fontFamily: "monospace" }}
        >
          {t("agora.drawers.journal.sourceCounts", {
            journalCount,
            decisionCount,
          })}
        </span>
        <button
          type="button"
          data-testid="journal-drawer-refresh"
          onClick={() => {
            void loadTimeline();
          }}
          style={{
            background: "#171b22",
            border: "1px solid #2a2e38",
            borderRadius: 6,
            color: "#c5cad2",
            cursor: "pointer",
            fontSize: 11,
            padding: "4px 8px",
          }}
        >
          {t("agora.drawers.journal.refresh")}
        </button>
      </div>

      {loading ? (
        <div data-testid="journal-drawer-loading" style={{ color: "#8c96a6", fontSize: 12 }}>
          {t("agora.drawers.journal.loading")}
        </div>
      ) : errorReason ? (
        <div
          data-testid="journal-drawer-error"
          role="alert"
          style={{
            background: "#231418",
            border: "1px solid #5c2b33",
            borderRadius: 6,
            color: "#f87171",
            fontSize: 12,
            padding: 10,
          }}
        >
          {t("agora.drawers.journal.error", { reason: errorReason })}
        </div>
      ) : entries.length === 0 ? (
        <div
          data-testid="journal-drawer-empty"
          style={{
            background: "#171b22",
            border: "1px solid #2a2e38",
            borderRadius: 6,
            color: "#8c96a6",
            fontSize: 12,
            padding: 10,
          }}
        >
          {t("agora.drawers.journal.empty")}
        </div>
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          <div
            aria-label={t("agora.drawers.journal.replayControlsLabel")}
            data-testid="journal-replay-controls"
            role="group"
            style={{
              background: "#171b22",
              border: "1px solid #2a2e38",
              borderRadius: 6,
              padding: "8px 10px",
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 8,
            }}
          >
            <button
              type="button"
              data-testid="journal-replay-prev"
              disabled={selectedIndex <= 0}
              onClick={() => setSelectedIndex((idx) => Math.max(0, idx - 1))}
              style={{
                background: "#12161f",
                border: "1px solid #2a2e38",
                borderRadius: 4,
                color: selectedIndex <= 0 ? "#5a6270" : "#c5cad2",
                cursor: selectedIndex <= 0 ? "not-allowed" : "pointer",
                fontSize: 12,
                padding: "4px 10px",
              }}
            >
              {t("agora.drawers.journal.prevStep")}
            </button>
            <span
              data-testid="journal-replay-step-indicator"
              style={{ color: "#e8b750", fontSize: 12, fontWeight: 600 }}
            >
              {t("agora.drawers.journal.stepIndicator", {
                current: selectedIndex + 1,
                total: entries.length,
              })}
            </span>
            <button
              type="button"
              data-testid="journal-replay-next"
              disabled={selectedIndex >= entries.length - 1}
              onClick={() =>
                setSelectedIndex((idx) => Math.min(entries.length - 1, idx + 1))
              }
              style={{
                background: "#12161f",
                border: "1px solid #2a2e38",
                borderRadius: 4,
                color: selectedIndex >= entries.length - 1 ? "#5a6270" : "#c5cad2",
                cursor: selectedIndex >= entries.length - 1 ? "not-allowed" : "pointer",
                fontSize: 12,
                padding: "4px 10px",
              }}
            >
              {t("agora.drawers.journal.nextStep")}
            </button>
          </div>

          {selectedEntry ? (
            <div
              data-testid="journal-replay-selected-entry"
              style={{
                background: "#171b22",
                border: "1px solid #e8b750",
                borderRadius: 8,
                padding: 12,
                display: "flex",
                flexDirection: "column",
                gap: 6,
                fontSize: 12,
              }}
            >
              <div style={{ color: "#8c96a6", fontSize: 11 }}>
                {t("agora.drawers.journal.selectedEntryTitle")}
              </div>
              <strong style={{ color: "#f0ece4", fontSize: 14 }}>{selectedEntry.title}</strong>
              {selectedEntry.body ? (
                <div style={{ color: "#c5cad2", lineHeight: 1.5 }}>{selectedEntry.body}</div>
              ) : null}
              <div style={{ color: "#8c96a6", fontSize: 11, fontFamily: "monospace" }}>
                {t("agora.drawers.journal.entryIdLabel", { id: selectedEntry.id })} ·{" "}
                {t("agora.drawers.journal.entryVersionLabel", {
                  version: selectedEntry.version,
                })}
              </div>
              <div style={{ color: "#8c96a6", fontSize: 11, fontFamily: "monospace" }}>
                {t("agora.drawers.journal.entrySourceLabel", {
                  route: selectedEntry.sourceRoute,
                })}
              </div>
              <div style={{ color: "#8c96a6", fontSize: 11 }}>
                {t("agora.drawers.journal.entryUpdatedLabel", {
                  time: selectedEntry.updatedAt || selectedEntry.createdAt || noneLabel,
                })}
              </div>
              <div style={{ color: "#8c96a6", fontSize: 11 }}>
                {t("agora.drawers.journal.entryStrategiesLabel", {
                  strategies:
                    selectedEntry.linkedStrategyIds.length > 0
                      ? selectedEntry.linkedStrategyIds.join(", ")
                      : noneLabel,
                })}
              </div>
              <div style={{ color: "#8c96a6", fontSize: 11 }}>
                {t("agora.drawers.journal.entryPersonasLabel", {
                  personas:
                    selectedEntry.linkedPersonaIds.length > 0
                      ? selectedEntry.linkedPersonaIds.join(", ")
                      : noneLabel,
                })}
              </div>
              <div style={{ color: "#8c96a6", fontSize: 11 }}>
                {t("agora.drawers.journal.entryTagsLabel", {
                  tags:
                    selectedEntry.tags.length > 0
                      ? selectedEntry.tags.join(", ")
                      : noneLabel,
                })}
              </div>
            </div>
          ) : null}

          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            <div style={{ color: "#8c96a6", fontSize: 11, fontWeight: 600 }}>
              {t("agora.drawers.journal.timelineListTitle")}
            </div>
            <ul
              data-testid="journal-replay-timeline-list"
              style={{
                listStyle: "none",
                margin: 0,
                padding: 0,
                display: "flex",
                flexDirection: "column",
                gap: 6,
              }}
            >
              {entries.map((entry, idx) => {
                const active = idx === selectedIndex;
                return (
                  <li key={entry.id}>
                    <button
                      type="button"
                      data-testid={`journal-timeline-node-${entry.id}`}
                      onClick={() => setSelectedIndex(idx)}
                      style={{
                        width: "100%",
                        textAlign: "left",
                        background: active ? "rgba(232,183,80,0.14)" : "#171b22",
                        border: active ? "1px solid #e8b750" : "1px solid #2a2e38",
                        borderRadius: 6,
                        padding: "8px 10px",
                        color: "#f0ece4",
                        cursor: "pointer",
                      }}
                    >
                      <div
                        style={{
                          display: "flex",
                          justifyContent: "space-between",
                          fontSize: 11,
                          color: "#8c96a6",
                          fontFamily: "monospace",
                        }}
                      >
                        <span>{entry.id}</span>
                        <span>{entry.sourceRoute}</span>
                      </div>
                      <div style={{ fontSize: 12, fontWeight: 600, marginTop: 2 }}>
                        {entry.title}
                      </div>
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        </div>
      )}
    </DrawerContainer>
  );
}

// ─── 4. Expert Review Global Drawer (專家審視: Ask / Challenge / Compare / Propose / Reflect) ───

export type ExpertReviewMode =
  | "ask"
  | "challenge"
  | "compare"
  | "propose_action"
  | "reflect";

export type ExpertReviewObjectType =
  | "strategy"
  | "decision_event"
  | "journal_entry"
  | "workshop"
  | "persona";

const EXPERT_REVIEW_MODES: readonly ExpertReviewMode[] = [
  "ask",
  "challenge",
  "compare",
  "propose_action",
  "reflect",
];

const EXPERT_REVIEW_MODE_LABEL_KEYS: Record<ExpertReviewMode, string> = {
  ask: "agora.drawers.expertReview.modes.ask",
  challenge: "agora.drawers.expertReview.modes.challenge",
  compare: "agora.drawers.expertReview.modes.compare",
  propose_action: "agora.drawers.expertReview.modes.propose_action",
  reflect: "agora.drawers.expertReview.modes.reflect",
};

const EXPERT_REVIEW_OBJECT_TYPE_LABEL_KEYS: Record<ExpertReviewObjectType, string> = {
  strategy: "agora.drawers.expertReview.objectTypes.strategy",
  decision_event: "agora.drawers.expertReview.objectTypes.decision_event",
  journal_entry: "agora.drawers.expertReview.objectTypes.journal_entry",
  workshop: "agora.drawers.expertReview.objectTypes.workshop",
  persona: "agora.drawers.expertReview.objectTypes.persona",
};

export interface ExpertReviewGlobalDrawerProps {
  onClose: () => void;
  isNarrowViewport: boolean;
  strategyId: string | null;
  workshopId: string | null;
  servantPersonaId: string | null;
  onNavigateToWorkshop: (path: string) => void;
}

export function ExpertReviewGlobalDrawer({
  onClose,
  isNarrowViewport,
  strategyId,
  workshopId,
  servantPersonaId,
  onNavigateToWorkshop,
}: ExpertReviewGlobalDrawerProps): JSX.Element {
  const { t } = useTranslation();

  const defaultObjectType: ExpertReviewObjectType = strategyId
    ? "strategy"
    : workshopId
      ? "workshop"
      : servantPersonaId
        ? "persona"
        : "decision_event";
  const defaultObjectId =
    strategyId ?? workshopId ?? servantPersonaId ?? "evt-current";

  const [mode, setMode] = useState<ExpertReviewMode>("ask");
  const [objectType, setObjectType] = useState<ExpertReviewObjectType>(defaultObjectType);
  const [objectId, setObjectId] = useState<string>(defaultObjectId);
  const [objectVersion, setObjectVersion] = useState<string>("v1");
  const [topic, setTopic] = useState<string>("");
  const [participants, setParticipants] = useState<PersonaEligibility[]>([]);
  const [selectedPersonaIds, setSelectedPersonaIds] = useState<string[]>([]);
  const [loadingParticipants, setLoadingParticipants] = useState<boolean>(false);
  const [participantsError, setParticipantsError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [receipt, setReceipt] = useState<SubmitInteractionResponse | null>(null);

  const effectiveWorkshopId = workshopId ?? "wksp-global-review";

  useEffect(() => {
    let active = true;
    setLoadingParticipants(true);
    setParticipantsError(null);

    void interaction
      .participants({
        workshop_id: effectiveWorkshopId,
        mode,
        environment: "paper",
        required_capability: "persona_opinion",
      })
      .then((res) => {
        if (!active) return;
        const included = res.data.included ?? [];
        setParticipants(included);
        const recommended = included.filter((p) => p.recommended);
        const initialIds = (recommended.length > 0 ? recommended : included)
          .slice(0, 3)
          .map((p) => p.persona_id);
        setSelectedPersonaIds(initialIds);
        setLoadingParticipants(false);
      })
      .catch((err) => {
        if (!active) return;
        setParticipants([]);
        setSelectedPersonaIds([]);
        setParticipantsError(
          err instanceof Error ? err.message : "participants_unavailable",
        );
        setLoadingParticipants(false);
      });

    return () => {
      active = false;
    };
  }, [effectiveWorkshopId, mode]);

  function togglePersona(personaId: string) {
    setSelectedPersonaIds((prev) =>
      prev.includes(personaId)
        ? prev.filter((id) => id !== personaId)
        : [...prev, personaId],
    );
  }

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting) return;
    setSubmitting(true);
    setSubmitError(null);
    setReceipt(null);

    const cleanId = objectId.trim() || defaultObjectId;
    const contextRef: ContextRef =
      objectType === "strategy"
        ? {
            type: "strategy",
            id: cleanId,
            version_id: objectVersion.trim() || "v1",
          }
        : {
            type: objectType,
            id: cleanId,
          };

    try {
      const resolved = await interaction.resolveContext({
        context_refs: [contextRef],
        ...(workshopId ? { workshop_id: workshopId } : {}),
        environment: "paper",
      });

      const resolvedWorkshopId = resolved.data.workshop_id || effectiveWorkshopId;
      const eligibility = await interaction.participants({
        workshop_id: resolvedWorkshopId,
        mode,
        environment: "paper",
        required_capability: "persona_opinion",
      });

      const includedIds = eligibility.data.included.map((item) => item.persona_id);
      const chosenIds =
        selectedPersonaIds.filter((id) => includedIds.includes(id)).length > 0
          ? selectedPersonaIds.filter((id) => includedIds.includes(id))
          : includedIds.slice(0, 3);

      const cleanTopic =
        topic.trim() || `${t(EXPERT_REVIEW_MODE_LABEL_KEYS[mode])} · ${objectType}:${cleanId}`;

      const submitted = await interaction.submit({
        workshop_id: resolvedWorkshopId,
        mode,
        environment: "paper",
        required_capability: "persona_opinion",
        topic: cleanTopic,
        participant_persona_ids: chosenIds,
        context_refs: resolved.data.context_refs ?? [contextRef],
      });

      setReceipt(submitted.data);
    } catch (err) {
      const reason = err instanceof Error ? err.message : "interaction_submit_failed";
      setSubmitError(t("agora.drawers.expertReview.submitError", { reason }));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <DrawerContainer
      testId="trading-desk-expert-review-drawer"
      title={t("agora.drawers.expertReview.title")}
      description={t("agora.drawers.expertReview.description")}
      onClose={onClose}
      isNarrowViewport={isNarrowViewport}
    >
      <form
        data-testid="expert-review-form"
        onSubmit={(e) => {
          void handleSubmit(e);
        }}
        style={{ display: "flex", flexDirection: "column", gap: 10 }}
      >
        <div
          style={{
            background: "#171b22",
            border: "1px solid #2a2e38",
            borderRadius: 6,
            padding: 10,
            display: "flex",
            flexDirection: "column",
            gap: 8,
          }}
        >
          <strong style={{ color: "#e8b750", fontSize: 12 }}>
            {t("agora.drawers.expertReview.currentObjectTitle")}
          </strong>
          <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 11 }}>
            <span style={{ color: "#8c96a6" }}>
              {t("agora.drawers.expertReview.objectTypeLabel")}
            </span>
            <select
              data-testid="expert-review-object-type"
              value={objectType}
              onChange={(e) => setObjectType(e.target.value as ExpertReviewObjectType)}
              style={{
                background: "#12161f",
                border: "1px solid #2a2e38",
                borderRadius: 6,
                color: "#f0ece4",
                fontSize: 12,
                padding: "5px 8px",
              }}
            >
              {(Object.keys(EXPERT_REVIEW_OBJECT_TYPE_LABEL_KEYS) as ExpertReviewObjectType[]).map(
                (kind) => (
                  <option key={kind} value={kind}>
                    {t(EXPERT_REVIEW_OBJECT_TYPE_LABEL_KEYS[kind])}
                  </option>
                ),
              )}
            </select>
          </label>

          <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 11 }}>
            <span style={{ color: "#8c96a6" }}>
              {t("agora.drawers.expertReview.objectIdLabel")}
            </span>
            <input
              type="text"
              data-testid="expert-review-object-id"
              value={objectId}
              onChange={(e) => setObjectId(e.target.value)}
              style={{
                background: "#12161f",
                border: "1px solid #2a2e38",
                borderRadius: 6,
                color: "#f0ece4",
                fontSize: 12,
                padding: "5px 8px",
              }}
            />
          </label>

          {objectType === "strategy" ? (
            <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 11 }}>
              <span style={{ color: "#8c96a6" }}>
                {t("agora.drawers.expertReview.objectVersionLabel")}
              </span>
              <input
                type="text"
                data-testid="expert-review-object-version"
                value={objectVersion}
                onChange={(e) => setObjectVersion(e.target.value)}
                style={{
                  background: "#12161f",
                  border: "1px solid #2a2e38",
                  borderRadius: 6,
                  color: "#f0ece4",
                  fontSize: 12,
                  padding: "5px 8px",
                }}
              />
            </label>
          ) : null}
        </div>

        <div>
          <div style={{ color: "#8c96a6", fontSize: 11, marginBottom: 4 }}>
            {t("agora.drawers.expertReview.modeLabel")}
          </div>
          <div
            data-testid="expert-review-modes"
            role="group"
            aria-label={t("agora.drawers.expertReview.modeLabel")}
            style={{ display: "flex", flexWrap: "wrap", gap: 6 }}
          >
            {EXPERT_REVIEW_MODES.map((m) => {
              const active = mode === m;
              return (
                <button
                  key={m}
                  type="button"
                  aria-pressed={active}
                  data-testid={`expert-review-mode-${m}`}
                  onClick={() => setMode(m)}
                  style={{
                    padding: "5px 10px",
                    borderRadius: 6,
                    border: active ? "1px solid #e8b750" : "1px solid #2a2e38",
                    background: active ? "rgba(232,183,80,0.16)" : "#171b22",
                    color: active ? "#e8b750" : "#c5cad2",
                    fontSize: 12,
                    fontWeight: active ? 700 : 500,
                    cursor: "pointer",
                  }}
                >
                  {t(EXPERT_REVIEW_MODE_LABEL_KEYS[m])}
                </button>
              );
            })}
          </div>
        </div>

        <div
          data-testid="expert-review-participants"
          style={{
            background: "#171b22",
            border: "1px solid #2a2e38",
            borderRadius: 6,
            padding: 10,
            display: "flex",
            flexDirection: "column",
            gap: 6,
          }}
        >
          <div style={{ color: "#8c96a6", fontSize: 11, fontWeight: 600 }}>
            {t("agora.drawers.expertReview.participantsTitle")}
          </div>
          {loadingParticipants ? (
            <div data-testid="expert-review-participants-loading" style={{ color: "#8c96a6", fontSize: 12 }}>
              {t("agora.drawers.expertReview.loadingParticipants")}
            </div>
          ) : participantsError ? (
            <div
              data-testid="expert-review-participants-error"
              role="status"
              style={{ color: "#f87171", fontSize: 12 }}
            >
              {t("agora.drawers.expertReview.participantsError", { reason: participantsError })}
            </div>
          ) : participants.length === 0 ? (
            <div data-testid="expert-review-participants-empty" style={{ color: "#8c96a6", fontSize: 12 }}>
              {t("agora.drawers.expertReview.participantsEmpty")}
            </div>
          ) : (
            <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
              {participants.map((p) => {
                const selected = selectedPersonaIds.includes(p.persona_id);
                return (
                  <button
                    key={p.persona_id}
                    type="button"
                    aria-pressed={selected}
                    data-testid={`expert-review-participant-${p.persona_id}`}
                    onClick={() => togglePersona(p.persona_id)}
                    style={{
                      background: selected ? "rgba(56,189,248,0.16)" : "#12161f",
                      border: selected ? "1px solid #38bdf8" : "1px solid #2a2e38",
                      borderRadius: 4,
                      color: selected ? "#38bdf8" : "#c5cad2",
                      cursor: "pointer",
                      fontSize: 11,
                      padding: "4px 8px",
                    }}
                  >
                    {p.display_name || p.persona_id}
                    {p.recommended ? ` · ${t("agora.drawers.expertReview.recommendedBadge")}` : ""}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12 }}>
          <span style={{ color: "#8c96a6", fontSize: 11 }}>
            {t("agora.drawers.expertReview.topicLabel")}
          </span>
          <textarea
            data-testid="expert-review-topic-input"
            value={topic}
            onChange={(e) => setTopic(e.target.value)}
            placeholder={t("agora.drawers.expertReview.topicPlaceholder")}
            rows={3}
            style={{
              background: "#171b22",
              border: "1px solid #2a2e38",
              borderRadius: 6,
              color: "#f0ece4",
              fontSize: 12,
              padding: "6px 8px",
              resize: "vertical",
            }}
          />
        </label>

        {submitError ? (
          <div
            data-testid="expert-review-error"
            role="alert"
            style={{
              background: "#231418",
              border: "1px solid #5c2b33",
              borderRadius: 6,
              color: "#f87171",
              fontSize: 12,
              padding: 8,
            }}
          >
            {submitError}
          </div>
        ) : null}

        <button
          type="submit"
          data-testid="expert-review-submit"
          disabled={submitting}
          style={{
            background: "#e8b750",
            border: "1px solid #e8b750",
            borderRadius: 6,
            color: "#111417",
            cursor: submitting ? "wait" : "pointer",
            fontSize: 12,
            fontWeight: 700,
            padding: "7px 12px",
          }}
        >
          {submitting
            ? t("agora.drawers.expertReview.submitting")
            : t("agora.drawers.expertReview.submit")}
        </button>
      </form>

      {receipt ? (
        <div
          data-testid="expert-review-receipt"
          style={{
            background: "rgba(34,197,94,0.1)",
            border: "1px solid rgba(34,197,94,0.35)",
            borderRadius: 8,
            padding: 10,
            display: "flex",
            flexDirection: "column",
            gap: 4,
            fontSize: 12,
          }}
        >
          <strong style={{ color: "#4ade80" }}>
            {t("agora.drawers.expertReview.receiptTitle")}
          </strong>
          <div style={{ color: "#c5cad2", fontFamily: "monospace", fontSize: 11 }}>
            {t("agora.drawers.expertReview.receiptId", { id: receipt.interaction_id })}
          </div>
          <div style={{ color: "#c5cad2", fontFamily: "monospace", fontSize: 11 }}>
            {t("agora.drawers.expertReview.receiptWorkshop", { id: receipt.workshop_id })}
          </div>
          <div style={{ color: "#c5cad2", fontSize: 11 }}>
            {t("agora.drawers.expertReview.receiptMode", { mode: receipt.mode })} ·{" "}
            {t("agora.drawers.expertReview.receiptStatus", { status: receipt.status })}
          </div>
          <div style={{ color: "#8c96a6", fontSize: 11 }}>
            {t("agora.drawers.expertReview.receiptAuthority", {
              authority: receipt.execution_authority,
            })}
          </div>
          <button
            type="button"
            data-testid="expert-review-open-workshop"
            onClick={() =>
              onNavigateToWorkshop(
                `/agora/strategy-workshop/${encodeURIComponent(receipt.workshop_id)}`,
              )
            }
            style={{
              marginTop: 4,
              background: "#171b22",
              border: "1px solid #38bdf8",
              borderRadius: 6,
              color: "#38bdf8",
              cursor: "pointer",
              fontSize: 12,
              fontWeight: 600,
              padding: "5px 10px",
            }}
          >
            {t("agora.drawers.expertReview.openInWorkshop")}
          </button>
        </div>
      ) : null}
    </DrawerContainer>
  );
}

// ─── 5. Layout Adjustment Global Drawer (版面調整) ──────────────────────────

export interface LayoutAdjustmentGlobalDrawerProps {
  onClose: () => void;
  isNarrowViewport: boolean;
  isTradingRoom: boolean;
  strategyId: string | null;
  selectedWidget: string | null;
  onNavigateToTradingRoom: () => void;
}

function widgetIdOf(widget: TradingRoomWidgetSpec): string {
  const rec = widget as unknown as Record<string, unknown>;
  return String(rec.id ?? rec.widgetId ?? "");
}

function viewTitleOf(view: TradingRoomViewSpec): string {
  const rec = view as unknown as Record<string, unknown>;
  return String(rec.title ?? rec.viewName ?? rec.id ?? "");
}

function workspaceIdOf(workspace: TradingRoomWorkspace): string {
  const rec = workspace as unknown as Record<string, unknown>;
  return String(rec.id ?? rec.workspaceId ?? "");
}

function versionIdOf(ver: TradingRoomDashboardVersion): string {
  const rec = ver as unknown as Record<string, unknown>;
  return String(rec.id ?? rec.versionId ?? `v-${ver.dashboardVersion}`);
}

const LAYOUT_ACTION_COPY = {
  loadingReason: "正在載入交易操盤室工作區，請稍候載入完成後再操作。",
  noWorkspaceWidgetRevision:
    "請先前往「策略工坊」建立策略並加入交易操盤室，待工作區與元件建立後即可開啟元件修改提案流程。",
  noWorkspaceLayoutProposal:
    "請先前往「策略工坊」建立策略並加入交易操盤室，待工作區建立整體版面提案入口後即可操作。",
  noWorkspaceEditMode:
    "請先前往「策略工坊」建立策略並加入交易操盤室，待工作區畫布載入後即可切換編輯模式。",
  workspaceErrorWidgetRevision:
    "無法載入目前策略工作區，請先重新載入或切換至已建立工作區的策略後再修改元件。",
  workspaceErrorLayoutProposal:
    "無法載入目前策略工作區，請先重新載入或切換至已建立工作區的策略後再開啟整體版面提案。",
  workspaceErrorEditMode:
    "無法載入目前策略工作區，請先重新載入或切換至已建立工作區的策略後再切換畫布編輯模式。",
  noWidgetAvailable:
    "目前工作區尚無可修改的元件，請先在工作區新增元件後再開啟元件修改提案流程。",
  noLayoutProposalEntry:
    "目前工作區畫面未提供整體版面調整提案入口；請先切換至提案預覽畫面，或改用元件修改與畫布編輯模式調整。",
  noEditModeEntry:
    "請先在交易操盤室開啟策略工作區畫布，待畫布編輯控制項顯示後即可切換編輯模式。",
  missingWidgetRevisionAtClick:
    "目前交易操盤室畫面已找不到元件修改提案入口或可調整元件；請先確認策略工作區已載入後再試。",
  missingLayoutProposalAtClick:
    "目前交易操盤室畫面已找不到整體版面調整提案入口；請先確認工作區提案控制項已顯示後再試。",
  missingEditModeAtClick:
    "目前交易操盤室畫面已找不到畫布編輯模式切換控制項；請先確認策略工作區畫布已載入後再試。",
} as const;

interface LayoutDomTargets {
  selectedWidgetAskServant: boolean;
  headerAskServant: boolean;
  layoutProposalOpen: boolean;
  editModeToggle: boolean;
}

function findEnabledDomActionByTestId(testId: string): HTMLElement | null {
  if (typeof document === "undefined") return null;
  const escaped = testId.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
  const el = document.querySelector<HTMLElement>(`[data-testid="${escaped}"]`);
  if (!el) return null;
  if (el instanceof HTMLButtonElement && el.disabled) return null;
  if (el.getAttribute("aria-disabled") === "true") return null;
  return el;
}

function readLayoutDomTargets(selectedWidget: string | null): LayoutDomTargets {
  return {
    selectedWidgetAskServant: Boolean(
      selectedWidget &&
        findEnabledDomActionByTestId(`workspace-widget-ask-servant-${selectedWidget}`),
    ),
    headerAskServant: Boolean(findEnabledDomActionByTestId("workspace-header-ask-servant")),
    layoutProposalOpen: Boolean(findEnabledDomActionByTestId("workspace-layout-proposal-open")),
    editModeToggle: Boolean(findEnabledDomActionByTestId("workspace-edit-mode-toggle")),
  };
}

function sameLayoutDomTargets(a: LayoutDomTargets, b: LayoutDomTargets): boolean {
  return (
    a.selectedWidgetAskServant === b.selectedWidgetAskServant &&
    a.headerAskServant === b.headerAskServant &&
    a.layoutProposalOpen === b.layoutProposalOpen &&
    a.editModeToggle === b.editModeToggle
  );
}

export function LayoutAdjustmentGlobalDrawer({
  onClose,
  isNarrowViewport,
  isTradingRoom,
  strategyId,
  selectedWidget,
  onNavigateToTradingRoom,
}: LayoutAdjustmentGlobalDrawerProps): JSX.Element {
  const { t } = useTranslation();
  const [workspace, setWorkspace] = useState<TradingRoomWorkspace | null>(null);
  const [workspaceEtag, setWorkspaceEtag] = useState<string | null>(null);
  const [loading, setLoading] = useState<boolean>(false);
  const [errorReason, setErrorReason] = useState<string | null>(null);
  const [activeRevisionTarget, setActiveRevisionTarget] = useState<{
    view: TradingRoomViewSpec;
    widget: TradingRoomWidgetSpec;
  } | null>(null);
  const [domTargets, setDomTargets] = useState<LayoutDomTargets>(() =>
    readLayoutDomTargets(selectedWidget),
  );
  const [actionFeedback, setActionFeedback] = useState<string | null>(null);

  const loadWorkspace = useCallback(async () => {
    if (!isTradingRoom) return;
    setLoading(true);
    setErrorReason(null);
    try {
      let targetStrategyId = strategyId;
      let targetStrategyVersion = "v1";
      if (!targetStrategyId) {
        const room = await getTradingRoom();
        const firstStrategy = room.strategies[0];
        if (firstStrategy) {
          targetStrategyId = firstStrategy.strategy_id;
          targetStrategyVersion =
            firstStrategy.strategy_spec_registry_id ||
            ((firstStrategy as unknown as Record<string, unknown>).version_id as string | undefined) ||
            "v1";
        }
      }
      // No strategy at all: the trader's desk workspace (read-only lookup
      // without strategy_id) is what the trading room grid shows.
      const meta = targetStrategyId
        ? await getTradingRoomWorkspaceByStrategyWithMeta(
            targetStrategyId,
            targetStrategyVersion,
          )
        : await getTradingRoomDeskWorkspaceWithMeta();
      setWorkspace(meta.workspace);
      setWorkspaceEtag(meta.etag);
    } catch (err) {
      setErrorReason(err instanceof Error ? err.message : "workspace_unavailable");
      setWorkspace(null);
    } finally {
      setLoading(false);
    }
  }, [isTradingRoom, strategyId]);

  useEffect(() => {
    void loadWorkspace();
  }, [loadWorkspace]);

  const syncDomTargets = useCallback(() => {
    const next = readLayoutDomTargets(selectedWidget);
    setDomTargets((prev) => (sameLayoutDomTargets(prev, next) ? prev : next));
  }, [selectedWidget]);

  useEffect(() => {
    syncDomTargets();
    if (!isTradingRoom || typeof document === "undefined" || typeof MutationObserver === "undefined") {
      return;
    }
    const root = document.body;
    if (!root) return;
    const observer = new MutationObserver(() => {
      syncDomTargets();
    });
    observer.observe(root, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["data-testid", "disabled", "aria-disabled"],
    });
    return () => observer.disconnect();
  }, [isTradingRoom, syncDomTargets, workspace, loading]);

  const allWidgets: Array<{ view: TradingRoomViewSpec; widget: TradingRoomWidgetSpec }> = [];
  if (workspace) {
    for (const v of workspace.views) {
      for (const w of v.widgets) {
        allWidgets.push({ view: v, widget: w });
      }
    }
  }

  const hasWorkspaceWidgets = Boolean(workspace && allWidgets.length > 0);
  const canOpenWidgetRevision =
    domTargets.selectedWidgetAskServant ||
    domTargets.headerAskServant ||
    hasWorkspaceWidgets;
  const canOpenLayoutProposal = domTargets.layoutProposalOpen;
  const canToggleEditMode = domTargets.editModeToggle;

  const hasAnyWorkspaceSurface = Boolean(
    workspace || domTargets.headerAskServant || domTargets.editModeToggle,
  );

  const widgetRevisionDisabledReason = canOpenWidgetRevision
    ? null
    : loading
      ? LAYOUT_ACTION_COPY.loadingReason
      : errorReason
        ? LAYOUT_ACTION_COPY.workspaceErrorWidgetRevision
        : workspace
          ? LAYOUT_ACTION_COPY.noWidgetAvailable
          : LAYOUT_ACTION_COPY.noWorkspaceWidgetRevision;

  const layoutProposalDisabledReason = canOpenLayoutProposal
    ? null
    : loading
      ? LAYOUT_ACTION_COPY.loadingReason
      : errorReason
        ? LAYOUT_ACTION_COPY.workspaceErrorLayoutProposal
        : hasAnyWorkspaceSurface
          ? LAYOUT_ACTION_COPY.noLayoutProposalEntry
          : LAYOUT_ACTION_COPY.noWorkspaceLayoutProposal;

  const toggleEditModeDisabledReason = canToggleEditMode
    ? null
    : loading
      ? LAYOUT_ACTION_COPY.loadingReason
      : errorReason
        ? LAYOUT_ACTION_COPY.workspaceErrorEditMode
        : workspace
          ? LAYOUT_ACTION_COPY.noEditModeEntry
          : LAYOUT_ACTION_COPY.noWorkspaceEditMode;

  function triggerTradingRoomDomAction(testId: string): boolean {
    const el = findEnabledDomActionByTestId(testId);
    if (el) {
      el.click();
      return true;
    }
    return false;
  }

  function handleOpenWidgetRevisionFlow() {
    setActionFeedback(null);
    if (
      selectedWidget &&
      triggerTradingRoomDomAction(`workspace-widget-ask-servant-${selectedWidget}`)
    ) {
      return;
    }
    const matched =
      (selectedWidget
        ? allWidgets.find((item) => widgetIdOf(item.widget) === selectedWidget)
        : undefined) ?? allWidgets[0];
    const hasGridShell =
      typeof document !== "undefined" &&
      Boolean(document.querySelector('[data-testid="trading-room-workspace-shell"]'));
    const hasGridSelection =
      typeof document !== "undefined" &&
      Boolean(document.querySelector('[data-testid="workspace-selected-widget"]'));
    if (hasGridShell && !hasGridSelection && matched) {
      setActiveRevisionTarget(matched);
      return;
    }
    if (triggerTradingRoomDomAction("workspace-header-ask-servant")) {
      return;
    }
    if (matched) {
      setActiveRevisionTarget(matched);
      return;
    }
    setActionFeedback(LAYOUT_ACTION_COPY.missingWidgetRevisionAtClick);
    syncDomTargets();
  }

  function handleOpenLayoutProposal() {
    setActionFeedback(null);
    if (triggerTradingRoomDomAction("workspace-layout-proposal-open")) {
      return;
    }
    setActionFeedback(LAYOUT_ACTION_COPY.missingLayoutProposalAtClick);
    syncDomTargets();
  }

  function handleToggleEditMode() {
    setActionFeedback(null);
    if (triggerTradingRoomDomAction("workspace-edit-mode-toggle")) {
      return;
    }
    setActionFeedback(LAYOUT_ACTION_COPY.missingEditModeAtClick);
    syncDomTargets();
  }

  const disabledActionButtonStyle: React.CSSProperties = {
    background: "#171b22",
    border: "1px solid #2a2e38",
    borderRadius: 6,
    color: "#5a6270",
    cursor: "not-allowed",
    fontSize: 12,
    padding: "6px 10px",
    opacity: 0.75,
  };

  return (
    <DrawerContainer
      testId="trading-desk-layout-drawer"
      title={t("agora.drawers.layout.title")}
      description={t("agora.drawers.layout.description")}
      onClose={onClose}
      isNarrowViewport={isNarrowViewport}
    >
      {!isTradingRoom ? (
        <div
          data-testid="layout-drawer-disabled-reason"
          role="status"
          style={{
            background: "#231c14",
            border: "1px solid #6b4e23",
            borderRadius: 8,
            color: "#e8b750",
            padding: 12,
            display: "flex",
            flexDirection: "column",
            gap: 10,
            fontSize: 12,
            lineHeight: 1.5,
          }}
        >
          <div>{t("agora.drawers.layout.disabledOutsideTradingRoom")}</div>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <button
              type="button"
              data-testid="layout-drawer-open-widget-revision"
              disabled
              style={{
                background: "#171b22",
                border: "1px solid #2a2e38",
                borderRadius: 6,
                color: "#5a6270",
                cursor: "not-allowed",
                fontSize: 12,
                padding: "6px 10px",
              }}
            >
              {t("agora.drawers.layout.openWidgetRevision")}
            </button>
            <button
              type="button"
              data-testid="layout-drawer-switch-trading-room"
              onClick={onNavigateToTradingRoom}
              style={{
                background: "#e8b750",
                border: "1px solid #e8b750",
                borderRadius: 6,
                color: "#111417",
                cursor: "pointer",
                fontSize: 12,
                fontWeight: 700,
                padding: "6px 12px",
              }}
            >
              {t("agora.drawers.layout.switchToTradingRoom")}
            </button>
          </div>
        </div>
      ) : (
        <div
          data-testid="layout-drawer-trading-room-controls"
          style={{ display: "flex", flexDirection: "column", gap: 10 }}
        >
          <div
            style={{
              background: "#171b22",
              border: "1px solid #2a2e38",
              borderRadius: 8,
              padding: 12,
              display: "flex",
              flexDirection: "column",
              gap: 8,
              fontSize: 12,
            }}
          >
            <strong style={{ color: "#e8b750" }}>
              {t("agora.drawers.layout.activeWorkspaceTitle")}
            </strong>
            <div style={{ color: "#c5cad2" }}>
              {selectedWidget
                ? t("agora.drawers.layout.selectedWidgetLine", { widget: selectedWidget })
                : t("agora.drawers.layout.noWidgetSelected")}
            </div>
            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              <div
                style={{
                  display: "flex",
                  flexWrap: "wrap",
                  alignItems: "center",
                  gap: 8,
                }}
              >
                <button
                  type="button"
                  data-testid="layout-drawer-open-widget-revision"
                  disabled={!canOpenWidgetRevision}
                  aria-describedby={
                    widgetRevisionDisabledReason
                      ? "layout-drawer-open-widget-revision-reason"
                      : undefined
                  }
                  onClick={handleOpenWidgetRevisionFlow}
                  style={
                    canOpenWidgetRevision
                      ? {
                          background: "#e8b750",
                          border: "1px solid #e8b750",
                          borderRadius: 6,
                          color: "#111417",
                          cursor: "pointer",
                          fontSize: 12,
                          fontWeight: 700,
                          padding: "6px 12px",
                        }
                      : disabledActionButtonStyle
                  }
                >
                  {t("agora.drawers.layout.openWidgetRevision")}
                </button>
                {widgetRevisionDisabledReason ? (
                  <span
                    id="layout-drawer-open-widget-revision-reason"
                    data-testid="layout-drawer-open-widget-revision-reason"
                    style={{ color: "#aab1bc", fontSize: 11, lineHeight: 1.45, flex: "1 1 200px" }}
                  >
                    {widgetRevisionDisabledReason}
                  </span>
                ) : null}
              </div>

              <div
                style={{
                  display: "flex",
                  flexWrap: "wrap",
                  alignItems: "center",
                  gap: 8,
                }}
              >
                <button
                  type="button"
                  data-testid="layout-drawer-open-layout-proposal"
                  disabled={!canOpenLayoutProposal}
                  aria-describedby={
                    layoutProposalDisabledReason
                      ? "layout-drawer-open-layout-proposal-reason"
                      : undefined
                  }
                  onClick={handleOpenLayoutProposal}
                  style={
                    canOpenLayoutProposal
                      ? {
                          background: "#12161f",
                          border: "1px solid #2a2e38",
                          borderRadius: 6,
                          color: "#c5cad2",
                          cursor: "pointer",
                          fontSize: 12,
                          padding: "6px 10px",
                        }
                      : disabledActionButtonStyle
                  }
                >
                  {t("agora.drawers.layout.openLayoutProposal")}
                </button>
                {layoutProposalDisabledReason ? (
                  <span
                    id="layout-drawer-open-layout-proposal-reason"
                    data-testid="layout-drawer-open-layout-proposal-reason"
                    style={{ color: "#aab1bc", fontSize: 11, lineHeight: 1.45, flex: "1 1 200px" }}
                  >
                    {layoutProposalDisabledReason}
                  </span>
                ) : null}
              </div>

              <div
                style={{
                  display: "flex",
                  flexWrap: "wrap",
                  alignItems: "center",
                  gap: 8,
                }}
              >
                <button
                  type="button"
                  data-testid="layout-drawer-toggle-edit-mode"
                  disabled={!canToggleEditMode}
                  aria-describedby={
                    toggleEditModeDisabledReason
                      ? "layout-drawer-toggle-edit-mode-reason"
                      : undefined
                  }
                  onClick={handleToggleEditMode}
                  style={
                    canToggleEditMode
                      ? {
                          background: "#12161f",
                          border: "1px solid #2a2e38",
                          borderRadius: 6,
                          color: "#c5cad2",
                          cursor: "pointer",
                          fontSize: 12,
                          padding: "6px 10px",
                        }
                      : disabledActionButtonStyle
                  }
                >
                  {t("agora.drawers.layout.toggleGridEditMode")}
                </button>
                {toggleEditModeDisabledReason ? (
                  <span
                    id="layout-drawer-toggle-edit-mode-reason"
                    data-testid="layout-drawer-toggle-edit-mode-reason"
                    style={{ color: "#aab1bc", fontSize: 11, lineHeight: 1.45, flex: "1 1 200px" }}
                  >
                    {toggleEditModeDisabledReason}
                  </span>
                ) : null}
              </div>
            </div>
            {actionFeedback ? (
              <div
                data-testid="layout-drawer-action-feedback"
                role="alert"
                style={{
                  background: "#231c14",
                  border: "1px solid #6b4e23",
                  borderRadius: 6,
                  color: "#e8b750",
                  fontSize: 12,
                  lineHeight: 1.45,
                  padding: "8px 10px",
                }}
              >
                {actionFeedback}
              </div>
            ) : null}
          </div>

          {loading ? (
            <div data-testid="layout-drawer-workspace-loading" style={{ color: "#8c96a6", fontSize: 12 }}>
              {t("agora.drawers.layout.workspaceLoading")}
            </div>
          ) : errorReason ? (
            <div
              data-testid="layout-drawer-workspace-error"
              role="status"
              style={{ color: "#f87171", fontSize: 12 }}
            >
              {t("agora.drawers.layout.workspaceError", { reason: errorReason })}
            </div>
          ) : allWidgets.length === 0 ? (
            <div data-testid="layout-drawer-workspace-empty" style={{ color: "#8c96a6", fontSize: 12 }}>
              {t("agora.drawers.layout.workspaceEmpty")}
            </div>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              <div style={{ color: "#8c96a6", fontSize: 11, fontWeight: 600 }}>
                {t("agora.drawers.layout.widgetListTitle")}
              </div>
              <ul
                data-testid="layout-drawer-widget-list"
                style={{
                  listStyle: "none",
                  margin: 0,
                  padding: 0,
                  display: "flex",
                  flexDirection: "column",
                  gap: 6,
                }}
              >
                {allWidgets.map(({ view, widget }) => {
                  const wid = widgetIdOf(widget);
                  const vTitle = viewTitleOf(view);
                  return (
                    <li
                      key={wid}
                      style={{
                        background: "#171b22",
                        border: "1px solid #2a2e38",
                        borderRadius: 6,
                        padding: "8px 10px",
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        gap: 8,
                      }}
                    >
                      <div>
                        <div style={{ color: "#f0ece4", fontSize: 12, fontWeight: 600 }}>
                          {widget.title}
                        </div>
                        <div style={{ color: "#8c96a6", fontSize: 11, fontFamily: "monospace" }}>
                          {wid} · {vTitle}
                        </div>
                      </div>
                      <button
                        type="button"
                        data-testid={`layout-drawer-revise-widget-${wid}`}
                        onClick={() => {
                          setActionFeedback(null);
                          setActiveRevisionTarget({ view, widget });
                        }}
                        style={{
                          background: "#12161f",
                          border: "1px solid #e8b750",
                          borderRadius: 4,
                          color: "#e8b750",
                          cursor: "pointer",
                          fontSize: 11,
                          fontWeight: 600,
                          padding: "4px 8px",
                          whiteSpace: "nowrap",
                        }}
                      >
                        {t("agora.drawers.layout.reviseThisWidget")}
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}

          {workspace && activeRevisionTarget ? (
            <WorkspaceWidgetRevisionDrawer
              open={true}
              workspace={workspace}
              currentEtag={workspaceEtag}
              view={activeRevisionTarget.view}
              widget={activeRevisionTarget.widget}
              onClose={() => setActiveRevisionTarget(null)}
              onRevisionAccepted={(result) => {
                setWorkspace(result.workspace);
                setWorkspaceEtag(result.etag);
                setActiveRevisionTarget(null);
              }}
            />
          ) : null}
        </div>
      )}
    </DrawerContainer>
  );
}

// ─── 6. Personalization Global Drawer (個人化紀錄: workspace versions + what servant learned) ───

export interface PersonalizationGlobalDrawerProps {
  onClose: () => void;
  isNarrowViewport: boolean;
  strategyId: string | null;
  servantPersonaId: string | null;
  servantDisplayName: string;
  defaultSubjectRef: string;
}

export function PersonalizationGlobalDrawer({
  onClose,
  isNarrowViewport,
  strategyId,
  servantPersonaId,
  servantDisplayName,
  defaultSubjectRef,
}: PersonalizationGlobalDrawerProps): JSX.Element {
  const { t } = useTranslation();
  const [versions, setVersions] = useState<TradingRoomDashboardVersion[]>([]);
  const [versionsLoading, setVersionsLoading] = useState<boolean>(true);
  const [versionsError, setVersionsError] = useState<string | null>(null);

  const [changeLog, setChangeLog] = useState<ChangeLog | null>(null);
  const [learnedLoading, setLearnedLoading] = useState<boolean>(false);
  const [learnedError, setLearnedError] = useState<string | null>(null);

  const [habitsData, setHabitsData] = useState<ServantHabitsResponse | null>(null);
  const [habitsLoading, setHabitsLoading] = useState<boolean>(false);
  const [habitsError, setHabitsError] = useState<string | null>(null);
  const [habitFeatureKey, setHabitFeatureKey] = useState<string>("holding_horizon");
  const [habitStatementInput, setHabitStatementInput] = useState<string>("");
  const [habitSubmitting, setHabitSubmitting] = useState<boolean>(false);
  const [habitSavedReceiptId, setHabitSavedReceiptId] = useState<string | null>(null);

  const loadPersonalization = useCallback(async () => {
    setVersionsLoading(true);
    setVersionsError(null);
    try {
      let targetStrategyId = strategyId;
      let targetStrategyVersion = "v1";
      if (!targetStrategyId) {
        const room = await getTradingRoom();
        const first = room.strategies[0];
        if (first) {
          targetStrategyId = first.strategy_id;
          targetStrategyVersion =
            first.strategy_spec_registry_id ||
            ((first as unknown as Record<string, unknown>).version_id as string | undefined) ||
            "v1";
        }
      }
      if (!targetStrategyId) {
        setVersions([]);
      } else {
        const wsMeta = await getTradingRoomWorkspaceByStrategyWithMeta(
          targetStrategyId,
          targetStrategyVersion,
        );
        const versionList = await listTradingRoomWorkspaceVersions(
          workspaceIdOf(wsMeta.workspace),
        );
        setVersions(versionList);
      }
    } catch (err) {
      setVersionsError(err instanceof Error ? err.message : "workspace_versions_unavailable");
      setVersions([]);
    } finally {
      setVersionsLoading(false);
    }

    if (servantPersonaId) {
      setLearnedLoading(true);
      setLearnedError(null);
      try {
        const logRes = await getChangeLog(servantPersonaId);
        if (logRes.state === "ok") {
          setChangeLog(logRes.data);
        } else {
          setChangeLog(null);
          setLearnedError(logRes.reason);
        }
      } catch (err) {
        setChangeLog(null);
        setLearnedError(err instanceof Error ? err.message : "change_log_unavailable");
      } finally {
        setLearnedLoading(false);
      }
    } else {
      setChangeLog(null);
      setLearnedError(null);
    }

    const getHabitsFn = safeResolveFn(() => getServantHabits);
    if (getHabitsFn) {
      setHabitsLoading(true);
      setHabitsError(null);
      try {
        const habitsRes = await getHabitsFn();
        const resolvedProfile = habitsRes?.habit_profile ?? habitsRes?.profile;
        if (habitsRes && resolvedProfile && Array.isArray(resolvedProfile.features)) {
          setHabitsData({
            ...habitsRes,
            profile: resolvedProfile,
            habit_profile: resolvedProfile,
            interpretations:
              habitsRes.servant_interpretations ?? habitsRes.interpretations ?? [],
            servant_interpretations:
              habitsRes.servant_interpretations ?? habitsRes.interpretations ?? [],
          });
          if (resolvedProfile.features[0]?.key) {
            setHabitFeatureKey((prev) => prev || resolvedProfile.features[0].key);
          }
        } else {
          setHabitsData(null);
        }
      } catch (err) {
        setHabitsData(null);
        setHabitsError(err instanceof Error ? err.message : "habits_unavailable");
      } finally {
        setHabitsLoading(false);
      }
    }
  }, [strategyId, servantPersonaId]);

  useEffect(() => {
    void loadPersonalization();
  }, [loadPersonalization]);

  const entries = Array.isArray(changeLog?.entries) ? changeLog.entries : [];

  const handleHabitCorrection = async (
    action: "reject" | "replace" | "add",
    options?: {
      interpretationId?: string;
      featureKey?: string;
      statementOverride?: string;
    },
  ) => {
    if (habitSubmitting) return;
    const patchHabitsFn = safeResolveFn(() => patchServantHabits);
    if (!patchHabitsFn) {
      setHabitsError("habit_service_unavailable");
      return;
    }
    const effectiveStatement = (options?.statementOverride ?? habitStatementInput).trim();
    if ((action === "add" || action === "replace") && !effectiveStatement) return;
    setHabitSubmitting(true);
    setHabitsError(null);
    try {
      const updated = await patchHabitsFn({
        action,
        interpretation_id: options?.interpretationId,
        feature_key: options?.featureKey ?? habitFeatureKey,
        statement:
          action === "add" || action === "replace" ? effectiveStatement : undefined,
      });
      const resolvedProfile = updated?.habit_profile ?? updated?.profile;
      if (updated && resolvedProfile) {
        setHabitsData({
          ...updated,
          profile: resolvedProfile,
          habit_profile: resolvedProfile,
          interpretations:
            updated.servant_interpretations ?? updated.interpretations ?? [],
          servant_interpretations:
            updated.servant_interpretations ?? updated.interpretations ?? [],
        });
      }
      if (action === "add" || action === "replace") {
        setHabitStatementInput("");
      }
      const teObj = (updated?.training_example ??
        updated?.correction?.training_example ??
        null) as { id?: string } | null;
      const receiptId =
        teObj?.id ??
        updated?.correction_receipt?.correction_id ??
        "habit-updated";
      setHabitSavedReceiptId(String(receiptId));
    } catch (err) {
      setHabitsError(err instanceof Error ? err.message : "habit_patch_failed");
    } finally {
      setHabitSubmitting(false);
    }
  };

  return (
    <DrawerContainer
      testId="trading-desk-personalization-drawer"
      title={t("agora.drawers.personalization.title")}
      description={t("agora.drawers.personalization.description")}
      onClose={onClose}
      isNarrowViewport={isNarrowViewport}
    >
      <div style={{ display: "flex", justifyContent: "flex-end" }}>
        <button
          type="button"
          data-testid="personalization-drawer-refresh"
          onClick={() => {
            void loadPersonalization();
          }}
          style={{
            background: "#171b22",
            border: "1px solid #2a2e38",
            borderRadius: 6,
            color: "#c5cad2",
            cursor: "pointer",
            fontSize: 11,
            padding: "4px 8px",
          }}
        >
          {t("agora.drawers.personalization.refresh")}
        </button>
      </div>

      <section
        data-testid="personalization-workspace-versions-section"
        style={{
          background: "#171b22",
          border: "1px solid #2a2e38",
          borderRadius: 8,
          padding: 12,
          display: "flex",
          flexDirection: "column",
          gap: 8,
        }}
      >
        <strong style={{ color: "#e8b750", fontSize: 13 }}>
          {t("agora.drawers.personalization.workspaceVersionsTitle")}
        </strong>
        {versionsLoading ? (
          <div data-testid="personalization-workspace-versions-loading" style={{ color: "#8c96a6", fontSize: 12 }}>
            {t("agora.drawers.personalization.workspaceVersionsLoading")}
          </div>
        ) : versionsError ? (
          <div
            data-testid="personalization-workspace-versions-error"
            role="status"
            style={{ color: "#f87171", fontSize: 12 }}
          >
            {t("agora.drawers.personalization.workspaceVersionsError", {
              reason: versionsError,
            })}
          </div>
        ) : versions.length === 0 ? (
          <div data-testid="personalization-workspace-versions-empty" style={{ color: "#8c96a6", fontSize: 12 }}>
            {t("agora.drawers.personalization.workspaceVersionsEmpty")}
          </div>
        ) : (
          <ul
            data-testid="personalization-workspace-versions-list"
            style={{
              listStyle: "none",
              margin: 0,
              padding: 0,
              display: "flex",
              flexDirection: "column",
              gap: 6,
            }}
          >
            {versions.map((ver) => {
              const vid = versionIdOf(ver);
              return (
                <li
                  key={vid}
                  data-testid={`personalization-workspace-version-${ver.dashboardVersion}`}
                  style={{
                    background: "#12161f",
                    border: "1px solid #2a2e38",
                    borderRadius: 6,
                    padding: "8px 10px",
                    fontSize: 12,
                  }}
                >
                  <div
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      color: "#e8b750",
                      fontSize: 11,
                      fontWeight: 700,
                    }}
                  >
                    <span>
                      {t("agora.drawers.personalization.versionBadge", {
                        version: ver.dashboardVersion,
                      })}
                    </span>
                    <span style={{ color: "#8c96a6", fontFamily: "monospace" }}>
                      {vid}
                    </span>
                  </div>
                  <div style={{ color: "#f0ece4", marginTop: 4 }}>{ver.changeSummary}</div>
                  <div style={{ color: "#8c96a6", fontSize: 11, marginTop: 4 }}>
                    {t("agora.drawers.personalization.generatedByLabel", {
                      source: ver.generatedBy,
                    })}{" "}
                    ·{" "}
                    {t("agora.drawers.personalization.createdAtLabel", {
                      time: ver.createdAt,
                    })}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <section
        data-testid="personalization-servant-learned-section"
        style={{
          background: "#171b22",
          border: "1px solid #2a2e38",
          borderRadius: 8,
          padding: 12,
          display: "flex",
          flexDirection: "column",
          gap: 8,
        }}
      >
        <strong style={{ color: "#e8b750", fontSize: 13 }}>
          {t("agora.drawers.personalization.servantLearnedTitle")}
        </strong>
        {learnedLoading ? (
          <div data-testid="personalization-servant-learned-loading" style={{ color: "#8c96a6", fontSize: 12 }}>
            {t("agora.drawers.personalization.servantLearnedLoading")}
          </div>
        ) : learnedError ? (
          <div
            data-testid="personalization-servant-learned-error"
            role="status"
            style={{ color: "#f87171", fontSize: 12 }}
          >
            {t("agora.drawers.personalization.servantLearnedError", {
              reason: learnedError,
            })}
          </div>
        ) : (
          <>
            <div style={{ color: "#8c96a6", fontSize: 11, fontFamily: "monospace" }}>
              {changeLog?.active_version !== undefined && changeLog?.active_version !== null
                ? t("agora.drawers.personalization.activeVersionLine", {
                    version: String(changeLog.active_version),
                  })
                : t("agora.drawers.personalization.activeVersionNone")}
            </div>
            {entries.length === 0 ? (
              <div data-testid="personalization-servant-learned-empty" style={{ color: "#8c96a6", fontSize: 12 }}>
                {t("agora.drawers.personalization.servantLearnedEmpty")}
              </div>
            ) : (
              <ul
                data-testid="personalization-servant-learned-list"
                style={{
                  listStyle: "none",
                  margin: 0,
                  padding: 0,
                  display: "flex",
                  flexDirection: "column",
                  gap: 6,
                }}
              >
                {entries.map((entry, idx) => {
                  const pid = String(entry.patch_id ?? `patch-${idx}`);
                  return (
                    <li
                      key={pid}
                      data-testid={`personalization-servant-learned-item-${pid}`}
                      style={{
                        background: "#12161f",
                        border: "1px solid #2a2e38",
                        borderRadius: 6,
                        padding: "8px 10px",
                        fontSize: 12,
                      }}
                    >
                      <div style={{ color: "#f0ece4", fontWeight: 600 }}>
                        {t("agora.drawers.personalization.patchEntryTitle", {
                          patchId: pid,
                          version: String(entry.version ?? "1"),
                        })}
                      </div>
                      <div style={{ color: "#8c96a6", fontSize: 11, marginTop: 2 }}>
                        {t("agora.drawers.personalization.evidenceRefsLine", {
                          refs:
                            Array.isArray(entry.evidence_refs) && entry.evidence_refs.length > 0
                              ? entry.evidence_refs.join(", ")
                              : "—",
                        })}
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </>
        )}
      </section>

      <section
        data-testid="personalization-servant-habits-section"
        style={{
          background: "#171b22",
          border: "1px solid #2a2e38",
          borderRadius: 8,
          padding: 12,
          display: "flex",
          flexDirection: "column",
          gap: 10,
        }}
      >
        <div>
          <strong style={{ color: "#e8b750", fontSize: 13 }}>
            {t("agora.drawers.personalization.habitsTitle")}
          </strong>
          <div style={{ color: "#8c96a6", fontSize: 11, marginTop: 2, lineHeight: 1.45 }}>
            {t("agora.drawers.personalization.habitsSubtitle")}
          </div>
        </div>

        {habitsLoading ? (
          <div data-testid="personalization-habits-loading" style={{ color: "#8c96a6", fontSize: 12 }}>
            {t("agora.drawers.personalization.habitsLoading")}
          </div>
        ) : habitsError ? (
          <div
            data-testid="personalization-habits-error"
            role="status"
            style={{ color: "#f87171", fontSize: 12 }}
          >
            {t("agora.drawers.personalization.habitsError", { reason: habitsError })}
          </div>
        ) : habitsData && (habitsData.habit_profile ?? habitsData.profile) ? (
          (() => {
            const habitProfile = (habitsData.habit_profile ?? habitsData.profile)!;
            const habitInterpretations =
              habitsData.servant_interpretations ?? habitsData.interpretations ?? [];
            return (
              <>
                <div
                  data-testid="personalization-habits-window"
                  style={{ color: "#8c96a6", fontSize: 11, fontFamily: "monospace" }}
                >
                  {t("agora.drawers.personalization.habitsWindowLine", {
                    window: habitProfile.window ?? "90d",
                    minSample: habitProfile.min_sample,
                    asOf: habitProfile.as_of ?? habitProfile.computed_at,
                  })}
                </div>

                <ul
                  data-testid="servant-habits-features-list"
                  style={{
                    listStyle: "none",
                    margin: 0,
                    padding: 0,
                    display: "flex",
                    flexDirection: "column",
                    gap: 6,
                  }}
                >
                  {habitProfile.features.map((feat) => {
                    const isInsufficient =
                      feat.status === "insufficient_sample" || feat.shown === false;
                    const formattedValue = isInsufficient
                      ? t("agora.drawers.personalization.habitsInsufficient")
                      : typeof feat.value === "number"
                        ? `${feat.value}${feat.unit ? ` ${feat.unit}` : ""}`
                        : typeof feat.value === "object" && feat.value !== null
                          ? JSON.stringify(feat.value)
                          : String(
                              feat.value ??
                                t("agora.drawers.personalization.habitsInsufficient"),
                            );
                    return (
                      <li
                        key={feat.key}
                        data-testid={`servant-habit-feature-${feat.key}`}
                        style={{
                          background: "#12161f",
                          border: "1px solid #2a2e38",
                          borderRadius: 6,
                          padding: "6px 10px",
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "space-between",
                          gap: 8,
                          fontSize: 12,
                        }}
                      >
                        <div>
                          <div style={{ color: "#f0ece4", fontWeight: 600 }}>
                            {feat.label_zh_tw ?? feat.label}
                          </div>
                          <div
                            style={{
                              color: isInsufficient ? "#8c96a6" : "#43cf94",
                              fontSize: 11,
                            }}
                          >
                            {formattedValue}
                          </div>
                        </div>
                        <span
                          style={{
                            background: "#171b22",
                            border: "1px solid #2a2e38",
                            borderRadius: 4,
                            color: "#c5cad2",
                            fontFamily: "monospace",
                            fontSize: 10,
                            padding: "2px 6px",
                            whiteSpace: "nowrap",
                          }}
                        >
                          {t("agora.drawers.personalization.habitsSampleBadge", {
                            sample: feat.sample_size,
                            minSample: feat.min_sample,
                          })}
                        </span>
                      </li>
                    );
                  })}
                </ul>

                <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                  <div style={{ color: "#e8b750", fontSize: 12, fontWeight: 600 }}>
                    {t("agora.drawers.personalization.habitsInterpretationsTitle")}
                  </div>
                  {habitInterpretations.length === 0 ? (
                    <div
                      data-testid="servant-habits-interpretations-empty"
                      style={{ color: "#8c96a6", fontSize: 11 }}
                    >
                      {t("agora.drawers.personalization.habitsInterpretationsEmpty")}
                    </div>
                  ) : (
                    <ul
                      data-testid="servant-habits-interpretations-list"
                      style={{
                        listStyle: "none",
                        margin: 0,
                        padding: 0,
                        display: "flex",
                        flexDirection: "column",
                        gap: 6,
                      }}
                    >
                      {habitInterpretations.map((interp) => {
                        const statusText =
                          interp.status === "rejected"
                            ? t("agora.drawers.personalization.habitsStatusRejected")
                            : interp.status === "replaced"
                              ? t("agora.drawers.personalization.habitsStatusReplaced")
                              : t("agora.drawers.personalization.habitsStatusActive");
                        return (
                          <li
                            key={interp.interpretation_id}
                            data-testid={`servant-habit-interpretation-${interp.interpretation_id}`}
                            style={{
                              background: "#12161f",
                              border: "1px solid #2a2e38",
                              borderRadius: 6,
                              padding: "8px 10px",
                              display: "flex",
                              flexDirection: "column",
                              gap: 6,
                              fontSize: 12,
                            }}
                          >
                            <div
                              style={{
                                display: "flex",
                                justifyContent: "space-between",
                                alignItems: "center",
                                gap: 6,
                              }}
                            >
                              <span
                                style={{
                                  color: "#8c96a6",
                                  fontFamily: "monospace",
                                  fontSize: 10,
                                }}
                              >
                                {interp.feature_key} · {interp.visibility ?? "persona_private"}
                              </span>
                              <span
                                data-testid={`servant-habit-status-${interp.interpretation_id}`}
                                style={{
                                  color:
                                    interp.status === "rejected"
                                      ? "#f87171"
                                      : interp.status === "replaced"
                                        ? "#38bdf8"
                                        : "#43cf94",
                                  fontSize: 10,
                                  fontWeight: 700,
                                }}
                              >
                                {statusText}
                              </span>
                            </div>
                            <div style={{ color: "#f0ece4", lineHeight: 1.45 }}>
                              {interp.statement}
                            </div>
                            {interp.status === "active" ? (
                              <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                                <button
                                  type="button"
                                  data-testid={`servant-habit-reject-${interp.interpretation_id}`}
                                  disabled={habitSubmitting}
                                  onClick={() => {
                                    void handleHabitCorrection("reject", {
                                      interpretationId: interp.interpretation_id,
                                      featureKey: interp.feature_key,
                                    });
                                  }}
                                  style={{
                                    background: "#231418",
                                    border: "1px solid #5c2b33",
                                    borderRadius: 4,
                                    color: "#f87171",
                                    cursor: habitSubmitting ? "wait" : "pointer",
                                    fontSize: 11,
                                    padding: "3px 8px",
                                  }}
                                >
                                  {t("agora.drawers.personalization.habitsRejectBtn")}
                                </button>
                                <button
                                  type="button"
                                  data-testid={`servant-habit-replace-${interp.interpretation_id}`}
                                  disabled={habitSubmitting || !habitStatementInput.trim()}
                                  onClick={() => {
                                    void handleHabitCorrection("replace", {
                                      interpretationId: interp.interpretation_id,
                                      featureKey: interp.feature_key,
                                    });
                                  }}
                                  style={{
                                    background: "#171b22",
                                    border: "1px solid #e8b750",
                                    borderRadius: 4,
                                    color: "#e8b750",
                                    cursor:
                                      habitSubmitting || !habitStatementInput.trim()
                                        ? "not-allowed"
                                        : "pointer",
                                    fontSize: 11,
                                    padding: "3px 8px",
                                  }}
                                >
                                  {t("agora.drawers.personalization.habitsReplaceBtn")}
                                </button>
                              </div>
                            ) : null}
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </div>

                <form
                  data-testid="servant-habit-correction-form"
                  onSubmit={(e) => {
                    e.preventDefault();
                    void handleHabitCorrection("add");
                  }}
                  style={{
                    background: "#12161f",
                    border: "1px solid #2a2e38",
                    borderRadius: 6,
                    padding: 10,
                    display: "flex",
                    flexDirection: "column",
                    gap: 6,
                  }}
                >
                  <div style={{ color: "#e8b750", fontSize: 11, fontWeight: 700 }}>
                    {t("agora.drawers.personalization.habitsAddTitle")}
                  </div>
                  <select
                    data-testid="servant-habit-feature-select"
                    value={habitFeatureKey}
                    onChange={(e) => setHabitFeatureKey(e.target.value)}
                    style={{
                      background: "#171b22",
                      border: "1px solid #2a2e38",
                      borderRadius: 4,
                      color: "#f0ece4",
                      fontSize: 11,
                      padding: "4px 8px",
                    }}
                  >
                    {habitProfile.features.map((feat) => (
                      <option key={feat.key} value={feat.key}>
                        {feat.label_zh_tw ?? feat.label} ({feat.key})
                      </option>
                    ))}
                  </select>
                  <input
                    type="text"
                    data-testid="servant-habit-statement-input"
                    value={habitStatementInput}
                    onChange={(e) => setHabitStatementInput(e.target.value)}
                    placeholder={t("agora.drawers.personalization.habitsInputPlaceholder")}
                    style={{
                      background: "#171b22",
                      border: "1px solid #2a2e38",
                      borderRadius: 4,
                      color: "#f0ece4",
                      fontSize: 12,
                      padding: "5px 8px",
                    }}
                  />
                  <button
                    type="submit"
                    data-testid="servant-habit-submit-btn"
                    disabled={habitSubmitting || !habitStatementInput.trim()}
                    style={{
                      background: "#e8b750",
                      border: "1px solid #e8b750",
                      borderRadius: 4,
                      color: "#111417",
                      cursor:
                        habitSubmitting || !habitStatementInput.trim()
                          ? "not-allowed"
                          : "pointer",
                      fontSize: 12,
                      fontWeight: 700,
                      padding: "5px 10px",
                    }}
                  >
                    {habitSubmitting
                      ? t("agora.drawers.personalization.habitsSubmitting")
                      : t("agora.drawers.personalization.habitsAddSubmit")}
                  </button>
                  {habitSavedReceiptId ? (
                    <div
                      data-testid="servant-habit-correction-saved"
                      style={{ color: "#43cf94", fontSize: 11 }}
                    >
                      {t("agora.drawers.personalization.habitsCorrectionSaved", {
                        id: habitSavedReceiptId,
                      })}
                    </div>
                  ) : null}
                </form>
              </>
            );
          })()
        ) : null}
      </section>

      <ServantCorrectionSection
        servantPersonaId={servantPersonaId}
        servantDisplayName={servantDisplayName}
        defaultSubjectRef={defaultSubjectRef}
      />
    </DrawerContainer>
  );
}

// ─── 7. Widget & Workspace Template Library Global Drawer ───────────────────

export interface LibraryGlobalDrawerProps {
  onClose: () => void;
  isNarrowViewport: boolean;
  isTradingRoom: boolean;
  strategyId: string | null;
}

export function LibraryGlobalDrawer({
  onClose,
  isNarrowViewport,
  isTradingRoom,
  strategyId,
}: LibraryGlobalDrawerProps): JSX.Element {
  const { i18n } = useTranslation();
  const [workspace, setWorkspace] = useState<TradingRoomWorkspace | null>(null);
  const [workspaceEtag, setWorkspaceEtag] = useState<string | null>(null);

  const loadActiveWorkspace = useCallback(async () => {
    if (!isTradingRoom) {
      setWorkspace(null);
      setWorkspaceEtag(null);
      return;
    }
    try {
      let targetStrategyId = strategyId;
      let targetStrategyVersion = "v1";
      if (!targetStrategyId) {
        const roomFn = safeResolveFn(() => getTradingRoom);
        if (roomFn) {
          const room = await roomFn();
          const first = room?.strategies?.[0];
          if (first) {
            targetStrategyId = first.strategy_id;
            targetStrategyVersion =
              first.strategy_spec_registry_id ||
              ((first as unknown as Record<string, unknown>).version_id as string | undefined) ||
              "v1";
          }
        }
      }
      if (!targetStrategyId) {
        setWorkspace(null);
        setWorkspaceEtag(null);
        return;
      }
      const getWsFn = safeResolveFn(() => getTradingRoomWorkspaceByStrategyWithMeta);
      if (!getWsFn) return;
      const meta = await getWsFn(targetStrategyId, targetStrategyVersion);
      setWorkspace(meta.workspace);
      setWorkspaceEtag(meta.etag);
    } catch {
      setWorkspace(null);
      setWorkspaceEtag(null);
    }
  }, [isTradingRoom, strategyId]);

  useEffect(() => {
    void loadActiveWorkspace();
  }, [loadActiveWorkspace]);

  function handleApplied(result: LibraryWorkspaceApplyResult) {
    setWorkspace(result.workspace);
    setWorkspaceEtag(result.etag);
    if (typeof window !== "undefined") {
      window.dispatchEvent(
        new CustomEvent<LibraryWorkspaceApplyResult>("agora:workspace-library-applied", {
          detail: result,
        }),
      );
    }
  }

  return (
    <DrawerContainer
      description={libraryCopy(i18n.language, "drawerSubtitle")}
      isNarrowViewport={isNarrowViewport}
      onClose={onClose}
      testId="trading-desk-library-drawer"
      title={libraryCopy(i18n.language, "drawerTitle")}
    >
      <LibraryBrowserPanel
        onRefreshWorkspace={loadActiveWorkspace}
        onWorkspaceApplied={handleApplied}
        workspace={workspace}
        workspaceEtag={workspaceEtag}
      />
    </DrawerContainer>
  );
}

// ─── Shared Global Drawer Shell ─────────────────────────────────────────────

interface DrawerContainerProps {
  testId: string;
  title: string;
  description: string;
  onClose: () => void;
  isNarrowViewport: boolean;
  children: React.ReactNode;
}

function DrawerContainer({
  testId,
  title,
  description,
  onClose,
  isNarrowViewport,
  children,
}: DrawerContainerProps): JSX.Element {
  const { t } = useTranslation();

  return (
    <aside
      aria-label={title}
      aria-modal={isNarrowViewport ? true : undefined}
      role={isNarrowViewport ? "dialog" : undefined}
      data-testid={testId}
      style={
        isNarrowViewport
          ? {
              position: "fixed",
              top: 52,
              right: 0,
              bottom: 0,
              width: "100%",
              maxWidth: "100vw",
              zIndex: 60,
              borderLeft: "1px solid #2a2e38",
              background: "#12161f",
              padding: 16,
              overflowY: "auto",
              boxSizing: "border-box",
              display: "flex",
              flexDirection: "column",
              gap: 12,
            }
          : {
              width: 440,
              maxWidth: "45vw",
              borderLeft: "1px solid #2a2e38",
              background: "#12161f",
              padding: 16,
              overflowY: "auto",
              flexShrink: 0,
              display: "flex",
              flexDirection: "column",
              gap: 12,
            }
      }
    >
      <div
        style={{
          display: "flex",
          alignItems: "flex-start",
          justifyContent: "space-between",
          gap: 8,
          borderBottom: "1px solid #2a2e38",
          paddingBottom: 10,
        }}
      >
        <div>
          <strong style={{ color: "#f0ece4", fontSize: 15 }}>{title}</strong>
          <div style={{ color: "#8c96a6", fontSize: 12, marginTop: 4, lineHeight: 1.45 }}>
            {description}
          </div>
        </div>
        <button
          type="button"
          data-testid={`${testId}-close`}
          onClick={onClose}
          style={{
            background: "#171b22",
            border: "1px solid #2a2e38",
            borderRadius: 6,
            color: "#c5cad2",
            cursor: "pointer",
            fontSize: 12,
            padding: "4px 10px",
            whiteSpace: "nowrap",
          }}
        >
          {t("agora.drawers.toolbar.closeDrawer")}
        </button>
      </div>
      {children}
    </aside>
  );
}
