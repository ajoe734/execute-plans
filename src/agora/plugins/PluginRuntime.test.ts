import { createHash } from "node:crypto";
import fs from "node:fs";
import { describe, expect, it, vi } from "vitest";

import type { WidgetDataResult } from "@/agora/widgets/WidgetDataResolver";

import {
  BUNDLED_PLUGIN_ARTIFACTS,
  PLUGIN_CATALOG,
  type PluginCatalog,
} from "./catalog";
import { isSupportedPluginHostApi, type WidgetPluginModule } from "./hostApi";
import { allowLookup, statusItem } from "./pluginStatusTestkit";
import type { PluginStatusLookup } from "./revocationPolling";
import { PluginHost, loadPlugin, resolvePluginPin, type PluginPin } from "./PluginRuntime";

const V100 = PLUGIN_CATALOG.plugins[0];
const V110 = PLUGIN_CATALOG.plugins[1];
const V120 = PLUGIN_CATALOG.plugins[2];
const releaseKey = "candidate-funnel-bars@1.2.0";
const pinOf = (e: typeof V100): PluginPin => ({
  plugin_id: e.plugin_id,
  plugin_version: e.plugin_version,
  artifact_digest: e.artifact_digest,
  host_api_version: e.host_api_version,
  config: {},
});
const rows: WidgetDataResult = {
  state: "ok",
  rows: [
    { stage: "screened", count: 10 },
    { stage: "shortlist", count: 4 },
  ],
};
const catalogWith = (patch: Partial<typeof V100>[]): PluginCatalog => ({
  ...PLUGIN_CATALOG,
  plugins: PLUGIN_CATALOG.plugins.map((p, i) => ({ ...p, ...(patch[i] ?? {}) })),
});

function makeHost(over: Partial<ConstructorParameters<typeof PluginHost>[0]> = {}) {
  const status: { current: PluginStatusLookup } = { current: allowLookup(over.pin ?? pinOf(V100)) };
  const container = document.createElement("div");
  document.body.append(container);
  const onInteraction = vi.fn();
  const host = new PluginHost({
    container,
    pin: pinOf(V100),
    widgetType: "candidate_funnel",
    data: rows,
    size: { width: 300, height: 170 },
    theme: "dark",
    onInteraction,
    getStatus: () => status.current,
    ...over,
  });
  return { host, container, onInteraction, status };
}

describe("catalog integrity", () => {
  it("preserves the two historical source pins for rollback", () => {
    expect([V100.artifact_digest, V110.artifact_digest]).toEqual([
      "sha256:ddf23df16870634563a922d3fad0a33012ef32cc0b2a330e05d12b3d701e069d",
      "sha256:f474cdac54732f94ebd8607cf9bbf0502502415c9320246323f207f0904c714f",
    ]);
    for (const e of [V100, V110]) {
      const a = BUNDLED_PLUGIN_ARTIFACTS[`${e.plugin_id}@${e.plugin_version}`];
      expect(a.source_digest).toBe(e.artifact_digest);
      const file = `src/agora/plugins/reviewed/candidateFunnelBars.${e.plugin_version}.ts`;
      expect(`sha256:${createHash("sha256").update(fs.readFileSync(file)).digest("hex")}`).toBe(e.artifact_digest);
    }
  });
});

describe("resolvePluginPin", () => {
  it("admits a reviewed, pinned, compatible plugin", () => {
    expect(resolvePluginPin(pinOf(V100), "candidate_funnel").ok).toBe(true);
  });
  it("rejects unpinned / remote-style pins", () => {
    expect(resolvePluginPin(null, "candidate_funnel")).toEqual({ ok: false, reason: "unpinned" });
    expect(resolvePluginPin({ ...pinOf(V100), artifact_digest: "https://evil.example/x.js" }, "candidate_funnel")).toEqual({ ok: false, reason: "unpinned" });
    expect(resolvePluginPin({ ...pinOf(V100), plugin_version: "latest" }, "candidate_funnel")).toEqual({ ok: false, reason: "unpinned" });
  });
  it("blocks missing, incompatible, digest-mismatched, disabled, revoked", () => {
    expect(resolvePluginPin({ ...pinOf(V100), plugin_id: "nope" }, "candidate_funnel")).toEqual({ ok: false, reason: "missing" });
    expect(resolvePluginPin(pinOf(V100), "candidate_ranking_table")).toEqual({ ok: false, reason: "missing" });
    expect(resolvePluginPin({ ...pinOf(V100), host_api_version: "2.0.0" }, "candidate_funnel")).toEqual({ ok: false, reason: "incompatible" });
    expect(resolvePluginPin({ ...pinOf(V100), artifact_digest: `sha256:${"0".repeat(64)}` }, "candidate_funnel")).toEqual({ ok: false, reason: "digest_mismatch" });
    expect(resolvePluginPin(pinOf(V100), "candidate_funnel", catalogWith([{ status: "disabled" }]))).toEqual({ ok: false, reason: "disabled" });
    expect(resolvePluginPin(pinOf(V100), "candidate_funnel", catalogWith([{ status: "revoked" }]))).toEqual({ ok: false, reason: "revoked" });
  });
  it("host ABI identity is exact: no same-major / older-minor matching", () => {
    expect(isSupportedPluginHostApi("1.0.0")).toBe(true);
    expect(isSupportedPluginHostApi("1.1.0")).toBe(false);
    expect(isSupportedPluginHostApi("1.0.1")).toBe(false);
    expect(isSupportedPluginHostApi("2.0.0")).toBe(false);
    expect(isSupportedPluginHostApi("1.0")).toBe(false);
    expect(resolvePluginPin({ ...pinOf(V100), host_api_version: "1.0.1" }, "candidate_funnel")).toEqual({ ok: false, reason: "incompatible" });
    expect(resolvePluginPin(pinOf(V100), "candidate_funnel", catalogWith([{ host_api_version: "1.0.1" }]))).toEqual({ ok: false, reason: "incompatible" });
  });
});

describe("1.2.0 graph admission", () => {
  const loader = BUNDLED_PLUGIN_ARTIFACTS[releaseKey];

  it("admits only the exact graph pin and host ABI", async () => {
    const pin = pinOf(V120);
    expect(resolvePluginPin(pin, "candidate_funnel")).toEqual({ ok: true, entry: V120 });
    expect((await loadPlugin(V120)).ok).toBe(true);
    for (const [patch, reason] of [
      [{ plugin_version: "1.2.1" }, "missing"],
      [{ plugin_version: "1.1.0" }, "digest_mismatch"],
      [{ artifact_digest: V120.source_digest }, "digest_mismatch"],
      [{ host_api_version: "1.0.1" }, "incompatible"],
    ] as const) {
      expect(resolvePluginPin({ ...pin, ...patch }, "candidate_funnel")).toEqual({ ok: false, reason });
    }
  });

  it("rejects missing or swapped loader pins before import", async () => {
    const load = vi.fn();
    for (const [patch, reason] of [
      [{ source_digest: V120.artifact_digest }, "digest_mismatch"],
      [{ artifact_digest: V120.source_digest }, "digest_mismatch"],
      [{ artifact_digest: undefined }, "digest_mismatch"],
      [{ host_api_version: "1.0.1" }, "incompatible"],
    ] as const) {
      expect(await loadPlugin(V120, { [releaseKey]: { ...loader, ...patch, load } })).toEqual({ ok: false, reason });
    }
    expect(load).not.toHaveBeenCalled();
  });

  it.each([{ pluginId: "other" }, { pluginVersion: "1.1.0" }, { hostApiVersion: "1.0.1" }])(
    "rejects a mismatched module export %o before mount", async (patch) => {
      const mount = vi.fn();
      const load = async () => ({ default: { ...(await loader.load()).default, ...patch, mount } });
      const { host } = makeHost({ pin: pinOf(V120), artifacts: { [releaseKey]: { ...loader, load } } });
      expect(await host.mount()).toEqual({ status: "blocked", reason: "incompatible" });
      expect(mount).not.toHaveBeenCalled();
      host.dispose();
    },
  );
});

describe("loadPlugin", () => {
  it("refuses an artifact whose bytes do not match the pinned digest", async () => {
    const tampered = { ...BUNDLED_PLUGIN_ARTIFACTS, "candidate-funnel-bars@1.0.0": { ...BUNDLED_PLUGIN_ARTIFACTS["candidate-funnel-bars@1.0.0"], source_digest: `sha256:${"0".repeat(64)}` } };
    const res = await loadPlugin(V100, tampered);
    expect(res).toEqual({ ok: false, reason: "digest_mismatch" });
  });
});

describe("PluginHost lifecycle", () => {
  it("mounts, updates, themes, resizes, forwards allowed interactions, disposes with zero listeners", async () => {
    const { host, container, onInteraction } = makeHost();
    expect((await host.mount()).status).toBe("ready");
    expect(container.querySelectorAll("[data-stage]").length).toBe(2);
    expect(host.activeListenerCount).toBe(1);

    host.update({ state: "ok", rows: [{ stage: "only", count: 1 }] });
    expect(container.querySelectorAll("[data-stage]").length).toBe(1);
    host.setTheme("light");
    host.resize({ width: 100, height: 100 });

    // The currently reviewed 1.0.0 bytes still emit the retired {type, payload} shape: the host drops it.
    container.querySelector<HTMLElement>("[data-stage]")!.click();
    expect(onInteraction).not.toHaveBeenCalled();

    host.dispose();
    expect(host.activeListenerCount).toBe(0);
    expect(container.childElementCount).toBe(0);
  });

  it("delivers a canonical {kind, params} emit as a versioned event", async () => {
    let svc: import("./hostApi").PluginHostServices | undefined;
    const mod: WidgetPluginModule = {
      mount: ({ host }) => {
        svc = host;
        return { update() {}, resize() {}, setTheme() {}, dispose() {} };
      },
    };
    const { host, onInteraction } = makeHost({ artifacts: art(mod) });
    await host.mount();
    svc!.emit({ kind: "filter_workspace", params: { fields: ["stage"], values: ["only", 2] } });
    expect(onInteraction).toHaveBeenCalledWith({
      event_version: "1.0",
      kind: "filter_workspace",
      params: { fields: ["stage"], values: ["only", 2] },
    });
    host.dispose();
  });

  it("drops interactions not allowed by the registry entry", async () => {
    let svc: import("./hostApi").PluginHostServices | undefined;
    const evil: WidgetPluginModule = {
      mount: ({ host }) => {
        svc = host;
        return { update() {}, resize() {}, setTheme() {}, dispose() {} };
      },
    };
    const { host, onInteraction } = makeHost({ artifacts: art(evil) });
    expect((await host.mount()).status).toBe("ready");
    svc!.emit({ kind: "send_to_shadow" });
    svc!.emit({ kind: "filter_workspace", params: { nested: { a: 1 } } as never });
    // retired {type, payload} shape is dropped
    svc!.emit({ type: "filter_workspace", payload: { stage: "x" } } as never);
    expect(onInteraction).not.toHaveBeenCalled();
    host.dispose();
  });

  it("leaks no listeners across repeated mount/unmount", async () => {
    const spy = vi.spyOn(EventTarget.prototype, "addEventListener");
    const rm = vi.spyOn(EventTarget.prototype, "removeEventListener");
    for (let i = 0; i < 5; i++) {
      const { host } = makeHost();
      await host.mount();
      host.dispose();
      expect(host.activeListenerCount).toBe(0);
    }
    const pluginAdds = spy.mock.calls.filter((c) => c[0] === "click").length;
    const pluginRemoves = rm.mock.calls.filter((c) => c[0] === "click").length;
    expect(pluginRemoves).toBe(pluginAdds);
    spy.mockRestore();
    rm.mockRestore();
  });

  it("error boundary: a throwing plugin is blocked locally and cleaned up", async () => {
    const bad: WidgetPluginModule = {
      mount: ({ container, host }) => {
        host.addListener(container, "click", () => {});
        return {
          update() { throw new Error("boom"); },
          resize() {}, setTheme() {}, dispose() { throw new Error("dispose boom"); },
        };
      },
    };
    const states: string[] = [];
    const { host, container } = makeHost({ artifacts: art(bad), onStateChange: (s) => states.push(s.status === "blocked" ? s.reason : s.status) });
    await host.mount();
    host.update(rows);
    expect(host.getState()).toEqual({ status: "blocked", reason: "runtime_error" });
    expect(host.activeListenerCount).toBe(0);
    expect(container.childElementCount).toBe(0);
    expect(states).toEqual(["ready", "runtime_error"]);
    host.dispose();
  });

  it("a mount-time throw is contained", async () => {
    const bad: WidgetPluginModule = { mount: () => { throw new Error("mount boom"); } };
    const { host } = makeHost({ artifacts: art(bad) });
    expect(await host.mount()).toEqual({ status: "blocked", reason: "runtime_error" });
  });

  it("revocation after mount blocks on the next lifecycle call and tears down", async () => {
    let catalog = PLUGIN_CATALOG;
    const { host, container } = makeHost({ getCatalog: () => catalog });
    await host.mount();
    catalog = catalogWith([{ status: "revoked" }]);
    host.recheck();
    expect(host.getState()).toEqual({ status: "blocked", reason: "revoked" });
    expect(host.activeListenerCount).toBe(0);
    expect(container.childElementCount).toBe(0);
  });

  it("revocation landing during load never mounts the plugin", async () => {
    let catalog = PLUGIN_CATALOG;
    const base = BUNDLED_PLUGIN_ARTIFACTS["candidate-funnel-bars@1.0.0"];
    const artifacts = { "candidate-funnel-bars@1.0.0": { source_digest: base.source_digest, load: async () => { catalog = catalogWith([{ status: "revoked" }]); return base.load(); } } };
    const { host, container } = makeHost({ getCatalog: () => catalog, artifacts });
    expect(await host.mount()).toEqual({ status: "blocked", reason: "revoked" });
    expect(container.childElementCount).toBe(0);
  });

  it("private access: denied/unavailable data is never delivered to plugin code", async () => {
    const seen: WidgetDataResult[] = [];
    const spy: WidgetPluginModule = {
      mount: ({ data }) => {
        seen.push(data);
        return { update: (d) => { seen.push(d); }, resize() {}, setTheme() {}, dispose() {} };
      },
    };
    const leaked = [{ stage: "secret", count: 1 }];
    const { host } = makeHost({ artifacts: art(spy), data: { state: "denied", rows: leaked, reason: "FORBIDDEN" } });
    await host.mount();
    host.update({ state: "denied", rows: leaked, reason: "TENANT_MISMATCH" });
    expect(seen.every((d) => d.rows.length === 0)).toBe(true);
    host.dispose();
  });
});

describe("BE status freshness gate", () => {
  it("never mounts without a verified status (unverified / stale)", async () => {
    for (const reason of ["status_unverified", "status_stale"] as const) {
      const { host, container } = makeHost();
      const h = makeHost({ getStatus: () => ({ ok: false, reason }) });
      expect(await h.host.mount()).toEqual({ status: "blocked", reason });
      expect(h.container.childElementCount).toBe(0);
      host.dispose();
      expect(container.childElementCount).toBe(0);
    }
  });

  it("stops immediately when the lease expires after mount, and remounts on revalidation", async () => {
    const { host, container, status } = makeHost();
    expect((await host.mount()).status).toBe("ready");
    status.current = { ok: false, reason: "status_stale" };
    host.recheck();
    expect(host.getState()).toEqual({ status: "blocked", reason: "status_stale" });
    expect(container.childElementCount).toBe(0);
    expect(host.activeListenerCount).toBe(0);
    status.current = allowLookup(pinOf(V100));
    host.recheck();
    await new Promise((r) => setTimeout(r, 20));
    expect(host.getState().status).toBe("ready");
    host.dispose();
  });

  it("BE decisions: blocked_revoked is terminal; incompatible/unavailable block; allow_deprecated mounts", async () => {
    const pin = pinOf(V100);
    const cases: Array<[PluginStatusLookup, string]> = [
      [{ ok: true, item: statusItem(pin, "w1", "blocked_revoked") }, "revoked"],
      [{ ok: true, item: statusItem(pin, "w1", "blocked_incompatible") }, "incompatible"],
      [{ ok: true, item: statusItem(pin, "w1", "unavailable") }, "status_unverified"],
      [{ ok: true, item: { ...statusItem(pin, "w1"), artifact_digest: `sha256:${"0".repeat(64)}` } }, "digest_mismatch"],
      [{ ok: true, item: { ...statusItem(pin, "w1"), plugin_version: "9.9.9" } }, "status_unverified"],
      [{ ok: true, item: { ...statusItem(pin, "w1"), host_api_version: "1.0.1" } }, "incompatible"],
    ];
    for (const [lookup, reason] of cases) {
      const { host } = makeHost({ getStatus: () => lookup });
      expect(await host.mount()).toEqual({ status: "blocked", reason });
    }
    const dep = makeHost({ getStatus: () => ({ ok: true, item: statusItem(pin, "w1", "allow_deprecated") }) });
    expect((await dep.host.mount()).status).toBe("ready");
    dep.host.dispose();
    // revoked is terminal: a later allow does not silently remount
    const r = makeHost();
    await r.host.mount();
    r.status.current = { ok: true, item: statusItem(pinOf(V100), "w1", "blocked_revoked") };
    r.host.recheck();
    expect(r.host.getState()).toEqual({ status: "blocked", reason: "revoked" });
    r.status.current = allowLookup(pinOf(V100));
    r.host.recheck();
    await new Promise((res) => setTimeout(res, 20));
    expect(r.host.getState()).toEqual({ status: "blocked", reason: "revoked" });
  });

  it("interactions are dropped once the lease has expired", async () => {
    const { host, container, onInteraction, status } = makeHost();
    await host.mount();
    const stage = container.querySelector<HTMLElement>("[data-stage]")!;
    status.current = { ok: false, reason: "status_stale" };
    stage.click();
    expect(onInteraction).not.toHaveBeenCalled();
    host.dispose();
  });
});

describe("install / reload / upgrade / rollback", () => {
  it("install → reload → upgrade → rollback, each pin loading its own digest", async () => {
    const mountWith = async (e: typeof V100) => {
      const { host, container } = makeHost({ pin: pinOf(e) });
      const st = await host.mount();
      const hasTitle = container.querySelector("[data-stage]")?.hasAttribute("title") ?? false;
      host.dispose();
      expect(host.activeListenerCount).toBe(0);
      return { st, hasTitle };
    };
    expect(await mountWith(V100)).toEqual({ st: { status: "ready" }, hasTitle: false }); // install
    expect(await mountWith(V100)).toEqual({ st: { status: "ready" }, hasTitle: false }); // reload
    expect(await mountWith(V110)).toEqual({ st: { status: "ready" }, hasTitle: true }); // upgrade
    expect(await mountWith(V100)).toEqual({ st: { status: "ready" }, hasTitle: false }); // rollback
    // Old pin never silently follows the new digest.
    expect(resolvePluginPin({ ...pinOf(V100), artifact_digest: V110.artifact_digest }, "candidate_funnel")).toEqual({ ok: false, reason: "digest_mismatch" });
  });
});

function art(module: WidgetPluginModule) {
  // Real reviewed bytes (digest matches); only the executed module is swapped.
  const { source_digest } = BUNDLED_PLUGIN_ARTIFACTS["candidate-funnel-bars@1.0.0"];
  return { "candidate-funnel-bars@1.0.0": { source_digest, load: async () => ({ default: module }) } };
}

describe("review fixes", () => {
  const art = (mod: WidgetPluginModule) => ({
    [`${V100.plugin_id}@${V100.plugin_version}`]: {
      source_digest: BUNDLED_PLUGIN_ARTIFACTS[`${V100.plugin_id}@${V100.plugin_version}`].source_digest,
      load: async () => ({ default: mod }),
    },
  });

  it("fails closed on unknown status and incomplete D1 review", () => {
    expect(resolvePluginPin(pinOf(V100), "candidate_funnel", catalogWith([{ status: "pending" as never }])).ok).toBe(false);
    expect(
      resolvePluginPin(pinOf(V100), "candidate_funnel", catalogWith([{ review: { gate: "D2", reviewer: "x", ref: "y" } as never }])).ok,
    ).toBe(false);
    expect(
      resolvePluginPin(pinOf(V100), "candidate_funnel", catalogWith([{ review: { gate: "D1", reviewer: " ", ref: "y" } }])).ok,
    ).toBe(false);
  });

  it("blocks on rejected promises from async plugin methods", async () => {
    const mod: WidgetPluginModule = {
      mount: () =>
        ({ update: async () => { throw new Error("x"); }, resize() {}, setTheme() {}, dispose() {} }) as never,
    };
    const { host } = makeHost({ artifacts: art(mod) });
    await host.mount();
    host.update(rows);
    await new Promise((r) => setTimeout(r, 0));
    expect(host.getState()).toEqual({ status: "blocked", reason: "runtime_error" });
  });

  it("ok -> denied tears plugin DOM down; denied -> ok remounts", async () => {
    const { host, container } = makeHost();
    await host.mount();
    expect(container.childElementCount).toBeGreaterThan(0);
    host.update({ state: "denied", rows: [], reason: "FORBIDDEN" });
    expect(container.childElementCount).toBe(0);
    expect(host.getState()).toEqual({ status: "blocked", reason: "denied" });
    host.update(rows);
    await new Promise((r) => setTimeout(r, 20));
    expect(host.getState().status).toBe("ready");
    host.dispose();
  });

  it("gives plugins frozen row snapshots", async () => {
    let seen: WidgetDataResult | undefined;
    const mod: WidgetPluginModule = {
      mount: ({ data }) => {
        seen = data;
        return { update() {}, resize() {}, setTheme() {}, dispose() {} };
      },
    };
    const { host } = makeHost({ artifacts: art(mod) });
    await host.mount();
    expect(Object.isFrozen(seen!.rows)).toBe(true);
    expect(seen!.rows[0]).not.toBe(rows.rows[0]);
    host.dispose();
  });

  it("denied -> ok with overlapping update() calls mounts once and leaks nothing", async () => {
    let mounts = 0;
    let disposes = 0;
    const mod: WidgetPluginModule = {
      mount: ({ container, host }) => {
        mounts++;
        container.append(document.createElement("i"));
        host.addListener(container, "click", () => {});
        return { update() {}, resize() {}, setTheme() {}, dispose() { disposes++; } };
      },
    };
    const { host, container } = makeHost({ artifacts: art(mod), data: { state: "denied", rows: [], reason: "FORBIDDEN" } });
    await host.mount();
    expect(mounts).toBe(0);
    host.update(rows);
    host.update(rows);
    host.update(rows);
    await new Promise((r) => setTimeout(r, 20));
    expect(mounts).toBe(1);
    expect(container.querySelectorAll("i").length).toBe(1);
    expect(host.activeListenerCount).toBe(1);
    host.dispose();
    expect(disposes).toBe(1);
    expect(host.activeListenerCount).toBe(0);
  });

  it("a stale mount aborted by denial does not strand a later readable update", async () => {
    const { host } = makeHost();
    const p = host.mount();
    host.update({ state: "denied", rows: [], reason: "FORBIDDEN" });
    host.update(rows);
    await p;
    await new Promise((r) => setTimeout(r, 20));
    expect(host.getState().status).toBe("ready");
    host.dispose();
  });

  it("post-teardown callbacks from an old generation are inert", async () => {
    let captured: Parameters<WidgetPluginModule["mount"]>[0]["host"] | undefined;
    const mod: WidgetPluginModule = {
      mount: ({ host }) => {
        captured = host;
        return { update() {}, resize() {}, setTheme() {}, dispose() {} };
      },
    };
    const { host } = makeHost({ artifacts: art(mod) });
    await host.mount();
    host.update({ state: "denied", rows: [], reason: "FORBIDDEN" });
    captured!.addListener(document.body, "click", () => {});
    expect(host.activeListenerCount).toBe(0);
    host.dispose();
  });

  it("validates registryVersion: supported works, unsupported fails closed as incompatible", async () => {
    const ok = makeHost({ registryVersion: "widget_registry.v2" });
    expect((await ok.host.mount()).status).toBe("ready");
    ok.host.dispose();
    const bad = makeHost({ registryVersion: "nope" as never });
    expect(await bad.host.mount()).toEqual({ status: "blocked", reason: "incompatible" });
  });
});
