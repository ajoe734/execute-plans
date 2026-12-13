import React, { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

import {
  exportLibraryAsset,
  exportLibraryRelease,
  importLibraryPackage,
  LIBRARY_MAX_PORTABLE_PACKAGE_BYTES,
  utf8ByteLength,
  type LibraryAsset,
  type LibraryExportResult,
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

export interface LibraryImportExportDialogProps {
  open: boolean;
  mode: "export" | "import";
  assetId?: string | null;
  releaseId?: string | null;
  onClose: () => void;
  onImported?: (asset: LibraryAsset) => void;
}

export function LibraryImportExportDialog({
  open,
  mode,
  assetId,
  releaseId,
  onClose,
  onImported,
}: LibraryImportExportDialogProps): JSX.Element | null {
  const { i18n } = useTranslation();
  const lang = i18n.language;

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [exportResult, setExportResult] = useState<LibraryExportResult | null>(null);
  const [copied, setCopied] = useState(false);

  const [importText, setImportText] = useState("");
  const [importedAsset, setImportedAsset] = useState<LibraryAsset | null>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setExportResult(null);
    setCopied(false);
    setImportText("");
    setImportedAsset(null);
  }, [open, mode, assetId, releaseId]);

  if (!open) return null;

  const exportJson = exportResult ? JSON.stringify(exportResult.package, null, 2) : "";
  const exportBytes = exportJson ? utf8ByteLength(exportJson) : 0;

  async function handleExport() {
    if (busy) return;
    setError(null);
    setBusy(true);
    try {
      const result = releaseId
        ? await exportLibraryRelease(releaseId)
        : assetId
          ? await exportLibraryAsset(assetId)
          : null;
      if (result) setExportResult(result);
    } catch (err) {
      setError(libraryErrorCopy(lang, err));
    } finally {
      setBusy(false);
    }
  }

  async function handleCopyJson() {
    if (!exportJson) return;
    try {
      await navigator.clipboard?.writeText(exportJson);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard API may be unavailable in headless environments.
    }
  }

  function handleDownloadJson() {
    if (!exportJson || !exportResult) return;
    const blob = new Blob([exportJson], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${exportResult.assetId}.agora-library.json`;
    a.click();
    URL.revokeObjectURL(url);
  }

  function handleFileUpload(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        setImportText(reader.result);
        setError(null);
      }
    };
    reader.readAsText(file);
  }

  async function handleImport(event: React.FormEvent) {
    event.preventDefault();
    if (busy) return;
    setError(null);
    setImportedAsset(null);
    if (utf8ByteLength(importText) > LIBRARY_MAX_PORTABLE_PACKAGE_BYTES) {
      setError(libraryCopy(lang, "packageTooLargeError"));
      return;
    }
    let parsed: Record<string, unknown>;
    try {
      const raw = JSON.parse(importText);
      if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
        setError(libraryCopy(lang, "jsonInvalidError"));
        return;
      }
      parsed = raw as Record<string, unknown>;
    } catch {
      setError(libraryCopy(lang, "jsonInvalidError"));
      return;
    }
    setBusy(true);
    try {
      const res = await importLibraryPackage(parsed);
      setImportedAsset(res.asset);
      onImported?.(res.asset);
    } catch (err) {
      setError(libraryErrorCopy(lang, err));
    } finally {
      setBusy(false);
    }
  }

  const title =
    mode === "export"
      ? libraryCopy(lang, "exportDialogTitle")
      : libraryCopy(lang, "importDialogTitle");

  return (
    <div
      aria-label={title}
      aria-modal="true"
      data-testid="library-import-export-dialog"
      role="dialog"
      style={overlayStyle}
    >
      <div style={modalStyle}>
        <header style={headerStyle}>
          <strong style={{ color: COLORS.text, fontSize: 14 }}>{title}</strong>
          <button
            data-testid="library-import-export-close"
            onClick={onClose}
            style={secondaryButtonStyle}
            type="button"
          >
            {libraryCopy(lang, "close")}
          </button>
        </header>

        {error ? (
          <div data-testid="library-import-export-error" role="alert" style={errorBoxStyle}>
            {error}
          </div>
        ) : null}

        {mode === "export" ? (
          <div style={{ display: "grid", gap: 10 }}>
            <div style={{ display: "flex", gap: 8 }}>
              <button
                data-testid="library-export-run-btn"
                disabled={busy || (!assetId && !releaseId)}
                onClick={() => void handleExport()}
                style={primaryButtonStyle}
                type="button"
              >
                {libraryCopy(lang, "exportRunAction")}
              </button>
              {exportResult ? (
                <>
                  <button
                    data-testid="library-export-copy-btn"
                    onClick={() => void handleCopyJson()}
                    style={secondaryButtonStyle}
                    type="button"
                  >
                    {copied ? libraryCopy(lang, "copiedJson") : libraryCopy(lang, "copyJsonAction")}
                  </button>
                  <button
                    data-testid="library-export-download-btn"
                    onClick={handleDownloadJson}
                    style={secondaryButtonStyle}
                    type="button"
                  >
                    {libraryCopy(lang, "downloadJsonAction")}
                  </button>
                </>
              ) : null}
            </div>

            {exportResult ? (
              <div data-testid="library-export-result" style={sectionBoxStyle}>
                <div style={{ color: COLORS.textSoft, fontSize: 12 }}>
                  {libraryCopy(lang, "packageSizeLabel")}:{" "}
                  <strong>{exportBytes.toLocaleString()} B</strong> /{" "}
                  {LIBRARY_MAX_PORTABLE_PACKAGE_BYTES.toLocaleString()} B
                </div>
                <div style={{ color: COLORS.muted, fontFamily: "monospace", fontSize: 11, marginTop: 4 }}>
                  package_sha256: {exportResult.package.package_sha256}
                </div>
                {exportResult.redactedFields.length > 0 ? (
                  <div style={{ color: COLORS.warning, fontSize: 12, marginTop: 6 }}>
                    {libraryCopy(lang, "sanitizationNotice")}{" "}
                    {exportResult.redactedFields.join(", ")}
                  </div>
                ) : null}
                <textarea
                  data-testid="library-export-json"
                  readOnly
                  rows={10}
                  style={{ ...inputStyle, fontFamily: "monospace", fontSize: 11, marginTop: 8 }}
                  value={exportJson}
                />
              </div>
            ) : null}
          </div>
        ) : (
          <form onSubmit={handleImport} style={{ display: "grid", gap: 10 }}>
            <label style={{ color: COLORS.textSoft, display: "grid", fontSize: 12, gap: 6 }}>
              {libraryCopy(lang, "importPasteLabel")}
              <input
                accept=".json,application/json"
                data-testid="library-import-file"
                onChange={handleFileUpload}
                style={{ color: COLORS.textSoft, fontSize: 12 }}
                type="file"
              />
              <textarea
                data-testid="library-import-textarea"
                onChange={(e) => setImportText(e.target.value)}
                rows={10}
                style={{ ...inputStyle, fontFamily: "monospace", fontSize: 11 }}
                value={importText}
              />
            </label>

            <div style={{ alignItems: "center", display: "flex", justifyContent: "space-between" }}>
              <span style={{ color: COLORS.muted, fontSize: 11 }}>
                {libraryCopy(lang, "packageSizeLabel")}:{" "}
                {utf8ByteLength(importText).toLocaleString()} B /{" "}
                {LIBRARY_MAX_PORTABLE_PACKAGE_BYTES.toLocaleString()} B
              </span>
              <button
                data-testid="library-import-submit-btn"
                disabled={busy || !importText.trim()}
                style={primaryButtonStyle}
                type="submit"
              >
                {libraryCopy(lang, "importSubmitAction")}
              </button>
            </div>

            {importedAsset ? (
              <div data-testid="library-import-result" style={successBoxStyle}>
                <div>{libraryCopy(lang, "importDraftCreated")}</div>
                <div style={{ marginTop: 4 }}>
                  <strong>{importedAsset.title}</strong> ({importedAsset.assetId}) ·{" "}
                  <span data-testid="library-import-attribution">
                    {importedAsset.attributionVerified
                      ? libraryCopy(lang, "attributionVerified")
                      : libraryCopy(lang, "attributionUnverified")}
                  </span>
                </div>
                {(importedAsset.importReport?.missingDependencies?.length ||
                  importedAsset.importReport?.unavailableSources?.length) ? (
                  <div data-testid="library-import-missing-deps" style={{ color: COLORS.warning, marginTop: 6 }}>
                    <div>{libraryCopy(lang, "importMissingNotice")}</div>
                    <div>
                      {[
                        ...(importedAsset.importReport?.missingDependencies ?? []),
                        ...(importedAsset.importReport?.unavailableSources ?? []),
                      ].join(", ")}
                    </div>
                  </div>
                ) : null}
              </div>
            ) : null}
          </form>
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
  maxWidth: 680,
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
