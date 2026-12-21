import catalogSource from "../../../docs/contracts/agora/widget-plugin-catalog.v1.json";

import { GENERATED_PLUGIN_LOADERS, type GeneratedPluginLoader } from "./loaderMap.generated";

export type PluginCatalogStatus = "active" | "disabled" | "revoked";

export interface PluginCatalogEntry {
  plugin_id: string;
  plugin_version: string;
  artifact_digest: string;
  /** Absent on the two pre-graph releases. */
  source_digest?: string;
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

export type PluginArtifact = GeneratedPluginLoader;

export function pluginKey(pluginId: string, version: string): string {
  return `${pluginId}@${version}`;
}

/**
 * The only code a host may execute: reviewed modules compiled into the bundle. Generated (Registry-owned) by
 * scripts/generate-plugin-manifest.mjs; there is no handwritten artifact authority in this file.
 */
export const BUNDLED_PLUGIN_ARTIFACTS: Record<string, PluginArtifact> = GENERATED_PLUGIN_LOADERS;
