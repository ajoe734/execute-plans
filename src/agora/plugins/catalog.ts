import catalogSource from "../../../docs/contracts/agora/widget-plugin-catalog.v1.json";

import type { WidgetPluginModule } from "./hostApi";
import funnel100Source from "./reviewed/candidateFunnelBars.1.0.0.ts?raw";
import funnel110Source from "./reviewed/candidateFunnelBars.1.1.0.ts?raw";

export type PluginCatalogStatus = "active" | "disabled" | "revoked";

export interface PluginCatalogEntry {
  plugin_id: string;
  plugin_version: string;
  artifact_digest: string;
  host_api_version: string;
  widget_type: string;
  status: PluginCatalogStatus;
  review: { gate: "D1"; reviewer: string; ref: string };
}

export interface PluginCatalog {
  catalog_version: string;
  host_api_version: string;
  plugins: PluginCatalogEntry[];
}

export const PLUGIN_CATALOG = catalogSource as PluginCatalog;

export interface PluginArtifact {
  /** Source bytes the digest is computed over (the reviewed artifact). */
  source: string;
  /** Statically bundled module; never fetched from a remote origin. */
  load: () => Promise<{ default: WidgetPluginModule }>;
}

export function pluginKey(pluginId: string, version: string): string {
  return `${pluginId}@${version}`;
}

/** The only code a host may execute: reviewed modules compiled into the bundle. */
export const BUNDLED_PLUGIN_ARTIFACTS: Record<string, PluginArtifact> = {
  [pluginKey("candidate-funnel-bars", "1.0.0")]: {
    source: funnel100Source,
    load: () => import("./reviewed/candidateFunnelBars.1.0.0"),
  },
  [pluginKey("candidate-funnel-bars", "1.1.0")]: {
    source: funnel110Source,
    load: () => import("./reviewed/candidateFunnelBars.1.1.0"),
  },
};
