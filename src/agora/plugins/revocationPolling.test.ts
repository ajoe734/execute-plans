import { describe, expect, it, vi } from "vitest";

import { PLUGIN_CATALOG } from "./catalog";
import { MAX_BACKOFF_MS, PluginRevocationStore } from "./revocationPolling";

const key = `${PLUGIN_CATALOG.plugins[0].plugin_id}@${PLUGIN_CATALOG.plugins[0].plugin_version}`;

function feed(body: unknown, etag = '"v1"', status = 200) {
  return new Response(status === 304 ? null : JSON.stringify(body), { status, headers: { ETag: etag } });
}

function harness(fetchImpl: ReturnType<typeof vi.fn>) {
  const timers: Array<{ fn: () => void; ms: number }> = [];
  const store = new PluginRevocationStore({
    fetchImpl: fetchImpl as unknown as typeof fetch,
    intervalMs: 1000,
    setTimer: (fn, ms) => (timers.push({ fn, ms }), timers.length),
    clearTimer: () => {},
  });
  return { store, timers };
}

describe("PluginRevocationStore", () => {
  it("sends If-None-Match after the first 200 and treats 304 as no change", async () => {
    const f = vi.fn().mockResolvedValueOnce(feed({ revoked: [] })).mockResolvedValueOnce(feed(null, '"v1"', 304));
    const { store, timers } = harness(f);
    const release = store.acquire();
    await vi.waitFor(() => expect(timers.length).toBe(1));
    await store.tick();
    expect(f).toHaveBeenCalledTimes(2);
    expect(f.mock.calls[1][1].headers["If-None-Match"]).toBe('"v1"');
    expect(store.getCatalog()).toBe(PLUGIN_CATALOG);
    release();
  });

  it("a landed revocation downgrades the catalog, notifies, and is never undone by a later feed", async () => {
    const f = vi.fn().mockResolvedValueOnce(feed({ revoked: [key] }, '"v2"')).mockResolvedValue(feed({ revoked: [] }, '"v3"'));
    const { store } = harness(f);
    const seen = vi.fn();
    store.subscribe(seen);
    const release = store.acquire();
    await vi.waitFor(() => expect(seen).toHaveBeenCalledTimes(1));
    expect(store.getCatalog().plugins[0].status).toBe("revoked");
    await vi.waitFor(() => expect(f).toHaveBeenCalledTimes(1));
    await new Promise((r) => setTimeout(r, 0));
    await store.tick();
    expect(store.getCatalog().plugins[0].status).toBe("revoked");
    // never re-activates, never touches other entries
    expect(store.getCatalog().plugins[1].status).toBe("active");
    release();
  });

  it("is fail-static and backs off (capped) on errors / invalid feeds", async () => {
    const f = vi.fn().mockRejectedValue(new Error("net"));
    const { store, timers } = harness(f);
    const release = store.acquire();
    await vi.waitFor(() => expect(timers.length).toBe(1));
    expect(timers[0].ms).toBe(2000);
    for (let i = 0; i < 20; i++) {
      const t = timers.at(-1)!;
      t.fn();
      await vi.waitFor(() => expect(timers.length).toBeGreaterThan(i + 1));
    }
    expect(Math.max(...timers.map((t) => t.ms))).toBe(MAX_BACKOFF_MS);
    expect(store.getCatalog()).toBe(PLUGIN_CATALOG);
    release();

    const bad = vi.fn().mockResolvedValue(feed({ revoked: [1, { x: 1 }] }));
    const h2 = harness(bad);
    const r2 = h2.store.acquire();
    await vi.waitFor(() => expect(h2.timers.length).toBe(1));
    expect(h2.store.getCatalog()).toBe(PLUGIN_CATALOG);
    r2();
  });

  it("keeps one request in flight, and stops/aborts when the last holder releases", async () => {
    let signal: AbortSignal | undefined;
    const f = vi.fn().mockImplementation((_u: string, init: RequestInit) => {
      signal = init.signal as AbortSignal;
      return new Promise(() => {});
    });
    const { store, timers } = harness(f);
    const a = store.acquire();
    const b = store.acquire();
    await store.tick();
    expect(f).toHaveBeenCalledTimes(1);
    a();
    expect(store.isPolling).toBe(true);
    b();
    expect(store.isPolling).toBe(false);
    expect(signal?.aborted).toBe(true);
    await store.tick();
    expect(f).toHaveBeenCalledTimes(1);
    expect(timers.length).toBe(0);
  });
});
