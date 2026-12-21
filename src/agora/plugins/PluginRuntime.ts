import {
  getWidgetRegistryEntry,
  isSupportedWidgetRegistryVersion,
  type WidgetRegistryVersion,
} from "@/agora/widgets/registry";
import type { WidgetDataResult } from "@/agora/widgets/WidgetDataResolver";

import {
  PLUGIN_INTERACTION_EVENT_VERSION,
  isSupportedPluginHostApi,
  type PluginBlockReason,
  type PluginEmitEvent,
  type RetiredPluginEmitEvent,
  type PluginInteractionParams,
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
import type { PluginStatusLookup } from "./revocationPolling";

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
  // Fail closed: only an explicitly active entry with a complete D1 review record is admitted.
  if (entry.status === "revoked") return { ok: false, reason: "revoked" };
  if (entry.status !== "active") return { ok: false, reason: "disabled" };
  const review = entry.review;
  if (
    !review ||
    review.gate !== "D1" ||
    typeof review.reviewer !== "string" ||
    !review.reviewer.trim() ||
    typeof review.ref !== "string" ||
    !review.ref.trim()
  ) {
    return { ok: false, reason: "missing" };
  }
  // Exact ABI identity: no same-major / older-minor matching.
  if (!isSupportedPluginHostApi(entry.host_api_version) || pin.host_api_version !== entry.host_api_version) {
    return { ok: false, reason: "incompatible" };
  }
  if (pin.artifact_digest !== entry.artifact_digest) return { ok: false, reason: "digest_mismatch" };
  return { ok: true, entry };
}

const MAX_PLUGIN_ROWS = 10_000;

function structuredCloneSafe<T extends Record<string, unknown>>(row: T): T {
  try {
    return structuredClone(row);
  } catch {
    return { ...row };
  }
}

function deepFreeze<T>(value: T): T {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const v of Object.values(value as Record<string, unknown>)) deepFreeze(v);
  }
  return value;
}

const MAX_PARAM_ARRAY = 200;

/** undefined = no params, null = reject, otherwise a fresh primitive-only copy. */
function normalizeParams(params: unknown): PluginInteractionParams | undefined | null {
  if (params === undefined) return undefined;
  if (params === null || typeof params !== "object" || Array.isArray(params)) return null;
  const out: PluginInteractionParams = {};
  for (const [k, v] of Object.entries(params)) {
    if (v === null || typeof v === "string" || typeof v === "boolean" || (typeof v === "number" && Number.isFinite(v))) {
      out[k] = v;
    } else if (
      Array.isArray(v) &&
      v.length <= MAX_PARAM_ARRAY &&
      v.every((x) => typeof x === "string" || (typeof x === "number" && Number.isFinite(x)))
    ) {
      out[k] = [...v];
    } else {
      return null;
    }
  }
  return out;
}

export interface LoadedPlugin {
  entry: PluginCatalogEntry;
  module: WidgetPluginModule;
}

/** The build verifies bytes. Match the shipped loader metadata before import and exports before mount. */
export async function loadPlugin(
  entry: PluginCatalogEntry,
  artifacts: Record<string, PluginArtifact> = BUNDLED_PLUGIN_ARTIFACTS,
): Promise<{ ok: true; plugin: LoadedPlugin } | { ok: false; reason: PluginBlockReason }> {
  const key = pluginKey(entry.plugin_id, entry.plugin_version);
  const artifact = artifacts[key];
  if (!artifact) return { ok: false, reason: "missing" };
  try {
    const legacy = key === "candidate-funnel-bars@1.0.0" || key === "candidate-funnel-bars@1.1.0";
    if (legacy) {
      if (artifact.source_digest !== entry.artifact_digest) return { ok: false, reason: "digest_mismatch" };
    } else if (!entry.source_digest || artifact.source_digest !== entry.source_digest ||
        artifact.artifact_digest !== entry.artifact_digest || entry.source_digest === entry.artifact_digest) {
      return { ok: false, reason: "digest_mismatch" };
    } else if (artifact.host_api_version !== entry.host_api_version || !isSupportedPluginHostApi(entry.host_api_version)) {
      return { ok: false, reason: "incompatible" };
    }
    const mod = await artifact.load();
    if (!mod?.default || typeof mod.default.mount !== "function") return { ok: false, reason: "load_failed" };
    if (!legacy) {
      const plugin = mod.default;
      if (!("pluginId" in plugin) || plugin.pluginId !== entry.plugin_id ||
          !("pluginVersion" in plugin) || plugin.pluginVersion !== entry.plugin_version ||
          !("hostApiVersion" in plugin) || plugin.hostApiVersion !== entry.host_api_version) {
        return { ok: false, reason: "incompatible" };
      }
    }
    return { ok: true, plugin: { entry, module: mod.default } };
  } catch {
    return { ok: false, reason: "load_failed" };
  }
}

export interface PluginHostOptions {
  container: HTMLElement;
  pin: PluginPin;
  widgetType: string;
  /** Registry version the widget is pinned to; defaults to the registry default. */
  registryVersion?: WidgetRegistryVersion;
  data: WidgetDataResult;
  size: PluginSize;
  theme: PluginTheme;
  /** Current catalog; re-read on every lifecycle call so revocation blocks immediately. */
  getCatalog?: () => PluginCatalog;
  artifacts?: Record<string, PluginArtifact>;
  /**
   * Verified BE runtime status for this widget (see revocationPolling). Re-read on every lifecycle call: a missing,
   * unverified or >120s-stale status blocks the plugin. There is no default: a host cannot be built without it.
   */
  getStatus: () => PluginStatusLookup;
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
  /** Bumped on every teardown; callbacks from an older generation are inert. */
  private gen = 0;
  private mounting = false;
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
    // Explicit registry pin must be a supported release; fail closed, never throw.
    if (this.opts.registryVersion !== undefined && !isSupportedWidgetRegistryVersion(this.opts.registryVersion)) {
      this.block("incompatible");
      return null;
    }
    const res = resolvePluginPin(this.opts.pin, this.opts.widgetType, this.opts.getCatalog?.() ?? PLUGIN_CATALOG);
    if (res.ok === false) {
      this.block(res.reason);
      return null;
    }
    // Freshness lease: never ready without a verified, unexpired BE status that agrees with the pin.
    const status = this.opts.getStatus();
    if (status.ok === false) {
      this.block(status.reason);
      return null;
    }
    const item = status.item;
    if (item.decision === "blocked_revoked") return this.reject("revoked");
    if (item.decision === "blocked_incompatible") return this.reject("incompatible");
    if (item.decision !== "allow" && item.decision !== "allow_deprecated") return this.reject("status_unverified");
    const pin = this.opts.pin;
    if (item.plugin_id !== pin.plugin_id || item.plugin_version !== pin.plugin_version) return this.reject("status_unverified");
    if (item.artifact_digest !== pin.artifact_digest) return this.reject("digest_mismatch");
    if (item.host_api_version !== pin.host_api_version) return this.reject("incompatible");
    return res.entry;
  }

  private reject(reason: PluginBlockReason): null {
    this.block(reason);
    return null;
  }

  private services(entry: PluginCatalogEntry, gen: number): PluginHostServices {
    const allowed = new Set<string>(
      getWidgetRegistryEntry(entry.widget_type, this.opts.registryVersion)?.allowed_interactions ?? [],
    );
    return {
      addListener: (target, type, handler, options) => {
        if (this.disposed || gen !== this.gen) return;
        const wrapped = (event: Event) => {
          if (gen !== this.gen) return;
          this.guard(() => handler(event), gen);
        };
        target.addEventListener(type, wrapped, options);
        const remove = () => target.removeEventListener(type, wrapped, options);
        this.listeners.add(remove);
      },
      emit: (event: PluginEmitEvent | RetiredPluginEmitEvent) => {
        // Canonical {kind, params} only; the retired {type, payload} shape has no `kind` and is dropped.
        if (this.disposed || gen !== this.gen || this.state.status !== "ready" || !allowed.has((event as PluginEmitEvent)?.kind)) return;
        if (!this.admit()) return;
        const canonical = event as PluginEmitEvent;
        const params = normalizeParams(canonical.params);
        if (params === null) return;
        this.opts.onInteraction?.({
          event_version: PLUGIN_INTERACTION_EVENT_VERSION,
          kind: canonical.kind,
          params: params ?? {},
        });
      },
    };
  }

  private guard<T>(fn: () => T, gen: number = this.gen): T | undefined {
    try {
      const out = fn();
      if (out && typeof (out as { then?: unknown }).then === "function") {
        // Async callbacks/methods: a rejection must hit the same boundary.
        (out as unknown as Promise<unknown>).then(undefined, () => {
          if (gen === this.gen) this.block("runtime_error");
        });
      }
      return out;
    } catch {
      if (gen === this.gen) this.block("runtime_error");
      return undefined;
    }
  }

  private teardown(): void {
    this.gen++;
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
    if (this.disposed || this.instance || this.mounting) return this.state;
    this.mounting = true;
    try {
      return await this.doMount();
    } finally {
      this.mounting = false;
      // A denied->readable transition may have been skipped while a stale mount was in flight.
      if (
        !this.disposed &&
        !this.instance &&
        this.state.status === "blocked" &&
        this.state.reason === "denied" &&
        (this.data as WidgetDataResult).state !== "denied"
      ) {
        void this.mount();
      }
    }
  }

  private async doMount(): Promise<PluginHostState> {
    const entry = this.admit();
    if (!entry) return this.state;
    // Denied/private data never reaches plugin code, not even to mount.
    if (this.data.state === "denied") {
      this.block("denied");
      return this.state;
    }
    const myGen = this.gen;
    const loaded = await loadPlugin(entry, this.opts.artifacts);
    if (this.disposed || myGen !== this.gen) return this.state;
    if (loaded.ok === false) {
      this.block(loaded.reason);
      return this.state;
    }
    // Revocation or denial may have landed while the module was loading.
    if (!this.admit()) return this.state;
    if ((this.data as WidgetDataResult).state === "denied") {
      this.block("denied");
      return this.state;
    }
    const instance = this.guard(
      () =>
        loaded.plugin.module.mount({
          container: this.opts.container,
          host: this.services(entry, myGen),
          config: Object.freeze({ ...(this.opts.pin.config ?? {}) }),
          data: this.visibleData(),
          size: this.size,
          theme: this.theme,
        }),
      myGen,
    );
    if (!instance) return this.state;
    if (myGen !== this.gen || this.disposed) {
      try {
        instance.dispose();
      } catch {
        /* ignore */
      }
      return this.state;
    }
    this.instance = instance;
    this.setState({ status: "ready" });
    return this.state;
  }

  private visibleData(): WidgetDataResult {
    const d = this.data;
    if (d.state === "denied" || d.state === "unavailable") {
      return { state: d.state, rows: [], reason: d.state === "denied" ? undefined : d.reason };
    }
    // Immutable snapshot: plugins never see the resolver's cached row objects.
    const rows = d.rows.slice(0, MAX_PLUGIN_ROWS).map((r) => deepFreeze(structuredCloneSafe(r)));
    return { ...d, rows: Object.freeze(rows) as WidgetDataResult["rows"] };
  }

  update(data: WidgetDataResult): void {
    this.data = data;
    if (this.disposed) return;
    if (data.state === "denied") {
      // ok -> denied: tear plugin DOM down immediately.
      if (this.admit()) this.block("denied");
      return;
    }
    if (!this.instance) {
      // denied -> readable again: remount a fresh instance.
      if (this.state.status === "blocked" && this.state.reason === "denied") void this.mount();
      return;
    }
    if (!this.admit()) return;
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
    if (this.disposed) return;
    if (this.instance) {
      this.admit();
      return;
    }
    // Not mounted because status was missing/expired: a fresh verified status lets it mount. Terminal reasons stay blocked.
    if (
      this.state.status === "blocked" &&
      (this.state.reason === "status_unverified" || this.state.reason === "status_stale")
    ) {
      void this.mount();
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.teardown();
    this.disposed = true;
  }
}
