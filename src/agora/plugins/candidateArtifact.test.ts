// @vitest-environment node
import { createHash } from "node:crypto";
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
  artifactGraphPlugin, canonicalDigest, checkDist, checkEmittedGraph, generateLoaderMapSource,
  LOADER_MAP_REL, MANIFEST_FILE,
} from "../../../scripts/generate-plugin-manifest.mjs";
import { BUNDLED_PLUGIN_ARTIFACTS, PLUGIN_CATALOG, pluginKey } from "./catalog";
import { PLUGIN_HOST_API_VERSION, type PluginHostServices } from "./hostApi";
import { PluginHost, resolvePluginPin } from "./PluginRuntime";
import { jsonResponse, statusBody, statusItem, TEST_CONTEXT } from "./pluginStatusTestkit";
import { PluginRuntimeStatusStore } from "./revocationPolling";

const identity = { plugin_id: "candidate-funnel-bars", plugin_version: "1.2.0", host_api_version: PLUGIN_HOST_API_VERSION };
const key = pluginKey(identity.plugin_id, identity.plugin_version);
const source = "src/agora/plugins/candidates/candidateFunnelBars.1.2.0.ts";
const inputs = [
  source, "src/agora/plugins/candidateArtifact.test.ts", "src/agora/plugins/hostApi.ts", "src/agora/widgets/WidgetDataResolver.ts",
  "scripts/generate-plugin-manifest.mjs", "vite.config.ts", "package.json", "package-lock.json",
].sort().map((file) => {
  const bytes = fs.readFileSync(file);
  return { path: file, bytes: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex") };
});
const proposal = { ...identity, source, source_sha256: canonicalDigest(inputs) };
const inventory = {
  catalog: { catalog_version: PLUGIN_CATALOG.catalog_version, host_api_version: PLUGIN_HOST_API_VERSION },
  plugins: [proposal],
};
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "funnel-proof-"));

// Build just the generated literal entry, like the WP7 loader proof. No catalog/review/status is created.
async function emit(name: string, finalized?: Manifest[]) {
  const root = path.join(scratch, name);
  const entry = path.join(root, LOADER_MAP_REL);
  fs.mkdirSync(path.dirname(path.join(root, source)), { recursive: true });
  fs.copyFileSync(source, path.join(root, source));
  const literal = generateLoaderMapSource(inventory, finalized);
  fs.writeFileSync(entry, literal);
  await build({
    root, configFile: false, mode: "production", logLevel: "error",
    plugins: [artifactGraphPlugin(() => inventory)],
    build: {
      rollupOptions: {
        input: entry, preserveEntrySignatures: "strict",
        output: { entryFileNames: "loader.mjs" },
      },
    },
  });
  const dist = path.join(root, "dist");
  const manifest = JSON.parse(fs.readFileSync(path.join(dist, MANIFEST_FILE), "utf8"));
  expect(checkEmittedGraph(dist, manifest, inventory)).toEqual([]);
  const artifact: Manifest = manifest.artifacts[0];
  expect(artifact).toMatchObject({ ...identity, source_digest: proposal.source_sha256 });
  expect(artifact.files).toEqual([{ path: artifact.entry, kind: "js", bytes: expect.any(Number), sha256: expect.any(String) }]);
  expect(artifact.files[0].bytes).toBeLessThanOrEqual(8 * 1024 * 1024);
  expect(Buffer.byteLength(JSON.stringify(artifact))).toBeLessThanOrEqual(128 * 1024);
  return { dist, manifest, artifact, literal, loader: fs.readFileSync(path.join(dist, "loader.mjs"), "utf8") };
}

let proof: Awaited<ReturnType<typeof emit>>;
let digest: string;
beforeAll(async () => {
  // This version is immutable even when a changed file would rebuild reproducibly.
  expect(inputs.find((file) => file.path === source)?.sha256).toBe(
    "d653a512439e611a07d1cc5a4c0c639882c3201c4cd13e305320597014c7a012",
  );
  const graph = await emit("graph");
  digest = canonicalDigest(graph.artifact);
  proof = await emit("first", [graph.artifact]);
  expect(proof.manifest).toEqual(graph.manifest);
});
afterAll(() => {
  vi.unstubAllGlobals();
  fs.rmSync(scratch, { recursive: true, force: true });
});

describe("candidate-funnel-bars 1.2.0 before D1 review", () => {
  it("repeats the clean build with identical graph and static loader, separate from production", async () => {
    const second = await emit("second", [proof.artifact]);
    expect(second.manifest).toEqual(proof.manifest);
    expect(second.literal).toBe(proof.literal);
    expect(second.loader).toBe(proof.loader);
    expect(second.loader).toContain(path.basename(second.artifact.entry));
    expect(second.literal).toContain('import("./candidates/candidateFunnelBars.1.2.0")');
    expect(checkDist(second.dist).join("\n")).toContain("in manifest but not in catalog");
    expect(BUNDLED_PLUGIN_ARTIFACTS[key]).toBeUndefined();
    expect(resolvePluginPin({ ...identity, artifact_digest: digest }, "candidate_funnel")).toEqual({ ok: false, reason: "missing" });
    if (process.env.PRINT_PLUGIN_PROOF === "1") {
      console.info(JSON.stringify({
        inputs, artifact: proof.artifact, artifact_digest: digest,
        loader_sha256: createHash("sha256").update(proof.loader).digest("hex"),
        integrity: proof.manifest.integrity[key],
      }));
    }
  });

  it("rejects changed graph, source, ABI, wrong digest and modified emitted bytes", () => {
    const { dist, artifact, manifest } = proof;
    const check = (m = manifest, pin = digest) => checkEmittedGraph(dist, m, inventory, { [key]: pin }).join("\n");
    expect(check()).toBe("");
    expect(checkEmittedGraph(dist, manifest, inventory, {}).join("\n")).toContain("artifact digest mismatch");
    expect(() => generateLoaderMapSource(inventory, [])).toThrow(/identity mismatch/);
    expect(() => generateLoaderMapSource(inventory, [artifact, artifact])).toThrow(/identity mismatch/);
    expect(check(manifest, proposal.source_sha256)).toContain("artifact digest mismatch");
    const changed = structuredClone(manifest);
    changed.artifacts[0].files.push({ ...artifact.files[0], path: "assets/extra.js" });
    expect(check(changed)).toContain("artifact digest mismatch");
    for (const patch of [{ host_api_version: "1.0.1" }, { source_digest: digest }, { plugin_version: "1.1.0" }]) {
      expect(() => generateLoaderMapSource(inventory, [{ ...artifact, ...patch }])).toThrow(/identity mismatch/);
    }
    const file = path.join(dist, artifact.entry);
    const bytes = fs.readFileSync(file);
    try {
      fs.appendFileSync(file, " ");
      expect(check()).toMatch(/sha256 parity failure[\s\S]*SRI parity failure/);
    } finally {
      fs.writeFileSync(file, bytes);
    }
  });
});

// Observe the real Host services on an independent historical mount. The candidate
// runs separately in a detached DOM, never in place of reviewed bytes. Status
// doubles exercise event gating only. The candidate itself must fail admission.
async function mountProof() {
  const { dist, manifest } = proof;
  const { window } = new JSDOM();
  vi.stubGlobal("document", window.document);
  vi.stubGlobal("Element", window.Element);
  const url = pathToFileURL(path.join(dist, "loader.mjs")).href;
  const { GENERATED_PLUGIN_LOADERS } = await import(/* @vite-ignore */ url);
  expect(Object.keys(GENERATED_PLUGIN_LOADERS)).toEqual([key]);
  const loader = GENERATED_PLUGIN_LOADERS[key];
  expect(loader).toMatchObject({
    artifact_digest: digest, source_digest: proposal.source_sha256, host_api_version: PLUGIN_HOST_API_VERSION,
  });
  expect(checkEmittedGraph(dist, manifest, inventory, { [key]: loader.artifact_digest })).toEqual([]);
  const { default: plugin } = await loader.load();
  expect(plugin).toMatchObject({
    pluginId: identity.plugin_id, pluginVersion: identity.plugin_version, hostApiVersion: identity.host_api_version,
  });

  const probe = PLUGIN_CATALOG.plugins[1];
  const probeKey = pluginKey(probe.plugin_id, probe.plugin_version);
  const historic = await BUNDLED_PLUGIN_ARTIFACTS[probeKey].load();
  const item = statusItem(probe, "w1");
  let now = 0;
  const store = new PluginRuntimeStatusStore({
    now: () => now,
    fetchImpl: async () => jsonResponse(statusBody([item])),
  });
  const release = store.acquire(TEST_CONTEXT, "w1");
  await vi.waitFor(() => expect(store.lookup(TEST_CONTEXT, "w1").ok).toBe(true));
  const onInteraction = vi.fn();
  const size = { width: 320, height: 150 };
  const host = new PluginHost({
    pin: probe, widgetType: "candidate_funnel", registryVersion: "widget_registry.v4",
    container: document.createElement("div"), size, theme: "dark", data: { state: "empty", rows: [] },
    getStatus: () => store.lookup(TEST_CONTEXT, "w1"), onInteraction,
  });
  let bridge: PluginHostServices;
  const mount = vi.spyOn(historic.default, "mount");
  try {
    expect(await host.mount()).toEqual({ status: "ready" });
    expect(mount).toHaveBeenCalledTimes(1);
    bridge = mount.mock.calls[0][0].host;
  } finally {
    mount.mockRestore();
  }
  const container = document.createElement("div");
  const funnel = [{ status: "discovered", count: 3 }, { status: "screened", count: 1 }];
  const rows = rowsFromWidgetData({ funnel, total_candidates: 4 }, "candidate_funnel");
  const historicalListeners = host.activeListenerCount;
  const instance = plugin.mount({ container, host: bridge, size, theme: "dark", config: {}, data: { state: "ok", rows } });
  return {
    container, instance, host, onInteraction, item, historicalListeners,
    refresh: () => store.tick(TEST_CONTEXT),
    age(ms: number) { now += ms; },
    dispose() { instance.dispose(); host.dispose(); release(); window.close(); },
  };
}

describe("emitted funnel interaction through the Host event bridge", () => {
  it("renders real resolver rows and delivers one closed filter after updates", async () => {
    const { container, instance, host, onInteraction, dispose, age, historicalListeners } = await mountProof();
    try {
      expect([...container.querySelectorAll("button")].map((b) => b.title)).toEqual(["discovered: 3", "screened: 1"]);
      instance.update({ state: "ok", rows: [
        { stage: "old", count: 3 }, { status: " ", count: 2 }, { status: "bad", count: NaN },
        { status: "bad", count: -1 }, { status: "bad", count: "1" },
        { status: "screened", count: 2, group_id: "ignored", payload: { stage: "old" } },
      ] });
      instance.setTheme("light");
      instance.resize({ width: 100, height: 80 });
      expect(container.querySelectorAll("button")).toHaveLength(1);
      expect(host.activeListenerCount).toBe(historicalListeners + 1);
      age(119_999);
      container.querySelector<HTMLElement>("button span")!.click();
      expect(onInteraction.mock.calls).toEqual([[{
        event_version: "1.0", kind: "filter_workspace", params: { fields: ["status"], values: ["screened"] },
      }]]);
      instance.update({ state: "unavailable", rows: [{ status: "private", count: 5 }] });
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
      if (failure === "wrong digest") item.artifact_digest = digest;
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
