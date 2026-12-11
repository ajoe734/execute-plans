import React, { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import {
  applyLibraryInstallation,
  applyLibraryRollback,
  applyLibraryUninstall,
  applyLibraryUpgrade,
  extractLibraryErrorDetailType,
  previewLibraryInstallation,
  previewLibraryRollback,
  previewLibraryUninstall,
  previewLibraryUpgrade,
  WORKSPACE_NONE_ETAG,
  type LibraryAssetKind,
  type LibraryInstallation,
  type LibraryInstallPreview,
  type LibraryLifecyclePreview,
  type LibraryRelease,
  type LibraryWorkspaceApplyResult,
} from "@/lib/bff-v1/agora/library";
import { idempotencyKey as generateIdempotencyKey } from "@/lib/bff-v1/headers";
import { BffError } from "@/lib/bff-v1/errors";
import type { TradingRoomWorkspace } from "@/lib/bff-v1/agora/tradingRoomTypes";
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

export type LibraryApplyMode = "install" | "upgrade" | "rollback" | "uninstall";

export interface LibraryInstallBindingDialogProps {
  open: boolean;
  mode: LibraryApplyMode;
  workspace?: TradingRoomWorkspace | null;
  workspaceEtag?: string | null;
  targetViewId?: string | null;
  assetKind?: LibraryAssetKind;
  release?: LibraryRelease | null;
  installation?: LibraryInstallation | null;
  targetReleaseId?: string | null;
  onClose: () => void;
  onRefreshWorkspace?: () => Promise<void> | void;
  onApplied?: (result: LibraryWorkspaceApplyResult) => void;
  onDraftSaved?: (draftAssetId: string) => void;
}

export function LibraryInstallBindingDialog({
  open,
  mode,
  workspace,
  workspaceEtag,
  targetViewId,
  assetKind,
  release,
  installation,
  targetReleaseId,
  onClose,
  onRefreshWorkspace,
  onApplied,
  onDraftSaved,
}: LibraryInstallBindingDialogProps): JSX.Element | null {
  const { i18n } = useTranslation();
  const lang = i18n.language;

  const [bindings, setBindings] = useState<Record<string, string>>({});
  const [deselectedIds, setDeselectedIds] = useState<string[]>([]);
  const [ackDeprecation, setAckDeprecation] = useState(false);

  const [installPreview, setInstallPreview] = useState<LibraryInstallPreview | null>(null);
  const [lifecyclePreview, setLifecyclePreview] = useState<LibraryLifecyclePreview | null>(null);

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [errorDetailType, setErrorDetailType] = useState<string | null>(null);
  const [retryableFailure, setRetryableFailure] = useState(false);
  const [casConflict, setCasConflict] = useState(false);
  const [copiedNotice, setCopiedNotice] = useState<string | null>(null);

  // Preserve the exact Idempotency-Key across transient 503 retries for the same previewId.
  const applyIdemRef = useRef<{ previewId: string; key: string } | null>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setErrorDetailType(null);
    setRetryableFailure(false);
    setCasConflict(false);
    setCopiedNotice(null);
    setInstallPreview(null);
    setLifecyclePreview(null);
    setDeselectedIds([]);
    setAckDeprecation(false);
    applyIdemRef.current = null;

    const initialBindings: Record<string, string> = {};
    for (const slot of release?.parameterSlots ?? []) {
      initialBindings[slot.name] = slot.defaultValue !== undefined && slot.defaultValue !== null
        ? String(slot.defaultValue)
        : "";
    }
    setBindings(initialBindings);
  }, [open, mode, release?.releaseId, release?.parameterSlots, installation?.installationId, targetReleaseId]);

  if (!open) return null;

  const constituentWidgets = release?.dependencyLock?.constituent_widgets ?? [];
  const isTemplateWithOptional =
    mode === "install" &&
    (assetKind === "workspace_template" || constituentWidgets.length > 1) &&
    constituentWidgets.length > 1;
  const isDeprecated = release?.publicationState === "deprecated";
  const activePreviewId = installPreview?.previewId ?? lifecyclePreview?.previewId ?? null;
  const activeBaseEtag =
    installPreview?.baseWorkspaceEtag ??
    lifecyclePreview?.baseWorkspaceEtag ??
    workspaceEtag ??
    WORKSPACE_NONE_ETAG;
  const canApply =
    mode === "install"
      ? Boolean(installPreview?.canActivate)
      : Boolean(lifecyclePreview?.canActivate);

  function toggleDeselect(widgetSlotId: string) {
    setInstallPreview(null);
    applyIdemRef.current = null;
    setDeselectedIds((prev) =>
      prev.includes(widgetSlotId)
        ? prev.filter((id) => id !== widgetSlotId)
        : [...prev, widgetSlotId],
    );
  }

  async function handlePreview(options: { saveUnavailableDraft?: boolean } = {}) {
    if (busy || !workspace) return;
    setError(null);
    setErrorDetailType(null);
    setRetryableFailure(false);
    setCasConflict(false);
    setCopiedNotice(null);
    setBusy(true);
    try {
      if (mode === "install") {
        if (!release) return;
        const preview = await previewLibraryInstallation({
          releaseId: release.releaseId,
          workspaceId: workspace.id,
          targetViewId: targetViewId ?? workspace.activeViewId,
          parameterBindings: bindings,
          deselectedOptionalWidgetIds: deselectedIds.length > 0 ? deselectedIds : undefined,
          acknowledgeDeprecation: ackDeprecation,
          saveUnavailableDraft: Boolean(options.saveUnavailableDraft),
        });
        setInstallPreview(preview);
        applyIdemRef.current = null;
        if (preview.savedDraftAssetId) {
          onDraftSaved?.(preview.savedDraftAssetId);
        }
      } else if (mode === "upgrade" && installation) {
        const preview = await previewLibraryUpgrade(installation.installationId, {
          targetReleaseId:
            targetReleaseId ?? installation.updateAvailable?.newerReleaseId ?? undefined,
          acknowledgeDeprecation: ackDeprecation,
        });
        setLifecyclePreview(preview);
        applyIdemRef.current = null;
      } else if (mode === "rollback" && installation) {
        const preview = await previewLibraryRollback(installation.installationId);
        setLifecyclePreview(preview);
        applyIdemRef.current = null;
      } else if (mode === "uninstall" && installation) {
        const preview = await previewLibraryUninstall(installation.installationId);
        setLifecyclePreview(preview);
        applyIdemRef.current = null;
      }
    } catch (err) {
      setError(libraryErrorCopy(lang, err));
      setErrorDetailType(extractLibraryErrorDetailType(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleApply() {
    if (busy || !activePreviewId) return;
    setError(null);
    setErrorDetailType(null);
    setRetryableFailure(false);
    setCasConflict(false);
    setBusy(true);

    const idemKey =
      applyIdemRef.current && applyIdemRef.current.previewId === activePreviewId
        ? applyIdemRef.current.key
        : generateIdempotencyKey();
    applyIdemRef.current = { previewId: activePreviewId, key: idemKey };

    const mutationOptions = {
      ifMatch: activeBaseEtag || WORKSPACE_NONE_ETAG,
      idempotencyKey: idemKey,
    };

    try {
      let result: LibraryWorkspaceApplyResult;
      if (mode === "install") {
        result = await applyLibraryInstallation(
          { previewId: activePreviewId, acknowledgeDeprecation: ackDeprecation },
          mutationOptions,
        );
      } else if (mode === "upgrade" && installation) {
        result = await applyLibraryUpgrade(
          installation.installationId,
          { previewId: activePreviewId, acknowledgeDeprecation: ackDeprecation },
          mutationOptions,
        );
      } else if (mode === "rollback" && installation) {
        result = await applyLibraryRollback(
          installation.installationId,
          { previewId: activePreviewId },
          mutationOptions,
        );
      } else if (mode === "uninstall" && installation) {
        result = await applyLibraryUninstall(
          installation.installationId,
          { previewId: activePreviewId },
          mutationOptions,
        );
      } else {
        setBusy(false);
        return;
      }
      applyIdemRef.current = null;
      if (result.mode === "copied" && result.draftAssetId) {
        setCopiedNotice(
          libraryCopy(lang, "copiedDraftAppliedNotice", { draftId: result.draftAssetId }),
        );
        onDraftSaved?.(result.draftAssetId);
      }
      onApplied?.(result);
    } catch (err) {
      const detail = extractLibraryErrorDetailType(err);
      setErrorDetailType(detail);
      setError(libraryErrorCopy(lang, err));
      if (err instanceof BffError) {
        if (err.status === 412 || detail === "workspace_etag_mismatch") {
          setCasConflict(true);
          applyIdemRef.current = null;
          setInstallPreview(null);
          setLifecyclePreview(null);
        } else if (err.status === 503 || (err.retryable && err.status >= 500)) {
          // Keep applyIdemRef intact so retry reuses the exact same Idempotency-Key.
          setRetryableFailure(true);
        } else {
          applyIdemRef.current = null;
        }
      }
    } finally {
      setBusy(false);
    }
  }

  async function handleRefreshAndRepreview() {
    setCasConflict(false);
    setError(null);
    setErrorDetailType(null);
    await onRefreshWorkspace?.();
  }

  const heading =
    mode === "install"
      ? libraryCopy(lang, "installDialogTitle")
      : mode === "upgrade"
        ? libraryCopy(lang, "upgradeDialogTitle")
        : mode === "rollback"
          ? libraryCopy(lang, "rollbackDialogTitle")
          : libraryCopy(lang, "uninstallDialogTitle");

  return (
    <div
      aria-label={heading}
      aria-modal="true"
      data-testid="library-install-binding-dialog"
      role="dialog"
      style={overlayStyle}
    >
      <div style={modalStyle}>
        <header style={headerStyle}>
          <strong style={{ color: COLORS.text, fontSize: 14 }}>{heading}</strong>
          <button
            data-testid="library-install-dialog-close"
            onClick={onClose}
            style={secondaryButtonStyle}
            type="button"
          >
            {libraryCopy(lang, "close")}
          </button>
        </header>

        {!workspace ? (
          <div data-testid="library-no-workspace-notice" style={warnBoxStyle}>
            {libraryCopy(lang, "noWorkspaceNotice")}
          </div>
        ) : null}

        {error ? (
          <div
            data-error-detail={errorDetailType ?? ""}
            data-testid="library-install-error"
            role="alert"
            style={errorBoxStyle}
          >
            <div>{error}</div>
            {casConflict && onRefreshWorkspace ? (
              <button
                data-testid="library-cas-refresh-btn"
                onClick={() => void handleRefreshAndRepreview()}
                style={{ ...secondaryButtonStyle, marginTop: 8 }}
                type="button"
              >
                {libraryCopy(lang, "refreshAndRepreviewAction")}
              </button>
            ) : null}
          </div>
        ) : null}

        {copiedNotice ? (
          <div data-testid="library-copied-draft-notice" style={successBoxStyle}>
            {copiedNotice}
          </div>
        ) : null}

        {/* Release lock & requirement summary (Install mode) */}
        {mode === "install" && release ? (
          <div data-testid="library-install-release-summary" style={sectionBoxStyle}>
            <div style={{ color: COLORS.text, fontSize: 13, fontWeight: 800 }}>
              {release.listingTitle} · v{release.releaseVersion}
            </div>
            <div style={{ color: COLORS.muted, fontSize: 11, marginTop: 4 }}>
              {libraryCopy(lang, "registryPinLabel")}: {release.dependencyLock.registry.registry_version}
              {" · "}
              {libraryCopy(lang, "dataSourcesPinLabel")}:{" "}
              {(release.dependencyLock.data_requirements ?? [])
                .map((d) => d.data_source_id)
                .join(", ") || "—"}
            </div>
            {(release.dependencyLock.plugins ?? []).length > 0 ? (
              <div style={{ color: COLORS.accent, fontSize: 11, marginTop: 4 }}>
                {libraryCopy(lang, "pluginsPinLabel")}:{" "}
                {(release.dependencyLock.plugins ?? [])
                  .map((p) => `${p.plugin_id}@${p.plugin_version}`)
                  .join(", ")}
              </div>
            ) : null}
            {release.dependencyLock.vega_runtime ? (
              <div style={{ color: COLORS.good, fontSize: 11, marginTop: 4 }}>
                {libraryCopy(lang, "vegaPinLabel")}: ChartSpec{" "}
                {release.dependencyLock.vega_runtime.chart_spec_version}
              </div>
            ) : null}
          </div>
        ) : null}

        {/* Recipient parameter bindings */}
        {mode === "install" && (release?.parameterSlots?.length ?? 0) > 0 ? (
          <div data-testid="library-recipient-bindings" style={sectionBoxStyle}>
            <strong style={{ color: COLORS.text, fontSize: 12 }}>
              {libraryCopy(lang, "recipientBindingsHeading")}
            </strong>
            <div style={{ color: COLORS.muted, fontSize: 11, marginBottom: 6, marginTop: 2 }}>
              {libraryCopy(lang, "recipientBindingsHint")}
            </div>
            <div style={{ display: "grid", gap: 6 }}>
              {(release?.parameterSlots ?? []).map((slot) => (
                <label key={slot.name} style={labelStyle}>
                  {slot.label || slot.name}
                  <input
                    data-testid={`library-binding-slot-${slot.name}`}
                    onChange={(e) => {
                      setBindings((prev) => ({ ...prev, [slot.name]: e.target.value }));
                      setInstallPreview(null);
                      applyIdemRef.current = null;
                    }}
                    style={inputStyle}
                    type="text"
                    value={bindings[slot.name] ?? ""}
                  />
                </label>
              ))}
            </div>
          </div>
        ) : null}

        {/* Optional template widgets selection */}
        {isTemplateWithOptional ? (
          <div data-testid="library-optional-widgets" style={sectionBoxStyle}>
            <strong style={{ color: COLORS.text, fontSize: 12 }}>
              {libraryCopy(lang, "optionalWidgetsHeading")}
            </strong>
            <div style={{ color: COLORS.muted, fontSize: 11, marginBottom: 6, marginTop: 2 }}>
              {libraryCopy(lang, "optionalWidgetsHint")}
            </div>
            <div style={{ display: "grid", gap: 4 }}>
              {constituentWidgets.map((cw) => {
                const selected = !deselectedIds.includes(cw.widget_slot_id);
                return (
                  <label
                    key={cw.widget_slot_id}
                    style={{ alignItems: "center", color: COLORS.textSoft, display: "flex", fontSize: 12, gap: 8 }}
                  >
                    <input
                      checked={selected}
                      data-testid={`library-optional-widget-${cw.widget_slot_id}`}
                      onChange={() => toggleDeselect(cw.widget_slot_id)}
                      type="checkbox"
                    />
                    <span>{cw.widget_slot_id}</span>
                  </label>
                );
              })}
            </div>
          </div>
        ) : null}

        {/* Deprecation acknowledgement */}
        {isDeprecated || errorDetailType === "library_release_deprecated_ack_required" ? (
          <label
            style={{
              alignItems: "center",
              background: "rgba(240, 184, 77, 0.12)",
              border: `1px solid ${COLORS.warning}`,
              borderRadius: 6,
              color: COLORS.warning,
              display: "flex",
              fontSize: 12,
              gap: 8,
              padding: "8px 10px",
            }}
          >
            <input
              checked={ackDeprecation}
              data-testid="library-ack-deprecation"
              onChange={(e) => setAckDeprecation(e.target.checked)}
              type="checkbox"
            />
            {libraryCopy(lang, "acknowledgeDeprecationLabel")}
          </label>
        ) : null}

        {/* Upgrade delta summary */}
        {mode === "upgrade" && installation?.updateAvailable ? (
          <div data-testid="library-upgrade-delta" style={sectionBoxStyle}>
            <div style={{ color: COLORS.text, fontSize: 12, fontWeight: 700 }}>
              v{installation.pinnedReleaseVersion ?? "?"} → v
              {installation.updateAvailable.newerReleaseVersion} (
              {installation.updateAvailable.compatibilityClass})
            </div>
            <div style={{ color: COLORS.textSoft, fontSize: 11, marginTop: 4 }}>
              {libraryCopy(lang, "dataDeltaLabel")}: +
              {installation.updateAvailable.dataDelta.added.join(", ") || "0"} / -
              {installation.updateAvailable.dataDelta.removed.join(", ") || "0"}
            </div>
            <div style={{ color: COLORS.textSoft, fontSize: 11 }}>
              {libraryCopy(lang, "rendererDeltaLabel")}: +
              {installation.updateAvailable.rendererDelta.added.join(", ") || "0"} / -
              {installation.updateAvailable.rendererDelta.removed.join(", ") || "0"}
            </div>
            <div style={{ color: COLORS.textSoft, fontSize: 11 }}>
              {libraryCopy(lang, "factorRuleDeltaLabel")}: +
              {installation.updateAvailable.factorRuleDelta.added.join(", ") || "0"} / -
              {installation.updateAvailable.factorRuleDelta.removed.join(", ") || "0"}
            </div>
          </div>
        ) : null}

        {/* Preview output */}
        {installPreview ? (
          <div data-testid="library-install-preview-result" style={sectionBoxStyle}>
            <div
              style={{
                color: installPreview.canActivate ? COLORS.good : COLORS.warning,
                fontSize: 12,
                fontWeight: 700,
              }}
            >
              {installPreview.canActivate
                ? libraryCopy(lang, "previewReadySummary")
                : libraryCopy(lang, "cannotActivateWarning")}
            </div>
            <div style={{ color: COLORS.muted, fontFamily: "monospace", fontSize: 11, marginTop: 4 }}>
              previewId: {installPreview.previewId} · If-Match: {installPreview.baseWorkspaceEtag}
            </div>
            {installPreview.missingDependencies.length > 0 ? (
              <ul
                data-testid="library-preview-missing-deps"
                style={{ color: COLORS.warning, fontSize: 12, margin: "6px 0 0 16px", padding: 0 }}
              >
                {installPreview.missingDependencies.map((dep) => (
                  <li key={`${dep.widgetId}:${dep.reason}`}>
                    {dep.widgetId} ({dep.reason})
                  </li>
                ))}
              </ul>
            ) : null}
            {installPreview.savedDraftAssetId ? (
              <div data-testid="library-preview-saved-draft" style={{ color: COLORS.good, fontSize: 12, marginTop: 6 }}>
                {libraryCopy(lang, "savedSuccess")} ({installPreview.savedDraftAssetId})
              </div>
            ) : null}
          </div>
        ) : null}

        {lifecyclePreview ? (
          <div data-testid="library-lifecycle-preview-result" style={sectionBoxStyle}>
            <div style={{ color: COLORS.good, fontSize: 12, fontWeight: 700 }}>
              {libraryCopy(lang, "previewReadySummary")}
            </div>
            {lifecyclePreview.fromVersion && lifecyclePreview.toVersion ? (
              <div style={{ color: COLORS.textSoft, fontSize: 12, marginTop: 4 }}>
                v{lifecyclePreview.fromVersion} → v{lifecyclePreview.toVersion}
              </div>
            ) : null}
            {lifecyclePreview.toVersion && !lifecyclePreview.fromVersion ? (
              <div style={{ color: COLORS.textSoft, fontSize: 12, marginTop: 4 }}>
                → v{lifecyclePreview.toVersion}
              </div>
            ) : null}
            {lifecyclePreview.removesWidgets?.length ? (
              <div style={{ color: COLORS.warning, fontSize: 12, marginTop: 4 }}>
                {libraryCopy(lang, "removesWidgetsLabel")}: {lifecyclePreview.removesWidgets.join(", ")}
              </div>
            ) : null}
            {lifecyclePreview.removesViews?.length ? (
              <div style={{ color: COLORS.warning, fontSize: 12, marginTop: 2 }}>
                {libraryCopy(lang, "removesViewsLabel")}: {lifecyclePreview.removesViews.join(", ")}
              </div>
            ) : null}
            <div style={{ color: COLORS.muted, fontFamily: "monospace", fontSize: 11, marginTop: 4 }}>
              previewId: {lifecyclePreview.previewId} · If-Match: {lifecyclePreview.baseWorkspaceEtag}
            </div>
          </div>
        ) : null}

        {/* Action buttons */}
        <div style={{ display: "flex", flexWrap: "wrap", gap: 8, justifyContent: "flex-end" }}>
          <button
            data-testid="library-preview-action-btn"
            disabled={busy || !workspace}
            onClick={() => void handlePreview()}
            style={secondaryButtonStyle}
            type="button"
          >
            {libraryCopy(lang, "generatePreviewAction")}
          </button>

          {mode === "install" && installPreview && !installPreview.canActivate ? (
            <button
              data-testid="library-save-unavailable-draft-btn"
              disabled={busy || !workspace}
              onClick={() => void handlePreview({ saveUnavailableDraft: true })}
              style={secondaryButtonStyle}
              type="button"
            >
              {libraryCopy(lang, "saveUnavailableDraftAction")}
            </button>
          ) : null}

          {activePreviewId && canApply ? (
            <button
              data-testid="library-apply-action-btn"
              disabled={busy}
              onClick={() => void handleApply()}
              style={primaryButtonStyle}
              type="button"
            >
              {retryableFailure
                ? libraryCopy(lang, "retryApplyAction")
                : libraryCopy(lang, "applyAction")}
            </button>
          ) : null}
        </div>
      </div>
    </div>
  );
}

const overlayStyle: React.CSSProperties = {
  alignItems: "center",
  background: "rgba(6, 8, 14, 0.65)",
  display: "flex",
  inset: 0,
  justifyContent: "center",
  padding: 16,
  position: "fixed",
  zIndex: 60,
};

const modalStyle: React.CSSProperties = {
  background: COLORS.panelElevated,
  border: `1px solid ${COLORS.borderStrong}`,
  borderRadius: 10,
  display: "flex",
  flexDirection: "column",
  gap: 12,
  maxHeight: "90vh",
  maxWidth: 640,
  overflowY: "auto",
  padding: 16,
  width: "100%",
};

const headerStyle: React.CSSProperties = {
  alignItems: "center",
  borderBottom: `1px solid ${COLORS.border}`,
  display: "flex",
  justifyContent: "space-between",
  paddingBottom: 8,
};

const labelStyle: React.CSSProperties = {
  color: COLORS.textSoft,
  display: "grid",
  fontSize: 12,
  gap: 4,
};

const inputStyle: React.CSSProperties = {
  background: COLORS.panelInset,
  border: `1px solid ${COLORS.borderStrong}`,
  borderRadius: 6,
  color: COLORS.text,
  fontSize: 12,
  padding: "6px 8px",
  width: "100%",
};

const sectionBoxStyle: React.CSSProperties = {
  background: COLORS.panelInset,
  border: `1px solid ${COLORS.border}`,
  borderRadius: 8,
  padding: 10,
};

const errorBoxStyle: React.CSSProperties = {
  background: "rgba(255, 107, 107, 0.12)",
  border: `1px solid ${COLORS.danger}`,
  borderRadius: 6,
  color: COLORS.danger,
  fontSize: 12,
  padding: "8px 10px",
};

const warnBoxStyle: React.CSSProperties = {
  background: "rgba(240, 184, 77, 0.12)",
  border: `1px solid ${COLORS.warning}`,
  borderRadius: 6,
  color: COLORS.warning,
  fontSize: 12,
  padding: "8px 10px",
};

const successBoxStyle: React.CSSProperties = {
  background: "rgba(86, 217, 139, 0.12)",
  border: `1px solid ${COLORS.good}`,
  borderRadius: 6,
  color: COLORS.good,
  fontSize: 12,
  padding: "8px 10px",
};

const primaryButtonStyle: React.CSSProperties = {
  background: COLORS.accent,
  border: `1px solid ${COLORS.accent}`,
  borderRadius: 6,
  color: "#17120a",
  cursor: "pointer",
  fontSize: 12,
  fontWeight: 800,
  padding: "6px 12px",
};

const secondaryButtonStyle: React.CSSProperties = {
  background: "transparent",
  border: `1px solid ${COLORS.borderStrong}`,
  borderRadius: 6,
  color: COLORS.textSoft,
  cursor: "pointer",
  fontSize: 12,
  fontWeight: 700,
  padding: "6px 10px",
};
