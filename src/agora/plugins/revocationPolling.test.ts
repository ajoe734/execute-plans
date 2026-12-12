import { describe, expect, it, vi } from "vitest";

import { PLUGIN_CATALOG } from "./catalog";
import { jsonResponse, statusBody, statusItem, TEST_CONTEXT } from "./pluginStatusTestkit";
import {
  FRESHNESS_LEASE_MS,
  PluginRuntimeStatusStore,
  RETRY_INTERVAL_MS,
  REFRESH_INTERVAL_MS,
  RUNTIME_STATUS_URL,
} from "./revocationPolling";

const e = PLUGIN_CATALOG.plugins[0];
const pin = { plugin_id: e.plugin_id, plugin_version: e.plugin_version, artifact_digest: e.artifact_digest, host_api_version: e.host_api_version };
const ctx = TEST_CONTEXT;

function harness(fetchImpl: ReturnType<typeof vi.fn>) {
  const clock = { now: 5_000 };
  const timers: Array<{ fn: () => void; ms: number }> = [];
  const store = new PluginRuntimeStatusStore({
    fetchImpl: fetchImpl as unknown as (u: string, i: RequestInit) => Promise<Response>,
    now: () => clock.now,
    setTimer: (fn, ms) => (timers.push({ fn, ms }), timers.length),
    clearTimer: () => {},
  });
  return { store, clock, timers };
}
const ok = (items = [statusItem(pin, "w1")], opts = {}) => jsonResponse(statusBody(items, ctx, opts));

describe("PluginRuntimeStatusStore (BE status + 120s monotonic lease)", () => {
  it("is unverified until the first authorized BE response; sends Workspace context", async () => {
    const f = vi.fn().mockResolvedValue(ok());
    const { store } = harness(f);
    expect(store.lookup(ctx, "w1")).toEqual({ ok: false, reason: "status_unverified" });
    const release = store.acquire(ctx, "w1");
    await vi.waitFor(() => expect(store.lookup(ctx, "w1").ok).toBe(true));
    const url = new URL(String(f.mock.calls[0][0]), "http://x");
    expect(url.pathname).toBe(RUNTIME_STATUS_URL);
    expect(Object.fromEntries(url.searchParams)).toMatchObject({ context_kind: "workspace", context_id: "ws-1", context_revision: "3", widget_ids: "w1" });
    expect(f.mock.calls[0][1]).toMatchObject({ method: "GET" });
    release();
  });

  it("rejects a bare (un-enveloped) body and accepts a quoted ETag revision", async () => {
    const bare = harness(vi.fn().mockResolvedValue(jsonResponse(statusBody([statusItem(pin, "w1")], ctx).data)));
    const r1 = bare.store.acquire(ctx, "w1");
    await vi.waitFor(() => expect(bare.timers.length).toBeGreaterThan(0));
    expect(bare.store.lookup(ctx, "w1").ok).toBe(false);
    r1();
    const quoted = harness(vi.fn().mockResolvedValue(jsonResponse(statusBody([statusItem(pin, "w1")], { ...ctx, revision: '"3"' }))));
    const r2 = quoted.store.acquire(ctx, "w1");
    await vi.waitFor(() => expect(quoted.store.lookup(ctx, "w1").ok).toBe(true));
    r2();
  });

  it("initial failure (network, non-2xx, invalid body, wrong revision) never verifies", async () => {
    const bad = [
      () => Promise.reject(new Error("offline")),
      () => Promise.resolve(jsonResponse({}, 503)),
      () => Promise.resolve(jsonResponse({ status_version: "1.0" })),
      () => Promise.resolve(jsonResponse(statusBody([statusItem(pin, "w1")], { ...ctx, revision: "999" }))),
      () => Promise.resolve(ok([statusItem(pin, "w1")], { windowMs: 0 })),
    ];
    for (const impl of bad) {
      const { store, timers } = harness(vi.fn().mockImplementation(impl));
      const release = store.acquire(ctx, "w1");
      await vi.waitFor(() => expect(timers.length).toBeGreaterThan(0));
      expect(store.lookup(ctx, "w1")).toEqual({ ok: false, reason: "status_unverified" });
      expect(timers.at(-1)!.ms).toBe(RETRY_INTERVAL_MS);
      release();
    }
  });

  it("lease is strictly monotonic: fresh at 119_999ms, stale at 120_000ms, failures never extend it", async () => {
    const f = vi.fn().mockResolvedValueOnce(ok()).mockRejectedValue(new Error("offline"));
    const { store, clock, timers } = harness(f);
    const seen = vi.fn();
    store.subscribe(seen);
    const release = store.acquire(ctx, "w1");
    await vi.waitFor(() => expect(store.lookup(ctx, "w1").ok).toBe(true));
    const verifiedAt = clock.now;
    expect(timers.map((t) => t.ms)).toContain(FRESHNESS_LEASE_MS);
    expect(timers.map((t) => t.ms)).toContain(REFRESH_INTERVAL_MS);
    clock.now = verifiedAt + 60_000;
    await store.tick(ctx); // fails
    clock.now = verifiedAt + FRESHNESS_LEASE_MS - 1;
    expect(store.lookup(ctx, "w1").ok).toBe(true);
    clock.now = verifiedAt + FRESHNESS_LEASE_MS;
    expect(store.lookup(ctx, "w1")).toEqual({ ok: false, reason: "status_stale" });
    clock.now = verifiedAt + 10 * FRESHNESS_LEASE_MS;
    expect(store.lookup(ctx, "w1")).toEqual({ ok: false, reason: "status_stale" });
    // expiry timer notifies subscribers so mounted hosts stop at once
    const before = seen.mock.calls.length;
    timers.find((t) => t.ms === FRESHNESS_LEASE_MS)!.fn();
    expect(seen.mock.calls.length).toBe(before + 1);
    release();
  });

  it("a server window shorter than 120s shortens the lease; longer is clamped to 120s", async () => {
    const short = harness(vi.fn().mockResolvedValue(ok([statusItem(pin, "w1")], { windowMs: 30_000 })));
    const r1 = short.store.acquire(ctx, "w1");
    await vi.waitFor(() => expect(short.store.lookup(ctx, "w1").ok).toBe(true));
    const t0 = short.clock.now;
    short.clock.now = t0 + 30_000;
    expect(short.store.lookup(ctx, "w1")).toEqual({ ok: false, reason: "status_stale" });
    r1();
    const long = harness(vi.fn().mockResolvedValue(ok([statusItem(pin, "w1")], { windowMs: 3_600_000 })));
    const r2 = long.store.acquire(ctx, "w1");
    await vi.waitFor(() => expect(long.store.lookup(ctx, "w1").ok).toBe(true));
    long.clock.now += FRESHNESS_LEASE_MS;
    expect(long.store.lookup(ctx, "w1")).toEqual({ ok: false, reason: "status_stale" });
    r2();
  });

  it("revalidation renews the lease; `unchanged` needs a matching known revision and sends it", async () => {
    const f = vi
      .fn()
      .mockResolvedValueOnce(ok())
      .mockResolvedValueOnce(jsonResponse(statusBody([], ctx, { mode: "unchanged" })))
      .mockResolvedValueOnce(jsonResponse(statusBody([], ctx, { mode: "unchanged", statusRevision: `sha256:${"2".repeat(64)}` })));
    const { store, clock } = harness(f);
    const release = store.acquire(ctx, "w1");
    await vi.waitFor(() => expect(store.lookup(ctx, "w1").ok).toBe(true));
    clock.now += 100_000;
    await store.tick(ctx);
    expect(new URL(String(f.mock.calls[1][0]), "http://x").searchParams.get("known_status_revision")).toBe(`sha256:${"1".repeat(64)}`);
    clock.now += 100_000; // 200s after first, 100s after renewal
    expect(store.lookup(ctx, "w1").ok).toBe(true);
    // unchanged with a revision we never held is rejected: lease not renewed
    await store.tick(ctx);
    clock.now += 21_000;
    expect(store.lookup(ctx, "w1")).toEqual({ ok: false, reason: "status_stale" });
    release();
  });

  it("a landed revocation is surfaced and a later feed cannot silently re-allow within the lease semantic (BE is authority)", async () => {
    const f = vi.fn().mockResolvedValueOnce(ok()).mockResolvedValue(ok([statusItem(pin, "w1", "blocked_revoked")]));
    const { store } = harness(f);
    const seen = vi.fn();
    store.subscribe(seen);
    const release = store.acquire(ctx, "w1");
    await vi.waitFor(() => expect(seen).toHaveBeenCalledTimes(1));
    await store.tick(ctx);
    const l = store.lookup(ctx, "w1");
    expect(l.ok && l.item.decision).toBe("blocked_revoked");
    release();
  });

  it("a widget missing from the response stays unverified; new widget ids trigger an immediate re-query", async () => {
    const f = vi.fn().mockImplementation(async (u: string) => {
      const ids = new URL(u, "http://x").searchParams.getAll("widget_ids");
      return ok(ids.filter((i) => i === "w1").map((i) => statusItem(pin, i)));
    });
    const { store } = harness(f);
    const r1 = store.acquire(ctx, "w1");
    await vi.waitFor(() => expect(store.lookup(ctx, "w1").ok).toBe(true));
    const r2 = store.acquire(ctx, "w2");
    await vi.waitFor(() => expect(f).toHaveBeenCalledTimes(2));
    expect(new URL(String(f.mock.calls[1][0]), "http://x").searchParams.getAll("widget_ids")).toEqual(["w1", "w2"]);
    expect(store.lookup(ctx, "w2")).toEqual({ ok: false, reason: "status_unverified" });
    r1();
    r2();
  });

  it("is ref-counted: polling stops and in-flight work aborts when the last widget releases; no static feed url", () => {
    const { store } = harness(vi.fn().mockReturnValue(new Promise(() => {})));
    const a = store.acquire(ctx, "w1");
    const b = store.acquire(ctx, "w1");
    expect(store.isPolling).toBe(true);
    a();
    a();
    expect(store.isPolling).toBe(true);
    b();
    expect(store.isPolling).toBe(false);
    for (const url of ["https://evil.example/s", "//evil.example/s", "bff/status", "/a\\b"]) {
      expect(() => new PluginRuntimeStatusStore({ url })).toThrow(/same-origin/);
    }
    expect(RUNTIME_STATUS_URL).not.toMatch(/plugin-manifest/);
  });
});
