import { describe, expect, it, vi } from "vitest";

import { WidgetDataResolver, type WidgetDataQuery, type WidgetDataScope } from "./WidgetDataResolver";

const scope: WidgetDataScope = { tenantId: "t1", entitlementKey: "e1", registryVersion: "widget_registry.v2" };
const req = { widgetId: "w1", widgetType: "candidate_ranking_table", dataSource: "ds" };

describe("WidgetDataResolver", () => {
  it("passes through rows verbatim with no fabricated defaults", async () => {
    const q: WidgetDataQuery = vi.fn(async () => ({ status: "ok" as const, rows: [{ candidate_id: "c1" }] }));
    const r = new WidgetDataResolver(q);
    const out = await r.resolve(scope, req);
    expect(out).toMatchObject({ state: "ok", rows: [{ candidate_id: "c1" }] });
    expect(JSON.stringify(out)).not.toMatch(/cand_default|pos_default|0\.85/);
  });

  it("isolates cache by tenant, entitlement and registry version", async () => {
    const r = new WidgetDataResolver(async () => ({ status: "ok" as const, rows: [{ a: 1 }] }));
    await r.resolve(scope, req);
    expect(r.peek(scope, req)).toBeDefined();
    expect(r.peek({ ...scope, tenantId: "t2" }, req)).toBeUndefined();
    expect(r.peek({ ...scope, entitlementKey: "e2" }, req)).toBeUndefined();
    expect(r.peek({ ...scope, registryVersion: "widget_registry.v1" }, req)).toBeUndefined();
  });

  it("clears the whole cache on denied", async () => {
    let status: "ok" | "denied" = "ok";
    const r = new WidgetDataResolver(async () => ({ status, rows: [{ a: 1 }] }));
    await r.resolve(scope, req);
    await r.resolve(scope, { ...req, widgetId: "w2" });
    status = "denied";
    const out = await r.resolve(scope, req);
    expect(out).toMatchObject({ state: "denied", rows: [] });
    expect(r.peek(scope, { ...req, widgetId: "w2" })).toBeUndefined();
  });

  it("rejects on abort and does not cache", async () => {
    const c = new AbortController();
    const q: WidgetDataQuery = (_r, o) =>
      new Promise((_res, rej) => o.signal?.addEventListener("abort", () => rej(new DOMException("x", "AbortError"))));
    const r = new WidgetDataResolver(q);
    const p = r.resolve(scope, req, c.signal);
    c.abort();
    await expect(p).rejects.toMatchObject({ name: "AbortError" });
    expect(r.peek(scope, req)).toBeUndefined();
  });

  it("maps transport failure to unavailable with empty rows", async () => {
    const r = new WidgetDataResolver(async () => { throw new Error("boom"); });
    expect(await r.resolve(scope, req)).toMatchObject({ state: "unavailable", rows: [] });
  });

  it("surfaces empty and stale explicitly", async () => {
    const r = new WidgetDataResolver(async () => ({ status: "stale" as const, rows: [], as_of: "2026-12-07T00:00:00Z" }));
    expect(await r.resolve(scope, req)).toMatchObject({ state: "stale", asOf: "2026-12-07T00:00:00Z" });
  });
});
