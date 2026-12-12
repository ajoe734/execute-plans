import React from "react";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import "@/i18n";
import {
  LibraryBrowserPanel,
  LibraryImportExportDialog,
  LibraryInstallBindingDialog,
  LibrarySavePublishDialog,
} from "./index";
import {
  CANONICAL_FACTOR_DATA_SOURCE,
  CANONICAL_PLUGIN_DATA_SOURCE,
  CANONICAL_VEGA_DATA_SOURCE,
  LibraryJourneyTestHarness,
  makeBaseWorkspace,
  makeCanonicalEChartsWidgetSpecV2_2,
  makeCanonicalFactorQueryV2,
  makeCanonicalFactorWidgetSpecV2_2,
  makeCanonicalPluginWidgetSpecV2_2,
  makeCanonicalVegaWidgetSpecV2_2,
  makeEChartsWidgetSpec,
  makeFactorWidgetSpec,
  makeReviewedPluginWidgetSpec,
  makeValidPortablePackage,
  makeVegaWidgetSpec,
  PINNED_REGISTRY_V1_CHECKSUM,
  PINNED_REGISTRY_V2_CHECKSUM,
  PINNED_REGISTRY_V2_VERSION,
  PINNED_REGISTRY_V3_CHECKSUM,
  PINNED_REGISTRY_V4_CHECKSUM,
  PINNED_REGISTRY_V3_VERSION,
} from "./fixtures/libraryContractFixtures";
import {
  applyLibraryInstallation,
  getLibraryAsset,
  LIBRARY_MAX_PORTABLE_PACKAGE_BYTES,
  previewLibraryInstallation,
  searchLibrary,
  type LibraryWorkspaceApplyResult,
} from "@/lib/bff-v1/agora/library";
import {
  clearAuthProvider,
  setAuthProvider,
} from "@/lib/bff-v1/headers";
import { queryTradingData } from "@/lib/bff-v1/agora/tradingRoom";
import { buildWidgetLibraryPayload, buildWorkspaceTemplatePayload } from "./LibrarySavePublishDialog";
import WorkspaceGridEditor from "@/agora/trading-room/WorkspaceGridEditor";
import { validateTradingRoomWidgetSpec } from "@/agora/trading-room/workspaceValidation";
import { LibraryGlobalDrawer } from "@/agora/drawers/GlobalDrawers";
import {
  getWidgetRegistryEntry,
  loadWidgetRegistry,
  validateWidgetSpecAgainstRegistry,
  WIDGET_REGISTRY_V4_VERSION,
  type WidgetRegistryLoadSuccess,
} from "@/agora/widgets/registry";
import { VEGA_DEPENDENCY_PINS } from "@/agora/widgets/adapters/types";
import {
  FACTOR_EVALUATOR_SEMANTICS_VERSION,
  WidgetDataResolver,
} from "@/agora/widgets/WidgetDataResolver";
import PluginWidgetHost from "@/agora/plugins/PluginWidgetHost";
import {
  FRESHNESS_LEASE_MS,
  PluginRuntimeStatusStore,
} from "@/agora/plugins/revocationPolling";

vi.mock("react-grid-layout", async () => {
  const ReactModule = await import("react");
  return {
    default: ({ children }: { children: React.ReactNode }) =>
      ReactModule.createElement("div", { "data-testid": "mock-grid-layout" }, children),
  };
});
vi.mock("react-grid-layout/css/styles.css", () => ({}));
vi.mock("react-resizable/css/styles.css", () => ({}));
vi.mock("echarts-for-react", async () => {
  const ReactModule = await import("react");
  return {
    default: () => ReactModule.createElement("div", { "data-testid": "mock-echarts" }),
  };
});

describe("Agora Widget & Workspace Template Library Component & Contract Journeys (WP-8 FE)", () => {
  let harness: LibraryJourneyTestHarness;

  beforeEach(() => {
    harness = new LibraryJourneyTestHarness();
    setAuthProvider({
      getToken: () => `${harness.currentUser}:operator:mfa`,
      getTenantId: () => "pantheon-dev",
      getUserId: () => harness.currentUser,
    });
    vi.stubGlobal("fetch", vi.fn((input: RequestInfo | URL, init?: RequestInit) => harness.fetch(input, init)));
  });

  afterEach(() => {
    cleanup();
    clearAuthProvider();
    vi.unstubAllGlobals();
  });

  it("accepts the published 2.2 Library widget at the registry entry point", () => {
    expect(validateWidgetSpecAgainstRegistry(makeCanonicalVegaWidgetSpecV2_2())).toMatchObject({
      ok: true,
      registry_version: PINNED_REGISTRY_V3_VERSION,
      registry_checksum: PINNED_REGISTRY_V3_CHECKSUM,
    });
  });

  it("keeps the canonical chart and pins in both Library payloads after serialization", () => {
    const canonical = makeCanonicalVegaWidgetSpecV2_2();
    const widget = makeVegaWidgetSpec();
    const workspace = makeBaseWorkspace();
    workspace.views[0].widgets = [widget];
    const template = JSON.parse(JSON.stringify(buildWorkspaceTemplatePayload(workspace, [])));
    for (const record of [buildWidgetLibraryPayload(widget), template.views[0].widgets[0]]) {
      expect(record).toMatchObject({
        spec_version: canonical.spec_version,
        chartSpec: canonical.chart_spec,
        dependency_pins: canonical.dependency_pins,
        renderer_adapter: canonical.renderer_adapter,
      });
      expect(validateTradingRoomWidgetSpec(record, workspace).ok).toBe(true);
    }
  });

  it("Canonical fixture parity: live Registry pins, ChartSpec 2.1 / WidgetSpec 2.2 Vega composition, Registry-approved Plugin source, Factor series, and ECharts specs", () => {
    const liveV2 = loadWidgetRegistry(PINNED_REGISTRY_V2_VERSION) as WidgetRegistryLoadSuccess;
    const liveV3 = loadWidgetRegistry(PINNED_REGISTRY_V3_VERSION) as WidgetRegistryLoadSuccess;
    expect(PINNED_REGISTRY_V2_CHECKSUM).toBe(liveV2.checksum);
    expect(PINNED_REGISTRY_V3_CHECKSUM).toBe(liveV3.checksum);
    expect(PINNED_REGISTRY_V2_CHECKSUM).not.toBe(PINNED_REGISTRY_V1_CHECKSUM);

    // 1. Canonical Vega layered WidgetSpec 2.2 + ChartSpec 2.1 & Workspace runtime widget
    const vegaV22 = makeCanonicalVegaWidgetSpecV2_2();
    expect(vegaV22.spec_version).toBe("2.2");
    expect(vegaV22.chart_spec?.spec_version).toBe("2.1");
    expect(vegaV22.chart_spec?.chart.node_type).toBe("layer");
    expect(vegaV22.renderer_adapter).toBe("vega_lite");
    expect(vegaV22.registry_version).toBe(PINNED_REGISTRY_V3_VERSION);
    expect(vegaV22.registry_checksum).toBe(PINNED_REGISTRY_V3_CHECKSUM);
    expect(vegaV22.dependency_pins.vega).toEqual(VEGA_DEPENDENCY_PINS);

    const vegaWidget = makeVegaWidgetSpec();
    expect(vegaWidget.renderer_adapter).toBe("vega_lite");
    expect(vegaWidget.dataSource).toBe(CANONICAL_VEGA_DATA_SOURCE);
    expect(validateTradingRoomWidgetSpec(vegaWidget).ok).toBe(true);

    // 2. Canonical Reviewed Plugin uses Registry-approved agora.candidate.members (never retired stage_counts)
    const funnelEntry = getWidgetRegistryEntry("candidate_funnel", WIDGET_REGISTRY_V4_VERSION);
    expect(funnelEntry?.allowed_data_sources).toContain(CANONICAL_PLUGIN_DATA_SOURCE);
    const pluginV22 = makeCanonicalPluginWidgetSpecV2_2("1.0.0");
    expect(pluginV22.spec_version).toBe("2.2");
    expect(pluginV22.data_source_id).toBe(CANONICAL_PLUGIN_DATA_SOURCE);
    const pluginWidget = makeReviewedPluginWidgetSpec("1.0.0");
    expect(pluginWidget.dataSource).toBe(CANONICAL_PLUGIN_DATA_SOURCE);
    expect(pluginWidget.dataSource).not.toBe("agora.candidate_pool.stage_counts");
    expect(pluginWidget.registry_checksum).toBe(PINNED_REGISTRY_V4_CHECKSUM);
    expect(validateWidgetSpecAgainstRegistry(pluginV22).ok).toBe(true);
    expect(validateTradingRoomWidgetSpec(pluginWidget).ok).toBe(true);

    // 3. Canonical Factor series spec pinned to widget_registry.v3 + factor_rule_eval.v2
    const factorV22 = makeCanonicalFactorWidgetSpecV2_2();
    expect(factorV22.spec_version).toBe("2.2");
    expect(factorV22.widget_type).toBe("factor_series");
    expect(factorV22.data_source_id).toBe(CANONICAL_FACTOR_DATA_SOURCE);
    expect(factorV22.chart_spec?.spec_version).toBe("2.1");
    expect(validateTradingRoomWidgetSpec(makeFactorWidgetSpec()).ok).toBe(true);

    // 4. Canonical ECharts spec pinned to live Registry
    const echartsV22 = makeCanonicalEChartsWidgetSpecV2_2();
    expect(echartsV22.spec_version).toBe("2.2");
    expect(echartsV22.renderer_adapter).toBe("echarts");
    expect(validateTradingRoomWidgetSpec(makeEChartsWidgetSpec()).ok).toBe(true);

    // 5. Stale/mismatched Registry checksum fails closed
    const staleVega = { ...vegaWidget, registry_checksum: PINNED_REGISTRY_V1_CHECKSUM, dependency_pins: { registry: { version: PINNED_REGISTRY_V3_VERSION, checksum: PINNED_REGISTRY_V1_CHECKSUM } } };
    expect(validateTradingRoomWidgetSpec(staleVega)).toMatchObject({
      ok: false,
      code: "REGISTRY_CHECKSUM_MISMATCH",
    });
  });

  it("Journey 1 & 2: Non-default strategy lens save private ECharts & Vega Widgets, collect/organize/search, publish with sanitization, manage grants, and enforce cross-account 404 denial", async () => {
    const workspace = makeBaseWorkspace("ws-author-momentum", "user-a", 1, {
      strategyId: "strat-momentum-tw",
      strategyVersion: "v2",
    });
    const vegaWidget = makeVegaWidgetSpec("w-vega-author", { strategyId: "strat-momentum-tw" });
    const echartsWidget = makeEChartsWidgetSpec("w-echarts-author", { strategyId: "strat-momentum-tw" });
    const onSaved = vi.fn();

    // 1a. Author A saves private canonical ECharts Widget on non-default strategy lens
    const { rerender } = render(
      <LibrarySavePublishDialog
        mode="save_widget"
        onClose={() => {}}
        onSaved={onSaved}
        open
        widget={echartsWidget}
        workspace={workspace}
      />,
    );
    fireEvent.change(screen.getByTestId("library-save-title"), {
      target: { value: "Private ECharts Branch Heatmap" },
    });
    fireEvent.click(screen.getByTestId("library-save-submit"));
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
    expect(onSaved.mock.calls[0][0].visibility).toBe("private");

    // 1b. Author A saves private canonical Vega layered Widget
    rerender(
      <LibrarySavePublishDialog
        mode="save_widget"
        onClose={() => {}}
        onSaved={onSaved}
        open
        widget={vegaWidget}
        workspace={workspace}
      />,
    );
    fireEvent.change(screen.getByTestId("library-save-title"), {
      target: { value: "Private Vega Momentum" },
    });
    fireEvent.change(screen.getByTestId("library-save-tags"), {
      target: { value: "vega, alpha-secret" },
    });
    fireEvent.click(screen.getByTestId("library-save-submit"));

    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(2));
    const savedAsset = onSaved.mock.calls[1][0];
    expect(savedAsset.visibility).toBe("private");

    // 2. Cross-account denial: Unauthorized User C cannot discover private asset via search or direct ID (404-masked)
    harness.currentUser = "user-c";
    const userCSearch = await searchLibrary({ scope: "all", q: "Private Vega Momentum" });
    expect(userCSearch.items).toHaveLength(0);
    expect(userCSearch.total).toBe(0);
    await expect(getLibraryAsset(savedAsset.assetId)).rejects.toMatchObject({
      status: 404,
      details: { detail_type: "library_resource_not_found" },
    });

    // 3. Author A opens Publish dialog -> preview redaction -> confirm immutable SemVer publish + explicit grant
    harness.currentUser = "user-a";
    const onPublished = vi.fn();
    rerender(
      <LibrarySavePublishDialog
        asset={savedAsset}
        assetEtag={savedAsset.etag}
        mode="publish"
        onClose={() => {}}
        onPublished={onPublished}
        open
      />,
    );

    // Reject unpinned "latest" version client-side
    fireEvent.change(screen.getByTestId("library-publish-version"), { target: { value: "latest" } });
    fireEvent.click(screen.getByTestId("library-publish-preview-btn"));
    expect(screen.getByTestId("library-save-publish-error")).toBeTruthy();

    // Valid SemVer + publish preview shows redacted sensitive fields
    fireEvent.change(screen.getByTestId("library-publish-version"), { target: { value: "1.0.0" } });
    fireEvent.change(screen.getByTestId("library-publish-visibility"), { target: { value: "shared" } });
    fireEvent.click(screen.getByTestId("library-publish-preview-btn"));

    const redactedBox = await screen.findByTestId("library-publish-redacted-fields");
    expect(redactedBox.textContent).toContain("$.query.filters.account_id");

    // Add explicit sharing grant for user-b
    fireEvent.change(screen.getByTestId("library-grant-principal-id"), { target: { value: "user-b" } });
    fireEvent.click(screen.getByTestId("library-grant-add-btn"));
    await screen.findByTestId("library-grants-list");

    // Confirm immutable release publish
    fireEvent.click(screen.getByTestId("library-publish-confirm-btn"));
    await waitFor(() => expect(onPublished).toHaveBeenCalledTimes(1));

    // User C STILL denied (shared only with user-b); User B CAN discover, collect, update bookmark, and remove from collection
    harness.currentUser = "user-c";
    await expect(getLibraryAsset(savedAsset.assetId)).rejects.toMatchObject({ status: 404 });

    harness.currentUser = "user-b";
    cleanup();
    render(<LibraryBrowserPanel initialTab="shared" workspace={makeBaseWorkspace()} workspaceEtag='"tr-workspace:ws-recipient-b:v1"' />);
    const inspectBtn = await screen.findByTestId(`library-inspect-${savedAsset.assetId}`);
    fireEvent.click(inspectBtn);

    const lockPanel = await screen.findByTestId("library-dependency-lock");
    expect(lockPanel.textContent).toContain(PINNED_REGISTRY_V3_VERSION);
    fireEvent.change(screen.getByTestId("library-detail-collect-folder"), { target: { value: "desk-favorites" } });
    fireEvent.click(screen.getByTestId("library-detail-collect-btn"));

    // Switch to Collection tab, edit folder/tags, then remove bookmark without deleting asset
    fireEvent.click(screen.getByTestId("library-tab-collection"));
    const colEntry = [...harness.collections.values()][0];
    await screen.findByTestId(`library-collection-entry-${colEntry.entryId}`);
    fireEvent.click(screen.getByTestId(`library-collection-edit-${colEntry.entryId}`));
    fireEvent.change(screen.getByTestId(`library-collection-tags-input-${colEntry.entryId}`), {
      target: { value: "daily, vega" },
    });
    fireEvent.click(screen.getByTestId(`library-collection-save-edit-${colEntry.entryId}`));
    await waitFor(() => {
      expect(screen.getByTestId(`library-collection-entry-${colEntry.entryId}`).textContent).toContain("#daily");
    });

    fireEvent.click(screen.getByTestId(`library-collection-remove-${colEntry.entryId}`));
    await waitFor(() => {
      expect(screen.queryByTestId(`library-collection-entry-${colEntry.entryId}`)).toBeNull();
    });
    expect(harness.assets.has(savedAsset.assetId)).toBe(true);
  });

  it("reopens an installed v4 Library widget in the Workspace editor and renders its two Vega layers", async () => {
    const { release } = harness.seedPublishedVegaAsset(WIDGET_REGISTRY_V4_VERSION);
    harness.currentUser = "user-b";
    const recipient = harness.workspaces.get("ws-recipient-b")!;
    const preview = await previewLibraryInstallation({
      releaseId: release.releaseId, workspaceId: recipient.workspace.id,
    });
    const applied = await applyLibraryInstallation(
      { previewId: preview.previewId }, { ifMatch: preview.baseWorkspaceEtag },
    );
    const reopened = JSON.parse(JSON.stringify(applied.workspace));
    const installed = reopened.views[0].widgets.find((w) => w.id === `installed-${release.releaseId}`);
    const expected = makeCanonicalVegaWidgetSpecV2_2(installed.id, { registryVersion: WIDGET_REGISTRY_V4_VERSION });
    expect(installed).toMatchObject({
      spec_version: "2.2", chartSpec: expected.chart_spec, renderer_adapter: expected.renderer_adapter,
      dependency_pins: expected.dependency_pins, registry_checksum: PINNED_REGISTRY_V4_CHECKSUM,
    });
    expect(validateTradingRoomWidgetSpec(installed, reopened)).toMatchObject({
      ok: true, registryVersion: WIDGET_REGISTRY_V4_VERSION, registryChecksum: PINNED_REGISTRY_V4_CHECKSUM,
    });
    render(<WorkspaceGridEditor initialWorkspace={reopened} initialEtag={recipient.etag} />);
    const chart = await screen.findByTestId("chart-renderer-vega-lite", {}, { timeout: 10000 });
    expect(chart.getAttribute("data-vega-leaves")).toBe("2");
    expect(chart.getAttribute("data-vega-rows")).toBe("2");
  });

  it("Journey 3: Vega Widget recipient-binding preview/apply, 503 retry with identical Idempotency-Key, replay & 409 mismatch, and 412 CAS conflict recovery", async () => {
    const { release } = harness.seedPublishedVegaAsset();
    harness.currentUser = "user-b";
    const wsRec = harness.workspaces.get("ws-recipient-b")!;
    const onApplied = vi.fn<(res: LibraryWorkspaceApplyResult) => void>();
    const onRefresh = vi.fn();

    render(
      <LibraryInstallBindingDialog
        assetKind="widget"
        mode="install"
        onApplied={onApplied}
        onClose={() => {}}
        onRefreshWorkspace={onRefresh}
        open
        release={release}
        workspace={wsRec.workspace}
        workspaceEtag={wsRec.etag}
      />,
    );

    // Recipient binds own parameter slot
    fireEvent.change(screen.getByTestId("library-binding-slot-symbol"), { target: { value: "2317.TW" } });
    fireEvent.click(screen.getByTestId("library-preview-action-btn"));
    await screen.findByTestId("library-install-preview-result");

    // Inject transient 503 on first apply attempt
    harness.failNextApplyWith503 = true;
    fireEvent.click(screen.getByTestId("library-apply-action-btn"));
    const retryErr = await screen.findByTestId("library-install-error");
    expect(retryErr.getAttribute("data-error-detail")).toBe("library_persistence_retryable");

    // Retry reuses the EXACT same Idempotency-Key and succeeds without duplicating widgets
    fireEvent.click(screen.getByTestId("library-apply-action-btn"));
    await waitFor(() => expect(onApplied).toHaveBeenCalledTimes(1));
    expect(harness.seenApplyIdemKeys).toHaveLength(2);
    expect(harness.seenApplyIdemKeys[0]).toBe(harness.seenApplyIdemKeys[1]);
    expect(onApplied.mock.calls[0][0].workspace.dashboardVersion).toBe(2);

    // Replaying the exact same apply request & Idempotency-Key returns replayed=true without mutating workspace
    const installedPreviewId = onApplied.mock.calls[0][0].installation!.sourceProposalId!;
    const replayed = await applyLibraryInstallation(
      { previewId: installedPreviewId, acknowledgeDeprecation: false },
      { ifMatch: wsRec.etag, idempotencyKey: harness.seenApplyIdemKeys[0] },
    );
    expect(replayed.replayed).toBe(true);
    expect(replayed.workspace.dashboardVersion).toBe(2);

    // Reusing the same Idempotency-Key with a DIFFERENT payload fails closed with 409 idempotency_payload_mismatch
    await expect(
      applyLibraryInstallation(
        { previewId: "libprev_different", acknowledgeDeprecation: false },
        { ifMatch: wsRec.etag, idempotencyKey: harness.seenApplyIdemKeys[0] },
      ),
    ).rejects.toMatchObject({
      status: 409,
      details: { detail_type: "idempotency_payload_mismatch" },
    });

    // Verify 412 CAS conflict prompts Refresh Workspace & Re-Preview
    cleanup();
    const updatedWs = harness.workspaces.get("ws-recipient-b")!;
    render(
      <LibraryInstallBindingDialog
        assetKind="widget"
        mode="install"
        onApplied={onApplied}
        onClose={() => {}}
        onRefreshWorkspace={onRefresh}
        open
        release={release}
        workspace={updatedWs.workspace}
        workspaceEtag={updatedWs.etag}
      />,
    );
    fireEvent.click(screen.getByTestId("library-preview-action-btn"));
    await screen.findByTestId("library-install-preview-result");

    harness.failNextApplyWith412 = true;
    fireEvent.click(screen.getByTestId("library-apply-action-btn"));
    const casErr = await screen.findByTestId("library-install-error");
    expect(casErr.getAttribute("data-error-detail")).toBe("workspace_etag_mismatch");
    fireEvent.click(screen.getByTestId("library-cas-refresh-btn"));
    expect(onRefresh).toHaveBeenCalledTimes(1);
  });

  it("Journey 4: Reviewed Plugin (agora.candidate.members) install -> pinned preservation on v1.1.0 -> upgrade -> rollback -> safety revocation AND 120s status lease expiry", async () => {
    const { asset, release100 } = harness.seedPublishedPluginAsset();
    harness.currentUser = "user-b";
    const initialRec = harness.workspaces.get("ws-recipient-b")!;
    let latestResult: LibraryWorkspaceApplyResult | null = null;

    // 1. Install reviewed plugin v1.0.0 into recipient workspace
    render(
      <LibraryBrowserPanel
        initialTab="tenant"
        onWorkspaceApplied={(res) => {
          latestResult = res;
        }}
        workspace={initialRec.workspace}
        workspaceEtag={initialRec.etag}
      />,
    );

    fireEvent.click(await screen.findByTestId(`library-inspect-${asset.assetId}`));
    const lockBox = await screen.findByTestId("library-dependency-lock");
    expect(lockBox.textContent).toContain(CANONICAL_PLUGIN_DATA_SOURCE);
    fireEvent.click(await screen.findByTestId("library-detail-install-btn"));
    fireEvent.click(screen.getByTestId("library-preview-action-btn"));
    await screen.findByTestId("library-install-preview-result");
    fireEvent.click(screen.getByTestId("library-apply-action-btn"));
    await waitFor(() => expect(latestResult).not.toBeNull());

    const ins100Id = latestResult!.installationId!;
    expect(latestResult!.installation?.pinnedReleaseVersion).toBe("1.0.0");

    // 2. Author publishes v1.1.0 -> existing installation MUST remain pinned at 1.0.0 with updateAvailable notice
    harness.publishPluginV110();
    fireEvent.click(screen.getByTestId("library-tab-installed"));
    const pinLabel = await screen.findByTestId(`library-installation-pin-${ins100Id}`);
    expect(pinLabel.textContent).toContain("1.0.0");
    const updateNotice = await screen.findByTestId(`library-installation-update-notice-${ins100Id}`);
    expect(updateNotice.textContent).toContain("1.1.0");

    // 3. Explicit upgrade preview + apply to v1.1.0
    fireEvent.click(screen.getByTestId(`library-install-upgrade-btn-${ins100Id}`));
    fireEvent.click(screen.getByTestId("library-preview-action-btn"));
    await screen.findByTestId("library-lifecycle-preview-result");
    fireEvent.click(screen.getByTestId("library-apply-action-btn"));

    await waitFor(() => expect(latestResult!.installation?.pinnedReleaseVersion).toBe("1.1.0"));
    const ins110Id = latestResult!.installationId!;

    // 4. Explicit rollback preview + apply back to v1.0.0
    const rollbackBtn = await screen.findByTestId(`library-install-rollback-btn-${ins110Id}`);
    fireEvent.click(rollbackBtn);
    fireEvent.click(screen.getByTestId("library-preview-action-btn"));
    await screen.findByTestId("library-lifecycle-preview-result");
    fireEvent.click(screen.getByTestId("library-apply-action-btn"));
    await waitFor(() => expect(latestResult!.installation?.pinnedReleaseVersion).toBe("1.0.0"));

    // 5. Real 120s status freshness lease expiry on PluginWidgetHost + PluginRuntimeStatusStore
    cleanup();
    let monotonicClock = 1_000;
    const scheduledTimers = new Map<number, { fn: () => void; fireAt: number }>();
    let timerSeq = 1;
    const statusStore = new PluginRuntimeStatusStore({
      fetchImpl: (u, init) => harness.fetch(u, init),
      now: () => monotonicClock,
      setTimer: (fn, ms) => {
        const id = timerSeq++;
        scheduledTimers.set(id, { fn, fireAt: monotonicClock + ms });
        return id;
      },
      clearTimer: (h) => {
        scheduledTimers.delete(h as number);
      },
    });
    const currentWsBeforeRevoke = harness.workspaces.get("ws-recipient-b")!;
    const pluginWidget = makeReviewedPluginWidgetSpec("1.0.0", `installed-${release100.releaseId}`);
    const runtimeContext = {
      kind: "workspace" as const,
      id: currentWsBeforeRevoke.workspace.id,
      revision: currentWsBeforeRevoke.etag,
    };

    render(
      <PluginWidgetHost
        dataSource={pluginWidget.dataSource}
        pin={pluginWidget.plugin}
        registryVersion={pluginWidget.registry_version}
        runtimeContext={runtimeContext}
        statusSource={statusStore}
        strategyId={currentWsBeforeRevoke.workspace.strategyId}
        widgetId={pluginWidget.id}
        widgetType={pluginWidget.widgetType}
      />,
    );

    // Mounts cleanly after verified 120s BE status lease
    await waitFor(() => {
      expect(screen.getByTestId("plugin-widget-host").getAttribute("data-plugin-state")).toBe("ready");
    });

    // At 119_999ms (1ms before 120s expiry), failed 503 poll MUST NOT extend the lease
    monotonicClock = 1_000 + FRESHNESS_LEASE_MS - 1;
    harness.failNextPluginStatusWith503 = true;
    await act(async () => {
      await statusStore.tick(runtimeContext);
    });
    expect(screen.getByTestId("plugin-widget-host").getAttribute("data-plugin-state")).toBe("ready");

    // At exact 120_000ms lease expiry, firing expiry timer stops plugin immediately with status_stale
    monotonicClock = 1_000 + FRESHNESS_LEASE_MS;
    await act(async () => {
      for (const [id, entry] of [...scheduledTimers.entries()]) {
        if (entry.fireAt <= monotonicClock) {
          scheduledTimers.delete(id);
          entry.fn();
        }
      }
    });
    await waitFor(() => {
      const blocked = screen.getByTestId("plugin-widget-blocked");
      expect(blocked.getAttribute("data-reason")).toBe("status_stale");
    });

    // 6. Security revocation of v1.0.0 blocks execution in WorkspaceGridEditor despite exact pin,
    //    preserving unrelated widget and offering compatible v1.1.0 replacement!
    release100.publicationState = "revoked";
    for (const ins of harness.installations.values()) {
      if (ins.releaseId === release100.releaseId && ins.status === "active") {
        ins.status = "revoked_blocked";
      }
    }

    cleanup();
    const currentWs = harness.workspaces.get("ws-recipient-b")!;
    render(
      <WorkspaceGridEditor
        initialEtag={currentWs.etag}
        initialWorkspace={currentWs.workspace}
      />,
    );

    await screen.findByTestId("workspace-revoked-plugin-banner");
    const revokedWidgetId = `installed-${release100.releaseId}`;
    expect(await screen.findByTestId(`workspace-widget-revoked-blocked-${revokedWidgetId}`)).toBeTruthy();
    expect(screen.getByTestId("workspace-widget-w-existing-keep")).toBeTruthy();
    expect(screen.getByTestId(`workspace-widget-revoked-replace-${revokedWidgetId}`)).toBeTruthy();
  });

  it("Journey 5: Canonical Factor Series (factor_series / agora.factor.series) save, publish, install on non-default strategy lens, null-preserving Data V2 query, and entitlement denial", async () => {
    const factorWs = harness.workspaces.get("ws-factor-neutral-b")!;
    const factorWidget = makeFactorWidgetSpec("w-factor-author");
    const onSaved = vi.fn();

    // 1. Author A saves & publishes canonical Factor Series widget
    harness.currentUser = "user-a";
    const { rerender } = render(
      <LibrarySavePublishDialog
        mode="save_widget"
        onClose={() => {}}
        onSaved={onSaved}
        open
        widget={factorWidget}
        workspace={factorWs.workspace}
      />,
    );
    fireEvent.click(screen.getByTestId("library-save-submit"));
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
    const savedFactorAsset = onSaved.mock.calls[0][0];

    const onPublished = vi.fn();
    rerender(
      <LibrarySavePublishDialog
        asset={savedFactorAsset}
        assetEtag={savedFactorAsset.etag}
        mode="publish"
        onClose={() => {}}
        onPublished={onPublished}
        open
      />,
    );
    fireEvent.change(screen.getByTestId("library-publish-version"), { target: { value: "1.0.0" } });
    fireEvent.click(screen.getByTestId("library-publish-preview-btn"));
    await screen.findByTestId("library-publish-preview-box");
    fireEvent.click(screen.getByTestId("library-publish-confirm-btn"));
    await waitFor(() => expect(onPublished).toHaveBeenCalledTimes(1));
    const factorRelease = onPublished.mock.calls[0][0];
    expect(factorRelease.dependencyLock.factor_rules?.[0]?.evaluator_semantics_version).toBe(
      FACTOR_EVALUATOR_SEMANTICS_VERSION,
    );

    // 2. Entitled User B installs into non-default strategy lens (strat-factor-neutral)
    harness.currentUser = "user-b";
    cleanup();
    const onApplied = vi.fn<(res: LibraryWorkspaceApplyResult) => void>();
    render(
      <LibraryInstallBindingDialog
        assetKind="widget"
        mode="install"
        onApplied={onApplied}
        onClose={() => {}}
        open
        release={factorRelease}
        workspace={factorWs.workspace}
        workspaceEtag={factorWs.etag}
      />,
    );
    fireEvent.click(screen.getByTestId("library-preview-action-btn"));
    await screen.findByTestId("library-install-preview-result");
    fireEvent.click(screen.getByTestId("library-apply-action-btn"));
    await waitFor(() => expect(onApplied).toHaveBeenCalledTimes(1));
    expect(onApplied.mock.calls[0][0].workspace.strategyId).toBe("strat-factor-neutral");

    // 3. Data V2 WidgetDataResolver query preserves explicit null warmup point (never coerced to 0)
    const resolver = new WidgetDataResolver((req, opts) => queryTradingData(req, opts));
    const entitledScope = {
      tenantId: "pantheon-dev",
      userId: "user-b",
      entitlementKey: "factor:entitled",
      registryVersion: PINNED_REGISTRY_V3_VERSION,
      registryChecksum: PINNED_REGISTRY_V3_CHECKSUM,
    };
    const factorResult = await resolver.resolve(entitledScope, {
      widgetType: "factor_series",
      dataSource: CANONICAL_FACTOR_DATA_SOURCE,
      params: makeCanonicalFactorQueryV2() as unknown as Record<string, unknown>,
    });
    expect(factorResult.state).toBe("ok");
    expect(factorResult.rows[0]?.value).toBeNull();
    expect(factorResult.rows[1]?.value).toBe(0);
    expect(factorResult.rows[2]?.value).toBe(1.42);

    // 4. Unentitled User C (no agora.factor.series entitlement) is blocked at install preview AND Data V2 query
    harness.currentUser = "user-c";
    const deniedPreview = await previewLibraryInstallation({
      releaseId: factorRelease.releaseId,
      workspaceId: factorWs.workspace.id,
    });
    expect(deniedPreview.canActivate).toBe(false);
    expect(deniedPreview.missingDependencies[0]).toMatchObject({
      reason: "library_source_entitlement_missing",
      dataSource: CANONICAL_FACTOR_DATA_SOURCE,
    });

    const deniedData = await resolver.resolve(
      {
        tenantId: "pantheon-dev",
        userId: "user-c",
        entitlementKey: "factor:denied",
        registryVersion: PINNED_REGISTRY_V3_VERSION,
        registryChecksum: PINNED_REGISTRY_V3_CHECKSUM,
      },
      {
        widgetType: "factor_series",
        dataSource: CANONICAL_FACTOR_DATA_SOURCE,
        params: makeCanonicalFactorQueryV2() as unknown as Record<string, unknown>,
      },
    );
    expect(deniedData.state).toBe("denied");
    expect(deniedData.reason).toBe("DATASET_NOT_ENTITLED");
  });

  it("Journey 6: Old widget_registry.v2 pin compatibility, template unlist-at-apply rejection, entitlement draft fallback, partial copied draft, and uninstall preserving unrelated widgets", async () => {
    // 0. Old widget_registry.v2 pin compatibility alongside widget_registry.v3
    const { release: v2Release } = harness.seedPublishedVegaAsset(PINNED_REGISTRY_V2_VERSION);
    expect(v2Release.dependencyLock.registry.registry_version).toBe(PINNED_REGISTRY_V2_VERSION);
    expect(v2Release.dependencyLock.registry.registry_checksum).toBe(PINNED_REGISTRY_V2_CHECKSUM);
    harness.currentUser = "user-b";
    const v2WsRec = harness.workspaces.get("ws-recipient-b")!;
    const v2Preview = await previewLibraryInstallation({
      releaseId: v2Release.releaseId,
      workspaceId: v2WsRec.workspace.id,
    });
    expect(v2Preview.canActivate).toBe(true);
    const v2Applied = await applyLibraryInstallation(
      { previewId: v2Preview.previewId },
      { ifMatch: v2Preview.baseWorkspaceEtag },
    );
    const installedV2Widget = v2Applied.workspace.views[0].widgets.find((w) =>
      w.id.includes(v2Release.releaseId),
    )!;
    expect(installedV2Widget.spec_version).toBe("2.1");
    expect(installedV2Widget.chartSpec.spec_version).toBe("2.0");
    expect(installedV2Widget.registry_version).toBe(PINNED_REGISTRY_V2_VERSION);
    expect(installedV2Widget.registry_checksum).toBe(PINNED_REGISTRY_V2_CHECKSUM);
    expect(validateTradingRoomWidgetSpec(installedV2Widget)).toMatchObject({
      ok: true,
      registryVersion: PINNED_REGISTRY_V2_VERSION,
      registryChecksum: PINNED_REGISTRY_V2_CHECKSUM,
    });

    // Reset baseline workspace for template journey
    const { release } = harness.seedPublishedTemplateAsset();
    const wsRec = harness.workspaces.get("ws-recipient-b")!;
    const versionBeforeUnlist = wsRec.workspace.dashboardVersion;
    const onApplied = vi.fn<(res: LibraryWorkspaceApplyResult) => void>();

    // 1. Unlist-at-apply rejection: preview succeeds, author unlists before apply -> 409 library_release_unlisted, workspace unchanged
    render(
      <LibraryInstallBindingDialog
        assetKind="workspace_template"
        mode="install"
        onApplied={onApplied}
        onClose={() => {}}
        open
        release={release}
        workspace={wsRec.workspace}
        workspaceEtag={wsRec.etag}
      />,
    );
    fireEvent.click(screen.getByTestId("library-preview-action-btn"));
    await screen.findByTestId("library-install-preview-result");

    release.publicationState = "unlisted";
    fireEvent.click(screen.getByTestId("library-apply-action-btn"));
    const unlistErr = await screen.findByTestId("library-install-error");
    expect(unlistErr.getAttribute("data-error-detail")).toBe("library_release_unlisted");
    expect(onApplied).not.toHaveBeenCalled();
    expect(harness.workspaces.get("ws-recipient-b")!.workspace.dashboardVersion).toBe(versionBeforeUnlist);

    // 2. Restore published state; test missing agora.candidate.members entitlement for user-c -> canActivate=false -> Save Private Draft
    release.publicationState = "published";
    harness.currentUser = "user-c";
    const onDraftSaved = vi.fn();
    cleanup();
    render(
      <LibraryInstallBindingDialog
        assetKind="workspace_template"
        mode="install"
        onClose={() => {}}
        onDraftSaved={onDraftSaved}
        open
        release={release}
        workspace={wsRec.workspace}
        workspaceEtag={wsRec.etag}
      />,
    );
    fireEvent.click(screen.getByTestId("library-preview-action-btn"));
    await screen.findByTestId("library-preview-missing-deps");
    expect(screen.queryByTestId("library-apply-action-btn")).toBeNull();
    fireEvent.click(screen.getByTestId("library-save-unavailable-draft-btn"));
    await waitFor(() => expect(onDraftSaved).toHaveBeenCalledTimes(1));

    // 3. Partial optional widget deselection -> recipient copied draft (mode='copied'), no active pin of original release
    harness.currentUser = "user-b";
    cleanup();
    render(
      <LibraryInstallBindingDialog
        assetKind="workspace_template"
        mode="install"
        onApplied={onApplied}
        onClose={() => {}}
        onDraftSaved={onDraftSaved}
        open
        release={release}
        workspace={wsRec.workspace}
        workspaceEtag={wsRec.etag}
      />,
    );
    fireEvent.click(screen.getByTestId("library-optional-widget-tpl-w-optional"));
    fireEvent.click(screen.getByTestId("library-preview-action-btn"));
    await screen.findByTestId("library-install-preview-result");
    fireEvent.click(screen.getByTestId("library-apply-action-btn"));
    await waitFor(() => expect(onApplied).toHaveBeenCalledTimes(1));
    expect(onApplied.mock.calls[0][0].mode).toBe("copied");
    expect(onApplied.mock.calls[0][0].installation).toBeNull();
    expect(onApplied.mock.calls[0][0].draftAssetId).toBeTruthy();

    // 4. Full install then uninstall removes installed widget while preserving existing unrelated widget
    cleanup();
    const afterCopyWs = harness.workspaces.get("ws-recipient-b")!;
    const onFullApplied = vi.fn<(res: LibraryWorkspaceApplyResult) => void>();
    render(
      <LibraryInstallBindingDialog
        assetKind="workspace_template"
        mode="install"
        onApplied={onFullApplied}
        onClose={() => {}}
        open
        release={release}
        workspace={afterCopyWs.workspace}
        workspaceEtag={afterCopyWs.etag}
      />,
    );
    fireEvent.click(screen.getByTestId("library-preview-action-btn"));
    await screen.findByTestId("library-install-preview-result");
    fireEvent.click(screen.getByTestId("library-apply-action-btn"));
    await waitFor(() => expect(onFullApplied).toHaveBeenCalledTimes(1));
    const installedIns = onFullApplied.mock.calls[0][0].installation!;

    cleanup();
    const afterFullWs = harness.workspaces.get("ws-recipient-b")!;
    const onUninstalled = vi.fn<(res: LibraryWorkspaceApplyResult) => void>();
    render(
      <LibraryInstallBindingDialog
        installation={installedIns}
        mode="uninstall"
        onApplied={onUninstalled}
        onClose={() => {}}
        open
        workspace={afterFullWs.workspace}
        workspaceEtag={afterFullWs.etag}
      />,
    );
    fireEvent.click(screen.getByTestId("library-preview-action-btn"));
    await screen.findByTestId("library-lifecycle-preview-result");
    fireEvent.click(screen.getByTestId("library-apply-action-btn"));
    await waitFor(() => expect(onUninstalled).toHaveBeenCalledTimes(1));
    const remainingIds = onUninstalled.mock.calls[0][0].workspace.views[0].widgets.map((w) => w.id);
    expect(remainingIds).toContain("w-existing-keep");
    expect(remainingIds).not.toContain(installedIns.installedWidgetIds![0]);
  });

  it("Journey 7: Portable export/import validates digests, forbidden content, >256 KiB cap, restricted sensitivity, and creates unverified private draft without mutating workspace", async () => {
    const { asset, release } = harness.seedPublishedVegaAsset();
    harness.currentUser = "user-a";

    // 1. Export sanitized package carrying live Registry v3 checksum
    const { rerender } = render(
      <LibraryImportExportDialog
        assetId={asset.assetId}
        mode="export"
        onClose={() => {}}
        open
        releaseId={release.releaseId}
      />,
    );
    fireEvent.click(screen.getByTestId("library-export-run-btn"));
    const exportBox = await screen.findByTestId("library-export-result");
    expect(exportBox.textContent).toContain("package_sha256:");
    expect((screen.getByTestId("library-export-json") as HTMLTextAreaElement).value).toContain(
      PINNED_REGISTRY_V3_CHECKSUM,
    );

    // 2. Restricted asset export is rejected with 403 sensitivity policy
    asset.sensitivity = "restricted";
    rerender(
      <LibraryImportExportDialog
        assetId={asset.assetId}
        mode="export"
        onClose={() => {}}
        open
      />,
    );
    fireEvent.click(screen.getByTestId("library-export-run-btn"));
    await screen.findByTestId("library-import-export-error");

    // 3. Import rejections: oversized >256 KiB, tampered digest, forbidden script/action
    const onImported = vi.fn();
    rerender(
      <LibraryImportExportDialog
        mode="import"
        onClose={() => {}}
        onImported={onImported}
        open
      />,
    );

    const oversized = JSON.stringify({ ...makeValidPortablePackage(), description: "x".repeat(LIBRARY_MAX_PORTABLE_PACKAGE_BYTES + 100) });
    fireEvent.change(screen.getByTestId("library-import-textarea"), { target: { value: oversized } });
    fireEvent.click(screen.getByTestId("library-import-submit-btn"));
    expect(screen.getByTestId("library-import-export-error")).toBeTruthy();

    const tampered = JSON.stringify({ ...makeValidPortablePackage(), package_sha256: "bad_digest" });
    fireEvent.change(screen.getByTestId("library-import-textarea"), { target: { value: tampered } });
    fireEvent.click(screen.getByTestId("library-import-submit-btn"));
    await screen.findByTestId("library-import-export-error");

    const forbidden = JSON.stringify({ ...makeValidPortablePackage(), title: "<script>alert(1)</script>" });
    fireEvent.change(screen.getByTestId("library-import-textarea"), { target: { value: forbidden } });
    fireEvent.click(screen.getByTestId("library-import-submit-btn"));
    await screen.findByTestId("library-import-export-error");
    expect(onImported).not.toHaveBeenCalled();

    // 4. Valid import creates unverified private draft with zero active workspace mutation
    const wsVersionBefore = harness.workspaces.get("ws-recipient-b")!.workspace.dashboardVersion;
    const valid = JSON.stringify(makeValidPortablePackage());
    fireEvent.change(screen.getByTestId("library-import-textarea"), { target: { value: valid } });
    fireEvent.click(screen.getByTestId("library-import-submit-btn"));

    await screen.findByTestId("library-import-result");
    expect(onImported).toHaveBeenCalledTimes(1);
    expect(onImported.mock.calls[0][0].originType).toBe("imported");
    expect(onImported.mock.calls[0][0].attributionVerified).toBe(false);
    expect(harness.workspaces.get("ws-recipient-b")!.workspace.dashboardVersion).toBe(wsVersionBefore);
  });

  it("Global Library drawer renders canonical Vega/Factor/Plugin/ECharts browser panel and closes cleanly", async () => {
    harness.seedPublishedVegaAsset();
    harness.seedPublishedFactorAsset();
    harness.seedPublishedPluginAsset();
    harness.seedPublishedEChartsAsset();
    const onClose = vi.fn();
    render(
      <LibraryGlobalDrawer
        isNarrowViewport={false}
        isTradingRoom={false}
        onClose={onClose}
        strategyId={null}
      />,
    );
    expect(await screen.findByTestId("trading-desk-library-drawer")).toBeTruthy();
    expect(await screen.findByTestId("library-inspect-liba_vega00000001")).toBeTruthy();
    expect(await screen.findByTestId("library-inspect-liba_factor000001")).toBeTruthy();
    expect(await screen.findByTestId("library-inspect-liba_plugin000001")).toBeTruthy();
    expect(await screen.findByTestId("library-inspect-liba_echarts00001")).toBeTruthy();
    fireEvent.click(screen.getByTestId("trading-desk-library-drawer-close"));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
