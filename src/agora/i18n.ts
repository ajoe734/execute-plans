import i18n from "@/i18n";
import type { TFunction } from "i18next";

/** Resolve additive BFF copy keys without ever exposing a raw key to operators. */
export function agoraCopy(t: TFunction, key: string | undefined, fallback: string): string {
  if (!key) return fallback;
  const translated = t(key, { defaultValue: fallback });
  return translated === key ? fallback : translated;
}

export type WidgetDataStateKey = "loading" | "empty" | "stale" | "denied" | "unavailable";

const WIDGET_DATA_STATE_COPY: Record<"en" | "zh", Record<WidgetDataStateKey, string>> = {
  en: {
    loading: "Loading data…",
    empty: "No data for this widget.",
    stale: "Showing stale data",
    denied: "Access to this data was denied.",
    unavailable: "Data is unavailable.",
  },
  zh: {
    loading: "資料載入中…",
    empty: "此元件目前沒有資料。",
    stale: "顯示過期資料",
    denied: "無權存取此資料。",
    unavailable: "資料無法取得。",
  },
};

/** Explicit widget data-state copy (WidgetDataResolver); never blank, never a raw key. */
export function widgetDataStateCopy(language: string | undefined, state: WidgetDataStateKey): string {
  return WIDGET_DATA_STATE_COPY[language?.toLowerCase().startsWith("zh") ? "zh" : "en"][state];
}

export type PluginBlockCopyKey =
  | "unpinned"
  | "missing"
  | "incompatible"
  | "digest_mismatch"
  | "disabled"
  | "revoked"
  | "denied"
  | "load_failed"
  | "runtime_error";

const PLUGIN_BLOCK_COPY: Record<"en" | "zh", Record<PluginBlockCopyKey, string>> = {
  en: {
    unpinned: "This widget is not pinned to a reviewed version.",
    missing: "This widget extension is not installed.",
    incompatible: "This widget extension is not compatible with this app version.",
    digest_mismatch: "This widget extension failed its integrity check and was not loaded.",
    disabled: "This widget extension is turned off.",
    revoked: "This widget extension was withdrawn and can no longer be shown.",
    denied: "Access to this widget's data was denied.",
    load_failed: "This widget extension could not be loaded.",
    runtime_error: "This widget extension stopped because of an error.",
  },
  zh: {
    unpinned: "此元件尚未綁定已審核版本。",
    missing: "尚未安裝此元件擴充。",
    incompatible: "此元件擴充與目前應用版本不相容。",
    digest_mismatch: "此元件擴充未通過完整性檢查，未載入。",
    disabled: "此元件擴充已停用。",
    revoked: "此元件擴充已被撤回，無法顯示。",
    denied: "無權存取此元件的資料。",
    load_failed: "無法載入此元件擴充。",
    runtime_error: "此元件擴充因錯誤而停止。",
  },
};

/** Product-safe plugin block copy; never a raw reason code or stack. */
export function pluginBlockCopy(language: string | undefined, reason: PluginBlockCopyKey): string {
  return PLUGIN_BLOCK_COPY[language?.toLowerCase().startsWith("zh") ? "zh" : "en"][reason];
}

export type WidgetDataReasonKey =
  | "UNAPPROVED_DATA_SOURCE"
  | "REGISTRY_VERSION_UNSUPPORTED"
  | "INACTIVE_WIDGET_TYPE"
  | "UNWIRED_WIDGET_TYPE"
  | "RULE_NOT_FOUND"
  | "RULE_DIGEST_MISMATCH"
  | "DATASET_NOT_ENTITLED"
  | "DATASET_UNAVAILABLE"
  | "WINDOW_TOO_LARGE"
  | "INVALID_RULE"
  | "INVALID_REQUEST"
  | "INSUFFICIENT_HISTORY";

const WIDGET_DATA_REASON_COPY: Record<"en" | "zh", Record<WidgetDataReasonKey, string>> = {
  en: {
    UNAPPROVED_DATA_SOURCE: "Data source is not permitted by the pinned widget registry.",
    REGISTRY_VERSION_UNSUPPORTED: "This widget's pinned registry version is not supported.",
    INACTIVE_WIDGET_TYPE: "This widget type is inactive and cannot load data.",
    UNWIRED_WIDGET_TYPE: "No live data adapter is connected for this widget yet.",
    RULE_NOT_FOUND: "The referenced factor rule could not be found.",
    RULE_DIGEST_MISMATCH: "Factor rule digest changed; refresh the widget pin before querying.",
    DATASET_NOT_ENTITLED: "Your account does not have entitlement for this dataset.",
    DATASET_UNAVAILABLE: "The governed dataset is currently unavailable.",
    WINDOW_TOO_LARGE: "Requested time window exceeds the allowed query limit.",
    INVALID_RULE: "Factor rule definition failed validation.",
    INVALID_REQUEST: "Widget query parameters are incomplete or invalid.",
    INSUFFICIENT_HISTORY: "Not enough historical bars to compute this series.",
  },
  zh: {
    UNAPPROVED_DATA_SOURCE: "此元件資料來源不在所鎖定註冊表的允許清單中。",
    REGISTRY_VERSION_UNSUPPORTED: "此元件鎖定的註冊表版本不受支援，無法載入資料。",
    INACTIVE_WIDGET_TYPE: "此元件類型目前已停用，無法載入資料。",
    UNWIRED_WIDGET_TYPE: "此元件尚未串接即時資料來源。",
    RULE_NOT_FOUND: "找不到指定的因子規則。",
    RULE_DIGEST_MISMATCH: "因子規則摘要已變更，請更新規則鎖定後再查詢。",
    DATASET_NOT_ENTITLED: "目前帳號無此資料集的存取權限。",
    DATASET_UNAVAILABLE: "受管資料集目前無法取得。",
    WINDOW_TOO_LARGE: "查詢時間區間超過系統上限，請縮小範圍。",
    INVALID_RULE: "因子規則驗證未通過。",
    INVALID_REQUEST: "元件查詢參數不完整或格式無效。",
    INSUFFICIENT_HISTORY: "歷史資料筆數不足，無法計算此序列。",
  },
};

/** Optional localized explanation for known widget unavailable reasons; returns null for unknown codes. */
export function widgetDataReasonCopy(
  language: string | undefined,
  reason: string | null | undefined,
): string | null {
  if (!reason) return null;
  const locale = language?.toLowerCase().startsWith("zh") ? "zh" : "en";
  return Object.prototype.hasOwnProperty.call(WIDGET_DATA_REASON_COPY[locale], reason)
    ? WIDGET_DATA_REASON_COPY[locale][reason as WidgetDataReasonKey]
    : null;
}

export type WorkspaceAcceptConflictKey =
  | "precondition_required"
  | "workspace_already_exists"
  | "workspace_etag_mismatch";

const WORKSPACE_ACCEPT_CONFLICT_COPY: Record<"en" | "zh", Record<WorkspaceAcceptConflictKey, string>> = {
  en: {
    precondition_required: "Workspace version check is required before applying. Reload the workspace and try again.",
    workspace_already_exists: "A workspace already exists for this strategy. Refresh to load the latest saved version.",
    workspace_etag_mismatch: "The workspace was updated elsewhere. Refresh to load the latest version before applying.",
  },
  zh: {
    precondition_required: "套用前需要操盤室版本驗證標頭，請重新載入後再試一次。",
    workspace_already_exists: "此策略已建立操盤室工作區，請重新整理以載入最新版本。",
    workspace_etag_mismatch: "操盤室工作區已於其他位置更新，請重新整理後再套用變更。",
  },
};

/** Localized zh-TW / en-US copy for atomic CAS If-Match / 412 / 428 workspace proposal acceptance conflicts. */
export function workspaceAcceptConflictCopy(
  language: string | undefined,
  kind: WorkspaceAcceptConflictKey,
): string {
  return WORKSPACE_ACCEPT_CONFLICT_COPY[language?.toLowerCase().startsWith("zh") ? "zh" : "en"][kind];
}

export type VegaWidgetCopyKey =
  | "unsupportedKind"
  | "invalidSpec"
  | "dataLimitExceeded"
  | "renderFailed"
  | "compatibilityUnavailable";

export const VEGA_WIDGET_I18N_KEYS: Record<VegaWidgetCopyKey, string> = {
  unsupportedKind: "agora.widgets.vega.unsupportedKind",
  invalidSpec: "agora.widgets.vega.invalidSpec",
  dataLimitExceeded: "agora.widgets.vega.dataLimitExceeded",
  renderFailed: "agora.widgets.vega.renderFailed",
  compatibilityUnavailable: "agora.widgets.vega.compatibilityUnavailable",
};

export const VEGA_WIDGET_COPY: Record<"en" | "zh", Record<VegaWidgetCopyKey, string>> = {
  en: {
    unsupportedKind: "This chart type is not supported by the advanced renderer.",
    invalidSpec: "Chart specification failed validation and cannot be rendered.",
    dataLimitExceeded: "Data exceeds the 10,000-row chart limit; please narrow the window.",
    renderFailed: "Chart rendering failed; please refresh or adjust the configuration.",
    compatibilityUnavailable: "This widget version requires an updated renderer and is currently unavailable.",
  },
  zh: {
    unsupportedKind: "此圖表類型暫不支援進階檢視。",
    invalidSpec: "圖表規格驗證未通過，無法顯示。",
    dataLimitExceeded: "資料筆數超過圖表顯示上限（10,000 筆），請縮小時間區間。",
    renderFailed: "圖表繪製發生錯誤，請重新整理或調整設定。",
    compatibilityUnavailable: "此元件版本需要新版檢視引擎，目前暫時無法顯示。",
  },
};

// Register canonical SD_FREEZE_VEGA_LITE §7 keys into i18next without exposing raw keys.
if (typeof i18n?.addResourceBundle === "function") {
  i18n.addResourceBundle(
    "en-US",
    "translation",
    { agora: { widgets: { vega: VEGA_WIDGET_COPY.en } } },
    true,
    true,
  );
  i18n.addResourceBundle(
    "zh-TW",
    "translation",
    { agora: { widgets: { vega: VEGA_WIDGET_COPY.zh } } },
    true,
    true,
  );
}

/** Localized zh-TW / en-US copy for Vega-Lite adapter user-visible states (SD_FREEZE_VEGA_LITE §7). */
export function vegaWidgetCopy(
  language: string | undefined,
  key: VegaWidgetCopyKey,
): string {
  return VEGA_WIDGET_COPY[language?.toLowerCase().startsWith("zh") ? "zh" : "en"][key];
}

/** Map typed Vega adapter / compatibility diagnostic codes to their canonical localized copy key. */
export function vegaWidgetErrorToCopyKey(code: string): VegaWidgetCopyKey {
  switch (code) {
    case "UNSUPPORTED_VEGA_KIND":
      return "unsupportedKind";
    case "VEGA_DATA_LIMIT_EXCEEDED":
      return "dataLimitExceeded";
    case "VEGA_RENDER_FAILED":
      return "renderFailed";
    case "RENDERER_ADAPTER_UNAVAILABLE":
    case "RENDERER_ADAPTER_RETIRED":
    case "ADAPTER_NOT_ALLOWED":
    case "REGISTRY_VERSION_UNSUPPORTED":
    case "SPEC_VERSION_UNSUPPORTED":
    case "VEGA_COMPATIBILITY_UNAVAILABLE":
      return "compatibilityUnavailable";
    default:
      return "invalidSpec";
  }
}
