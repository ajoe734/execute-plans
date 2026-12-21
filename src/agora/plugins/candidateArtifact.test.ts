// @vitest-environment node
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { JSDOM } from "jsdom";
import { build } from "vite";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { AgoraPluginV1_PluginArtifactManifestV1 as Manifest } from "@/lib/bff-v1/agora/types";
import { rowsFromWidgetData } from "@/agora/widgets/WidgetDataResolver";
import {
  canonicalDigest, checkDist, pluginManifestVitePlugin,
  LOADER_MAP_REL, MANIFEST_FILE,
} from "../../../scripts/generate-plugin-manifest.mjs";
import { BUNDLED_PLUGIN_ARTIFACTS, PLUGIN_CATALOG, pluginKey } from "./catalog";
import { PLUGIN_HOST_API_VERSION } from "./hostApi";
import { PluginHost, resolvePluginPin } from "./PluginRuntime";
import { jsonResponse, statusBody, statusItem, TEST_CONTEXT } from "./pluginStatusTestkit";
import { PluginRuntimeStatusStore } from "./revocationPolling";

const identity = { plugin_id: "candidate-funnel-bars", plugin_version: "1.2.0", host_api_version: PLUGIN_HOST_API_VERSION };
const key = pluginKey(identity.plugin_id, identity.plugin_version);
const release = PLUGIN_CATALOG.plugins.find((p) => pluginKey(p.plugin_id, p.plugin_version) === key)!;
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "funnel-proof-"));

// Bundle the shipped loader and all reviewed versions through the production manifest hook.
async function emit(name: string) {
  const dist = path.join(scratch, name);
  await build({
    configFile: false, mode: "production", logLevel: "error",
    plugins: [pluginManifestVitePlugin()],
    build: {
      outDir: dist, copyPublicDir: false,
      rollupOptions: {
        input: LOADER_MAP_REL, preserveEntrySignatures: "strict",
        output: { entryFileNames: "loader.mjs" },
      },
    },
  });
  const manifest = JSON.parse(fs.readFileSync(path.join(dist, MANIFEST_FILE), "utf8"));
  expect(checkDist(dist)).toEqual([]);
  const index = manifest.artifacts.findIndex((a: Manifest) => pluginKey(a.plugin_id, a.plugin_version) === key);
  const artifact: Manifest = manifest.artifacts[index];
  expect(artifact).toMatchObject({ ...identity, source_digest: release.source_digest });
  expect(canonicalDigest(artifact)).toBe(release.artifact_digest);
  expect(artifact.files).toEqual([{ path: artifact.entry, kind: "js", bytes: expect.any(Number), sha256: expect.any(String) }]);
  expect(artifact.files[0].bytes).toBeLessThanOrEqual(8 * 1024 * 1024);
  expect(Buffer.byteLength(JSON.stringify(artifact))).toBeLessThanOrEqual(128 * 1024);
  return { dist, manifest, artifact, index, loader: fs.readFileSync(path.join(dist, "loader.mjs"), "utf8") };
}

let proof: Awaited<ReturnType<typeof emit>>;
beforeAll(async () => { proof = await emit("first"); });
afterAll(() => {
  vi.unstubAllGlobals();
  fs.rmSync(scratch, { recursive: true, force: true });
});

describe("candidate-funnel-bars 1.2.0 D1 release", () => {
  it("repeats the clean build with identical graph and static loader", async () => {
    const second = await emit("second");
    expect(second.manifest).toEqual(proof.manifest);
    expect(second.loader).toBe(proof.loader);
    expect(second.loader).toContain(path.basename(second.artifact.entry));
    expect(resolvePluginPin({ ...identity, artifact_digest: release.artifact_digest }, "candidate_funnel"))
      .toEqual({ ok: true, entry: release });
  });

  it("rejects altered graphs, source pins, version, ABI and modified emitted bytes", () => {
    const { dist, artifact, manifest, index } = proof;
    const write = (value: unknown) => fs.writeFileSync(path.join(dist, MANIFEST_FILE), JSON.stringify(value));
    const check = () => checkDist(dist).join("\n");
    const file = path.join(dist, artifact.entry);
    const bytes = fs.readFileSync(file);
    try {
      for (const [patch, reason] of [
        [{ files: [...artifact.files, { ...artifact.files[0], path: "assets/extra.js" }] }, "artifact digest mismatch"],
        [{ source_digest: release.artifact_digest }, "manifest digest != catalog digest"],
        [{ host_api_version: "1.0.1" }, "manifest host_api_version != catalog"],
        [{ plugin_version: "1.1.0" }, "duplicate plugin key"],
        [{ plugin_version: "1.2.1" }, "absent from manifest"],
      ] as const) {
        const changed = structuredClone(manifest);
        Object.assign(changed.artifacts[index], patch);
        write(changed);
        expect(check()).toContain(reason);
      }
      write(manifest);
      fs.appendFileSync(file, " ");
      expect(check()).toMatch(/sha256 parity failure[\s\S]*SRI parity failure/);
    } finally {
      write(manifest);
      fs.writeFileSync(file, bytes);
    }
  });
});

async function mountProof() {
  const { dist } = proof;
  const { window } = new JSDOM();
  vi.stubGlobal("document", window.document);
  vi.stubGlobal("Element", window.Element);
  const url = pathToFileURL(path.join(dist, "loader.mjs")).href;
  const { GENERATED_PLUGIN_LOADERS } = await import(/* @vite-ignore */ url);
  expect(Object.keys(GENERATED_PLUGIN_LOADERS)).toEqual(Object.keys(BUNDLED_PLUGIN_ARTIFACTS));
  expect(GENERATED_PLUGIN_LOADERS[key]).toMatchObject({
    artifact_digest: release.artifact_digest, source_digest: release.source_digest, host_api_version: PLUGIN_HOST_API_VERSION,
  });
  const item = statusItem(release, "w1");
  let now = 0;
  const store = new PluginRuntimeStatusStore({
    now: () => now,
    fetchImpl: async () => jsonResponse(statusBody([item])),
  });
  const unsubscribe = store.acquire(TEST_CONTEXT, "w1");
  await vi.waitFor(() => expect(store.lookup(TEST_CONTEXT, "w1").ok).toBe(true));
  const onInteraction = vi.fn();
  const size = { width: 320, height: 150 };
  const container = document.createElement("div");
  const funnel = [{ status: "discovered", count: 3 }, { status: "screened", count: 1 }];
  const rows = rowsFromWidgetData({ funnel, total_candidates: 4 }, "candidate_funnel");
  const host = new PluginHost({
    pin: release, artifacts: GENERATED_PLUGIN_LOADERS, widgetType: "candidate_funnel", registryVersion: "widget_registry.v4",
    container, size, theme: "dark", data: { state: "ok", rows },
    getStatus: () => store.lookup(TEST_CONTEXT, "w1"), onInteraction,
  });
  expect(await host.mount()).toEqual({ status: "ready" });
  return {
    container, host, onInteraction, item,
    refresh: () => store.tick(TEST_CONTEXT),
    age(ms: number) { now += ms; },
    dispose() { host.dispose(); unsubscribe(); window.close(); },
  };
}

describe("emitted funnel interaction through the Host event bridge", () => {
  it("keeps status labels as text and clears the mounted view on denial", async () => {
    const { container, host, dispose, onInteraction } = await mountProof();
    try {
      const status = "<strong>pending</strong>";
      host.update({ state: "stale", rows: [{ status, count: 0 }] });
      const button = container.querySelector("button")!;
      expect(button.type).toBe("button");
      expect(button.textContent).toBe(status + "0");
      expect(button.querySelector("strong")).toBeNull();
      host.update({ state: "denied", rows: [], reason: "FORBIDDEN" });
      expect(container.childElementCount).toBe(0);
      expect(host.activeListenerCount).toBe(0);
      button.click();
      expect(onInteraction).not.toHaveBeenCalled();
    } finally {
      dispose();
    }
  });

  it("renders real resolver rows and delivers one closed filter after updates", async () => {
    const { container, host, onInteraction, dispose, age } = await mountProof();
    try {
      expect([...container.querySelectorAll("button")].map((b) => b.title)).toEqual(["discovered: 3", "screened: 1"]);
      host.update({ state: "ok", rows: [
        { stage: "old", count: 3 }, { status: " ", count: 2 }, { status: "bad", count: NaN },
        { status: "bad", count: -1 }, { status: "bad", count: "1" },
        { status: "screened", count: 2, group_id: "ignored", payload: { stage: "old" } },
      ] });
      host.setTheme("light");
      host.resize({ width: 100, height: 80 });
      expect(container.querySelectorAll("button")).toHaveLength(1);
      expect(host.activeListenerCount).toBe(1);
      age(119_999);
      container.querySelector<HTMLElement>("button span")!.click();
      expect(onInteraction.mock.calls).toEqual([[{
        event_version: "1.0", kind: "filter_workspace", params: { fields: ["status"], values: ["screened"] },
      }]]);
      host.update({ state: "unavailable", rows: [{ status: "private", count: 5 }] });
      expect(container.textContent).toBe("");
    } finally {
      dispose();
    }
    expect(host.activeListenerCount).toBe(0);
    expect(container.childElementCount).toBe(0);
  });

  it.each([
    ["expired lease", "status_stale"],
    ["unavailable", "status_unverified"],
    ["blocked_revoked", "revoked"],
    ["wrong ABI", "incompatible"],
    ["older version", "status_unverified"],
    ["wrong digest", "digest_mismatch"],
  ])("blocks an emitted click on %s", async (failure, reason) => {
    const { container, item, age, refresh, host, onInteraction, dispose } = await mountProof();
    try {
      if (failure === "wrong ABI") item.host_api_version = "1.0.1";
      if (failure === "older version") item.plugin_version = "1.0.0";
      if (failure === "wrong digest") item.artifact_digest = release.source_digest!;
      if (failure === "unavailable" || failure === "blocked_revoked") item.decision = failure;
      if (failure === "expired lease") age(120_000);
      else await refresh();
      container.querySelector("button")!.click();
      expect(host.getState()).toEqual({ status: "blocked", reason });
      expect(host.activeListenerCount).toBe(0);
      expect(onInteraction).not.toHaveBeenCalled();
    } finally {
      dispose();
    }
  });
});
