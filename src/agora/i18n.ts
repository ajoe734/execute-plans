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
