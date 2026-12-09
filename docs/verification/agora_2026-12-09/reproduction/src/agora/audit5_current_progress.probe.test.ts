/**
 * Read-only Dec 09 review probes. Product source and committed tests are unchanged.
 * Desired behavior assertions intentionally remain red when a delivery gap exists.
 * This is jsdom/node verification, not live BFF or browser end-to-end evidence.
 */
import fs from "node:fs";
import { afterAll, describe, expect, it, vi } from "vitest";
import {
  makeCanonicalFactorQueryV2,
  makeCanonicalFactorWidgetSpecV2_2,
  makeCanonicalVegaWidgetSpecV2_2,
  makeFactorWidgetSpec,
  makeReviewedPluginWidgetSpec,
  makeVegaWidgetSpec,
  PINNED_REGISTRY_V3_CHECKSUM,
} from "./library/fixtures/libraryContractFixtures";
import { validateTradingRoomWidgetSpec } from "./trading-room/workspaceValidation";
import { loadWidgetRegistry, validateWidgetSpecAgainstRegistry } from "./widgets/registry";
import { WidgetDataResolver, type WidgetDataQuery } from "./widgets/WidgetDataResolver";
import { PLUGIN_CATALOG } from "./plugins/catalog";
import { PluginHost } from "./plugins/PluginRuntime";
import { allowLookup } from "./plugins/pluginStatusTestkit";

const observations: Record<string, unknown> = {};
const record = <T,>(key: string, value: T): T => ((observations[key] = value), value);
afterAll(() => {
  fs.writeFileSync(
    "/workspace/scratch/cf851ce4a273/audit5_evidence/frontend/probe-observations.json",
    JSON.stringify(observations, null, 2) + "\n",
  );
});

describe("Current Workspace admission: actual production entry point", () => {
  it("control: ChartSpec 2.0 layered Vega is now admitted on Registry v3", () => {
    const result = record("workspace_vega_2_0", validateTradingRoomWidgetSpec(makeVegaWidgetSpec()));
    expect(result.ok).toBe(true);
  });
  it("control: ChartSpec 2.0 Factor is now admitted on Registry v3", () => {
    const result = record("workspace_factor_2_0", validateTradingRoomWidgetSpec(makeFactorWidgetSpec()));
    expect(result.ok).toBe(true);
  });
  it.each([
    ["vega", makeVegaWidgetSpec, makeCanonicalVegaWidgetSpecV2_2],
    ["factor", makeFactorWidgetSpec, makeCanonicalFactorWidgetSpecV2_2],
  ] as const)("published ChartSpec 2.1 %s reaches Workspace admission", (name, workspaceFactory, canonicalFactory) => {
    const canonical = canonicalFactory();
    const widget = { ...workspaceFactory(), chartSpec: canonical.chart_spec };
    const result = record(`workspace_${name}_2_1`, validateTradingRoomWidgetSpec(widget as never));
    expect(result.ok, JSON.stringify(result)).toBe(true);
  });
  it.each([
    ["vega", makeCanonicalVegaWidgetSpecV2_2],
    ["factor", makeCanonicalFactorWidgetSpecV2_2],
  ] as const)("published WidgetSpec 2.2 %s reaches canonical Registry validator", (name, factory) => {
    const result = record(`canonical_${name}_2_2`, validateWidgetSpecAgainstRegistry(factory() as never));
    expect(result.ok, JSON.stringify(result)).toBe(true);
  });
  it("negative control: Library's claimed reviewed plugin fixture is correctly rejected by the real Workspace", () => {
    const result = record("library_plugin_workspace_admission", validateTradingRoomWidgetSpec(makeReviewedPluginWidgetSpec()));
    expect(result).toMatchObject({ ok: false, code: "RENDERER_MISMATCH" });
  });
  it("Registry v3 contains no plugin renderer descriptor", () => {
    const loaded = loadWidgetRegistry("widget_registry.v3");
    expect(loaded.ok).toBe(true);
    if (!loaded.ok) throw new Error("Registry failed to load");
    const entries = [...loaded.entriesByType.values()];
    const plugins = entries.filter((entry) => entry.renderer === "plugin");
    record("registry_v3_renderer_counts", { all: entries.length, plugin: plugins.length });
    expect(plugins).toHaveLength(0);
  });
});

describe("Real reviewed bundled plugins, without replacing their loader or module", () => {
  for (const entry of PLUGIN_CATALOG.plugins) {
    const pin = { ...entry, config: {} };
    const create = (rows: Array<Record<string, unknown>>) => {
      const container = document.createElement("div");
      const onInteraction = vi.fn();
      const host = new PluginHost({
        container,
        pin,
        widgetType: entry.widget_type,
        registryVersion: "widget_registry.v3",
        data: { state: "ok", rows },
        size: { width: 320, height: 180 },
        theme: "dark",
        getStatus: () => allowLookup(pin),
        onInteraction,
      });
      return { host, container, onInteraction };
    };
    it(`bundled ${entry.plugin_version} renders canonical Registry status/count rows`, async () => {
      const { host, container } = create([{ status: "discovered", count: 2 }, { status: "shortlisted", count: 1 }]);
      try {
        const state = await host.mount();
        const count = container.querySelectorAll("button").length;
        record(`plugin_${entry.plugin_version}_canonical_rows`, { state, buttonCount: count, html: container.innerHTML });
        expect(state).toEqual({ status: "ready" });
        expect(count).toBe(2);
      } finally { host.dispose(); }
    });
    it(`paired control: bundled ${entry.plugin_version} renders old stage rows and should deliver canonical click`, async () => {
      const { host, container, onInteraction } = create([{ stage: "discovered", count: 2 }, { stage: "shortlisted", count: 1 }]);
      try {
        const state = await host.mount();
        const buttons = container.querySelectorAll("button");
        expect(state).toEqual({ status: "ready" });
        expect(buttons).toHaveLength(2);
        buttons[0].click();
        record(`plugin_${entry.plugin_version}_legacy_row_control_and_click`, { state, buttonCount: buttons.length, deliveredInteractions: onInteraction.mock.calls });
        expect(onInteraction).toHaveBeenCalledWith({ event_version: "1.0", kind: "filter_workspace", params: expect.any(Object) });
      } finally { host.dispose(); }
    });
  }
});

describe("Data V2 closed query must fail closed, not silently rewrite an invalid query", () => {
  const scope = { tenantId: "audit-tenant", userId: "audit-user", entitlementKey: "audit", registryVersion: "widget_registry.v3", registryChecksum: PINNED_REGISTRY_V3_CHECKSUM };
  const cases = [
    { name: "factor_unknown_field", widgetType: "factor_series", dataSource: "agora.factor.series", query: { ...makeCanonicalFactorQueryV2(), unsupported_extra: "must-not-disappear" } },
    { name: "factor_non_string_semantics", widgetType: "factor_series", dataSource: "agora.factor.series", query: { ...makeCanonicalFactorQueryV2(), evaluator_semantics_version: 9 } },
    { name: "ordinary_unknown_filter", widgetType: "candidate_ranking_table", dataSource: "agora.candidate.members", query: { strategy_id: "s1", filters: { region: "TW" } } },
    { name: "ordinary_invalid_limit", widgetType: "candidate_ranking_table", dataSource: "agora.candidate.members", query: { strategy_id: "s1", limit: -1 } },
  ];
  it.each(cases)("$name remains invalid instead of issuing a normalized successful request", async ({ name, widgetType, dataSource, query }) => {
    const queryFn = vi.fn<WidgetDataQuery>(async (wire) => ({
      widget_type: wire.widget_type, status: "ok", source: wire.data_source_id,
      as_of: "2026-12-09T00:00:00Z", cutoff: "2026-12-09T00:00:00Z", lineage: [],
      data: widgetType === "factor_series" ? { points: [{ timestamp: "2026-12-08", value: 1 }] } : { candidates: [{ candidate_id: "c1" }] },
      unavailable_reason: null,
    }));
    const out = await new WidgetDataResolver(queryFn).resolve(scope, { widgetType, dataSource, params: query });
    record(name, { input: query, wireRequests: queryFn.mock.calls.map(([wire]) => wire), output: out });
    expect(queryFn, "invalid fields must cause validation failure before query; silently deleting them hides INVALID_REQUEST").not.toHaveBeenCalled();
    expect(out.state).toBe("unavailable");
  });
});
