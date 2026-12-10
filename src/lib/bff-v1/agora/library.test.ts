import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { BffError } from "../errors";
import {
  loadWidgetRegistry,
  WIDGET_REGISTRY_V2_VERSION,
  WIDGET_REGISTRY_V3_VERSION,
  type WidgetRegistryLoadSuccess,
} from "@/agora/widgets/registry";
import {
  addLibraryCollectionEntry,
  applyLibraryInstallation,
  applyLibraryRollback,
  applyLibraryUninstall,
  applyLibraryUpgrade,
  createLibraryAsset,
  deleteLibraryAsset,
  deprecateLibraryRelease,
  exportLibraryAsset,
  exportLibraryRelease,
  extractLibraryErrorDetailType,
  getLibraryAsset,
  getLibraryInstallation,
  getLibraryRelease,
  importLibraryPackage,
  LIBRARY_MAX_PORTABLE_PACKAGE_BYTES,
  LIBRARY_PACKAGE_SCHEMA,
  listLibraryCollections,
  listLibraryInstallations,
  previewLibraryInstallation,
  previewLibraryRollback,
  previewLibraryUninstall,
  previewLibraryUpgrade,
  previewPublishLibraryAsset,
  publishLibraryRelease,
  removeLibraryCollectionEntry,
  revokeLibraryGrant,
  revokeLibraryRelease,
  searchLibrary,
  unlistLibraryRelease,
  updateLibraryAsset,
  updateLibraryCollectionEntry,
  upsertLibraryGrant,
  WORKSPACE_NONE_ETAG,
} from "./library";

const BASE = "https://bff.test";
const LIVE_REGISTRY_V2_CHECKSUM = (
  loadWidgetRegistry(WIDGET_REGISTRY_V2_VERSION) as WidgetRegistryLoadSuccess
).checksum;
const LIVE_REGISTRY_V3_CHECKSUM = (
  loadWidgetRegistry(WIDGET_REGISTRY_V3_VERSION) as WidgetRegistryLoadSuccess
).checksum;

function jsonResponse(
  body: unknown,
  status = 200,
  headers: Record<string, string> = {},
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...headers },
  });
}

function makeWorkspace(id = "ws-1", version = 2) {
  return {
    id,
    userId: "user-b",
    strategyId: "strat-1",
    strategyVersion: "v1",
    dashboardVersion: version,
    activeViewId: "view-1",
    views: [],
    status: "active",
    generatedBy: "user_modified",
    createdAt: "2026-12-08T00:00:00Z",
    updatedAt: "2026-12-08T01:00:00Z",
  };
}

describe("Agora Library BFF client (agora.library.v1)", () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("queries GET /bff/agora/library/search with all filter parameters", async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse({
        data: { items: [{ assetId: "liba_000000000001", title: "Alpha" }], total: 1, nextCursor: "abc" },
      }),
    );

    const res = await searchLibrary(
      {
        q: "momentum",
        kind: "widget",
        scope: "tenant",
        renderer: "vega_lite",
        dataSource: "winner_branch.branch_flow_daily",
        compatibility: "compatible",
        publisher: "user-a",
        category: "flow",
        tag: "vega",
        pageSize: 15,
        cursor: "cur0",
      },
      BASE,
    );

    expect(res.total).toBe(1);
    expect(res.nextCursor).toBe("abc");
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(init.method).toBe("GET");
    expect(url).toContain(`${BASE}/bff/agora/library/search?`);
    expect(url).toContain("q=momentum");
    expect(url).toContain("kind=widget");
    expect(url).toContain("scope=tenant");
    expect(url).toContain("renderer=vega_lite");
    expect(url).toContain("data_source=winner_branch.branch_flow_daily");
    expect(url).toContain("compatibility=compatible");
    expect(url).toContain("publisher=user-a");
    expect(url).toContain("category=flow");
    expect(url).toContain("tag=vega");
    expect(url).toContain("page_size=15");
    expect(url).toContain("cursor=cur0");
  });

  it("handles asset CRUD with Idempotency-Key, If-Match, ETag, and replay detection", async () => {
    const asset = { assetId: "liba_000000000001", title: "My Vega", etag: '"lib-asset:1:v1"' };
    fetchMock.mockResolvedValueOnce(
      jsonResponse({ data: { asset } }, 201, { ETag: '"lib-asset:1:v1"', "Idempotency-Replayed": "true" }),
    );
    const created = await createLibraryAsset(
      { assetKind: "widget", title: "My Vega", payload: { widgetType: "branch_accumulation_heatmap" } },
      { idempotencyKey: "idk-create-1" },
      BASE,
    );
    expect(created.replayed).toBe(true);
    expect(created.etag).toBe('"lib-asset:1:v1"');
    const [, createInit] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect((createInit.headers as Record<string, string>)["Idempotency-Key"]).toBe("idk-create-1");

    fetchMock.mockResolvedValueOnce(jsonResponse({ data: { asset } }, 200, { ETag: '"lib-asset:1:v1"' }));
    const fetched = await getLibraryAsset("liba_000000000001", BASE);
    expect(fetched.asset.assetId).toBe("liba_000000000001");

    // Missing If-Match rejects client-side with 428 before hitting network
    await expect(
      updateLibraryAsset("liba_000000000001", { title: "Updated" }, { ifMatch: "" }, BASE),
    ).rejects.toMatchObject({ status: 428 });

    // Wildcard If-Match rejects client-side with 412
    await expect(
      deleteLibraryAsset("liba_000000000001", { ifMatch: "*" }, BASE),
    ).rejects.toMatchObject({ status: 412 });

    fetchMock.mockResolvedValueOnce(
      jsonResponse({ data: { asset: { ...asset, title: "Updated" } } }, 200, { ETag: '"lib-asset:1:v2"' }),
    );
    const updated = await updateLibraryAsset(
      "liba_000000000001",
      { title: "Updated" },
      { ifMatch: '"lib-asset:1:v1"', idempotencyKey: "idk-upd-1" },
      BASE,
    );
    expect(updated.etag).toBe('"lib-asset:1:v2"');
    const [updUrl, updInit] = fetchMock.mock.calls[2] as [string, RequestInit];
    expect(updUrl).toBe(`${BASE}/bff/agora/library/assets/liba_000000000001`);
    expect((updInit.headers as Record<string, string>)["If-Match"]).toBe('"lib-asset:1:v1"');

    fetchMock.mockResolvedValueOnce(
      jsonResponse({ data: { assetId: "liba_000000000001", result: "tombstoned" } }),
    );
    const deleted = await deleteLibraryAsset(
      "liba_000000000001",
      { ifMatch: '"lib-asset:1:v2"' },
      BASE,
    );
    expect(deleted.result).toBe("tombstoned");
  });

  it("handles publish preview, release publish, lifecycle actions, and sharing grants", async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse({
        data: {
          assetId: "liba_000000000001",
          sanitizedPayload: {},
          redactedFields: ["$.account_id"],
          audienceSummary: { visibility: "tenant_published", tenantId: "t1" },
          sanitizationRequired: true,
          previewDigest: "a".repeat(64),
          confirmationToken: "2026-12-08T10:00:00Z.sig",
          expiresAt: "2026-12-08T10:00:00Z",
        },
      }),
    );
    const prev = await previewPublishLibraryAsset(
      "liba_000000000001",
      { targetVisibility: "tenant_published" },
      BASE,
    );
    expect(prev.redactedFields).toEqual(["$.account_id"]);

    const release = { releaseId: "librel_000000000001", releaseVersion: "1.0.0", publicationState: "published" };
    fetchMock.mockResolvedValueOnce(jsonResponse({ data: { release } }, 201, { ETag: '"lib-asset:1:v3"' }));
    const pub = await publishLibraryRelease(
      "liba_000000000001",
      {
        targetVisibility: "tenant_published",
        confirmationToken: prev.confirmationToken,
        previewDigest: prev.previewDigest,
        releaseVersion: "1.0.0",
      },
      { ifMatch: '"lib-asset:1:v2"' },
      BASE,
    );
    expect(pub.release.releaseId).toBe("librel_000000000001");

    fetchMock.mockResolvedValueOnce(jsonResponse({ data: { release } }));
    expect((await getLibraryRelease("librel_000000000001", BASE)).releaseVersion).toBe("1.0.0");

    fetchMock.mockResolvedValueOnce(jsonResponse({ data: { release: { ...release, publicationState: "deprecated" } } }));
    expect((await deprecateLibraryRelease("librel_000000000001", { reason: "old" }, undefined, BASE)).release.publicationState).toBe("deprecated");

    fetchMock.mockResolvedValueOnce(jsonResponse({ data: { release: { ...release, publicationState: "unlisted" } } }));
    expect((await unlistLibraryRelease("librel_000000000001", undefined, BASE)).release.publicationState).toBe("unlisted");

    fetchMock.mockResolvedValueOnce(jsonResponse({ data: { release: { ...release, publicationState: "revoked" } } }));
    expect((await revokeLibraryRelease("librel_000000000001", { reason: "unsafe" }, undefined, BASE)).release.publicationState).toBe("revoked");

    fetchMock.mockResolvedValueOnce(
      jsonResponse({ data: { grant: { grantId: "libgr_000000000001", principalType: "user", principalId: "user-b", permission: "install" } } }),
    );
    const grant = await upsertLibraryGrant(
      "liba_000000000001",
      { principalType: "user", principalId: "user-b", permission: "install" },
      { ifMatch: '"lib-asset:1:v3"' },
      BASE,
    );
    expect(grant.grant.grantId).toBe("libgr_000000000001");

    fetchMock.mockResolvedValueOnce(
      jsonResponse({ data: { grant: { grantId: "libgr_000000000001", revokedAt: "2026-12-08T02:00:00Z" } } }),
    );
    const revokedGrant = await revokeLibraryGrant("liba_000000000001", "libgr_000000000001", undefined, BASE);
    expect(revokedGrant.grant.revokedAt).toBeTruthy();
  });

  it("handles collections and portable export/import including 256 KiB guard", async () => {
    const entry = { entryId: "libcol_000000000001", assetId: "liba_000000000001", folderName: "desk", personalTags: ["top"], followUpdates: true, accessStatus: "available", updateAvailable: null };
    fetchMock.mockResolvedValueOnce(jsonResponse({ data: { entries: [entry] } }));
    expect(await listLibraryCollections(BASE)).toHaveLength(1);

    fetchMock.mockResolvedValueOnce(jsonResponse({ data: { entry } }, 201));
    expect((await addLibraryCollectionEntry({ assetId: "liba_000000000001", folderName: "desk" }, undefined, BASE)).entry.entryId).toBe("libcol_000000000001");

    fetchMock.mockResolvedValueOnce(jsonResponse({ data: { entry: { ...entry, followUpdates: false } } }));
    expect((await updateLibraryCollectionEntry("libcol_000000000001", { followUpdates: false }, undefined, BASE)).entry.followUpdates).toBe(false);

    fetchMock.mockResolvedValueOnce(jsonResponse({ data: { entryId: "libcol_000000000001", removed: true } }));
    expect((await removeLibraryCollectionEntry("libcol_000000000001", undefined, BASE)).removed).toBe(true);

    const pkg = {
      package_schema: LIBRARY_PACKAGE_SCHEMA,
      asset_kind: "widget" as const,
      title: "Portable",
      description: "Desc",
      payload: {},
      content_sha256: "b".repeat(64),
      dependency_lock: {
        registry: {
          registry_version: WIDGET_REGISTRY_V3_VERSION,
          registry_checksum: LIVE_REGISTRY_V3_CHECKSUM,
        },
        content: { canonical_schema_id: "https://pantheon/agora/widget_spec/v2_2" },
      },
      sensitivity: "user_private" as const,
      package_sha256: "c".repeat(64),
    };
    fetchMock.mockResolvedValueOnce(jsonResponse({ data: { package: pkg, redactedFields: [], assetId: "liba_000000000001" } }));
    expect((await exportLibraryAsset("liba_000000000001", undefined, BASE)).package.package_schema).toBe(LIBRARY_PACKAGE_SCHEMA);

    fetchMock.mockResolvedValueOnce(jsonResponse({ data: { package: pkg, redactedFields: [], assetId: "liba_000000000001" } }));
    expect((await exportLibraryRelease("librel_000000000001", undefined, BASE)).assetId).toBe("liba_000000000001");

    // Oversized package blocked client-side before network call
    await expect(
      importLibraryPackage({ ...pkg, description: "x".repeat(LIBRARY_MAX_PORTABLE_PACKAGE_BYTES + 10) }, undefined, BASE),
    ).rejects.toMatchObject({ status: 413 });

    fetchMock.mockResolvedValueOnce(
      jsonResponse({ data: { asset: { assetId: "liba_000000000002", originType: "imported", attributionVerified: false } } }, 201),
    );
    const imported = await importLibraryPackage(pkg, undefined, BASE);
    expect(imported.asset.originType).toBe("imported");
  });

  it("handles installation preview/apply/list/get and upgrade/rollback/uninstall converging onto canonical workspace result", async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse({
        data: {
          previewId: "libprev_000000000001",
          releaseId: "librel_000000000001",
          canActivate: true,
          missingDependencies: [],
          baseWorkspaceEtag: WORKSPACE_NONE_ETAG,
          acceptanceMode: "replace",
          recipientBindings: { slots: { symbol: "2330" }, resolvedSources: [] },
          sourceKind: "library_install",
        },
      }, 201),
    );
    const prev = await previewLibraryInstallation(
      { releaseId: "librel_000000000001", workspaceId: "ws-1", parameterBindings: { symbol: "2330" } },
      undefined,
      BASE,
    );
    expect(prev.previewId).toBe("libprev_000000000001");

    const ws = makeWorkspace("ws-1", 2);
    const ins = { installationId: "libins_000000000001", assetId: "liba_000000000001", releaseId: "librel_000000000001", status: "active" };
    fetchMock.mockResolvedValueOnce(
      jsonResponse(
        { data: { installation: ins, installationId: ins.installationId, workspace: ws, version: { id: "trdv_ws-1_v2", dashboardVersion: 2 } } },
        200,
        { ETag: '"tr-workspace:ws-1:v2"' },
      ),
    );
    const applied = await applyLibraryInstallation(
      { previewId: prev.previewId },
      { ifMatch: prev.baseWorkspaceEtag, idempotencyKey: "idk-apply-1" },
      BASE,
    );
    expect(applied.workspace.id).toBe("ws-1");
    expect(applied.etag).toBe('"tr-workspace:ws-1:v2"');
    expect(applied.installationId).toBe("libins_000000000001");

    fetchMock.mockResolvedValueOnce(jsonResponse({ data: { installations: [ins] } }));
    expect(await listLibraryInstallations(BASE)).toHaveLength(1);

    fetchMock.mockResolvedValueOnce(jsonResponse({ data: { installation: ins } }));
    expect((await getLibraryInstallation("libins_000000000001", BASE)).installationId).toBe("libins_000000000001");

    // Upgrade / Rollback / Uninstall pairs
    for (const [kind, previewFn, applyFn] of [
      ["upgrade", () => previewLibraryUpgrade("libins_000000000001", { targetReleaseId: "librel_000000000002" }, undefined, BASE), () => applyLibraryUpgrade("libins_000000000001", { previewId: "libprev_u1" }, { ifMatch: '"tr-workspace:ws-1:v2"' }, BASE)],
      ["rollback", () => previewLibraryRollback("libins_000000000001", undefined, BASE), () => applyLibraryRollback("libins_000000000001", { previewId: "libprev_r1" }, { ifMatch: '"tr-workspace:ws-1:v3"' }, BASE)],
      ["uninstall", () => previewLibraryUninstall("libins_000000000001", undefined, BASE), () => applyLibraryUninstall("libins_000000000001", { previewId: "libprev_d1" }, { ifMatch: '"tr-workspace:ws-1:v4"' }, BASE)],
    ] as const) {
      fetchMock.mockResolvedValueOnce(
        jsonResponse({ data: { previewId: `libprev_${kind[0]}1`, installationId: "libins_000000000001", kind, baseWorkspaceEtag: '"tr-workspace:ws-1:v2"', canActivate: true } }, 201),
      );
      const lp = await previewFn();
      expect(lp.kind).toBe(kind);

      fetchMock.mockResolvedValueOnce(
        jsonResponse({ data: { installation: ins, installationId: ins.installationId, workspace: makeWorkspace("ws-1", 3) } }, 200, { ETag: '"tr-workspace:ws-1:v3"' }),
      );
      const la = await applyFn();
      expect(la.workspace.dashboardVersion).toBe(3);
    }
  });

  it("throws typed BffError with detail_type for unlist-at-apply (409) and cross-account masked denial (404)", async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse(
        {
          error: {
            code: "STATE_CONFLICT",
            message: "Release unlisted",
            details: { detail_type: "library_release_unlisted" },
          },
        },
        409,
      ),
    );
    await expect(
      applyLibraryInstallation({ previewId: "libprev_000000000099" }, { ifMatch: '"tr-workspace:ws-1:v1"' }, BASE),
    ).rejects.toSatisfy((err: unknown) => err instanceof BffError && err.status === 409 && err.details?.detail_type === "library_release_unlisted");

    fetchMock.mockResolvedValueOnce(
      jsonResponse(
        {
          error: {
            code: "RESOURCE_NOT_FOUND",
            message: "library asset not found",
            details: { detail_type: "library_resource_not_found" },
          },
        },
        404,
      ),
    );
    await expect(getLibraryAsset("liba_private_other", BASE)).rejects.toSatisfy(
      (err: unknown) => err instanceof BffError && err.status === 404 && err.details?.detail_type === "library_resource_not_found",
    );
  });

  it("supports non-default strategy lens installation filters, entitlement denial, CAS conflict, idempotency replay/mismatch, and old v2 pin readback", async () => {
    // Strategy lens / workspace scoped installations query
    fetchMock.mockResolvedValueOnce(
      jsonResponse({
        data: {
          installations: [
            {
              installationId: "libins_v2_pin",
              assetId: "liba_v2_pin",
              releaseId: "librel_v2_pin",
              workspaceId: "ws-momentum-tw",
              status: "active",
              dependencyLock: {
                registry: {
                  registry_version: WIDGET_REGISTRY_V2_VERSION,
                  registry_checksum: LIVE_REGISTRY_V2_CHECKSUM,
                },
                content: { canonical_schema_id: "https://pantheon/agora/widget_spec/v2_1" },
              },
            },
          ],
        },
      }),
    );
    const scopedInstallations = await listLibraryInstallations({
      workspaceId: "ws-momentum-tw",
      strategyId: "strat-momentum-tw",
      baseUrl: BASE,
    });
    expect(scopedInstallations).toHaveLength(1);
    expect(scopedInstallations[0].dependencyLock?.registry.registry_version).toBe(WIDGET_REGISTRY_V2_VERSION);
    expect(scopedInstallations[0].dependencyLock?.registry.registry_checksum).toBe(LIVE_REGISTRY_V2_CHECKSUM);
    const [listUrl] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(listUrl).toContain("workspace_id=ws-momentum-tw");
    expect(listUrl).toContain("strategy_id=strat-momentum-tw");

    // Entitlement denial surfaced in install preview (canActivate=false + missing data source)
    fetchMock.mockResolvedValueOnce(
      jsonResponse(
        {
          data: {
            previewId: "libprev_denied",
            releaseId: "librel_factor",
            canActivate: false,
            missingDependencies: [
              {
                widgetId: "w-factor-mom",
                reason: "library_source_entitlement_missing",
                dataSource: "agora.factor.series",
              },
            ],
            baseWorkspaceEtag: '"tr-workspace:ws-momentum-tw:v2"',
            acceptanceMode: "replace",
            recipientBindings: { slots: {}, resolvedSources: ["agora.factor.series"] },
            sourceKind: "library_install",
          },
        },
        201,
      ),
    );
    const deniedPreview = await previewLibraryInstallation(
      { releaseId: "librel_factor", workspaceId: "ws-momentum-tw" },
      undefined,
      BASE,
    );
    expect(deniedPreview.canActivate).toBe(false);
    expect(deniedPreview.missingDependencies[0]).toMatchObject({
      reason: "library_source_entitlement_missing",
      dataSource: "agora.factor.series",
    });

    // Idempotency replay returns replayed=true without duplicate apply
    fetchMock.mockResolvedValueOnce(
      jsonResponse(
        {
          data: {
            installation: { installationId: "libins_01", assetId: "liba_01", releaseId: "librel_01", status: "active" },
            installationId: "libins_01",
            workspace: makeWorkspace("ws-momentum-tw", 3),
          },
        },
        200,
        { ETag: '"tr-workspace:ws-momentum-tw:v3"', "Idempotency-Replayed": "true" },
      ),
    );
    const replayed = await applyLibraryInstallation(
      { previewId: "libprev_ok" },
      { ifMatch: '"tr-workspace:ws-momentum-tw:v2"', idempotencyKey: "idk-replay-1" },
      BASE,
    );
    expect(replayed.replayed).toBe(true);

    // Idempotency payload mismatch (409) & concurrent CAS conflict (412) & entitlement denial error extraction
    for (const [status, code, detailType] of [
      [409, "STATE_CONFLICT", "idempotency_payload_mismatch"],
      [412, "STATE_CONFLICT", "workspace_etag_mismatch"],
      [403, "PERMISSION_DENIED", "DATASET_NOT_ENTITLED"],
    ] as const) {
      fetchMock.mockResolvedValueOnce(
        jsonResponse(
          { error: { code, message: detailType, details: { detail_type: detailType } } },
          status,
        ),
      );
      let caught: unknown;
      try {
        await applyLibraryInstallation(
          { previewId: "libprev_conflict" },
          { ifMatch: '"tr-workspace:ws-momentum-tw:v2"', idempotencyKey: "idk-conflict" },
          BASE,
        );
      } catch (err) {
        caught = err;
      }
      expect(caught).toBeInstanceOf(BffError);
      expect((caught as BffError).status).toBe(status);
      expect(extractLibraryErrorDetailType(caught)).toBe(detailType);
    }
  });
});
