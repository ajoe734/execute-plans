/**
 * Widget Plugin host ABI v1. Plugins are reviewed, digest-pinned in-bundle
 * modules; they never fetch, never receive tenant/user identity, and reach the
 * outside world only through the services on PluginMountContext. Data arrives
 * exclusively via WidgetDataResolver results pushed by the host.
 */
import type { WidgetDataResult } from "@/agora/widgets/WidgetDataResolver";

export const PLUGIN_HOST_API_VERSION = "1.0.0" as const;

/** Exact ABI identity: a plugin/pin is supported only when it names precisely this host ABI (no same-major matching). */
export function isSupportedPluginHostApi(version: unknown): boolean {
  return version === PLUGIN_HOST_API_VERSION;
}

export type PluginTheme = "dark" | "light";

export interface PluginSize {
  width: number;
  height: number;
}

/**
 * Canonical interaction event (versioned `{kind, params}`; the retired `{type, payload}` shape is rejected).
 * `kind` must be in the registry entry's allowed_interactions. `params` values are JSON primitives or
 * primitive arrays (e.g. filter_workspace `{ fields: ["stage"], values: ["Screened"] }`).
 */
export type PluginInteractionParamValue = string | number | boolean | null | Array<string | number>;
export type PluginInteractionParams = Record<string, PluginInteractionParamValue>;

export const PLUGIN_INTERACTION_EVENT_VERSION = "1.0" as const;

/** What a plugin emits through host.emit. */
export interface PluginEmitEvent {
  kind: string;
  params?: PluginInteractionParams;
}

/**
 * Retired `{type, payload}` shape. Typed ONLY so the already-reviewed, digest-pinned 1.0.0/1.1.0 sources still
 * compile; the host drops it at runtime. Remove once a reviewed version emitting `{kind, params}` replaces them.
 */
export interface RetiredPluginEmitEvent {
  type: string;
  payload?: Record<string, unknown>;
}

/** What the host delivers to the embedding app after allow-list + shape validation. */
export interface PluginInteractionEvent {
  event_version: typeof PLUGIN_INTERACTION_EVENT_VERSION;
  kind: string;
  params: PluginInteractionParams;
}

export interface PluginHostServices {
  /** Tracked listener registration; the host removes everything on dispose. */
  addListener(
    target: EventTarget,
    type: string,
    handler: (event: Event) => void,
    options?: AddEventListenerOptions,
  ): void;
  /** Normalized interaction; dropped by the host if not allowed or after dispose. */
  emit(event: PluginEmitEvent | RetiredPluginEmitEvent): void;
}

export interface PluginMountContext {
  container: HTMLElement;
  host: PluginHostServices;
  config: Readonly<Record<string, unknown>>;
  data: WidgetDataResult;
  size: PluginSize;
  theme: PluginTheme;
}

export interface PluginInstance {
  update(data: WidgetDataResult): void;
  resize(size: PluginSize): void;
  setTheme(theme: PluginTheme): void;
  dispose(): void;
}

export interface WidgetPluginModule {
  mount(ctx: PluginMountContext): PluginInstance;
}

export type PluginBlockReason =
  | "unpinned"
  | "missing"
  | "incompatible"
  | "digest_mismatch"
  | "disabled"
  | "revoked"
  | "denied"
  | "load_failed"
  | "runtime_error"
  /** No verified BE runtime status yet (initial fetch pending/failed, or no workspace context). */
  | "status_unverified"
  /** Last verified BE status is older than the 120s freshness lease. */
  | "status_stale";

export type PluginHostState =
  | { status: "idle" }
  | { status: "ready" }
  | { status: "blocked"; reason: PluginBlockReason };
