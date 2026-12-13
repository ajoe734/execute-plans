import React, { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

import {
  addLibraryCollectionEntry,
  deleteLibraryAsset,
  deprecateLibraryRelease,
  getLibraryAsset,
  getLibraryRelease,
  revokeLibraryRelease,
  unlistLibraryRelease,
  type LibraryAsset,
  type LibraryRelease,
} from "@/lib/bff-v1/agora/library";
import { libraryCopy, libraryErrorCopy } from "@/agora/i18n";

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

export interface LibraryAssetDetailDrawerProps {
  assetId: string | null;
  initialReleaseId?: string | null;
  canInstall: boolean;
  onClose: () => void;
  onInstallRelease: (asset: LibraryAsset, release: LibraryRelease) => void;
  onOpenPublish: (asset: LibraryAsset, etag: string | null) => void;
  onOpenExport: (assetId: string, releaseId?: string | null) => void;
  onCollected?: () => void;
  onMutated?: () => void;
}

export function LibraryAssetDetailDrawer({
  assetId,
  initialReleaseId,
  canInstall,
  onClose,
  onInstallRelease,
  onOpenPublish,
  onOpenExport,
  onCollected,
  onMutated,
}: LibraryAssetDetailDrawerProps): JSX.Element | null {
  const { i18n } = useTranslation();
  const lang = i18n.language;

  const [asset, setAsset] = useState<LibraryAsset | null>(null);
  const [etag, setEtag] = useState<string | null>(null);
  const [selectedReleaseId, setSelectedReleaseId] = useState<string | null>(null);
  const [selectedReleaseDetail, setSelectedReleaseDetail] = useState<LibraryRelease | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [folderName, setFolderName] = useState("default");
  const [followUpdates, setFollowUpdates] = useState(true);
  const [collectedFeedback, setCollectedFeedback] = useState(false);

  const loadAsset = useCallback(async (id: string) => {
    setLoading(true);
    setError(null);
    setCollectedFeedback(false);
    try {
      const res = await getLibraryAsset(id);
      setAsset(res.asset);
      setEtag(res.etag);
      const preferred =
        initialReleaseId && res.asset.releases.some((r) => r.releaseId === initialReleaseId)
          ? initialReleaseId
          : res.asset.latestReleaseId ?? res.asset.releases[res.asset.releases.length - 1]?.releaseId ?? null;
      setSelectedReleaseId(preferred);
    } catch (err) {
      setAsset(null);
      setError(libraryErrorCopy(lang, err));
    } finally {
      setLoading(false);
    }
  }, [initialReleaseId, lang]);

  useEffect(() => {
    if (!assetId) {
      setAsset(null);
      setSelectedReleaseDetail(null);
      return;
    }
    void loadAsset(assetId);
  }, [assetId, loadAsset]);

  useEffect(() => {
    if (!selectedReleaseId) {
      setSelectedReleaseDetail(null);
      return;
    }
    let cancelled = false;
    void getLibraryRelease(selectedReleaseId)
      .then((rel) => {
        if (!cancelled) setSelectedReleaseDetail(rel);
      })
      .catch(() => {
        if (!cancelled) {
          const fallback = asset?.releases.find((r) => r.releaseId === selectedReleaseId) ?? null;
          setSelectedReleaseDetail(fallback);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [selectedReleaseId, asset]);

  if (!assetId) return null;

  const activeRelease =
    selectedReleaseDetail ??
    asset?.releases.find((r) => r.releaseId === selectedReleaseId) ??
    null;

  async function handleCollect() {
    if (!asset || busy) return;
    setBusy(true);
    setError(null);
    try {
      await addLibraryCollectionEntry({
        assetId: asset.assetId,
        releaseId: activeRelease?.releaseId ?? undefined,
        folderName: folderName.trim() || "default",
        followUpdates,
      });
      setCollectedFeedback(true);
      onCollected?.();
    } catch (err) {
      setError(libraryErrorCopy(lang, err));
    } finally {
      setBusy(false);
    }
  }

  async function handleReleaseAction(action: "deprecate" | "unlist" | "revoke") {
    if (!activeRelease || !asset || busy) return;
    setBusy(true);
    setError(null);
    try {
      if (action === "unlist") {
        await unlistLibraryRelease(activeRelease.releaseId);
      } else if (action === "deprecate") {
        await deprecateLibraryRelease(activeRelease.releaseId, { reason: "Superseded by newer release" });
      } else {
        await revokeLibraryRelease(activeRelease.releaseId, { reason: "Safety revocation" });
      }
      await loadAsset(asset.assetId);
      onMutated?.();
    } catch (err) {
      setError(libraryErrorCopy(lang, err));
    } finally {
      setBusy(false);
    }
  }

  async function handleDeleteAsset() {
    if (!asset || busy) return;
    setBusy(true);
    setError(null);
    try {
      await deleteLibraryAsset(asset.assetId, { ifMatch: etag ?? asset.etag });
      onMutated?.();
      onClose();
    } catch (err) {
      setError(libraryErrorCopy(lang, err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section
      aria-label={libraryCopy(lang, "detailTitle")}
      data-testid="library-asset-detail-drawer"
      style={{
        background: COLORS.panelElevated,
        border: `1px solid ${COLORS.borderStrong}`,
        borderRadius: 8,
        display: "grid",
        gap: 10,
        padding: 12,
      }}
    >
      <header style={{ alignItems: "center", display: "flex", justifyContent: "space-between", gap: 8 }}>
        <strong style={{ color: COLORS.text, fontSize: 13 }}>
          {asset ? asset.title : libraryCopy(lang, "detailTitle")}
        </strong>
        <button
          data-testid="library-detail-close"
          onClick={onClose}
          style={secondaryButtonStyle}
          type="button"
        >
          {libraryCopy(lang, "close")}
        </button>
      </header>

      {loading ? (
        <div style={{ color: COLORS.muted, fontSize: 12 }}>{libraryCopy(lang, "loading")}</div>
      ) : null}

      {error ? (
        <div data-testid="library-detail-error" role="alert" style={errorBoxStyle}>
          {error}
        </div>
      ) : null}

      {asset ? (
        <>
          <div style={{ color: COLORS.textSoft, fontSize: 12 }}>{asset.description}</div>

          <div style={{ display: "flex", flexWrap: "wrap", gap: 6, fontSize: 11 }}>
            <span style={pillStyle}>{asset.assetKind}</span>
            <span style={pillStyle}>{asset.visibility}</span>
            <span style={pillStyle}>{asset.sensitivity}</span>
            <span
              data-testid="library-detail-attribution"
              style={{
                ...pillStyle,
                color: asset.attributionVerified ? COLORS.good : COLORS.warning,
              }}
            >
              {asset.attributionVerified
                ? libraryCopy(lang, "attributionVerified")
                : libraryCopy(lang, "attributionUnverified")}
            </span>
          </div>

          {/* Primary action bar */}
          <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
            {activeRelease ? (
              <button
                data-testid="library-detail-install-btn"
                disabled={
                  !canInstall ||
                  activeRelease.publicationState === "unlisted" ||
                  activeRelease.publicationState === "revoked"
                }
                onClick={() => onInstallRelease(asset, activeRelease)}
                style={primaryButtonStyle}
                type="button"
              >
                {libraryCopy(lang, "installAction")}
              </button>
            ) : null}

            <button
              data-testid="library-detail-publish-btn"
              onClick={() => onOpenPublish(asset, etag)}
              style={secondaryButtonStyle}
              type="button"
            >
              {libraryCopy(lang, "publishAction")}
            </button>

            <button
              data-testid="library-detail-export-btn"
              onClick={() => onOpenExport(asset.assetId, activeRelease?.releaseId ?? null)}
              style={secondaryButtonStyle}
              type="button"
            >
              {libraryCopy(lang, "exportAction")}
            </button>

            <button
              data-testid="library-detail-delete-btn"
              disabled={busy}
              onClick={() => void handleDeleteAsset()}
              style={dangerButtonStyle}
              type="button"
            >
              {libraryCopy(lang, "deleteAssetAction")}
            </button>
          </div>

          {/* Collect / bookmark controls */}
          <div
            style={{
              background: COLORS.panelInset,
              border: `1px solid ${COLORS.border}`,
              borderRadius: 6,
              display: "flex",
              flexWrap: "wrap",
              alignItems: "center",
              gap: 8,
              padding: 8,
            }}
          >
            <input
              aria-label={libraryCopy(lang, "folderLabel")}
              data-testid="library-detail-collect-folder"
              onChange={(e) => setFolderName(e.target.value)}
              style={{
                background: COLORS.panel,
                border: `1px solid ${COLORS.borderStrong}`,
                borderRadius: 4,
                color: COLORS.text,
                fontSize: 11,
                padding: "4px 6px",
                width: 110,
              }}
              type="text"
              value={folderName}
            />
            <label style={{ alignItems: "center", color: COLORS.textSoft, display: "flex", fontSize: 11, gap: 4 }}>
              <input
                checked={followUpdates}
                data-testid="library-detail-follow-updates"
                onChange={(e) => setFollowUpdates(e.target.checked)}
                type="checkbox"
              />
              {libraryCopy(lang, "followUpdatesLabel")}
            </label>
            <button
              data-testid="library-detail-collect-btn"
              disabled={busy}
              onClick={() => void handleCollect()}
              style={secondaryButtonStyle}
              type="button"
            >
              {collectedFeedback ? libraryCopy(lang, "collectedBadge") : libraryCopy(lang, "collectAction")}
            </button>
          </div>

          {/* Immutable releases & exact dependency lock */}
          <div style={{ display: "grid", gap: 6 }}>
            <strong style={{ color: COLORS.text, fontSize: 12 }}>
              {libraryCopy(lang, "releasesHeading")}
            </strong>
            {asset.releases.length === 0 ? (
              <div style={{ color: COLORS.muted, fontSize: 11 }}>{libraryCopy(lang, "noReleases")}</div>
            ) : (
              <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                {asset.releases.map((rel) => {
                  const selected = rel.releaseId === activeRelease?.releaseId;
                  return (
                    <button
                      data-testid={`library-release-chip-${rel.releaseId}`}
                      key={rel.releaseId}
                      onClick={() => setSelectedReleaseId(rel.releaseId)}
                      style={{
                        background: selected ? "rgba(232, 183, 80, 0.16)" : COLORS.panelInset,
                        border: `1px solid ${selected ? COLORS.accent : COLORS.borderStrong}`,
                        borderRadius: 6,
                        color: selected ? COLORS.accent : COLORS.textSoft,
                        cursor: "pointer",
                        fontSize: 11,
                        fontWeight: 700,
                        padding: "4px 8px",
                      }}
                      type="button"
                    >
                      v{rel.releaseVersion} ({rel.publicationState})
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {activeRelease ? (
            <div
              data-testid="library-dependency-lock"
              style={{
                background: COLORS.panelInset,
                border: `1px solid ${COLORS.border}`,
                borderRadius: 6,
                display: "grid",
                gap: 4,
                fontSize: 11,
                padding: 8,
              }}
            >
              <strong style={{ color: COLORS.text }}>
                {libraryCopy(lang, "dependencyLockHeading")}
              </strong>
              <div style={{ color: COLORS.textSoft }}>
                {libraryCopy(lang, "registryPinLabel")}:{" "}
                <code>{activeRelease.dependencyLock.registry.registry_version}</code> (
                <code>{activeRelease.dependencyLock.registry.registry_checksum.slice(0, 18)}…</code>)
              </div>
              <div style={{ color: COLORS.textSoft }}>
                {libraryCopy(lang, "contentDigestLabel")}:{" "}
                <code>{activeRelease.contentSha256.slice(0, 16)}…</code>
              </div>
              {(activeRelease.dependencyLock.plugins ?? []).length > 0 ? (
                <div style={{ color: COLORS.accent }}>
                  {libraryCopy(lang, "pluginsPinLabel")}:{" "}
                  {(activeRelease.dependencyLock.plugins ?? [])
                    .map((p) => `${p.plugin_id}@${p.plugin_version} (${p.artifact_digest.slice(0, 14)}…)`)
                    .join(", ")}
                </div>
              ) : null}
              {activeRelease.dependencyLock.vega_runtime ? (
                <div style={{ color: COLORS.good }}>
                  {libraryCopy(lang, "vegaPinLabel")}: ChartSpec{" "}
                  {activeRelease.dependencyLock.vega_runtime.chart_spec_version} /{" "}
                  {activeRelease.dependencyLock.vega_runtime.adapter_contract_version}
                </div>
              ) : null}
              {(activeRelease.dependencyLock.factor_rules ?? []).length > 0 ? (
                <div style={{ color: COLORS.textSoft }}>
                  {libraryCopy(lang, "factorRulesPinLabel")}:{" "}
                  {(activeRelease.dependencyLock.factor_rules ?? [])
                    .map((r) => `${r.rule_ref}@${r.rule_version}`)
                    .join(", ")}
                </div>
              ) : null}
              <div style={{ color: COLORS.textSoft }}>
                {libraryCopy(lang, "dataSourcesPinLabel")}:{" "}
                {(activeRelease.dependencyLock.data_requirements ?? [])
                  .map((d) => d.data_source_id)
                  .join(", ") || "—"}
              </div>

              {activeRelease.newerRelease ? (
                <div data-testid="library-release-newer-notice" style={{ color: COLORS.accent, fontWeight: 700, marginTop: 4 }}>
                  {libraryCopy(lang, "updateAvailableBadge", {
                    version: activeRelease.newerRelease.releaseVersion,
                  })}
                </div>
              ) : null}

              {/* Release lifecycle controls */}
              <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginTop: 6 }}>
                {activeRelease.publicationState === "published" ? (
                  <button
                    data-testid="library-release-deprecate-btn"
                    disabled={busy}
                    onClick={() => void handleReleaseAction("deprecate")}
                    style={secondaryButtonStyle}
                    type="button"
                  >
                    {libraryCopy(lang, "deprecateAction")}
                  </button>
                ) : null}
                {activeRelease.publicationState === "published" ||
                activeRelease.publicationState === "deprecated" ? (
                  <button
                    data-testid="library-release-unlist-btn"
                    disabled={busy}
                    onClick={() => void handleReleaseAction("unlist")}
                    style={secondaryButtonStyle}
                    type="button"
                  >
                    {libraryCopy(lang, "unlistAction")}
                  </button>
                ) : null}
                {activeRelease.publicationState !== "revoked" ? (
                  <button
                    data-testid="library-release-revoke-btn"
                    disabled={busy}
                    onClick={() => void handleReleaseAction("revoke")}
                    style={dangerButtonStyle}
                    type="button"
                  >
                    {libraryCopy(lang, "revokeAction")}
                  </button>
                ) : null}
              </div>
            </div>
          ) : null}
        </>
      ) : null}
    </section>
  );
}

const pillStyle: React.CSSProperties = {
  background: COLORS.panelInset,
  border: `1px solid ${COLORS.borderStrong}`,
  borderRadius: 999,
  color: COLORS.textSoft,
  fontWeight: 700,
  padding: "2px 8px",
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
