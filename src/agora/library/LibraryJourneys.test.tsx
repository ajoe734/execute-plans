import React from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import "@/i18n";
import {
  LibraryBrowserPanel,
  LibraryImportExportDialog,
  LibraryInstallBindingDialog,
  LibrarySavePublishDialog,
} from "./index";
import {
  LibraryJourneyTestHarness,
  makeBaseWorkspace,
  makeVegaWidgetSpec,
  makeValidPortablePackage,
} from "./fixtures/libraryContractFixtures";
import {
  getLibraryAsset,
  LIBRARY_MAX_PORTABLE_PACKAGE_BYTES,
  searchLibrary,
  type LibraryWorkspaceApplyResult,
} from "@/lib/bff-v1/agora/library";
import WorkspaceGridEditor from "@/agora/trading-room/WorkspaceGridEditor";
import { LibraryGlobalDrawer } from "@/agora/drawers/GlobalDrawers";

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

describe("Agora Widget & Workspace Template Library End-to-End Journeys (WP-8 FE)", () => {
  let harness: LibraryJourneyTestHarness;

  beforeEach(() => {
    harness = new LibraryJourneyTestHarness();
    vi.stubGlobal("fetch", vi.fn((input: RequestInfo | URL, init?: RequestInit) => harness.fetch(input, init)));
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("Journey 1 & 2: Save private Vega Widget & Template, collect/organize/search, publish with sanitization, manage grants, and enforce cross-account 404 denial", async () => {
    const workspace = makeBaseWorkspace("ws-author-a", "user-a", 1);
    const vegaWidget = makeVegaWidgetSpec("w-vega-author");
    const onSaved = vi.fn();

    // 1. Author A saves private Vega Widget
    const { rerender } = render(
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

    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
    const savedAsset = onSaved.mock.calls[0][0];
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

    await screen.findByTestId("library-dependency-lock");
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

  it("Journey 3: Vega Widget recipient-binding preview/apply, transient 503 retry with identical Idempotency-Key, and 412 CAS conflict recovery", async () => {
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
    fireEvent.change(screen.getByTestId("library-binding-slot-symbol"), { target: { value: "2317" } });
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

  it("Journey 4: Reviewed Plugin install -> pinned preservation on v1.1.0 publish -> explicit upgrade -> rollback -> safety revocation blocking in WorkspaceGridEditor", async () => {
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
    fireEvent.click(await screen.findByTestId("library-detail-install-btn"));
    fireEvent.click(screen.getByTestId("library-preview-action-btn"));
    await screen.findByTestId("library-install-preview-result");
    fireEvent.click(screen.getByTestId("library-apply-action-btn"));
    await waitFor(() => expect(latestResult).not.toBeNull());

    const ins100Id = latestResult!.installationId!;
    expect(latestResult!.installation?.pinnedReleaseVersion).toBe("1.0.0");

    // 2. Author publishes v1.1.0 -> existing installation MUST remain pinned at 1.0.0 with updateAvailable notice!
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

    // 5. Security revocation of v1.0.0 blocks execution in WorkspaceGridEditor despite exact pin,
    //    preserving widget card/layout and offering compatible v1.1.0 replacement!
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
    const blockedPanel = await screen.findByTestId(`workspace-widget-revoked-blocked-${revokedWidgetId}`);
    expect(blockedPanel).toBeTruthy();
    // Preserves unrelated widget in layout
    expect(screen.getByTestId("workspace-widget-w-existing-keep")).toBeTruthy();
    // Offers reviewed compatible replacement button
    expect(screen.getByTestId(`workspace-widget-revoked-replace-${revokedWidgetId}`)).toBeTruthy();
  });

  it("Journey 5: Workspace Template unlist-at-apply rejection, unavailable source draft fallback, partial optional deselection copied draft, and uninstall preserving unrelated widgets", async () => {
    const { release } = harness.seedPublishedTemplateAsset();
    harness.currentUser = "user-b";
    const wsRec = harness.workspaces.get("ws-recipient-b")!;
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

    // Author unlists release between preview and apply
    release.publicationState = "unlisted";
    fireEvent.click(screen.getByTestId("library-apply-action-btn"));
    const unlistErr = await screen.findByTestId("library-install-error");
    expect(unlistErr.getAttribute("data-error-detail")).toBe("library_release_unlisted");
    expect(onApplied).not.toHaveBeenCalled();
    expect(harness.workspaces.get("ws-recipient-b")!.workspace.dashboardVersion).toBe(1);

    // 2. Restore published state; test missing entitlement for user-c -> canActivate=false -> Save Private Draft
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

  it("Journey 6: Portable export/import validates digests, forbidden content, >256 KiB cap, restricted sensitivity, and creates unverified private draft without mutating workspace", async () => {
    const { asset, release } = harness.seedPublishedVegaAsset();
    harness.currentUser = "user-a";

    // 1. Export sanitized package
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

  it("Global Library drawer renders browser panel and closes cleanly", async () => {
    harness.seedPublishedVegaAsset();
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
    fireEvent.click(screen.getByTestId("trading-desk-library-drawer-close"));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
