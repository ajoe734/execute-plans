import React, { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

import {
  createLibraryAsset,
  previewPublishLibraryAsset,
  publishLibraryRelease,
  revokeLibraryGrant,
  SEMVER_EXACT_PATTERN,
  upsertLibraryGrant,
  type LibraryAccessGrant,
  type LibraryAsset,
  type LibraryAssetKind,
  type LibraryCompatibilityClass,
  type LibraryGrantPermission,
  type LibraryGrantPrincipalType,
  type LibraryParameterSlot,
  type LibraryPublishPreviewResult,
  type LibraryPublishVisibility,
  type LibraryRelease,
  type LibrarySensitivity,
} from "@/lib/bff-v1/agora/library";
import type {
  TradingRoomWidgetSpec,
  TradingRoomWorkspace,
} from "@/lib/bff-v1/agora/tradingRoomTypes";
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

const SENSITIVITY_RANK: Record<LibrarySensitivity, number> = {
  public_market: 0,
  user_private: 1,
  broker_sensitive: 2,
  restricted: 3,
};

function parseCsvList(raw: string): string[] {
  return raw
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
}

/** Build a sanitized widget draft payload omitting runtime query results or credentials. */
export function buildWidgetLibraryPayload(widget: TradingRoomWidgetSpec): Record<string, unknown> {
  const clone = JSON.parse(JSON.stringify(widget)) as Record<string, unknown>;
  delete clone.rows;
  delete clone.data;
  delete clone.records;
  delete clone.series_data;
  return clone;
}

/** Build a sanitized workspace template payload omitting user scope IDs and transient runtime state. */
export function buildWorkspaceTemplatePayload(
  workspace: TradingRoomWorkspace,
  parameterSlots: LibraryParameterSlot[],
): Record<string, unknown> {
  return {
    views: workspace.views.map((view) => ({
      id: view.id,
      title: view.title,
      purpose: view.purpose,
      order: view.order,
      layoutTemplate: view.layoutTemplate,
      widgets: view.widgets
        .filter((w) => w.visible !== false)
        .map((w) => buildWidgetLibraryPayload(w)),
    })),
    parameterSlots,
  };
}

function highestWorkspaceSensitivity(workspace: TradingRoomWorkspace): LibrarySensitivity {
  let highest: LibrarySensitivity = "public_market";
  for (const view of workspace.views) {
    for (const widget of view.widgets) {
      if (widget.visible === false) continue;
      const s = widget.sensitivity ?? "public_market";
      if (SENSITIVITY_RANK[s] > SENSITIVITY_RANK[highest]) {
        highest = s;
      }
    }
  }
  return highest;
}

function nextDefaultSemver(latestReleaseNumber: number): string {
  return `1.${latestReleaseNumber}.0`;
}

export interface LibrarySavePublishDialogProps {
  open: boolean;
  mode: "save_widget" | "save_template" | "publish";
  widget?: TradingRoomWidgetSpec | null;
  workspace?: TradingRoomWorkspace | null;
  asset?: LibraryAsset | null;
  assetEtag?: string | null;
  onClose: () => void;
  onSaved?: (asset: LibraryAsset, etag: string | null) => void;
  onPublished?: (release: LibraryRelease, etag: string | null) => void;
}

export function LibrarySavePublishDialog({
  open,
  mode,
  widget,
  workspace,
  asset,
  assetEtag,
  onClose,
  onSaved,
  onPublished,
}: LibrarySavePublishDialogProps): JSX.Element | null {
  const { i18n } = useTranslation();
  const lang = i18n.language;

  // Save-draft form state
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [categoriesText, setCategoriesText] = useState("");
  const [tagsText, setTagsText] = useState("");
  const [canExport, setCanExport] = useState(true);
  const [slots, setSlots] = useState<LibraryParameterSlot[]>([]);

  // Publish form state
  const [targetVisibility, setTargetVisibility] = useState<LibraryPublishVisibility>("tenant_published");
  const [releaseVersion, setReleaseVersion] = useState("1.0.0");
  const [compatibilityClass, setCompatibilityClass] = useState<LibraryCompatibilityClass>("minor");
  const [publishPreview, setPublishPreview] = useState<LibraryPublishPreviewResult | null>(null);

  // Sharing grants state (for publish mode)
  const [grantPrincipalType, setGrantPrincipalType] = useState<LibraryGrantPrincipalType>("user");
  const [grantPrincipalId, setGrantPrincipalId] = useState("");
  const [grantPermission, setGrantPermission] = useState<LibraryGrantPermission>("install");
  const [grants, setGrants] = useState<LibraryAccessGrant[]>([]);
  const [currentAssetEtag, setCurrentAssetEtag] = useState<string | null>(null);

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setStatusMessage(null);
    setPublishPreview(null);
    setGrants([]);
    if (mode === "save_widget" && widget) {
      setTitle(widget.title || widget.widgetType);
      setDescription(widget.purpose || "");
      setCategoriesText("trading-room");
      setTagsText(widget.widgetType);
      setCanExport(widget.sensitivity !== "restricted" && widget.sensitivity !== "broker_sensitive");
      setSlots([]);
    } else if (mode === "save_template" && workspace) {
      setTitle(`${workspace.strategyId} Template`);
      setDescription(`Saved Trading Room workspace template (v${workspace.dashboardVersion}).`);
      setCategoriesText("workspace");
      setTagsText("template");
      const maxSens = highestWorkspaceSensitivity(workspace);
      setCanExport(maxSens !== "restricted" && maxSens !== "broker_sensitive");
      setSlots([
        {
          name: "symbol",
          label: "Target Symbol",
          required: false,
          defaultValue: "",
          valueType: "string",
        },
      ]);
    } else if (mode === "publish" && asset) {
      setTitle(asset.title);
      setDescription(asset.description);
      setCategoriesText(asset.categories.join(", "));
      setTagsText(asset.tags.join(", "));
      setTargetVisibility(asset.visibility === "shared" ? "shared" : "tenant_published");
      setReleaseVersion(nextDefaultSemver(asset.latestReleaseNumber));
      setCompatibilityClass("minor");
      setCurrentAssetEtag(assetEtag ?? asset.etag);
    }
  }, [open, mode, widget, workspace, asset, assetEtag]);

  if (!open) return null;

  async function handleSaveDraft(event: React.FormEvent) {
    event.preventDefault();
    if (busy) return;
    setError(null);
    setStatusMessage(null);
    setBusy(true);
    try {
      const assetKind: LibraryAssetKind = mode === "save_widget" ? "widget" : "workspace_template";
      let payload: Record<string, unknown>;
      let sensitivity: LibrarySensitivity = "public_market";
      let originRef: string | null = null;
      if (mode === "save_widget" && widget) {
        payload = buildWidgetLibraryPayload(widget);
        sensitivity = widget.sensitivity ?? "public_market";
        originRef = widget.id;
      } else if (mode === "save_template" && workspace) {
        const cleanSlots = slots.filter((s) => s.name.trim().length > 0);
        payload = buildWorkspaceTemplatePayload(workspace, cleanSlots);
        sensitivity = highestWorkspaceSensitivity(workspace);
        originRef = workspace.id;
      } else {
        setBusy(false);
        return;
      }
      const result = await createLibraryAsset({
        assetKind,
        title: title.trim() || "Untitled",
        description: description.trim(),
        categories: parseCsvList(categoriesText),
        tags: parseCsvList(tagsText),
        sensitivity,
        canExport,
        originRef,
        payload,
        parameterSlots: mode === "save_template" ? slots.filter((s) => s.name.trim().length > 0) : undefined,
      });
      setStatusMessage(libraryCopy(lang, "savedSuccess"));
      onSaved?.(result.asset, result.etag);
    } catch (err) {
      setError(libraryErrorCopy(lang, err));
    } finally {
      setBusy(false);
    }
  }

  async function handlePublishPreview() {
    if (!asset || busy) return;
    setError(null);
    setStatusMessage(null);
    if (!SEMVER_EXACT_PATTERN.test(releaseVersion.trim())) {
      setError(libraryCopy(lang, "semverInvalidError"));
      return;
    }
    setBusy(true);
    try {
      const preview = await previewPublishLibraryAsset(asset.assetId, {
        targetVisibility,
        listingTitle: title.trim() || asset.title,
        listingSummary: description.trim(),
        categories: parseCsvList(categoriesText),
        tags: parseCsvList(tagsText),
      });
      setPublishPreview(preview);
    } catch (err) {
      setError(libraryErrorCopy(lang, err));
    } finally {
      setBusy(false);
    }
  }

  async function handleConfirmPublish() {
    if (!asset || !publishPreview || busy) return;
    setError(null);
    setStatusMessage(null);
    if (!SEMVER_EXACT_PATTERN.test(releaseVersion.trim())) {
      setError(libraryCopy(lang, "semverInvalidError"));
      return;
    }
    setBusy(true);
    try {
      const result = await publishLibraryRelease(
        asset.assetId,
        {
          targetVisibility,
          confirmationToken: publishPreview.confirmationToken,
          previewDigest: publishPreview.previewDigest,
          releaseVersion: releaseVersion.trim(),
          compatibilityClass,
          listingTitle: title.trim() || asset.title,
          listingSummary: description.trim(),
          categories: parseCsvList(categoriesText),
          tags: parseCsvList(tagsText),
        },
        { ifMatch: currentAssetEtag ?? asset.etag },
      );
      if (result.etag) setCurrentAssetEtag(result.etag);
      onPublished?.(result.release, result.etag);
    } catch (err) {
      setError(libraryErrorCopy(lang, err));
    } finally {
      setBusy(false);
    }
  }

  async function handleAddGrant() {
    if (!asset || !grantPrincipalId.trim() || busy) return;
    setError(null);
    setBusy(true);
    try {
      const res = await upsertLibraryGrant(
        asset.assetId,
        {
          principalType: grantPrincipalType,
          principalId: grantPrincipalId.trim(),
          permission: grantPermission,
        },
        { ifMatch: currentAssetEtag ?? asset.etag },
      );
      if (res.etag) setCurrentAssetEtag(res.etag);
      setGrants((prev) => [
        ...prev.filter((g) => g.grantId !== res.grant.grantId),
        res.grant,
      ]);
      setGrantPrincipalId("");
    } catch (err) {
      setError(libraryErrorCopy(lang, err));
    } finally {
      setBusy(false);
    }
  }

  async function handleRevokeGrant(grantId: string) {
    if (!asset || busy) return;
    setError(null);
    setBusy(true);
    try {
      const res = await revokeLibraryGrant(asset.assetId, grantId);
      if (res.etag) setCurrentAssetEtag(res.etag);
      setGrants((prev) => prev.filter((g) => g.grantId !== grantId));
    } catch (err) {
      setError(libraryErrorCopy(lang, err));
    } finally {
      setBusy(false);
    }
  }

  const heading =
    mode === "save_widget"
      ? libraryCopy(lang, "saveDialogTitleWidget")
      : mode === "save_template"
        ? libraryCopy(lang, "saveDialogTitleTemplate")
        : libraryCopy(lang, "publishDialogTitle");

  return (
    <div
      data-testid="library-save-publish-dialog"
      role="dialog"
      aria-modal="true"
      aria-label={heading}
      style={overlayStyle}
    >
      <div style={modalStyle}>
        <header style={headerStyle}>
          <strong style={{ color: COLORS.text, fontSize: 14 }}>{heading}</strong>
          <button
            data-testid="library-save-publish-close"
            onClick={onClose}
            style={secondaryButtonStyle}
            type="button"
          >
            {libraryCopy(lang, "close")}
          </button>
        </header>

        {error ? (
          <div data-testid="library-save-publish-error" role="alert" style={errorBoxStyle}>
            {error}
          </div>
        ) : null}

        {statusMessage ? (
          <div data-testid="library-save-publish-success" style={successBoxStyle}>
            {statusMessage}
          </div>
        ) : null}

        {mode !== "publish" ? (
          <form onSubmit={handleSaveDraft} style={{ display: "grid", gap: 10 }}>
            <label style={labelStyle}>
              {libraryCopy(lang, "titleLabel")}
              <input
                data-testid="library-save-title"
                onChange={(e) => setTitle(e.target.value)}
                required
                style={inputStyle}
                type="text"
                value={title}
              />
            </label>

            <label style={labelStyle}>
              {libraryCopy(lang, "descriptionLabel")}
              <textarea
                data-testid="library-save-description"
                onChange={(e) => setDescription(e.target.value)}
                rows={3}
                style={inputStyle}
                value={description}
              />
            </label>

            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
              <label style={labelStyle}>
                {libraryCopy(lang, "categoriesLabel")}
                <input
                  data-testid="library-save-categories"
                  onChange={(e) => setCategoriesText(e.target.value)}
                  style={inputStyle}
                  type="text"
                  value={categoriesText}
                />
              </label>
              <label style={labelStyle}>
                {libraryCopy(lang, "tagsLabel")}
                <input
                  data-testid="library-save-tags"
                  onChange={(e) => setTagsText(e.target.value)}
                  style={inputStyle}
                  type="text"
                  value={tagsText}
                />
              </label>
            </div>

            <label style={{ alignItems: "center", color: COLORS.textSoft, display: "flex", fontSize: 12, gap: 8 }}>
              <input
                checked={canExport}
                data-testid="library-save-can-export"
                onChange={(e) => setCanExport(e.target.checked)}
                type="checkbox"
              />
              {libraryCopy(lang, "canExportLabel")}
            </label>

            {mode === "save_template" ? (
              <div style={sectionBoxStyle}>
                <div style={{ alignItems: "center", display: "flex", justifyContent: "space-between", marginBottom: 6 }}>
                  <strong style={{ color: COLORS.text, fontSize: 12 }}>
                    {libraryCopy(lang, "parameterSlotsHeading")}
                  </strong>
                  <button
                    data-testid="library-add-param-slot"
                    onClick={() =>
                      setSlots((prev) => [
                        ...prev,
                        { name: "", label: "", defaultValue: "", required: false, valueType: "string" },
                      ])
                    }
                    style={secondaryButtonStyle}
                    type="button"
                  >
                    {libraryCopy(lang, "addParameterSlot")}
                  </button>
                </div>
                {slots.map((slot, index) => (
                  <div
                    key={index}
                    style={{ display: "grid", gap: 6, gridTemplateColumns: "1fr 1fr 1fr auto", marginTop: 6 }}
                  >
                    <input
                      data-testid={`library-slot-name-${index}`}
                      onChange={(e) =>
                        setSlots((prev) =>
                          prev.map((item, idx) => (idx === index ? { ...item, name: e.target.value } : item)),
                        )
                      }
                      placeholder={libraryCopy(lang, "slotNamePlaceholder")}
                      style={inputStyle}
                      type="text"
                      value={slot.name}
                    />
                    <input
                      onChange={(e) =>
                        setSlots((prev) =>
                          prev.map((item, idx) => (idx === index ? { ...item, label: e.target.value } : item)),
                        )
                      }
                      placeholder={libraryCopy(lang, "slotLabelPlaceholder")}
                      style={inputStyle}
                      type="text"
                      value={slot.label ?? ""}
                    />
                    <input
                      onChange={(e) =>
                        setSlots((prev) =>
                          prev.map((item, idx) => (idx === index ? { ...item, defaultValue: e.target.value } : item)),
                        )
                      }
                      placeholder={libraryCopy(lang, "slotDefaultPlaceholder")}
                      style={inputStyle}
                      type="text"
                      value={String(slot.defaultValue ?? "")}
                    />
                    <button
                      onClick={() => setSlots((prev) => prev.filter((_, idx) => idx !== index))}
                      style={secondaryButtonStyle}
                      type="button"
                    >
                      ×
                    </button>
                  </div>
                ))}
              </div>
            ) : null}

            <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
              <button
                data-testid="library-save-submit"
                disabled={busy || !title.trim()}
                style={primaryButtonStyle}
                type="submit"
              >
                {busy ? libraryCopy(lang, "saving") : libraryCopy(lang, "saveDraftSubmit")}
              </button>
            </div>
          </form>
        ) : (
          <div style={{ display: "grid", gap: 12 }}>
            <div style={{ display: "grid", gap: 8, gridTemplateColumns: "1fr 1fr 1fr" }}>
              <label style={labelStyle}>
                {libraryCopy(lang, "targetVisibilityLabel")}
                <select
                  data-testid="library-publish-visibility"
                  onChange={(e) => {
                    setTargetVisibility(e.target.value as LibraryPublishVisibility);
                    setPublishPreview(null);
                  }}
                  style={inputStyle}
                  value={targetVisibility}
                >
                  <option value="shared">{libraryCopy(lang, "visibilityShared")}</option>
                  <option value="tenant_published">{libraryCopy(lang, "visibilityTenantPublished")}</option>
                </select>
              </label>

              <label style={labelStyle}>
                {libraryCopy(lang, "releaseVersionLabel")}
                <input
                  data-testid="library-publish-version"
                  onChange={(e) => {
                    setReleaseVersion(e.target.value);
                    setPublishPreview(null);
                  }}
                  style={inputStyle}
                  type="text"
                  value={releaseVersion}
                />
              </label>

              <label style={labelStyle}>
                {libraryCopy(lang, "compatibilityClassLabel")}
                <select
                  data-testid="library-publish-compat"
                  onChange={(e) => setCompatibilityClass(e.target.value as LibraryCompatibilityClass)}
                  style={inputStyle}
                  value={compatibilityClass}
                >
                  <option value="patch">patch</option>
                  <option value="minor">minor</option>
                  <option value="major">major</option>
                </select>
              </label>
            </div>

            <label style={labelStyle}>
              {libraryCopy(lang, "titleLabel")}
              <input
                data-testid="library-publish-title"
                onChange={(e) => {
                  setTitle(e.target.value);
                  setPublishPreview(null);
                }}
                style={inputStyle}
                type="text"
                value={title}
              />
            </label>

            <label style={labelStyle}>
              {libraryCopy(lang, "descriptionLabel")}
              <textarea
                data-testid="library-publish-summary"
                onChange={(e) => {
                  setDescription(e.target.value);
                  setPublishPreview(null);
                }}
                rows={2}
                style={inputStyle}
                value={description}
              />
            </label>

            <div style={{ display: "flex", gap: 8 }}>
              <button
                data-testid="library-publish-preview-btn"
                disabled={busy}
                onClick={() => void handlePublishPreview()}
                style={secondaryButtonStyle}
                type="button"
              >
                {libraryCopy(lang, "previewPublishAction")}
              </button>
              {publishPreview ? (
                <button
                  data-testid="library-publish-confirm-btn"
                  disabled={busy}
                  onClick={() => void handleConfirmPublish()}
                  style={primaryButtonStyle}
                  type="button"
                >
                  {libraryCopy(lang, "confirmPublishAction")}
                </button>
              ) : null}
            </div>

            {publishPreview ? (
              <div data-testid="library-publish-preview-box" style={sectionBoxStyle}>
                <div style={{ color: COLORS.text, fontSize: 12, fontWeight: 700 }}>
                  {libraryCopy(lang, "audienceSummaryLabel")}: {publishPreview.audienceSummary.visibility}
                </div>
                <div style={{ color: COLORS.muted, fontFamily: "monospace", fontSize: 11, marginTop: 4 }}>
                  {libraryCopy(lang, "previewDigestLabel")}: {publishPreview.previewDigest.slice(0, 16)}…
                </div>
                {publishPreview.redactedFields.length > 0 ? (
                  <div data-testid="library-publish-redacted-fields" style={{ color: COLORS.warning, fontSize: 12, marginTop: 6 }}>
                    <div>{libraryCopy(lang, "sanitizationNotice")}</div>
                    <ul style={{ margin: "4px 0 0 16px", padding: 0 }}>
                      {publishPreview.redactedFields.map((field) => (
                        <li key={field}>{field}</li>
                      ))}
                    </ul>
                  </div>
                ) : (
                  <div style={{ color: COLORS.good, fontSize: 12, marginTop: 6 }}>
                    {libraryCopy(lang, "sanitizationClean")}
                  </div>
                )}
              </div>
            ) : null}

            {/* Explicit Sharing Grants */}
            <div style={sectionBoxStyle}>
              <strong style={{ color: COLORS.text, display: "block", fontSize: 12, marginBottom: 6 }}>
                {libraryCopy(lang, "grantsHeading")}
              </strong>
              <div style={{ display: "grid", gap: 6, gridTemplateColumns: "90px 1fr 100px auto" }}>
                <select
                  data-testid="library-grant-principal-type"
                  onChange={(e) => setGrantPrincipalType(e.target.value as LibraryGrantPrincipalType)}
                  style={inputStyle}
                  value={grantPrincipalType}
                >
                  <option value="user">user</option>
                  <option value="role">role</option>
                  <option value="group">group</option>
                </select>
                <input
                  data-testid="library-grant-principal-id"
                  onChange={(e) => setGrantPrincipalId(e.target.value)}
                  placeholder={libraryCopy(lang, "principalIdPlaceholder")}
                  style={inputStyle}
                  type="text"
                  value={grantPrincipalId}
                />
                <select
                  data-testid="library-grant-permission"
                  onChange={(e) => setGrantPermission(e.target.value as LibraryGrantPermission)}
                  style={inputStyle}
                  value={grantPermission}
                >
                  <option value="view">view</option>
                  <option value="install">install</option>
                  <option value="export">export</option>
                </select>
                <button
                  data-testid="library-grant-add-btn"
                  disabled={busy || !grantPrincipalId.trim()}
                  onClick={() => void handleAddGrant()}
                  style={secondaryButtonStyle}
                  type="button"
                >
                  {libraryCopy(lang, "addGrantAction")}
                </button>
              </div>
              {grants.length > 0 ? (
                <div data-testid="library-grants-list" style={{ display: "grid", gap: 4, marginTop: 8 }}>
                  {grants.map((grant) => (
                    <div
                      key={grant.grantId}
                      style={{
                        alignItems: "center",
                        display: "flex",
                        fontSize: 12,
                        justifyContent: "space-between",
                        padding: "4px 6px",
                        background: COLORS.panel,
                        borderRadius: 4,
                      }}
                    >
                      <span style={{ color: COLORS.textSoft }}>
                        {grant.principalType}:{grant.principalId} ({grant.permission})
                      </span>
                      <button
                        data-testid={`library-grant-revoke-${grant.grantId}`}
                        disabled={busy}
                        onClick={() => void handleRevokeGrant(grant.grantId)}
                        style={dangerButtonStyle}
                        type="button"
                      >
                        {libraryCopy(lang, "revokeGrantAction")}
                      </button>
                    </div>
                  ))}
                </div>
              ) : null}
            </div>
          </div>
        )}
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

const dangerButtonStyle: React.CSSProperties = {
  background: "transparent",
  border: `1px solid rgba(255, 107, 107, 0.45)`,
  borderRadius: 6,
  color: COLORS.danger,
  cursor: "pointer",
  fontSize: 11,
  fontWeight: 700,
  padding: "4px 8px",
};
