/**
 * BFF client for the Agora Widget and Workspace Template Library (agora.library.v1).
 *
 * Aligns 1:1 with backend `services/control-plane/bff/agora/trading_room/routes/library.py`
 * and `SD_FREEZE_LIBRARY_PERSISTENCE.md` §3.1:
 *  - Every mutating route sends `Idempotency-Key` (and surfaces `Idempotency-Replayed`).
 *  - CAS routes send exact `If-Match` (never wildcard `*`; `WORKSPACE_NONE_ETAG` when creating).
 *  - Installation / upgrade / rollback / uninstall apply responses converge directly onto
 *    canonical `TradingRoomWorkspaceResult` (`workspace`, `version`, `etag`).
 *  - Export / import packages enforce the 256 KiB portable package ceiling (`agora.library.package.v1`).
 */

import { bffSessionFetch } from "@/lib/auth/sessionExpiry";
import {
  BffError,
  normalizeBffErrorEnvelope,
  type BffErrorEnvelope,
  type ErrorCode,
} from "../errors";
import { buildHeaders, idempotencyKey as generateIdempotencyKey } from "../headers";
import { readBffEnv } from "../runtimeEnv";
import { WORKSPACE_NONE_ETAG, type TradingRoomWorkspaceResult } from "./tradingRoom";
import type {
  TradingRoomDashboardVersion,
  TradingRoomWorkspace,
} from "./tradingRoomTypes";

export { WORKSPACE_NONE_ETAG };

export const LIBRARY_PACKAGE_SCHEMA = "agora.library.package.v1" as const;
export const LIBRARY_MAX_PORTABLE_PACKAGE_BYTES = 262_144; // 256 KiB
export const LIBRARY_MAX_WIDGET_CONFIG_BYTES = 131_072; // 128 KiB
export const SEMVER_EXACT_PATTERN = /^[0-9]+\.[0-9]+\.[0-9]+$/;

// ── Domain types (aligned with agora_library_v1.schema.json & library_service.py) ──

export type LibraryAssetKind = "widget" | "workspace_template";
export type LibraryVisibility = "private" | "shared" | "tenant_published";
export type LibraryPublishVisibility = "shared" | "tenant_published";
export type LibraryAssetStatus = "draft" | "active" | "deleted_tombstone";
export type LibrarySensitivity =
  | "public_market"
  | "user_private"
  | "broker_sensitive"
  | "restricted";
export type LibraryOriginType = "authored" | "imported" | "copied";
export type LibraryCompatibilityClass = "patch" | "minor" | "major";
export type LibraryPublicationState =
  | "published"
  | "deprecated"
  | "unlisted"
  | "revoked"
  | "retired_tombstone";
export type LibrarySearchScope = "mine" | "collection" | "shared" | "tenant" | "all";
export type LibraryCompatibilityStatus =
  | "compatible"
  | "deprecated"
  | "requires_upgrade"
  | "incompatible";
export type LibraryGrantPrincipalType = "user" | "role" | "group";
export type LibraryGrantPermission = "view" | "install" | "export";
export type LibraryInstallationStatus =
  | "active"
  | "upgraded"
  | "rolled_back"
  | "uninstalled"
  | "revoked_blocked"
  | "retired";

export interface LibraryDependencyLockRegistry {
  registry_version: string;
  registry_checksum: string;
}

export interface LibraryDependencyLockWidgetDef {
  widget_type: string;
  renderer_mode: string;
  chart_spec_version?: string;
}

export interface LibraryDependencyLockPlugin {
  widget_type: string;
  plugin_id: string;
  plugin_version: string;
  artifact_digest: string;
  host_api_version: string;
}

export interface LibraryDependencyLockVegaRuntime {
  chart_spec_version: string;
  adapter_contract_version: string;
  release_build_manifest_ref: string;
}

export interface LibraryDependencyLockFactorRule {
  rule_ref: string;
  rule_version: string;
  rule_digest: string;
  evaluator_semantics_version?: string;
  parameter_schema_digest?: string;
}

export interface LibraryDependencyLockDataRequirement {
  data_source_id: string;
  required_fields?: string[];
  query_param_schema_digest?: string;
  dataset_version?: string | null;
  dataset_digest?: string | null;
}

export interface LibraryDependencyLockConstituentWidget {
  widget_slot_id: string;
  source_release_id?: string | null;
  content_sha256?: string;
  optional?: boolean;
}

export interface LibraryDependencyLockV1 {
  lock_schema_version?: string;
  registry: LibraryDependencyLockRegistry;
  widget_definitions?: LibraryDependencyLockWidgetDef[];
  content: {
    canonical_schema_id: string;
    revision_id?: string;
    content_sha256?: string;
  };
  plugins?: LibraryDependencyLockPlugin[];
  vega_runtime?: LibraryDependencyLockVegaRuntime | null;
  factor_rules?: LibraryDependencyLockFactorRule[];
  data_requirements?: LibraryDependencyLockDataRequirement[];
  constituent_widgets?: LibraryDependencyLockConstituentWidget[];
  [key: string]: unknown;
}

export interface LibraryParameterSlot {
  name: string;
  label?: string;
  description?: string;
  required?: boolean;
  defaultValue?: unknown;
  targetPath?: string;
  widgetId?: string;
  valueType?: "string" | "number" | "boolean";
  [key: string]: unknown;
}

export interface LibraryReleaseSummary {
  releaseId: string;
  releaseVersion: string;
  compatibilityClass: LibraryCompatibilityClass;
}

export interface LibraryReleaseCompatibility {
  status: LibraryCompatibilityStatus;
  registryDrift: boolean;
  missingSources: string[];
}

export interface LibraryRelease {
  releaseId: string;
  assetId: string;
  releaseNumber: number;
  releaseVersion: string;
  compatibilityClass: LibraryCompatibilityClass;
  publicationState: LibraryPublicationState;
  visibility: LibraryPublishVisibility;
  listingTitle: string;
  listingSummary?: string;
  categories?: string[];
  tags?: string[];
  contentSha256: string;
  dependencyLock: LibraryDependencyLockV1;
  replacementReleaseId?: string | null;
  deprecationReason?: string | null;
  revocationReason?: string | null;
  publisherUserId: string;
  publishedAt: string;
  updatedAt: string;
  compatibility?: LibraryReleaseCompatibility;
  newerRelease?: LibraryReleaseSummary | null;
  callerPermission?: LibraryGrantPermission | null;
  parameterSlots?: LibraryParameterSlot[];
}

export interface LibraryImportReport {
  missingDependencies?: string[];
  unavailableSources?: string[];
  deselectedWidgetIds?: string[];
  [key: string]: unknown;
}

export interface LibraryAsset {
  assetId: string;
  assetKind: LibraryAssetKind;
  visibility: LibraryVisibility;
  status: LibraryAssetStatus;
  title: string;
  description: string;
  categories: string[];
  tags: string[];
  latestReleaseId?: string | null;
  latestReleaseNumber: number;
  sensitivity: LibrarySensitivity;
  canExport: boolean;
  originType: LibraryOriginType;
  originRef?: string | null;
  attributionVerified: boolean;
  publisherUserId: string;
  createdAt: string;
  updatedAt: string;
  etag: string;
  currentDraftRevisionId?: string | null;
  importReport?: LibraryImportReport;
  releases: LibraryRelease[];
}

export interface LibrarySearchItem {
  assetId: string;
  releaseId?: string | null;
  title: string;
  summary: string;
  assetKind: LibraryAssetKind;
  visibility: LibraryVisibility;
  categories: string[];
  tags: string[];
  sensitivity: LibrarySensitivity;
  compatibilityStatus: LibraryCompatibilityStatus;
  releaseVersion?: string | null;
}

export interface LibrarySearchParams {
  q?: string;
  kind?: LibraryAssetKind;
  scope?: LibrarySearchScope;
  renderer?: string;
  dataSource?: string;
  compatibility?: LibraryCompatibilityStatus;
  publisher?: string;
  category?: string;
  tag?: string;
  pageSize?: number;
  cursor?: string | null;
}

export interface LibrarySearchResponse {
  items: LibrarySearchItem[];
  total: number;
  nextCursor: string | null;
}

export interface LibraryAccessGrant {
  grantId: string;
  assetId: string;
  principalType: LibraryGrantPrincipalType;
  principalId: string;
  permission: LibraryGrantPermission;
  createdAt?: string;
  revokedAt?: string | null;
}

export interface LibraryCollectionEntry {
  entryId: string;
  assetId: string;
  pinnedReleaseId?: string | null;
  folderName: string;
  personalTags: string[];
  followUpdates: boolean;
  accessStatus: "available" | "unavailable";
  title?: string;
  createdAt: string;
  updatedAt: string;
  updateAvailable: LibraryReleaseSummary | null;
}

export interface LibraryUpdateDelta {
  added: string[];
  removed: string[];
}

export interface LibraryInstallationUpdateAvailable {
  newerReleaseId: string;
  newerReleaseVersion: string;
  compatibilityClass: LibraryCompatibilityClass;
  dataDelta: LibraryUpdateDelta;
  rendererDelta: LibraryUpdateDelta;
  factorRuleDelta: LibraryUpdateDelta;
}

export interface LibraryInstallation {
  installationId: string;
  assetId: string;
  releaseId: string;
  assetKind?: LibraryAssetKind;
  workspaceId?: string;
  workspaceVersionId?: string;
  pinnedReleaseNumber?: number;
  pinnedReleaseVersion?: string;
  dependencyLock?: LibraryDependencyLockV1;
  recipientBindings?: {
    slots?: Record<string, unknown>;
    deselectedWidgetIds?: string[];
  };
  installedViewIds?: string[];
  installedWidgetIds?: string[];
  status: LibraryInstallationStatus;
  previousInstallationId?: string | null;
  sourceProposalId?: string;
  installedAt?: string;
  updatedAt?: string;
  updateAvailable?: LibraryInstallationUpdateAvailable | null;
}

export interface LibraryPublishPreviewResult {
  assetId: string;
  sanitizedPayload: Record<string, unknown>;
  redactedFields: string[];
  audienceSummary: {
    visibility: LibraryPublishVisibility;
    tenantId: string;
  };
  sanitizationRequired: boolean;
  previewDigest: string;
  confirmationToken: string;
  expiresAt: string;
}

export interface LibraryPortablePackageV1 {
  package_schema: typeof LIBRARY_PACKAGE_SCHEMA;
  asset_kind: LibraryAssetKind;
  title: string;
  description: string;
  categories?: string[];
  tags?: string[];
  canonical_schema_id?: string;
  payload: Record<string, unknown>;
  content_sha256: string;
  dependency_lock: LibraryDependencyLockV1;
  parameter_slots?: LibraryParameterSlot[];
  sensitivity: LibrarySensitivity;
  can_export?: boolean;
  origin_release_id?: string | null;
  package_sha256: string;
}

export interface LibraryExportResult {
  package: LibraryPortablePackageV1;
  redactedFields: string[];
  assetId: string;
  replayed: boolean;
}

export interface LibraryMissingDependency {
  widgetId: string;
  reason: string;
  dataSource?: string;
  detail?: string;
}

export interface LibraryInstallPreview {
  previewId: string;
  proposalId?: string;
  releaseId: string;
  canActivate: boolean;
  missingDependencies: LibraryMissingDependency[];
  baseWorkspaceEtag: string;
  acceptanceMode: "create" | "replace";
  recipientBindings: {
    slots: Record<string, unknown>;
    resolvedSources: string[];
  };
  sourceKind: "library_install";
  expiresAt?: string | null;
  savedDraftAssetId?: string | null;
  replayed?: boolean;
}

export interface LibraryLifecyclePreview {
  previewId: string;
  installationId: string;
  kind: "upgrade" | "rollback" | "uninstall";
  baseWorkspaceEtag: string;
  canActivate: boolean;
  fromVersion?: string;
  toVersion?: string;
  compatibilityClass?: LibraryCompatibilityClass;
  toInstallationId?: string;
  removesViews?: string[];
  removesWidgets?: string[];
  replayed?: boolean;
}

export interface LibraryWorkspaceApplyResult extends TradingRoomWorkspaceResult {
  installation: LibraryInstallation | null;
  installationId: string | null;
  mode?: "copied" | string;
  draftAssetId?: string | null;
  replayed: boolean;
}

// ── Request payloads & options ────────────────────────────────────────────────

export interface LibraryMutationOptions {
  ifMatch?: string | null;
  idempotencyKey?: string;
}

export interface CreateLibraryAssetRequest {
  assetKind: LibraryAssetKind;
  title: string;
  description?: string;
  categories?: string[];
  tags?: string[];
  sensitivity?: LibrarySensitivity;
  canExport?: boolean;
  originRef?: string | null;
  payload: Record<string, unknown>;
  parameterSlots?: LibraryParameterSlot[];
}

export interface UpdateLibraryAssetRequest {
  title?: string;
  description?: string;
  categories?: string[];
  tags?: string[];
  canExport?: boolean;
  payload?: Record<string, unknown>;
}

export interface PublishPreviewRequest {
  targetVisibility: LibraryPublishVisibility;
  listingTitle?: string;
  listingSummary?: string;
  categories?: string[];
  tags?: string[];
}

export interface PublishReleaseRequest {
  targetVisibility: LibraryPublishVisibility;
  confirmationToken: string;
  previewDigest: string;
  releaseVersion: string;
  compatibilityClass?: LibraryCompatibilityClass;
  listingTitle?: string;
  listingSummary?: string;
  categories?: string[];
  tags?: string[];
  grants?: UpsertLibraryGrantRequest[];
}

export interface UpsertLibraryGrantRequest {
  principalType: LibraryGrantPrincipalType;
  principalId: string;
  permission: LibraryGrantPermission;
}

export interface AddLibraryCollectionRequest {
  assetId: string;
  releaseId?: string | null;
  folderName?: string;
  personalTags?: string[];
  followUpdates?: boolean;
}

export interface UpdateLibraryCollectionRequest {
  folderName?: string;
  personalTags?: string[];
  followUpdates?: boolean;
}

export interface PreviewLibraryInstallationRequest {
  releaseId: string;
  workspaceId: string;
  targetViewId?: string | null;
  parameterBindings?: Record<string, unknown>;
  deselectedOptionalWidgetIds?: string[];
  acknowledgeDeprecation?: boolean;
  saveUnavailableDraft?: boolean;
}

export interface ApplyLibraryInstallationRequest {
  previewId: string;
  acknowledgeDeprecation?: boolean;
}

export interface PreviewLibraryUpgradeRequest {
  targetReleaseId?: string;
  acknowledgeDeprecation?: boolean;
}

export interface ApplyLibraryLifecycleRequest {
  previewId: string;
  acknowledgeDeprecation?: boolean;
}

// ── Internal transport helpers ────────────────────────────────────────────────

function resolvedBase(baseUrl?: string): string {
  const configured = baseUrl ?? readBffEnv().baseUrl;
  return configured ? configured.replace(/\/+$/, "") : "";
}

function recordFrom(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function fallbackErrorCode(status: number): ErrorCode {
  if (status === 400 || status === 422) return "VALIDATION_FAILED";
  if (status === 401) return "AUTH_REQUIRED";
  if (status === 403) return "PERMISSION_DENIED";
  if (status === 404) return "RESOURCE_NOT_FOUND";
  if (status === 409 || status === 412 || status === 428) return "STATE_CONFLICT";
  if (status === 429) return "RATE_LIMITED";
  if (status >= 500) return "BACKEND_UNAVAILABLE";
  return "UNKNOWN_ERROR";
}

async function parseJson(res: Response): Promise<unknown> {
  const text = await res.text();
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

async function throwLibraryBffError(
  res: Response,
  method: string,
  url: string,
): Promise<never> {
  const body = await parseJson(res);
  const correlationId = res.headers.get("X-Correlation-Id") ?? undefined;
  const normalized = normalizeBffErrorEnvelope(body, res.status, correlationId);
  if (normalized) {
    throw new BffError(res.status, normalized);
  }
  const root = recordFrom(body);
  const errObj = recordFrom(root.error);
  const code = fallbackErrorCode(res.status);
  const details = recordFrom(errObj.details);
  const message =
    (typeof errObj.message === "string" && errObj.message.trim()) ||
    (typeof root.message === "string" && root.message.trim()) ||
    `${method} ${url} failed (${res.status})`;
  const envelope: BffErrorEnvelope = {
    error: {
      code,
      i18nKey: `errors.${code}`,
      message,
      retryable: res.status === 0 || res.status === 429 || res.status >= 500,
      userActionable: res.status >= 400 && res.status < 500,
      correlationId: correlationId ?? `corr_${Date.now().toString(36)}`,
      details: Object.keys(details).length > 0 ? details : undefined,
    },
  };
  throw new BffError(res.status, envelope);
}

function requestHeaders(
  method: string,
  options?: LibraryMutationOptions,
): Record<string, string> {
  const isMut = method !== "GET";
  const idem = isMut
    ? options?.idempotencyKey?.trim() || generateIdempotencyKey()
    : undefined;
  const headers = buildHeaders({
    method,
    idempotency: idem,
    extra: isMut ? { "Content-Type": "application/json" } : undefined,
  });
  if (options?.ifMatch && options.ifMatch.trim()) {
    headers["If-Match"] = options.ifMatch.trim();
  }
  return headers;
}

function requireIfMatchOption(ifMatch: string | null | undefined, op: string): string {
  const trimmed = typeof ifMatch === "string" ? ifMatch.trim() : "";
  if (!trimmed) {
    throw new BffError(428, {
      error: {
        code: "STATE_CONFLICT",
        i18nKey: "errors.STATE_CONFLICT",
        message: `${op} requires an exact If-Match ETag.`,
        retryable: false,
        userActionable: true,
        correlationId: `corr_${Date.now().toString(36)}`,
        details: { detail_type: "missing_if_match" },
      },
    });
  }
  if (trimmed === "*") {
    throw new BffError(412, {
      error: {
        code: "STATE_CONFLICT",
        i18nKey: "errors.STATE_CONFLICT",
        message: `${op} does not allow wildcard If-Match.`,
        retryable: false,
        userActionable: true,
        correlationId: `corr_${Date.now().toString(36)}`,
        details: { detail_type: "wildcard_if_match_not_allowed" },
      },
    });
  }
  return trimmed;
}

function unwrapData<T>(body: unknown): T {
  const root = recordFrom(body);
  return ("data" in root ? root.data : body) as T;
}

function isReplayed(res: Response): boolean {
  return res.headers.get("Idempotency-Replayed")?.toLowerCase() === "true";
}

async function sendLibraryRequest<T>(
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE",
  path: string,
  options?: {
    body?: unknown;
    mutation?: LibraryMutationOptions;
    baseUrl?: string;
  },
): Promise<{ data: T; etag: string | null; replayed: boolean }> {
  const url = `${resolvedBase(options?.baseUrl)}${path}`;
  const headers = requestHeaders(method, options?.mutation);
  const init: RequestInit = {
    method,
    credentials: "include",
    headers,
  };
  if (method !== "GET" && options?.body !== undefined) {
    init.body = JSON.stringify(options.body);
  }
  const res = await bffSessionFetch(url, init);
  if (!res.ok) {
    await throwLibraryBffError(res, method, url);
  }
  const parsed = await parseJson(res);
  return {
    data: unwrapData<T>(parsed),
    etag: res.headers.get("ETag"),
    replayed: isReplayed(res),
  };
}

function parseWorkspaceApplyResult(
  data: Record<string, unknown>,
  etag: string | null,
  replayed: boolean,
): LibraryWorkspaceApplyResult {
  const workspace = data.workspace as TradingRoomWorkspace | undefined;
  if (!workspace || typeof workspace.id !== "string" || !Array.isArray(workspace.views)) {
    throw new BffError(502, {
      error: {
        code: "BACKEND_UNAVAILABLE",
        i18nKey: "errors.BACKEND_UNAVAILABLE",
        message: "Library apply response did not include a valid canonical workspace.",
        retryable: true,
        userActionable: false,
        correlationId: `corr_${Date.now().toString(36)}`,
      },
    });
  }
  const version =
    data.version && typeof data.version === "object"
      ? (data.version as TradingRoomDashboardVersion)
      : undefined;
  const installation =
    data.installation && typeof data.installation === "object"
      ? (data.installation as LibraryInstallation)
      : null;
  return {
    workspace,
    version,
    etag,
    installation,
    installationId:
      typeof data.installationId === "string"
        ? data.installationId
        : installation?.installationId ?? null,
    mode: typeof data.mode === "string" ? data.mode : undefined,
    draftAssetId:
      typeof data.draftAssetId === "string" ? data.draftAssetId : null,
    replayed,
  };
}

export function utf8ByteLength(value: string): number {
  if (typeof TextEncoder !== "undefined") {
    return new TextEncoder().encode(value).byteLength;
  }
  return value.length;
}

export function extractLibraryErrorDetailType(err: unknown): string | null {
  if (!(err instanceof BffError)) return null;
  const dt = err.details?.detail_type;
  if (typeof dt === "string" && dt.trim()) return dt.trim();
  const reason = err.details?.reason;
  if (typeof reason === "string" && reason.trim()) return reason.trim();
  const unavailableReason = err.details?.unavailable_reason;
  if (typeof unavailableReason === "string" && unavailableReason.trim()) {
    return unavailableReason.trim();
  }
  return null;
}

// ── 1. Search ─────────────────────────────────────────────────────────────────

export async function searchLibrary(
  params: LibrarySearchParams = {},
  baseUrl?: string,
): Promise<LibrarySearchResponse> {
  const qs = new URLSearchParams();
  if (params.q?.trim()) qs.set("q", params.q.trim());
  if (params.kind) qs.set("kind", params.kind);
  if (params.scope) qs.set("scope", params.scope);
  if (params.renderer) qs.set("renderer", params.renderer);
  if (params.dataSource) qs.set("data_source", params.dataSource);
  if (params.compatibility) qs.set("compatibility", params.compatibility);
  if (params.publisher) qs.set("publisher", params.publisher);
  if (params.category) qs.set("category", params.category);
  if (params.tag) qs.set("tag", params.tag);
  if (params.pageSize) qs.set("page_size", String(Math.max(1, Math.min(50, params.pageSize))));
  if (params.cursor) qs.set("cursor", params.cursor);
  const query = qs.toString();
  const path = `/bff/agora/library/search${query ? `?${query}` : ""}`;
  const { data } = await sendLibraryRequest<LibrarySearchResponse>("GET", path, { baseUrl });
  return {
    items: Array.isArray(data?.items) ? data.items : [],
    total: typeof data?.total === "number" ? data.total : 0,
    nextCursor: typeof data?.nextCursor === "string" ? data.nextCursor : null,
  };
}

// ── 2. Assets (Create / Get / Update / Delete) ────────────────────────────────

export async function createLibraryAsset(
  body: CreateLibraryAssetRequest,
  options?: Pick<LibraryMutationOptions, "idempotencyKey">,
  baseUrl?: string,
): Promise<{ asset: LibraryAsset; etag: string | null; replayed: boolean }> {
  const { data, etag, replayed } = await sendLibraryRequest<{ asset: LibraryAsset }>(
    "POST",
    "/bff/agora/library/assets",
    { body, mutation: options, baseUrl },
  );
  return { asset: data.asset, etag: etag ?? data.asset.etag ?? null, replayed };
}

export async function getLibraryAsset(
  assetId: string,
  baseUrl?: string,
): Promise<{ asset: LibraryAsset; etag: string | null }> {
  const { data, etag } = await sendLibraryRequest<{ asset: LibraryAsset }>(
    "GET",
    `/bff/agora/library/assets/${encodeURIComponent(assetId)}`,
    { baseUrl },
  );
  return { asset: data.asset, etag: etag ?? data.asset.etag ?? null };
}

export async function updateLibraryAsset(
  assetId: string,
  body: UpdateLibraryAssetRequest,
  options: LibraryMutationOptions,
  baseUrl?: string,
): Promise<{ asset: LibraryAsset; etag: string | null; replayed: boolean }> {
  const exactIfMatch = requireIfMatchOption(options?.ifMatch, "updateLibraryAsset");
  const { data, etag, replayed } = await sendLibraryRequest<{ asset: LibraryAsset }>(
    "PATCH",
    `/bff/agora/library/assets/${encodeURIComponent(assetId)}`,
    { body, mutation: { ...options, ifMatch: exactIfMatch }, baseUrl },
  );
  return { asset: data.asset, etag: etag ?? data.asset.etag ?? null, replayed };
}

export async function deleteLibraryAsset(
  assetId: string,
  options: LibraryMutationOptions,
  baseUrl?: string,
): Promise<{ assetId: string; result: "deleted" | "tombstoned"; replayed: boolean }> {
  const exactIfMatch = requireIfMatchOption(options?.ifMatch, "deleteLibraryAsset");
  const { data, replayed } = await sendLibraryRequest<{
    assetId: string;
    result: "deleted" | "tombstoned";
  }>("DELETE", `/bff/agora/library/assets/${encodeURIComponent(assetId)}`, {
    mutation: { ...options, ifMatch: exactIfMatch },
    baseUrl,
  });
  return { ...data, replayed };
}

// ── 3. Publish & Releases (Preview / Publish / Get / Deprecate / Unlist / Revoke)

export async function previewPublishLibraryAsset(
  assetId: string,
  body: PublishPreviewRequest,
  baseUrl?: string,
): Promise<LibraryPublishPreviewResult> {
  const { data } = await sendLibraryRequest<LibraryPublishPreviewResult>(
    "POST",
    `/bff/agora/library/assets/${encodeURIComponent(assetId)}/publish-preview`,
    { body, baseUrl },
  );
  return data;
}

export async function publishLibraryRelease(
  assetId: string,
  body: PublishReleaseRequest,
  options: LibraryMutationOptions,
  baseUrl?: string,
): Promise<{ release: LibraryRelease; etag: string | null; replayed: boolean }> {
  const exactIfMatch = requireIfMatchOption(options?.ifMatch, "publishLibraryRelease");
  const { data, etag, replayed } = await sendLibraryRequest<{ release: LibraryRelease }>(
    "POST",
    `/bff/agora/library/assets/${encodeURIComponent(assetId)}/releases`,
    { body, mutation: { ...options, ifMatch: exactIfMatch }, baseUrl },
  );
  return { release: data.release, etag, replayed };
}

export async function getLibraryRelease(
  releaseId: string,
  baseUrl?: string,
): Promise<LibraryRelease> {
  const { data } = await sendLibraryRequest<{ release: LibraryRelease }>(
    "GET",
    `/bff/agora/library/releases/${encodeURIComponent(releaseId)}`,
    { baseUrl },
  );
  return data.release;
}

export async function deprecateLibraryRelease(
  releaseId: string,
  body: { replacementReleaseId?: string | null; reason?: string } = {},
  options?: Pick<LibraryMutationOptions, "idempotencyKey">,
  baseUrl?: string,
): Promise<{ release: LibraryRelease; replayed: boolean }> {
  const { data, replayed } = await sendLibraryRequest<{ release: LibraryRelease }>(
    "POST",
    `/bff/agora/library/releases/${encodeURIComponent(releaseId)}/deprecate`,
    { body, mutation: options, baseUrl },
  );
  return { release: data.release, replayed };
}

export async function unlistLibraryRelease(
  releaseId: string,
  options?: Pick<LibraryMutationOptions, "idempotencyKey">,
  baseUrl?: string,
): Promise<{ release: LibraryRelease; replayed: boolean }> {
  const { data, replayed } = await sendLibraryRequest<{ release: LibraryRelease }>(
    "POST",
    `/bff/agora/library/releases/${encodeURIComponent(releaseId)}/unlist`,
    { body: {}, mutation: options, baseUrl },
  );
  return { release: data.release, replayed };
}

export async function revokeLibraryRelease(
  releaseId: string,
  body: { reason?: string } = {},
  options?: Pick<LibraryMutationOptions, "idempotencyKey">,
  baseUrl?: string,
): Promise<{ release: LibraryRelease; replayed: boolean }> {
  const { data, replayed } = await sendLibraryRequest<{ release: LibraryRelease }>(
    "POST",
    `/bff/agora/library/releases/${encodeURIComponent(releaseId)}/revoke`,
    { body, mutation: options, baseUrl },
  );
  return { release: data.release, replayed };
}

// ── 4. Sharing Grants ─────────────────────────────────────────────────────────

export async function upsertLibraryGrant(
  assetId: string,
  body: UpsertLibraryGrantRequest,
  options: LibraryMutationOptions,
  baseUrl?: string,
): Promise<{ grant: LibraryAccessGrant; etag: string | null; replayed: boolean }> {
  const exactIfMatch = requireIfMatchOption(options?.ifMatch, "upsertLibraryGrant");
  const { data, etag, replayed } = await sendLibraryRequest<{ grant: LibraryAccessGrant }>(
    "PUT",
    `/bff/agora/library/assets/${encodeURIComponent(assetId)}/grants`,
    { body, mutation: { ...options, ifMatch: exactIfMatch }, baseUrl },
  );
  return { grant: data.grant, etag, replayed };
}

export async function revokeLibraryGrant(
  assetId: string,
  grantId: string,
  options?: Pick<LibraryMutationOptions, "idempotencyKey">,
  baseUrl?: string,
): Promise<{ grant: LibraryAccessGrant; etag: string | null; replayed: boolean }> {
  const { data, etag, replayed } = await sendLibraryRequest<{ grant: LibraryAccessGrant }>(
    "DELETE",
    `/bff/agora/library/assets/${encodeURIComponent(assetId)}/grants/${encodeURIComponent(grantId)}`,
    { mutation: options, baseUrl },
  );
  return { grant: data.grant, etag, replayed };
}

// ── 5. Collections ────────────────────────────────────────────────────────────

export async function listLibraryCollections(
  baseUrl?: string,
): Promise<LibraryCollectionEntry[]> {
  const { data } = await sendLibraryRequest<{ entries: LibraryCollectionEntry[] }>(
    "GET",
    "/bff/agora/library/collections",
    { baseUrl },
  );
  return Array.isArray(data?.entries) ? data.entries : [];
}

export async function addLibraryCollectionEntry(
  body: AddLibraryCollectionRequest,
  options?: Pick<LibraryMutationOptions, "idempotencyKey">,
  baseUrl?: string,
): Promise<{ entry: LibraryCollectionEntry; replayed: boolean }> {
  const { data, replayed } = await sendLibraryRequest<{ entry: LibraryCollectionEntry }>(
    "POST",
    "/bff/agora/library/collections",
    { body, mutation: options, baseUrl },
  );
  return { entry: data.entry, replayed };
}

export async function updateLibraryCollectionEntry(
  entryId: string,
  body: UpdateLibraryCollectionRequest,
  options?: Pick<LibraryMutationOptions, "idempotencyKey">,
  baseUrl?: string,
): Promise<{ entry: LibraryCollectionEntry; replayed: boolean }> {
  const { data, replayed } = await sendLibraryRequest<{ entry: LibraryCollectionEntry }>(
    "PATCH",
    `/bff/agora/library/collections/${encodeURIComponent(entryId)}`,
    { body, mutation: options, baseUrl },
  );
  return { entry: data.entry, replayed };
}

export async function removeLibraryCollectionEntry(
  entryId: string,
  options?: Pick<LibraryMutationOptions, "idempotencyKey">,
  baseUrl?: string,
): Promise<{ entryId: string; removed: boolean; replayed: boolean }> {
  const { data, replayed } = await sendLibraryRequest<{
    entryId: string;
    removed: boolean;
  }>("DELETE", `/bff/agora/library/collections/${encodeURIComponent(entryId)}`, {
    mutation: options,
    baseUrl,
  });
  return { ...data, replayed };
}

// ── 6. Portable Export / Import (agora.library.package.v1, <= 256 KiB) ────────

export async function exportLibraryAsset(
  assetId: string,
  options?: Pick<LibraryMutationOptions, "idempotencyKey">,
  baseUrl?: string,
): Promise<LibraryExportResult> {
  const { data, replayed } = await sendLibraryRequest<{
    package: LibraryPortablePackageV1;
    redactedFields: string[];
    assetId: string;
  }>("POST", `/bff/agora/library/assets/${encodeURIComponent(assetId)}/export`, {
    body: {},
    mutation: options,
    baseUrl,
  });
  return { ...data, replayed };
}

export async function exportLibraryRelease(
  releaseId: string,
  options?: Pick<LibraryMutationOptions, "idempotencyKey">,
  baseUrl?: string,
): Promise<LibraryExportResult> {
  const { data, replayed } = await sendLibraryRequest<{
    package: LibraryPortablePackageV1;
    redactedFields: string[];
    assetId: string;
  }>("POST", `/bff/agora/library/releases/${encodeURIComponent(releaseId)}/export`, {
    body: {},
    mutation: options,
    baseUrl,
  });
  return { ...data, replayed };
}

export async function importLibraryPackage(
  pkg: LibraryPortablePackageV1 | Record<string, unknown>,
  options?: Pick<LibraryMutationOptions, "idempotencyKey">,
  baseUrl?: string,
): Promise<{ asset: LibraryAsset; etag: string | null; replayed: boolean }> {
  const serialized = JSON.stringify(pkg);
  if (utf8ByteLength(serialized) > LIBRARY_MAX_PORTABLE_PACKAGE_BYTES) {
    throw new BffError(413, {
      error: {
        code: "VALIDATION_FAILED",
        i18nKey: "errors.VALIDATION_FAILED",
        message: "Portable package exceeds the 256 KiB limit.",
        retryable: false,
        userActionable: true,
        correlationId: `corr_${Date.now().toString(36)}`,
        details: { detail_type: "library_package_too_large" },
      },
    });
  }
  const { data, etag, replayed } = await sendLibraryRequest<{ asset: LibraryAsset }>(
    "POST",
    "/bff/agora/library/import",
    { body: pkg, mutation: options, baseUrl },
  );
  return { asset: data.asset, etag: etag ?? data.asset?.etag ?? null, replayed };
}

// ── 7. Installations & Lifecycle (Preview / Apply / List / Get / Upgrade / Rollback / Uninstall)

export async function previewLibraryInstallation(
  body: PreviewLibraryInstallationRequest,
  options?: Pick<LibraryMutationOptions, "idempotencyKey">,
  baseUrl?: string,
): Promise<LibraryInstallPreview> {
  const { data, replayed } = await sendLibraryRequest<LibraryInstallPreview>(
    "POST",
    "/bff/agora/library/installations/preview",
    { body, mutation: options, baseUrl },
  );
  return { ...data, replayed };
}

export async function applyLibraryInstallation(
  body: ApplyLibraryInstallationRequest,
  options: LibraryMutationOptions,
  baseUrl?: string,
): Promise<LibraryWorkspaceApplyResult> {
  const exactIfMatch = requireIfMatchOption(options?.ifMatch, "applyLibraryInstallation");
  const { data, etag, replayed } = await sendLibraryRequest<Record<string, unknown>>(
    "POST",
    "/bff/agora/library/installations/apply",
    { body, mutation: { ...options, ifMatch: exactIfMatch }, baseUrl },
  );
  return parseWorkspaceApplyResult(data, etag, replayed);
}

export interface ListLibraryInstallationsOptions {
  workspaceId?: string;
  strategyId?: string;
  baseUrl?: string;
}

export async function listLibraryInstallations(
  baseUrlOrOptions?: string | ListLibraryInstallationsOptions,
): Promise<LibraryInstallation[]> {
  const opts: ListLibraryInstallationsOptions =
    typeof baseUrlOrOptions === "string"
      ? { baseUrl: baseUrlOrOptions }
      : baseUrlOrOptions ?? {};
  const qs = new URLSearchParams();
  if (opts.workspaceId?.trim()) qs.set("workspace_id", opts.workspaceId.trim());
  if (opts.strategyId?.trim()) qs.set("strategy_id", opts.strategyId.trim());
  const query = qs.toString();
  const path = `/bff/agora/library/installations${query ? `?${query}` : ""}`;
  const { data } = await sendLibraryRequest<{ installations: LibraryInstallation[] }>(
    "GET",
    path,
    { baseUrl: opts.baseUrl },
  );
  return Array.isArray(data?.installations) ? data.installations : [];
}

export async function getLibraryInstallation(
  installationId: string,
  baseUrl?: string,
): Promise<LibraryInstallation> {
  const { data } = await sendLibraryRequest<{ installation: LibraryInstallation }>(
    "GET",
    `/bff/agora/library/installations/${encodeURIComponent(installationId)}`,
    { baseUrl },
  );
  return data.installation;
}

export async function previewLibraryUpgrade(
  installationId: string,
  body: PreviewLibraryUpgradeRequest = {},
  options?: Pick<LibraryMutationOptions, "idempotencyKey">,
  baseUrl?: string,
): Promise<LibraryLifecyclePreview> {
  const { data, replayed } = await sendLibraryRequest<LibraryLifecyclePreview>(
    "POST",
    `/bff/agora/library/installations/${encodeURIComponent(installationId)}/upgrade-preview`,
    { body, mutation: options, baseUrl },
  );
  return { ...data, replayed };
}

export async function applyLibraryUpgrade(
  installationId: string,
  body: ApplyLibraryLifecycleRequest,
  options: LibraryMutationOptions,
  baseUrl?: string,
): Promise<LibraryWorkspaceApplyResult> {
  const exactIfMatch = requireIfMatchOption(options?.ifMatch, "applyLibraryUpgrade");
  const { data, etag, replayed } = await sendLibraryRequest<Record<string, unknown>>(
    "POST",
    `/bff/agora/library/installations/${encodeURIComponent(installationId)}/upgrade-apply`,
    { body, mutation: { ...options, ifMatch: exactIfMatch }, baseUrl },
  );
  return parseWorkspaceApplyResult(data, etag, replayed);
}

export async function previewLibraryRollback(
  installationId: string,
  options?: Pick<LibraryMutationOptions, "idempotencyKey">,
  baseUrl?: string,
): Promise<LibraryLifecyclePreview> {
  const { data, replayed } = await sendLibraryRequest<LibraryLifecyclePreview>(
    "POST",
    `/bff/agora/library/installations/${encodeURIComponent(installationId)}/rollback-preview`,
    { body: {}, mutation: options, baseUrl },
  );
  return { ...data, replayed };
}

export async function applyLibraryRollback(
  installationId: string,
  body: ApplyLibraryLifecycleRequest,
  options: LibraryMutationOptions,
  baseUrl?: string,
): Promise<LibraryWorkspaceApplyResult> {
  const exactIfMatch = requireIfMatchOption(options?.ifMatch, "applyLibraryRollback");
  const { data, etag, replayed } = await sendLibraryRequest<Record<string, unknown>>(
    "POST",
    `/bff/agora/library/installations/${encodeURIComponent(installationId)}/rollback-apply`,
    { body, mutation: { ...options, ifMatch: exactIfMatch }, baseUrl },
  );
  return parseWorkspaceApplyResult(data, etag, replayed);
}

export async function previewLibraryUninstall(
  installationId: string,
  options?: Pick<LibraryMutationOptions, "idempotencyKey">,
  baseUrl?: string,
): Promise<LibraryLifecyclePreview> {
  const { data, replayed } = await sendLibraryRequest<LibraryLifecyclePreview>(
    "POST",
    `/bff/agora/library/installations/${encodeURIComponent(installationId)}/uninstall-preview`,
    { body: {}, mutation: options, baseUrl },
  );
  return { ...data, replayed };
}

export async function applyLibraryUninstall(
  installationId: string,
  body: ApplyLibraryLifecycleRequest,
  options: LibraryMutationOptions,
  baseUrl?: string,
): Promise<LibraryWorkspaceApplyResult> {
  const exactIfMatch = requireIfMatchOption(options?.ifMatch, "applyLibraryUninstall");
  const { data, etag, replayed } = await sendLibraryRequest<Record<string, unknown>>(
    "POST",
    `/bff/agora/library/installations/${encodeURIComponent(installationId)}/uninstall-apply`,
    { body, mutation: { ...options, ifMatch: exactIfMatch }, baseUrl },
  );
  return parseWorkspaceApplyResult(data, etag, replayed);
}
