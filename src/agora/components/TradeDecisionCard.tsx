/**
 * TradeDecisionCard — standalone card for a single TradingDecisionEvent.
 *
 * Shows all D2 required fields: event kind, subject, trigger, confidence,
 * probability, EV breakdown, rationale, risk notes, evidence refs,
 * invalidation state, suggested action/size, position snapshot,
 * and trader decision buttons (approve/reject/defer/modify).
 *
 * Approve/modify creates a TradingIntent via AG-BE-TR-002; no order is placed.
 * Confidence and probability are displayed as distinct fields per D2 spec.
 */

import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import {
  decideOnEvent,
  type TradingDecisionEvent,
  type DecisionChoice,
  type DecisionBody,
} from "@/lib/bff-v1/agora/tradingRoom";
import { interaction } from "@/lib/bff-v1/agora/interaction";
import { useAgoraWriteAccess, type AgoraWriteAccess } from "@/agora/useAgoraWriteAccess";

import {
  getTradingIntent,
  isPaperHandoffAction,
  submitTradingIntentHandoff,
  tradingIntentProgress,
  withdrawTradingIntent,
  type IntentStage,
  type PaperHandoffActionProposal,
  type TradingIntentDetail,
} from "@/lib/bff-v1/agora/tradingIntents";

function newUUID(): string {
  return crypto.randomUUID();
}

// ── Constants ─────────────────────────────────────────────────────────────────

const EVENT_KIND_COLOR: Record<string, { bg: string; text: string; border: string }> = {
  entry: { bg: "rgba(21, 128, 61, 0.15)", text: "#4ade80", border: "#22c55e" },
  add: { bg: "rgba(29, 78, 216, 0.15)", text: "#60a5fa", border: "#3b82f6" },
  reduce: { bg: "rgba(161, 98, 7, 0.15)", text: "#fbbf24", border: "#f59e0b" },
  exit: { bg: "rgba(185, 28, 28, 0.15)", text: "#f87171", border: "#ef4444" },
  review: { bg: "rgba(126, 34, 206, 0.15)", text: "#c084fc", border: "#a855f7" },
};

const SEVERITY_COLOR: Record<string, { bg: string; text: string }> = {
  info: { bg: "rgba(3, 105, 161, 0.15)", text: "#38bdf8" },
  watch: { bg: "rgba(161, 98, 7, 0.15)", text: "#fbbf24" },
  warning: { bg: "rgba(194, 65, 12, 0.15)", text: "#fb923c" },
  high: { bg: "rgba(220, 38, 38, 0.15)", text: "#f87171" },
  critical: { bg: "rgba(153, 27, 27, 0.25)", text: "#f87171" },
};

const INVALIDATION_COLOR: Record<string, string> = {
  valid: "#4ade80",
  watch: "#fbbf24",
  invalidated: "#ff6b6b",
};

// ── Sub-components ────────────────────────────────────────────────────────────

interface SectionHeadingProps {
  label: string;
}

function SectionHeading({ label }: SectionHeadingProps): JSX.Element {
  return (
    <div
      style={{
        fontSize: 11,
        fontWeight: 600,
        color: "#64748b",
        textTransform: "uppercase",
        letterSpacing: "0.04em",
        marginBottom: 4,
      }}
    >
      {label}
    </div>
  );
}

// ── TradeDecisionCard ─────────────────────────────────────────────────────────

type DecisionCallState = "idle" | "loading" | "success" | "error";

export interface TradeDecisionCardProps {
  event: TradingDecisionEvent;
  /**
   * ETag from the GET that loaded this event — forwarded as If-Match to decideOnEvent.
   * Required by AG-BE-TR-002; the route rejects writes that omit If-Match.
   */
  etag?: string;
  /** Called after a successful trader decision. */
  onDecisionRecorded?: (choice: DecisionChoice, eventId: string) => void;
}

export function TradeDecisionCard(props: TradeDecisionCardProps): JSX.Element {
  return <DecisionCardBody key={props.event.decision_event_id} {...props} etag={props.event.etag ?? props.etag} />;
}

function DecisionCardBody({
  event,
  etag,
  onDecisionRecorded,
}: TradeDecisionCardProps): JSX.Element {
  const navigate = useNavigate();
  const { t } = useTranslation();
  const writeAccess = useAgoraWriteAccess();
  const [callState, setCallState] = useState<DecisionCallState>("idle");
  const [callError, setCallError] = useState<string | null>(null);
  const [decidedChoice, setDecidedChoice] = useState<DecisionChoice | null>(null);

  const [intentRef, setIntentRef] = useState(event.intent_ref);

  // Consultation states
  const [showConsultPanel, setShowConsultPanel] = useState(false);
  const [consultQuery, setConsultQuery] = useState("");
  const [consultLoading, setConsultLoading] = useState(false);
  const [consultError, setConsultError] = useState<string | null>(null);

  // Modify linkage states
  const [showModifyLinkage, setShowModifyLinkage] = useState(false);
  const [modifyProposalId, setModifyProposalId] = useState("");
  const [modifyProposalRevision, setModifyProposalRevision] = useState("1");
  const [modifyWorkshopId, setModifyWorkshopId] = useState("");
  const [modifyRationale, setModifyRationale] = useState("");

  const kindStyle = EVENT_KIND_COLOR[event.event_kind] ?? {
    bg: "#f8fafc",
    text: "#475569",
    border: "#e2e8f0",
  };

  const canDecide =
    writeAccess.writeAllowed && !writeAccess.loading && !!etag && !intentRef && !event.intent_ref &&
    callState !== "loading" &&
    callState !== "success" &&
    (event.state === "pending_review" ||
      event.state === "triggered" ||
      event.state === "approaching");

  async function handleDecide(choice: DecisionChoice, details: Omit<DecisionBody, "decision"> = {}) {
    if (!canDecide) return;
    setCallState("loading");
    setCallError(null);
    try {
      const receipt = await decideOnEvent(
        event.decision_event_id,
        { decision: choice, ...details },
        {
          ifMatch: etag,
          idempotencyKey: newUUID(),
          requestId: newUUID(),
        },
      );
      setIntentRef(receipt.intent_ref);
      setShowModifyLinkage(false);
      setDecidedChoice(choice);
      setCallState("success");
      onDecisionRecorded?.(choice, event.decision_event_id);
    } catch (err) {
      setCallError(err instanceof Error ? err.message : t("agora.tradingRoom.decisionCard.decisionFailed"));
      setCallState("error");
    }
  }

  const ev = event;
  const invalidationColor =
    INVALIDATION_COLOR[ev.invalidation.current_state] ?? "#64748b";

  return (
    <div
      data-testid={`trade-decision-card-${ev.decision_event_id}`}
      style={{
        border: `1px solid ${kindStyle.border}`,
        borderRadius: 8,
        background: "#171b22",
        display: "flex",
        flexDirection: "column",
        gap: 0,
        overflow: "hidden",
      }}
    >
      {/* Header row */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: 8,
          padding: "10px 14px",
          background: kindStyle.bg,
          borderBottom: `1px solid ${kindStyle.border}`,
        }}
      >
        <span
          data-testid={`trade-decision-card-kind-${ev.decision_event_id}`}
          style={{
            fontSize: 11,
            fontWeight: 700,
            color: kindStyle.text,
            padding: "2px 8px",
            borderRadius: 4,
            border: `1px solid ${kindStyle.border}`,
            background: "#171b22",
            textTransform: "uppercase",
          }}
        >
          {t(`agora.tradingRoom.decisionCard.kinds.${ev.event_kind}`, { defaultValue: ev.event_kind })}
        </span>

        <span
          style={{ fontWeight: 700, fontSize: 15, color: "#f0ece4" }}
          data-testid={`trade-decision-card-symbol-${ev.decision_event_id}`}
        >
          {ev.subject.symbol}
        </span>

        {ev.subject.asset_class && (
          <span style={{ fontSize: 12, color: "#8c96a6" }}>
            {ev.subject.asset_class}
          </span>
        )}

        {ev.subject.venue && (
          <span style={{ fontSize: 12, color: "#8c96a6" }}>{ev.subject.venue}</span>
        )}

        <div style={{ flex: 1 }} />

        <span
          data-testid={`trade-decision-card-state-${ev.decision_event_id}`}
          style={{ fontSize: 12, color: "#8c96a6" }}
        >
          {t(`agora.tradingRoom.decisionCard.states.${ev.state}`, { defaultValue: ev.state })}
        </span>
      </div>

      {/* Body */}
      <div style={{ padding: "12px 14px", display: "flex", flexDirection: "column", gap: 12 }}>

        {/* Trigger */}
        {ev.trigger && (
          <div data-testid={`trade-decision-card-trigger-${ev.decision_event_id}`}>
            <SectionHeading label={t("agora.tradingRoom.decisionCard.trigger")} />
            <div style={{ fontSize: 13, color: "#f0ece4" }}>
              {ev.trigger.summary}
              {ev.trigger.distance_to_trigger != null && (
                <span style={{ marginLeft: 8, color: "#8c96a6", fontSize: 12 }}>
                  {t("agora.tradingRoom.decisionCard.distance", { value: ev.trigger.distance_to_trigger.toFixed(4) })}
                </span>
              )}
            </div>
          </div>
        )}

        {/* Signal Quality: Confidence (≠ Probability) */}
        <div
          data-testid="detail-confidence"
          style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}
        >
          <div data-testid={`trade-decision-card-confidence-${ev.decision_event_id}`}>
            <SectionHeading label={t("agora.tradingRoom.decisionCard.confidence")} />
            <div style={{ fontSize: 13, color: "#f0ece4" }}>
              <strong>{(ev.confidence.value * 100).toFixed(0)}%</strong>
              <span style={{ fontSize: 12, color: "#8c96a6", marginLeft: 6 }}>
                {ev.confidence.basis}
              </span>
            </div>
            <div
              data-testid="detail-calibration"
              style={{ fontSize: 12, color: "#8c96a6" }}
            >
              <div data-testid={`trade-decision-card-calibration-${ev.decision_event_id}`}>
                {t("agora.tradingRoom.decisionCard.calibration", { value: ev.confidence.calibration_state })}
              </div>
            </div>
            {ev.confidence.sample_size != null && (
              <div style={{ fontSize: 12, color: "#8c96a6" }}>
                n={ev.confidence.sample_size}
              </div>
            )}
          </div>

          {/* Probability (distinct from confidence per D4 spec) */}
          <div data-testid="detail-probability">
            <div data-testid={`trade-decision-card-probability-${ev.decision_event_id}`}>
              <SectionHeading label={t("agora.tradingRoom.decisionCard.probability")} />
              <div style={{ fontSize: 13, color: "#f0ece4" }}>
                <strong>{(ev.probability.value * 100).toFixed(0)}%</strong>
                {ev.probability.ci_lower != null && ev.probability.ci_upper != null && (
                  <span
                    data-testid="detail-probability-interval"
                    style={{ fontSize: 12, color: "#8c96a6", marginLeft: 6 }}
                  >
                    <span data-testid={`trade-decision-card-probability-ci-${ev.decision_event_id}`}>
                      [{(ev.probability.ci_lower * 100).toFixed(0)}%–{(ev.probability.ci_upper * 100).toFixed(0)}%]
                    </span>
                  </span>
                )}
              </div>
              <div style={{ fontSize: 12, color: "#8c96a6" }}>
                {ev.probability.target_outcome} · {ev.probability.horizon}
              </div>
            </div>
          </div>
        </div>

        {/* Expected Value — gross/cost/net/downside per D2 spec */}
        <div data-testid="detail-expected-value">
          <div data-testid={`trade-decision-card-ev-${ev.decision_event_id}`}>
            <SectionHeading label={t("agora.tradingRoom.decisionCard.expectedValue", { horizon: ev.expected_value.horizon, unit: ev.expected_value.unit })} />
            <div style={{ display: "flex", gap: 20, fontSize: 13, flexWrap: "wrap" }}>
              <div>
                <span style={{ color: "#8c96a6", fontSize: 12 }}>{t("agora.tradingRoom.decisionCard.gross")} </span>
                <span style={{ fontWeight: 500, color: "#f0ece4" }}>
                  {ev.expected_value.gross >= 0 ? "+" : ""}
                  {ev.expected_value.gross.toFixed(4)}
                </span>
              </div>
              <div>
                <span style={{ color: "#8c96a6", fontSize: 12 }}>{t("agora.tradingRoom.decisionCard.cost")} </span>
                <span style={{ fontWeight: 500, color: "#f0ece4" }}>
                  {ev.expected_value.cost.toFixed(4)}
                </span>
              </div>
              <div>
                <span style={{ color: "#8c96a6", fontSize: 12 }}>{t("agora.tradingRoom.decisionCard.net")} </span>
                <span
                  data-testid={`trade-decision-card-ev-net-${ev.decision_event_id}`}
                  style={{
                    fontWeight: 600,
                    color: ev.expected_value.net >= 0 ? "#4ade80" : "#ff6b6b",
                  }}
                >
                  {ev.expected_value.net >= 0 ? "+" : ""}
                  {ev.expected_value.net.toFixed(4)}
                </span>
              </div>
              <div>
                <span style={{ color: "#8c96a6", fontSize: 12 }}>{t("agora.tradingRoom.decisionCard.downside")} </span>
                <span style={{ fontWeight: 500, color: "#ff6b6b" }}>
                  {ev.expected_value.downside.toFixed(4)}
                </span>
              </div>
            </div>
          </div>
        </div>

        {/* Suggested Action */}
        <div data-testid="detail-suggested-action">
          <div data-testid={`trade-decision-card-suggested-${ev.decision_event_id}`}>
            <SectionHeading label={t("agora.tradingRoom.decisionCard.suggestedAction")} />
            <div style={{ display: "flex", alignItems: "center", gap: 12, fontSize: 13, color: "#f0ece4" }}>
              <span style={{ fontWeight: 600, textTransform: "capitalize" }}>
                {ev.suggested_action}
              </span>
              {ev.suggested_size && (
                <>
                  {ev.suggested_size.size_hint && (
                    <span style={{ color: "#8c96a6" }}>
                      {t("agora.tradingRoom.decisionCard.size", { value: ev.suggested_size.size_hint })}
                    </span>
                  )}
                  {ev.suggested_size.portfolio_pct != null && (
                    <span style={{ color: "#8c96a6" }}>
                      {t("agora.tradingRoom.decisionCard.portfolioPct", { value: (ev.suggested_size.portfolio_pct * 100).toFixed(1) })}
                    </span>
                  )}
                  <span style={{ fontSize: 11, color: "#8c96a6" }}>{t("agora.tradingRoom.decisionCard.nonBinding")}</span>
                </>
              )}
            </div>
          </div>
        </div>

        {/* Rationale */}
        {ev.rationale.length > 0 && (
          <div data-testid="detail-rationale">
            <div data-testid={`trade-decision-card-rationale-${ev.decision_event_id}`}>
            <SectionHeading label={t("agora.tradingRoom.decisionCard.rationale")} />
            <div style={{ display: "flex", flexDirection: "column", gap: 3 }}>
              {ev.rationale.map((r, i) => (
                <div key={i} style={{ display: "flex", gap: 8, fontSize: 13 }}>
                  <span
                    style={{
                      minWidth: 36,
                      fontSize: 12,
                      color: "#8c96a6",
                      paddingTop: 1,
                    }}
                  >
                    {(r.confidence * 100).toFixed(0)}%
                  </span>
                  <span style={{ color: "#c4ccda", lineHeight: 1.4 }}>{r.claim}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

        {/* Risk Notes */}
        {ev.risk_notes.length > 0 && (
          <div data-testid="detail-risk-notes">
            <div data-testid={`trade-decision-card-risk-notes-${ev.decision_event_id}`}>
              <SectionHeading label={t("agora.tradingRoom.decisionCard.riskNotes")} />
              <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                {ev.risk_notes.map((rn, i) => {
                  const color = SEVERITY_COLOR[rn.severity] ?? SEVERITY_COLOR.info;
                  return (
                    <div
                      key={i}
                      style={{
                        padding: "4px 10px",
                        borderRadius: 4,
                        background: color.bg,
                        fontSize: 12,
                        color: color.text,
                        border: `1px solid ${color.text}33`,
                      }}
                    >
                      <span style={{ fontWeight: 600 }}>[{rn.severity}]</span>{" "}
                      <span style={{ fontWeight: 500 }}>{rn.domain}:</span> {rn.summary}
                      {rn.mitigation && (
                        <span style={{ color: "#8c96a6", marginLeft: 4 }}> — {rn.mitigation}</span>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        )}

        {/* Evidence Refs */}
        {ev.evidence_refs.length > 0 && (
          <div data-testid="detail-evidence-refs">
            <div data-testid={`trade-decision-card-evidence-${ev.decision_event_id}`}>
              <SectionHeading label={t("agora.tradingRoom.decisionCard.evidence", { count: ev.evidence_refs.length })} />
              <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
                {ev.evidence_refs.map((ref, i) => (
                  <div key={i} style={{ fontSize: 12, color: "#c4ccda" }}>
                    <span style={{ color: "#8c96a6", fontWeight: 600 }}>{ref.ref_type.toUpperCase()}</span>{" "}
                    {ref.ref_id}
                    {ref.summary ? ` — ${ref.summary}` : null}
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* Invalidation */}
        <div data-testid="detail-invalidation">
          <div data-testid={`trade-decision-card-invalidation-${ev.decision_event_id}`}>
          <SectionHeading label={t("agora.tradingRoom.decisionCard.invalidation")} />
          <div style={{ fontSize: 13, color: "#f0ece4" }}>
            {t("agora.tradingRoom.decisionCard.invalidationState")}
            <span style={{ fontWeight: 600, color: invalidationColor }}>
              {t(`agora.tradingRoom.decisionCard.invalidationStates.${ev.invalidation.current_state}`, {
                defaultValue: ev.invalidation.current_state,
              })}
            </span>
          </div>
          {ev.invalidation.conditions.length > 0 && (
            <ul style={{ margin: "4px 0 0 16px", padding: 0, fontSize: 12, color: "#8c96a6" }}>
              {ev.invalidation.conditions.map((c, i) => (
                <li key={i}>{c}</li>
              ))}
            </ul>
          )}
          </div>
        </div>

        {/* Position snapshot (for add/reduce/exit/review events) */}
        {ev.position_snapshot && Object.keys(ev.position_snapshot).length > 0 && (
          <div data-testid={`trade-decision-card-position-${ev.decision_event_id}`}>
            <SectionHeading label={t("agora.tradingRoom.decisionCard.positionSnapshot")} />
            <pre style={{
              fontSize: 11,
              color: "#c4ccda",
              fontFamily: "monospace",
              background: "#121620",
              padding: 8,
              borderRadius: 4,
              border: "1px solid #2a2e38",
              overflow: "auto",
              margin: 0,
            }}>
              {JSON.stringify(ev.position_snapshot, null, 2)}
            </pre>
          </div>
        )}

        {/* Data cutoff + no-order-route proof */}
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          {ev.data_cutoff && (
            <span style={{ fontSize: 11, color: "#8c96a6" }}>
              {t("agora.tradingRoom.decisionCard.dataCutoff", { value: ev.data_cutoff })}
            </span>
          )}
          <span data-testid="detail-no-order-route">
            <span
              data-testid={`trade-decision-card-no-order-route-${ev.decision_event_id}`}
              style={{ fontSize: 11, color: "#4ade80", fontWeight: 500 }}
            >
              {ev.no_order_route_proof}
            </span>
          </span>
        </div>

        {/* Governed TradingIntent notice */}
        <div
          data-testid={`trade-decision-card-intent-notice-${ev.decision_event_id}`}
          style={{
            padding: "6px 10px",
            borderRadius: 4,
            background: "rgba(3, 105, 161, 0.15)",
            border: "1px solid rgba(3, 105, 161, 0.3)",
            fontSize: 11,
            color: "#38bdf8",
          }}
        >
          {t("agora.tradingRoom.decisionCard.intentNotice")}
        </div>

        {(intentRef || event.intent_ref) && (
          <IntentStatus
            key={`${intentRef || event.intent_ref}:${writeAccess.actorId}`}
            intentId={(intentRef || event.intent_ref)!}
            etag={etag}
            access={writeAccess}
            fallback={{
              strategyId: ev.strategy_id,
              strategySpecRegistryId: ev.strategy_spec_registry_id,
              symbol: ev.subject.symbol,
              suggestedAction: ev.suggested_action,
            }}
          />
        )}
        {(!writeAccess.writeAllowed || writeAccess.loading) && (
          <p role="status">{writeAccess.loading ? t("agora.tradingRoom.decisionCard.checkingWrite") : writeAccess.writeDisabledReason}</p>
        )}

        {/* Trader Decision Buttons */}
        <div
          data-testid="detail-trader-actions"
          style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}
        >
          {callState === "success" ? (
            <span
              data-testid="detail-decision-confirmed"
            >
              <span
                data-testid={`confirmed-${ev.decision_event_id}`}
                style={{ fontSize: 12, color: "#4ade80", fontWeight: 500 }}
              >
                {t("agora.tradingRoom.decisionCard.decisionRecorded", {
                  choice: decidedChoice ? t(`agora.tradingRoom.decisionCard.choices.${decidedChoice}`) : "",
                })}
              </span>
            </span>
          ) : (
            <>
              <span style={{ fontSize: 12, color: "#8c96a6", marginRight: 2 }}>
                {t("agora.tradingRoom.decisionCard.traderDecision")}
              </span>
              {(["approve", "reject", "defer", "modify"] as DecisionChoice[]).map(
                (choice) => (
                  <button
                    key={choice}
                    data-testid={`decide-${choice}-${ev.decision_event_id}`}
                    disabled={!canDecide}
                    onClick={() => {
                      if (choice === "modify") {
                        setShowModifyLinkage(true);
                        setShowConsultPanel(false);
                      } else {
                        handleDecide(choice);
                      }
                    }}
                    style={{
                      padding: "4px 12px",
                      fontSize: 12,
                      border: choice === "approve" ? "1px solid #22c55e" : choice === "reject" ? "1px solid #ef4444" : "1px solid #2a2e38",
                      borderRadius: 4,
                      cursor: canDecide ? "pointer" : "not-allowed",
                      background:
                        choice === "approve"
                          ? "rgba(34, 197, 94, 0.15)"
                          : choice === "reject"
                          ? "rgba(239, 68, 68, 0.15)"
                          : "#1e2330",
                      color:
                        choice === "approve"
                          ? "#4ade80"
                          : choice === "reject"
                          ? "#f87171"
                          : "#c4ccda",
                      opacity: canDecide ? 1 : 0.5,
                      fontWeight: choice === "approve" || choice === "reject" ? 600 : 400,
                    }}
                  >
                    {t(`agora.tradingRoom.decisionCard.choices.${choice}`)}
                  </button>
                ),
              )}
              <button
                type="button"
                data-testid={`ask-personas-${ev.decision_event_id}`}
                disabled={!writeAccess.interactionAllowed}
                title={writeAccess.interactionDisabledReason ?? undefined}
                onClick={() => {
                  setShowConsultPanel(!showConsultPanel);
                  setShowModifyLinkage(false);
                }}
                style={{
                  padding: "4px 12px",
                  fontSize: 12,
                  border: "1px solid #6366f1",
                  borderRadius: 4,
                  cursor: writeAccess.interactionAllowed ? "pointer" : "not-allowed",
                  background: "#e0e7ff",
                  color: "#4f46e5",
                  fontWeight: 500,
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 4,
                  opacity: writeAccess.interactionAllowed ? 1 : 0.55,
                }}
              >
                💬 {t("agora.tradingRoom.decisionCard.askPersonas")}
              </button>
              {callState === "loading" && (
                <span
                  data-testid={`decision-loading-${ev.decision_event_id}`}
                  style={{ fontSize: 12, color: "#94a3b8" }}
                >
                  {t("agora.tradingRoom.decisionCard.sending")}
                </span>
              )}
              {callState === "error" && callError && (
                <span
                  data-testid="detail-decision-error"
                >
                  <span data-testid={`error-${ev.decision_event_id}`} style={{ fontSize: 12, color: "#f87171" }}>
                    {callError}
                  </span>
                </span>
              )}
            </>
          )}
        </div>

        {/* Contextual Consultation Panel */}
        {showConsultPanel && (
          <div
            data-testid={`consult-panel-${ev.decision_event_id}`}
            style={{
              marginTop: 12,
              padding: 12,
              background: "#1e2330",
              borderRadius: 6,
              border: "1px solid #2a2e38",
              fontSize: 12,
              color: "#f0ece4",
            }}
          >
            <div style={{ fontWeight: 600, color: "#e8b750", marginBottom: 8, display: "flex", alignItems: "center", gap: 6 }}>
              <span>🔍 {t("agora.tradingRoom.decisionCard.consultTitle", { symbol: ev.subject.symbol })}</span>
            </div>
            
            {/* Display carried context */}
            <div style={{ background: "#121620", padding: 8, borderRadius: 4, marginBottom: 8, border: "1px solid #2a2e38" }}>
              <div style={{ color: "#8c96a6", fontSize: 11, fontStyle: "italic", marginBottom: 4 }}>{t("agora.tradingRoom.decisionCard.carriedContext")}</div>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 6 }}>
                <div><strong>{t("agora.tradingRoom.decisionCard.eventId")}</strong> <span className="font-mono">{ev.decision_event_id}</span></div>
                <div><strong>{t("agora.tradingRoom.decisionCard.strategyVersion")}</strong> <span className="font-mono">{ev.strategy_spec_registry_id}</span></div>
                <div style={{ gridColumn: "span 2" }}><strong>{t("agora.tradingRoom.decisionCard.riskSnapshot")}</strong> {ev.risk_notes.map(r => `[${r.severity}] ${r.summary}`).join("; ") || t("agora.tradingRoom.decisionCard.normal")}</div>
                <div style={{ gridColumn: "span 2" }}><strong>{t("agora.tradingRoom.decisionCard.evidenceRefs")}</strong> {ev.evidence_refs.map(r => `${r.ref_type}:${r.ref_id}`).join(", ") || t("agora.tradingRoom.decisionCard.none")}</div>
              </div>
            </div>

            {/* Participant eligibility is authoritative and resolved at launch. */}
            <div style={{ marginBottom: 8 }}>
              <span style={{ fontWeight: 500, color: "#c4ccda", display: "block", marginBottom: 4 }}>{t("agora.tradingRoom.decisionCard.participants")}</span>
              <div data-testid="consult-authoritative-eligibility" style={{ color: "#8c96a6" }}>
                {t("agora.tradingRoom.decisionCard.participantsNote")}
              </div>
            </div>

            {/* Quick Templates */}
            <div style={{ marginBottom: 8 }}>
              <span style={{ fontWeight: 500, color: "#c4ccda", display: "block", marginBottom: 4 }}>{t("agora.tradingRoom.decisionCard.quickTemplates")}</span>
              <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                <button
                  type="button"
                  onClick={() => {
                    setConsultQuery(`紅隊分析：此信號是否受特定事件或流動性限制影響？`);
                  }}
                  style={{ padding: "2px 8px", background: "#171b22", border: "1px solid #2a2e38", color: "#c4ccda", borderRadius: 4, cursor: "pointer" }}
                >
                  🔴 {t("agora.tradingRoom.decisionCard.templateRedTeam")}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setConsultQuery(`風險分析：部位規模是否超過部位與槓桿限制？`);
                  }}
                  style={{ padding: "2px 8px", background: "#171b22", border: "1px solid #2a2e38", color: "#c4ccda", borderRadius: 4, cursor: "pointer" }}
                >
                  ⚠️ {t("agora.tradingRoom.decisionCard.templateRisk")}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setConsultQuery(`多方案比較：是否有更優的減碼或出場時間點？`);
                  }}
                  style={{ padding: "2px 8px", background: "#171b22", border: "1px solid #2a2e38", color: "#c4ccda", borderRadius: 4, cursor: "pointer" }}
                >
                  📊 {t("agora.tradingRoom.decisionCard.templateOptions")}
                </button>
              </div>
            </div>

            {/* Prompt input */}
            <div style={{ marginBottom: 8 }}>
              <textarea
                placeholder={t("agora.tradingRoom.decisionCard.consultPlaceholder")}
                value={consultQuery}
                onChange={(e) => setConsultQuery(e.target.value)}
                style={{ width: "100%", height: 60, padding: 6, borderRadius: 4, border: "1px solid #2a2e38", background: "#121620", color: "#f0ece4", resize: "none" }}
              />
            </div>

            {/* Actions */}
            <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
              <button
                type="button"
                disabled={consultLoading || !writeAccess.interactionAllowed}
                title={writeAccess.interactionDisabledReason ?? undefined}
                onClick={async () => {
                  setConsultLoading(true);
                  setConsultError(null);
                  try {
                    const contextRefs = [
                      { type: "strategy" as const, id: ev.strategy_id, version_id: ev.strategy_spec_registry_id },
                      { type: "decision_event" as const, id: ev.decision_event_id },
                    ];
                    const resolved = await interaction.resolveContext({
                      context_refs: contextRefs,
                      environment: "paper",
                    });
                    const eligibility = await interaction.participants({
                      workshop_id: resolved.data.workshop_id,
                      mode: "consult",
                      environment: "paper",
                      required_capability: "persona_opinion",
                    });
                    const recommended = eligibility.data.included.filter((item) => item.recommended);
                    const eligiblePanel = (recommended.length ? recommended : eligibility.data.included)
                      .slice(0, 3)
                      .map((item) => item.persona_id);
                    const eligibleIds = new Set(eligibility.data.included.map((item) => item.persona_id));
                    if (eligiblePanel.length === 0 || !eligiblePanel.every((id) => eligibleIds.has(id))) {
                      throw new Error("No eligible Persona is available for this paper consultation.");
                    }
                    const submitted = await interaction.submit({
                      workshop_id: resolved.data.workshop_id,
                      mode: "consult",
                      environment: "paper",
                      required_capability: "persona_opinion",
                      topic: consultQuery.trim() || `Review ${ev.subject.symbol} ${ev.event_kind} decision ${ev.decision_event_id}`,
                      participant_persona_ids: eligiblePanel,
                      context_refs: resolved.data.context_refs,
                    });
                    if (submitted.data.execution_authority !== "none") {
                      throw new Error("Consultation response violated the no-execution authority boundary.");
                    }
                    const params = new URLSearchParams({
                      mode: "consult",
                      participants: eligiblePanel.join(","),
                      picker: "named",
                      return_to: `/agora/trading-room/${encodeURIComponent(ev.strategy_id)}`,
                      return_label: "Trading Room",
                    });
                    navigate(`/agora/strategy-workshop/${resolved.data.workshop_id}?${params.toString()}`);
                  } catch (err) {
                    setConsultError(err instanceof Error ? err.message : t("agora.tradingRoom.decisionCard.consultFailed"));
                  } finally {
                    setConsultLoading(false);
                  }
                }}
                style={{
                  padding: "4px 12px",
                  background: "#4f46e5",
                  color: "#fff",
                  border: "none",
                  borderRadius: 4,
                  fontWeight: 600,
                  cursor: (consultLoading || !writeAccess.interactionAllowed) ? "not-allowed" : "pointer",
                  opacity: (consultLoading || !writeAccess.interactionAllowed) ? 0.7 : 1
                }}
                data-testid={`consult-panel-submit-${ev.decision_event_id}`}
              >
                {consultLoading ? t("agora.tradingRoom.decisionCard.launching") : `🚀 ${t("agora.tradingRoom.decisionCard.launchConsult")}`}
              </button>
              <button
                type="button"
                onClick={() => setShowConsultPanel(false)}
                style={{ padding: "4px 12px", background: "#171b22", border: "1px solid #2a2e38", color: "#c4ccda", borderRadius: 4, cursor: "pointer" }}
              >
                {t("agora.tradingRoom.decisionCard.cancel")}
              </button>
              {consultError && (
                <span style={{ color: "#f87171", fontSize: 11 }}>{consultError}</span>
              )}
              {writeAccess.interactionDisabledReason && (
                <span data-testid="trading-room-interaction-disabled-reason" style={{ color: "#fbbf24", fontSize: 11 }}>
                  {writeAccess.interactionDisabledReason}
                </span>
              )}
            </div>
          </div>
        )}

        {/* Structured Modify Linkage Panel */}
        {showModifyLinkage && (
          <div
            data-testid={`modify-linkage-panel-${ev.decision_event_id}`}
            style={{
              marginTop: 12,
              padding: 12,
              background: "#221c10",
              borderRadius: 6,
              border: "1px solid #e8b750",
              fontSize: 12,
              color: "#f0ece4",
            }}
          >
            <div style={{ fontWeight: 600, color: "#e8b750", marginBottom: 8 }}>
              🛠️ {t("agora.tradingRoom.decisionCard.modifyTitle")}
            </div>
            
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8, marginBottom: 8 }}>
              <div>
                <label style={{ display: "block", color: "#c4ccda", fontWeight: 500, marginBottom: 2 }}>{t("agora.tradingRoom.decisionCard.linkedProposal")}</label>
                <input
                  type="text"
                  placeholder={t("agora.tradingRoom.decisionCard.proposalPlaceholder")}
                  value={modifyProposalId}
                  onChange={(e) => setModifyProposalId(e.target.value)}
                  style={{ width: "100%", padding: "4px 8px", borderRadius: 4, border: "1px solid #2a2e38", background: "#121620", color: "#f0ece4" }}
                  data-testid={`modify-proposal-id-${ev.decision_event_id}`}
                />
              </div>
              <div>
                <label style={{ display: "block", color: "#c4ccda", fontWeight: 500, marginBottom: 2 }}>{t("agora.tradingRoom.decisionCard.proposalRevision")}</label>
                <input
                  type="number"
                  min="1"
                  value={modifyProposalRevision}
                  onChange={(e) => setModifyProposalRevision(e.target.value)}
                  style={{ width: "100%", padding: "4px 8px", borderRadius: 4, border: "1px solid #2a2e38", background: "#121620", color: "#f0ece4" }}
                  data-testid={`modify-proposal-revision-${ev.decision_event_id}`}
                />
              </div>
              <div style={{ gridColumn: "span 2" }}>
                <label style={{ display: "block", color: "#c4ccda", fontWeight: 500, marginBottom: 2 }}>{t("agora.tradingRoom.decisionCard.linkedWorkshop")}</label>
                <input
                  type="text"
                  placeholder={t("agora.tradingRoom.decisionCard.workshopPlaceholder")}
                  value={modifyWorkshopId}
                  onChange={(e) => setModifyWorkshopId(e.target.value)}
                  style={{ width: "100%", padding: "4px 8px", borderRadius: 4, border: "1px solid #2a2e38", background: "#121620", color: "#f0ece4" }}
                  data-testid={`modify-workshop-id-${ev.decision_event_id}`}
                />
              </div>
            </div>

            <div style={{ marginBottom: 8 }}>
              <label style={{ display: "block", color: "#c4ccda", fontWeight: 500, marginBottom: 2 }}>{t("agora.tradingRoom.decisionCard.modifyRationale")}</label>
              <textarea
                placeholder={t("agora.tradingRoom.decisionCard.modifyRationalePlaceholder")}
                value={modifyRationale}
                onChange={(e) => setModifyRationale(e.target.value)}
                style={{ width: "100%", height: 50, padding: 6, borderRadius: 4, border: "1px solid #2a2e38", background: "#121620", color: "#f0ece4", resize: "none" }}
                data-testid={`modify-rationale-${ev.decision_event_id}`}
              />
            </div>

            <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
              <button
                type="button"
                disabled={!canDecide || !modifyProposalId.trim() || !modifyRationale.trim()}
                onClick={async () => {
                  await handleDecide("modify", {
                    rationale: modifyRationale,
                    modifications: {
                      proposal_id: modifyProposalId.trim(),
                      proposal_revision: parseInt(modifyProposalRevision, 10) || 1,
                      consultation_workshop_id: modifyWorkshopId.trim() || undefined,
                    },
                  });
                }}
                style={{
                  padding: "4px 12px",
                  background: "#d97706",
                  color: "#fff",
                  border: "none",
                  borderRadius: 4,
                  fontWeight: 600,
                  cursor: (callState === "loading" || !modifyProposalId.trim() || !modifyRationale.trim()) ? "not-allowed" : "pointer",
                  opacity: (callState === "loading" || !modifyProposalId.trim() || !modifyRationale.trim()) ? 0.7 : 1
                }}
                data-testid={`modify-linkage-submit-${ev.decision_event_id}`}
              >
                {t("agora.tradingRoom.decisionCard.confirmModify")}
              </button>
              <button
                type="button"
                onClick={() => setShowModifyLinkage(false)}
                style={{ padding: "4px 12px", background: "#171b22", border: "1px solid #2a2e38", color: "#c4ccda", borderRadius: 4, cursor: "pointer" }}
              >
                {t("agora.tradingRoom.decisionCard.cancel")}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

interface IntentEventFallback {
  strategyId?: string;
  strategySpecRegistryId?: string;
  symbol?: string;
  suggestedAction?: TradingDecisionEvent["suggested_action"];
}

function nonEmptyText(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function IntentStatus({
  intentId,
  etag,
  access,
  fallback,
}: {
  intentId: string;
  etag?: string;
  access: AgoraWriteAccess;
  fallback?: IntentEventFallback;
}) {
  const { i18n, t } = useTranslation();
  const [detail, setDetail] = useState<TradingIntentDetail | null>(null);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [revision, setRevision] = useState(0);
  const [showPaperForm, setShowPaperForm] = useState(false);
  const [paperQuantity, setPaperQuantity] = useState("");
  const [paperLimitPrice, setPaperLimitPrice] = useState("");
  useEffect(() => {
    let active = true;
    setBusy(true);
    setDetail(null);
    getTradingIntent(intentId).then((value) => {
      if (active) { setDetail(value); setError(null); }
    }).catch((err) => {
      if (active) setError(err instanceof Error ? err.message : t("agora.tradingRoom.intent.readFailed"));
    }).finally(() => { if (active) setBusy(false); });
    return () => { active = false; };
  }, [intentId, revision, t]);
  const writable = access.writeAllowed && !access.loading && !!access.actorId && !!etag && !busy;

  const dataRecord = detail?.data as Record<string, unknown> | undefined;
  const subjectRecord =
    dataRecord?.subject && typeof dataRecord.subject === "object" && !Array.isArray(dataRecord.subject)
      ? (dataRecord.subject as Record<string, unknown>)
      : null;

  const resolvedStrategyId =
    nonEmptyText(detail?.data.strategy_id) ??
    nonEmptyText(subjectRecord?.strategy_ref) ??
    nonEmptyText(fallback?.strategyId);
  const resolvedStrategySpecRegistryId =
    nonEmptyText(detail?.data.strategy_spec_registry_id) ??
    nonEmptyText(fallback?.strategySpecRegistryId);
  const resolvedSymbol =
    nonEmptyText(subjectRecord?.symbol) ??
    nonEmptyText(dataRecord?.symbol) ??
    nonEmptyText(fallback?.symbol);
  const resolvedAction =
    nonEmptyText(dataRecord?.suggested_action) ??
    nonEmptyText(dataRecord?.action) ??
    nonEmptyText(fallback?.suggestedAction);
  const resolvedDirection =
    nonEmptyText(dataRecord?.direction) ??
    (resolvedAction === "reduce" ? "reduce" : resolvedAction === "exit" ? "exit" : "long");

  function intentWithFallback(): TradingIntentDetail["data"] {
    const base = detail!.data;
    const sameStrategyId = base.strategy_id === resolvedStrategyId;
    const sameRegistryId = base.strategy_spec_registry_id === resolvedStrategySpecRegistryId;
    if (sameStrategyId && sameRegistryId) return base;
    return {
      ...base,
      ...(resolvedStrategyId ? { strategy_id: resolvedStrategyId } : {}),
      ...(resolvedStrategySpecRegistryId ? { strategy_spec_registry_id: resolvedStrategySpecRegistryId } : {}),
    };
  }

  async function act(stage: IntentStage | "withdraw", proposal?: PaperHandoffActionProposal) {
    if (!writable || !detail || !(stage === "withdraw" ? detail.allowedActions.withdraw : detail.allowedActions.submit_handoff)) return;
    setBusy(true);
    setError(null);
    try {
      const options = { ifMatch: etag!, idempotencyKey: newUUID(), requestId: newUUID() };
      if (stage === "withdraw") {
        await withdrawTradingIntent(intentId, options);
      } else if (stage === "paper") {
        await submitTradingIntentHandoff(intentWithFallback(), "paper", access.actorId!, options, proposal);
      } else {
        await submitTradingIntentHandoff(intentWithFallback(), "shadow", access.actorId!, options);
      }
      setShowPaperForm(false);
      setPaperQuantity("");
      setPaperLimitPrice("");
    } catch (err) {
      setError(err instanceof Error ? err.message : t("agora.tradingRoom.intent.actionFailed"));
      setBusy(false);
      return;
    }
    setRevision((value) => value + 1);
  }

  async function handleConfirmPaper() {
    if (!writable || !detail || !detail.allowedActions.submit_handoff) return;
    if (!isPaperHandoffAction(resolvedAction)) {
      setError(t("agora.tradingRoom.intent.paperActionUnsupported"));
      return;
    }
    if (!resolvedSymbol) {
      setError(t("agora.tradingRoom.intent.paperSymbolMissing"));
      return;
    }
    const trimmedQty = paperQuantity.trim();
    const parsedQty = trimmedQty ? Number(trimmedQty) : Number.NaN;
    if (!Number.isFinite(parsedQty) || parsedQty <= 0) {
      setError(t("agora.tradingRoom.intent.paperQuantityInvalid"));
      return;
    }
    const trimmedLimit = paperLimitPrice.trim();
    let parsedLimit: number | undefined;
    if (trimmedLimit !== "") {
      const value = Number(trimmedLimit);
      if (!Number.isFinite(value) || value <= 0) {
        setError(t("agora.tradingRoom.intent.paperLimitPriceInvalid"));
        return;
      }
      parsedLimit = value;
    }
    await act("paper", {
      action: resolvedAction,
      symbol: resolvedSymbol,
      direction: resolvedDirection,
      quantity: parsedQty,
      ...(parsedLimit !== undefined ? { limit_price: parsedLimit } : {}),
    });
  }

  const missing = t("agora.performance.notReported");
  const lifecycleLabel = (state: string) => t(`agora.tradingRoom.intent.lifecycle.${state}`, { defaultValue: state });
  const stageLabel = (stage: string) => t(`agora.tradingRoom.intent.stages.${stage}`, { defaultValue: stage });
  const actionLabel = (action: string | undefined) =>
    action ? t(`agora.tradingRoom.intent.paperActions.${action}`, { defaultValue: action }) : missing;
  const progress = detail ? tradingIntentProgress(detail) : null;
  const formatNumber = (value: number | null) => (value === null ? missing : value.toLocaleString(i18n.resolvedLanguage));
  const paperFormVisible = showPaperForm && !!detail?.allowedActions.submit_handoff;
  const qtyInputId = `paper-handoff-quantity-${intentId}`;
  const limitInputId = `paper-handoff-limit-price-${intentId}`;

  return <section aria-label={t("agora.tradingRoom.intent.label")} data-testid={`trade-intent-status-${intentId}`} style={{ color: "#c4ccda", fontSize: 12 }}>
    <p>{t("agora.tradingRoom.intent.id", { id: intentId })}</p>
    <p role="status">{busy ? t("agora.tradingRoom.intent.loading") : detail ? t("agora.tradingRoom.intent.status", { value: lifecycleLabel(detail.lifecycle_state) }) : t("agora.tradingRoom.intent.statusUnknown")}</p>
    {progress && (
      <div data-testid={`trade-intent-progress-${intentId}`} style={{ border: "1px solid #2a2e38", borderRadius: 6, margin: "6px 0", padding: "6px 8px" }}>
        <div style={{ color: "#8c96a6", fontSize: 11, fontWeight: 700, marginBottom: 4 }}>{t("agora.tradingRoom.intent.progressTitle")}</div>
        <ol style={{ display: "flex", flexWrap: "wrap", gap: 6, listStyle: "none", margin: 0, padding: 0 }}>
          {progress.steps.map(({ step, reached }) => (
            <li data-reached={reached ? "true" : "false"} data-testid={`trade-intent-step-${step}`} key={step}
              style={{ border: `1px solid ${reached ? "#22c55e" : "#2a2e38"}`, borderRadius: 999, color: reached ? "#4ade80" : "#8c96a6", fontSize: 11, padding: "1px 8px" }}>
              {reached ? "✓ " : ""}{t(`agora.tradingRoom.intent.steps.${step}`)}
            </li>
          ))}
        </ol>
        {progress.terminal && <p data-testid={`trade-intent-terminal-${intentId}`} style={{ color: "#fbbf24", margin: "4px 0 0" }}>{t(`agora.tradingRoom.intent.terminal.${progress.terminal}`)}</p>}
        <div data-testid={`trade-intent-paper-fills-${intentId}`} style={{ marginTop: 6 }}>
          <div style={{ color: "#8c96a6", fontSize: 11, fontWeight: 700 }}>{t("agora.tradingRoom.intent.paperFillsTitle")}</div>
          {!progress.paperFillsReported ? (
            <p style={{ margin: "2px 0 0" }}>{t("agora.tradingRoom.intent.paperFillsNotReported")}</p>
          ) : progress.paperFills.length === 0 ? (
            <p style={{ margin: "2px 0 0" }}>{t("agora.tradingRoom.intent.paperFillsEmpty")}</p>
          ) : (
            <ul style={{ listStyle: "none", margin: "2px 0 0", padding: 0 }}>
              {progress.paperFills.map((fill) => (
                <li data-testid={`trade-intent-paper-fill-${fill.fill_id}`} key={fill.fill_id}>
                  {t("agora.tradingRoom.intent.fillRow", {
                    symbol: fill.symbol ?? missing,
                    side: fill.side ?? missing,
                    quantity: formatNumber(fill.quantity),
                    price: formatNumber(fill.price),
                    time: fill.filled_at ?? missing,
                  })}
                </li>
              ))}
            </ul>
          )}
        </div>
        <p style={{ color: "#8c96a6", fontSize: 11, margin: "4px 0 0" }}>{t("agora.tradingRoom.intent.noOrderAction")}</p>
      </div>
    )}
    {detail?.handoffs.map((handoff) => <p key={handoff.handoff_id}>
      {stageLabel(handoff.requested_stage)}：{lifecycleLabel(handoff.state)}
    </p>)}
    {error && <p role="alert">{error}</p>}
    <button type="button" disabled={!writable || !detail?.allowedActions.submit_handoff} onClick={() => act("shadow")}>{t("agora.tradingRoom.intent.sendShadow")}</button>{" "}
    <button
      type="button"
      disabled={!writable || !detail?.allowedActions.submit_handoff}
      onClick={() => {
        setError(null);
        setShowPaperForm((open) => !open);
      }}
    >
      {t("agora.tradingRoom.intent.requestPaper")}
    </button>{" "}
    <button type="button" disabled={!writable || !detail?.allowedActions.withdraw} onClick={() => act("withdraw")}>{t("agora.tradingRoom.intent.withdraw")}</button>{" "}
    <button type="button" disabled={busy} onClick={() => setRevision((value) => value + 1)}>{t("agora.tradingRoom.intent.refresh")}</button>
    {paperFormVisible && (
      <div
        data-testid={`paper-handoff-form-${intentId}`}
        style={{
          marginTop: 8,
          padding: 10,
          borderRadius: 6,
          border: "1px solid #2a2e38",
          background: "#121620",
          display: "flex",
          flexDirection: "column",
          gap: 8,
        }}
      >
        <div style={{ fontWeight: 600, color: "#f0ece4" }}>{t("agora.tradingRoom.intent.paperFormTitle")}</div>
        <div style={{ color: "#8c96a6", fontSize: 11 }}>
          {t("agora.tradingRoom.intent.paperFormSummary", {
            symbol: resolvedSymbol ?? missing,
            action: actionLabel(resolvedAction),
          })}
        </div>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
          <div>
            <label htmlFor={qtyInputId} style={{ display: "block", color: "#c4ccda", marginBottom: 2 }}>
              {t("agora.tradingRoom.intent.paperQuantityLabel")}
            </label>
            <input
              id={qtyInputId}
              type="number"
              min="1"
              step="any"
              placeholder={t("agora.tradingRoom.intent.paperQuantityPlaceholder")}
              value={paperQuantity}
              onChange={(e) => setPaperQuantity(e.target.value)}
              data-testid={`paper-handoff-quantity-${intentId}`}
              style={{ width: "100%", padding: "4px 8px", borderRadius: 4, border: "1px solid #2a2e38", background: "#171b22", color: "#f0ece4" }}
            />
          </div>
          <div>
            <label htmlFor={limitInputId} style={{ display: "block", color: "#c4ccda", marginBottom: 2 }}>
              {t("agora.tradingRoom.intent.paperLimitPriceLabel")}
            </label>
            <input
              id={limitInputId}
              type="number"
              min="0"
              step="any"
              placeholder={t("agora.tradingRoom.intent.paperLimitPricePlaceholder")}
              value={paperLimitPrice}
              onChange={(e) => setPaperLimitPrice(e.target.value)}
              data-testid={`paper-handoff-limit-price-${intentId}`}
              style={{ width: "100%", padding: "4px 8px", borderRadius: 4, border: "1px solid #2a2e38", background: "#171b22", color: "#f0ece4" }}
            />
          </div>
        </div>
        <div style={{ display: "flex", gap: 8 }}>
          <button
            type="button"
            disabled={!writable || !detail?.allowedActions.submit_handoff}
            onClick={handleConfirmPaper}
            data-testid={`paper-handoff-submit-${intentId}`}
            style={{ padding: "4px 12px", borderRadius: 4, border: "1px solid #22c55e", background: "rgba(34, 197, 94, 0.15)", color: "#4ade80", fontWeight: 600 }}
          >
            {t("agora.tradingRoom.intent.paperConfirm")}
          </button>
          <button
            type="button"
            onClick={() => {
              setShowPaperForm(false);
              setPaperQuantity("");
              setPaperLimitPrice("");
              setError(null);
            }}
            data-testid={`paper-handoff-cancel-${intentId}`}
            style={{ padding: "4px 12px", borderRadius: 4, border: "1px solid #2a2e38", background: "#171b22", color: "#c4ccda" }}
          >
            {t("agora.tradingRoom.intent.paperCancel")}
          </button>
        </div>
      </div>
    )}
  </section>;
}
