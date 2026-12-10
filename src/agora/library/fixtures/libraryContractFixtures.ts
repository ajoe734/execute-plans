/**
 * Test-only frozen contract fixtures and stateful backend simulator for Agora Library journeys.
 * NEVER imported by production runtime code (SD_FREEZE_LIBRARY_PERSISTENCE §5.2).
 */

import pluginCatalogJson from "../../../../docs/contracts/agora/widget-plugin-catalog.v1.json";
import {
  LIBRARY_PACKAGE_SCHEMA,
  type LibraryAccessGrant,
  type LibraryAsset,
  type LibraryCollectionEntry,
  type LibraryDependencyLockV1,
  type LibraryInstallation,
  type LibraryPortablePackageV1,
  type LibraryRelease,
  type LibrarySearchItem,
} from "@/lib/bff-v1/agora/library";
import type {
  TradingRoomWidgetSpec,
  TradingRoomWorkspace,
} from "@/lib/bff-v1/agora/tradingRoomTypes";

const PLUGIN_100 = pluginCatalogJson.plugins.find(
  (p) => p.plugin_id === "candidate-funnel-bars" && p.plugin_version === "1.0.0",
)!;
const PLUGIN_110 = pluginCatalogJson.plugins.find(
  (p) => p.plugin_id === "candidate-funnel-bars" && p.plugin_version === "1.1.0",
)!;

export const PINNED_REGISTRY_V2_CHECKSUM =
  "sha256:add7f379f4ff1f3c0c0930a566a269897cd497fb22ef53bbdfecb2b1d85c34d4";

export function makeVegaWidgetSpec(id = "w-vega-flow"): TradingRoomWidgetSpec {
  return {
    id,
    widgetType: "branch_accumulation_heatmap",
    title: "Branch Flow Vega Composite",
    purpose: "Vega-Lite layered branch flow composition",
    whyIncluded: "Tracks branch flow momentum",
    dataSource: "winner_branch.branch_flow_daily",
    query: { filters: { strategy_id: "strat-alpha", symbol: "2330" }, window: "20d", limit: 200 },
    chartSpec: {
      spec_version: "1.0",
      kind: "bar",
      encodings: {
        x: { field: "trade_date", type: "temporal" },
        y: { field: "net_value", type: "quantitative" },
      },
    },
    interactions: [{ kind: "request_widget_revision" }],
    placement: { x: 0, y: 0, width: 6, height: 4, minWidth: 2, minHeight: 2, maxWidth: 12, maxHeight: 8 },
    minSize: { width: 2, height: 2 },
    maxSize: { width: 12, height: 8 },
    sensitivity: "public_market",
    visible: true,
  };
}

export function makeReviewedPluginWidgetSpec(
  version: "1.0.0" | "1.1.0" = "1.0.0",
  id = "w-plugin-funnel",
): TradingRoomWidgetSpec & {
  render_mode: "plugin";
  plugin: {
    plugin_id: string;
    plugin_version: string;
    artifact_digest: string;
    host_api_version: string;
  };
} {
  const entry = version === "1.1.0" ? PLUGIN_110 : PLUGIN_100;
  return {
    id,
    widgetType: entry.widget_type,
    title: `Candidate Funnel Plugin v${version}`,
    purpose: "Reviewed D1 candidate funnel visualization",
    whyIncluded: "Tracks candidate conversion stages",
    dataSource: "agora.candidate_pool.stage_counts",
    query: { filters: { strategy_id: "strat-alpha" }, window: "20d", limit: 100 },
    chartSpec: {
      spec_version: "1.0",
      kind: "bar",
      encodings: {
        x: { field: "stage", type: "nominal" },
        y: { field: "count", type: "quantitative" },
      },
    },
    interactions: [{ kind: "request_widget_revision" }],
    placement: { x: 6, y: 0, width: 6, height: 4, minWidth: 2, minHeight: 2, maxWidth: 12, maxHeight: 8 },
    minSize: { width: 2, height: 2 },
    maxSize: { width: 12, height: 8 },
    sensitivity: "public_market",
    visible: true,
    render_mode: "plugin",
    plugin: {
      plugin_id: entry.plugin_id,
      plugin_version: entry.plugin_version,
      artifact_digest: entry.artifact_digest,
      host_api_version: entry.host_api_version,
    },
  };
}

export function makeBaseWorkspace(
  id = "ws-recipient-b",
  userId = "user-b",
  dashboardVersion = 1,
): TradingRoomWorkspace {
  return {
    id,
    userId,
    strategyId: "strat-alpha",
    strategyVersion: "v1",
    dashboardVersion,
    activeViewId: "view-main",
    status: "active",
    generatedBy: "trading_servant",
    createdAt: "2026-12-08T00:00:00Z",
    updatedAt: "2026-12-08T00:00:00Z",
    views: [
      {
        id: "view-main",
        title: "Main Desk",
        purpose: "Primary trading desk view",
        order: 0,
        layoutTemplate: "grid-12",
        widgetCount: 1,
        widgets: [
          {
            id: "w-existing-keep",
            widgetType: "branch_accumulation_heatmap",
            title: "Existing Unrelated Widget",
            purpose: "Must be preserved across install/uninstall",
            whyIncluded: "Baseline",
            dataSource: "winner_branch.branch_flow_daily",
            query: { filters: { strategy_id: "strat-alpha" }, window: "20d", limit: 100 },
            chartSpec: {
              spec_version: "1.0",
              kind: "line",
              encodings: {
                x: { field: "trade_date", type: "temporal" },
                y: { field: "net_value", type: "quantitative" },
              },
            },
            interactions: [{ kind: "request_widget_revision" }],
            placement: { x: 0, y: 0, width: 6, height: 3, minWidth: 2, minHeight: 2, maxWidth: 12, maxHeight: 8 },
            minSize: { width: 2, height: 2 },
            maxSize: { width: 12, height: 8 },
            sensitivity: "public_market",
            visible: true,
          },
        ],
      },
    ],
  };
}

export function makeVegaDependencyLock(): LibraryDependencyLockV1 {
  return {
    lock_schema_version: "1.0",
    registry: {
      registry_version: "widget_registry.v2",
      registry_checksum: PINNED_REGISTRY_V2_CHECKSUM,
    },
    widget_definitions: [
      { widget_type: "branch_accumulation_heatmap", renderer_mode: "vega_lite", chart_spec_version: "2.0" },
    ],
    content: {
      canonical_schema_id: "https://pantheon/agora/widget_spec/v2",
      revision_id: "librev_vega_01",
      content_sha256: "a".repeat(64),
    },
    vega_runtime: {
      chart_spec_version: "2.0",
      adapter_contract_version: "1.0.0",
      release_build_manifest_ref: "build-20261208",
    },
    data_requirements: [
      { data_source_id: "winner_branch.branch_flow_daily", required_fields: ["trade_date", "net_value"] },
    ],
    constituent_widgets: [{ widget_slot_id: "w-vega-flow", content_sha256: "a".repeat(64) }],
  };
}

export function makePluginDependencyLock(version: "1.0.0" | "1.1.0" = "1.0.0"): LibraryDependencyLockV1 {
  const entry = version === "1.1.0" ? PLUGIN_110 : PLUGIN_100;
  return {
    lock_schema_version: "1.0",
    registry: {
      registry_version: "widget_registry.v2",
      registry_checksum: PINNED_REGISTRY_V2_CHECKSUM,
    },
    widget_definitions: [
      { widget_type: entry.widget_type, renderer_mode: "plugin", chart_spec_version: "2.0" },
    ],
    content: {
      canonical_schema_id: "https://pantheon/agora/widget_spec/v2",
      revision_id: version === "1.1.0" ? "librev_plugin_02" : "librev_plugin_01",
      content_sha256: version === "1.1.0" ? "b".repeat(64) : "c".repeat(64),
    },
    plugins: [
      {
        widget_type: entry.widget_type,
        plugin_id: entry.plugin_id,
        plugin_version: entry.plugin_version,
        artifact_digest: entry.artifact_digest,
        host_api_version: entry.host_api_version,
      },
    ],
    data_requirements: [
      { data_source_id: "agora.candidate_pool.stage_counts", required_fields: ["stage", "count"] },
    ],
    constituent_widgets: [{ widget_slot_id: "w-plugin-funnel", content_sha256: "c".repeat(64) }],
  };
}

export function makeTemplateDependencyLock(): LibraryDependencyLockV1 {
  return {
    lock_schema_version: "1.0",
    registry: {
      registry_version: "widget_registry.v2",
      registry_checksum: PINNED_REGISTRY_V2_CHECKSUM,
    },
    widget_definitions: [
      { widget_type: "branch_accumulation_heatmap", renderer_mode: "vega_lite", chart_spec_version: "2.0" },
      { widget_type: PLUGIN_100.widget_type, renderer_mode: "plugin", chart_spec_version: "2.0" },
    ],
    content: {
      canonical_schema_id: "https://pantheon/agora/trading_room_workspace/v1_7",
      revision_id: "librev_tpl_01",
      content_sha256: "d".repeat(64),
    },
    data_requirements: [
      { data_source_id: "winner_branch.branch_flow_daily" },
      { data_source_id: "agora.candidate_pool.stage_counts" },
    ],
    constituent_widgets: [
      { widget_slot_id: "tpl-w-vega", content_sha256: "a".repeat(64) },
      { widget_slot_id: "tpl-w-optional", content_sha256: "b".repeat(64), optional: true },
    ],
  };
}

export function makeValidPortablePackage(): LibraryPortablePackageV1 {
  return {
    package_schema: LIBRARY_PACKAGE_SCHEMA,
    asset_kind: "widget",
    title: "Imported Vega Flow Widget",
    description: "Portable sanitized Vega widget package",
    categories: ["flow"],
    tags: ["vega", "imported"],
    canonical_schema_id: "https://pantheon/agora/widget_spec/v2",
    payload: makeVegaWidgetSpec("w-imported-vega") as unknown as Record<string, unknown>,
    content_sha256: "e".repeat(64),
    dependency_lock: makeVegaDependencyLock(),
    parameter_slots: [],
    sensitivity: "public_market",
    can_export: true,
    origin_release_id: "librel_external_01",
    package_sha256: "f".repeat(64),
  };
}

/**
 * Stateful in-memory Library BFF test simulator enforcing Doc 06 §§5-10 contracts:
 *  - Multi-account visibility & 404-masked cross-account denial (user-a vs user-b vs user-c)
 *  - Unlist-at-apply rejection (409 library_release_unlisted)
 *  - Pinned preservation across newer releases + read-time updateAvailable diff
 *  - Revoked-plugin blocking (status='revoked_blocked')
 *  - Transient 503 failure injection with Idempotency-Key verification
 *  - 412 Workspace ETag CAS mismatch injection
 */
export class LibraryJourneyTestHarness {
  currentUser = "user-a";
  entitledSourcesByUser: Record<string, Set<string>> = {
    "user-a": new Set(["winner_branch.branch_flow_daily", "agora.candidate_pool.stage_counts"]),
    "user-b": new Set(["winner_branch.branch_flow_daily", "agora.candidate_pool.stage_counts"]),
    "user-c": new Set(["winner_branch.branch_flow_daily"]),
  };

  assets = new Map<string, LibraryAsset>();
  releases = new Map<string, LibraryRelease>();
  grants = new Map<string, LibraryAccessGrant>();
  collections = new Map<string, LibraryCollectionEntry>();
  installations = new Map<string, LibraryInstallation>();
  previews = new Map<string, Record<string, unknown>>();
  workspaces = new Map<string, { workspace: TradingRoomWorkspace; etag: string }>();
  workspaceVersions = new Map<string, TradingRoomWorkspace[]>();
  appliedIdemKeys = new Map<string, { status: number; body: unknown; etag: string }>();
  seenApplyIdemKeys: string[] = [];

  failNextApplyWith503 = false;
  failNextApplyWith412 = false;

  private seq = 1;

  constructor() {
    const ws = makeBaseWorkspace("ws-recipient-b", "user-b", 1);
    this.workspaces.set(ws.id, { workspace: ws, etag: '"tr-workspace:ws-recipient-b:v1"' });
    this.workspaceVersions.set(ws.id, [JSON.parse(JSON.stringify(ws))]);
  }

  private nextId(prefix: string): string {
    const num = String(this.seq++).padStart(12, "0");
    return `${prefix}_${num}`;
  }

  seedPublishedPluginAsset(): { asset: LibraryAsset; release100: LibraryRelease } {
    const assetId = "liba_plugin000001";
    const relId = "librel_plugin000100";
    const rel: LibraryRelease = {
      releaseId: relId,
      assetId,
      releaseNumber: 1,
      releaseVersion: "1.0.0",
      compatibilityClass: "minor",
      publicationState: "published",
      visibility: "tenant_published",
      listingTitle: "Candidate Funnel Plugin",
      listingSummary: "Reviewed D1 candidate funnel bars plugin",
      categories: ["candidates"],
      tags: ["plugin", "funnel"],
      contentSha256: "c".repeat(64),
      dependencyLock: makePluginDependencyLock("1.0.0"),
      publisherUserId: "user-a",
      publishedAt: "2026-12-08T01:00:00Z",
      updatedAt: "2026-12-08T01:00:00Z",
      parameterSlots: [{ name: "symbol", label: "Symbol", defaultValue: "2330" }],
    };
    const asset: LibraryAsset = {
      assetId,
      assetKind: "widget",
      visibility: "tenant_published",
      status: "active",
      title: "Candidate Funnel Plugin",
      description: "Reviewed D1 candidate funnel bars plugin",
      categories: ["candidates"],
      tags: ["plugin", "funnel"],
      latestReleaseId: relId,
      latestReleaseNumber: 1,
      sensitivity: "public_market",
      canExport: true,
      originType: "authored",
      attributionVerified: true,
      publisherUserId: "user-a",
      createdAt: "2026-12-08T01:00:00Z",
      updatedAt: "2026-12-08T01:00:00Z",
      etag: '"lib-asset:plugin:v1"',
      currentDraftRevisionId: "librev_plugin_01",
      releases: [rel],
    };
    this.assets.set(assetId, asset);
    this.releases.set(relId, rel);
    return { asset, release100: rel };
  }

  publishPluginV110(): LibraryRelease {
    const asset = this.assets.get("liba_plugin000001")!;
    const relId = "librel_plugin000110";
    const rel: LibraryRelease = {
      releaseId: relId,
      assetId: asset.assetId,
      releaseNumber: 2,
      releaseVersion: "1.1.0",
      compatibilityClass: "minor",
      publicationState: "published",
      visibility: "tenant_published",
      listingTitle: "Candidate Funnel Plugin",
      listingSummary: "Reviewed D1 candidate funnel bars plugin v1.1.0",
      categories: ["candidates"],
      tags: ["plugin", "funnel"],
      contentSha256: "b".repeat(64),
      dependencyLock: makePluginDependencyLock("1.1.0"),
      publisherUserId: "user-a",
      publishedAt: "2026-12-08T02:00:00Z",
      updatedAt: "2026-12-08T02:00:00Z",
    };
    this.releases.set(relId, rel);
    asset.releases.push(rel);
    asset.latestReleaseId = relId;
    asset.latestReleaseNumber = 2;
    return rel;
  }

  seedPublishedVegaAsset(): { asset: LibraryAsset; release: LibraryRelease } {
    const assetId = "liba_vega00000001";
    const relId = "librel_vega00000100";
    const rel: LibraryRelease = {
      releaseId: relId,
      assetId,
      releaseNumber: 1,
      releaseVersion: "1.0.0",
      compatibilityClass: "minor",
      publicationState: "published",
      visibility: "tenant_published",
      listingTitle: "Branch Flow Vega Composite",
      listingSummary: "Vega-Lite layered branch flow",
      categories: ["flow"],
      tags: ["vega", "flow"],
      contentSha256: "a".repeat(64),
      dependencyLock: makeVegaDependencyLock(),
      publisherUserId: "user-a",
      publishedAt: "2026-12-08T01:00:00Z",
      updatedAt: "2026-12-08T01:00:00Z",
      parameterSlots: [{ name: "symbol", label: "Symbol", defaultValue: "2330" }],
    };
    const asset: LibraryAsset = {
      assetId,
      assetKind: "widget",
      visibility: "tenant_published",
      status: "active",
      title: "Branch Flow Vega Composite",
      description: "Vega-Lite layered branch flow",
      categories: ["flow"],
      tags: ["vega", "flow"],
      latestReleaseId: relId,
      latestReleaseNumber: 1,
      sensitivity: "public_market",
      canExport: true,
      originType: "authored",
      attributionVerified: true,
      publisherUserId: "user-a",
      createdAt: "2026-12-08T01:00:00Z",
      updatedAt: "2026-12-08T01:00:00Z",
      etag: '"lib-asset:vega:v1"',
      currentDraftRevisionId: "librev_vega_01",
      releases: [rel],
    };
    this.assets.set(assetId, asset);
    this.releases.set(relId, rel);
    return { asset, release: rel };
  }

  seedPublishedTemplateAsset(): { asset: LibraryAsset; release: LibraryRelease } {
    const assetId = "liba_tmpl00000001";
    const relId = "librel_tmpl00000100";
    const rel: LibraryRelease = {
      releaseId: relId,
      assetId,
      releaseNumber: 1,
      releaseVersion: "1.0.0",
      compatibilityClass: "minor",
      publicationState: "published",
      visibility: "tenant_published",
      listingTitle: "Alpha Desk Workspace Template",
      listingSummary: "Multi-widget Vega + Plugin desk template",
      categories: ["workspace"],
      tags: ["template", "desk"],
      contentSha256: "d".repeat(64),
      dependencyLock: makeTemplateDependencyLock(),
      publisherUserId: "user-a",
      publishedAt: "2026-12-08T01:00:00Z",
      updatedAt: "2026-12-08T01:00:00Z",
      parameterSlots: [{ name: "symbol", label: "Target Symbol", defaultValue: "2330" }],
    };
    const asset: LibraryAsset = {
      assetId,
      assetKind: "workspace_template",
      visibility: "tenant_published",
      status: "active",
      title: "Alpha Desk Workspace Template",
      description: "Multi-widget Vega + Plugin desk template",
      categories: ["workspace"],
      tags: ["template", "desk"],
      latestReleaseId: relId,
      latestReleaseNumber: 1,
      sensitivity: "public_market",
      canExport: true,
      originType: "authored",
      attributionVerified: true,
      publisherUserId: "user-a",
      createdAt: "2026-12-08T01:00:00Z",
      updatedAt: "2026-12-08T01:00:00Z",
      etag: '"lib-asset:tmpl:v1"',
      currentDraftRevisionId: "librev_tpl_01",
      releases: [rel],
    };
    this.assets.set(assetId, asset);
    this.releases.set(relId, rel);
    return { asset, release: rel };
  }

  private canReadAsset(asset: LibraryAsset): boolean {
    if (asset.publisherUserId === this.currentUser) return true;
    if (asset.visibility === "tenant_published") {
      return asset.releases.some((r) => r.publicationState === "published" || r.publicationState === "deprecated");
    }
    if (asset.visibility === "shared") {
      return [...this.grants.values()].some(
        (g) => g.assetId === asset.assetId && !g.revokedAt && g.principalId === this.currentUser,
      );
    }
    return false;
  }

  private json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
    return new Response(JSON.stringify(body), {
      status,
      headers: { "Content-Type": "application/json", ...headers },
    });
  }

  private err(status: number, code: string, detailType: string, message: string, retryable = false): Response {
    return this.json(
      { error: { code, message, retryable, details: { detail_type: detailType } } },
      status,
    );
  }

  private withUpdateAvailable(ins: LibraryInstallation): LibraryInstallation {
    const rel = this.releases.get(ins.releaseId);
    const asset = this.assets.get(ins.assetId);
    if (!rel || !asset) return ins;
    const newer = asset.releases
      .filter((r) => r.releaseNumber > rel.releaseNumber && r.publicationState === "published")
      .sort((a, b) => b.releaseNumber - a.releaseNumber)[0];
    return {
      ...ins,
      updateAvailable: newer
        ? {
            newerReleaseId: newer.releaseId,
            newerReleaseVersion: newer.releaseVersion,
            compatibilityClass: newer.compatibilityClass,
            dataDelta: { added: [], removed: [] },
            rendererDelta: { added: [], removed: [] },
            factorRuleDelta: { added: [], removed: [] },
          }
        : null,
    };
  }

  readonly fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const rawUrl = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    const url = new URL(rawUrl, "https://bff.test");
    const method = (init?.method ?? "GET").toUpperCase();
    const path = url.pathname;
    const headers = (init?.headers ?? {}) as Record<string, string>;
    const body = typeof init?.body === "string" && init.body ? JSON.parse(init.body) : {};

    // Workspace read (for refresh)
    const wsMatch = path.match(/^\/bff\/agora\/trading-room\/workspaces\/([^/]+)$/);
    if (method === "GET" && wsMatch) {
      const rec = this.workspaces.get(decodeURIComponent(wsMatch[1]));
      if (!rec) return this.err(404, "RESOURCE_NOT_FOUND", "workspace_not_found", "Workspace not found");
      return this.json({ data: { workspace: rec.workspace } }, 200, { ETag: rec.etag });
    }

    // Search
    if (method === "GET" && path === "/bff/agora/library/search") {
      const scope = url.searchParams.get("scope") ?? "all";
      const q = (url.searchParams.get("q") ?? "").toLowerCase();
      const kind = url.searchParams.get("kind");
      const tag = url.searchParams.get("tag");
      const renderer = url.searchParams.get("renderer");
      const items: LibrarySearchItem[] = [];
      for (const asset of this.assets.values()) {
        if (!this.canReadAsset(asset)) continue;
        if (scope === "mine" && asset.publisherUserId !== this.currentUser) continue;
        if (scope === "tenant" && asset.visibility !== "tenant_published") continue;
        if (scope === "shared" && asset.visibility !== "shared") continue;
        if (kind && asset.assetKind !== kind) continue;
        if (tag && !asset.tags.includes(tag)) continue;
        const latestRel = asset.latestReleaseId ? this.releases.get(asset.latestReleaseId) : undefined;
        if (latestRel && (latestRel.publicationState === "unlisted" || latestRel.publicationState === "revoked") && asset.publisherUserId !== this.currentUser) {
          continue;
        }
        if (renderer) {
          const modes = (latestRel?.dependencyLock.widget_definitions ?? []).map((w) => w.renderer_mode);
          if (!modes.includes(renderer)) continue;
        }
        if (q && !`${asset.title} ${asset.description} ${asset.tags.join(" ")}`.toLowerCase().includes(q)) {
          continue;
        }
        items.push({
          assetId: asset.assetId,
          releaseId: latestRel?.releaseId ?? null,
          title: asset.title,
          summary: asset.description,
          assetKind: asset.assetKind,
          visibility: asset.visibility,
          categories: asset.categories,
          tags: asset.tags,
          sensitivity: asset.sensitivity,
          compatibilityStatus: latestRel?.publicationState === "deprecated" ? "deprecated" : "compatible",
          releaseVersion: latestRel?.releaseVersion ?? null,
        });
      }
      return this.json({ data: { items, total: items.length, nextCursor: null } });
    }

    // Create asset
    if (method === "POST" && path === "/bff/agora/library/assets") {
      const assetId = this.nextId("liba");
      const asset: LibraryAsset = {
        assetId,
        assetKind: body.assetKind,
        visibility: "private",
        status: "draft",
        title: body.title,
        description: body.description ?? "",
        categories: body.categories ?? [],
        tags: body.tags ?? [],
        latestReleaseId: null,
        latestReleaseNumber: 0,
        sensitivity: body.sensitivity ?? "public_market",
        canExport: Boolean(body.canExport),
        originType: "authored",
        originRef: body.originRef ?? null,
        attributionVerified: true,
        publisherUserId: this.currentUser,
        createdAt: "2026-12-08T01:00:00Z",
        updatedAt: "2026-12-08T01:00:00Z",
        etag: `"lib-asset:${assetId}:v1"`,
        currentDraftRevisionId: this.nextId("librev"),
        releases: [],
      };
      this.assets.set(assetId, asset);
      return this.json({ data: { asset } }, 201, { ETag: asset.etag });
    }

    // Get / Delete asset
    const assetMatch = path.match(/^\/bff\/agora\/library\/assets\/([^/]+)$/);
    if (assetMatch) {
      const asset = this.assets.get(decodeURIComponent(assetMatch[1]));
      if (!asset || !this.canReadAsset(asset)) {
        return this.err(404, "RESOURCE_NOT_FOUND", "library_resource_not_found", "library asset not found");
      }
      if (method === "GET") {
        return this.json({ data: { asset } }, 200, { ETag: asset.etag });
      }
      if (method === "DELETE") {
        if (asset.publisherUserId !== this.currentUser) {
          return this.err(404, "RESOURCE_NOT_FOUND", "library_resource_not_found", "library asset not found");
        }
        this.assets.delete(asset.assetId);
        return this.json({ data: { assetId: asset.assetId, result: "deleted" } });
      }
    }

    // Publish preview
    const pubPrevMatch = path.match(/^\/bff\/agora\/library\/assets\/([^/]+)\/publish-preview$/);
    if (method === "POST" && pubPrevMatch) {
      const asset = this.assets.get(decodeURIComponent(pubPrevMatch[1]));
      if (!asset || asset.publisherUserId !== this.currentUser) {
        return this.err(404, "RESOURCE_NOT_FOUND", "library_resource_not_found", "library asset not found");
      }
      return this.json({
        data: {
          assetId: asset.assetId,
          sanitizedPayload: {},
          redactedFields: ["$.query.filters.account_id"],
          audienceSummary: { visibility: body.targetVisibility, tenantId: "tenant-dev" },
          sanitizationRequired: true,
          previewDigest: "1".repeat(64),
          confirmationToken: "2026-12-08T23:59:59Z.validtoken",
          expiresAt: "2026-12-08T23:59:59Z",
        },
      });
    }

    // Publish release
    const pubRelMatch = path.match(/^\/bff\/agora\/library\/assets\/([^/]+)\/releases$/);
    if (method === "POST" && pubRelMatch) {
      const asset = this.assets.get(decodeURIComponent(pubRelMatch[1]));
      if (!asset || asset.publisherUserId !== this.currentUser) {
        return this.err(404, "RESOURCE_NOT_FOUND", "library_resource_not_found", "library asset not found");
      }
      const relId = this.nextId("librel");
      const relNum = asset.latestReleaseNumber + 1;
      const rel: LibraryRelease = {
        releaseId: relId,
        assetId: asset.assetId,
        releaseNumber: relNum,
        releaseVersion: body.releaseVersion,
        compatibilityClass: body.compatibilityClass ?? "minor",
        publicationState: "published",
        visibility: body.targetVisibility,
        listingTitle: body.listingTitle ?? asset.title,
        listingSummary: body.listingSummary ?? asset.description,
        categories: body.categories ?? asset.categories,
        tags: body.tags ?? asset.tags,
        contentSha256: "a".repeat(64),
        dependencyLock: asset.assetKind === "workspace_template" ? makeTemplateDependencyLock() : makeVegaDependencyLock(),
        publisherUserId: this.currentUser,
        publishedAt: "2026-12-08T02:00:00Z",
        updatedAt: "2026-12-08T02:00:00Z",
      };
      this.releases.set(relId, rel);
      asset.releases.push(rel);
      asset.latestReleaseId = relId;
      asset.latestReleaseNumber = relNum;
      asset.visibility = body.targetVisibility;
      asset.status = "active";
      asset.etag = `"lib-asset:${asset.assetId}:v${relNum + 1}"`;
      return this.json({ data: { release: rel } }, 201, { ETag: asset.etag });
    }

    // Grants
    const grantPutMatch = path.match(/^\/bff\/agora\/library\/assets\/([^/]+)\/grants$/);
    if (method === "PUT" && grantPutMatch) {
      const asset = this.assets.get(decodeURIComponent(grantPutMatch[1]));
      if (!asset || asset.publisherUserId !== this.currentUser) {
        return this.err(404, "RESOURCE_NOT_FOUND", "library_resource_not_found", "library asset not found");
      }
      const grant: LibraryAccessGrant = {
        grantId: this.nextId("libgr"),
        assetId: asset.assetId,
        principalType: body.principalType,
        principalId: body.principalId,
        permission: body.permission,
        createdAt: "2026-12-08T02:00:00Z",
        revokedAt: null,
      };
      this.grants.set(grant.grantId, grant);
      return this.json({ data: { grant } }, 200, { ETag: asset.etag });
    }

    const grantDelMatch = path.match(/^\/bff\/agora\/library\/assets\/([^/]+)\/grants\/([^/]+)$/);
    if (method === "DELETE" && grantDelMatch) {
      const grant = this.grants.get(decodeURIComponent(grantDelMatch[2]));
      if (!grant) return this.err(404, "RESOURCE_NOT_FOUND", "library_resource_not_found", "grant not found");
      grant.revokedAt = "2026-12-08T02:05:00Z";
      return this.json({ data: { grant } });
    }

    // Release get & lifecycle (unlist/deprecate/revoke)
    const relGetMatch = path.match(/^\/bff\/agora\/library\/releases\/([^/]+)$/);
    if (method === "GET" && relGetMatch) {
      const rel = this.releases.get(decodeURIComponent(relGetMatch[1]));
      const asset = rel ? this.assets.get(rel.assetId) : undefined;
      if (!rel || !asset || !this.canReadAsset(asset)) {
        return this.err(404, "RESOURCE_NOT_FOUND", "library_resource_not_found", "release not found");
      }
      return this.json({ data: { release: rel } });
    }

    const relLifecycleMatch = path.match(/^\/bff\/agora\/library\/releases\/([^/]+)\/(unlist|deprecate|revoke)$/);
    if (method === "POST" && relLifecycleMatch) {
      const rel = this.releases.get(decodeURIComponent(relLifecycleMatch[1]));
      if (!rel) return this.err(404, "RESOURCE_NOT_FOUND", "library_resource_not_found", "release not found");
      const action = relLifecycleMatch[2];
      if (action === "unlist") rel.publicationState = "unlisted";
      if (action === "deprecate") rel.publicationState = "deprecated";
      if (action === "revoke") {
        rel.publicationState = "revoked";
        for (const ins of this.installations.values()) {
          if (ins.releaseId === rel.releaseId && ins.status === "active") {
            ins.status = "revoked_blocked";
          }
        }
      }
      return this.json({ data: { release: rel } });
    }

    // Collections
    if (path === "/bff/agora/library/collections") {
      if (method === "GET") {
        return this.json({ data: { entries: [...this.collections.values()] } });
      }
      if (method === "POST") {
        const asset = this.assets.get(body.assetId);
        if (!asset || !this.canReadAsset(asset)) {
          return this.err(404, "RESOURCE_NOT_FOUND", "library_resource_not_found", "asset not found");
        }
        const entry: LibraryCollectionEntry = {
          entryId: this.nextId("libcol"),
          assetId: asset.assetId,
          pinnedReleaseId: body.releaseId ?? asset.latestReleaseId ?? null,
          folderName: body.folderName ?? "default",
          personalTags: body.personalTags ?? [],
          followUpdates: Boolean(body.followUpdates),
          accessStatus: "available",
          title: asset.title,
          createdAt: "2026-12-08T02:00:00Z",
          updatedAt: "2026-12-08T02:00:00Z",
          updateAvailable: null,
        };
        this.collections.set(entry.entryId, entry);
        return this.json({ data: { entry } }, 201);
      }
    }

    const colItemMatch = path.match(/^\/bff\/agora\/library\/collections\/([^/]+)$/);
    if (colItemMatch) {
      const id = decodeURIComponent(colItemMatch[1]);
      const entry = this.collections.get(id);
      if (!entry) return this.err(404, "RESOURCE_NOT_FOUND", "library_resource_not_found", "collection not found");
      if (method === "PATCH") {
        if (body.folderName !== undefined) entry.folderName = body.folderName;
        if (body.personalTags !== undefined) entry.personalTags = body.personalTags;
        if (body.followUpdates !== undefined) entry.followUpdates = body.followUpdates;
        return this.json({ data: { entry } });
      }
      if (method === "DELETE") {
        this.collections.delete(id);
        return this.json({ data: { entryId: id, removed: true } });
      }
    }

    // Export
    const expAssetMatch = path.match(/^\/bff\/agora\/library\/(assets|releases)\/([^/]+)\/export$/);
    if (method === "POST" && expAssetMatch) {
      const targetId = decodeURIComponent(expAssetMatch[2]);
      const asset =
        expAssetMatch[1] === "releases"
          ? this.assets.get(this.releases.get(targetId)?.assetId ?? "")
          : this.assets.get(targetId);
      if (!asset || !this.canReadAsset(asset)) {
        return this.err(404, "RESOURCE_NOT_FOUND", "library_resource_not_found", "asset not found");
      }
      if (asset.sensitivity === "restricted") {
        return this.err(403, "PERMISSION_DENIED", "library_export_forbidden_by_sensitivity", "Restricted widget cannot be exported");
      }
      const pkg = makeValidPortablePackage();
      pkg.title = asset.title;
      return this.json({ data: { package: pkg, redactedFields: ["$.query.filters.account_id"], assetId: asset.assetId } });
    }

    // Import
    if (method === "POST" && path === "/bff/agora/library/import") {
      if (body.package_schema !== LIBRARY_PACKAGE_SCHEMA) {
        return this.err(422, "VALIDATION_FAILED", "library_import_schema_invalid", "Invalid package schema");
      }
      const raw = JSON.stringify(body);
      if (raw.includes("<script") || raw.includes("javascript:") || raw.includes("place_order")) {
        return this.err(422, "VALIDATION_FAILED", "library_import_forbidden_content", "Forbidden content detected");
      }
      if (body.package_sha256 === "bad_digest") {
        return this.err(422, "VALIDATION_FAILED", "library_import_digest_mismatch", "Digest mismatch");
      }
      const assetId = this.nextId("liba");
      const asset: LibraryAsset = {
        assetId,
        assetKind: body.asset_kind ?? "widget",
        visibility: "private",
        status: "draft",
        title: body.title ?? "Imported Draft",
        description: body.description ?? "",
        categories: body.categories ?? [],
        tags: body.tags ?? [],
        latestReleaseId: null,
        latestReleaseNumber: 0,
        sensitivity: body.sensitivity ?? "public_market",
        canExport: false,
        originType: "imported",
        originRef: body.origin_release_id ?? null,
        attributionVerified: false,
        publisherUserId: this.currentUser,
        createdAt: "2026-12-08T03:00:00Z",
        updatedAt: "2026-12-08T03:00:00Z",
        etag: `"lib-asset:${assetId}:v1"`,
        currentDraftRevisionId: this.nextId("librev"),
        importReport: { missingDependencies: [], unavailableSources: [] },
        releases: [],
      };
      this.assets.set(assetId, asset);
      return this.json({ data: { asset } }, 201, { ETag: asset.etag });
    }

    // Installations preview
    if (method === "POST" && path === "/bff/agora/library/installations/preview") {
      const rel = this.releases.get(body.releaseId);
      const asset = rel ? this.assets.get(rel.assetId) : undefined;
      if (!rel || !asset || !this.canReadAsset(asset)) {
        return this.err(404, "RESOURCE_NOT_FOUND", "library_resource_not_found", "release not found");
      }
      if (rel.publicationState === "unlisted") {
        return this.err(409, "STATE_CONFLICT", "library_release_unlisted", "Release was unlisted");
      }
      if (rel.publicationState === "revoked") {
        return this.err(409, "STATE_CONFLICT", "library_release_revoked", "Release was revoked");
      }
      const wsRec = this.workspaces.get(body.workspaceId);
      if (!wsRec) return this.err(404, "RESOURCE_NOT_FOUND", "workspace_not_found", "workspace not found");
      const entitled = this.entitledSourcesByUser[this.currentUser] ?? new Set<string>();
      const deselected = new Set<string>(body.deselectedOptionalWidgetIds ?? []);
      const missing: Array<{ widgetId: string; reason: string }> = [];
      const reqs = rel.dependencyLock.data_requirements ?? [];
      const constituents = rel.dependencyLock.constituent_widgets ?? [];
      reqs.forEach((req, idx) => {
        const wid = constituents[idx]?.widget_slot_id ?? `slot-${idx}`;
        if (!entitled.has(req.data_source_id) && !deselected.has(wid)) {
          missing.push({ widgetId: wid, reason: "library_source_entitlement_missing" });
        }
      });
      const canActivate = missing.length === 0;
      let savedDraftAssetId: string | null = null;
      if (!canActivate && body.saveUnavailableDraft) {
        savedDraftAssetId = this.nextId("liba");
      }
      const previewId = this.nextId("libprev");
      this.previews.set(previewId, {
        previewId,
        kind: "install",
        releaseId: rel.releaseId,
        workspaceId: wsRec.workspace.id,
        deselected: [...deselected],
        canActivate,
      });
      return this.json(
        {
          data: {
            previewId,
            releaseId: rel.releaseId,
            canActivate,
            missingDependencies: missing,
            baseWorkspaceEtag: wsRec.etag,
            acceptanceMode: "replace",
            recipientBindings: {
              slots: body.parameterBindings ?? {},
              resolvedSources: reqs.map((r) => r.data_source_id),
            },
            sourceKind: "library_install",
            savedDraftAssetId,
          },
        },
        201,
      );
    }

    // Installations apply
    if (method === "POST" && path === "/bff/agora/library/installations/apply") {
      const idemKey = headers["Idempotency-Key"] ?? "";
      this.seenApplyIdemKeys.push(idemKey);
      if (this.failNextApplyWith503) {
        this.failNextApplyWith503 = false;
        return this.err(503, "BACKEND_UNAVAILABLE", "library_persistence_retryable", "Transient error", true);
      }
      if (this.appliedIdemKeys.has(idemKey)) {
        const cached = this.appliedIdemKeys.get(idemKey)!;
        return this.json(cached.body, cached.status, { ETag: cached.etag, "Idempotency-Replayed": "true" });
      }
      const prev = this.previews.get(body.previewId);
      if (!prev) return this.err(404, "RESOURCE_NOT_FOUND", "library_resource_not_found", "preview not found");
      const rel = this.releases.get(String(prev.releaseId))!;
      if (rel.publicationState === "unlisted") {
        return this.err(409, "STATE_CONFLICT", "library_release_unlisted", "Release unlisted after preview");
      }
      if (rel.publicationState === "revoked") {
        return this.err(409, "STATE_CONFLICT", "library_release_revoked", "Release revoked after preview");
      }
      const wsRec = this.workspaces.get(String(prev.workspaceId))!;
      if (this.failNextApplyWith412 || headers["If-Match"] !== wsRec.etag) {
        this.failNextApplyWith412 = false;
        return this.err(412, "STATE_CONFLICT", "workspace_etag_mismatch", "Workspace changed concurrently", true);
      }
      const nextWs: TradingRoomWorkspace = JSON.parse(JSON.stringify(wsRec.workspace));
      nextWs.dashboardVersion += 1;
      const newWidget =
        rel.dependencyLock.plugins && rel.dependencyLock.plugins.length > 0
          ? makeReviewedPluginWidgetSpec(rel.releaseVersion === "1.1.0" ? "1.1.0" : "1.0.0", `installed-${rel.releaseId}`)
          : makeVegaWidgetSpec(`installed-${rel.releaseId}`);
      nextWs.views[0].widgets.push(newWidget);
      nextWs.views[0].widgetCount = nextWs.views[0].widgets.length;
      const nextEtag = `"tr-workspace:${nextWs.id}:v${nextWs.dashboardVersion}"`;
      this.workspaces.set(nextWs.id, { workspace: nextWs, etag: nextEtag });
      this.workspaceVersions.get(nextWs.id)!.push(JSON.parse(JSON.stringify(nextWs)));

      const deselected = prev.deselected as string[];
      if (deselected.length > 0) {
        const draftAssetId = this.nextId("liba");
        const payload = {
          data: {
            installation: null,
            installationId: null,
            workspace: nextWs,
            version: { id: `trdv_${nextWs.id}_v${nextWs.dashboardVersion}`, dashboardVersion: nextWs.dashboardVersion },
            mode: "copied",
            draftAssetId,
          },
        };
        this.appliedIdemKeys.set(idemKey, { status: 200, body: payload, etag: nextEtag });
        return this.json(payload, 200, { ETag: nextEtag });
      }

      const insId = this.nextId("libins");
      const ins: LibraryInstallation = {
        installationId: insId,
        assetId: rel.assetId,
        releaseId: rel.releaseId,
        assetKind: this.assets.get(rel.assetId)?.assetKind,
        workspaceId: nextWs.id,
        workspaceVersionId: `trdv_${nextWs.id}_v${nextWs.dashboardVersion}`,
        pinnedReleaseNumber: rel.releaseNumber,
        pinnedReleaseVersion: rel.releaseVersion,
        dependencyLock: rel.dependencyLock,
        installedViewIds: [],
        installedWidgetIds: [newWidget.id],
        status: "active",
        previousInstallationId: null,
        sourceProposalId: String(prev.previewId),
      };
      this.installations.set(insId, ins);
      const payload = {
        data: {
          installation: this.withUpdateAvailable(ins),
          installationId: insId,
          workspace: nextWs,
          version: { id: ins.workspaceVersionId, dashboardVersion: nextWs.dashboardVersion },
        },
      };
      this.appliedIdemKeys.set(idemKey, { status: 200, body: payload, etag: nextEtag });
      return this.json(payload, 200, { ETag: nextEtag });
    }

    // List installations
    if (method === "GET" && path === "/bff/agora/library/installations") {
      return this.json({
        data: {
          installations: [...this.installations.values()].map((i) => this.withUpdateAvailable(i)),
        },
      });
    }

    // Lifecycle previews (upgrade / rollback / uninstall)
    const lcPrevMatch = path.match(/^\/bff\/agora\/library\/installations\/([^/]+)\/(upgrade|rollback|uninstall)-preview$/);
    if (method === "POST" && lcPrevMatch) {
      const ins = this.installations.get(decodeURIComponent(lcPrevMatch[1]));
      const kind = lcPrevMatch[2] as "upgrade" | "rollback" | "uninstall";
      if (!ins) return this.err(404, "RESOURCE_NOT_FOUND", "library_resource_not_found", "installation not found");
      const wsRec = this.workspaces.get(ins.workspaceId ?? "")!;
      const previewId = this.nextId("libprev");
      const targetRelId = body.targetReleaseId ?? this.withUpdateAvailable(ins).updateAvailable?.newerReleaseId ?? ins.releaseId;
      this.previews.set(previewId, {
        previewId,
        kind,
        installationId: ins.installationId,
        releaseId: targetRelId,
        workspaceId: wsRec.workspace.id,
      });
      const detail =
        kind === "upgrade"
          ? { fromVersion: ins.pinnedReleaseVersion, toVersion: this.releases.get(targetRelId)?.releaseVersion }
          : kind === "rollback"
            ? { toVersion: this.installations.get(ins.previousInstallationId ?? "")?.pinnedReleaseVersion }
            : { removesWidgets: ins.installedWidgetIds ?? [], removesViews: ins.installedViewIds ?? [] };
      return this.json(
        {
          data: {
            previewId,
            installationId: ins.installationId,
            kind,
            baseWorkspaceEtag: wsRec.etag,
            canActivate: true,
            ...detail,
          },
        },
        201,
      );
    }

    // Lifecycle apply (upgrade / rollback / uninstall)
    const lcApplyMatch = path.match(/^\/bff\/agora\/library\/installations\/([^/]+)\/(upgrade|rollback|uninstall)-apply$/);
    if (method === "POST" && lcApplyMatch) {
      const ins = this.installations.get(decodeURIComponent(lcApplyMatch[1]));
      const kind = lcApplyMatch[2] as "upgrade" | "rollback" | "uninstall";
      const prev = this.previews.get(body.previewId);
      if (!ins || !prev) return this.err(404, "RESOURCE_NOT_FOUND", "library_resource_not_found", "preview not found");
      const wsRec = this.workspaces.get(ins.workspaceId ?? "")!;
      const nextWs: TradingRoomWorkspace = JSON.parse(JSON.stringify(wsRec.workspace));
      nextWs.dashboardVersion += 1;

      let resultIns: LibraryInstallation;
      if (kind === "uninstall") {
        const removeSet = new Set(ins.installedWidgetIds ?? []);
        nextWs.views[0].widgets = nextWs.views[0].widgets.filter((w) => !removeSet.has(w.id));
        nextWs.views[0].widgetCount = nextWs.views[0].widgets.length;
        ins.status = "uninstalled";
        resultIns = ins;
      } else if (kind === "upgrade") {
        const targetRel = this.releases.get(String(prev.releaseId))!;
        const removeSet = new Set(ins.installedWidgetIds ?? []);
        nextWs.views[0].widgets = nextWs.views[0].widgets.filter((w) => !removeSet.has(w.id));
        const upgradedWidget = makeReviewedPluginWidgetSpec("1.1.0", `installed-${targetRel.releaseId}`);
        nextWs.views[0].widgets.push(upgradedWidget);
        nextWs.views[0].widgetCount = nextWs.views[0].widgets.length;
        ins.status = "upgraded";
        const newInsId = this.nextId("libins");
        resultIns = {
          ...ins,
          installationId: newInsId,
          releaseId: targetRel.releaseId,
          pinnedReleaseNumber: targetRel.releaseNumber,
          pinnedReleaseVersion: targetRel.releaseVersion,
          dependencyLock: targetRel.dependencyLock,
          installedWidgetIds: [upgradedWidget.id],
          status: "active",
          previousInstallationId: ins.installationId,
        };
        this.installations.set(newInsId, resultIns);
      } else {
        const oldIns = this.installations.get(ins.previousInstallationId ?? "")!;
        const oldRel = this.releases.get(oldIns.releaseId)!;
        if (oldRel.publicationState === "revoked") {
          return this.err(409, "STATE_CONFLICT", "library_release_revoked", "Rollback target release was revoked");
        }
        const removeSet = new Set(ins.installedWidgetIds ?? []);
        nextWs.views[0].widgets = nextWs.views[0].widgets.filter((w) => !removeSet.has(w.id));
        const restoredWidget = makeReviewedPluginWidgetSpec("1.0.0", oldIns.installedWidgetIds?.[0] ?? "installed-v100");
        nextWs.views[0].widgets.push(restoredWidget);
        nextWs.views[0].widgetCount = nextWs.views[0].widgets.length;
        ins.status = "rolled_back";
        oldIns.status = "active";
        resultIns = oldIns;
      }

      const nextEtag = `"tr-workspace:${nextWs.id}:v${nextWs.dashboardVersion}"`;
      this.workspaces.set(nextWs.id, { workspace: nextWs, etag: nextEtag });
      return this.json(
        {
          data: {
            installation: this.withUpdateAvailable(resultIns),
            installationId: resultIns.installationId,
            workspace: nextWs,
            version: { id: `trdv_${nextWs.id}_v${nextWs.dashboardVersion}`, dashboardVersion: nextWs.dashboardVersion },
          },
        },
        200,
        { ETag: nextEtag },
      );
    }

    return this.err(404, "RESOURCE_NOT_FOUND", "library_resource_not_found", `Unhandled mock route ${method} ${path}`);
  };
}
