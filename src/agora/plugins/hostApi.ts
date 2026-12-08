/**
 * Widget Plugin host ABI v1. Plugins are reviewed, digest-pinned in-bundle
 * modules; they never fetch, never receive tenant/user identity, and reach the
 * outside world only through the services on PluginMountContext. Data arrives
 * exclusively via WidgetDataResolver results pushed by the host.
 */
import type { WidgetDataResult } from "@/agora/widgets/WidgetDataResolver";

export const PLUGIN_HOST_API_VERSION = "1.0.0" as const;

export type PluginTheme = "dark" | "light";

export interface PluginSize {
  width: number;
  height: number;
}

/** Normalized interaction event; `type` must be in the registry entry's allowed_interactions. */
export interface PluginInteractionEvent {
  type: string;
  /** Opaque, JSON-serializable subject (row id, stage name, ...). */
  payload?: Record<string, string | number | boolean | null>;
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
  emit(event: PluginInteractionEvent): void;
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
  | "runtime_error";

export type PluginHostState =
  | { status: "idle" }
  | { status: "ready" }
  | { status: "blocked"; reason: PluginBlockReason };
