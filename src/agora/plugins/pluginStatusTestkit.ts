/** Test-only helpers for BE runtime status doubles (never imported by product code). */
import type { PluginStatusLookup, PluginStatusSource, PluginRuntimeStatusItem, RuntimeStatusContext } from "./revocationPolling";

export interface PinLike {
  plugin_id: string;
  plugin_version: string;
  artifact_digest: string;
  host_api_version: string;
}

export function statusItem(
  pin: PinLike,
  widgetId: string,
  decision: PluginRuntimeStatusItem["decision"] = "allow",
): PluginRuntimeStatusItem {
  return {
    widget_id: widgetId,
    plugin_id: pin.plugin_id,
    plugin_version: pin.plugin_version,
    artifact_digest: pin.artifact_digest,
    host_api_version: pin.host_api_version,
    decision,
    reason_code: decision === "blocked_revoked" ? "PLUGIN_RELEASE_REVOKED" : null,
  };
}

export const allowLookup = (pin: PinLike, widgetId = "w1"): PluginStatusLookup => ({
  ok: true,
  item: statusItem(pin, widgetId),
});

/** Mutable PluginStatusSource: tests set `.current` and call `.emit()` like a landed BE response. */
export function fakeStatusSource(initial: PluginStatusLookup) {
  const listeners = new Set<() => void>();
  const api = {
    current: initial,
    acquired: [] as Array<{ ctx: RuntimeStatusContext; widgetId: string }>,
    released: 0,
    emit: () => listeners.forEach((f) => f()),
    lookup: () => api.current,
    subscribe: (fn: () => void) => (listeners.add(fn), () => listeners.delete(fn)),
    acquire: (ctx: RuntimeStatusContext, widgetId: string) => {
      api.acquired.push({ ctx, widgetId });
      return () => void api.released++;
    },
  } satisfies PluginStatusSource & Record<string, unknown>;
  return api;
}

export const TEST_CONTEXT: RuntimeStatusContext = { kind: "workspace", id: "ws-1", revision: "3" };

/** A BE `PluginRuntimeStatusResponseV1` body; `windowMs` is valid_until - checked_at. */
export function statusBody(
  items: PluginRuntimeStatusItem[],
  ctx: RuntimeStatusContext = TEST_CONTEXT,
  opts: { windowMs?: number; mode?: "full" | "unchanged"; statusRevision?: string } = {},
) {
  const checked = Date.parse("2026-12-09T00:00:00Z");
  const mode = opts.mode ?? "full";
  const data = {
    status_version: "1.0",
    mode,
    context_revision: ctx.revision,
    request_hash: `sha256:${"a".repeat(64)}`,
    status_revision: opts.statusRevision ?? `sha256:${"1".repeat(64)}`,
    checked_at: new Date(checked).toISOString(),
    valid_until: new Date(checked + (opts.windowMs ?? 120_000)).toISOString(),
    ...(mode === "full" ? { items } : {}),
  };
  return { data, meta: { request_id: "req-test" } };
}

export const jsonResponse = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
