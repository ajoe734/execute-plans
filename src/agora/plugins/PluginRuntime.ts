import { getWidgetRegistryEntry } from "@/agora/widgets/registry";
import type { WidgetDataResult } from "@/agora/widgets/WidgetDataResolver";

import {
  PLUGIN_HOST_API_VERSION,
  type PluginBlockReason,
  type PluginHostServices,
  type PluginHostState,
  type PluginInstance,
  type PluginInteractionEvent,
  type PluginSize,
  type PluginTheme,
  type WidgetPluginModule,
} from "./hostApi";
import {
  BUNDLED_PLUGIN_ARTIFACTS,
  PLUGIN_CATALOG,
  pluginKey,
  type PluginArtifact,
  type PluginCatalog,
  type PluginCatalogEntry,
} from "./catalog";

export interface PluginPin {
  plugin_id: string;
  plugin_version: string;
  artifact_digest: string;
  host_api_version: string;
  config?: Record<string, unknown>;
}

const SHA256_PIN = /^sha256:[a-f0-9]{64}$/;
const SEMVER = /^\d+\.\d+\.\d+$/;

export async function sha256Digest(source: string): Promise<string> {
  const bytes = new TextEncoder().encode(source);
  const hash = await globalThis.crypto.subtle.digest("SHA-256", bytes);
  return `sha256:${Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, "0")).join("")}`;
}

/** Same major, and the plugin must not need a newer minor/patch than the host offers. */
export function isHostApiCompatible(pluginVersion: string, hostVersion = PLUGIN_HOST_API_VERSION): boolean {
  if (!SEMVER.test(pluginVersion)) return false;
  const [pM, pm, pp] = pluginVersion.split(".").map(Number);
  const [hM, hm, hp] = hostVersion.split(".").map(Number);
  return pM === hM && (pm < hm || (pm === hm && pp <= hp));
}

export type PluginResolution =
  | { ok: true; entry: PluginCatalogEntry }
  | { ok: false; reason: PluginBlockReason };

/** Catalog-level admission: pin shape, review record, status, compatibility, digest pin. */
export function resolvePluginPin(
  pin: Partial<PluginPin> | null | undefined,
  widgetType: string,
  catalog: PluginCatalog = PLUGIN_CATALOG,
): PluginResolution {
  if (
    !pin?.plugin_id ||
    !pin.plugin_version ||
    !SEMVER.test(pin.plugin_version) ||
    !pin.artifact_digest ||
    !SHA256_PIN.test(pin.artifact_digest)
  ) {
    return { ok: false, reason: "unpinned" };
  }
  const entry = catalog.plugins.find(
    (p) => p.plugin_id === pin.plugin_id && p.plugin_version === pin.plugin_version && p.widget_type === widgetType,
  );
  if (!entry) return { ok: false, reason: "missing" };
  if (entry.status === "revoked") return { ok: false, reason: "revoked" };
  if (entry.status === "disabled") return { ok: false, reason: "disabled" };
  if (
    !isHostApiCompatible(entry.host_api_version) ||
    !pin.host_api_version ||
    pin.host_api_version !== entry.host_api_version
  ) {
    return { ok: false, reason: "incompatible" };
  }
  if (pin.artifact_digest !== entry.artifact_digest) return { ok: false, reason: "digest_mismatch" };
  return { ok: true, entry };
}

export interface LoadedPlugin {
  entry: PluginCatalogEntry;
  module: WidgetPluginModule;
}

/** Verify the bundled artifact's bytes against the pinned digest, then load it. */
export async function loadPlugin(
  entry: PluginCatalogEntry,
  artifacts: Record<string, PluginArtifact> = BUNDLED_PLUGIN_ARTIFACTS,
): Promise<{ ok: true; plugin: LoadedPlugin } | { ok: false; reason: PluginBlockReason }> {
  const artifact = artifacts[pluginKey(entry.plugin_id, entry.plugin_version)];
  if (!artifact) return { ok: false, reason: "missing" };
  try {
    if ((await sha256Digest(artifact.source)) !== entry.artifact_digest) {
      return { ok: false, reason: "digest_mismatch" };
    }
    const mod = await artifact.load();
    if (!mod?.default || typeof mod.default.mount !== "function") return { ok: false, reason: "load_failed" };
    return { ok: true, plugin: { entry, module: mod.default } };
  } catch {
    return { ok: false, reason: "load_failed" };
  }
}

export interface PluginHostOptions {
  container: HTMLElement;
  pin: PluginPin;
  widgetType: string;
  data: WidgetDataResult;
  size: PluginSize;
  theme: PluginTheme;
  /** Current catalog; re-read on every lifecycle call so revocation blocks immediately. */
  getCatalog?: () => PluginCatalog;
  artifacts?: Record<string, PluginArtifact>;
  onInteraction?: (event: PluginInteractionEvent) => void;
  onStateChange?: (state: PluginHostState) => void;
}

/**
 * Lifecycle host: mount/update/resize/theme/events/error-boundary/dispose.
 * Every plugin call runs inside the boundary; a throw disposes the plugin and
 * blocks the widget locally without affecting siblings.
 */
export class PluginHost {
  private state: PluginHostState = { status: "idle" };
  private instance: PluginInstance | null = null;
  private disposed = false;
  private data: WidgetDataResult;
  private size: PluginSize;
  private theme: PluginTheme;
  private readonly listeners = new Set<() => void>();

  constructor(private readonly opts: PluginHostOptions) {
    this.data = opts.data;
    this.size = opts.size;
    this.theme = opts.theme;
  }

  getState(): PluginHostState {
    return this.state;
  }

  /** Registered-but-not-yet-removed listeners; must be 0 after dispose(). */
  get activeListenerCount(): number {
    return this.listeners.size;
  }

  private setState(next: PluginHostState): void {
    this.state = next;
    this.opts.onStateChange?.(next);
  }

  private block(reason: PluginBlockReason): void {
    this.teardown();
    if (!this.disposed) this.setState({ status: "blocked", reason });
  }

  /** Re-validate against the live catalog (revocation / disable / digest change). */
  private admit(): PluginCatalogEntry | null {
    const res = resolvePluginPin(this.opts.pin, this.opts.widgetType, this.opts.getCatalog?.() ?? PLUGIN_CATALOG);
    if (res.ok === false) {
      this.block(res.reason);
      return null;
    }
    return res.entry;
  }

  private services(entry: PluginCatalogEntry): PluginHostServices {
    const allowed = new Set<string>(getWidgetRegistryEntry(entry.widget_type)?.allowed_interactions ?? []);
    return {
      addListener: (target, type, handler, options) => {
        if (this.disposed) return;
        const wrapped = (event: Event) => this.guard(() => handler(event));
        target.addEventListener(type, wrapped, options);
        const remove = () => target.removeEventListener(type, wrapped, options);
        this.listeners.add(remove);
      },
      emit: (event) => {
        if (this.disposed || this.state.status !== "ready" || !allowed.has(event.type)) return;
        this.opts.onInteraction?.({ type: event.type, payload: event.payload });
      },
    };
  }

  private guard<T>(fn: () => T): T | undefined {
    try {
      return fn();
    } catch {
      this.block("runtime_error");
      return undefined;
    }
  }

  private teardown(): void {
    const instance = this.instance;
    this.instance = null;
    if (instance) {
      try {
        instance.dispose();
      } catch {
        /* a failing dispose must not leak listeners */
      }
    }
    for (const remove of this.listeners) remove();
    this.listeners.clear();
    this.opts.container.textContent = "";
  }

  async mount(): Promise<PluginHostState> {
    const entry = this.admit();
    if (!entry) return this.state;
    const loaded = await loadPlugin(entry, this.opts.artifacts);
    if (this.disposed) return this.state;
    if (loaded.ok === false) {
      this.block(loaded.reason);
      return this.state;
    }
    // Revocation may have landed while the module was loading.
    if (!this.admit()) return this.state;
    // Denied/private data never reaches plugin code.
    const instance = this.guard(() =>
      loaded.plugin.module.mount({
        container: this.opts.container,
        host: this.services(entry),
        config: Object.freeze({ ...(this.opts.pin.config ?? {}) }),
        data: this.visibleData(),
        size: this.size,
        theme: this.theme,
      }),
    );
    if (!instance) return this.state;
    this.instance = instance;
    this.setState({ status: "ready" });
    return this.state;
  }

  private visibleData(): WidgetDataResult {
    return this.data.state === "denied" || this.data.state === "unavailable"
      ? { state: this.data.state, rows: [], reason: this.data.reason }
      : this.data;
  }

  update(data: WidgetDataResult): void {
    this.data = data;
    if (this.disposed || !this.instance || !this.admit()) return;
    this.guard(() => this.instance?.update(this.visibleData()));
  }

  resize(size: PluginSize): void {
    this.size = size;
    if (this.disposed || !this.instance || !this.admit()) return;
    this.guard(() => this.instance?.resize(size));
  }

  setTheme(theme: PluginTheme): void {
    this.theme = theme;
    if (this.disposed || !this.instance || !this.admit()) return;
    this.guard(() => this.instance?.setTheme(theme));
  }

  /** Re-check admission now (call when the catalog changes, e.g. revocation push). */
  recheck(): void {
    if (!this.disposed && this.instance) this.admit();
  }

  dispose(): void {
    if (this.disposed) return;
    this.teardown();
    this.disposed = true;
  }
}
