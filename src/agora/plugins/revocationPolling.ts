import { PLUGIN_CATALOG, pluginKey, type PluginCatalog } from "./catalog";

/**
 * Bounded ETag revocation polling (SD_FREEZE_PLUGIN_RUNTIME).
 *
 * - Same-origin only; conditional GET (If-None-Match) so an unchanged feed costs a 304.
 * - One request in flight, per-request timeout, exponential backoff on failure capped at MAX_BACKOFF_MS.
 * - Fail-static: a failed/invalid poll never changes state (never un-revokes, never revokes).
 * - Monotonic downgrade only: the feed can mark bundled entries revoked/disabled, never re-activate them
 *   and never introduce code that is not already bundled and reviewed.
 */
export const REVOCATION_FEED_URL = "/plugin-manifest.json";
export const DEFAULT_POLL_INTERVAL_MS = 60_000;
export const MAX_BACKOFF_MS = 600_000;
export const REQUEST_TIMEOUT_MS = 5_000;

export interface RevocationFeedOptions {
  url?: string;
  intervalMs?: number;
  fetchImpl?: typeof fetch;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
}

type Listener = () => void;

export class PluginRevocationStore {
  private revoked = new Set<string>();
  private disabled = new Set<string>();
  private etag: string | null = null;
  private listeners = new Set<Listener>();
  private refs = 0;
  private timer: unknown = null;
  private controller: AbortController | null = null;
  private failures = 0;
  private opts: Required<Pick<RevocationFeedOptions, "url" | "intervalMs">> & RevocationFeedOptions;

  constructor(opts: RevocationFeedOptions = {}) {
    this.opts = { url: REVOCATION_FEED_URL, intervalMs: DEFAULT_POLL_INTERVAL_MS, ...opts };
    if (!isSameOriginPath(this.opts.url)) throw new Error("revocation feed url must be a same-origin path");
  }

  /** Effective catalog = bundled catalog with feed downgrades applied. */
  getCatalog = (): PluginCatalog => {
    if (!this.revoked.size && !this.disabled.size) return PLUGIN_CATALOG;
    return {
      ...PLUGIN_CATALOG,
      plugins: PLUGIN_CATALOG.plugins.map((p) => {
        const key = pluginKey(p.plugin_id, p.plugin_version);
        if (p.status === "revoked" || this.revoked.has(key)) return { ...p, status: "revoked" as const };
        if (p.status === "disabled" || this.disabled.has(key)) return { ...p, status: "disabled" as const };
        return p;
      }),
    };
  };

  subscribe(fn: Listener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  get listenerCount(): number {
    return this.listeners.size;
  }

  get isPolling(): boolean {
    return this.refs > 0;
  }

  /** Ref-counted: first acquire starts polling, last release stops it and aborts in-flight work. */
  acquire(): () => void {
    this.refs++;
    if (this.refs === 1) void this.tick();
    let released = false;
    return () => {
      if (released) return;
      released = true;
      this.refs--;
      if (this.refs === 0) this.stop();
    };
  }

  private stop(): void {
    this.controller?.abort();
    this.controller = null;
    this.clearTimerHandle();
  }

  private clearTimerHandle(): void {
    if (this.timer !== null) (this.opts.clearTimer ?? ((h) => clearTimeout(h as ReturnType<typeof setTimeout>)))(this.timer);
    this.timer = null;
  }

  private schedule(): void {
    if (this.refs === 0) return;
    this.clearTimerHandle(); // never keep two pending timers (duplicate polling loop)
    const delay = Math.min(this.opts.intervalMs * 2 ** this.failures, MAX_BACKOFF_MS);
    this.timer = (this.opts.setTimer ?? setTimeout)(() => void this.tick(), delay);
  }

  /** One conditional poll; exposed for tests and for an explicit "check now". */
  async tick(): Promise<void> {
    if (this.refs === 0 || this.controller) return;
    const controller = new AbortController();
    this.controller = controller;
    const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    try {
      const doFetch = this.opts.fetchImpl ?? globalThis.fetch;
      const res = await doFetch(this.opts.url, {
        method: "GET",
        cache: "no-cache",
        credentials: "same-origin",
        headers: { Accept: "application/json", ...(this.etag ? { "If-None-Match": this.etag } : {}) },
        signal: controller.signal,
      });
      if (this.controller !== controller) return;
      if (res.status === 304) {
        this.failures = 0;
      } else if (res.ok) {
        const body = (await res.json()) as { revoked?: unknown; disabled?: unknown };
        if (this.controller !== controller) return;
        const rev = toKeyList(body?.revoked);
        const dis = toKeyList(body?.disabled);
        if (!rev || !dis) throw new Error("invalid revocation feed");
        this.etag = res.headers.get("ETag");
        this.failures = 0;
        // Monotonic: a feed that omits a previously revoked key does not restore it within this session.
        const before = this.revoked.size + this.disabled.size;
        rev.forEach((k) => this.revoked.add(k));
        dis.forEach((k) => this.disabled.add(k));
        if (this.revoked.size + this.disabled.size !== before) this.listeners.forEach((fn) => fn());
      } else {
        throw new Error(`revocation feed ${res.status}`);
      }
    } catch {
      // A stale (aborted/superseded) request must not count as a failure of the live loop.
      if (this.refs > 0 && this.controller === controller) this.failures = Math.min(this.failures + 1, 16);
    } finally {
      clearTimeout(timeout);
      if (this.controller === controller) {
        this.controller = null;
        if (this.refs > 0) this.schedule();
      }
    }
  }
}

function isSameOriginPath(url: string): boolean {
  return url.startsWith("/") && !url.startsWith("//") && !url.includes("\\") && !/^\/[^?#]*:\/\//.test(url);
}

function toKeyList(v: unknown): string[] | null {
  if (v === undefined) return [];
  if (!Array.isArray(v) || v.length > 1000) return null;
  return v.every((x) => typeof x === "string" && x.length < 200) ? (v as string[]) : null;
}

/** App-wide store; polling only runs while at least one plugin widget is mounted. */
export const pluginRevocationStore = new PluginRevocationStore();
