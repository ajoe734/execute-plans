import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import i18n from "@/i18n";
import { PLUGIN_CATALOG } from "./catalog";
import PluginWidgetHost from "./PluginWidgetHost";
import { pluginBlockCopy } from "@/agora/i18n";
import type { PluginBlockReason } from "./hostApi";
import { allowLookup, fakeStatusSource, jsonResponse, statusBody, statusItem, TEST_CONTEXT } from "./pluginStatusTestkit";
import { PluginRuntimeStatusStore } from "./revocationPolling";

const hookArgs = vi.hoisted(() => ({ calls: [] as any[] }));
vi.mock("@/agora/widgets/useWidgetData", () => ({
  useWidgetData: (opts: unknown) => {
    hookArgs.calls.push(opts);
    return { state: "ok", rows: [{ stage: "a", count: 2 }] };
  },
}));

const e = PLUGIN_CATALOG.plugins[1];
const pin = { plugin_id: e.plugin_id, plugin_version: e.plugin_version, artifact_digest: e.artifact_digest, host_api_version: e.host_api_version };

afterEach(async () => {
  cleanup();
  await i18n.changeLanguage("en");
});

const fake = fakeStatusSource(allowLookup(pin, "w1"));
const wiring = { widgetId: "w1", runtimeContext: TEST_CONTEXT, statusSource: fake };

describe("PluginWidgetHost wiring", () => {
  it("forwards strategyId/cutoff/params/dataSource to the resolver hook", async () => {
    render(
      <PluginWidgetHost {...wiring} widgetType="candidate_funnel" pin={pin} registryVersion="widget_registry.v2" strategyId="s1" cutoff="2026-12-01" params={{ window: "20d" }} dataSource="candidates" />,
    );
    await waitFor(() => expect(document.querySelector("[data-stage='a']")).not.toBeNull());
    expect(hookArgs.calls.at(-1)).toMatchObject({ strategyId: "s1", cutoff: "2026-12-01", params: { window: "20d" }, dataSource: "candidates" });
  });

  /** Real store over a fake BE and a fake monotonic clock; timers are captured, never real. */
  function newStore(fetchImpl: ReturnType<typeof vi.fn>) {
    const clock = { now: 1_000 };
    const timers: Array<{ fn: () => void; ms: number; at: number }> = [];
    const store = new PluginRuntimeStatusStore({
      fetchImpl: fetchImpl as unknown as (u: string, i: RequestInit) => Promise<Response>,
      now: () => clock.now,
      setTimer: (fn, ms) => (timers.push({ fn, ms, at: clock.now }), timers.length),
      clearTimer: () => {},
    });
    return { store, clock, timers };
  }
  const allow = () => jsonResponse(statusBody([statusItem(pin, "w1")]));

  it("a BE status revocation unmounts the running plugin and shows zh-TW copy", async () => {
    await i18n.changeLanguage("zh-TW");
    const f = vi.fn().mockResolvedValueOnce(allow()).mockResolvedValue(jsonResponse(statusBody([statusItem(pin, "w1", "blocked_revoked")])));
    const { store } = newStore(f);
    render(<PluginWidgetHost widgetType="candidate_funnel" pin={pin} registryVersion="widget_registry.v2" widgetId="w1" runtimeContext={TEST_CONTEXT} statusSource={store} />);
    await waitFor(() => expect(document.querySelector("[data-stage='a']")).not.toBeNull());
    expect(store.isPolling).toBe(true);
    expect(store.listenerCount).toBe(1);
    expect(String(f.mock.calls[0][0])).toContain("/bff/agora/widget-runtime/status?context_kind=workspace&context_id=ws-1&context_revision=3&widget_ids=w1");
    await store.tick(TEST_CONTEXT); // second poll lands the revocation
    await waitFor(() => expect(screen.getByTestId("plugin-widget-blocked").getAttribute("data-reason")).toBe("revoked"));
    expect(screen.getByTestId("plugin-widget-blocked").textContent).toBe("此元件擴充已被撤回，無法顯示。");
    expect(document.querySelector("[data-stage]")).toBeNull();
  });

  it("initial status failure never mounts; the 120s lease expiry stops a mounted plugin immediately", async () => {
    const down = newStore(vi.fn().mockRejectedValue(new Error("offline")));
    const r = render(<PluginWidgetHost widgetType="candidate_funnel" pin={pin} registryVersion="widget_registry.v2" widgetId="w1" runtimeContext={TEST_CONTEXT} statusSource={down.store} />);
    expect((await screen.findByTestId("plugin-widget-blocked")).getAttribute("data-reason")).toBe("status_unverified");
    expect(document.querySelector("[data-stage]")).toBeNull();
    r.unmount();

    const f = vi.fn().mockResolvedValueOnce(allow()).mockRejectedValue(new Error("offline"));
    const { store, clock, timers } = newStore(f);
    render(<PluginWidgetHost widgetType="candidate_funnel" pin={pin} registryVersion="widget_registry.v2" widgetId="w1" runtimeContext={TEST_CONTEXT} statusSource={store} />);
    await waitFor(() => expect(document.querySelector("[data-stage='a']")).not.toBeNull());
    // later polls fail: the lease is never extended
    clock.now += 60_000;
    await store.tick(TEST_CONTEXT);
    expect(document.querySelector("[data-stage='a']")).not.toBeNull();
    clock.now += 59_999; // 119_999ms since the verified status was requested: still fresh
    expect(store.lookup(TEST_CONTEXT, "w1").ok).toBe(true);
    clock.now += 1; // 120_000ms
    expect(store.lookup(TEST_CONTEXT, "w1")).toEqual({ ok: false, reason: "status_stale" });
    // the store's own expiry timer (armed at the 120s lease) fires -> host blocks with no further input
    const expiry = timers.find((t) => t.ms === 120_000);
    expect(expiry).toBeTruthy();
    expiry!.fn();
    await waitFor(() => expect(screen.getByTestId("plugin-widget-blocked").getAttribute("data-reason")).toBe("status_stale"));
    expect(document.querySelector("[data-stage]")).toBeNull();
  });

  it("leaks no listeners, observers, store subscriptions or DOM across 10x mount/unmount", async () => {
    const add = vi.spyOn(EventTarget.prototype, "addEventListener");
    const remove = vi.spyOn(EventTarget.prototype, "removeEventListener");
    const live = { observers: 0, observed: 0, disconnected: 0 };
    const Original = globalThis.ResizeObserver;
    globalThis.ResizeObserver = class {
      constructor() {
        live.observers++;
      }
      observe() {
        live.observed++;
      }
      unobserve() {}
      disconnect() {
        live.disconnected++;
      }
    } as unknown as typeof ResizeObserver;
    const { store } = newStore(vi.fn().mockImplementation(async () => allow()));
    for (let i = 0; i < 10; i++) {
      const { unmount, container } = render(<PluginWidgetHost widgetType="candidate_funnel" pin={pin} registryVersion="widget_registry.v2" widgetId="w1" runtimeContext={TEST_CONTEXT} statusSource={store} />);
      await waitFor(() => expect(document.querySelector("[data-stage='a']")).not.toBeNull());
      expect(store.isPolling).toBe(true);
      expect(store.listenerCount).toBe(1);
      unmount();
      expect(store.listenerCount).toBe(0);
      expect(store.isPolling).toBe(false);
      expect(container.querySelector("[data-stage]")).toBeNull();
    }
    // Count only the plugin's own click listeners (React's delegated root listeners are not plugin-owned).
    const clicks = (spy: typeof add) =>
      spy.mock.calls.filter((c, i) => c[0] === "click" && (spy.mock.contexts[i] as HTMLElement)?.dataset?.plugin).length;
    expect(clicks(add)).toBeGreaterThan(0);
    expect(clicks(remove)).toBe(clicks(add));
    expect(live.observed).toBe(10);
    expect(live.disconnected).toBe(live.observed);
    globalThis.ResizeObserver = Original;
    add.mockRestore();
    remove.mockRestore();
  });

  it("has product-safe zh-TW copy for all 11 PluginBlockReason states", () => {
    const reasons: Record<PluginBlockReason, true> = {
      unpinned: true, missing: true, incompatible: true, digest_mismatch: true, disabled: true, revoked: true, denied: true, load_failed: true, runtime_error: true, status_unverified: true, status_stale: true,
    };
    const seen = new Set<string>();
    for (const reason of Object.keys(reasons) as PluginBlockReason[]) {
      const zh = pluginBlockCopy("zh-TW", reason);
      expect(zh, reason).toMatch(/[\u4e00-\u9fff]/);
      expect(zh, reason).not.toContain(reason);
      expect(zh, reason).not.toBe(pluginBlockCopy("en", reason));
      seen.add(zh);
    }
    expect(seen.size).toBe(11);
  });

  it("renders zh-TW product copy for blocked states without raw reason codes", async () => {
    await i18n.changeLanguage("zh-TW");
    const base = { widgetType: "candidate_funnel", registryVersion: "widget_registry.v2" };
    const { rerender } = render(<PluginWidgetHost {...base} {...wiring} pin={null} />);
    expect((await screen.findByTestId("plugin-widget-blocked")).textContent).toBe("此元件尚未綁定已審核版本。");
    const mutate = (status: "revoked" | "disabled") => () => ({ ...PLUGIN_CATALOG, plugins: PLUGIN_CATALOG.plugins.map((p) => ({ ...p, status })) });
    rerender(<PluginWidgetHost {...base} {...wiring} pin={pin} getCatalog={mutate("revoked")} />);
    await waitFor(() => expect(screen.getByTestId("plugin-widget-blocked").textContent).toBe("此元件擴充已被撤回，無法顯示。"));
    rerender(<PluginWidgetHost {...base} {...wiring} pin={{ ...pin, artifact_digest: `sha256:${"0".repeat(64)}` }} />);
    await waitFor(() => expect(screen.getByTestId("plugin-widget-blocked").textContent).toBe("此元件擴充未通過完整性檢查，未載入。"));
    rerender(<PluginWidgetHost {...base} {...wiring} pin={pin} getCatalog={mutate("disabled")} />);
    await waitFor(() => expect(screen.getByTestId("plugin-widget-blocked").textContent).toBe("此元件擴充已停用。"));
    rerender(<PluginWidgetHost {...base} {...wiring} pin={{ ...pin, plugin_id: "no.such.plugin" }} />);
    await waitFor(() => expect(screen.getByTestId("plugin-widget-blocked").getAttribute("data-reason")).toBe("missing"));
    expect(screen.getByTestId("plugin-widget-blocked").textContent).toBe("尚未安裝此元件擴充。");
  });

  it("executes under a CSP-equivalent: no eval / Function / inline-handler / inline-script", async () => {
    // jsdom cannot enforce a CSP header; emulate script-src without 'unsafe-eval' by making dynamic code throw.
    const blocked = () => {
      throw new EvalError("CSP: unsafe-eval blocked");
    };
    const evalSpy = vi.spyOn(globalThis, "eval").mockImplementation(blocked);
    const RealFunction = globalThis.Function;
    const calls: unknown[] = [];
    const Guard = new Proxy(RealFunction, {
      construct(_t, args) {
        calls.push(args);
        return blocked();
      },
      apply(_t, _this, args) {
        calls.push(args);
        return blocked();
      },
    });
    const timeoutSpy = vi.spyOn(globalThis, "setTimeout");
    const scriptsBefore = document.querySelectorAll("script").length;
    globalThis.Function = Guard as unknown as FunctionConstructor;
    try {
      render(<PluginWidgetHost widgetType="candidate_funnel" pin={pin} registryVersion="widget_registry.v2" {...wiring} />);
      await waitFor(() => expect(document.querySelector("[data-stage='a']")).not.toBeNull());
    } finally {
      globalThis.Function = RealFunction;
    }
    expect(screen.getByTestId("plugin-widget-host").getAttribute("data-plugin-state")).toBe("ready");
    expect(calls).toEqual([]);
    expect(document.querySelectorAll("script").length).toBe(scriptsBefore);
    // No inline event-handler attributes (CSP script-src-attr) and no javascript: URLs anywhere in the plugin DOM.
    const offenders: string[] = [];
    document.querySelectorAll("[data-testid='plugin-widget-host'] *").forEach((el) => {
      for (const a of Array.from(el.attributes)) {
        if (/^on/i.test(a.name) || /^\s*javascript:/i.test(a.value)) offenders.push(`${el.tagName}.${a.name}`);
      }
    });
    expect(offenders).toEqual([]);
    // No string-argument timers (an implicit eval).
    expect(timeoutSpy.mock.calls.filter((c) => typeof c[0] === "string")).toEqual([]);
    evalSpy.mockRestore();
    timeoutSpy.mockRestore();
  });
});
