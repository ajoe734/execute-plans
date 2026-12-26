// Management Data Source Control Center BFF client (SD-SRCM-04).
// Reads use strict-live BFF endpoints; writes require liveWriteGated() and forbid inline secrets.

import { isStrictLiveFallback } from "./liveTransport";
import { strictLiveRead } from "./domainReads";
import { bffFetch } from "./client";
import { liveWriteGated } from "./writeGate";
import { paths } from "./paths";
import { idempotencyKey as mintIdemKey } from "./headers";
import { newCorrelationId } from "@/lib/v4/correlation";
import { BffError, makeBffError } from "./errors";
import type { ManagementListMeta } from "./dto";

export interface ConnectorDefinition {
  schema_version?: string;
  definition_id: string;
  adapter_token: string;
  adapter_version?: string;
  provider: string;
  source_kinds?: string[];
  source_types?: string[];
  source_classes?: string[];
  datasets?: string[];
  markets?: string[];
  auth_modes?: string[];
  fetch_modes?: string[];
  config_schema?: Record<string, unknown>;
  secret_fields?: string[];
  required_pit_fields?: string[];
  default_limits?: {
    max_records?: number;
    max_bytes?: number;
    timeout_seconds?: number;
  };
  allowed_host_patterns?: string[];
  definition_state: "supported" | "disabled_by_build" | "experimental" | string;
  disabled_reason?: string | null;
  deployment_sha?: string;
  test_manifest_ref?: string;
}

/** Dataset entry as served on instances: a plain name or a catalog object. */
export type DataSourceDatasetEntry =
  | string
  | {
      name?: string | null;
      label?: string | null;
      dataset?: string | null;
      normalized_dataset?: string | null;
      dataset_id?: string | null;
      id?: string | null;
    };

export interface DataSourceInstance {
  schema_version?: string;
  data_source_id: string;
  source_instance_id?: string;
  source_kind: string;
  definition_id: string;
  connector_id: string;
  provider: string;
  provider_account_ref?: string | null;
  source_class: string;
  datasets?: DataSourceDatasetEntry[];
  markets?: string[];
  license_scope?: string;
  secret_scope?: string;
  entitlement_tags?: string[];
  allowed_use?: string[];
  retention_policy_ref?: string;
  deletion_policy_ref?: string;
  freshness_sla_seconds?: number;
  sensitivity?: string;
  lifecycle_state: "configured_disabled" | "validated_disabled" | "canary_passed_disabled" | "enabled" | "degraded" | "disabled" | "retired" | string;
  revision?: number;
  created_by?: string;
  created_at?: string;
  updated_by?: string;
  updated_at?: string;
}

export interface SourceDesiredState {
  schema_version?: string;
  source_instance_id: string;
  revision?: number;
  desired_lifecycle: string;
  definition_id?: string;
  definition_deployment_sha?: string;
  connector_config?: {
    public?: Record<string, unknown>;
    secret_ref_id?: string | null;
    secret_scope?: string;
    [key: string]: unknown;
  };
  schedule?: {
    enabled: boolean;
    cadence?: string;
    timezone?: string;
    jitter_seconds?: number;
  };
  universe_policy_ref?: string;
  limits?: {
    max_records?: number;
    max_bytes?: number;
    timeout_seconds?: number;
  };
  allowed_hosts?: string[];
  last_command_receipt_id?: string;
  updated_at?: string;
}

/** BFF projection of the Collector host's offering verdict; `offered` is null when none was recorded. */
export interface SourceCollectorOffering {
  offered: boolean | null;
  reason: string | null;
  collector_status: string | null;
}

export interface SourceObservedState {
  schema_version?: string;
  source_instance_id: string;
  desired_revision?: number;
  observed_revision?: number;
  reconciliation_status?: "converged" | "reconciling" | "diverged" | "failed" | string;
  effective_lifecycle?: string;
  definition?: {
    definition_id?: string;
    deployment_sha?: string;
    state?: string;
  };
  credential_state?: "configured" | "not_required" | "missing" | "unavailable" | "unknown" | string;
  validation_state?: "passed" | "failed" | "pending" | "stale" | string;
  canary_state?: "passed" | "partial" | "failed" | "not_run" | string;
  health_state?: "fresh" | "stale" | "healthy" | "degraded" | "error" | string;
  freshness?: {
    last_success_at?: string;
    watermark?: string;
    age_seconds?: number;
    sla_seconds?: number;
    last_record_at?: string | null;
    last_ingested_at?: string | null;
  };
  last_run?: {
    ingest_run_id?: string;
    row_count?: number;
    rejected_count?: number;
    evidence_bundle_id?: string;
    search_snapshot_id?: string;
    /** Set to false by the controller when the Collector host does not offer the source. */
    collector_offered?: boolean;
    collector_status?: string;
    offering_reason?: string | null;
    paused_reason?: string | null;
  };
  collector_offering?: SourceCollectorOffering;
  dlq_unresolved_count?: number;
  quota?: Record<string, unknown>;
  usage?: Record<string, unknown>;
  dependent_refs?: string[];
  reasons?: string[];
  observed_at?: string;
}

export interface SourceAllowedActions {
  canValidate: boolean;
  canCanary: boolean;
  canEnable: boolean;
  canDisable: boolean;
  canDegrade: boolean;
  canResume: boolean;
  canChangeSchedule: boolean;
  canReplace: boolean;
  canRetire: boolean;
  blockedReasons: string[];
}

export interface ManagementDataSourceV2DTO {
  schema_version: "management_data_source.v2";
  source_instance_id: string;
  connector_id: string;
  provider: string;
  source_class: string;
  definition: ConnectorDefinition;
  instance: DataSourceInstance;
  desired: SourceDesiredState;
  observed: SourceObservedState;
  allowed_actions: SourceAllowedActions;
  allowedActions: SourceAllowedActions;
  offered?: boolean;
  offered_reason?: string | null;
  lineage_summary?: {
    datasets?: DataSourceDatasetEntry[];
    markets?: string[];
    universe_policy_ref?: string;
    /** Discovery projection: health incl. pause reasons, data.gov.tw attribution. */
    health?: Record<string, unknown> & { collector_offering?: SourceCollectorOffering };
    attribution?: { provider?: string; text?: string } | null;
  };
}

export interface SourceCommandReceipt {
  schema_version?: string;
  receipt_id: string;
  command_id: string;
  idempotency_key_hash?: string;
  source_instance_id: string;
  command_type: string;
  status: "accepted" | "running" | "succeeded" | "failed" | "rejected";
  before_revision?: number;
  after_revision?: number;
  effect_refs?: string[];
  readback?: {
    desired_revision?: number;
    observed_revision?: number;
    reconciliation_status?: string;
  };
  failure?: {
    code?: string;
    message?: string;
    details?: Record<string, unknown>;
  } | null;
  actor_id?: string;
  trace_id?: string;
  service_deployment_sha?: string;
  created_at?: string;
  completed_at?: string;
}

export interface SourceCanaryResult {
  canary_id: string;
  source_instance_id: string;
  definition_id?: string;
  definition_deployment_sha?: string;
  limits?: Record<string, unknown>;
  allowed_hosts?: string[];
  status: "passed" | "partial" | "failed" | string;
  stages?: Array<{ stage: string; status: string; timestamp?: string; detail?: string }>;
  ingest_run_id?: string;
  watermark?: string;
  row_count?: number;
  rejected_count?: number;
  evidence_bundle_id?: string;
  search_snapshot_id?: string;
  query_readback_ref?: string;
  license_scope?: string;
  entitlement_tags?: string[];
  started_at?: string;
  completed_at?: string;
}

export interface SourceObservation {
  source_instance_id: string;
  observed_revision: number;
  reconciliation_status: string;
  effective_lifecycle: string;
  health_state: string;
  observed_at: string;
  watermark?: string;
  row_count?: number;
  rejected_count?: number;
  freshness_age_seconds?: number;
  reasons?: string[];
}

export interface SourceDevelopmentNeed {
  schema_version: "source_development_need.v1";
  reason: string;
  definition_id?: string;
  provider?: string;
  source_class?: string;
  required_capabilities?: Record<string, unknown>;
  suggested_adapter_token?: string;
  timestamp?: string;
}

export interface CreateSourceInput {
  source_instance_id: string;
  definition_id: string;
  connector_id?: string;
  provider: string;
  source_class: string;
  datasets?: string[];
  markets?: string[];
  license_scope?: string;
  secret_scope?: string;
  entitlement_tags?: string[];
  allowed_use?: string[];
  retention_policy_ref?: string;
  deletion_policy_ref?: string;
  freshness_sla_seconds?: number;
  sensitivity?: string;
  connector_config?: {
    public?: Record<string, unknown>;
    secret_ref_id?: string | null;
    secret_scope?: string;
  };
  schedule?: {
    enabled: boolean;
    cadence?: string;
    timezone?: string;
    jitter_seconds?: number;
  };
  universe_policy_ref?: string;
  limits?: {
    max_records?: number;
    max_bytes?: number;
    timeout_seconds?: number;
  };
  allowed_hosts?: string[];
  reason?: string;
  idempotencyKey?: string;
  trace_id?: string;
}

export interface SourceActionCommandInput {
  sourceInstanceId: string;
  expectedRevision: number;
  reason: string;
  confirmation?: boolean;
  parameters?: Record<string, unknown>;
  idempotencyKey?: string;
  traceId?: string;
}

export interface ChangeScheduleInput {
  sourceInstanceId: string;
  expectedRevision: number;
  reason: string;
  schedule: {
    enabled: boolean;
    cadence?: string;
    timezone?: string;
    jitter_seconds?: number;
  };
  idempotencyKey?: string;
  traceId?: string;
}

export interface ReplaceSourceInput {
  sourceInstanceId: string;
  expectedRevision: number;
  reason: string;
  confirmation: boolean;
  replacementSourceId: string;
  idempotencyKey?: string;
  traceId?: string;
}

export interface RetireSourceInput {
  sourceInstanceId: string;
  expectedRevision: number;
  reason: string;
  confirmation: boolean;
  idempotencyKey?: string;
  traceId?: string;
}

const SECRET_KEYWORDS = new Set([
  "api_key",
  "apikey",
  "secret",
  "password",
  "token",
  "auth_token",
  "private_key",
  "secret_key",
  "secret_value",
]);

export function isValidSecretRefId(value: unknown): boolean {
  if (value === undefined || value === null || value === "") return true;
  if (typeof value !== "string") return false;
  return value.startsWith("vault://") || value.startsWith("env://") || value.startsWith("ref://");
}

export function assertNoRawSecrets(obj: unknown, path = ""): void {
  if (!obj || typeof obj !== "object") return;
  if (Array.isArray(obj)) {
    obj.forEach((item, index) => assertNoRawSecrets(item, `${path}[${index}]`));
    return;
  }
  for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
    const currPath = path ? `${path}.${k}` : k;
    const lowerKey = k.toLowerCase();

    if (
      (lowerKey === "secret_ref_id" ||
        lowerKey === "secretrefid" ||
        lowerKey === "secret_ref" ||
        lowerKey.endsWith("_secret_ref_id")) &&
      typeof v === "string" &&
      v !== ""
    ) {
      if (!isValidSecretRefId(v)) {
        throw new Error(
          `Invalid secret_ref_id at ${currPath}: secret_ref_id must start with explicit 'vault://', 'env://', or 'ref://' URI scheme. Raw value '${v}' is forbidden.`,
        );
      }
    }

    if (SECRET_KEYWORDS.has(lowerKey) && typeof v === "string") {
      if (!v.startsWith("env://") && !v.startsWith("vault://") && !v.startsWith("ref://") && v !== "") {
        throw new Error(
          `Raw secret material detected at ${currPath}: inline secrets are strictly forbidden; use secret_ref_id reference.`,
        );
      }
    }
    if (typeof v === "object" && v !== null) {
      assertNoRawSecrets(v, currPath);
    }
  }
}

function refuseStrictLiveWrite(correlationId: string): never {
  throw makeBffError({
    code: "FEATURE_DISABLED",
    message: "Live writes are unavailable: real writes are disabled or the session lacks write authority.",
    correlationId,
    details: { reason: "write_unavailable" },
  });
}

export function isV2DataSource(item: unknown): item is ManagementDataSourceV2DTO {
  return (
    typeof item === "object" &&
    item !== null &&
    (item as ManagementDataSourceV2DTO).schema_version === "management_data_source.v2"
  );
}

// ---------------------------------------------------------------------------
// READ OPERATIONS
// ---------------------------------------------------------------------------

export interface DataSourceCatalogRead {
  definitions: ConnectorDefinition[];
  count: number;
  status: string;
  source: string;
  policy_registry?: unknown;
  financial_data_source_catalog?: unknown;
  meta: ManagementListMeta;
}

export interface DataSourceDetailRead {
  data: ManagementDataSourceV2DTO;
  meta: ManagementListMeta;
}

export interface DataSourceRunsRead {
  observations: SourceObservation[];
  canaries: SourceCanaryResult[];
  meta: ManagementListMeta;
}

export interface DataSourceReceiptsRead {
  receipts: SourceCommandReceipt[];
  count: number;
  meta: ManagementListMeta;
}

export interface SourceCommandReceiptRead {
  receipt: SourceCommandReceipt;
  meta: ManagementListMeta;
}

const isObjectRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const asStr = (...values: unknown[]): string | undefined => {
  for (const value of values) {
    if (typeof value === "string" && value.trim()) {
      const trimmed = value.trim();
      if (!["nan", "undefined", "null"].includes(trimmed.toLowerCase())) {
        return trimmed;
      }
    }
    if (typeof value === "number" && Number.isFinite(value)) return String(value);
  }
  return undefined;
};

export type DataSourceSurfaceStatus = "ok" | "degraded" | "unavailable" | "loading";

export interface DataSourceSurfaceResolution {
  status: DataSourceSurfaceStatus;
  rawStatus: string;
  source: string;
  reasonCode?: string;
  rawReason?: string;
  message?: string;
  isUnavailable: boolean;
  isDegraded: boolean;
  isLegacyProjection: boolean;
  isAuthoritativeEmpty: boolean;
}

export function normalizeDataSourceReasonCode(rawReason?: string | null): string | undefined {
  const cleaned = asStr(rawReason);
  if (!cleaned) return undefined;
  const lower = cleaned.toLowerCase();
  if (
    lower.includes("v2 source management store is empty") ||
    lower === "empty_v2_store_legacy_projection" ||
    lower === "legacy_projection"
  ) {
    return "empty_v2_store_legacy_projection";
  }
  if (
    lower.includes("source-ingest registry is unavailable or unconfigured") ||
    lower === "source_ingest_registry_unavailable"
  ) {
    return "source_ingest_registry_unavailable";
  }
  if (
    lower.includes("source-ingest registry is readable but currently empty") ||
    lower === "source_ingest_registry_empty"
  ) {
    return "source_ingest_registry_empty";
  }
  if (
    lower.includes("management data sources are currently unavailable") ||
    lower === "management_data_sources_unavailable"
  ) {
    return "management_data_sources_unavailable";
  }
  return cleaned;
}

export function extractDataSourceEnvelopeItems<T = unknown>(input: unknown): T[] {
  const root = isObjectRecord(input) ? input : undefined;
  if (Array.isArray(root?.items)) return root.items as T[];
  const nestedData = isObjectRecord(root?.data) ? (root.data as Record<string, unknown>) : undefined;
  if (Array.isArray(nestedData?.items)) return nestedData.items as T[];
  return [];
}

export function resolveDataSourceSurfaceState(
  input: unknown,
  opts?: { loading?: boolean; itemCount?: number; hasLegacyItems?: boolean },
): DataSourceSurfaceResolution {
  const root = isObjectRecord(input) ? input : undefined;
  const nestedData = isObjectRecord(root?.data) ? (root.data as Record<string, unknown>) : undefined;
  const summary = isObjectRecord(nestedData?.summary)
    ? (nestedData.summary as Record<string, unknown>)
    : isObjectRecord(root?.summary)
      ? (root.summary as Record<string, unknown>)
      : undefined;
  const meta = isObjectRecord(root?.meta)
    ? (root.meta as Record<string, unknown>)
    : isObjectRecord(nestedData?.meta)
      ? (nestedData.meta as Record<string, unknown>)
      : undefined;
  const surfaces = isObjectRecord(meta?.surfaces)
    ? (meta.surfaces as Record<string, unknown>)
    : undefined;
  const dsSurface = isObjectRecord(surfaces?.data_sources)
    ? (surfaces.data_sources as Record<string, unknown>)
    : undefined;
  const degradation = isObjectRecord(meta?.degradation)
    ? (meta.degradation as Record<string, unknown>)
    : undefined;

  const rawItems = Array.isArray(root?.items)
    ? root.items
    : Array.isArray(nestedData?.items)
      ? nestedData.items
      : undefined;
  const itemCount = opts?.itemCount ?? (rawItems ? rawItems.length : 0);

  const statusCandidates = [
    dsSurface?.status,
    meta?.status,
    nestedData?.status,
    root?.status,
    summary?.status,
  ]
    .map((v) => asStr(v))
    .filter((v): v is string => Boolean(v));

  const sourceCandidates = [
    dsSurface?.source,
    meta?.source,
    nestedData?.source,
    root?.source,
    summary?.source,
  ]
    .map((v) => asStr(v))
    .filter((v): v is string => Boolean(v));

  const rawReason = asStr(
    dsSurface?.reason,
    meta?.reason,
    degradation?.reason,
    nestedData?.reason,
    root?.reason,
    summary?.reason,
  );
  const message = asStr(
    dsSurface?.message,
    meta?.message,
    degradation?.message,
    nestedData?.message,
    root?.message,
  );

  const lowerStatuses = statusCandidates.map((s) => s.toLowerCase());
  const lowerSources = sourceCandidates.map((s) => s.toLowerCase());

  const isLegacyProjection =
    lowerSources.includes("legacy_projection") || Boolean(opts?.hasLegacyItems);

  const hasUnavailableStatus =
    lowerStatuses.some((s) => s === "unavailable" || s === "error" || s === "failed") ||
    (lowerStatuses.length === 0 &&
      lowerSources.some((s) => s === "unavailable" || s === "missing"));

  const hasDegradedStatus =
    lowerStatuses.some(
      (s) => s === "degraded" || s === "partial" || s === "warning" || s === "stale",
    ) || isLegacyProjection;

  const effectiveSource = isLegacyProjection
    ? "legacy_projection"
    : sourceCandidates[0] ?? (root ? "service_client" : "unavailable");

  if (opts?.loading) {
    return {
      status: "loading",
      rawStatus: statusCandidates[0] ?? "loading",
      source: effectiveSource,
      reasonCode: normalizeDataSourceReasonCode(rawReason ?? message),
      rawReason,
      message,
      isUnavailable: false,
      isDegraded: false,
      isLegacyProjection,
      isAuthoritativeEmpty: false,
    };
  }

  if (!root || hasUnavailableStatus) {
    const fallbackUnavailableReason =
      effectiveSource.toLowerCase() === "missing"
        ? "not_configured"
        : "datasource_unavailable";
    const reasonCode =
      normalizeDataSourceReasonCode(rawReason) ??
      normalizeDataSourceReasonCode(message) ??
      fallbackUnavailableReason;
    return {
      status: "unavailable",
      rawStatus: statusCandidates[0] ?? "unavailable",
      source: effectiveSource,
      reasonCode,
      rawReason,
      message,
      isUnavailable: true,
      isDegraded: false,
      isLegacyProjection: false,
      isAuthoritativeEmpty: false,
    };
  }

  if (hasDegradedStatus) {
    const fallbackDegradedReason = isLegacyProjection
      ? "empty_v2_store_legacy_projection"
      : "degraded_source";
    const reasonCode =
      normalizeDataSourceReasonCode(rawReason) ??
      normalizeDataSourceReasonCode(message) ??
      fallbackDegradedReason;
    return {
      status: "degraded",
      rawStatus: statusCandidates[0] ?? "degraded",
      source: effectiveSource,
      reasonCode,
      rawReason,
      message,
      isUnavailable: false,
      isDegraded: true,
      isLegacyProjection,
      isAuthoritativeEmpty: false,
    };
  }

  const isAuthoritativeEmpty = itemCount === 0 && Array.isArray(rawItems);
  return {
    status: "ok",
    rawStatus: statusCandidates[0] ?? "ok",
    source: effectiveSource,
    reasonCode: normalizeDataSourceReasonCode(rawReason),
    rawReason,
    message,
    isUnavailable: false,
    isDegraded: false,
    isLegacyProjection: false,
    isAuthoritativeEmpty,
  };
}

const asBool = (value: unknown, fallback = false): boolean =>
  typeof value === "boolean" ? value : fallback;

const toStrList = (...values: unknown[]): string[] => {
  const out: string[] = [];
  for (const value of values) {
    if (Array.isArray(value)) {
      value.forEach((item) => {
        const next = asStr(item);
        if (next) out.push(next);
      });
    } else {
      const next = asStr(value);
      if (next) out.push(next);
    }
  }
  return Array.from(new Set(out));
};

export function normalizeManagementDataSourceDetail(
  raw: unknown,
  fallbackId?: string,
): ManagementDataSourceV2DTO {
  const root = isObjectRecord(raw) ? raw : {};
  const rawData = isObjectRecord(root.data) ? (root.data as Record<string, unknown>) : root;

  const def = isObjectRecord(rawData.definition) ? (rawData.definition as Record<string, unknown>) : {};
  const inst = isObjectRecord(rawData.instance) ? (rawData.instance as Record<string, unknown>) : {};
  const des = isObjectRecord(rawData.desired) ? (rawData.desired as Record<string, unknown>) : {};
  const obs = isObjectRecord(rawData.observed) ? (rawData.observed as Record<string, unknown>) : {};

  const sourceInstanceId =
    asStr(
      rawData.source_instance_id,
      rawData.data_source_id,
      inst.data_source_id,
      des.source_instance_id,
      obs.source_instance_id,
      fallbackId,
    ) ?? "unknown-source";

  const connectorId =
    asStr(
      rawData.connector_id,
      inst.connector_id,
      def.definition_id,
      rawData.provider,
      inst.provider,
      def.provider,
    ) ?? sourceInstanceId;

  const provider = asStr(rawData.provider, inst.provider, def.provider) ?? "unknown";
  const sourceClass = asStr(rawData.source_class, rawData.sourceClass, inst.source_class) ?? "market";

  const rawAllowed = (rawData.allowed_actions ?? rawData.allowedActions ?? {}) as Record<string, unknown>;
  const allowedActions: SourceAllowedActions = {
    canValidate: asBool(rawAllowed.canValidate ?? rawAllowed.can_validate, true),
    canCanary: asBool(rawAllowed.canCanary ?? rawAllowed.can_canary, false),
    canEnable: asBool(rawAllowed.canEnable ?? rawAllowed.can_enable, false),
    canDisable: asBool(rawAllowed.canDisable ?? rawAllowed.can_disable, false),
    canDegrade: asBool(rawAllowed.canDegrade ?? rawAllowed.can_degrade, false),
    canResume: asBool(rawAllowed.canResume ?? rawAllowed.can_resume, false),
    canChangeSchedule: asBool(rawAllowed.canChangeSchedule ?? rawAllowed.can_change_schedule, false),
    canReplace: asBool(rawAllowed.canReplace ?? rawAllowed.can_replace, false),
    canRetire: asBool(rawAllowed.canRetire ?? rawAllowed.can_retire, false),
    blockedReasons: toStrList(rawAllowed.blockedReasons, rawAllowed.blocked_reasons),
  };

  const definitionState = asStr(def.definition_state) ?? "unknown";
  const adapterToken = asStr(def.adapter_token) ?? "unknown";
  const definitionId = asStr(def.definition_id) ?? connectorId;

  const lifecycleState = asStr(inst.lifecycle_state) ?? "unknown";
  const instanceRevision = typeof inst.revision === "number" && inst.revision >= 1 ? inst.revision : undefined;

  const desiredLifecycle = asStr(des.desired_lifecycle) ?? "unknown";
  const desiredRevision = typeof des.revision === "number" && des.revision >= 1 ? des.revision : undefined;

  const effectiveLifecycle = asStr(obs.effective_lifecycle) ?? "unknown";
  const healthState = asStr(obs.health_state) ?? "unknown";
  const reconciliationStatus = asStr(obs.reconciliation_status) ?? "unknown";
  const credentialState = asStr(obs.credential_state) ?? "unknown";
  const observedRevision = typeof obs.observed_revision === "number" && obs.observed_revision >= 1 ? obs.observed_revision : undefined;
  const desiredObservedRevision = typeof obs.desired_revision === "number" && obs.desired_revision >= 1 ? obs.desired_revision : undefined;

  const definitionObj: ConnectorDefinition = {
    ...(isObjectRecord(rawData.definition) ? rawData.definition : {}),
    definition_id: definitionId,
    adapter_token: adapterToken,
    provider: asStr(def.provider, provider) ?? "unknown",
    definition_state: definitionState as ConnectorDefinition["definition_state"],
  };

  const instanceObj: DataSourceInstance = {
    ...(isObjectRecord(rawData.instance) ? rawData.instance : {}),
    data_source_id: sourceInstanceId,
    source_kind: asStr(inst.source_kind) ?? "data_source",
    definition_id: definitionId,
    connector_id: connectorId,
    provider,
    source_class: sourceClass,
    lifecycle_state: lifecycleState,
    ...(instanceRevision !== undefined ? { revision: instanceRevision } : {}),
  };
  if (instanceRevision === undefined) {
    delete (instanceObj as unknown as Record<string, unknown>).revision;
  }

  const desiredObj: SourceDesiredState = {
    ...(isObjectRecord(rawData.desired) ? rawData.desired : {}),
    source_instance_id: sourceInstanceId,
    desired_lifecycle: desiredLifecycle,
    ...(desiredRevision !== undefined ? { revision: desiredRevision } : {}),
  };
  if (desiredRevision === undefined) {
    delete (desiredObj as unknown as Record<string, unknown>).revision;
  }

  const observedObj: SourceObservedState = {
    ...(isObjectRecord(rawData.observed) ? rawData.observed : {}),
    source_instance_id: sourceInstanceId,
    effective_lifecycle: effectiveLifecycle,
    health_state: healthState,
    reconciliation_status: reconciliationStatus,
    credential_state: credentialState,
    ...(observedRevision !== undefined ? { observed_revision: observedRevision } : {}),
    ...(desiredObservedRevision !== undefined ? { desired_revision: desiredObservedRevision } : {}),
  };
  if (observedRevision === undefined) {
    delete (observedObj as unknown as Record<string, unknown>).observed_revision;
  }

  return {
    schema_version: "management_data_source.v2",
    source_instance_id: sourceInstanceId,
    connector_id: connectorId,
    provider,
    source_class: sourceClass,
    definition: definitionObj,
    instance: instanceObj,
    desired: desiredObj,
    observed: observedObj,
    allowed_actions: allowedActions,
    allowedActions,
    ...(typeof rawData.offered === "boolean" ? { offered: rawData.offered } : {}),
    ...(asStr(rawData.offered_reason) ? { offered_reason: asStr(rawData.offered_reason) } : {}),
    lineage_summary: (rawData.lineage_summary as ManagementDataSourceV2DTO["lineage_summary"]) ?? undefined,
  };
}


// FE-COCKPIT-DATA-SOURCE-SUMMARY-20261201 — control room card read.
// Summary route: GET /bff/management/data-sources/summary (items: id,name,status,observed_at,freshness,reason;
// data.summary: total_items,degraded_items,observed_at). A 404 means an older BFF: fall back to the full read once.
export interface CockpitDataSourceItem {
  id: string;
  name: string;
  status: string;
  observedAt: string | null;
  freshness: string | null;
  reason: string | null;
}

export interface CockpitDataSourceCard {
  total: number;
  degraded: number;
  observedAt: string | null;
  items: CockpitDataSourceItem[];
  via: "summary" | "full";
  /** Set when the BFF answered 200 but named the registry unavailable. */
  unavailableReason?: string;
}

const DEGRADED_STATUS = /degrad|error|fail|stale|down|blocked|unavailable/i;

const textOrNull = (v: unknown): string | null => {
  if (typeof v === "string") return v.trim() ? v : null;
  if (typeof v === "number" && Number.isFinite(v)) return String(v);
  return null;
};

const labelOrNull = (v: unknown): string | null => {
  const direct = textOrNull(v);
  if (direct) return direct;
  if (isObjectRecord(v)) {
    return textOrNull(v.label ?? v.state ?? v.status ?? v.message ?? v.reason ?? v.code);
  }
  return null;
};

function newestObserved(items: CockpitDataSourceItem[]): string | null {
  let best = 0;
  for (const it of items) {
    const ms = it.observedAt ? Date.parse(it.observedAt) : NaN;
    if (Number.isFinite(ms) && ms > best) best = ms;
  }
  return best > 0 ? new Date(best).toISOString() : null;
}

export function adaptCockpitSummaryItem(raw: unknown): CockpitDataSourceItem | null {
  if (!isObjectRecord(raw)) return null;
  const id = textOrNull(raw.id) ?? "";
  const name = textOrNull(raw.name) ?? id;
  if (!id && !name) return null;
  return {
    id,
    name,
    status: textOrNull(raw.status) ?? "unknown",
    observedAt: textOrNull(raw.observed_at),
    freshness: labelOrNull(raw.freshness),
    reason: labelOrNull(raw.reason) ?? firstReasonOf(raw.reasons),
  };
}

/** Full-list row (v2 `instance`/`observed` shape or flat legacy row) to the same per-source facts. */
export function adaptFullListItemForCockpit(raw: unknown): CockpitDataSourceItem | null {
  if (!isObjectRecord(raw)) return null;
  const inst = isObjectRecord(raw.instance) ? raw.instance : raw;
  const observed = isObjectRecord(raw.observed) ? raw.observed : {};
  const id = textOrNull(inst.data_source_id ?? inst.source_instance_id ?? raw.source_instance_id ?? inst.connector_id ?? raw.id) ?? "";
  const name = textOrNull(inst.display_name ?? inst.name ?? raw.name ?? inst.connector_id ?? inst.provider) ?? id;
  if (!id && !name) return null;
  return {
    id,
    name,
    status:
      textOrNull(observed.health_state ?? raw.health ?? raw.status ?? raw.state ?? inst.state ?? inst.health_state ?? inst.status ?? observed.effective_lifecycle ?? inst.lifecycle_state) ??
      "unknown",
    observedAt: textOrNull(observed.observed_at ?? observed.last_run_at ?? raw.observed_at ?? inst.observed_at ?? inst.last_heartbeat_at ?? inst.updated_at),
    freshness: labelOrNull(observed.freshness ?? raw.freshness ?? inst.freshness),
    reason:
      labelOrNull(observed.reason ?? observed.degraded_reason ?? raw.reason ?? inst.reason) ??
      firstReasonOf(observed.reasons) ??
      firstReasonOf(raw.reasons) ??
      firstReasonOf(inst.reasons),
  };
}

/** Named reason when the BFF answered 200 but flagged the data_sources surface unavailable (status/reason may live in data, summary or meta.surfaces/degradation). */
function surfaceUnavailableReason(body: unknown, fallback: string): string | undefined {
  const state = resolveDataSourceSurfaceState(body);
  if (!state.isUnavailable) return undefined;
  return state.rawReason ?? state.message ?? fallback;
}

const firstReasonOf = (v: unknown): string | null => {
  if (Array.isArray(v)) {
    for (const r of v) {
      const t = labelOrNull(r);
      if (t) return t;
    }
    return null;
  }
  return labelOrNull(v);
};

function cardFromItems(items: CockpitDataSourceItem[], via: "summary" | "full", unavailableReason?: string): CockpitDataSourceCard {
  return {
    ...(unavailableReason ? { unavailableReason } : {}),
    total: items.length,
    degraded: items.filter((i) => DEGRADED_STATUS.test(i.status)).length,
    observedAt: newestObserved(items),
    items,
    via,
  };
}

export function adaptCockpitSummaryRead(body: unknown): CockpitDataSourceCard {
  const root = isObjectRecord(body) ? body : {};
  const data = isObjectRecord(root.data) ? root.data : root;
  const rawItems = Array.isArray(data.items) ? data.items : Array.isArray(root.items) ? root.items : [];
  const items = rawItems.map(adaptCockpitSummaryItem).filter((i): i is CockpitDataSourceItem => i !== null);
  const summary = isObjectRecord(data.summary) ? data.summary : {};
  const unavailableReason = surfaceUnavailableReason(body, "data-sources summary unavailable");
  const total = typeof summary.total_items === "number" ? summary.total_items : items.length;
  const degraded = typeof summary.degraded_items === "number" ? summary.degraded_items : items.filter((i) => DEGRADED_STATUS.test(i.status)).length;
  return { total, degraded, observedAt: textOrNull(summary.observed_at) ?? newestObserved(items), items, via: "summary", ...(unavailableReason ? { unavailableReason } : {}) };
}

export async function readCockpitDataSources(opts?: { signal?: AbortSignal }): Promise<CockpitDataSourceCard> {
  try {
    return await strictLiveRead<CockpitDataSourceCard>(
      "managementDataSources.cockpitSummary",
      { method: "GET", path: paths.mgmtDataSourcesSummary(), signal: opts?.signal },
      adaptCockpitSummaryRead,
    );
  } catch (err) {
    // bffFetch maps a plain (envelope-less) HTTP 404 such as {detail:"Not Found"} to UNKNOWN_ERROR/500 with message "HTTP 404".
    const isNotFound = err instanceof BffError && (err.status === 404 || /^HTTP 404$/.test(err.message));
    if (!isNotFound) throw err;
  }
  return strictLiveRead<CockpitDataSourceCard>(
    "managementDataSources.cockpitFullFallback",
    { method: "GET", path: paths.mgmtDataSources(), signal: opts?.signal },
    (raw) =>
      cardFromItems(
        extractDataSourceEnvelopeItems(raw).map(adaptFullListItemForCockpit).filter((i): i is CockpitDataSourceItem => i !== null),
        "full",
        surfaceUnavailableReason(raw, "data-sources unavailable"),
      ),
  );
}

export const managementDataSourceReads = {
  catalog: (): Promise<DataSourceCatalogRead> =>
    strictLiveRead<DataSourceCatalogRead>(
      "managementDataSources.catalog",
      { method: "GET", path: paths.mgmtDataSourcesCatalog() },
      (raw) => {
        const root = (raw ?? {}) as Record<string, unknown>;
        const data = (root.data ?? {}) as Record<string, unknown>;
        const definitions = (Array.isArray(data.definitions) ? data.definitions : []) as ConnectorDefinition[];
        return {
          definitions,
          count: definitions.length,
          status: String(data.status ?? "ok"),
          source: String(data.source ?? "service_client"),
          policy_registry: data.policy_registry,
          financial_data_source_catalog: data.financial_data_source_catalog,
          meta: (root.meta ?? { status: "ok", source: "service_client" }) as ManagementListMeta,
        };
      },
    ),

  detail: (sourceInstanceId: string): Promise<DataSourceDetailRead> =>
    strictLiveRead<DataSourceDetailRead>(
      "managementDataSources.detail",
      { method: "GET", path: paths.mgmtDataSourceDetail(sourceInstanceId) },
      (raw) => {
        const root = (raw ?? {}) as Record<string, unknown>;
        const data = normalizeManagementDataSourceDetail(raw, sourceInstanceId);
        return {
          data,
          meta: (root.meta ?? { status: "ok", source: "service_client" }) as ManagementListMeta,
        };
      },
    ),

  runs: (sourceInstanceId: string, limit = 50): Promise<DataSourceRunsRead> =>
    strictLiveRead<DataSourceRunsRead>(
      "managementDataSources.runs",
      { method: "GET", path: paths.mgmtDataSourceRuns(sourceInstanceId, limit) },
      (raw) => {
        const root = (raw ?? {}) as Record<string, unknown>;
        const data = (root.data ?? {}) as Record<string, unknown>;
        return {
          observations: (Array.isArray(data.observations) ? data.observations : []) as SourceObservation[],
          canaries: (Array.isArray(data.canaries) ? data.canaries : []) as SourceCanaryResult[],
          meta: (root.meta ?? { status: "ok", source: "service_client" }) as ManagementListMeta,
        };
      },
    ),

  receipts: (sourceInstanceId: string, limit = 50): Promise<DataSourceReceiptsRead> =>
    strictLiveRead<DataSourceReceiptsRead>(
      "managementDataSources.receipts",
      { method: "GET", path: paths.mgmtDataSourceReceipts(sourceInstanceId, limit) },
      (raw) => {
        const root = (raw ?? {}) as Record<string, unknown>;
        const data = (root.data ?? {}) as Record<string, unknown>;
        const receipts = (Array.isArray(data.receipts) ? data.receipts : []) as SourceCommandReceipt[];
        return {
          receipts,
          count: receipts.length,
          meta: (root.meta ?? { status: "ok", source: "service_client" }) as ManagementListMeta,
        };
      },
    ),

  commandReceipt: (receiptId: string): Promise<SourceCommandReceiptRead> =>
    strictLiveRead<SourceCommandReceiptRead>(
      "managementDataSources.commandReceipt",
      { method: "GET", path: paths.mgmtSourceCommandReceipt(receiptId) },
      (raw) => {
        const root = (raw ?? {}) as Record<string, unknown>;
        const data = (root.data ?? {}) as Record<string, unknown>;
        const receipt = (data.receipt ?? data) as SourceCommandReceipt;
        return {
          receipt,
          meta: (root.meta ?? { status: "ok", source: "service_client" }) as ManagementListMeta,
        };
      },
    ),
};

// ---------------------------------------------------------------------------
// WRITE OPERATIONS (GOVERNED COMMANDS)
// ---------------------------------------------------------------------------

async function executeCommand<T>(
  method: "POST" | "PUT",
  path: string,
  body: unknown,
  idempotencyKey: string,
  correlationId: string,
): Promise<T> {
  const gated = await liveWriteGated();
  if (!gated) {
    refuseStrictLiveWrite(correlationId);
  }

  const raw = await bffFetch<{ data?: T; [key: string]: unknown }>({
    method,
    path,
    body,
    idempotencyKey,
    correlationId,
    headers: {
      "Idempotency-Key": idempotencyKey,
      "X-Correlation-Id": correlationId,
    },
  });
  return ((raw && typeof raw === "object" && "data" in raw && raw.data !== undefined) ? raw.data : raw) as T;
}

export const managementDataSourceWrites = {
  createDataSource: async (input: CreateSourceInput): Promise<SourceCommandReceipt> => {
    assertNoRawSecrets(input);
    const correlationId = newCorrelationId();
    const idempotencyKey = input.idempotencyKey || mintIdemKey();

    const body = {
      source_instance_id: input.source_instance_id,
      definition_id: input.definition_id,
      connector_id: input.connector_id || input.source_instance_id,
      provider: input.provider,
      source_class: input.source_class,
      datasets: input.datasets ?? [],
      markets: input.markets ?? [],
      license_scope: input.license_scope,
      secret_scope: input.secret_scope,
      entitlement_tags: input.entitlement_tags,
      allowed_use: input.allowed_use,
      retention_policy_ref: input.retention_policy_ref,
      deletion_policy_ref: input.deletion_policy_ref,
      freshness_sla_seconds: input.freshness_sla_seconds,
      sensitivity: input.sensitivity,
      connector_config: input.connector_config,
      schedule: input.schedule ?? { enabled: false },
      universe_policy_ref: input.universe_policy_ref,
      limits: input.limits,
      allowed_hosts: input.allowed_hosts,
      reason: input.reason || "Operator created configured_disabled source",
      trace_id: input.trace_id || correlationId,
    };

    const res = await executeCommand<{ receipt?: SourceCommandReceipt } | SourceCommandReceipt>(
      "POST",
      paths.mgmtDataSources(),
      body,
      idempotencyKey,
      correlationId,
    );
    return ((res as { receipt?: SourceCommandReceipt }).receipt ?? res) as SourceCommandReceipt;
  },

  validateDataSource: async (input: SourceActionCommandInput): Promise<SourceCommandReceipt> => {
    assertNoRawSecrets(input.parameters);
    const correlationId = input.traceId || newCorrelationId();
    const idempotencyKey = input.idempotencyKey || mintIdemKey();

    const body = {
      expected_revision: input.expectedRevision,
      reason: input.reason,
      parameters: input.parameters ?? {},
      trace_id: correlationId,
    };

    const res = await executeCommand<{ receipt?: SourceCommandReceipt } | SourceCommandReceipt>(
      "POST",
      paths.mgmtDataSourceActionValidate(input.sourceInstanceId),
      body,
      idempotencyKey,
      correlationId,
    );
    return ((res as { receipt?: SourceCommandReceipt }).receipt ?? res) as SourceCommandReceipt;
  },

  canaryDataSource: async (input: SourceActionCommandInput): Promise<SourceCommandReceipt> => {
    assertNoRawSecrets(input.parameters);
    const correlationId = input.traceId || newCorrelationId();
    const idempotencyKey = input.idempotencyKey || mintIdemKey();

    const body = {
      expected_revision: input.expectedRevision,
      reason: input.reason,
      parameters: input.parameters ?? {},
      trace_id: correlationId,
    };

    const res = await executeCommand<{ receipt?: SourceCommandReceipt } | SourceCommandReceipt>(
      "POST",
      paths.mgmtDataSourceActionCanary(input.sourceInstanceId),
      body,
      idempotencyKey,
      correlationId,
    );
    return ((res as { receipt?: SourceCommandReceipt }).receipt ?? res) as SourceCommandReceipt;
  },

  enableDataSource: async (input: SourceActionCommandInput): Promise<SourceCommandReceipt> => {
    assertNoRawSecrets(input.parameters);
    const correlationId = input.traceId || newCorrelationId();
    const idempotencyKey = input.idempotencyKey || mintIdemKey();

    const body = {
      expected_revision: input.expectedRevision,
      reason: input.reason,
      confirmation: input.confirmation ?? true,
      parameters: input.parameters ?? {},
      trace_id: correlationId,
    };

    const res = await executeCommand<{ receipt?: SourceCommandReceipt } | SourceCommandReceipt>(
      "POST",
      paths.mgmtDataSourceActionEnable(input.sourceInstanceId),
      body,
      idempotencyKey,
      correlationId,
    );
    return ((res as { receipt?: SourceCommandReceipt }).receipt ?? res) as SourceCommandReceipt;
  },

  disableDataSource: async (input: SourceActionCommandInput): Promise<SourceCommandReceipt> => {
    assertNoRawSecrets(input.parameters);
    const correlationId = input.traceId || newCorrelationId();
    const idempotencyKey = input.idempotencyKey || mintIdemKey();

    const body = {
      expected_revision: input.expectedRevision,
      reason: input.reason,
      parameters: input.parameters ?? {},
      trace_id: correlationId,
    };

    const res = await executeCommand<{ receipt?: SourceCommandReceipt } | SourceCommandReceipt>(
      "POST",
      paths.mgmtDataSourceActionDisable(input.sourceInstanceId),
      body,
      idempotencyKey,
      correlationId,
    );
    return ((res as { receipt?: SourceCommandReceipt }).receipt ?? res) as SourceCommandReceipt;
  },

  degradeDataSource: async (input: SourceActionCommandInput): Promise<SourceCommandReceipt> => {
    assertNoRawSecrets(input.parameters);
    const correlationId = input.traceId || newCorrelationId();
    const idempotencyKey = input.idempotencyKey || mintIdemKey();

    const body = {
      expected_revision: input.expectedRevision,
      reason: input.reason,
      parameters: input.parameters ?? {},
      trace_id: correlationId,
    };

    const res = await executeCommand<{ receipt?: SourceCommandReceipt } | SourceCommandReceipt>(
      "POST",
      paths.mgmtDataSourceActionDegrade(input.sourceInstanceId),
      body,
      idempotencyKey,
      correlationId,
    );
    return ((res as { receipt?: SourceCommandReceipt }).receipt ?? res) as SourceCommandReceipt;
  },

  resumeDataSource: async (input: SourceActionCommandInput): Promise<SourceCommandReceipt> => {
    assertNoRawSecrets(input.parameters);
    const correlationId = input.traceId || newCorrelationId();
    const idempotencyKey = input.idempotencyKey || mintIdemKey();

    const body = {
      expected_revision: input.expectedRevision,
      reason: input.reason,
      parameters: input.parameters ?? {},
      trace_id: correlationId,
    };

    const res = await executeCommand<{ receipt?: SourceCommandReceipt } | SourceCommandReceipt>(
      "POST",
      paths.mgmtDataSourceActionResume(input.sourceInstanceId),
      body,
      idempotencyKey,
      correlationId,
    );
    return ((res as { receipt?: SourceCommandReceipt }).receipt ?? res) as SourceCommandReceipt;
  },

  changeSchedule: async (input: ChangeScheduleInput): Promise<SourceCommandReceipt> => {
    const correlationId = input.traceId || newCorrelationId();
    const idempotencyKey = input.idempotencyKey || mintIdemKey();

    const body = {
      expected_revision: input.expectedRevision,
      reason: input.reason,
      schedule: input.schedule,
      trace_id: correlationId,
    };

    const res = await executeCommand<{ receipt?: SourceCommandReceipt } | SourceCommandReceipt>(
      "PUT",
      paths.mgmtDataSourceSchedule(input.sourceInstanceId),
      body,
      idempotencyKey,
      correlationId,
    );
    return ((res as { receipt?: SourceCommandReceipt }).receipt ?? res) as SourceCommandReceipt;
  },

  replaceDataSource: async (input: ReplaceSourceInput): Promise<SourceCommandReceipt> => {
    const correlationId = input.traceId || newCorrelationId();
    const idempotencyKey = input.idempotencyKey || mintIdemKey();

    const body = {
      expected_revision: input.expectedRevision,
      reason: input.reason,
      confirmation: input.confirmation,
      replacement_source_id: input.replacementSourceId,
      trace_id: correlationId,
    };

    const res = await executeCommand<{ receipt?: SourceCommandReceipt } | SourceCommandReceipt>(
      "POST",
      paths.mgmtDataSourceActionReplace(input.sourceInstanceId),
      body,
      idempotencyKey,
      correlationId,
    );
    return ((res as { receipt?: SourceCommandReceipt }).receipt ?? res) as SourceCommandReceipt;
  },

  retireDataSource: async (input: RetireSourceInput): Promise<SourceCommandReceipt> => {
    const correlationId = input.traceId || newCorrelationId();
    const idempotencyKey = input.idempotencyKey || mintIdemKey();

    const body = {
      expected_revision: input.expectedRevision,
      reason: input.reason,
      confirmation: input.confirmation,
      trace_id: correlationId,
    };

    const res = await executeCommand<{ receipt?: SourceCommandReceipt } | SourceCommandReceipt>(
      "POST",
      paths.mgmtDataSourceActionRetire(input.sourceInstanceId),
      body,
      idempotencyKey,
      correlationId,
    );
    return ((res as { receipt?: SourceCommandReceipt }).receipt ?? res) as SourceCommandReceipt;
  },

  pollReceiptUntilTerminal: async (
    receiptId: string,
    maxAttempts = 15,
    intervalMs = 1000,
  ): Promise<SourceCommandReceipt> => {
    let attempts = 0;
    while (attempts < maxAttempts) {
      attempts++;
      const read = await managementDataSourceReads.commandReceipt(receiptId);
      const receipt = read.receipt;
      if (receipt.status === "succeeded" || receipt.status === "failed" || receipt.status === "rejected") {
        return receipt;
      }
      await new Promise((resolve) => setTimeout(resolve, intervalMs));
    }
    const finalRead = await managementDataSourceReads.commandReceipt(receiptId);
    return finalRead.receipt;
  },
};
