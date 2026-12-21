import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { describe, expect, it } from "vitest";

import type {
  ChartSpecV1,
  ChartSpecV2,
  WidgetSpecV2,
  WidgetSpecV2_1,
} from "@/lib/bff-v1/agora/types";
import {
  makeCanonicalVegaWidgetSpecV2_2,
  makeCanonicalPluginWidgetSpecV2_2,
  makeCanonicalFactorWidgetSpecV2_2,
} from "@/agora/library/fixtures/libraryContractFixtures";
import { PLUGIN_CATALOG } from "@/agora/plugins/catalog";
import { resolvePluginPin } from "@/agora/plugins/PluginRuntime";
import contractSnapshot from "@/lib/bff-v1/agora/contract-snapshot.json";

import {
  assertWidgetRegistryProjection,
  isSupersededBundleMember,
} from "../../../scripts/contract-drift-check.mjs";
import {
  AGORA_WIDGET_CONTRACT_HASHES,
  CHART_ENCODING_CHANNELS,
  CHART_SPEC_KINDS,
  CHART_TRANSFORM_TYPES,
  WIDGET_INTERACTION_KINDS,
  WIDGET_REGISTRY,
  WIDGET_REGISTRY_ENTRY_COUNT,
  WIDGET_REGISTRY_RELEASE_MANIFEST,
  WIDGET_REGISTRY_V1_VERSION,
  WIDGET_REGISTRY_V2,
  WIDGET_REGISTRY_V2_ENTRY_COUNT,
  WIDGET_REGISTRY_V2_VERSION,
  WIDGET_REGISTRY_V3,
  WIDGET_REGISTRY_V3_ENTRY_COUNT,
  WIDGET_REGISTRY_V3_VERSION,
  WIDGET_REGISTRY_V4,
  WIDGET_REGISTRY_V4_ENTRY_COUNT,
  WIDGET_REGISTRY_V4_VERSION,
  WIDGET_REGISTRY_V5,
  WIDGET_REGISTRY_V5_ENTRY_COUNT,
  WIDGET_REGISTRY_V5_VERSION,
  chartRendererForKind,
  decodeLegacyChartSpecV1,
  getActiveWidgetTypes,
  getWidgetRegistryEntry,
  getWidgetRegistryEntryForPin,
  getWidgetRegistryEntryForVersion,
  legacyClickActionToParams,
  loadWidgetRegistry,
  previewMigrateChartSpecV1ToV2,
  resolveWidgetRegistryPin,
  validateChartSpecGrammar,
  validateChartSpecV2Grammar,
  validateWidgetSpecAgainstRegistry,
  validateWidgetSpecV2_1AgainstRegistry,
} from "./registry";
import { resolveChartRendererAdapter } from "./ChartSpecRenderer";

const registryV1Path = path.resolve(process.cwd(), "src/agora/widgets/widget_registry.v1.json");
const registryV2Path = path.resolve(process.cwd(), "src/agora/widgets/widget_registry.v2.json");
const registryV3Path = path.resolve(process.cwd(), "src/agora/widgets/widget_registry.v3.json");
const registryV4Path = path.resolve(process.cwd(), "src/agora/widgets/widget_registry.v4.json");
const registryV5Path = path.resolve(process.cwd(), "src/agora/widgets/widget_registry.v5.json");
const releaseManifestPath = path.resolve(process.cwd(), "src/agora/widgets/registry.release.json");

function sha256(filePath: string): string {
  return createHash("sha256").update(fs.readFileSync(filePath)).digest("hex");
}

function baseWidget(overrides: Partial<WidgetSpecV2> = {}): WidgetSpecV2 {
  return {
    spec_version: "2.0",
    widget_id: "widget-strategy-status",
    widget_type: "strategy_status_summary",
    title: "Strategy Status",
    data_source_id: "agora.strategy.summary",
    query: { filters: { strategy_id: "strat-001" } },
    chart_spec: {
      spec_version: "1.0",
      kind: "metric",
      encodings: {
        y: { field: "status", type: "nominal" },
        label: { field: "strategy_id", type: "nominal" },
      },
    },
    interactions: [{ kind: "open_strategy", params: { strategy_id: "strat-001" } }],
    sensitivity: "user_private",
    can_export: false,
    registry_version: "widget_registry.v1",
    version: 1,
    created_at: "2026-06-20T00:00:00Z",
    ...overrides,
  };
}

function baseWidgetV21(overrides: Partial<WidgetSpecV2_1> = {}): WidgetSpecV2_1 {
  const checksum = contractSnapshot.widget_registry.releases["widget_registry.v2"].sha256;
  return {
    spec_version: "2.1",
    widget_id: "widget-strategy-status-v21",
    widget_type: "strategy_status_summary",
    title: "Strategy Status v2.1",
    data_source_id: "agora.strategy.summary",
    query: { filters: { strategy_id: "strat-001" }, limit: 100 },
    registry_version: "widget_registry.v2",
    registry_checksum: checksum,
    render_mode: "chart_spec",
    chart_spec: {
      spec_version: "2.0",
      chart: {
        node_type: "leaf",
        node_id: "root",
        kind: "metric",
        encodings: {
          y: { field: "status", type: "nominal" },
          label: { field: "strategy_id", type: "nominal" },
        },
        options: { legend: false, palette_ref: "default" },
      },
      interactions: [{ kind: "open_strategy", args: { id: "strat-001" } }],
    },
    dependency_pins: {
      registry: {
        version: "widget_registry.v2",
        checksum,
      },
    },
    interactions: [{ kind: "open_strategy", args: { id: "strat-001" } }],
    sensitivity: "user_private",
    can_export: false,
    version: 1,
    created_at: "2026-12-07T00:00:00Z",
    ...overrides,
  };
}

describe("Agora widget registry", () => {
  it("matches the frozen v1, restored 42-entry v2, and immutable 43-entry v3 registries verbatim", () => {
    const sourceV1 = JSON.parse(fs.readFileSync(registryV1Path, "utf8")) as typeof WIDGET_REGISTRY;
    const sourceV2 = JSON.parse(
      fs.readFileSync(registryV2Path, "utf8"),
    ) as typeof WIDGET_REGISTRY_V2;
    const sourceV3 = JSON.parse(
      fs.readFileSync(registryV3Path, "utf8"),
    ) as typeof WIDGET_REGISTRY_V3;
    const sourceV1Types = sourceV1.entries.map((entry) => entry.widget_type).sort();
    const sourceV2Types = sourceV2.entries.map((entry) => entry.widget_type).sort();
    const sourceV3Types = sourceV3.entries.map((entry) => entry.widget_type).sort();
    const frontendV1Types = WIDGET_REGISTRY.entries.map((entry) => entry.widget_type).sort();
    const frontendV2Types = WIDGET_REGISTRY_V2.entries.map((entry) => entry.widget_type).sort();
    const frontendV3Types = WIDGET_REGISTRY_V3.entries.map((entry) => entry.widget_type).sort();

    expect(WIDGET_REGISTRY.entries).toHaveLength(WIDGET_REGISTRY_ENTRY_COUNT);
    expect(WIDGET_REGISTRY_V2.entries).toHaveLength(WIDGET_REGISTRY_V2_ENTRY_COUNT);
    expect(WIDGET_REGISTRY_V3.entries).toHaveLength(WIDGET_REGISTRY_V3_ENTRY_COUNT);
    expect(WIDGET_REGISTRY_V2.registry_version).toBe("widget_registry.v2");
    expect(WIDGET_REGISTRY_V2.supersedes).toBe("widget_registry.v1");
    expect(WIDGET_REGISTRY_V3.registry_version).toBe("widget_registry.v3");
    expect(WIDGET_REGISTRY_V3.supersedes).toBe("widget_registry.v2");
    expect(frontendV1Types).toEqual(sourceV1Types);
    expect(frontendV2Types).toEqual(sourceV2Types);
    expect(frontendV3Types).toEqual(sourceV3Types);
    // Restored v2 has exact 42 released entries (no factor_series); v3 adds factor_series.
    expect(sourceV2Types).toEqual(sourceV1Types);
    expect(sourceV2Types).not.toContain("factor_series");
    expect(sourceV3Types).toEqual([...sourceV2Types, "factor_series"].sort());
    expect(getWidgetRegistryEntry("factor_series", WIDGET_REGISTRY_V2_VERSION)).toBeUndefined();
    const factorV3 = getWidgetRegistryEntry("factor_series", WIDGET_REGISTRY_V3_VERSION);
    expect(factorV3).toBeDefined();
    expect(factorV3?.allowed_renderer_adapters).toEqual(expect.arrayContaining(["echarts", "vega_lite"]));
    expect(factorV3?.vega).toEqual({
      subset: "vega_lite_subset.v1",
      explicit_adapter_required: true,
      fallback: "none",
    });
    expect(getActiveWidgetTypes(WIDGET_REGISTRY_V1_VERSION).sort()).toEqual(sourceV1Types);
    expect(getActiveWidgetTypes(WIDGET_REGISTRY_V2_VERSION).sort()).toEqual(sourceV2Types);
    expect(getActiveWidgetTypes(WIDGET_REGISTRY_V3_VERSION).sort()).toEqual(sourceV3Types);
    expect(new Set(frontendV1Types).size).toBe(WIDGET_REGISTRY_ENTRY_COUNT);
    expect(new Set(frontendV2Types).size).toBe(WIDGET_REGISTRY_V2_ENTRY_COUNT);
    expect(new Set(frontendV3Types).size).toBe(WIDGET_REGISTRY_V3_ENTRY_COUNT);
  });

  it("records exact canonical hashes for v1, restored v2, v3, release manifest, and v2.3 schemas", () => {
    expect(sha256(registryV1Path)).toBe(AGORA_WIDGET_CONTRACT_HASHES.widgetRegistryV1);
    expect(sha256(registryV2Path)).toBe(
      "b0fc1962165f85580ad9115f9177dc1c524e1e3436674ac48f3d12f9d2b06225",
    );
    expect(sha256(registryV2Path)).toBe(AGORA_WIDGET_CONTRACT_HASHES.widgetRegistryV2);
    expect(sha256(registryV3Path)).toBe(
      "54c230d014705382632182bbec96571fa4165588c9cf82089a18941d46502e2f",
    );
    expect(sha256(registryV3Path)).toBe(AGORA_WIDGET_CONTRACT_HASHES.widgetRegistryV3);
    expect(sha256(releaseManifestPath)).toBe(AGORA_WIDGET_CONTRACT_HASHES.registryReleaseManifest);
    expect(WIDGET_REGISTRY_RELEASE_MANIFEST.releases).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          registry_version: "widget_registry.v1",
          sha256: `sha256:${sha256(registryV1Path)}`,
        }),
        expect.objectContaining({
          registry_version: "widget_registry.v2",
          sha256: "sha256:b0fc1962165f85580ad9115f9177dc1c524e1e3436674ac48f3d12f9d2b06225",
        }),
        expect.objectContaining({
          registry_version: "widget_registry.v3",
          sha256: "sha256:54c230d014705382632182bbec96571fa4165588c9cf82089a18941d46502e2f",
        }),
      ]),
    );
    expect(AGORA_WIDGET_CONTRACT_HASHES.widgetSpecV2).toBe(
      "d360a17a9762d69e6a5e2c87921117bb85ee34d972fd8034f8904df6facb993f",
    );
    expect(AGORA_WIDGET_CONTRACT_HASHES.chartSpecV1).toBe(
      "0bcd0fa5fc21d7c021d54803780e310cfd9234b3ea15c044fa0b5cdfffed0967",
    );
    expect(AGORA_WIDGET_CONTRACT_HASHES.chartSpecV2).toBe(
      "5ac6f713c2bb23b44d6adb0f0c468d6ee47af2bce49165a1ca7bc3ed60f41816",
    );
    expect(AGORA_WIDGET_CONTRACT_HASHES.chartSpecV2_1).toBe(
      "0d663e6159f85698b091aec0d0fda29fe954b3c4d05eba39d736e04a7d2ad393",
    );
    expect(AGORA_WIDGET_CONTRACT_HASHES.widgetSpecV2_1).toBe(
      "75d2b042041f39ab2a17ec80d78318d02c0cdeef13ee796fbed497c1973fb559",
    );
    expect(AGORA_WIDGET_CONTRACT_HASHES.widgetSpecV2_2).toBe(
      "76b878a03ef11108753ee2836f8bfb8e0c6d7da82d27b6684bb6ec02b7045536",
    );
    expect(AGORA_WIDGET_CONTRACT_HASHES.widgetRegistryV2Schema).toBe(
      "659ffc92d5ac789c7ad18be9939bef2c917af7bb16dd689a081c3825a3727031",
    );
    expect(AGORA_WIDGET_CONTRACT_HASHES.widgetRegistryV3Schema).toBe(
      "af9d8881df1aba84149f1287d847db9801acd164c788d1c86cda168087d320cc",
    );
    expect(AGORA_WIDGET_CONTRACT_HASHES.dataV2Schema).toBe(
      "f2bce20836fa247968003582058dc84edecb15601c87c28bc1ff056b3fdb6459",
    );
    expect(AGORA_WIDGET_CONTRACT_HASHES.pluginV1Schema).toBe(
      "8a8d6bdab7a798fd47105e15ea81b7b189adfa35ec4265a457129fc0cece087d",
    );
    expect(AGORA_WIDGET_CONTRACT_HASHES.agoraLibraryV1_1Schema).toBe(
      "6cb0c0b22432b1699e2ba21b8eccec0a761c605f864cd44eaf9958dec1909355",
    );
  });

  it("projects immutable v4 as v3 plus the candidate_funnel plugin release", () => {
    const v4Hex = "6ade78cd9a073ab390d416fe9fe412c62ff03fbe35773417cf8314cf362861bc";
    const v4Pin = `sha256:${v4Hex}`;
    expect(sha256(registryV4Path)).toBe(v4Hex);
    expect(AGORA_WIDGET_CONTRACT_HASHES.widgetRegistryV4).toBe(v4Hex);
    expect(AGORA_WIDGET_CONTRACT_HASHES.widgetRegistryV4Schema).toBe(
      "1469a1a625a6155171925c9dfd903ec5bf11e54537c056b0510fcaf50e87bfd9",
    );
    expect(WIDGET_REGISTRY_RELEASE_MANIFEST.releases).toContainEqual(
      expect.objectContaining({ registry_version: "widget_registry.v4", sha256: v4Pin }),
    );
    expect(WIDGET_REGISTRY_V4.supersedes).toBe("widget_registry.v3");
    expect(WIDGET_REGISTRY_V4.entries).toHaveLength(WIDGET_REGISTRY_V4_ENTRY_COUNT);
    expect(getActiveWidgetTypes(WIDGET_REGISTRY_V4_VERSION).sort()).toEqual(
      getActiveWidgetTypes(WIDGET_REGISTRY_V3_VERSION).sort(),
    );
    for (const entry of WIDGET_REGISTRY_V4.entries) {
      if (entry.widget_type === "candidate_funnel") continue;
      expect(entry).toEqual(getWidgetRegistryEntry(entry.widget_type, WIDGET_REGISTRY_V3_VERSION));
    }

    const funnel = getWidgetRegistryEntryForPin("candidate_funnel", "widget_registry.v4", v4Pin);
    expect(funnel).toMatchObject({
      ok: true,
      checksum: v4Pin,
      entry: { renderer: "plugin", allowed_renderer_adapters: ["echarts", "plugin"] },
    });
    expect(
      getWidgetRegistryEntry("candidate_funnel", WIDGET_REGISTRY_V3_VERSION)?.renderer,
    ).toBe("chart_spec");
    expect(
      resolveWidgetRegistryPin(
        "widget_registry.v4",
        `sha256:${AGORA_WIDGET_CONTRACT_HASHES.widgetRegistryV3}`,
      ),
    ).toMatchObject({ ok: false, code: "REGISTRY_CHECKSUM_MISMATCH" });
  });

  it("loads the exact v5 successor and rejects cross-version registry pins", () => {
    const version = WIDGET_REGISTRY_V5_VERSION;
    const checksum = `sha256:${sha256(registryV5Path)}`;
    expect(sha256(registryV5Path)).toBe(AGORA_WIDGET_CONTRACT_HASHES.widgetRegistryV5);
    expect(AGORA_WIDGET_CONTRACT_HASHES.widgetRegistryV5Schema).toBe(
      "9b8cb148426d3f027775dab1b9ef5c064e451565c0b4bec466ed721cd6e6705c",
    );
    expect(WIDGET_REGISTRY_RELEASE_MANIFEST.releases).toContainEqual(
      expect.objectContaining({ registry_version: version, sha256: checksum, state: "active" }),
    );
    expect(loadWidgetRegistry(version)).toMatchObject({
      ok: true, version, checksum, registry: { supersedes: WIDGET_REGISTRY_V4_VERSION },
    });
    expect(WIDGET_REGISTRY_V5.entries).toHaveLength(WIDGET_REGISTRY_V5_ENTRY_COUNT);
    expect(getActiveWidgetTypes(version).sort()).toEqual(getActiveWidgetTypes(WIDGET_REGISTRY_V4_VERSION).sort());
    for (const entry of WIDGET_REGISTRY_V5.entries) {
      if (entry.widget_type === "candidate_funnel") continue;
      expect(entry).toEqual(getWidgetRegistryEntry(entry.widget_type, WIDGET_REGISTRY_V4_VERSION));
    }
    expect(getWidgetRegistryEntryForPin("candidate_funnel", version, checksum)).toMatchObject({
      ok: true, version, checksum, entry: { renderer: "plugin", plugin: { plugin_version: "1.2.0" } },
    });
    const v4Checksum = `sha256:${AGORA_WIDGET_CONTRACT_HASHES.widgetRegistryV4}`;
    for (const result of [
      resolveWidgetRegistryPin(version, v4Checksum),
      resolveWidgetRegistryPin(WIDGET_REGISTRY_V4_VERSION, checksum),
    ]) {
      expect(result).toMatchObject({ ok: false, code: "REGISTRY_CHECKSUM_MISMATCH" });
    }
  });

  it("pins the D1 catalog artifact on v5 and retains exact rollback, ABI and revocation checks", () => {
    const version = WIDGET_REGISTRY_V5_VERSION;
    const checksum = `sha256:${AGORA_WIDGET_CONTRACT_HASHES.widgetRegistryV5}`;
    const descriptor = getWidgetRegistryEntry("candidate_funnel", version)!.plugin!;
    const previous = getWidgetRegistryEntry("candidate_funnel", WIDGET_REGISTRY_V4_VERSION)!.plugin!;
    const pin = {
      plugin_id: "candidate-funnel-bars",
      plugin_version: "1.2.0",
      artifact_digest: "sha256:0fc949f7f1b312367af0b0a7d4674c0309855ddf940e11b48357a89fd828dd45",
      host_api_version: "1.0.0",
    };
    const source_digest = "sha256:dc8f569bb91b35f7c43e40cd19f8bd0e27f979acf6ce5122a2a85b9eca961381";
    expect(descriptor).toMatchObject({ ...pin, source_digest });
    expect(descriptor.approved_versions).toEqual([
      ...previous.approved_versions!,
      {
        plugin_version: pin.plugin_version,
        artifact_digest: pin.artifact_digest,
        host_api_version: pin.host_api_version,
        source_digest,
      },
    ]);
    expect(resolvePluginPin(pin, "candidate_funnel")).toMatchObject({
      ok: true,
      entry: { ...pin, source_digest, review: { gate: "D1", ref: "FE-PLUGIN-120-RELEASE-CATALOG-20261221" } },
    });
    expect(resolvePluginPin(pin, "candidate_funnel", {
      ...PLUGIN_CATALOG,
      plugins: PLUGIN_CATALOG.plugins.map((entry) =>
        entry.plugin_id === pin.plugin_id && entry.plugin_version === pin.plugin_version
          ? { ...entry, status: "revoked" } : entry),
    })).toEqual({ ok: false, reason: "revoked" });

    const base = makeCanonicalPluginWidgetSpecV2_2();
    const validate = (plugin: typeof pin, registry: typeof base.dependency_pins.registry = { version, checksum }) =>
      validateWidgetSpecAgainstRegistry({
        ...base,
        registry_version: registry.version,
        registry_checksum: registry.checksum,
        plugin: { ...plugin, config: {} },
        dependency_pins: { registry, plugin },
      });
    for (const release of previous.approved_versions!) {
      expect(validate({ plugin_id: pin.plugin_id, ...release }).ok).toBe(true);
    }
    expect(validate(pin).ok).toBe(true);
    expect(validate({ ...pin, plugin_version: "1.3.0" })).toMatchObject({ ok: false, code: "PIN_MISMATCH" });
    expect(validate({ ...pin, host_api_version: "1.0.1" })).toMatchObject({ ok: false, code: "PIN_MISMATCH" });
    for (const artifact_digest of [source_digest, previous.artifact_digest]) {
      expect(validate({ ...pin, artifact_digest })).toMatchObject({ ok: false, code: "PLUGIN_DIGEST_MISMATCH" });
    }
    expect(validate(pin, base.dependency_pins.registry)).toMatchObject({
      ok: false, code: "PLUGIN_DIGEST_MISMATCH",
    });
  });

  it("admits only exact approved plugin releases for a v4-pinned candidate_funnel", () => {
    const checksum = `sha256:${AGORA_WIDGET_CONTRACT_HASHES.widgetRegistryV4}` as const;
    const descriptor = getWidgetRegistryEntry("candidate_funnel", WIDGET_REGISTRY_V4_VERSION)!
      .plugin!;
    const releases = descriptor.approved_versions!;
    expect(releases.map((release) => release.plugin_version)).toEqual(["1.0.0", "1.1.0"]);

    const validate = (pin: (typeof releases)[number], pluginId = descriptor.plugin_id) => {
      const plugin = { plugin_id: pluginId, ...pin };
      return validateWidgetSpecV2_1AgainstRegistry({
        spec_version: "2.1",
        widget_id: "widget-funnel",
        widget_type: "candidate_funnel",
        title: "Funnel",
        registry_version: "widget_registry.v4",
        registry_checksum: checksum,
        data_source_id: "agora.candidate.members",
        query: {},
        render_mode: "plugin",
        renderer_adapter: "plugin",
        plugin: { ...plugin, config: {} },
        dependency_pins: { registry: { version: "widget_registry.v4", checksum }, plugin },
        sensitivity: "user_private",
        interactions: [],
      } as unknown as WidgetSpecV2_1);
    };

    for (const release of releases) {
      expect(validate(release)).toEqual(expect.objectContaining({ ok: true }));
    }
    const [older, latest] = releases;
    // The plugin adapter is never rendered through the chart adapters.
    expect(
      resolveChartRendererAdapter({
        spec: { spec_version: "1.0", kind: "bar", encodings: {} },
        widgetType: "candidate_funnel",
        registryVersion: "widget_registry.v4",
        registryChecksum: checksum,
        rendererAdapter: "plugin",
      }),
    ).toMatchObject({ ok: false, code: "RENDERER_ADAPTER_UNAVAILABLE" });
    // Digest of one approved release never authorizes another version.
    expect(validate({ ...older, artifact_digest: latest.artifact_digest })).toMatchObject({
      ok: false,
      code: "PLUGIN_DIGEST_MISMATCH",
    });
    expect(validate({ ...latest, plugin_version: "9.9.9" })).toMatchObject({
      ok: false,
      code: "PIN_MISMATCH",
    });
    expect(validate({ ...older, host_api_version: "2.0.0" })).toMatchObject({
      ok: false,
      code: "PIN_MISMATCH",
    });
    expect(validate(latest, "unapproved-plugin")).toMatchObject({
      ok: false,
      code: "PIN_MISMATCH",
    });
  });

  it("keeps 2.1 params and 2.0 args exclusive in both widget and chart interactions", () => {
    const widget = makeCanonicalVegaWidgetSpecV2_2();
    const action = { kind: "open_candidate", params: { id: "c1" } } as const;
    widget.interactions = [action];
    widget.chart_spec.interactions = [action];
    expect(validateWidgetSpecAgainstRegistry(widget).ok).toBe(true);
    const legacy = baseWidgetV21();
    for (const invalid of [
      { kind: action.kind, args: action.params },
      { kind: action.kind, payload: action.params },
      { ...action, args: action.params },
      { ...action, params: { id: "c1", extra: 1 } },
      { ...action, params: { id: "javascript:alert(1)" } },
    ]) {
      const interactions = [invalid];
      expect(validateWidgetSpecAgainstRegistry(JSON.parse(JSON.stringify({ ...widget, interactions }))).ok).toBe(false);
      expect(validateChartSpecGrammar(JSON.parse(JSON.stringify({ ...widget.chart_spec, interactions })))).toBeTruthy();
    }
    expect(validateChartSpecGrammar({ ...legacy.chart_spec, interactions: [action] })).toMatchObject({
      code: "SCHEMA_ADDITIONAL_PROPERTY",
    });
    for (const mixed of [
      { ...legacy, chart_spec: widget.chart_spec },
      { ...widget, chart_spec: legacy.chart_spec },
    ]) {
      expect(validateWidgetSpecAgainstRegistry(JSON.parse(JSON.stringify(mixed)))).toMatchObject({
        ok: false, code: "CHART_VERSION_MISMATCH",
      });
    }
  });

  it("rejects unpinned, floating or contradictory Registry, Vega and plugin tuples", () => {
    const widget = makeCanonicalVegaWidgetSpecV2_2("overlay", { registryVersion: WIDGET_REGISTRY_V4_VERSION });
    expect(validateWidgetSpecAgainstRegistry(widget).ok).toBe(true);
    const pins = widget.dependency_pins;
    for (const overrides of [
      { spec_version: "2.3" },
      { registry_version: "latest" },
      { registry_checksum: undefined },
      { dependency_pins: undefined },
      { dependency_pins: { ...pins, registry: { ...pins.registry, version: "widget_registry.v3" } } },
      { dependency_pins: { registry: pins.registry } },
      { renderer_adapter: "echarts" },
      { renderer_adapter: undefined, dependency_pins: { registry: pins.registry } },
      ...Object.keys(pins.vega).flatMap((key) =>
        [undefined, "latest", "^6.0.0", "0.0.1"].map((value) => ({
          dependency_pins: { ...pins, vega: { ...pins.vega, [key]: value } },
        })),
      ),
    ]) {
      expect(validateWidgetSpecAgainstRegistry(JSON.parse(JSON.stringify({ ...widget, ...overrides }))).ok).toBe(false);
    }
    const plugin = makeCanonicalPluginWidgetSpecV2_2("1.1.0");
    expect(validateWidgetSpecAgainstRegistry(plugin).ok).toBe(true);
    for (const dep of [undefined, { ...plugin.dependency_pins.plugin, plugin_version: "latest" },
      makeCanonicalPluginWidgetSpecV2_2("1.0.0").dependency_pins.plugin]) {
      expect(validateWidgetSpecAgainstRegistry({
        ...plugin, dependency_pins: { ...plugin.dependency_pins, plugin: dep },
      })).toMatchObject({ ok: false, code: "PIN_MISMATCH" });
    }
    expect(validateWidgetSpecAgainstRegistry({
      ...plugin, plugin: { ...plugin.plugin, config: { unknown: true } },
    }).ok).toBe(false);
  });

  it("requires the Factor rule digest and evaluator identity and respects the existing row budget", () => {
    const widget = makeCanonicalFactorWidgetSpecV2_2();
    expect(validateWidgetSpecAgainstRegistry(widget).ok).toBe(true);
    for (const change of [
      { rule_digest: "latest" },
      { rule_digest: undefined },
      { rule_digest: "sha256:" + "7".repeat(64) },
      { evaluator_semantics_version: "latest" },
      { evaluator_semantics_version: undefined },
    ]) {
      const query = { ...widget.query, ...change };
      expect(validateWidgetSpecAgainstRegistry(JSON.parse(JSON.stringify({ ...widget, query })))).toMatchObject({
        ok: false, code: "PIN_MISMATCH",
      });
    }
    const ordinary = makeCanonicalVegaWidgetSpecV2_2();
    expect(validateWidgetSpecAgainstRegistry({ ...ordinary, query: { limit: 10001 } }).ok).toBe(false);
    expect(validateWidgetSpecAgainstRegistry({ ...ordinary, query: { limit: 10000 } }).ok).toBe(true);
  });

  it("exports the ChartSpec allowlists without omissions", () => {
    expect(CHART_SPEC_KINDS).toHaveLength(13);
    expect(CHART_ENCODING_CHANNELS).toHaveLength(18);
    expect(CHART_TRANSFORM_TYPES).toHaveLength(16);
    expect(WIDGET_INTERACTION_KINDS).toHaveLength(15);
    expect(chartRendererForKind("metric")).toBe("echarts");
    expect(chartRendererForKind("line")).toBe("echarts");
    expect(chartRendererForKind("area")).toBe("echarts");
    expect(chartRendererForKind("bar")).toBe("echarts");
    expect(chartRendererForKind("network")).toBe("echarts");
    expect(chartRendererForKind("timeline")).toBe("builtin");
  });

  it("loads pinned registry releases only and rejects latest or unknown versions explicitly", () => {
    const v1 = loadWidgetRegistry("widget_registry.v1");
    expect(v1.ok).toBe(true);
    if (v1.ok) {
      expect(v1.checksum).toBe(`sha256:${AGORA_WIDGET_CONTRACT_HASHES.widgetRegistryV1}`);
    }

    const v2 = loadWidgetRegistry("widget_registry.v2");
    expect(v2.ok).toBe(true);
    if (v2.ok) {
      expect(v2.checksum).toBe(`sha256:${AGORA_WIDGET_CONTRACT_HASHES.widgetRegistryV2}`);
    }

    const v3 = loadWidgetRegistry("widget_registry.v3");
    expect(v3.ok).toBe(true);
    if (v3.ok) {
      expect(v3.checksum).toBe(`sha256:${AGORA_WIDGET_CONTRACT_HASHES.widgetRegistryV3}`);
    }

    for (const invalid of ["latest", "widget_registry.v6", ""]) {
      expect(loadWidgetRegistry(invalid)).toMatchObject({
        ok: false,
        state: "compatibility_unavailable",
        code: "REGISTRY_VERSION_UNSUPPORTED",
      });
      expect(getWidgetRegistryEntryForVersion("strategy_status_summary", invalid)).toMatchObject({
        ok: false,
        state: "compatibility_unavailable",
        code: "REGISTRY_VERSION_UNSUPPORTED",
      });
    }
  });

  it("supports pin-aware v1/v2/v3 lookup with prefixed sha256 exact-byte verification", () => {
    const v1Pin = `sha256:${sha256(registryV1Path)}`;
    const v2Pin = "sha256:b0fc1962165f85580ad9115f9177dc1c524e1e3436674ac48f3d12f9d2b06225";
    const v3Pin = "sha256:54c230d014705382632182bbec96571fa4165588c9cf82089a18941d46502e2f";
    const staleMutatedV2Pin =
      "sha256:a58865fa5718983e180de851840f375cb5ea91c3a9418807964157155b3ccd28";

    // v1 pin validation
    const r1 = resolveWidgetRegistryPin("widget_registry.v1", v1Pin);
    expect(r1.ok).toBe(true);
    if (r1.ok) {
      expect(r1.entriesByType.size).toBe(42);
    }

    // v2 pin re-validation against restored exact 42-entry bytes
    const r2 = resolveWidgetRegistryPin("widget_registry.v2", v2Pin);
    expect(r2.ok).toBe(true);
    if (r2.ok) {
      expect(r2.entriesByType.size).toBe(42);
      expect(r2.entriesByType.has("factor_series")).toBe(false);
    }
    expect(resolveWidgetRegistryPin("widget_registry.v2", staleMutatedV2Pin)).toMatchObject({
      ok: false,
      code: "REGISTRY_CHECKSUM_MISMATCH",
    });
    expect(
      getWidgetRegistryEntryForPin("factor_series", "widget_registry.v2", v2Pin),
    ).toMatchObject({ ok: true, version: "widget_registry.v2", entry: undefined });

    // v3 pin validation against immutable 43-entry bytes
    const r3 = resolveWidgetRegistryPin("widget_registry.v3", v3Pin);
    expect(r3.ok).toBe(true);
    if (r3.ok) {
      expect(r3.entriesByType.size).toBe(43);
      expect(r3.entriesByType.has("factor_series")).toBe(true);
    }
    const factorEntry = getWidgetRegistryEntryForPin("factor_series", "widget_registry.v3", v3Pin);
    expect(factorEntry.ok).toBe(true);
    if (factorEntry.ok) {
      expect(factorEntry.entry?.widget_type).toBe("factor_series");
      expect(factorEntry.checksum).toBe(v3Pin);
    }

    // Cross-version checksum mismatch fails closed
    expect(resolveWidgetRegistryPin("widget_registry.v3", v2Pin)).toMatchObject({
      ok: false,
      code: "REGISTRY_CHECKSUM_MISMATCH",
    });
    expect(resolveWidgetRegistryPin("widget_registry.v2", v3Pin)).toMatchObject({
      ok: false,
      code: "REGISTRY_CHECKSUM_MISMATCH",
    });

    // Unprefixed raw hex fails closed (prefixed sha256: required)
    expect(
      resolveWidgetRegistryPin(
        "widget_registry.v2",
        "b0fc1962165f85580ad9115f9177dc1c524e1e3436674ac48f3d12f9d2b06225",
      ),
    ).toMatchObject({
      ok: false,
      code: "REGISTRY_CHECKSUM_MALFORMED",
    });

    // latest / unsupported versions fail closed
    for (const badVersion of ["latest", "widget_registry.v6", ""]) {
      expect(resolveWidgetRegistryPin(badVersion, v3Pin)).toMatchObject({
        ok: false,
        state: "compatibility_unavailable",
        code: "REGISTRY_VERSION_UNSUPPORTED",
      });
    }
  });

  it("preserves legacy WidgetSpec 2.0 / ChartSpec 1.0 compatibility", () => {
    expect(validateWidgetSpecAgainstRegistry(baseWidget())).toMatchObject({
      ok: true,
      registry_version: "widget_registry.v1",
    });
    expect(validateWidgetSpecAgainstRegistry(baseWidget({ widget_type: "not_registered" }))).toMatchObject({
      ok: false,
      code: "UNKNOWN_WIDGET_TYPE",
    });
    expect(validateWidgetSpecAgainstRegistry(baseWidget({ data_source_id: "/bff/agora/custom" }))).toMatchObject({
      ok: false,
      code: "UNAPPROVED_DATA_SOURCE",
    });
  });

  it("blocks chart, transform, interaction, and sensitivity deviations on WidgetSpec 2.0", () => {
    expect(
      validateWidgetSpecAgainstRegistry(
        baseWidget({
          chart_spec: { spec_version: "1.0", kind: "network", encodings: { source: { field: "a", type: "nominal" } } },
        }),
      ),
    ).toMatchObject({ ok: false, code: "UNAPPROVED_CHART_KIND" });

    expect(
      validateWidgetSpecAgainstRegistry(
        baseWidget({
          chart_spec: {
            spec_version: "1.0",
            kind: "metric",
            encodings: { y: { field: "status", type: "nominal" } },
            transforms: [{ type: "rolling_sum", params: { field: "status" } }],
          },
        }),
      ),
    ).toMatchObject({ ok: false, code: "UNAPPROVED_TRANSFORM" });

    expect(
      validateWidgetSpecAgainstRegistry(
        baseWidget({
          interactions: [{ kind: "place_order", params: { symbol: "AAPL" } }] as unknown as WidgetSpecV2["interactions"],
        }),
      ),
    ).toMatchObject({ ok: false, code: "UNAPPROVED_INTERACTION" });

    expect(validateWidgetSpecAgainstRegistry(baseWidget({ sensitivity: "public_market" }))).toMatchObject({
      ok: false,
      code: "SENSITIVITY_DOWNGRADE",
    });
  });

  it("accepts valid WidgetSpec 2.1 pinned to widget_registry.v2 and rejects mismatches/unsupported versions", () => {
    expect(validateWidgetSpecAgainstRegistry(baseWidgetV21())).toMatchObject({
      ok: true,
      registry_version: "widget_registry.v2",
    });

    // Unknown WidgetSpec version -> compatibility_unavailable (no silent downgrade)
    expect(
      validateWidgetSpecAgainstRegistry({
        ...baseWidgetV21(),
        spec_version: "2.5",
      } as unknown as WidgetSpecV2_1),
    ).toMatchObject({
      ok: false,
      state: "compatibility_unavailable",
      code: "SPEC_VERSION_UNSUPPORTED",
    });

    // Latest or unknown registry version -> compatibility_unavailable (no latest resolution)
    expect(
      validateWidgetSpecAgainstRegistry({
        ...baseWidgetV21(),
        registry_version: "latest",
      } as unknown as WidgetSpecV2_1),
    ).toMatchObject({
      ok: false,
      state: "compatibility_unavailable",
      code: "REGISTRY_VERSION_UNSUPPORTED",
    });

    // Registry checksum mismatch
    expect(
      validateWidgetSpecAgainstRegistry(
        baseWidgetV21({
          registry_checksum: `sha256:${"0".repeat(64)}`,
        }),
      ),
    ).toMatchObject({ ok: false, code: "REGISTRY_CHECKSUM_MISMATCH" });

    // Dependency pin mismatch
    expect(
      validateWidgetSpecAgainstRegistry(
        baseWidgetV21({
          dependency_pins: {
            registry: {
              version: "widget_registry.v1",
              checksum: contractSnapshot.widget_registry.releases["widget_registry.v2"].sha256,
            },
          },
        }),
      ),
    ).toMatchObject({ ok: false, code: "PIN_MISMATCH" });

    // render_mode mismatch
    expect(
      validateWidgetSpecAgainstRegistry(
        baseWidgetV21({
          render_mode: "builtin",
        }),
      ),
    ).toMatchObject({ ok: false, code: "RENDERER_MISMATCH" });

    // Disallowed renderer_adapter
    expect(
      validateWidgetSpecAgainstRegistry(
        baseWidgetV21({
          renderer_adapter: "vega_lite",
        }),
      ),
    ).toMatchObject({ ok: false, code: "ADAPTER_NOT_ALLOWED" });

    // Mixed lineage: WidgetSpec 2.1 carrying ChartSpec 1.0
    expect(
      validateWidgetSpecAgainstRegistry(
        baseWidgetV21({
          chart_spec: {
            spec_version: "1.0",
            kind: "metric",
            encodings: { y: { field: "status", type: "nominal" } },
          } as unknown as ChartSpecV2,
        }),
      ),
    ).toMatchObject({ ok: false, code: "CHART_VERSION_MISMATCH" });

    // Fabricated authority key in query
    expect(
      validateWidgetSpecAgainstRegistry(
        baseWidgetV21({
          query: { filters: { broker: "shioaji_live" } },
        }),
      ),
    ).toMatchObject({ ok: false, code: "CHART_FORBIDDEN_EXPRESSION" });
  });

  it("rejects all SD_FREEZE §2.1 ChartSpec 2.0 negative fixtures", () => {
    const validLeaf: ChartSpecV2 = {
      spec_version: "2.0",
      chart: {
        node_type: "leaf",
        node_id: "root",
        kind: "line",
        encodings: {
          x: { field: "ts", type: "temporal" },
          y: { field: "close", type: "quantitative" },
        },
      },
    };
    expect(validateChartSpecV2Grammar(validLeaf)).toBeNull();

    // neg.unknown_top_prop
    expect(
      validateChartSpecV2Grammar({ ...validLeaf, vega: {} } as unknown as ChartSpecV2),
    ).toMatchObject({ code: "SCHEMA_ADDITIONAL_PROPERTY" });

    // neg.depth5
    const depth5: ChartSpecV2 = {
      spec_version: "2.0",
      chart: {
        node_type: "layer",
        node_id: "l1",
        children: [
          {
            node_type: "layer",
            node_id: "l2",
            children: [
              {
                node_type: "layer",
                node_id: "l3",
                children: [
                  {
                    node_type: "layer",
                    node_id: "l4",
                    children: [
                      {
                        node_type: "leaf",
                        node_id: "leaf5",
                        kind: "line",
                        encodings: { x: { field: "ts", type: "temporal" } },
                      },
                    ],
                  },
                ],
              },
            ],
          },
        ],
      },
    };
    expect(validateChartSpecV2Grammar(depth5)).toMatchObject({ code: "CHART_DEPTH_EXCEEDED" });

    // neg.leaf9
    const leaf = (id: string) => ({
      node_type: "leaf" as const,
      node_id: id,
      kind: "line" as const,
      encodings: { x: { field: "ts", type: "temporal" as const } },
    });
    const leaf9: ChartSpecV2 = {
      spec_version: "2.0",
      chart: {
        node_type: "concat",
        node_id: "root",
        direction: "horizontal",
        children: [
          {
            node_type: "layer",
            node_id: "g1",
            children: [leaf("a1"), leaf("a2"), leaf("a3"), leaf("a4"), leaf("a5")],
          },
          {
            node_type: "layer",
            node_id: "g2",
            children: [leaf("b1"), leaf("b2"), leaf("b3"), leaf("b4")],
          },
        ],
      },
    };
    expect(validateChartSpecV2Grammar(leaf9)).toMatchObject({ code: "CHART_LEAF_LIMIT_EXCEEDED" });

    // neg.dup_node_id
    const dupId: ChartSpecV2 = {
      spec_version: "2.0",
      chart: {
        node_type: "layer",
        node_id: "root",
        children: [leaf("price"), leaf("price")],
      },
    };
    expect(validateChartSpecV2Grammar(dupId)).toMatchObject({ code: "CHART_NODE_ID_DUPLICATE" });

    // neg.expression (field datum.x*2 and transforms[].params.expr)
    expect(
      validateChartSpecV2Grammar({
        spec_version: "2.0",
        chart: {
          node_type: "leaf",
          node_id: "root",
          kind: "line",
          encodings: { x: { field: "datum.x*2", type: "quantitative" } },
        },
      }),
    ).toMatchObject({ code: "CHART_FORBIDDEN_EXPRESSION" });
    expect(
      validateChartSpecV2Grammar({
        spec_version: "2.0",
        chart: {
          node_type: "leaf",
          node_id: "root",
          kind: "line",
          encodings: { x: { field: "ts", type: "temporal" } },
          transforms: [{ type: "filter", params: { expr: "datum.x > 0" } }],
        },
      }),
    ).toMatchObject({ code: "CHART_FORBIDDEN_EXPRESSION" });

    // neg.url (options.logo = https://...)
    expect(
      validateChartSpecV2Grammar({
        spec_version: "2.0",
        chart: {
          node_type: "leaf",
          node_id: "root",
          kind: "line",
          encodings: { x: { field: "ts", type: "temporal" } },
          options: { logo: "https://example.invalid/x.png" } as unknown as NonNullable<
            Extract<ChartSpecV2["chart"], { node_type: "leaf" }>["options"]
          >,
        },
      }),
    ).toMatchObject({ code: "SCHEMA_ADDITIONAL_PROPERTY" });

    // neg.v1_params on ChartSpec 2.0 interaction
    expect(
      validateChartSpecV2Grammar({
        ...validLeaf,
        interactions: [
          { kind: "cross_highlight", params: { group_id: "g1" } },
        ] as unknown as ChartSpecV2["interactions"],
      }),
    ).toMatchObject({ code: "SCHEMA_ADDITIONAL_PROPERTY" });

    // neg.field_not_in_registry
    expect(
      validateWidgetSpecAgainstRegistry(
        baseWidgetV21({
          chart_spec: {
            spec_version: "2.0",
            chart: {
              node_type: "leaf",
              node_id: "root",
              kind: "metric",
              encodings: { y: { field: "unregistered_secret_field", type: "nominal" } },
            },
          },
        }),
      ),
    ).toMatchObject({ ok: false, code: "FIELD_NOT_REGISTERED" });

    // neg.unknown_version
    expect(
      validateChartSpecGrammar({
        spec_version: "2.5",
        chart: validLeaf.chart,
      } as unknown as ChartSpecV2),
    ).toMatchObject({
      state: "compatibility_unavailable",
      code: "SPEC_VERSION_UNSUPPORTED",
    });
  });

  it("supports SD_FREEZE §3 round-trip fixtures (params, legacy payload decode, v1->2.0 preview)", () => {
    // 1. Canonical v1 record with params -> valid v1
    const canonicalV1: ChartSpecV1 = {
      spec_version: "1.0",
      kind: "metric",
      encodings: {
        y: { field: "status", type: "nominal" },
        label: { field: "strategy_id", type: "nominal" },
      },
      click_action: { kind: "open_strategy", params: { strategy_id: "strat-001" } },
      options: { legend: true },
    };
    expect(validateChartSpecGrammar(canonicalV1)).toBeNull();

    // 2. Legacy FE record with click_action.payload -> decode -> canonical params, no payload
    const mapped = legacyClickActionToParams({
      kind: "open_evidence",
      payload: { evidence_id: "ev-42" },
    });
    expect(mapped).toEqual({ kind: "open_evidence", params: { evidence_id: "ev-42" } });
    expect("payload" in mapped).toBe(false);

    const decoded = decodeLegacyChartSpecV1({
      spec_version: "1.0",
      kind: "metric",
      encodings: canonicalV1.encodings,
      click_action: { kind: "open_evidence", payload: { evidence_id: "ev-42" } },
    });
    expect(decoded.ok).toBe(true);
    if (decoded.ok) {
      expect(decoded.migratedLegacyPayload).toBe(true);
      expect(decoded.spec.click_action).toEqual({
        kind: "open_evidence",
        params: { evidence_id: "ev-42" },
      });
      expect(validateChartSpecGrammar(decoded.spec)).toBeNull();
    }

    // Never silently downgrade unknown spec_version in decoder
    expect(decodeLegacyChartSpecV1({ spec_version: "2.5", kind: "metric", encodings: {} })).toMatchObject({
      ok: false,
      state: "compatibility_unavailable",
      code: "SPEC_VERSION_UNSUPPORTED",
    });

    // 3. Explicit v1 -> 2.0 migration preview (clean saveable case)
    const cleanPreview = previewMigrateChartSpecV1ToV2(canonicalV1);
    expect(cleanPreview.can_save).toBe(true);
    expect(cleanPreview.unsupported_fields).toEqual([]);
    expect(cleanPreview.preview).toEqual({
      spec_version: "2.0",
      chart: {
        node_type: "leaf",
        node_id: "root",
        kind: "metric",
        encodings: canonicalV1.encodings,
        options: { legend: true },
      },
      interactions: [{ kind: "open_strategy", args: { id: "strat-001" } }],
    });
    expect(validateChartSpecV2Grammar(cleanPreview.preview)).toBeNull();

    // 4. Unsupported v1 option keys are listed and block silent save
    const blockedPreview = previewMigrateChartSpecV1ToV2({
      ...canonicalV1,
      options: { legend: true, custom_legacy_theme: "dark" },
    });
    expect(blockedPreview.can_save).toBe(false);
    expect(blockedPreview.unsupported_fields).toContain("options.custom_legacy_theme");
    expect(validateChartSpecV2Grammar(blockedPreview.preview)).toBeNull();
  });

  it("lets a later bundle re-pin only the release manifest", () => {
    const manifest = "specs/agora/widget_registry.release.json";
    const frozen = "specs/agora/widget_registry.v3.json";
    const chain = [
      { bundle: { files: { [manifest]: "old", [frozen]: "old" } } },
      { bundle: { files: { [manifest]: "new", [frozen]: "new" } } },
    ];
    expect(isSupersededBundleMember(chain, 0, manifest)).toBe(true);
    expect(isSupersededBundleMember(chain, 1, manifest)).toBe(false);
    expect(isSupersededBundleMember(chain, 0, frozen)).toBe(false);
  });

  it("enforces CI byte/checksum drift guard on projected widget registry files", () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "registry-drift-"));
    try {
      const widgetsDir = path.join(tmpRoot, "src/agora/widgets");
      fs.mkdirSync(widgetsDir, { recursive: true });
      const manifestBytes = fs.readFileSync(releaseManifestPath);
      const manifestPath = path.join(widgetsDir, "registry.release.json");
      fs.writeFileSync(manifestPath, manifestBytes);
      const expected = {
        releaseManifest: {
          source_path: "services/control-plane/specs/agora/widget_registry.release.json",
          fe_path: "src/agora/widgets/registry.release.json",
          bytes: manifestBytes,
        },
        releaseFiles: WIDGET_REGISTRY_RELEASE_MANIFEST.releases.map(({ registry_version, file, sha256 }) => {
          const feRel = `src/agora/widgets/${file}`;
          const bytes = fs.readFileSync(feRel);
          fs.writeFileSync(path.join(tmpRoot, feRel), bytes);
          return { version: registry_version, sourceRel: `services/control-plane/specs/agora/${file}`, feRel, sha256, bytes };
        }),
      };

      expect(() => assertWidgetRegistryProjection(tmpRoot, expected)).not.toThrow();
      for (const { feRel, bytes } of expected.releaseFiles) {
        const file = path.join(tmpRoot, feRel);
        fs.appendFileSync(file, " ");
        expect(() => assertWidgetRegistryProjection(tmpRoot, expected)).toThrow(`${feRel} drifted`);
        fs.writeFileSync(file, bytes);
      }
      fs.appendFileSync(manifestPath, " ");
      expect(() => assertWidgetRegistryProjection(tmpRoot, expected)).toThrow("registry.release.json drifted");
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });
});
