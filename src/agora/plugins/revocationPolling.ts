import { bffSessionFetch } from "@/lib/auth/sessionExpiry";
import { buildHeaders } from "@/lib/bff-v1/headers";
import { readBffEnv } from "@/lib/bff-v1/runtimeEnv";
import type {
  AgoraPluginV1_PluginRuntimeStatusItemV1 as PluginRuntimeStatusItem,
  AgoraPluginV1_PluginRuntimeStatusResponseV1 as PluginRuntimeStatusResponse,
} from "@/lib/bff-v1/agora/types";

/**
 * Plugin runtime status authority (SD_FREEZE_PLUGIN_RUNTIME, WP-7 D1).
 *
 * The ONLY revocation/availability source is the authorized BE `GET /bff/agora/widget-runtime/status`, queried with
 * the Workspace context. There is no static manifest fallback and no cached "last known good" beyond the lease.
 *
 * Freshness lease (strict, monotonic):
 *  - A plugin may only be mounted from a verified status response (`lookup().ok`).
 *  - The lease starts at the monotonic instant the successful request was SENT (conservative) and lasts
 *    min(120s, server valid_until - checked_at). It is measured on a monotonic clock (performance.now), never the wall clock,
 *    so clock changes cannot extend it. Once the lease elapses without revalidation `lookup()` returns `status_stale`
 *    and subscribers are notified at the exact expiry instant, so mounted plugins are stopped immediately.
 *  - Initial-fetch failure keeps `status_unverified`: a plugin never mounts without a verified status.
 *  - A failed poll never extends the lease and never un-revokes anything.
 */
export const RUNTIME_STATUS_URL = "/bff/agora/widget-runtime/status";
export const FRESHNESS_LEASE_MS = 120_000;
export const REFRESH_INTERVAL_MS = 30_000;
export const RETRY_INTERVAL_MS = 10_000;
export const REQUEST_TIMEOUT_MS = 5_000;

export type RuntimeStatusContextKind = "workspace" | "workspace_proposal" | "widget_revision_proposal" | "library_release";

export interface RuntimeStatusContext {
  kind: RuntimeStatusContextKind;
  id: string;
  revision: string;
}

export type { PluginRuntimeStatusItem };

export type PluginStatusLookup =
  | { ok: true; item: PluginRuntimeStatusItem }
  | { ok: false; reason: "status_unverified" | "status_stale" };

/** Seam used by PluginWidgetHost; implemented by the store and by test doubles. */
export interface PluginStatusSource {
  acquire(ctx: RuntimeStatusContext, widgetId: string): () => void;
  lookup(ctx: RuntimeStatusContext, widgetId: string): PluginStatusLookup;
  subscribe(fn: () => void): () => void;
}

export interface RuntimeStatusOptions {
  url?: string;
  fetchImpl?: (url: string, init: RequestInit) => Promise<Response>;
  /** Monotonic millisecond clock. */
  now?: () => number;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
  refreshMs?: number;
  retryMs?: number;
}

const DECISIONS = new Set(["allow", "allow_deprecated", "blocked_revoked", "blocked_incompatible", "unavailable"]);

function isSameOriginPath(url: string): boolean {
  return url.startsWith("/") && !url.startsWith("//") && !url.includes("\\") && !/^\/[^?#]*:\/\//.test(url);
}

function monotonicNow(): number {
  return typeof performance !== "undefined" ? performance.now() : Date.now();
}

function defaultFetch(url: string, init: RequestInit): Promise<Response> {
  const base = (readBffEnv().VITE_BFF_BASE_URL ?? "").replace(/\/+$/, "");
  const shared = buildHeaders({ method: "GET" });
  const headers: Record<string, string> = { Accept: "application/json" };
  if (shared.Authorization) headers.Authorization = shared.Authorization;
  if (shared["X-Tenant-Id"]) headers["X-Tenant-Id"] = shared["X-Tenant-Id"];
  return bffSessionFetch(`${base}${url}`, { ...init, credentials: "include", headers });
}

function parseResponse(body: unknown, ctx: RuntimeStatusContext): PluginRuntimeStatusResponse | null {
  if (!body || typeof body !== "object") return null;
  // BFF envelope: {data, meta}. A bare payload is not accepted from the live endpoint.
  const inner = (body as { data?: unknown }).data;
  if (!inner || typeof inner !== "object") return null;
  const b = inner as Partial<PluginRuntimeStatusResponse>;
  if (b.status_version !== "1.0" || (b.mode !== "full" && b.mode !== "unchanged")) return null;
  const unquote = (v: string) => v.trim().replace(/^W\//, "").replace(/^"(.*)"$/, "$1");
  if (typeof b.context_revision !== "string" || unquote(b.context_revision) !== unquote(ctx.revision)) return null; // a status for another revision proves nothing
  if (typeof b.request_hash !== "string" || !b.request_hash) return null;
  if (typeof b.status_revision !== "string" || !b.status_revision) return null;
  if (typeof b.checked_at !== "string" || typeof b.valid_until !== "string") return null;
  if (b.mode === "full") {
    if (!Array.isArray(b.items)) return null;
    for (const it of b.items) {
      if (!it || typeof it.widget_id !== "string" || !DECISIONS.has(it.decision)) return null;
    }
  }
  return b as PluginRuntimeStatusResponse;
}

/** Lease length: the server window clamped to the 120s ceiling; a non-positive/unparseable window is invalid. */
function leaseFrom(resp: PluginRuntimeStatusResponse): number | null {
  const checked = Date.parse(resp.checked_at);
  const until = Date.parse(resp.valid_until);
  if (!Number.isFinite(checked) || !Number.isFinite(until)) return null;
  const window = until - checked; // duration between two server timestamps: independent of the client wall clock
  return window > 0 ? Math.min(window, FRESHNESS_LEASE_MS) : null;
}

class StatusSession {
  widgets = new Map<string, number>();
  items = new Map<string, PluginRuntimeStatusItem>();
  /** Monotonic instant the lease began; null until the first verified response. */
  leaseStart: number | null = null;
  leaseMs = 0;
  statusRevision: string | null = null;
  timer: unknown = null;
  expiryTimer: unknown = null;
  controller: AbortController | null = null;
  requestedKey = "";
  constructor(readonly ctx: RuntimeStatusContext) {}
  get widgetKey(): string {
    return [...this.widgets.keys()].sort().join(",");
  }
}

const ctxKey = (c: RuntimeStatusContext) => `${c.kind}\u0000${c.id}\u0000${c.revision}`;

export class PluginRuntimeStatusStore implements PluginStatusSource {
  private sessions = new Map<string, StatusSession>();
  private listeners = new Set<() => void>();
  private readonly url: string;
  private readonly now: () => number;
  private readonly refreshMs: number;
  private readonly retryMs: number;
  private readonly fetchImpl: (url: string, init: RequestInit) => Promise<Response>;

  constructor(private readonly opts: RuntimeStatusOptions = {}) {
    this.url = opts.url ?? RUNTIME_STATUS_URL;
    if (!isSameOriginPath(this.url)) throw new Error("runtime status url must be a same-origin path");
    this.now = opts.now ?? monotonicNow;
    this.refreshMs = opts.refreshMs ?? REFRESH_INTERVAL_MS;
    this.retryMs = opts.retryMs ?? RETRY_INTERVAL_MS;
    this.fetchImpl = opts.fetchImpl ?? defaultFetch;
  }

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  get listenerCount(): number {
    return this.listeners.size;
  }

  get isPolling(): boolean {
    return [...this.sessions.values()].some((s) => s.widgets.size > 0);
  }

  lookup(ctx: RuntimeStatusContext, widgetId: string): PluginStatusLookup {
    const s = this.sessions.get(ctxKey(ctx));
    if (!s || s.leaseStart === null) return { ok: false, reason: "status_unverified" };
    if (this.now() - s.leaseStart >= s.leaseMs) return { ok: false, reason: "status_stale" };
    const item = s.items.get(widgetId);
    return item ? { ok: true, item } : { ok: false, reason: "status_unverified" };
  }

  /** Ref-counted per (context, widget); first acquire starts polling, last release stops it and aborts in-flight work. */
  acquire(ctx: RuntimeStatusContext, widgetId: string): () => void {
    const key = ctxKey(ctx);
    let s = this.sessions.get(key);
    if (!s) this.sessions.set(key, (s = new StatusSession(ctx)));
    const session = s;
    session.widgets.set(widgetId, (session.widgets.get(widgetId) ?? 0) + 1);
    // A new widget id changes the request; poll now rather than waiting for the next interval.
    if (session.widgetKey !== session.requestedKey) void this.run(session);
    let released = false;
    return () => {
      if (released) return;
      released = true;
      const n = (session.widgets.get(widgetId) ?? 1) - 1;
      if (n <= 0) session.widgets.delete(widgetId);
      else session.widgets.set(widgetId, n);
      if (session.widgets.size === 0) {
        this.stop(session);
        this.sessions.delete(key);
      }
    };
  }

  private clear(handle: unknown): void {
    (this.opts.clearTimer ?? ((h) => clearTimeout(h as ReturnType<typeof setTimeout>)))(handle);
  }

  private stop(s: StatusSession): void {
    s.controller?.abort();
    s.controller = null;
    if (s.timer !== null) this.clear(s.timer);
    if (s.expiryTimer !== null) this.clear(s.expiryTimer);
    s.timer = s.expiryTimer = null;
  }

  private schedule(s: StatusSession, delay: number): void {
    if (s.widgets.size === 0) return;
    if (s.timer !== null) this.clear(s.timer); // never keep two pending timers
    s.timer = (this.opts.setTimer ?? setTimeout)(() => void this.run(s), delay);
  }

  private armExpiry(s: StatusSession): void {
    if (s.expiryTimer !== null) this.clear(s.expiryTimer);
    if (s.leaseStart === null) return;
    const remaining = Math.max(0, s.leaseMs - (this.now() - s.leaseStart));
    s.expiryTimer = (this.opts.setTimer ?? setTimeout)(() => {
      s.expiryTimer = null;
      if (s.leaseStart !== null && this.now() - s.leaseStart < s.leaseMs) {
        this.armExpiry(s); // fired early: re-arm for the remaining lease
        return;
      }
      this.notify(); // lookup() now reports status_stale: hosts stop immediately
    }, remaining);
  }

  private notify(): void {
    this.listeners.forEach((fn) => fn());
  }

  private buildUrl(s: StatusSession): string {
    const q = new URLSearchParams({ context_kind: s.ctx.kind, context_id: s.ctx.id, context_revision: s.ctx.revision });
    for (const id of [...s.widgets.keys()].sort()) q.append("widget_ids", id);
    if (s.statusRevision) q.set("known_status_revision", s.statusRevision);
    return `${this.url}?${q.toString()}`;
  }

  /** One authorized status poll for a context; exposed for tests and "check now". */
  async tick(ctx: RuntimeStatusContext): Promise<void> {
    const session = this.sessions.get(ctxKey(ctx));
    if (session) await this.run(session);
  }

  private async run(session: StatusSession): Promise<void> {
    if (session.widgets.size === 0) return;
    if (session.controller) {
      // Widget set changed mid-flight: restart so the request covers every mounted widget.
      if (session.widgetKey === session.requestedKey) return;
      session.controller.abort();
    }
    const controller = new AbortController();
    session.controller = controller;
    session.requestedKey = session.widgetKey;
    const sentAt = this.now(); // lease is measured from the moment of sending
    const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    let ok = false;
    try {
      const res = await this.fetchImpl(this.buildUrl(session), { method: "GET", cache: "no-store", signal: controller.signal });
      if (session.controller !== controller) return;
      if (!res.ok) throw new Error(`runtime status ${res.status}`);
      const resp = parseResponse(await res.json(), session.ctx);
      if (session.controller !== controller) return;
      if (!resp) throw new Error("invalid runtime status");
      const lease = leaseFrom(resp);
      if (lease === null) throw new Error("invalid status validity window");
      if (resp.mode === "full") {
        session.items = new Map((resp.items ?? []).map((i) => [i.widget_id, i]));
      } else if (session.statusRevision === null || resp.status_revision !== session.statusRevision) {
        throw new Error("unchanged status without a matching known revision");
      }
      session.statusRevision = resp.status_revision;
      // Monotonic: a lease never begins earlier than the one it replaces.
      session.leaseStart = Math.max(session.leaseStart ?? sentAt, sentAt);
      session.leaseMs = lease;
      ok = true;
      this.armExpiry(session);
      this.notify();
    } catch {
      // Failure never extends the lease nor clears a revocation; staleness is enforced by the expiry timer.
    } finally {
      clearTimeout(timeout);
      if (session.controller === controller) {
        session.controller = null;
        this.schedule(session, ok ? this.refreshMs : this.retryMs);
      }
    }
  }
}

/** App-wide store; polling only runs while at least one plugin widget is mounted. */
export const pluginRuntimeStatusStore = new PluginRuntimeStatusStore();
