import React, { useEffect, useReducer, useCallback, useRef, useState } from "react";
import { cn } from "@/lib/utils";
import {
  getWorkshop,
  getWorkshopWithEtag,
  postWorkshopMessage,
  postWorkshopDecision,
  openWorkshopConsultation,
  createWorkshopVersion,
  selectWorkshopVersion,
  concludeWorkshop,
  getWorkshopCompleteness,
  getWorkshopReadiness,
  listWorkshopCards,
  listWorkshopEvents,
  listWorkshopVersions,
  openWorkshopStream,
  reconstructWorkshopStrategy,
  type WorkshopCard,
  type WorkshopCompleteness,
  type WorkshopDecisionRequest,
  type WorkshopReadinessAssessment,
  type WorkshopStreamEvent,
  type WorkshopVersionListEnvelope,
  type WorkshopVersionResource,
} from "@/lib/bff-v1/agora/workshops";
import { WorkshopCardRenderer } from "@/agora/components/WorkshopCardRenderer";
import { VersionCompareCard } from "@/agora/components/VersionCompareCard";
import { workshopCopy } from "@/agora/components/workshopCardUtils";
import { consumePendingInitialReconstruction } from "./WorkshopListView";
import {
  interaction,
  type ContextBinding,
  type ContextRef,
  type PersonaEligibility,
  type ResolveContextRequest,
} from "@/lib/bff-v1/agora/interaction";
import {
  DailyInteractionUnsupportedError,
  listDailyInteractions,
  submitDailyInteraction,
  type DailyInteraction,
  type DailyInteractionMode,
  type ParticipantSnapshot,
} from "@/lib/bff-v1/agora/dailyInteractions";
import { getAuthProvider } from "@/lib/bff-v1/headers";
import type { StrategyWorkshop } from "@/lib/bff-v1/agora/workshops";
import { DailyInteractionTimeline, type DailyRuntimeState } from "@/agora/components/DailyInteractionTimeline";
import { ConnectedGovernedProposalCard } from "@/agora/components/ConnectedGovernedProposalCard";
import { StrategyCompletenessRail } from "@/agora/components/StrategyCompletenessRail";
import {
  ArrowLeft,
  Bot,
  Layers,
  AlertTriangle,
  Send,
  XCircle,
  Clock,
  ShieldAlert,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { useAgoraWriteAccess } from "@/agora/useAgoraWriteAccess";
import { pickerParticipants, type WorkshopParticipantPicker } from "@/agora/participantPicker";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type { TradingRoomReadinessHandoff } from "./StrategyWorkshopPage";
import { ResearchPlanPanel } from "./ResearchPlanPanel";
import { resolveSubmissionTenant } from "./submissionTenant";
import {
  DELIBERATIVE_MEETING_TYPE_OPTIONS,
  conveneWorkshopMeeting,
  getCommitteeMeetings,
  type CommitteeParticipant,
  type ConvenedWorkshopMeeting,
  type DeliberativeMeetingType,
} from "@/lib/bff-v1/agora/learning";

export type WorkshopInteractionMode = DailyInteractionMode;

export interface WorkshopInteractionEntry {
  mode?: WorkshopInteractionMode;
  participantIds?: string[];
  picker?: WorkshopParticipantPicker;
  returnTo?: string;
  returnLabel?: string;
  source?: {
    kind: "persona" | "strategy" | "decision_event" | "journal_entry" | "position" | "human_inbox_item" | "workshop";
    id: string;
    version?: string;
  };
  targetStrategy?: { id: string; version: string };
  environment?: "research" | "shadow" | "paper" | "canary" | "live";
  evidenceCutoff?: string;
}

export interface WorkshopSessionViewProps {
  workshopId: string;
  governedProposalId?: string;
  onAddToTradingRoom?: (handoff: TradingRoomReadinessHandoff) => void;
  entry?: WorkshopInteractionEntry;
}

function readinessHighestGate(
  readiness: WorkshopReadinessAssessment | null,
): WorkshopReadinessAssessment["highest_ready_gate"] | null {
  if (!readiness) return null;
  if (readiness.highest_ready_gate) return readiness.highest_ready_gate;
  const readyGate = readiness.gates?.find((gate) => gate.state === "ready");
  return readyGate ? readyGate.gate : null;
}

function readinessText(value: string | null | undefined): string | null {
  const trimmed = value?.trim();
  return trimmed ? trimmed : null;
}

function tradingRoomHandoffFromReadiness(
  readiness: WorkshopReadinessAssessment | null,
): TradingRoomReadinessHandoff | null {
  if (!readiness || readinessHighestGate(readiness) !== "trading_room") return null;

  const strategyId = readinessText(readiness.strategy_id);
  const strategyVersion = readinessText(readiness.strategy_spec_registry_id);
  if (!strategyId || !strategyVersion) return null;

  return {
    assessedAt: readiness.assessed_at,
    readinessAssessmentId: readiness.assessment_id,
    readinessGate: "trading_room",
    strategyId,
    strategyVersion,
    workshopId: readiness.workshop_id,
    workshopVersionId: readinessText(readiness.workshop_version_id) ?? undefined,
  };
}

function addToTradingRoomDisabledReason(
  readiness: WorkshopReadinessAssessment | null,
  handoff: TradingRoomReadinessHandoff | null,
): string | null {
  if (!readiness) return "Readiness not yet assessed";
  const highestGate = readinessHighestGate(readiness);
  if (highestGate !== "trading_room") {
    return `Trading Room gate not yet ready (highest: ${highestGate ?? "none"})`;
  }
  if (!readinessText(readiness.strategy_id)) {
    return "Trading Room handoff is missing strategy id";
  }
  if (!readinessText(readiness.strategy_spec_registry_id)) {
    return "Trading Room handoff is missing strategy version";
  }
  return handoff ? null : "Trading Room handoff is incomplete";
}

function recordFrom(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function metadataString(workshop: StrategyWorkshop | null | undefined, key: string): string | null {
  const value = recordFrom(workshop?.metadata)[key];
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function workshopTitle(workshop: StrategyWorkshop | null | undefined): string {
  return (
    metadataString(workshop, "strategy_name") ??
    metadataString(workshop, "title") ??
    metadataString(workshop, "display_name") ??
    workshop?.subject?.title?.trim() ??
    "Strategy workshop"
  );
}

function readinessSummary(readiness: WorkshopReadinessAssessment | null): string {
  if (!readiness) return "Readiness: pending";
  return `Readiness: ${readinessHighestGate(readiness) ?? "none"}`;
}

interface StrategySpecIdentity {
  strategyId: string;
  registryId: string;
  version: string | null;
}

function canonicalStrategySpecIdentity(
  versions: WorkshopVersionListEnvelope,
): StrategySpecIdentity | null {
  const selectedVersionId = versions.data.selected_version_id;
  const activeRegistryId = versions.data.active_strategy_spec_registry_id;
  const selected = versions.data.versions.find((resource) =>
    resource.version.workshop_version_id === selectedVersionId
    || resource.strategy_spec.entry.registry_id === activeRegistryId,
  ) ?? versions.data.versions[0];
  if (!selected) return null;
  const entry = selected.strategy_spec.entry;
  if (!entry.strategy_id || !entry.registry_id) return null;
  return {
    strategyId: entry.strategy_id,
    registryId: entry.registry_id,
    version: entry.version ?? selected.version.strategy_spec_registry_id ?? null,
  };
}

interface CardState {
  cards: WorkshopCard[];
  lastEventId: string | null;
}

type CardAction =
  | { type: "RESET"; cards: WorkshopCard[] }
  | { type: "UPSERT"; card: WorkshopCard }
  | { type: "SET_LAST_EVENT_ID"; id: string };

function sortCards(cards: WorkshopCard[]): WorkshopCard[] {
  return cards.slice().sort((a, b) => {
    const seqA = a.sequence_no ?? 0;
    const seqB = b.sequence_no ?? 0;
    if (seqA !== seqB) return seqA - seqB;
    return (Date.parse(a.created_at || "") || 0) - (Date.parse(b.created_at || "") || 0);
  });
}

function cardReducer(state: CardState, action: CardAction): CardState {
  switch (action.type) {
    case "RESET":
      return { ...state, cards: sortCards(action.cards) };
    case "UPSERT": {
      const idx = state.cards.findIndex((c) => c.card_id === action.card.card_id);
      if (idx === -1) {
        return { ...state, cards: sortCards([...state.cards, action.card]) };
      }
      const updated = [...state.cards];
      updated[idx] = action.card;
      return { ...state, cards: sortCards(updated) };
    }
    case "SET_LAST_EVENT_ID":
      return { ...state, lastEventId: action.id };
    default:
      return state;
  }
}

function normalizedEnvironment(workshop: StrategyWorkshop | null, entry?: WorkshopInteractionEntry): "research" | "shadow" | "paper" | "canary" | "live" {
  const value = String(entry?.environment ?? recordFrom(workshop?.metadata).environment ?? "paper");
  return ["research", "shadow", "paper", "canary", "live"].includes(value)
    ? value as "research" | "shadow" | "paper" | "canary" | "live"
    : "paper";
}

export interface ResolvedInteractionContext {
  bindingId: string;
  workshopId: string;
  tenantId: string;
  sourceRoute: string;
  contextRefs: ContextBinding["context_refs"];
  contextDigest: string;
  environment: "research" | "shadow" | "paper" | "canary" | "live";
  evidenceCutoff: string;
  focusedObject: ContextBinding["focused_object"];
  strategyRef: ContextBinding["strategy_ref"];
  decisionRef: ContextBinding["decision_ref"];
  journalRef: ContextBinding["journal_ref"];
  positionRiskSnapshotRefs: string[];
  selectedPersonaIds: string[];
  initialMode: DailyInteractionMode;
  returnRoute: string;
}

function sameContextRef(expected: ContextRef, actual: ContextBinding["context_refs"][number]): boolean {
  return expected.type === actual.kind
    && expected.id === actual.id
    && (expected.version_id ?? null) === (actual.version ?? null);
}

export function resolvedInteractionContext(input: {
  workshopId: string;
  request: ResolveContextRequest;
  entry?: WorkshopInteractionEntry;
  response: Awaited<ReturnType<typeof interaction.resolveContext>>["data"];
}): ResolvedInteractionContext {
  const { response } = input;
  const binding = response.context_binding;
  if (!response.verified || response.workshop_id !== input.workshopId
    || !binding || binding.workshop_id !== input.workshopId) {
    throw new Error("The canonical Workshop context could not be verified.");
  }
  if (!binding.binding_id || !binding.tenant_id || !binding.context_digest
    || !binding.source_route || !binding.return_route) {
    throw new Error("The resolver omitted required durable context binding fields.");
  }
  if (response.context_digest !== binding.context_digest
    || response.environment !== binding.advice_environment) {
    throw new Error("The resolver returned internally inconsistent context truth.");
  }
  if (response.context_refs.length !== binding.context_refs.length
    || response.context_refs.some((ref) => !binding.context_refs.some((actual) => sameContextRef(ref, actual)))) {
    throw new Error("The resolver returned inconsistent canonical context references.");
  }
  if (!binding.resolved_at || Number.isNaN(Date.parse(binding.resolved_at))
    || !binding.evidence_cutoff || Number.isNaN(Date.parse(binding.evidence_cutoff))) {
    throw new Error("The resolver omitted its authoritative context cutoff.");
  }
  for (const requested of input.request.context_refs) {
    if (!binding.context_refs.some((actual) => sameContextRef(requested, actual))) {
      throw new Error(`Resolved context omitted or changed ${requested.type}:${requested.id}:${requested.version_id ?? "unversioned"}.`);
    }
  }
  if (binding.selected_persona_ids.length !== (input.request.selected_persona_ids?.length ?? 0)
    || binding.selected_persona_ids.some((id, index) => id !== input.request.selected_persona_ids?.[index])) {
    throw new Error("The resolver changed the selected Persona binding.");
  }
  if (binding.initial_mode !== input.request.initial_mode) {
    throw new Error("The resolver changed the interaction mode binding.");
  }
  if (input.entry?.targetStrategy) {
    const strategyRefs = binding.context_refs.filter((ref) => ref.kind === "strategy");
    if (strategyRefs.length !== 1
      || strategyRefs[0].id !== input.entry.targetStrategy.id
      || strategyRefs[0].version !== input.entry.targetStrategy.version
      || binding.strategy_ref?.strategy_id !== input.entry.targetStrategy.id
      || binding.strategy_ref.version_id !== input.entry.targetStrategy.version) {
      throw new Error("Resolved strategy target is missing, changed, or ambiguous.");
    }
  }
  return {
    bindingId: binding.binding_id,
    workshopId: binding.workshop_id,
    tenantId: binding.tenant_id,
    sourceRoute: binding.source_route,
    contextRefs: binding.context_refs,
    contextDigest: binding.context_digest,
    environment: binding.advice_environment,
    evidenceCutoff: binding.evidence_cutoff,
    focusedObject: binding.focused_object,
    strategyRef: binding.strategy_ref,
    decisionRef: binding.decision_ref,
    journalRef: binding.journal_ref,
    positionRiskSnapshotRefs: binding.position_risk_snapshot_refs ?? [],
    selectedPersonaIds: binding.selected_persona_ids,
    initialMode: binding.initial_mode,
    returnRoute: binding.return_route,
  };
}

export function selectCompareParticipants(
  included: PersonaEligibility[],
  preferred: string[],
  requiredOriginal?: string,
): string[] {
  const eligible = new Set(included.map((item) => item.persona_id));
  const original = requiredOriginal ?? preferred[0];
  if (!original || !eligible.has(original)) {
    throw new Error("The originally selected Persona is no longer eligible for comparison.");
  }
  const candidates = [
    ...preferred.slice(1),
    ...included.filter((item) => item.recommended).map((item) => item.persona_id),
    ...included.map((item) => item.persona_id),
  ];
  const second = candidates.find((id) => id !== original && eligible.has(id));
  if (!second) throw new Error("Compare requires exactly one additional eligible Persona.");
  return [original, second];
}

function interactionContextRefs(workshop: StrategyWorkshop, workshopId: string, participantIds: string[], entry?: WorkshopInteractionEntry): ContextRef[] {
  const metadata = recordFrom(workshop.metadata);
  const session = recordFrom(workshop);
  const refs: ContextRef[] = participantIds.map((id) => ({ type: "persona", id }));
  if (!entry?.source) refs.unshift({ type: "workshop", id: workshopId });
  if (entry?.source && ["persona", "strategy", "decision_event", "journal_entry", "position", "human_inbox_item", "workshop"].includes(entry.source.kind)) {
    refs.unshift({
      type: entry.source.kind as ContextRef["type"],
      id: entry.source.id,
      version_id: entry.source.version,
    });
  }
  if (entry?.targetStrategy) {
    refs.unshift({ type: "strategy", id: entry.targetStrategy.id, version_id: entry.targetStrategy.version });
  }
  const strategyId = String(
    metadata.strategy_id
      ?? session.strategy_id
      ?? "",
  ).trim();
  const strategyVersion = String(
    metadata.strategy_version
      ?? metadata.strategy_spec_registry_id
      ?? metadata.active_strategy_spec_registry_id
      ?? session.active_strategy_spec_registry_id
      ?? "",
  ).trim();
  if (strategyId && strategyVersion) refs.unshift({ type: "strategy", id: strategyId, version_id: strategyVersion });
  const decisionEventId = String(metadata.decision_event_id ?? "").trim();
  if (decisionEventId) refs.push({ type: "decision_event", id: decisionEventId });
  const journalEntryId = String(metadata.journal_entry_id ?? metadata.trade_episode_id ?? "").trim();
  if (journalEntryId) refs.push({ type: "journal_entry", id: journalEntryId });
  const performanceWindowId = String(metadata.performance_window_id ?? "").trim();
  if (performanceWindowId) refs.push({ type: "performance_window", id: performanceWindowId });
  return Array.from(new Map(refs.map((ref) => [`${ref.type}:${ref.id}:${ref.version_id ?? ""}`, ref])).values());
}

function interactionResolveRequest(
  workshop: StrategyWorkshop,
  workshopId: string,
  participantIds: string[],
  mode: WorkshopInteractionMode,
  entry?: WorkshopInteractionEntry,
): ResolveContextRequest {
  const route = entry?.returnTo ?? `/agora/strategy-workshop/${encodeURIComponent(workshopId)}`;
  const focusedObject = entry?.source
    ? { kind: entry.source.kind, id: entry.source.id, version: entry.source.version ?? null }
    : { kind: "workshop", id: workshopId };
  const cutoffHint = String(entry?.evidenceCutoff
    ?? recordFrom(workshop.metadata).evidence_cutoff
    ?? workshop.created_at
    ?? "").trim();
  const cutoffTime = Date.parse(cutoffHint);
  if (!cutoffHint || Number.isNaN(cutoffTime)) {
    throw new Error("The canonical Workshop projection omitted an evidence cutoff.");
  }
  return {
    workshop_id: workshopId,
    context_refs: interactionContextRefs(workshop, workshopId, participantIds, entry),
    environment: normalizedEnvironment(workshop, entry),
    source_route: route,
    focused_object: focusedObject,
    evidence_cutoff: new Date(cutoffTime).toISOString(),
    selected_persona_ids: participantIds,
    initial_mode: mode,
    return_route: route,
  };
}

function eligibilityMode(mode: WorkshopInteractionMode): "ask" | "challenge" | "consult" | "propose_action" | "reflect" {
  return mode === "compare" ? "consult" : mode;
}

function participantSnapshot(item: PersonaEligibility): ParticipantSnapshot | null {
  const snapshot = item.participant_snapshot;
  if (!snapshot) return null;
  if (!snapshot.persona_id || !snapshot.persona_version || !snapshot.session_persona_id
    || !snapshot.provider_agent_id || !snapshot.workspace_id || !snapshot.captured_at
    || !Array.isArray(snapshot.capability_snapshot) || snapshot.capability_snapshot.length === 0) return null;
  return snapshot;
}

function sameOrderedIds(left: string[], right: string[]): boolean {
  return left.length === right.length && left.every((id, index) => id === right[index]);
}

function isReconstructionCard(card: WorkshopCard): boolean {
  return card.card_type === "strategy_reconstruction" || card.card_type === "servant_reconstruction";
}

function extractFailureReasonFromCard(card: WorkshopCard | undefined): string | null {
  if (!card || card.status !== "failed") return null;
  const payload = recordFrom(card.payload);
  const direct = payload.failure_reason ?? recordFrom(payload.error).reason;
  return typeof direct === "string" && direct.trim() ? direct.trim() : "provider_error";
}

function buildVersionCompareCard(
  workshopId: string,
  baseResource: WorkshopVersionResource,
  candidateResource: WorkshopVersionResource,
): WorkshopCard {
  const baseMeta = recordFrom(baseResource.strategy_spec?.entry?.metadata);
  const candMeta = recordFrom(candidateResource.strategy_spec?.entry?.metadata);
  const baseSpec = recordFrom(baseMeta.strategy_spec ?? baseMeta);
  const candSpec = recordFrom(candMeta.strategy_spec ?? candMeta);
  const allKeys = Array.from(new Set([...Object.keys(baseSpec), ...Object.keys(candSpec)]));
  const fieldDiffs: Array<{
    path: string;
    change_kind: "added" | "removed" | "changed" | "unchanged";
    candidate_version_id: string;
    materiality: "high" | "medium" | "low";
  }> = allKeys
    .filter((key) => JSON.stringify(baseSpec[key]) !== JSON.stringify(candSpec[key]))
    .map((key) => ({
      path: key,
      change_kind: !(key in baseSpec)
        ? "added"
        : !(key in candSpec)
          ? "removed"
          : "changed",
      candidate_version_id: candidateResource.version.workshop_version_id,
      materiality: "medium",
    }));
  if (fieldDiffs.length === 0) {
    fieldDiffs.push({
      path: "strategy_spec.document_sha256",
      change_kind:
        baseResource.version.document_sha256 === candidateResource.version.document_sha256
          ? "unchanged"
          : "changed",
      candidate_version_id: candidateResource.version.workshop_version_id,
      materiality: "low",
    });
  }
  return {
    spec_version: "1.0",
    card_id: `vc-${baseResource.version.workshop_version_id}-${candidateResource.version.workshop_version_id}`,
    card_type: "version_compare",
    workshop_id: workshopId,
    sequence_no: candidateResource.version.sequence_no ?? 1,
    status: "informational",
    title: `${workshopCopy("agora.workshop.session.compareVersionsTitle", "版本差異比較")}: v${baseResource.version.sequence_no} vs v${candidateResource.version.sequence_no}`,
    payload: {
      base_version: {
        workshop_version_id: baseResource.version.workshop_version_id,
        strategy_spec_registry_id: baseResource.version.strategy_spec_registry_id,
        label: `v${baseResource.version.sequence_no} (${baseResource.version.workshop_version_id})`,
      },
      candidate_versions: [
        {
          workshop_version_id: candidateResource.version.workshop_version_id,
          strategy_spec_registry_id: candidateResource.version.strategy_spec_registry_id,
          label: `v${candidateResource.version.sequence_no} (${candidateResource.version.workshop_version_id})`,
        },
      ],
      field_diffs: fieldDiffs,
      metric_diffs: [],
      risk_diffs: [],
      readiness_diffs: [],
    },
    created_at: candidateResource.version.created_at,
  };
}

const MESSAGE_EVENT_READBACK_DEADLINE_MS = 8_000;
const MESSAGE_EVENT_READBACK_BACKOFF_MS = [250, 500, 1_000, 2_000, 4_000] as const;

function messageEventReadbackTimeoutError(): Error {
  return new Error(
    "Workshop message receipt was not found in the durable event readback before the finite deadline; reconstruction has not been started.",
  );
}

function workshopChangedBeforeMessageReadbackError(): Error {
  return new Error(
    "Workshop changed before the message receipt reached durable event readback; reconstruction has not been started.",
  );
}

function reconstructionIdentityFrom(
  response: Awaited<ReturnType<typeof reconstructWorkshopStrategy>>,
): string {
  const reconstructionId = response?.data?.reconstruction_id;
  if (typeof reconstructionId !== "string" || !reconstructionId.trim()) {
    throw new Error("Reconstruction result omitted its canonical reconstruction_id.");
  }
  return reconstructionId.trim();
}

function waitForReadbackDelay(durationMs: number): Promise<void> {
  return new Promise((resolve) => {
    globalThis.setTimeout(resolve, durationMs);
  });
}

function listWorkshopEventsBeforeDeadline(
  workshopId: string,
  remainingMs: number,
): Promise<{ kind: "readback"; response: Awaited<ReturnType<typeof listWorkshopEvents>> } | { kind: "deadline" }> {
  return new Promise((resolve, reject) => {
    const timer = globalThis.setTimeout(() => resolve({ kind: "deadline" }), remainingMs);
    void listWorkshopEvents(workshopId).then(
      (response) => {
        globalThis.clearTimeout(timer);
        resolve({ kind: "readback", response });
      },
      (error: unknown) => {
        globalThis.clearTimeout(timer);
        reject(error);
      },
    );
  });
}

async function readMessageEventUntilDurable(
  workshopId: string,
  messageEventId: string,
  isCurrentWorkshop: () => boolean,
): Promise<WorkshopStreamEvent[]> {
  const deadlineAt = Date.now() + MESSAGE_EVENT_READBACK_DEADLINE_MS;

  for (let attempt = 0; Date.now() < deadlineAt; attempt += 1) {
    if (!isCurrentWorkshop()) throw workshopChangedBeforeMessageReadbackError();

    const remainingMs = deadlineAt - Date.now();
    const readback = await listWorkshopEventsBeforeDeadline(workshopId, remainingMs);
    if (readback.kind === "deadline") break;
    if (!isCurrentWorkshop()) throw workshopChangedBeforeMessageReadbackError();

    if (readback.response.items.some((event) => event.event_id === messageEventId)) {
      return readback.response.items;
    }

    const backoffMs = MESSAGE_EVENT_READBACK_BACKOFF_MS[attempt];
    if (backoffMs === undefined) break;
    const remainingAfterReadbackMs = deadlineAt - Date.now();
    if (remainingAfterReadbackMs <= 0) break;
    await waitForReadbackDelay(Math.min(backoffMs, remainingAfterReadbackMs));
    if (!isCurrentWorkshop()) throw workshopChangedBeforeMessageReadbackError();
  }

  throw messageEventReadbackTimeoutError();
}

async function sha256(value: string): Promise<string> {
  if (!globalThis.crypto?.subtle) throw new Error("Secure request digest support is unavailable in this browser.");
  const bytes = new TextEncoder().encode(value);
  const digest = await globalThis.crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function participantIdOf(entry: string | CommitteeParticipant): string {
  return typeof entry === "string" ? entry : entry.persona_id;
}

function isServantParticipant(entry: string | CommitteeParticipant): boolean {
  if (typeof entry === "string") return entry.toLowerCase().includes("servant");
  return entry.origin === "private_servant" || entry.role === "servant" || entry.persona_id.toLowerCase().includes("servant");
}

function sameStringList(left: string[], right: string[]): boolean {
  return left.length === right.length && left.every((item, idx) => item === right[idx]);
}

interface WorkshopDeliberativeMeetingsSectionProps {
  workshopId: string;
  workshop: StrategyWorkshop | null;
  strategySpecIdentity: StrategySpecIdentity | null;
  eligibleParticipants: PersonaEligibility[];
  composerValue: string;
  writeAccess: ReturnType<typeof useAgoraWriteAccess>;
}

function WorkshopDeliberativeMeetingsSection({
  workshopId,
  workshop,
  strategySpecIdentity,
  eligibleParticipants,
  composerValue,
  writeAccess,
}: WorkshopDeliberativeMeetingsSectionProps): JSX.Element {
  const [meetingType, setMeetingType] = useState<DeliberativeMeetingType>("MT-3");
  const [meetingTopic, setMeetingTopic] = useState("");
  const [meetingParticipants, setMeetingParticipants] = useState<string[]>([]);
  const [participantsTouched, setParticipantsTouched] = useState(false);
  const [includePrivateServant, setIncludePrivateServant] = useState(true);
  const [customParticipantId, setCustomParticipantId] = useState("");
  const [convenedMeetings, setConvenedMeetings] = useState<ConvenedWorkshopMeeting[]>([]);
  const [meetingsUnavailable, setMeetingsUnavailable] = useState<{ reason: string; owner?: string } | null>(null);
  const [conveneBusy, setConveneBusy] = useState(false);
  const [conveneReceipt, setConveneReceipt] = useState<ConvenedWorkshopMeeting | null>(null);
  const [conveneRefusal, setConveneRefusal] = useState<{ reason: string; owner?: string } | null>(null);

  useEffect(() => {
    setParticipantsTouched(false);
    setConveneReceipt(null);
    setConveneRefusal(null);
    setConvenedMeetings([]);
    setMeetingsUnavailable(null);
  }, [workshopId]);

  useEffect(() => {
    if (participantsTouched) return;
    const defaultIds = eligibleParticipants.map((p) => p.persona_id).slice(0, 5);
    setMeetingParticipants((prev) => (sameStringList(prev, defaultIds) ? prev : defaultIds));
  }, [eligibleParticipants, participantsTouched]);

  const refreshConvenedMeetings = useCallback(async () => {
    const res = await getCommitteeMeetings();
    if (res.state === "ok") {
      const serverMeetings: ConvenedWorkshopMeeting[] = res.data
        .filter((m) => !m.workshop_id || m.workshop_id === workshopId)
        .map((m) => ({
          ...m,
          meeting_id: String(m.meeting_id ?? m.session_id ?? m.request_id),
          status: String(m.status ?? "convened"),
          meeting_type: String(m.meeting_type ?? "MT-3"),
          topic: typeof m.topic === "string" ? m.topic : typeof m.agenda === "string" ? m.agenda : undefined,
          agenda: typeof m.agenda === "string" ? m.agenda : typeof m.topic === "string" ? m.topic : undefined,
          participants: Array.isArray(m.participants) ? m.participants : [],
          environment_ceiling: "paper",
          execution_authority: "none",
        }));
      setConvenedMeetings((prev) => {
        const byId = new Map<string, ConvenedWorkshopMeeting>();
        for (const item of serverMeetings) byId.set(item.meeting_id, item);
        for (const local of prev) {
          if (!byId.has(local.meeting_id)) byId.set(local.meeting_id, local);
        }
        return Array.from(byId.values());
      });
      setMeetingsUnavailable(null);
    } else if (
      res.reason !== "RESOURCE_NOT_FOUND" &&
      res.reason !== "no_persona_meetings" &&
      res.reason !== "no_trader_meetings" &&
      res.reason !== "no_meetings"
    ) {
      setMeetingsUnavailable({ reason: res.reason, owner: res.owner });
    } else {
      setMeetingsUnavailable(null);
    }
  }, [workshopId]);

  useEffect(() => {
    if (!workshop) return;
    void refreshConvenedMeetings();
  }, [workshop, refreshConvenedMeetings]);

  const effectiveTopic = meetingTopic.trim() || composerValue.trim();
  const canConvene =
    writeAccess.writeAllowed &&
    writeAccess.interactionAllowed &&
    workshop?.status !== "concluded" &&
    !conveneBusy &&
    Boolean(effectiveTopic);

  const handleConvene = async () => {
    if (!canConvene) return;
    setConveneBusy(true);
    setConveneRefusal(null);
    const extraIds = customParticipantId
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    const requestedParticipants = Array.from(new Set([...meetingParticipants, ...extraIds]));
    try {
      const res = await conveneWorkshopMeeting(workshopId, {
        meeting_type: meetingType,
        topic: effectiveTopic,
        subject_ref: strategySpecIdentity?.strategyId ?? workshop?.subject?.ref,
        participants: requestedParticipants.length > 0 ? requestedParticipants : undefined,
        include_private_servant: includePrivateServant,
      });
      if (res.state === "ok") {
        setConveneReceipt(res.data);
        setConveneRefusal(null);
        setConvenedMeetings((prev) => [
          res.data,
          ...prev.filter((item) => item.meeting_id !== res.data.meeting_id),
        ]);
        void refreshConvenedMeetings();
      } else {
        setConveneReceipt(null);
        setConveneRefusal({ reason: res.reason, owner: res.owner });
      }
    } finally {
      setConveneBusy(false);
    }
  };

  return (
    <section
      className="space-y-2 border-t border-border pt-2"
      data-testid="workshop-deliberative-meetings"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
            Deliberative Persona Meetings
          </span>
          <span className="text-[10px] text-muted-foreground">
            paper · execution_authority: none · M9 cap ≤ 5
          </span>
        </div>
        <a
          className="text-[11px] font-medium text-indigo-400 underline"
          data-testid="workshop-committee-link"
          href="/agora/committee"
        >
          Open Committee Board
        </a>
      </div>

      <div className="grid grid-cols-1 gap-2 sm:grid-cols-3 text-xs">
        <label className="flex flex-col gap-1 text-[11px] text-muted-foreground">
          <span>Meeting Type</span>
          <select
            className="h-7 rounded border border-border bg-card px-2 text-xs text-foreground"
            data-testid="workshop-meeting-type-select"
            value={meetingType}
            onChange={(e) => setMeetingType(e.target.value as DeliberativeMeetingType)}
          >
            {DELIBERATIVE_MEETING_TYPE_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        </label>

        <label className="flex flex-col gap-1 text-[11px] text-muted-foreground sm:col-span-2">
          <span>Meeting Topic / Agenda</span>
          <input
            type="text"
            className="h-7 rounded border border-border bg-card px-2 text-xs text-foreground"
            data-testid="workshop-meeting-topic-input"
            placeholder="Discuss strategy evolution, parameters, or attribution..."
            value={meetingTopic}
            onChange={(e) => setMeetingTopic(e.target.value)}
          />
        </label>
      </div>

      <div className="flex flex-wrap items-center gap-3 rounded border border-border bg-muted/40 p-2 text-xs">
        <label className="flex items-center gap-1.5 font-medium text-indigo-300 cursor-pointer">
          <input
            type="checkbox"
            checked={includePrivateServant}
            data-testid="workshop-meeting-include-servant"
            onChange={(e) => setIncludePrivateServant(e.target.checked)}
          />
          <span>Include own private servant (納入自己的私人交易僕人)</span>
        </label>

        <div className="flex flex-wrap items-center gap-3" data-testid="workshop-meeting-participants">
          {eligibleParticipants.map((persona) => {
            const isServant =
              persona.persona_id.toLowerCase().includes("servant") ||
              persona.display_name.toLowerCase().includes("servant");
            const checked = meetingParticipants.includes(persona.persona_id);
            return (
              <label
                key={persona.persona_id}
                className="flex items-center gap-1 text-xs text-foreground cursor-pointer"
                data-testid={`workshop-meeting-participant-label-${persona.persona_id}`}
              >
                <input
                  type="checkbox"
                  checked={checked}
                  data-testid={`workshop-meeting-participant-${persona.persona_id}`}
                  onChange={(e) => {
                    setParticipantsTouched(true);
                    setMeetingParticipants((prev) =>
                      e.target.checked
                        ? Array.from(new Set([...prev, persona.persona_id]))
                        : prev.filter((id) => id !== persona.persona_id),
                    );
                  }}
                />
                <span>
                  {`${persona.display_name} (${persona.persona_id})${isServant ? " · Own Private Servant" : ""}`}
                </span>
              </label>
            );
          })}
        </div>

        <input
          type="text"
          aria-label="Additional participant IDs"
          className="h-6 rounded border border-border bg-card px-2 text-[11px] text-foreground"
          data-testid="workshop-meeting-custom-participant-input"
          placeholder="Participant ID override (optional)"
          value={customParticipantId}
          onChange={(e) => setCustomParticipantId(e.target.value)}
        />

        <Button
          variant="outline"
          size="sm"
          className="h-7 text-xs font-medium bg-indigo-500/15 text-indigo-300 border-indigo-500/30 hover:bg-indigo-500/25"
          data-testid="workshop-convene-meeting-btn"
          disabled={!canConvene}
          type="button"
          onClick={() => void handleConvene()}
        >
          + Convene Deliberative Meeting
        </Button>
      </div>

      {conveneRefusal ? (
        <div
          role="alert"
          className="rounded border border-rose-500/35 bg-rose-500/10 p-2 text-xs text-rose-200"
          data-testid="workshop-meeting-refusal"
        >
          <span className="font-semibold">Meeting convening refused: </span>
          <code data-testid="workshop-meeting-refusal-reason">{conveneRefusal.reason}</code>
          {conveneRefusal.owner ? <span> · owner: <code>{conveneRefusal.owner}</code></span> : null}
        </div>
      ) : null}

      {conveneReceipt ? (
        <div
          className="rounded border border-emerald-500/30 bg-emerald-500/10 p-2 text-xs text-emerald-200 space-y-1"
          data-testid="workshop-meeting-receipt"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span>
              <strong>Convened:</strong> <code>{conveneReceipt.meeting_id}</code> ·{" "}
              <code>{conveneReceipt.meeting_type}</code> · {conveneReceipt.status}
            </span>
            <span>paper · execution_authority: {conveneReceipt.execution_authority ?? "none"}</span>
          </div>
        </div>
      ) : null}

      {meetingsUnavailable ? (
        <div
          role="status"
          className="rounded border border-amber-500/35 bg-amber-500/10 p-2 text-xs text-amber-200"
          data-testid="workshop-meetings-unavailable"
        >
          Meetings read unavailable: <code>{meetingsUnavailable.reason}</code>
        </div>
      ) : null}

      {convenedMeetings.length > 0 ? (
        <ul className="space-y-1.5" data-testid="workshop-convened-meetings">
          {convenedMeetings.map((m) => (
            <li
              key={m.meeting_id}
              className="rounded border border-border bg-muted/30 p-2 text-xs space-y-1"
              data-testid={`workshop-convened-meeting-${m.meeting_id}`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  <code className="font-semibold text-foreground">{m.meeting_id}</code>
                  <span className="rounded bg-indigo-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-indigo-300">
                    {m.meeting_type}
                  </span>
                  <span className="text-muted-foreground">{m.status}</span>
                  {m.outcome ? <span className="text-muted-foreground">· {m.outcome}</span> : null}
                  {m.topic || m.agenda ? (
                    <span className="font-medium text-foreground">· {m.topic ?? m.agenda}</span>
                  ) : null}
                </div>
                <span className="text-[10px] text-muted-foreground">
                  paper · execution_authority: {m.execution_authority ?? "none"}
                </span>
              </div>
              <div
                className="flex flex-wrap items-center gap-1.5"
                data-testid={`workshop-convened-meeting-${m.meeting_id}-participants`}
              >
                <span className="text-[11px] text-muted-foreground">Participants:</span>
                {(m.participants ?? []).map((p) => {
                  const pid = participantIdOf(p);
                  const servant = isServantParticipant(p);
                  return (
                    <span
                      key={pid}
                      className={cn(
                        "rounded border px-1.5 py-0.5 text-[11px] font-mono",
                        servant
                          ? "border-emerald-500/30 bg-emerald-500/15 text-emerald-300"
                          : "border-border bg-card text-foreground",
                      )}
                    >
                      {pid}
                      {servant ? " (own private servant)" : ""}
                    </span>
                  );
                })}
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-[11px] text-muted-foreground" data-testid="workshop-convened-meetings-empty">
          {workshopCopy(
            "agora.workshop.meetings.emptyNoTraderMeetings",
            "目前尚無審議會議紀錄（當策略完成初步建模並觸發週期或條件審議時，會議紀錄將顯示於此）。",
          )}
        </p>
      )}
    </section>
  );
}

export function WorkshopSessionView({ governedProposalId, workshopId, onAddToTradingRoom, entry }: WorkshopSessionViewProps): JSX.Element {
  const writeAccess = useAgoraWriteAccess();
  const contextResolutionSessionRef = useRef<string | null>(null);
  const activeWorkshopIdRef = useRef<string | null>(workshopId);
  activeWorkshopIdRef.current = workshopId;
  useEffect(() => () => {
    activeWorkshopIdRef.current = null;
  }, []);
  const contextResolutionSessionId = useCallback((): string => {
    if (contextResolutionSessionRef.current) return contextResolutionSessionRef.current;
    if (!globalThis.crypto?.randomUUID) {
      throw new Error("Secure context resolution session identity support is unavailable in this browser.");
    }
    contextResolutionSessionRef.current = globalThis.crypto.randomUUID();
    return contextResolutionSessionRef.current;
  }, []);

  const [workshop, setWorkshop] = useState<StrategyWorkshop | null>(null);
  const [completeness, setCompleteness] = useState<WorkshopCompleteness | null>(null);
  const [readiness, setReadiness] = useState<WorkshopReadinessAssessment | null>(null);
  const [workshopEvents, setWorkshopEvents] = useState<WorkshopStreamEvent[]>([]);
  const [composerValue, setComposerValue] = useState("");
  const [dailyInteractions, setDailyInteractions] = useState<DailyInteraction[]>([]);
  const [dailyRuntimeState, setDailyRuntimeState] = useState<DailyRuntimeState>("loading");
  const [dailyRuntimeMessage, setDailyRuntimeMessage] = useState<string | null>(null);
  const [messageReceiptState, setMessageReceiptState] = useState<"none" | "accepted" | "processing" | "succeeded" | "failed">("none");
  const [personaReceiptState, setPersonaReceiptState] = useState<"none" | "submitting" | "succeeded" | "failed" | "degraded">("none");
  const [reconstructionState, setReconstructionState] = useState<"none" | "admitted" | "completed" | "failed">("none");
  const [reconstructionId, setReconstructionId] = useState<string | null>(null);
  const [reconstructionFailureReason, setReconstructionFailureReason] = useState<string | null>(null);
  const [decisionSubmitting, setDecisionSubmitting] = useState(false);
  const [strategySpecIdentity, setStrategySpecIdentity] = useState<StrategySpecIdentity | null>(null);
  const [versionResources, setVersionResources] = useState<WorkshopVersionResource[]>([]);
  const [selectedVersionId, setSelectedVersionId] = useState<string | null>(null);
  const [compareCandidateVersionId, setCompareCandidateVersionId] = useState<string | null>(null);
  const [personaAddonEnabled, setPersonaAddonEnabled] = useState(true);

  // Custom states for interaction
  const [selectedMode, setSelectedMode] = useState<WorkshopInteractionMode>(entry?.mode ?? "ask");
  const [pickerSelectionType, setPickerSelectionType] = useState<WorkshopParticipantPicker>(entry?.picker ?? (entry?.participantIds?.length ? "named" : "recommended"));
  const [selectedParticipants, setSelectedParticipants] = useState<string[]>(entry?.participantIds ?? []);
  const [eligibleParticipants, setEligibleParticipants] = useState<PersonaEligibility[]>([]);
  const [excludedParticipants, setExcludedParticipants] = useState<PersonaEligibility[]>([]);
  const [eligibilityLoading, setEligibilityLoading] = useState(false);
  const [eligibilityError, setEligibilityError] = useState<string | null>(null);
  const eligibilityGenerationRef = useRef(0);
  const [eligibilityResolvedMode, setEligibilityResolvedMode] = useState<WorkshopInteractionMode | null>(null);
  const [resolvedContext, setResolvedContext] = useState<ResolvedInteractionContext | null>(null);
  const [contextResolving, setContextResolving] = useState(false);
  const [contextError, setContextError] = useState<string | null>(null);
  const [contextRetryGeneration, setContextRetryGeneration] = useState(0);
  const contextGenerationRef = useRef(0);
  
  const [cardState, dispatch] = useReducer(cardReducer, {
    cards: [],
    lastEventId: null,
  });

  const [sendLoading, setSendLoading] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const [sessionLoading, setSessionLoading] = useState(false);
  const [mobilePane, setMobilePane] = useState<"conversation" | "readiness">("conversation");
  const [mobileComposerOptionsOpen, setMobileComposerOptionsOpen] = useState(false);
  // FE-AGORA-SCROLL-OWNERS-20261201: on desktop the composer stays the V10
  // size (servant bar + input row); the optional tools sit behind one toggle.
  const [desktopComposerToolsOpen, setDesktopComposerToolsOpen] = useState(false);

  const refreshDailyInteractions = useCallback(async () => {
    try {
      const items = await listDailyInteractions(workshopId);
      setDailyInteractions(items);
      setDailyRuntimeState("ready");
      setDailyRuntimeMessage(null);
    } catch (error) {
      setDailyInteractions([]);
      if (error instanceof DailyInteractionUnsupportedError) {
        setDailyRuntimeState("unsupported");
        setDailyRuntimeMessage(error.message);
      } else {
        setDailyRuntimeState("error");
        setDailyRuntimeMessage(error instanceof Error ? error.message : "Authoritative daily interaction readback failed.");
      }
    }
  }, [workshopId]);

  // Initial data load — performs exactly one canonical Workshop projection GET
  useEffect(() => {
    let cancelled = false;
    setSessionLoading(true);
    setStrategySpecIdentity(null);

    Promise.all([
      getWorkshop(workshopId)
        .then((ws) => { if (!cancelled) setWorkshop(ws || null); })
        .catch(() => { if (!cancelled) setWorkshop(null); }),
      getWorkshopCompleteness(workshopId)
        .then((c) => { if (!cancelled) setCompleteness(c || null); })
        .catch(() => { if (!cancelled) setCompleteness(null); }),
      getWorkshopReadiness(workshopId)
        .then((r) => { if (!cancelled) setReadiness(r || null); })
        .catch(() => { if (!cancelled) setReadiness(null); }),
      listWorkshopCards(workshopId)
        .then((items) => {
          if (cancelled) return;
          const safeItems = items || [];
          dispatch({ type: "RESET", cards: safeItems });
          const latestReconstruction = safeItems
            .filter(isReconstructionCard)
            .sort((left, right) => right.sequence_no - left.sequence_no)[0];
          if (latestReconstruction?.status === "completed") {
            setReconstructionState("completed");
            setReconstructionFailureReason(null);
          } else if (latestReconstruction?.status === "failed") {
            setReconstructionState("failed");
            setReconstructionFailureReason(extractFailureReasonFromCard(latestReconstruction));
          } else if (latestReconstruction?.status === "running") {
            setReconstructionState("admitted");
          }
        })
        .catch(() => { if (!cancelled) dispatch({ type: "RESET", cards: [] }); }),
      listWorkshopEvents(workshopId)
        .then((response) => { if (!cancelled) setWorkshopEvents(response?.items ?? []); })
        .catch(() => { if (!cancelled) setWorkshopEvents([]); }),
      listWorkshopVersions(workshopId)
        .then((versions) => {
          if (cancelled) return;
          setStrategySpecIdentity(canonicalStrategySpecIdentity(versions));
          setVersionResources(versions?.data?.versions ?? []);
          setSelectedVersionId(versions?.data?.selected_version_id ?? null);
        })
        .catch(() => {
          if (cancelled) return;
          setStrategySpecIdentity(null);
          setVersionResources([]);
          setSelectedVersionId(null);
        }),
    ]).finally(() => {
      if (!cancelled) setSessionLoading(false);
    });

    return () => {
      cancelled = true;
    };
  }, [workshopId]);

  useEffect(() => {
    setDailyRuntimeState("loading");
    void refreshDailyInteractions();
  }, [refreshDailyInteractions]);

  useEffect(() => {
    if (!dailyInteractions.some((item) => item.status === "queued" || item.status === "running")) return;
    const timer = window.setInterval(() => void refreshDailyInteractions(), 3000);
    return () => window.clearInterval(timer);
  }, [dailyInteractions, refreshDailyInteractions]);

  const refreshEligibility = useCallback(async (
    mode: WorkshopInteractionMode,
    preferred: string[] = selectedParticipants,
    picker: WorkshopParticipantPicker = pickerSelectionType,
  ) => {
    if (!workshop) return;
    const generation = ++eligibilityGenerationRef.current;
    setEligibilityLoading(true);
    setEligibilityError(null);
    setEligibilityResolvedMode(null);
    try {
      const result = await interaction.participants({
        workshop_id: workshopId,
        mode: eligibilityMode(mode),
        environment: normalizedEnvironment(workshop, entry),
        required_capability: "persona_opinion",
      });
      if (generation !== eligibilityGenerationRef.current) return;
      setEligibleParticipants(result.data.included);
      setExcludedParticipants(result.data.excluded);
      const picked = mode === "compare"
        ? selectCompareParticipants(result.data.included, preferred, entry?.mode === "compare" ? entry.participantIds?.[0] : undefined)
        : pickerParticipants(picker, result.data.included, preferred);
      setSelectedParticipants((current) => sameOrderedIds(current, picked) ? current : picked);
      setEligibilityResolvedMode(mode);
    } catch (error) {
      if (generation !== eligibilityGenerationRef.current) return;
      setEligibleParticipants([]);
      setExcludedParticipants([]);
      setSelectedParticipants((current) => current.length === 0 ? current : []);
      setEligibilityError(error instanceof Error ? error.message : "Participant eligibility is unavailable.");
      setEligibilityResolvedMode(mode);
    } finally {
      if (generation === eligibilityGenerationRef.current) setEligibilityLoading(false);
    }
  }, [entry, pickerSelectionType, selectedParticipants, workshop, workshopId]);

  useEffect(() => {
    if (!workshop) return;
    void refreshEligibility(selectedMode, entry?.participantIds ?? selectedParticipants, pickerSelectionType);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workshop, workshopId]);

  useEffect(() => {
    const generation = ++contextGenerationRef.current;
    let cancelled = false;
    const isCurrent = () => !cancelled && generation === contextGenerationRef.current;

    if (!workshop
      || eligibilityLoading
      || eligibilityResolvedMode !== selectedMode
      || selectedParticipants.length === 0) {
      setResolvedContext(null);
      setContextResolving(false);
      setContextError(null);
      return () => { cancelled = true; };
    }
    let request: ResolveContextRequest;
    try {
      request = interactionResolveRequest(workshop, workshopId, selectedParticipants, selectedMode, entry);
    } catch (error) {
      setResolvedContext(null);
      setContextResolving(false);
      setContextError(error instanceof Error ? error.message : "Authoritative context request could not be built.");
      return () => { cancelled = true; };
    }
    setContextResolving(true);
    setContextError(null);
    setResolvedContext(null);
    let resolutionSessionId: string;
    try {
      resolutionSessionId = contextResolutionSessionId();
    } catch (error) {
      setContextResolving(false);
      setContextError(error instanceof Error ? error.message : "Secure context resolution session identity is unavailable.");
      return;
    }
    interaction.resolveContext(request, { resolutionSessionId })
      .then((response) => {
        if (!isCurrent()) return;
        setResolvedContext(resolvedInteractionContext({
          workshopId, request, entry, response: response.data,
        }));
      })
      .catch((error) => {
        if (!isCurrent()) return;
        setResolvedContext(null);
        setContextError(error instanceof Error ? error.message : "Authoritative context resolution failed.");
      })
      .finally(() => { if (isCurrent()) setContextResolving(false); });
    return () => { cancelled = true; };
  }, [
    contextResolutionSessionId,
    contextRetryGeneration,
    eligibilityLoading,
    eligibilityResolvedMode,
    entry,
    selectedMode,
    selectedParticipants,
    workshop,
    workshopId,
  ]);

  const refreshCompleteness = useCallback(() => {
    getWorkshopCompleteness(workshopId)
      .then((c) => { setCompleteness(c || null); })
      .catch(() => { setCompleteness(null); });
  }, [workshopId]);

  const refreshReadiness = useCallback(() => {
    getWorkshopReadiness(workshopId)
      .then((r) => { setReadiness(r || null); })
      .catch(() => { setReadiness(null); });
  }, [workshopId]);

  const refreshCards = useCallback(() => {
    listWorkshopCards(workshopId)
      .then((items) => {
        dispatch({ type: "RESET", cards: items });
        const latestReconstruction = items
          .filter(isReconstructionCard)
          .sort((left, right) => right.sequence_no - left.sequence_no)[0];
        if (latestReconstruction?.status === "completed") {
          setReconstructionState("completed");
          setReconstructionFailureReason(null);
        } else if (latestReconstruction?.status === "failed") {
          setReconstructionState("failed");
          setReconstructionFailureReason(extractFailureReasonFromCard(latestReconstruction));
        } else if (latestReconstruction?.status === "running") {
          setReconstructionState("admitted");
        }
      })
      .catch(() => undefined);
  }, [workshopId]);

  const refreshEvents = useCallback(() => {
    listWorkshopEvents(workshopId)
      .then((response) => setWorkshopEvents(response.items ?? []))
      .catch(() => undefined);
  }, [workshopId]);

  const refreshStrategySpec = useCallback(() => {
    try {
      void listWorkshopVersions(workshopId)
        .then((versions) => {
          if (activeWorkshopIdRef.current !== workshopId) return;
          setStrategySpecIdentity(canonicalStrategySpecIdentity(versions));
          setVersionResources(versions?.data?.versions ?? []);
          setSelectedVersionId(versions?.data?.selected_version_id ?? null);
        })
        .catch(() => {
          if (activeWorkshopIdRef.current !== workshopId) return;
          setStrategySpecIdentity(null);
          setVersionResources([]);
          setSelectedVersionId(null);
        });
    } catch {
      if (activeWorkshopIdRef.current === workshopId) {
        setStrategySpecIdentity(null);
        setVersionResources([]);
        setSelectedVersionId(null);
      }
    }
  }, [workshopId]);

  const handleRetryReconstruction = useCallback(async () => {
    if (!workshopId) return;
    setReconstructionState("admitted");
    setReconstructionId(null);
    setReconstructionFailureReason(null);
    try {
      const reconstruction = await reconstructWorkshopStrategy(workshopId);
      setReconstructionId(reconstructionIdentityFrom(reconstruction));
      setReconstructionState("completed");
      setReconstructionFailureReason(null);
      refreshCards();
      refreshCompleteness();
      refreshReadiness();
      refreshEvents();
      refreshStrategySpec();
    } catch (err) {
      setReconstructionId(null);
      setReconstructionState("failed");
      const errObj = recordFrom(err);
      const cause = typeof errObj.cause === "string" && errObj.cause.trim()
        ? errObj.cause.trim()
        : err instanceof Error && err.message.trim()
          ? err.message.trim()
          : "provider_error";
      setReconstructionFailureReason(cause);
      refreshCards();
    }
  }, [workshopId, refreshCards, refreshCompleteness, refreshEvents, refreshReadiness, refreshStrategySpec]);

  useEffect(() => {
    if (!workshop || !workshopId) return;
    if (consumePendingInitialReconstruction(workshopId)) {
      void handleRetryReconstruction();
    }
  }, [workshop, workshopId, handleRetryReconstruction]);

  const handleSubmitDecision = useCallback(
    async (decision: WorkshopDecisionRequest) => {
      if (!workshopId || decisionSubmitting || !writeAccess.interactionAllowed) return;
      setDecisionSubmitting(true);
      setSendError(null);
      try {
        const currentReadback = await getWorkshopWithEtag(workshopId);
        const idempotencyKey = globalThis.crypto?.randomUUID
          ? `decision-${globalThis.crypto.randomUUID()}`
          : undefined;
        await postWorkshopDecision(workshopId, decision, {
          ifMatch: currentReadback.etag,
          idempotencyKey,
        });
        await handleRetryReconstruction();
      } catch (err) {
        setSendError(err instanceof Error ? err.message : "Failed to submit decision");
      } finally {
        setDecisionSubmitting(false);
      }
    },
    [workshopId, decisionSubmitting, writeAccess.interactionAllowed, handleRetryReconstruction],
  );

  // SSE stream subscription — does not reconnect on every event
  useEffect(() => {
    const teardown = openWorkshopStream(
      workshopId,
      (event: WorkshopStreamEvent) => {
        dispatch({ type: "SET_LAST_EVENT_ID", id: event.event_id });
        switch (String(event.event_type)) {
          case "workshop.completeness.updated":
            refreshCompleteness();
            refreshCards();
            break;
          case "workshop.readiness.updated":
            refreshReadiness();
            refreshCards();
            break;
          case "workshop.servant.response.completed":
          case "research.plan.created":
          case "research.plan.approved":
          case "research.run.queued":
          case "research.run.progress":
          case "research.run.completed":
          case "research.run.failed":
          case "consultation.started":
          case "consultation.completed":
          case "workshop.patch.proposed":
          case "workshop.patch.validated":
          case "workshop.version.created":
            refreshCards();
            refreshEvents();
            refreshStrategySpec();
            break;
          case "interaction.queued":
          case "interaction.running":
          case "interaction.completed":
          case "interaction.degraded":
          case "interaction.failed":
          case "candidate.decision.recorded":
          case "candidate.validation.updated":
            void refreshDailyInteractions();
            refreshEvents();
            break;
          case "workshop.snapshot":
            refreshCards();
            refreshCompleteness();
            refreshReadiness();
            refreshEvents();
            refreshStrategySpec();
            void refreshDailyInteractions();
            break;
          default:
            break;
        }
      },
      {
        onResync: () => {
          refreshCards();
          refreshCompleteness();
          refreshReadiness();
          refreshEvents();
          refreshStrategySpec();
          void refreshDailyInteractions();
        },
      },
    );
    return teardown;
  }, [workshopId, refreshCards, refreshCompleteness, refreshDailyInteractions, refreshEvents, refreshReadiness, refreshStrategySpec]);

  const nextQuestion =
    cardState.cards
      .filter((c) => c.card_type === "next_question")
      .sort((a, b) => b.sequence_no - a.sequence_no)[0] ?? null;
  const completenessCard =
    cardState.cards
      .filter((c) => c.card_type === "completeness_update")
      .sort((a, b) => b.sequence_no - a.sequence_no)[0] ?? null;
  const nextQuestionText = (() => {
    if (!nextQuestion || nextQuestion.card_type !== "next_question") return null;
    const question = nextQuestion.payload?.question;
    return typeof question === "string" && question.trim() ? question.trim() : null;
  })();

  const handleSend = useCallback(
    async (text: string) => {
      const content = text.trim();
      if (!workshopId || !workshop || !content || sendLoading || !writeAccess.interactionAllowed) return;
      setSendLoading(true);
      setSendError(null);
      setMessageReceiptState("accepted");
      setPersonaReceiptState("none");
      let messageDurablyPosted = false;

      try {
        setMessageReceiptState("processing");
        const currentReadback = await getWorkshopWithEtag(workshopId);
        if (activeWorkshopIdRef.current !== workshopId) {
          throw workshopChangedBeforeMessageReadbackError();
        }
        if (currentReadback.workshop.status === "concluded") {
          throw new Error("This Workshop is concluded and cannot accept another message.");
        }
        const messageReceipt = await postWorkshopMessage(
          workshopId,
          { content },
          { ifMatch: currentReadback.etag },
        );
        const messageEventId = String(messageReceipt.event_id ?? "").trim();
        if (!messageEventId) {
          throw new Error("Workshop message receipt omitted its durable event id.");
        }

        const messageEvents = await readMessageEventUntilDurable(
          workshopId,
          messageEventId,
          () => activeWorkshopIdRef.current === workshopId,
        );
        setWorkshopEvents(messageEvents);
        messageDurablyPosted = true;
        setMessageReceiptState("succeeded");

        // Strategy reconstruction
        setReconstructionState("admitted");
        setReconstructionId(null);
        setReconstructionFailureReason(null);
        try {
          const reconstruction = await reconstructWorkshopStrategy(workshopId);
          setReconstructionId(reconstructionIdentityFrom(reconstruction));
          setReconstructionState("completed");
          setReconstructionFailureReason(null);
          refreshCards();
          refreshCompleteness();
          refreshReadiness();
          refreshEvents();
          refreshStrategySpec();
        } catch (reconErr) {
          setReconstructionId(null);
          setReconstructionState("failed");
          const errObj = recordFrom(reconErr);
          const cause = typeof errObj.cause === "string" && errObj.cause.trim()
            ? errObj.cause.trim()
            : reconErr instanceof Error && reconErr.message.trim()
              ? reconErr.message.trim()
              : "provider_error";
          setReconstructionFailureReason(cause);
        }

        // Servant-first default: when no Personas are selected (or Persona add-on is off),
        // complete the turn after durable servant message & strategy reconstruction.
        const hasRequiredDeepLinkPersonas = Boolean(entry?.participantIds && entry.participantIds.length > 0);
        if ((!personaAddonEnabled || pickerSelectionType === "none" || selectedParticipants.length === 0) && !hasRequiredDeepLinkPersonas) {
          setComposerValue("");
          refreshCards();
          refreshEvents();
          refreshCompleteness();
          refreshReadiness();
          return;
        }

        // Optional Persona interaction (or explicit deep-link Persona interaction)
        if (selectedParticipants.length === 0) {
          throw new Error("Choose at least one eligible Persona before submitting.");
        }
        if (!resolvedContext) {
          throw new Error(contextError ?? "Wait for authoritative context resolution before submitting.");
        }
        const requiredOriginal = entry?.mode === "compare" ? entry.participantIds?.[0] : undefined;
        if (selectedMode === "compare" && (selectedParticipants.length !== 2
          || new Set(selectedParticipants).size !== 2
          || (requiredOriginal && !selectedParticipants.includes(requiredOriginal)))) {
          throw new Error("Compare requires exactly two distinct eligible Personas and must retain the originally selected Persona.");
        }

        setPersonaReceiptState("submitting");

        const request = interactionResolveRequest(workshop, workshopId, selectedParticipants, selectedMode, entry);
        const resolved = await interaction.resolveContext(request, {
          resolutionSessionId: contextResolutionSessionId(),
        });
        const truth = resolvedInteractionContext({
          workshopId, request, entry, response: resolved.data,
        });
        if (truth.contextDigest !== resolvedContext.contextDigest
          || truth.environment !== resolvedContext.environment
          || truth.evidenceCutoff !== resolvedContext.evidenceCutoff
          || truth.sourceRoute !== resolvedContext.sourceRoute
          || truth.returnRoute !== resolvedContext.returnRoute
          || truth.tenantId !== resolvedContext.tenantId
          || truth.initialMode !== resolvedContext.initialMode
          || JSON.stringify(truth.contextRefs) !== JSON.stringify(resolvedContext.contextRefs)
          || JSON.stringify(truth.strategyRef ?? null) !== JSON.stringify(resolvedContext.strategyRef ?? null)
          || truth.decisionRef !== resolvedContext.decisionRef
          || truth.journalRef !== resolvedContext.journalRef
          || JSON.stringify(truth.positionRiskSnapshotRefs) !== JSON.stringify(resolvedContext.positionRiskSnapshotRefs)
          || JSON.stringify(truth.selectedPersonaIds) !== JSON.stringify(resolvedContext.selectedPersonaIds)
          || truth.focusedObject.kind !== resolvedContext.focusedObject.kind
          || truth.focusedObject.id !== resolvedContext.focusedObject.id
          || (truth.focusedObject.version ?? null) !== (resolvedContext.focusedObject.version ?? null)) {
          throw new Error("Authoritative context changed after the page resolved it. Refresh before submitting.");
        }
        const eligibility = await interaction.participants({
          workshop_id: workshopId,
          mode: eligibilityMode(selectedMode),
          environment: truth.environment,
          required_capability: "persona_opinion",
        });
        const eligibleIds = new Set(eligibility.data.included.map((item) => item.persona_id));
        if (!selectedParticipants.every((id) => eligibleIds.has(id))) {
          throw new Error("One or more selected Personas are no longer eligible. Refresh the participant list.");
        }
        const selectedSnapshots = selectedParticipants.map((id) => {
          const eligible = eligibility.data.included.find((item) => item.persona_id === id);
          return eligible ? participantSnapshot(eligible) : null;
        });
        if (selectedSnapshots.some((snapshot) => !snapshot)) {
          throw new Error("The BFF eligibility response did not include v1.9 immutable Persona snapshots. PINT-012 runtime support is required.");
        }
        const operatorId = writeAccess.actorId?.trim();
        if (!operatorId) {
          throw new Error("The authenticated BFF operator is required for an immutable v1.9 request.");
        }
        const tenantId = resolveSubmissionTenant(
          truth.tenantId,
          getAuthProvider().getTenantId(),
        );
        if (!globalThis.crypto?.randomUUID) {
          throw new Error("Secure request identity support is unavailable in this browser.");
        }
        const submittedAt = new Date().toISOString();
        const requestId = globalThis.crypto.randomUUID();
        if (selectedMode === "propose_action" && !truth.strategyRef?.version_id) {
          throw new Error("Propose requires a resolver-verified immutable strategy id and version.");
        }
        await submitDailyInteraction({
          workshop_id: workshopId,
          human_request: {
            request_id: requestId,
            operator_id: operatorId,
            mode: selectedMode,
            request_text: content,
            submitted_at: submittedAt,
            request_sha256: await sha256(content),
          },
          context_snapshot: {
            tenant_id: tenantId,
            source_route: truth.sourceRoute,
            focused_object: truth.focusedObject,
            context_refs: truth.contextRefs,
            strategy_ref: truth.strategyRef,
            decision_ref: truth.decisionRef,
            journal_ref: truth.journalRef,
            position_risk_snapshot_refs: truth.positionRiskSnapshotRefs,
            evidence_cutoff: truth.evidenceCutoff,
            selected_persona_ids: truth.selectedPersonaIds,
            initial_mode: truth.initialMode,
            return_route: truth.returnRoute,
            captured_at: submittedAt,
          },
          participants: selectedSnapshots as ParticipantSnapshot[],
        });
        setPersonaReceiptState("succeeded");
        setComposerValue("");
        refreshCards();
        refreshEvents();
        refreshCompleteness();
        refreshReadiness();
        void refreshDailyInteractions();
      } catch (err) {
        if (!messageDurablyPosted) {
          setMessageReceiptState("failed");
        } else {
          setPersonaReceiptState("failed");
        }
        setSendError(err instanceof Error ? err.message : "Failed to send message");
      } finally {
        setSendLoading(false);
      }
    },
    [
      workshopId,
      workshop,
      personaAddonEnabled,
      pickerSelectionType,
      selectedMode,
      selectedParticipants,
      sendLoading,
      writeAccess.interactionAllowed,
      writeAccess.actorId,
      entry,
      contextError,
      contextResolutionSessionId,
      resolvedContext,
      refreshCards,
      refreshCompleteness,
      refreshDailyInteractions,
      refreshEvents,
      refreshReadiness,
      refreshStrategySpec,
    ],
  );

  const composerInputDisabled = sendLoading
    || !writeAccess.interactionAllowed
    || workshop?.status === "concluded";
  const hasRequiredDeepLinkPersonas = Boolean(entry?.participantIds && entry.participantIds.length > 0);
  const requiresPersonaContext =
    hasRequiredDeepLinkPersonas ||
    (personaAddonEnabled && pickerSelectionType !== "none" && selectedParticipants.length > 0);
  const composerSubmitBlock = (() => {
    if (!writeAccess.interactionAllowed) return { code: "write_access_denied", message: writeAccess.interactionDisabledReason ?? "Persona interaction access is restricted." };
    if (workshop?.status === "concluded") return { code: "workshop_concluded", message: "This Workshop is concluded." };
    if (!workshop) return { code: "workshop_loading", message: "Loading the canonical Workshop before submission." };
    if (sendLoading) return { code: "submission_active", message: "Submitting the current Persona interaction." };
    if (requiresPersonaContext) {
      if (eligibilityLoading) return { code: "eligibility_loading", message: "Checking canonical Persona eligibility." };
      if (eligibilityError) return { code: "eligibility_error", message: `Persona eligibility is unavailable: ${eligibilityError}` };
      if (selectedParticipants.length === 0) return { code: "participants_empty", message: "Choose at least one eligible Persona before submitting." };
      if (contextResolving) return { code: "context_resolving", message: "Resolving authoritative Workshop context." };
      if (contextError) return { code: "context_error", message: `Authoritative context is unavailable: ${contextError}` };
      if (!resolvedContext) return { code: "context_pending", message: "Waiting for authoritative Workshop context." };
      if (selectedMode === "compare" && (selectedParticipants.length !== 2 || new Set(selectedParticipants).size !== 2)) {
        return { code: "compare_participants_invalid", message: "Compare requires exactly two distinct eligible Personas." };
      }
    } else if (eligibilityLoading && personaAddonEnabled && pickerSelectionType !== "none") {
      return { code: "eligibility_loading", message: "Checking canonical Persona eligibility." };
    }
    if (!composerValue.trim()) return { code: "draft_empty", message: "Enter a Persona interaction request before submitting." };
    return null;
  })();
  const canSubmitInteraction = composerSubmitBlock === null;

  return (
    <div
      data-testid="strategy-workshop-page-session"
      data-mobile-workshop-pane={mobilePane}
      className="flex h-full min-h-0 w-full flex-1 overflow-hidden bg-background text-foreground"
    >
      <div
        className="agora-mobile-only shrink-0 items-center gap-2 border-b border-border bg-card px-3 py-2"
        data-testid="workshop-mobile-pane-selector"
      >
        <button
          aria-pressed={mobilePane === "conversation"}
          className={mobilePane === "conversation" ? "rounded bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-[#f0ece4]" : "rounded border border-border px-3 py-1.5 text-xs font-semibold text-muted-foreground"}
          onClick={() => setMobilePane("conversation")}
          type="button"
        >
          Conversation
        </button>
        <button
          aria-pressed={mobilePane === "readiness"}
          className={mobilePane === "readiness" ? "rounded bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-[#f0ece4]" : "rounded border border-border px-3 py-1.5 text-xs font-semibold text-muted-foreground"}
          onClick={() => setMobilePane("readiness")}
          type="button"
        >
          Next question & readiness
        </button>
      </div>

      {/* Left: conversation + composer */}
      <div
        className="flex min-h-0 flex-1 flex-col overflow-hidden bg-background border-r border-border"
        data-mobile-pane-hidden={mobilePane !== "conversation"}
        data-testid="workshop-conversation-pane"
      >

        {/* Session header */}
        <div
          aria-label={`${workshopTitle(workshop)} status`}
          className="flex h-auto min-h-12 shrink-0 flex-wrap items-center justify-between gap-3 border-b border-border px-4 py-2 bg-card text-foreground z-10"
          data-testid="strategy-workshop-runtime-header"
        >
          <div className="flex flex-wrap items-center gap-3">
            <a
              className="flex items-center gap-1 text-xs text-foreground hover:text-indigo-400 font-medium transition-colors"
              href="/agora/strategy-workshop"
            >
              <ArrowLeft className="h-4 w-4" /> 工坊列表
            </a>
            <span className="text-muted-foreground">|</span>
            <span className="text-xs text-muted-foreground" data-testid="workshop-readiness-summary">
              {readinessSummary(readiness)}
            </span>
            <span className="text-xs text-muted-foreground" data-testid="workshop-card-summary">
              Cards: {cardState.cards.length}
            </span>
            <span className="text-xs text-muted-foreground" data-testid="workshop-event-summary">
              Events: {workshopEvents.length}
            </span>
          </div>
          <div className="flex items-center gap-2">
            {entry?.returnTo ? (
              <a className="text-xs font-medium text-indigo-400 underline" data-testid="workshop-return-link" href={entry.returnTo}>
                {entry.returnLabel ?? "Back to source"}
              </a>
            ) : null}
            <span className={cn(
              "rounded-full px-2.5 py-0.5 text-xs font-semibold uppercase tracking-wider",
              workshop?.status === "open"
                ? "bg-emerald-500/15 text-emerald-300 border border-emerald-500/30"
                : workshop?.status === "in_review"
                  ? "bg-amber-500/15 text-amber-300 border border-amber-500/30"
                  : "bg-muted text-foreground border border-border"
            )}>
              {workshop?.status ?? "Loading"}
            </span>
          </div>
        </div>

        {/* Contextual Consultation Banner */}
        {workshop?.metadata?.decision_event_id && (
          <div
            data-testid="consultation-context-banner"
            className="bg-indigo-500/10 border-b border-indigo-500/30 px-4 py-3 text-xs text-foreground shrink-0 flex flex-col gap-1.5"
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Bot className="h-4 w-4 text-indigo-400 shrink-0" />
                <span className="font-semibold text-sm">Contextual Consultation Active</span>
              </div>
              <a
                href={`/agora/trading-room/${workshop.metadata.strategy_id || ""}`}
                className="text-indigo-400 hover:text-indigo-300 underline font-medium"
              >
                Back to Trading Room
              </a>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 mt-1 bg-card p-2.5 rounded border border-border">
              <div>
                <strong>Decision Event ID:</strong> <span className="font-mono" data-testid="consultation-event-id">{workshop.metadata.decision_event_id as string}</span>
              </div>
              <div>
                <strong>Strategy Version:</strong> <span className="font-mono" data-testid="consultation-strategy-version">{(workshop.metadata.strategy_version as string) ?? "N/A"}</span>
              </div>
              {workshop.metadata.position_snapshot && (
                <div className="col-span-1 sm:col-span-2">
                  <strong>Position/Risk Snapshot:</strong>{" "}
                  <code className="text-[10px] bg-muted px-1 py-0.5 rounded font-mono block mt-1 overflow-x-auto whitespace-pre" data-testid="consultation-position-snapshot">
                    {JSON.stringify(workshop.metadata.position_snapshot, null, 2)}
                  </code>
                </div>
              )}
              {Array.isArray(workshop.metadata.evidence_refs) && (workshop.metadata.evidence_refs.length > 0) && (
                <div className="col-span-1 sm:col-span-2">
                  <strong>Evidence References:</strong>
                  <div className="flex flex-wrap gap-1.5 mt-1" data-testid="consultation-evidence-refs">
                    {(workshop.metadata.evidence_refs as { ref_type: string; ref_id: string }[]).map((ref, idx) => (
                      <span key={idx} className="bg-muted border border-border px-1.5 py-0.5 rounded text-[10px] text-foreground">
                        {ref.ref_type}: {ref.ref_id}
                      </span>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>
        )}

        {/* Lifecycle warnings */}
        {(dailyInteractions.some((item) => item.status === "degraded" || item.status === "failed") || !writeAccess.interactionAllowed || workshop?.status === "concluded") && (
          <div className="bg-amber-500/10 border-b border-amber-500/30 px-4 py-2 flex flex-col gap-1.5 text-xs text-amber-200 shrink-0">
            {dailyInteractions.some((item) => item.status === "degraded" || item.status === "failed") && (
              <div className="flex items-center gap-1.5" data-testid="warning-degraded">
                <AlertTriangle className="h-3.5 w-3.5 text-amber-400 shrink-0" />
                <span><strong>Provider degradation:</strong> One or more selected Personas failed. Successful independent opinions remain visible; no fallback opinion was fabricated.</span>
              </div>
            )}
            {!writeAccess.interactionAllowed && (
              <div className="flex items-center gap-1.5 text-rose-200 bg-rose-500/10 p-1.5 rounded border border-rose-500/30" data-testid="warning-denied">
                <ShieldAlert className="h-3.5 w-3.5 text-rose-400 shrink-0" />
                <span><strong>Access restricted:</strong> {writeAccess.interactionDisabledReason ?? "The authenticated BFF session does not permit Persona interaction writes."}</span>
              </div>
            )}
            {workshop?.status === "concluded" && (
              <div className="flex items-center gap-1.5 text-foreground bg-muted p-1.5 rounded border border-border">
                <XCircle className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
                <span>This workshop has been concluded. No further messages can be posted.</span>
              </div>
            )}
          </div>
        )}

        <div
          className="agora-mobile-only shrink-0 flex-col gap-1 border-b border-border bg-card px-3 py-2 text-foreground"
          data-testid="workshop-mobile-priority"
        >
          <span className="text-[10px] font-bold uppercase tracking-wide text-indigo-400">Next question</span>
          <span className="line-clamp-2 text-xs font-medium leading-5">
            {nextQuestionText ?? "Awaiting the next highest-value question."}
          </span>
        </div>

        {/* Conversation flow */}
        <div
          data-testid="workshop-conversation"
          className="min-h-0 flex-1 overflow-y-auto px-6 py-6 space-y-4 bg-background"
        >
          {sessionLoading && dailyRuntimeState === "loading" && (
            <div data-testid="workshop-session-loading" className="flex items-center justify-center py-20 text-muted-foreground gap-2">
              <span className="animate-spin rounded-full h-4 w-4 border-2 border-indigo-500 border-t-transparent" />
              Loading session cards…
            </div>
          )}

          {/* Canonical Cards list */}
          <div data-testid="workshop-cards-list" className="space-y-4">
            {cardState.cards
              .filter((c) => !["completeness_update", "persona_opinion", "opinion", "debate"].includes(c.card_type))
              .map((c) => (
                <WorkshopCardRenderer
                  key={c.card_id}
                  card={c}
                  decisionBusy={decisionSubmitting}
                  onRetryReconstruction={() => void handleRetryReconstruction()}
                  onSubmitDecision={(decision) => void handleSubmitDecision(decision)}
                  onContinueDiscussion={(cardId) => {
                    const targetCard = cardState.cards.find((item) => item.card_id === cardId);
                    if (targetCard) {
                      setComposerValue(`Regarding ${targetCard.title || targetCard.card_type}: `);
                    }
                  }}
                />
              ))}
          </div>

          {/* Version selection and comparison section (AC6) */}
          {versionResources.length > 0 && (
            <section
              className="space-y-3 rounded-lg border border-border bg-card p-3.5 text-xs"
              data-testid="workshop-versions-panel"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-semibold text-foreground">
                  {workshopCopy("agora.workshop.session.versionsHeader", "策略版本、修補與差異比較")}
                </span>
                <div className="flex flex-wrap items-center gap-1.5">
                  {versionResources.map((res) => {
                    const vId = res.version.workshop_version_id;
                    const isSelected = selectedVersionId === vId;
                    return (
                      <button
                        className={cn(
                          "rounded border px-2 py-1 text-[11px] font-medium transition-colors",
                          isSelected
                            ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-300"
                            : "border-border bg-muted/40 text-foreground hover:bg-muted",
                        )}
                        data-testid={`select-version-btn-${vId}`}
                        disabled={isSelected || !writeAccess.writeAllowed}
                        key={vId}
                        onClick={async () => {
                          try {
                            await selectWorkshopVersion(
                              workshopId,
                              res.version.sequence_no ?? vId,
                            );
                            setSelectedVersionId(vId);
                            setCompareCandidateVersionId(vId);
                            refreshStrategySpec();
                            refreshCompleteness();
                            refreshReadiness();
                          } catch (err) {
                            setSendError(err instanceof Error ? err.message : "Failed to select version");
                          }
                        }}
                        type="button"
                      >
                        v{res.version.sequence_no} ({vId})
                        {isSelected ? ` · ${workshopCopy("agora.workshop.session.selectedVersion", "目前選用版本")}` : ""}
                      </button>
                    );
                  })}
                </div>
              </div>
              {(() => {
                const baseRes = versionResources[0];
                const candRes =
                  versionResources.find((r) => r.version.workshop_version_id === (compareCandidateVersionId ?? selectedVersionId)) ??
                  versionResources[versionResources.length - 1] ??
                  baseRes;
                if (!baseRes || !candRes) return null;
                const compareCard = buildVersionCompareCard(workshopId, baseRes, candRes);
                return (
                  <div data-testid="workshop-version-compare-section">
                    <VersionCompareCard card={compareCard} />
                  </div>
                );
              })()}
            </section>
          )}

          {dailyInteractions.length > 0 ? (
            <DailyInteractionTimeline
              interactions={dailyInteractions}
              onRefresh={refreshDailyInteractions}
              runtimeMessage={dailyRuntimeMessage}
              runtimeState={dailyRuntimeState}
              writeAllowed={writeAccess.interactionAllowed}
            />
          ) : (
            <div data-testid="daily-interactions-empty" style={{ display: "none" }} />
          )}
          {!sessionLoading && governedProposalId ? (
            <ConnectedGovernedProposalCard key={governedProposalId} proposalId={governedProposalId} />
          ) : null}
        </div>

        {/* Composer section */}
        <div data-testid="servant-composer" className="border-t border-border bg-card p-3 shrink-0 flex flex-col gap-2">
          {/* Servant-first default bar & optional Persona consultation add-on toggle (AC2) */}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-primary/30 bg-primary/10 px-3 py-1.5 text-xs">
            <span className="font-semibold text-foreground" data-testid="servant-default-composer-badge">
              {workshopCopy(
                "agora.workshop.composer.servantDefaultBadge",
                "預設傳送給您的私人助理（無需先選 Persona）",
              )}
            </span>
            <button
              aria-pressed={personaAddonEnabled}
              className="rounded border border-border bg-card px-2.5 py-1 text-[11px] font-medium text-foreground hover:bg-muted"
              data-testid="persona-consult-addon-toggle"
              onClick={() => {
                setPersonaAddonEnabled((prev) => {
                  const next = !prev;
                  if (!next) {
                    setPickerSelectionType("none");
                    setSelectedParticipants([]);
                  } else {
                    setPickerSelectionType("recommended");
                    void refreshEligibility(selectedMode, [], "recommended");
                  }
                  return next;
                });
              }}
              type="button"
            >
              {personaAddonEnabled
                ? workshopCopy("agora.workshop.composer.personaAddonHide", "收合 Persona 諮詢設定")
                : workshopCopy(
                    "agora.workshop.composer.personaAddonToggle",
                    "選填附加：同步諮詢 Persona（Ask / Challenge / Compare / Propose / Reflect）",
                  )}
            </button>
            <button
              aria-controls="workshop-composer-tools"
              aria-expanded={desktopComposerToolsOpen}
              className="agora-desktop-only rounded border border-border bg-card px-2.5 py-1 text-[11px] font-medium text-foreground hover:bg-muted"
              data-testid="workshop-composer-tools-toggle"
              onClick={() => setDesktopComposerToolsOpen((open) => !open)}
              type="button"
            >
              {/* zh-TW literals until the locale owner adds
                  agora.workshop.composer.toolsToggle / toolsHide; src/i18n/locales
                  is held by another task and the Agora i18n guard rejects keys
                  that are missing from both catalogs. */}
              {desktopComposerToolsOpen ? "收合工坊工具" : "工坊工具：情境與模式、研究計畫、會議、指令"}
            </button>
          </div>

          <div
            className="flex flex-col gap-3"
            data-desktop-collapsed={!desktopComposerToolsOpen}
            data-testid="workshop-composer-tools"
            id="workshop-composer-tools"
          >

          <button
            aria-expanded={mobileComposerOptionsOpen}
            className="agora-mobile-only items-center justify-between rounded-md border border-border bg-muted px-3 py-2 text-xs font-semibold text-foreground"
            data-testid="workshop-composer-options-toggle"
            onClick={() => setMobileComposerOptionsOpen((open) => !open)}
            type="button"
          >
            <span>Mode, participants & context</span>
            <span aria-hidden="true">{mobileComposerOptionsOpen ? "−" : "+"}</span>
          </button>

          <div
            className="flex flex-col gap-3"
            data-mobile-collapsed={!mobileComposerOptionsOpen}
            data-testid="workshop-composer-options"
          >
          
          {/* Context Bar */}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-muted/40 p-2.5 text-[11px] text-muted-foreground border border-border shrink-0" data-testid="context-bar">
            <div className="flex flex-wrap items-center gap-3">
              <span className="flex items-center gap-1">
                <Layers className="h-3.5 w-3.5 text-muted-foreground" />
                <strong>Focused object:</strong> {resolvedContext ? `${resolvedContext.focusedObject.kind}:${resolvedContext.focusedObject.id}` : "resolving"}
              </span>
              <span className="text-muted-foreground">•</span>
              <span>
                <strong>Strategy version:</strong> {resolvedContext?.strategyRef?.version_id ?? "not supplied"}
              </span>
              <span className="text-muted-foreground">•</span>
              <span className="flex items-center gap-1">
                <span className="h-1.5 w-1.5 rounded-full bg-amber-500 animate-pulse" />
                <strong>Environment:</strong> {resolvedContext?.environment ?? "resolving"}
              </span>
            </div>
            <div className="flex items-center gap-3 text-muted-foreground">
              <span className="flex items-center gap-1">
                <Clock className="h-3.5 w-3.5 text-muted-foreground" />
                Evidence cutoff: {resolvedContext?.evidenceCutoff ?? "resolving"}
              </span>
            </div>
          </div>
          {contextError ? <p className="rounded border border-rose-500/35 bg-rose-500/10 p-2 text-xs font-semibold text-rose-200" data-testid="context-resolution-error" role="alert">{contextError}</p> : null}

          {/* Mode Selector & Participant Picker Row */}
          <div className="flex flex-wrap items-center justify-between gap-3 text-xs shrink-0">
            <div className="flex flex-wrap items-center gap-4">
              {/* Mode Selector */}
              <div className="flex flex-col gap-1">
                <label className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground" htmlFor="daily-interaction-mode">Interaction Mode</label>
                <Select
                  value={selectedMode}
                  onValueChange={(val: string) => {
                    const mode = val as WorkshopInteractionMode;
                    setSelectedMode(mode);
                    setEligibilityResolvedMode(null);
                    void refreshEligibility(mode, selectedParticipants, pickerSelectionType);
                  }}
                >
                  <SelectTrigger className="w-[160px] h-8 text-xs font-semibold bg-card border-border text-foreground" data-testid="mode-selector" id="daily-interaction-mode">
                    <SelectValue placeholder="Select mode" />
                  </SelectTrigger>
                  <SelectContent className="bg-popover border-border text-popover-foreground">
                    <SelectItem value="ask" className="text-xs">Ask (Explain & Analyse)</SelectItem>
                    <SelectItem value="challenge" className="text-xs">Challenge (Attack assumptions)</SelectItem>
                    <SelectItem value="compare" className="text-xs">Compare (Independent Views)</SelectItem>
                    <SelectItem value="propose_action" className="text-xs">Propose (Candidate Measure)</SelectItem>
                    <SelectItem value="reflect" className="text-xs">Reflect (Thesis vs Outcome)</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              {/* Participant Picker */}
              <div className="flex flex-col gap-1">
                <label className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground" htmlFor="daily-interaction-participants">Participants</label>
                <Select
                  value={pickerSelectionType}
                  onValueChange={(val: string) => {
                    const picker = val as WorkshopParticipantPicker;
                    setPickerSelectionType(picker);
                    try {
                      setEligibilityError(null);
                      setSelectedParticipants(selectedMode === "compare"
                        ? selectCompareParticipants(eligibleParticipants, selectedParticipants, entry?.mode === "compare" ? entry.participantIds?.[0] : undefined)
                        : pickerParticipants(picker, eligibleParticipants, selectedParticipants));
                    } catch (error) {
                      setEligibilityError(error instanceof Error ? error.message : "Unable to select comparison Personas.");
                    }
                  }}
                >
                  <SelectTrigger className="w-[200px] h-8 text-xs font-semibold bg-card border-border text-foreground" data-testid="participant-picker" id="daily-interaction-participants">
                    <SelectValue placeholder="Select panel" />
                  </SelectTrigger>
                  <SelectContent className="bg-popover border-border text-popover-foreground">
                    <SelectItem value="none" className="text-xs">
                      {workshopCopy("agora.workshop.composer.noPersonaSelected", "僅與私人助理對話（不附加 Persona）")}
                    </SelectItem>
                    <SelectItem value="recommended" className="text-xs">Recommended-or-Eligible Panel</SelectItem>
                    <SelectItem value="eligible-one" className="text-xs">First Eligible Persona</SelectItem>
                    <SelectItem value="eligible-two" className="text-xs">First Two Eligible Personas</SelectItem>
                    <SelectItem value="eligible-three" className="text-xs">First Three Eligible Personas</SelectItem>
                    <SelectItem value="named" className="text-xs">Named Personas (Select)</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>

            {/* Explanation box */}
            <div className="flex-1 min-w-[200px] max-w-[400px] bg-muted/40 border border-border p-2 rounded text-[11px] text-muted-foreground leading-normal" data-testid="eligibility-explanation">
              {eligibilityLoading ? "Checking Persona eligibility…" : eligibilityError ? `Eligibility unavailable: ${eligibilityError}` : (() => {
                const selected = selectedParticipants.length;
                const excluded = excludedParticipants.length;
                switch (pickerSelectionType) {
                  case "none":
                    return workshopCopy("agora.workshop.composer.noPersonaSelected", "僅與私人助理對話（不附加 Persona）");
                  case "recommended":
                    return `Recommended-or-Eligible Panel — up to ${selected} canonical eligible selected (recommended first when supplied); ${excluded} excluded by the capability gate.`;
                  case "eligible-one":
                    return `First Eligible Persona — ${selected} selected in canonical eligibility order.`;
                  case "eligible-two":
                    return `First Two Eligible Personas — ${selected} selected in canonical eligibility order.`;
                  case "eligible-three":
                    return `First Three Eligible Personas — ${selected} selected in canonical eligibility order.`;
                  case "named":
                    return `Named Personas — choose from ${eligibleParticipants.length} canonical eligible participant(s).`;
                  default:
                    return "";
                }
              })()}
            </div>
          </div>
          {selectedParticipants.length > 0 && (
            <div className="flex flex-wrap gap-2" aria-label="Selected Persona participants">
              {selectedParticipants.map((id) => (
                <span className="rounded-full border border-indigo-500/30 bg-indigo-500/15 px-2 py-1 text-[11px] font-medium text-indigo-300" key={id}>
                  {eligibleParticipants.find((persona) => persona.persona_id === id)?.display_name ?? id}
                </span>
              ))}
              {pickerSelectionType !== "named" && (
                <span className="self-center text-[11px] text-muted-foreground">Choose Named Personas above to adjust this panel.</span>
              )}
            </div>
          )}

          {/* Named Persona check boxes when Named is selected */}
          {pickerSelectionType === "named" && (
            <div className="flex flex-wrap gap-4 border border-border bg-muted/40 p-2.5 rounded shrink-0" data-testid="named-checkbox-panel">
              {eligibleParticipants.map((persona) => (
                <label className="flex items-center gap-2 text-xs font-medium text-foreground cursor-pointer" key={persona.persona_id}>
                  <input
                    type="checkbox"
                    checked={selectedParticipants.includes(persona.persona_id)}
                    disabled={selectedMode === "compare" && entry?.mode === "compare" && persona.persona_id === entry.participantIds?.[0]}
                    onChange={(event) => setSelectedParticipants((current) => {
                      if (selectedMode !== "compare") {
                        return event.target.checked ? Array.from(new Set([...current, persona.persona_id])) : current.filter((id) => id !== persona.persona_id);
                      }
                      const original = entry?.mode === "compare" ? entry.participantIds?.[0] : current[0];
                      if (!original || persona.persona_id === original) return current;
                      return event.target.checked ? [original, persona.persona_id] : current.filter((id) => id !== persona.persona_id);
                    })}
                    className="rounded border-border text-indigo-500 focus:ring-indigo-500"
                  />
                  <span title={`Capability snapshot: ${persona.capability_snapshot_id ?? "verified"}`}>{persona.display_name}</span>
                </label>
              ))}
              {excludedParticipants.map((persona) => (
                <span className="text-xs text-muted-foreground" key={persona.persona_id} title={persona.reasons.join(", ")}>
                  {persona.display_name} (Unavailable: {persona.reasons.join(", ")})
                </span>
              ))}
            </div>
          )}
          </div>

          <ResearchPlanPanel
            workshopId={workshopId}
            strategySpec={strategySpecIdentity ? { strategyId: strategySpecIdentity.strategyId, registryId: strategySpecIdentity.registryId } : null}
          />

          <WorkshopDeliberativeMeetingsSection
            workshopId={workshopId}
            workshop={workshop}
            strategySpecIdentity={strategySpecIdentity}
            eligibleParticipants={eligibleParticipants}
            composerValue={composerValue}
            writeAccess={writeAccess}
          />

          {/* Workshop Command Shortcuts */}
          <div className="flex flex-wrap items-center gap-2 border-t border-border pt-2 shrink-0" data-testid="workshop-command-buttons">
            <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground mr-1">Workshop Commands:</span>
            <Button
              variant="outline"
              size="sm"
              className="h-7 text-xs font-medium bg-muted/50 hover:bg-muted text-foreground border-border"
              data-testid="cmd-consult-btn"
              disabled={composerInputDisabled}
              onClick={async () => {
                setSendLoading(true);
                setMessageReceiptState("accepted");
                try {
                  setMessageReceiptState("processing");
                  await openWorkshopConsultation(workshopId, {
                    consultation_type: "committee",
                    subject: composerValue.trim() || "Red team consultation",
                    context_refs: selectedParticipants,
                  });
                  setMessageReceiptState("succeeded");
                  refreshCards();
                  refreshEvents();
                } catch (err) {
                  setMessageReceiptState("failed");
                  setSendError(err instanceof Error ? err.message : "Consultation failed");
                } finally {
                  setSendLoading(false);
                }
              }}
              type="button"
            >
              + Consultation
            </Button>
            <Button
              variant="outline"
              size="sm"
              className="h-7 text-xs font-medium bg-muted/50 hover:bg-muted text-foreground border-border"
              data-testid="cmd-version-btn"
              disabled={composerInputDisabled}
              onClick={async () => {
                const patchText = composerValue.trim();
                if (!patchText) {
                  setSendError(
                    workshopCopy(
                      "agora.workshop.session.patchEmptyError",
                      "版本修補內容不可為空；請先輸入修補說明或完成策略重建後再建立版本。",
                    ),
                  );
                  return;
                }
                setSendLoading(true);
                setMessageReceiptState("accepted");
                try {
                  setMessageReceiptState("processing");
                  await createWorkshopVersion(workshopId, {
                    reason: patchText,
                    patch: [{ op: "replace", path: "/notes", value: patchText }],
                  });
                  setMessageReceiptState("succeeded");
                  refreshCards();
                  refreshEvents();
                  refreshStrategySpec();
                } catch (err) {
                  setMessageReceiptState("failed");
                  setSendError(err instanceof Error ? err.message : "Create version failed");
                } finally {
                  setSendLoading(false);
                }
              }}
              type="button"
            >
              + Version Patch
            </Button>
            <Button
              variant="outline"
              size="sm"
              className="h-7 text-xs font-medium bg-muted/50 hover:bg-muted text-foreground hover:text-rose-300 border-border"
              data-testid="cmd-conclude-btn"
              disabled={composerInputDisabled}
              onClick={async () => {
                setSendLoading(true);
                setMessageReceiptState("accepted");
                try {
                  setMessageReceiptState("processing");
                  await concludeWorkshop(workshopId, {
                    conclusion_notes: composerValue.trim() || "Concluded strategy workshop",
                    approval_decision_id: governedProposalId ?? "",
                  });
                  setMessageReceiptState("succeeded");
                  refreshCards();
                  refreshEvents();
                  getWorkshop(workshopId).then((ws) => setWorkshop(ws || null));
                } catch (err) {
                  setMessageReceiptState("failed");
                  setSendError(err instanceof Error ? err.message : "Conclude workshop failed");
                } finally {
                  setSendLoading(false);
                }
              }}
              type="button"
            >
              Conclude Workshop
            </Button>
          </div>

          </div>

          {/* Distinct truthful receipts */}
          <div className="flex flex-wrap items-center gap-2 shrink-0 empty:hidden" data-testid="workshop-composer-receipts">
            {/* Durable Workshop message receipt state indicator */}
            {messageReceiptState !== "none" && (
              <div
                className={cn(
                  "inline-flex items-center gap-1.5 rounded px-2.5 py-1 text-xs font-semibold shrink-0",
                  messageReceiptState === "accepted" && "bg-sky-500/15 text-sky-300 border border-sky-500/30",
                  messageReceiptState === "processing" && "bg-amber-500/15 text-amber-300 border border-amber-500/30 animate-pulse",
                  messageReceiptState === "succeeded" && "bg-emerald-500/15 text-emerald-300 border border-emerald-500/30",
                  messageReceiptState === "failed" && "bg-rose-500/15 text-rose-300 border border-rose-500/30",
                )}
                data-message-receipt={messageReceiptState}
                data-testid="message-receipt-state"
              >
                <span>Receipt: {messageReceiptState}</span>
              </div>
            )}

            {/* Persona interaction receipt indicator */}
            {personaReceiptState !== "none" && (
              <div
                className={cn(
                  "inline-flex items-center gap-1.5 rounded px-2.5 py-1 text-xs font-semibold shrink-0",
                  personaReceiptState === "submitting" && "bg-indigo-500/15 text-indigo-300 border border-indigo-500/30 animate-pulse",
                  personaReceiptState === "succeeded" && "bg-emerald-500/15 text-emerald-300 border border-emerald-500/30",
                  personaReceiptState === "degraded" && "bg-amber-500/15 text-amber-300 border border-amber-500/30",
                  personaReceiptState === "failed" && "bg-rose-500/15 text-rose-300 border border-rose-500/30",
                )}
                data-persona-receipt={personaReceiptState}
                data-testid="persona-receipt-state"
              >
                <span>Persona: {personaReceiptState}</span>
              </div>
            )}

            {/* Strategy reconstruction receipt indicator */}
            {reconstructionState !== "none" && (
              <div
                className={cn(
                  "inline-flex flex-wrap items-center gap-1.5 rounded border px-2.5 py-1 text-xs font-semibold shrink-0",
                  reconstructionState === "admitted" && "border-amber-500/30 bg-amber-500/15 text-amber-300 animate-pulse",
                  reconstructionState === "completed" && "border-emerald-500/30 bg-emerald-500/15 text-emerald-300",
                  reconstructionState === "failed" && "border-rose-500/30 bg-rose-500/15 text-rose-300",
                )}
                data-reconstruction-state={reconstructionState}
                data-reconstruction-id={reconstructionId ?? undefined}
                data-testid="workshop-reconstruction-state"
              >
                <span>
                  {reconstructionState === "admitted"
                    ? "Strategy reconstruction admitted"
                    : reconstructionState === "completed"
                      ? "Strategy reconstruction result recorded"
                      : "Strategy reconstruction unavailable"}
                </span>
                {reconstructionState === "failed" && (
                  <>
                    {reconstructionFailureReason ? (
                      <code
                        className="rounded bg-rose-500/20 px-1.5 py-0.5 text-[11px] text-rose-200"
                        data-testid="workshop-reconstruction-failure-reason"
                      >
                        {reconstructionFailureReason}
                      </code>
                    ) : null}
                    <button
                      className="rounded border border-rose-500/40 bg-rose-500/20 px-2 py-0.5 text-[11px] font-semibold text-rose-100 hover:bg-rose-500/30"
                      data-testid="workshop-reconstruction-retry-btn"
                      onClick={() => void handleRetryReconstruction()}
                      type="button"
                    >
                      {workshopCopy("agora.workshop.session.reconstructRetryButton", "重試策略重建")}
                    </button>
                  </>
                )}
                {strategySpecIdentity ? (
                  <span data-testid="workshop-strategy-spec-identity">
                    StrategySpec {strategySpecIdentity.strategyId} · {strategySpecIdentity.registryId}
                    {strategySpecIdentity.version ? ` · ${strategySpecIdentity.version}` : ""}
                  </span>
                ) : reconstructionState === "completed" ? (
                  <span data-testid="workshop-strategy-spec-unavailable">
                    Canonical StrategySpec identity is not yet available.
                  </span>
                ) : null}
              </div>
            )}
          </div>

          {/* Composer Input Area. relative contains the sr-only label so it can
              never extend the document (FE-AGORA-SCROLL-OWNERS-20261201). */}
          <div className="relative flex gap-2" data-testid="servant-composer-input-row">
            <label className="sr-only" htmlFor="daily-interaction-request">Persona interaction request</label>
            <textarea
              className="flex-1 resize-none rounded-md border border-border bg-background px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500 focus:outline-none disabled:opacity-50"
              data-testid="servant-composer-input"
              disabled={composerInputDisabled}
              id="daily-interaction-request"
              placeholder={
                !writeAccess.interactionAllowed
                  ? "Access restricted..."
                  : workshopCopy(
                      "agora.workshop.composer.placeholder",
                      "直接向您的策略助理補充條件、回答高價值問題，或要求調整策略結構…",
                    )
              }
              rows={3}
              value={composerValue}
              onChange={(e) => setComposerValue(e.target.value)}
              onKeyDown={(e) => {
                if ((e.metaKey || e.ctrlKey) && e.key === "Enter" && canSubmitInteraction) {
                  e.preventDefault();
                  void handleSend(composerValue);
                }
              }}
            />
            <Button
              className="self-end bg-indigo-600 hover:bg-indigo-500 text-[#f0ece4] flex items-center gap-1.5 px-4 h-9 font-semibold disabled:opacity-50"
              data-testid="servant-composer-submit"
              disabled={!canSubmitInteraction}
              title={writeAccess.interactionDisabledReason ?? undefined}
              onClick={() => void handleSend(composerValue)}
              type="button"
            >
              {sendLoading ? (
                <span className="animate-spin rounded-full h-3 w-3 border-2 border-[#f0ece4] border-t-transparent" />
              ) : (
                <Send className="h-4 w-4" />
              )}
              送出
            </Button>
          </div>
          {composerSubmitBlock ? (
            <div
              className="flex items-center justify-between gap-3 rounded border border-amber-500/30 bg-amber-500/10 px-2 py-1.5 text-xs font-semibold text-amber-200"
              data-reason-code={composerSubmitBlock.code}
              data-testid="servant-composer-submit-disabled-reason"
              role="status"
            >
              <span>{composerSubmitBlock.message}</span>
              {composerSubmitBlock.code === "context_error" ? (
                <button
                  className="shrink-0 underline"
                  data-testid="servant-composer-context-retry"
                  onClick={() => {
                    setContextError(null);
                    setContextRetryGeneration((generation) => generation + 1);
                  }}
                  type="button"
                >
                  Retry context
                </button>
              ) : null}
            </div>
          ) : null}
          {writeAccess.interactionDisabledReason ? (
            <p className="text-xs font-semibold text-amber-300" data-testid="interaction-disabled-reason">
              {writeAccess.interactionDisabledReason}
            </p>
          ) : null}
          {sendError && (
            <p className="text-xs text-rose-400 font-semibold" data-testid="servant-composer-error">{sendError}</p>
          )}
        </div>
      </div>

      {/* Right: completeness rail + trading room CTA */}
      <div
        data-testid="completeness-rail"
        data-mobile-pane-hidden={mobilePane !== "readiness"}
        style={{
          width: 240,
          borderLeft: "1px solid #2a2e38",
          overflow: "hidden",
          display: "flex",
          flexDirection: "column",
        }}
        className="shrink-0 bg-card"
      >
        <div data-testid="completeness-rail-scroll" style={{ flex: 1, minHeight: 0, overflow: "auto" }}>
          <StrategyCompletenessRail
            completeness={completeness}
            completenessCard={completenessCard}
            decisionBusy={decisionSubmitting}
            nextQuestion={nextQuestion}
            onSubmitDecision={(decision) => void handleSubmitDecision(decision)}
            readiness={readiness}
          />
        </div>

        {/* Add to Trading Room — enabled only when trading_room gate ready AND handler provided */}
        <div
          style={{
            padding: "10px 12px",
            borderTop: "1px solid #2a2e38",
            flexShrink: 0,
          }}
          className="bg-card"
        >
          {(() => {
            const handoff = tradingRoomHandoffFromReadiness(readiness);
            const disabledReason = addToTradingRoomDisabledReason(readiness, handoff);
            const isActive = !!handoff && !!onAddToTradingRoom;
            return (
              <>
                <button
                  data-testid="add-to-trading-room-btn"
                  disabled={!isActive}
                  aria-disabled={!isActive}
                  title={disabledReason ?? undefined}
                  onClick={isActive ? () => onAddToTradingRoom?.(handoff) : undefined}
                  style={{
                    width: "100%",
                    padding: "7px 12px",
                    borderRadius: 6,
                    border: "none",
                    fontSize: 12,
                    fontWeight: 600,
                    cursor: isActive ? "pointer" : "not-allowed",
                    background: isActive ? "#1d4ed8" : "#2a2e38",
                    color: isActive ? "#f0ece4" : "#8c96a6",
                    transition: "background 0.15s",
                  }}
                >
                  Add to Trading Room
                </button>
                {disabledReason && (
                  <div
                    data-testid="add-to-trading-room-reason"
                    style={{ fontSize: 10, color: "#9ca3af", marginTop: 4, textAlign: "center" }}
                  >
                    {disabledReason}
                  </div>
                )}
              </>
            );
          })()}
        </div>
      </div>
    </div>
  );
}
