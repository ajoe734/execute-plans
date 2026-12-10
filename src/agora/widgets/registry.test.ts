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
import contractSnapshot from "@/lib/bff-v1/agora/contract-snapshot.json";

import { assertWidgetRegistryProjection } from "../../../scripts/contract-drift-check.mjs";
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
  chartRendererForKind,
  decodeLegacyChartSpecV1,
  getActiveWidgetTypes,
  getWidgetRegistryEntryForVersion,
  legacyClickActionToParams,
  loadWidgetRegistry,
  previewMigrateChartSpecV1ToV2,
  validateChartSpecGrammar,
  validateChartSpecV2Grammar,
  validateWidgetSpecAgainstRegistry,
} from "./registry";

const registryV1Path = path.resolve(process.cwd(), "src/agora/widgets/widget_registry.v1.json");
const registryV2Path = path.resolve(process.cwd(), "src/agora/widgets/widget_registry.v2.json");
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
  it("matches the frozen v1 and canonical v2 registries verbatim", () => {
    const sourceV1 = JSON.parse(fs.readFileSync(registryV1Path, "utf8")) as typeof WIDGET_REGISTRY;
    const sourceV2 = JSON.parse(
      fs.readFileSync(registryV2Path, "utf8"),
    ) as typeof WIDGET_REGISTRY_V2;
    const sourceV1Types = sourceV1.entries.map((entry) => entry.widget_type).sort();
    const sourceV2Types = sourceV2.entries.map((entry) => entry.widget_type).sort();
    const frontendV1Types = WIDGET_REGISTRY.entries.map((entry) => entry.widget_type).sort();
    const frontendV2Types = WIDGET_REGISTRY_V2.entries.map((entry) => entry.widget_type).sort();

    expect(WIDGET_REGISTRY.entries).toHaveLength(WIDGET_REGISTRY_ENTRY_COUNT);
    expect(WIDGET_REGISTRY_V2.entries).toHaveLength(WIDGET_REGISTRY_V2_ENTRY_COUNT);
    expect(WIDGET_REGISTRY_V2.registry_version).toBe("widget_registry.v2");
    expect(WIDGET_REGISTRY_V2.supersedes).toBe("widget_registry.v1");
    expect(frontendV1Types).toEqual(sourceV1Types);
    expect(frontendV2Types).toEqual(sourceV2Types);
    expect(sourceV2Types).toEqual([...sourceV1Types, "factor_series"].sort());
    expect(getActiveWidgetTypes(WIDGET_REGISTRY_V1_VERSION).sort()).toEqual(sourceV1Types);
    expect(getActiveWidgetTypes(WIDGET_REGISTRY_V2_VERSION).sort()).toEqual(sourceV2Types);
    expect(new Set(frontendV1Types).size).toBe(WIDGET_REGISTRY_ENTRY_COUNT);
    expect(new Set(frontendV2Types).size).toBe(WIDGET_REGISTRY_V2_ENTRY_COUNT);
  });

  it("records exact canonical hashes for v1, v2, release manifest, and v3_1 schemas", () => {
    expect(sha256(registryV1Path)).toBe(AGORA_WIDGET_CONTRACT_HASHES.widgetRegistryV1);
    expect(sha256(registryV2Path)).toBe(AGORA_WIDGET_CONTRACT_HASHES.widgetRegistryV2);
    expect(sha256(releaseManifestPath)).toBe(AGORA_WIDGET_CONTRACT_HASHES.registryReleaseManifest);
    expect(WIDGET_REGISTRY_RELEASE_MANIFEST.releases).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          registry_version: "widget_registry.v1",
          sha256: `sha256:${sha256(registryV1Path)}`,
        }),
        expect.objectContaining({
          registry_version: "widget_registry.v2",
          sha256: `sha256:${sha256(registryV2Path)}`,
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
    expect(AGORA_WIDGET_CONTRACT_HASHES.widgetSpecV2_1).toBe(
      "75d2b042041f39ab2a17ec80d78318d02c0cdeef13ee796fbed497c1973fb559",
    );
    expect(AGORA_WIDGET_CONTRACT_HASHES.widgetRegistryV2Schema).toBe(
      "659ffc92d5ac789c7ad18be9939bef2c917af7bb16dd689a081c3825a3727031",
    );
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

    for (const invalid of ["latest", "widget_registry.v3", ""]) {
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

  it("enforces CI byte/checksum drift guard on projected widget registry files", () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "registry-drift-"));
    try {
      const widgetsDir = path.join(tmpRoot, "src/agora/widgets");
      fs.mkdirSync(widgetsDir, { recursive: true });
      const v1Bytes = fs.readFileSync(registryV1Path);
      const v2Bytes = fs.readFileSync(registryV2Path);
      const manifestBytes = fs.readFileSync(releaseManifestPath);
      fs.writeFileSync(path.join(widgetsDir, "widget_registry.v1.json"), v1Bytes);
      fs.writeFileSync(path.join(widgetsDir, "widget_registry.v2.json"), v2Bytes);
      fs.writeFileSync(path.join(widgetsDir, "registry.release.json"), manifestBytes);

      const expected = {
        releaseManifest: {
          source_path: "services/control-plane/specs/agora/widget_registry.release.json",
          fe_path: "src/agora/widgets/registry.release.json",
          bytes: manifestBytes,
        },
        releaseFiles: [
          {
            version: "widget_registry.v1",
            sourceRel: "services/control-plane/specs/agora/widget_registry.v1.json",
            feRel: "src/agora/widgets/widget_registry.v1.json",
            sha256: `sha256:${sha256(registryV1Path)}`,
            bytes: v1Bytes,
          },
          {
            version: "widget_registry.v2",
            sourceRel: "services/control-plane/specs/agora/widget_registry.v2.json",
            feRel: "src/agora/widgets/widget_registry.v2.json",
            sha256: `sha256:${sha256(registryV2Path)}`,
            bytes: v2Bytes,
          },
        ],
      };

      expect(() => assertWidgetRegistryProjection(tmpRoot, expected)).not.toThrow();

      // Tamper 1 byte in widget_registry.v2.json -> must fail closed
      fs.writeFileSync(
        path.join(widgetsDir, "widget_registry.v2.json"),
        Buffer.concat([v2Bytes, Buffer.from(" ")]),
      );
      expect(() => assertWidgetRegistryProjection(tmpRoot, expected)).toThrow(/drifted/i);
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });
});
