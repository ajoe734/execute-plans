import React, { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

import {
  listLibraryCollections,
  listLibraryInstallations,
  removeLibraryCollectionEntry,
  searchLibrary,
  updateLibraryCollectionEntry,
  type LibraryAsset,
  type LibraryAssetKind,
  type LibraryCollectionEntry,
  type LibraryCompatibilityStatus,
  type LibraryInstallation,
  type LibraryRelease,
  type LibrarySearchItem,
  type LibrarySearchScope,
  type LibraryWorkspaceApplyResult,
} from "@/lib/bff-v1/agora/library";
import type {
  TradingRoomWidgetSpec,
  TradingRoomWorkspace,
} from "@/lib/bff-v1/agora/tradingRoomTypes";
import { libraryCopy, libraryErrorCopy } from "@/agora/i18n";
import { LibraryAssetDetailDrawer } from "./LibraryAssetDetailDrawer";
import { LibraryImportExportDialog } from "./LibraryImportExportDialog";
import {
  LibraryInstallBindingDialog,
  type LibraryApplyMode,
} from "./LibraryInstallBindingDialog";
import { LibrarySavePublishDialog } from "./LibrarySavePublishDialog";

const COLORS = {
  accent: "#e8b750",
  border: "#2a2e38",
  borderStrong: "#3a4254",
  danger: "#ff6b6b",
  good: "#56d98b",
  muted: "#8c96a6",
  panel: "#171b22",
  panelElevated: "#1e2330",
  panelInset: "#11151d",
  text: "#f0ece4",
  textSoft: "#c4ccda",
  warning: "#f0b84d",
};

export type LibraryBrowserTab = LibrarySearchScope | "installed";

export interface LibraryBrowserPanelProps {
  workspace?: TradingRoomWorkspace | null;
  workspaceEtag?: string | null;
  targetViewId?: string | null;
  initialTab?: LibraryBrowserTab;
  initialSaveWidget?: TradingRoomWidgetSpec | null;
  initialSaveTemplate?: boolean;
  onRefreshWorkspace?: () => Promise<void> | void;
  onWorkspaceApplied?: (result: LibraryWorkspaceApplyResult) => void;
  onClose?: () => void;
}

export function LibraryBrowserPanel({
  workspace,
  workspaceEtag,
  targetViewId,
  initialTab = "all",
  initialSaveWidget = null,
  initialSaveTemplate = false,
  onRefreshWorkspace,
  onWorkspaceApplied,
  onClose,
}: LibraryBrowserPanelProps): JSX.Element {
  const { i18n } = useTranslation();
  const lang = i18n.language;

  const [activeTab, setActiveTab] = useState<LibraryBrowserTab>(initialTab);
  const [query, setQuery] = useState("");
  const [kindFilter, setKindFilter] = useState<"" | LibraryAssetKind>("");
  const [rendererFilter, setRendererFilter] = useState("");
  const [dataSourceFilter, setDataSourceFilter] = useState("");
  const [compatFilter, setCompatFilter] = useState<"" | LibraryCompatibilityStatus>("");
  const [tagFilter, setTagFilter] = useState("");

  const [items, setItems] = useState<LibrarySearchItem[]>([]);
  const [total, setTotal] = useState(0);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [collections, setCollections] = useState<LibraryCollectionEntry[]>([]);
  const [installations, setInstallations] = useState<LibraryInstallation[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Selected detail & dialogs
  const [selectedAsset, setSelectedAsset] = useState<{
    assetId: string;
    releaseId?: string | null;
  } | null>(null);
  const [savePublishState, setSavePublishState] = useState<{
    open: boolean;
    mode: "save_widget" | "save_template" | "publish";
    widget?: TradingRoomWidgetSpec | null;
    asset?: LibraryAsset | null;
    assetEtag?: string | null;
  }>(() => ({
    open: Boolean(initialSaveWidget || initialSaveTemplate),
    mode: initialSaveWidget ? "save_widget" : "save_template",
    widget: initialSaveWidget,
  }));
  const [importExportState, setImportExportState] = useState<{
    open: boolean;
    mode: "export" | "import";
    assetId?: string | null;
    releaseId?: string | null;
  }>({ open: false, mode: "import" });
  const [applyDialogState, setApplyDialogState] = useState<{
    open: boolean;
    mode: LibraryApplyMode;
    assetKind?: LibraryAssetKind;
    release?: LibraryRelease | null;
    installation?: LibraryInstallation | null;
    targetReleaseId?: string | null;
  }>({ open: false, mode: "install" });

  // Collection inline edit state
  const [editingEntryId, setEditingEntryId] = useState<string | null>(null);
  const [editFolder, setEditFolder] = useState("");
  const [editTags, setEditTags] = useState("");
  const [editFollow, setEditFollow] = useState(true);

  const loadTabData = useCallback(
    async (cursor?: string | null, append = false) => {
      setLoading(true);
      setError(null);
      try {
        if (activeTab === "collection") {
          const entries = await listLibraryCollections();
          setCollections(entries);
        } else if (activeTab === "installed") {
          const rows = await listLibraryInstallations();
          setInstallations(rows);
        } else {
          const res = await searchLibrary({
            scope: activeTab,
            q: query.trim() || undefined,
            kind: kindFilter || undefined,
            renderer: rendererFilter || undefined,
            dataSource: dataSourceFilter.trim() || undefined,
            compatibility: compatFilter || undefined,
            tag: tagFilter.trim() || undefined,
            cursor: cursor ?? undefined,
          });
          setItems((prev) => (append ? [...prev, ...res.items] : res.items));
          setTotal(res.total);
          setNextCursor(res.nextCursor);
        }
      } catch (err) {
        setError(libraryErrorCopy(lang, err));
      } finally {
        setLoading(false);
      }
    },
    [
      activeTab,
      query,
      kindFilter,
      rendererFilter,
      dataSourceFilter,
      compatFilter,
      tagFilter,
      lang,
    ],
  );

  useEffect(() => {
    void loadTabData(null, false);
  }, [loadTabData]);

  async function handleRemoveCollection(entryId: string) {
    setError(null);
    try {
      await removeLibraryCollectionEntry(entryId);
      setCollections((prev) => prev.filter((c) => c.entryId !== entryId));
    } catch (err) {
      setError(libraryErrorCopy(lang, err));
    }
  }

  async function handleSaveCollectionEdit(entryId: string) {
    setError(null);
    try {
      const updated = await updateLibraryCollectionEntry(entryId, {
        folderName: editFolder.trim() || "default",
        personalTags: editTags
          .split(",")
          .map((t) => t.trim())
          .filter(Boolean),
        followUpdates: editFollow,
      });
      setCollections((prev) =>
        prev.map((c) => (c.entryId === entryId ? updated.entry : c)),
      );
      setEditingEntryId(null);
    } catch (err) {
      setError(libraryErrorCopy(lang, err));
    }
  }

  const tabs: Array<{ id: LibraryBrowserTab; label: string }> = [
    { id: "all", label: libraryCopy(lang, "scopeAll") },
    { id: "mine", label: libraryCopy(lang, "scopeMine") },
    { id: "collection", label: libraryCopy(lang, "scopeCollection") },
    { id: "shared", label: libraryCopy(lang, "scopeShared") },
    { id: "tenant", label: libraryCopy(lang, "scopeTenant") },
    { id: "installed", label: libraryCopy(lang, "scopeInstalled") },
  ];

  const revokedInstallations = installations.filter(
    (ins) => ins.status === "revoked_blocked",
  );

  return (
    <div
      data-testid="library-browser-panel"
      style={{ display: "flex", flexDirection: "column", gap: 10, minHeight: 0 }}
    >
      {/* Top action strip */}
      <div
        style={{
          alignItems: "center",
          display: "flex",
          flexWrap: "wrap",
          gap: 6,
          justifyContent: "space-between",
        }}
      >
        <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
          {workspace ? (
            <button
              data-testid="library-save-workspace-template-btn"
              onClick={() =>
                setSavePublishState({ open: true, mode: "save_template" })
              }
              style={primaryButtonStyle}
              type="button"
            >
              {libraryCopy(lang, "saveCurrentWorkspace")}
            </button>
          ) : null}
          <button
            data-testid="library-open-import-btn"
            onClick={() => setImportExportState({ open: true, mode: "import" })}
            style={secondaryButtonStyle}
            type="button"
          >
            {libraryCopy(lang, "openImport")}
          </button>
          <button
            data-testid="library-refresh-btn"
            onClick={() => void loadTabData(null, false)}
            style={secondaryButtonStyle}
            type="button"
          >
            {libraryCopy(lang, "refresh")}
          </button>
        </div>
        {onClose ? (
          <button
            data-testid="library-browser-close-btn"
            onClick={onClose}
            style={secondaryButtonStyle}
            type="button"
          >
            {libraryCopy(lang, "close")}
          </button>
        ) : null}
      </div>

      {/* Scope tabs */}
      <div
        data-testid="library-scope-tabs"
        role="tablist"
        style={{ display: "flex", flexWrap: "wrap", gap: 4 }}
      >
        {tabs.map((tab) => {
          const active = activeTab === tab.id;
          return (
            <button
              aria-selected={active}
              data-testid={`library-tab-${tab.id}`}
              key={tab.id}
              onClick={() => setActiveTab(tab.id)}
              role="tab"
              style={{
                background: active ? "rgba(232, 183, 80, 0.16)" : COLORS.panelInset,
                border: `1px solid ${active ? COLORS.accent : COLORS.border}`,
                borderRadius: 6,
                color: active ? COLORS.accent : COLORS.textSoft,
                cursor: "pointer",
                fontSize: 11,
                fontWeight: active ? 800 : 600,
                padding: "5px 8px",
              }}
              type="button"
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* Search & Filter bar (for search-backed scopes) */}
      {activeTab !== "collection" && activeTab !== "installed" ? (
        <div
          data-testid="library-search-filters"
          style={{
            background: COLORS.panelInset,
            border: `1px solid ${COLORS.border}`,
            borderRadius: 8,
            display: "grid",
            gap: 6,
            padding: 8,
          }}
        >
          <input
            aria-label={libraryCopy(lang, "searchPlaceholder")}
            data-testid="library-search-input"
            onChange={(e) => setQuery(e.target.value)}
            placeholder={libraryCopy(lang, "searchPlaceholder")}
            style={inputStyle}
            type="search"
            value={query}
          />
          <div style={{ display: "grid", gap: 6, gridTemplateColumns: "repeat(auto-fit, minmax(110px, 1fr))" }}>
            <select
              data-testid="library-filter-kind"
              onChange={(e) => setKindFilter(e.target.value as "" | LibraryAssetKind)}
              style={inputStyle}
              value={kindFilter}
            >
              <option value="">{libraryCopy(lang, "filterAllKinds")}</option>
              <option value="widget">{libraryCopy(lang, "filterWidget")}</option>
              <option value="workspace_template">{libraryCopy(lang, "filterTemplate")}</option>
            </select>

            <select
              data-testid="library-filter-renderer"
              onChange={(e) => setRendererFilter(e.target.value)}
              style={inputStyle}
              value={rendererFilter}
            >
              <option value="">{libraryCopy(lang, "filterAllRenderers")}</option>
              <option value="chart_spec">chart_spec / ECharts</option>
              <option value="vega_lite">vega_lite</option>
              <option value="plugin">plugin</option>
              <option value="builtin">builtin</option>
            </select>

            <select
              data-testid="library-filter-compatibility"
              onChange={(e) => setCompatFilter(e.target.value as "" | LibraryCompatibilityStatus)}
              style={inputStyle}
              value={compatFilter}
            >
              <option value="">{libraryCopy(lang, "filterCompatibilityAll")}</option>
              <option value="compatible">compatible</option>
              <option value="deprecated">deprecated</option>
              <option value="requires_upgrade">requires_upgrade</option>
            </select>

            <input
              data-testid="library-filter-data-source"
              onChange={(e) => setDataSourceFilter(e.target.value)}
              placeholder={libraryCopy(lang, "filterDataSourcePlaceholder")}
              style={inputStyle}
              type="text"
              value={dataSourceFilter}
            />

            <input
              data-testid="library-filter-tag"
              onChange={(e) => setTagFilter(e.target.value)}
              placeholder={libraryCopy(lang, "filterTagPlaceholder")}
              style={inputStyle}
              type="text"
              value={tagFilter}
            />
          </div>
          <div style={{ color: COLORS.muted, fontSize: 11 }}>
            {libraryCopy(lang, "totalCount", { count: total })}
          </div>
        </div>
      ) : null}

      {error ? (
        <div data-testid="library-browser-error" role="alert" style={errorBoxStyle}>
          {error}
        </div>
      ) : null}

      {loading ? (
        <div data-testid="library-browser-loading" style={{ color: COLORS.muted, fontSize: 12 }}>
          {libraryCopy(lang, "loading")}
        </div>
      ) : null}

      {/* Selected asset detail panel */}
      {selectedAsset ? (
        <LibraryAssetDetailDrawer
          assetId={selectedAsset.assetId}
          canInstall={Boolean(workspace)}
          initialReleaseId={selectedAsset.releaseId}
          onClose={() => setSelectedAsset(null)}
          onCollected={() => void loadTabData(null, false)}
          onInstallRelease={(asset, release) =>
            setApplyDialogState({
              open: true,
              mode: "install",
              assetKind: asset.assetKind,
              release,
            })
          }
          onMutated={() => void loadTabData(null, false)}
          onOpenExport={(aid, rid) =>
            setImportExportState({ open: true, mode: "export", assetId: aid, releaseId: rid })
          }
          onOpenPublish={(asset, assetEtag) =>
            setSavePublishState({ open: true, mode: "publish", asset, assetEtag })
          }
        />
      ) : null}

      {/* Tab content: Collection */}
      {activeTab === "collection" ? (
        <div data-testid="library-collection-list" style={{ display: "grid", gap: 8 }}>
          {collections.length === 0 && !loading ? (
            <div style={{ color: COLORS.muted, fontSize: 12 }}>
              {libraryCopy(lang, "emptyResults")}
            </div>
          ) : null}
          {collections.map((entry) => {
            const isEditing = editingEntryId === entry.entryId;
            return (
              <div
                data-testid={`library-collection-entry-${entry.entryId}`}
                key={entry.entryId}
                style={cardStyle}
              >
                <div style={{ alignItems: "center", display: "flex", justifyContent: "space-between", gap: 8 }}>
                  <div>
                    <strong style={{ color: COLORS.text, fontSize: 13 }}>
                      {entry.title || entry.assetId}
                    </strong>
                    <div style={{ color: COLORS.muted, fontSize: 11 }}>
                      {libraryCopy(lang, "folderLabel")}: {entry.folderName}
                      {entry.personalTags.length > 0 ? ` · #${entry.personalTags.join(" #")}` : ""}
                    </div>
                  </div>
                  <div style={{ display: "flex", gap: 6 }}>
                    {entry.accessStatus === "available" ? (
                      <button
                        data-testid={`library-collection-inspect-${entry.entryId}`}
                        onClick={() =>
                          setSelectedAsset({
                            assetId: entry.assetId,
                            releaseId: entry.pinnedReleaseId,
                          })
                        }
                        style={secondaryButtonStyle}
                        type="button"
                      >
                        {libraryCopy(lang, "inspectAction")}
                      </button>
                    ) : (
                      <span style={{ color: COLORS.warning, fontSize: 11 }}>
                        {libraryCopy(lang, "accessUnavailable")}
                      </span>
                    )}
                    <button
                      data-testid={`library-collection-edit-${entry.entryId}`}
                      onClick={() => {
                        setEditingEntryId(isEditing ? null : entry.entryId);
                        setEditFolder(entry.folderName);
                        setEditTags(entry.personalTags.join(", "));
                        setEditFollow(entry.followUpdates);
                      }}
                      style={secondaryButtonStyle}
                      type="button"
                    >
                      {libraryCopy(lang, "saveCollectionMeta")}
                    </button>
                    <button
                      data-testid={`library-collection-remove-${entry.entryId}`}
                      onClick={() => void handleRemoveCollection(entry.entryId)}
                      style={dangerButtonStyle}
                      type="button"
                    >
                      {libraryCopy(lang, "removeCollection")}
                    </button>
                  </div>
                </div>

                {entry.updateAvailable ? (
                  <div
                    data-testid={`library-collection-update-${entry.entryId}`}
                    style={{ color: COLORS.accent, fontSize: 11, fontWeight: 700, marginTop: 4 }}
                  >
                    {libraryCopy(lang, "updateAvailableBadge", {
                      version: entry.updateAvailable.releaseVersion,
                    })}
                  </div>
                ) : null}

                {isEditing ? (
                  <div style={{ display: "grid", gap: 6, marginTop: 8 }}>
                    <input
                      data-testid={`library-collection-folder-input-${entry.entryId}`}
                      onChange={(e) => setEditFolder(e.target.value)}
                      style={inputStyle}
                      type="text"
                      value={editFolder}
                    />
                    <input
                      data-testid={`library-collection-tags-input-${entry.entryId}`}
                      onChange={(e) => setEditTags(e.target.value)}
                      style={inputStyle}
                      type="text"
                      value={editTags}
                    />
                    <label style={{ alignItems: "center", color: COLORS.textSoft, display: "flex", fontSize: 11, gap: 6 }}>
                      <input
                        checked={editFollow}
                        onChange={(e) => setEditFollow(e.target.checked)}
                        type="checkbox"
                      />
                      {libraryCopy(lang, "followUpdatesLabel")}
                    </label>
                    <div>
                      <button
                        data-testid={`library-collection-save-edit-${entry.entryId}`}
                        onClick={() => void handleSaveCollectionEdit(entry.entryId)}
                        style={primaryButtonStyle}
                        type="button"
                      >
                        {libraryCopy(lang, "saveCollectionMeta")}
                      </button>
                    </div>
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
      ) : null}

      {/* Tab content: Installed */}
      {activeTab === "installed" ? (
        <div data-testid="library-installations-list" style={{ display: "grid", gap: 8 }}>
          {revokedInstallations.length > 0 ? (
            <div data-testid="library-revoked-alert-banner" role="alert" style={errorBoxStyle}>
              <strong>{libraryCopy(lang, "revokedBannerTitle")}</strong>
              <div style={{ marginTop: 4 }}>{libraryCopy(lang, "revokedBannerBody")}</div>
            </div>
          ) : null}

          {installations.length === 0 && !loading ? (
            <div style={{ color: COLORS.muted, fontSize: 12 }}>
              {libraryCopy(lang, "emptyResults")}
            </div>
          ) : null}

          {installations.map((ins) => {
            const isRevoked = ins.status === "revoked_blocked";
            const isActiveOrRevoked = ins.status === "active" || isRevoked;
            return (
              <div
                data-installation-status={ins.status}
                data-testid={`library-installation-${ins.installationId}`}
                key={ins.installationId}
                style={{
                  ...cardStyle,
                  borderColor: isRevoked ? COLORS.danger : COLORS.border,
                }}
              >
                <div style={{ alignItems: "center", display: "flex", justifyContent: "space-between", gap: 8 }}>
                  <div>
                    <div style={{ color: COLORS.text, fontSize: 13, fontWeight: 700 }}>
                      {ins.assetId} ·{" "}
                      <span data-testid={`library-installation-pin-${ins.installationId}`}>
                        {libraryCopy(lang, "pinnedVersionLabel", {
                          version: ins.pinnedReleaseVersion ?? "1.0.0",
                        })}
                      </span>
                    </div>
                    <div style={{ color: isRevoked ? COLORS.danger : COLORS.muted, fontSize: 11 }}>
                      {ins.status} · workspace: {ins.workspaceId ?? "—"}
                    </div>
                  </div>
                  <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                    {isActiveOrRevoked && ins.updateAvailable ? (
                      <button
                        data-testid={`library-install-upgrade-btn-${ins.installationId}`}
                        disabled={!workspace}
                        onClick={() =>
                          setApplyDialogState({
                            open: true,
                            mode: "upgrade",
                            installation: ins,
                            targetReleaseId: ins.updateAvailable?.newerReleaseId ?? null,
                          })
                        }
                        style={primaryButtonStyle}
                        type="button"
                      >
                        {isRevoked
                          ? libraryCopy(lang, "chooseReplacementAction")
                          : libraryCopy(lang, "upgradeAction")}
                      </button>
                    ) : null}
                    {ins.status === "active" && ins.previousInstallationId ? (
                      <button
                        data-testid={`library-install-rollback-btn-${ins.installationId}`}
                        disabled={!workspace}
                        onClick={() =>
                          setApplyDialogState({
                            open: true,
                            mode: "rollback",
                            installation: ins,
                          })
                        }
                        style={secondaryButtonStyle}
                        type="button"
                      >
                        {libraryCopy(lang, "rollbackAction")}
                      </button>
                    ) : null}
                    {isActiveOrRevoked ? (
                      <button
                        data-testid={`library-install-uninstall-btn-${ins.installationId}`}
                        disabled={!workspace}
                        onClick={() =>
                          setApplyDialogState({
                            open: true,
                            mode: "uninstall",
                            installation: ins,
                          })
                        }
                        style={dangerButtonStyle}
                        type="button"
                      >
                        {libraryCopy(lang, "uninstallAction")}
                      </button>
                    ) : null}
                  </div>
                </div>

                {ins.updateAvailable ? (
                  <div
                    data-testid={`library-installation-update-notice-${ins.installationId}`}
                    style={{ color: COLORS.accent, fontSize: 11, fontWeight: 700, marginTop: 4 }}
                  >
                    {libraryCopy(lang, "updateAvailableBadge", {
                      version: ins.updateAvailable.newerReleaseVersion,
                    })}
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
      ) : null}

      {/* Tab content: Search items */}
      {activeTab !== "collection" && activeTab !== "installed" ? (
        <div data-testid="library-search-results" style={{ display: "grid", gap: 8 }}>
          {items.length === 0 && !loading ? (
            <div data-testid="library-search-empty" style={{ color: COLORS.muted, fontSize: 12 }}>
              {libraryCopy(lang, "emptyResults")}
            </div>
          ) : null}

          {items.map((item) => (
            <div
              data-testid={`library-item-${item.assetId}${item.releaseId ? `-${item.releaseId}` : ""}`}
              key={`${item.assetId}:${item.releaseId ?? "draft"}`}
              style={cardStyle}
            >
              <div style={{ alignItems: "flex-start", display: "flex", justifyContent: "space-between", gap: 8 }}>
                <div style={{ minWidth: 0 }}>
                  <div style={{ color: COLORS.text, fontSize: 13, fontWeight: 800 }}>
                    {item.title}
                    {item.releaseVersion ? (
                      <span style={{ color: COLORS.accent, fontSize: 11, marginLeft: 6 }}>
                        v{item.releaseVersion}
                      </span>
                    ) : null}
                  </div>
                  <div style={{ color: COLORS.textSoft, fontSize: 11, marginTop: 2 }}>
                    {item.summary}
                  </div>
                  <div style={{ display: "flex", flexWrap: "wrap", gap: 4, marginTop: 6 }}>
                    <span style={pillStyle}>{item.assetKind}</span>
                    <span style={pillStyle}>{item.visibility}</span>
                    <span style={pillStyle}>{item.compatibilityStatus}</span>
                    {item.tags.map((tag) => (
                      <span key={tag} style={pillStyle}>
                        #{tag}
                      </span>
                    ))}
                  </div>
                </div>
                <button
                  data-testid={`library-inspect-${item.assetId}`}
                  onClick={() =>
                    setSelectedAsset({
                      assetId: item.assetId,
                      releaseId: item.releaseId,
                    })
                  }
                  style={secondaryButtonStyle}
                  type="button"
                >
                  {libraryCopy(lang, "inspectAction")}
                </button>
              </div>
            </div>
          ))}

          {nextCursor ? (
            <button
              data-testid="library-load-more-btn"
              disabled={loading}
              onClick={() => void loadTabData(nextCursor, true)}
              style={secondaryButtonStyle}
              type="button"
            >
              {libraryCopy(lang, "loadMore")}
            </button>
          ) : null}
        </div>
      ) : null}

      {/* Dialogs */}
      <LibrarySavePublishDialog
        asset={savePublishState.asset}
        assetEtag={savePublishState.assetEtag}
        mode={savePublishState.mode}
        onClose={() => setSavePublishState((prev) => ({ ...prev, open: false }))}
        onPublished={() => {
          setSavePublishState((prev) => ({ ...prev, open: false }));
          void loadTabData(null, false);
        }}
        onSaved={(saved) => {
          setSavePublishState((prev) => ({ ...prev, open: false }));
          setSelectedAsset({ assetId: saved.assetId, releaseId: saved.latestReleaseId });
          void loadTabData(null, false);
        }}
        open={savePublishState.open}
        widget={savePublishState.widget}
        workspace={workspace}
      />

      <LibraryImportExportDialog
        assetId={importExportState.assetId}
        mode={importExportState.mode}
        onClose={() => setImportExportState((prev) => ({ ...prev, open: false }))}
        onImported={(imported) => {
          setSelectedAsset({ assetId: imported.assetId, releaseId: imported.latestReleaseId });
          void loadTabData(null, false);
        }}
        open={importExportState.open}
        releaseId={importExportState.releaseId}
      />

      <LibraryInstallBindingDialog
        assetKind={applyDialogState.assetKind}
        installation={applyDialogState.installation}
        mode={applyDialogState.mode}
        onApplied={(result) => {
          onWorkspaceApplied?.(result);
          setApplyDialogState((prev) => ({ ...prev, open: false }));
          void loadTabData(null, false);
        }}
        onClose={() => setApplyDialogState((prev) => ({ ...prev, open: false }))}
        onDraftSaved={() => void loadTabData(null, false)}
        onRefreshWorkspace={onRefreshWorkspace}
        open={applyDialogState.open}
        release={applyDialogState.release}
        targetReleaseId={applyDialogState.targetReleaseId}
        targetViewId={targetViewId}
        workspace={workspace}
        workspaceEtag={workspaceEtag}
      />
    </div>
  );
}

const cardStyle: React.CSSProperties = {
  background: COLORS.panel,
  border: `1px solid ${COLORS.border}`,
  borderRadius: 8,
  padding: 10,
};

const pillStyle: React.CSSProperties = {
  background: COLORS.panelInset,
  border: `1px solid ${COLORS.borderStrong}`,
  borderRadius: 999,
  color: COLORS.muted,
  fontSize: 10,
  fontWeight: 700,
  padding: "2px 6px",
};

const inputStyle: React.CSSProperties = {
  background: COLORS.panel,
  border: `1px solid ${COLORS.borderStrong}`,
  borderRadius: 6,
  color: COLORS.text,
  fontSize: 12,
  padding: "5px 8px",
  width: "100%",
};

const errorBoxStyle: React.CSSProperties = {
  background: "rgba(255, 107, 107, 0.12)",
  border: `1px solid ${COLORS.danger}`,
  borderRadius: 6,
  color: COLORS.danger,
  fontSize: 12,
  padding: "8px 10px",
};

const primaryButtonStyle: React.CSSProperties = {
  background: COLORS.accent,
  border: `1px solid ${COLORS.accent}`,
  borderRadius: 6,
  color: "#17120a",
  cursor: "pointer",
  fontSize: 11,
  fontWeight: 800,
  padding: "5px 10px",
};

const secondaryButtonStyle: React.CSSProperties = {
  background: "transparent",
  border: `1px solid ${COLORS.borderStrong}`,
  borderRadius: 6,
  color: COLORS.textSoft,
  cursor: "pointer",
  fontSize: 11,
  fontWeight: 700,
  padding: "5px 8px",
};

const dangerButtonStyle: React.CSSProperties = {
  background: "transparent",
  border: `1px solid rgba(255, 107, 107, 0.45)`,
  borderRadius: 6,
  color: COLORS.danger,
  cursor: "pointer",
  fontSize: 11,
  fontWeight: 700,
  padding: "5px 8px",
};
