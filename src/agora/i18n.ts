import "@/i18n";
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
