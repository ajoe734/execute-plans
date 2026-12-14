import React from "react";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as vega from "vega";
import { compile } from "vega-lite";
import { expressionInterpreter } from "vega-interpreter";

import { makeCanonicalVegaWidgetSpecV2_2 } from "@/agora/library/fixtures/libraryContractFixtures";
import i18n from "@/i18n";
import {
  VEGA_WIDGET_COPY,
  VEGA_WIDGET_I18N_KEYS,
  vegaWidgetCopy,
  vegaWidgetErrorToCopyKey,
} from "@/agora/i18n";
import type { ChartSpecV2 } from "@/lib/bff-v1/agora/types";
import { getWidgetRegistryEntry, WIDGET_REGISTRY_V2_VERSION } from "../registry";

import {
  applyPresentationTransforms,
  compareScalarNullsLast,
  compileChartSpecToVegaLite,
  HOST_DATASET_NAME,
  MAX_VEGA_FACET_CELLS,
  MAX_VEGA_PROJECTED_MARKS,
  MAX_VEGA_ROWS,
} from "./vegaLiteCompiler";
import {
  createSafeTextTooltipHandler,
  DENY_REMOTE_LOADER,
  formatUtcTimestampLabel,
  isValidGovernedUtcTimestamp,
  VegaRemoteLoaderDeniedError,
} from "./vegaLiteSecurity";
import {
  MAX_SELECTION_REQUERY_PER_SEC,
  SelectionSyncCoordinator,
} from "./selectionSync";
import { VEGA_DEPENDENCY_PINS } from "./types";
import { VegaLiteChartAdapter } from "./VegaLiteChartAdapter";

function sampleOhlcvRows(count = 5) {
  return Array.from({ length: count }, (_, idx) => {
    const day = String((idx % 28) + 1).padStart(2, "0");
    return {
      ts: `2026-11-${day}T${String(idx % 24).padStart(2, "0")}:00:00Z`,
      open: 100 + idx,
      high: 105 + idx,
      low: 98 + idx,
      close: idx === 1 ? 0 : idx === 2 ? null : 102 + idx,
      overlay: 101 + idx * 0.5,
      volume: 1000 + idx * 50,
      drawdown: idx === 1 ? 0 : -0.02 * idx,
      regime: idx % 2 === 0 ? "bull" : "bear",
      validity_reason: idx === 2 ? "MISSING_BAR" : "VALID",
    };
  });
}

function fourLeafCompositionSpec(): ChartSpecV2 {
  return {
    spec_version: "2.0",
    chart: {
      node_type: "concat",
      node_id: "root",
      direction: "vertical",
      children: [
        {
          node_type: "layer",
          node_id: "price_layer",
          children: [
            {
              node_type: "leaf",
              node_id: "price_line",
              kind: "line",
              encodings: {
                x: { field: "ts", type: "temporal" },
                y: { field: "close", type: "quantitative" },
              },
              tooltip_fields: ["ts", "close", "validity_reason"],
            },
            {
              node_type: "leaf",
              node_id: "overlay_line",
              kind: "line",
              encodings: {
                x: { field: "ts", type: "temporal" },
                y: { field: "overlay", type: "quantitative" },
              },
            },
          ],
        },
        {
          node_type: "leaf",
          node_id: "volume_bar",
          kind: "bar",
          encodings: {
            x: { field: "ts", type: "temporal" },
            y: { field: "volume", type: "quantitative" },
          },
        },
        {
          node_type: "leaf",
          node_id: "drawdown_area",
          kind: "area",
          encodings: {
            x: { field: "ts", type: "temporal" },
            y: { field: "drawdown", type: "quantitative" },
          },
        },
      ],
    },
    selections: [
      {
        selection_id: "time_window",
        type: "interval",
        fields: ["ts"],
        encodings: ["x"],
        resolve: "global",
        group_id: "sync_main",
      },
    ],
  };
}

describe("Vega-Lite adapter security, compiler, runtime, selection sync, and i18n (SD_FREEZE_VEGA_LITE)", () => {
  afterEach(() => {
    cleanup();
  });

  it("pins exact compatible Vega tuple and enforces DENY_REMOTE_LOADER across all URI schemes", async () => {
    expect(VEGA_DEPENDENCY_PINS).toEqual({
      vega_lite: "6.5.0",
      vega: "6.4.0",
      vega_interpreter: "2.3.2",
    });

    const hostileUris = [
      "https://evil.example.com/data.json",
      "http://127.0.0.1:8080/internal",
      "//cdn.example.com/chart.json",
      "/bff/agora/secret",
      "relative/data.csv",
      "data:text/html,<script>alert(1)</script>",
      "blob:https://app.dev.mvl-cap.tw/1234",
      "file:///etc/passwd",
    ];

    for (const uri of hostileUris) {
      await expect(DENY_REMOTE_LOADER.load(uri)).rejects.toThrow(VegaRemoteLoaderDeniedError);
      await expect(DENY_REMOTE_LOADER.sanitize(uri, { context: "href" })).rejects.toThrow(
        VegaRemoteLoaderDeniedError,
      );
      await expect(DENY_REMOTE_LOADER.http(uri)).rejects.toThrow(VegaRemoteLoaderDeniedError);
      await expect(DENY_REMOTE_LOADER.file(uri)).rejects.toThrow(VegaRemoteLoaderDeniedError);
    }
  });

  it("runs both ChartSpec 2.1 layers with a brush through the CSP-safe View", async () => {
    const widget = makeCanonicalVegaWidgetSpecV2_2("overlay", { registryVersion: "widget_registry.v4" });
    const spec = widget.chart_spec!;
    const snapshot = JSON.stringify(spec);
    const rows = [
      { trade_date: "2026-12-05T00:00:00Z", close: 100, cumulative_net_value: 1 },
      { trade_date: "2026-12-06T00:00:00Z", close: 105, cumulative_net_value: 3 },
    ];
    const registryEntry = getWidgetRegistryEntry(widget.widget_type, "widget_registry.v4");
    expect(compileChartSpecToVegaLite({ spec, rows, registryEntry, width: 480, height: 240 })).toMatchObject({
      ok: true,
      selections: [{ selectionId: "trade_date_brush", groupId: "desk_sync" }],
      stats: { rowCount: 2, leafCount: 2 },
    });
    const onTelemetry = vi.fn();
    render(<VegaLiteChartAdapter spec={spec} rows={rows} height={240} registryEntry={registryEntry}
      onTelemetry={onTelemetry} />);
    await waitFor(() => expect(onTelemetry).toHaveBeenCalledWith(expect.objectContaining({
      leafCount: 2, rowCount: 2,
    })));
    expect(JSON.stringify(spec)).toBe(snapshot);
  });

  it("compiles all allowed kinds (including candlestick & timeline) and executes through vega-interpreter AST with zero network calls", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const rows = sampleOhlcvRows(6);
    const frozenInputSnapshot = JSON.stringify(rows);

    const specs: ChartSpecV2[] = [
      fourLeafCompositionSpec(),
      {
        spec_version: "2.0",
        chart: {
          node_type: "leaf",
          node_id: "candles",
          kind: "candlestick",
          encodings: {
            time: { field: "ts", type: "temporal" },
            open: { field: "open", type: "quantitative" },
            high: { field: "high", type: "quantitative" },
            low: { field: "low", type: "quantitative" },
            close: { field: "close", type: "quantitative" },
          },
        },
      },
      {
        spec_version: "2.0",
        chart: {
          node_type: "leaf",
          node_id: "events",
          kind: "timeline",
          encodings: {
            time: { field: "ts", type: "temporal" },
            y: { field: "regime", type: "nominal" },
          },
        },
      },
      {
        spec_version: "2.0",
        chart: {
          node_type: "facet",
          node_id: "regime_facet",
          facet: { field: "regime", type: "nominal" },
          child: {
            node_type: "leaf",
            node_id: "scatter_leaf",
            kind: "scatter",
            encodings: {
              x: { field: "open", type: "quantitative" },
              y: { field: "close", type: "quantitative" },
            },
          },
        },
      },
      {
        spec_version: "2.0",
        chart: {
          node_type: "leaf",
          node_id: "stacked",
          kind: "stacked_bar",
          encodings: {
            x: { field: "ts", type: "temporal" },
            y: { field: "volume", type: "quantitative" },
            color: { field: "regime", type: "nominal" },
          },
          options: { stacked: true, palette_ref: "default" },
        },
      },
      {
        spec_version: "2.0",
        chart: {
          node_type: "leaf",
          node_id: "heat",
          kind: "heatmap",
          encodings: {
            x: { field: "ts", type: "temporal" },
            y: { field: "regime", type: "nominal" },
            color: { field: "volume", type: "quantitative" },
          },
        },
      },
    ];

    for (const spec of specs) {
      const compiled = compileChartSpecToVegaLite({ spec, rows });
      expect(compiled.ok).toBe(true);
      if (!compiled.ok) continue;

      // Single host dataset only, UTC scale on temporal axes.
      expect((compiled.vegaLiteSpec as { data?: { name?: string } }).data).toEqual({
        name: HOST_DATASET_NAME,
      });
      const vgSpec = compile(compiled.vegaLiteSpec).spec;
      const runtime = vega.parse(vgSpec, undefined, { ast: true });
      const view = new vega.View(runtime, {
        expr: expressionInterpreter,
        loader: DENY_REMOTE_LOADER,
        renderer: "none",
      });
      view.change(
        HOST_DATASET_NAME,
        vega
          .changeset()
          .remove(() => true)
          .insert(compiled.preparedRows),
      );
      await view.runAsync();
      const loaded = view.data(HOST_DATASET_NAME) as Array<Record<string, unknown>>;
      expect(loaded).toHaveLength(rows.length);
      // Verify finite zero and explicit null preservation.
      expect(loaded[1]?.close).toBe(0);
      expect(loaded[2]?.close).toBeNull();
      view.finalize();
    }

    // Defensive copy invariant: caller's rows were never mutated.
    expect(JSON.stringify(rows)).toBe(frozenInputSnapshot);
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });

  it("rejects unsupported kinds, forbidden transforms, raw Vega keys, conflicting timeline bindings, and zone-less timestamps", () => {
    const rows = sampleOhlcvRows(3);

    // Unsupported kinds under Vega -> UNSUPPORTED_VEGA_KIND.
    for (const badKind of ["network", "sankey", "gauge", "metric", "table"] as const) {
      const res = compileChartSpecToVegaLite({
        spec: {
          spec_version: "2.0",
          chart: {
            node_type: "leaf",
            node_id: "bad_leaf",
            kind: badKind,
            encodings: {
              x: { field: "ts", type: "temporal" },
              y: { field: "close", type: "quantitative" },
            },
          },
        },
        rows,
      });
      expect(res).toMatchObject({ ok: false, code: "UNSUPPORTED_VEGA_KIND" });
    }

    // Financial/statistical transforms must be rejected, never silently skipped.
    for (const forbiddenTransform of [
      "rolling_mean",
      "rolling_sum",
      "percent_change",
      "zscore",
      "normalize",
      "winsorize",
      "aggregate",
      "window",
      "rank",
      "percentile",
      "bucket",
      "time_bucket",
      "join_by_key",
    ] as const) {
      const res = compileChartSpecToVegaLite({
        spec: {
          spec_version: "2.0",
          chart: {
            node_type: "leaf",
            node_id: "t_leaf",
            kind: "line",
            encodings: {
              x: { field: "ts", type: "temporal" },
              y: { field: "close", type: "quantitative" },
            },
            transforms: [{ type: forbiddenTransform, params: { field: "close" } }],
          },
        },
        rows,
      });
      expect(res).toMatchObject({ ok: false, code: "UNSUPPORTED_VEGA_TRANSFORM" });
    }

    // Encoding-level aggregate is rejected in this initial subset.
    const aggEncRes = compileChartSpecToVegaLite({
      spec: {
        spec_version: "2.0",
        chart: {
          node_type: "leaf",
          node_id: "agg_leaf",
          kind: "bar",
          encodings: {
            x: { field: "regime", type: "nominal" },
            y: { field: "close", type: "quantitative", aggregate: "mean" },
          },
        },
      },
      rows,
    });
    expect(aggEncRes).toMatchObject({ ok: false, code: "UNSUPPORTED_VEGA_TRANSFORM" });

    // Conflicting timeline time + x bindings rejected.
    const conflictTimeline = compileChartSpecToVegaLite({
      spec: {
        spec_version: "2.0",
        chart: {
          node_type: "leaf",
          node_id: "tl_conflict",
          kind: "timeline",
          encodings: {
            time: { field: "ts", type: "temporal" },
            x: { field: "other_ts", type: "temporal" },
          },
        },
      },
      rows,
    });
    expect(conflictTimeline).toMatchObject({ ok: false, code: "INVALID_VEGA_SPEC" });

    // Zone-less timestamps rejected (SD_FREEZE_VEGA_LITE §4.3).
    expect(isValidGovernedUtcTimestamp("2026-12-08T09:30:00Z")).toBe(true);
    expect(isValidGovernedUtcTimestamp("2026-12-08")).toBe(true);
    expect(isValidGovernedUtcTimestamp("2026-12-08T09:30:00+08:00")).toBe(true);
    expect(isValidGovernedUtcTimestamp("2026-12-08T09:30:00")).toBe(false);

    const zonelessRes = compileChartSpecToVegaLite({
      spec: {
        spec_version: "2.0",
        chart: {
          node_type: "leaf",
          node_id: "utc_leaf",
          kind: "line",
          encodings: {
            x: { field: "ts", type: "temporal" },
            y: { field: "close", type: "quantitative" },
          },
        },
      },
      rows: [{ ts: "2026-12-08T09:30:00", close: 100 }],
    });
    expect(zonelessRes).toMatchObject({ ok: false, code: "VEGA_INVALID_TIMESTAMP" });
  });

  it("enforces admission boundaries: 10,000-row cap, 64 facet cells, 80,000 projected marks, and Registry capability", () => {
    const simpleSpec: ChartSpecV2 = {
      spec_version: "2.0",
      chart: {
        node_type: "leaf",
        node_id: "line_leaf",
        kind: "line",
        encodings: {
          x: { field: "ts", type: "temporal" },
          y: { field: "close", type: "quantitative" },
        },
      },
    };

    // 10,001 rows rejected with VEGA_DATA_LIMIT_EXCEEDED (no silent truncation).
    const overRows = Array.from({ length: MAX_VEGA_ROWS + 1 }, (_, i) => ({
      ts: "2026-12-08T00:00:00Z",
      close: i,
    }));
    expect(compileChartSpecToVegaLite({ spec: simpleSpec, rows: overRows })).toMatchObject({
      ok: false,
      code: "VEGA_DATA_LIMIT_EXCEEDED",
    });

    // 65 distinct facet cells rejected before graph creation.
    const facetRows = Array.from({ length: MAX_VEGA_FACET_CELLS + 1 }, (_, i) => ({
      ts: "2026-12-08T00:00:00Z",
      close: i,
      bucket: `b_${i}`,
    }));
    const facetSpec: ChartSpecV2 = {
      spec_version: "2.0",
      chart: {
        node_type: "facet",
        node_id: "big_facet",
        facet: { field: "bucket", type: "nominal" },
        child: simpleSpec.chart,
      },
    };
    expect(compileChartSpecToVegaLite({ spec: facetSpec, rows: facetRows })).toMatchObject({
      ok: false,
      code: "VEGA_EXPANSION_LIMIT_EXCEEDED",
    });

    // Projected marks > 80,000 (5 candlestick leaves × 2 marks × 9,000 rows = 90,000) rejected.
    const heavyRows = Array.from({ length: 9_000 }, (_, i) => ({
      ts: "2026-12-08T00:00:00Z",
      open: i,
      high: i + 1,
      low: i - 1,
      close: i + 0.5,
    }));
    const candleLeaf = (id: string) => ({
      node_type: "leaf" as const,
      node_id: id,
      kind: "candlestick" as const,
      encodings: {
        time: { field: "ts", type: "temporal" as const },
        open: { field: "open", type: "quantitative" as const },
        high: { field: "high", type: "quantitative" as const },
        low: { field: "low", type: "quantitative" as const },
        close: { field: "close", type: "quantitative" as const },
      },
    });
    const heavySpec: ChartSpecV2 = {
      spec_version: "2.0",
      chart: {
        node_type: "concat",
        node_id: "heavy_concat",
        direction: "vertical",
        children: [
          candleLeaf("c1"),
          candleLeaf("c2"),
          candleLeaf("c3"),
          candleLeaf("c4"),
          candleLeaf("c5"),
        ],
      },
    };
    expect(5 * 2 * heavyRows.length).toBeGreaterThan(MAX_VEGA_PROJECTED_MARKS);
    expect(compileChartSpecToVegaLite({ spec: heavySpec, rows: heavyRows })).toMatchObject({
      ok: false,
      code: "VEGA_EXPANSION_LIMIT_EXCEEDED",
    });

    // Pinned Registry capability check: candidate_funnel does not allow vega_lite.
    const funnelEntry = getWidgetRegistryEntry("candidate_funnel", WIDGET_REGISTRY_V2_VERSION);
    expect(
      compileChartSpecToVegaLite({
        spec: simpleSpec,
        rows: sampleOhlcvRows(2),
        registryEntry: funnelEntry,
      }),
    ).toMatchObject({ ok: false, code: "VEGA_COMPATIBILITY_UNAVAILABLE" });
  });

  it("evaluates closed presentation transforms (filter, sort nulls-last stable, top_k) deterministically", () => {
    const rows = [
      { id: "r1", score: null, group: "a" },
      { id: "r2", score: 10, group: "a" },
      { id: "r3", score: 0, group: "b" },
      { id: "r4", score: 10, group: "a" },
      { id: "r5", score: 25, group: "a" },
    ];

    expect(compareScalarNullsLast(null, 0, "asc")).toBe(1);
    expect(compareScalarNullsLast(null, 0, "desc")).toBe(1);

    const ascSorted = applyPresentationTransforms(rows, [
      { type: "sort", field: "score", order: "asc" },
    ]);
    expect(ascSorted.map((r) => r.id)).toEqual(["r3", "r2", "r4", "r5", "r1"]);

    const descSorted = applyPresentationTransforms(rows, [
      { type: "sort", field: "score", order: "desc" },
    ]);
    expect(descSorted.map((r) => r.id)).toEqual(["r5", "r2", "r4", "r3", "r1"]);

    const filteredTop2 = applyPresentationTransforms(rows, [
      { type: "filter", field: "group", op: "eq", value: "a" },
      { type: "top_k", field: "score", order: "desc", k: 2 },
    ]);
    expect(filteredTop2.map((r) => r.id)).toEqual(["r5", "r2"]);
  });

  it("renders text-only tooltips without HTML execution and formats UTC timestamps", () => {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const controller = createSafeTextTooltipHandler({
      container,
      allowedFields: new Set(["ts", "label"]),
      temporalFields: new Set(["ts"]),
      timezone: "UTC",
    });

    const hostilePayload = {
      ts: "2026-12-08T05:00:00Z",
      label: '<img src=x onerror="window.__xss=1">',
      secret_unlisted: "SHOULD_NOT_APPEAR",
    };

    controller.handler(
      null,
      new MouseEvent("mousemove", { clientX: 40, clientY: 50 }),
      null,
      hostilePayload,
    );

    const tooltip = container.querySelector('[data-testid="vega-safe-text-tooltip"]');
    expect(tooltip).toBeTruthy();
    expect(tooltip?.querySelector("img")).toBeNull();
    expect(tooltip?.textContent).toContain("ts: 2026-12-08T05:00:00Z");
    expect(tooltip?.textContent).toContain('<img src=x onerror="window.__xss=1">');
    expect(tooltip?.textContent).not.toContain("SHOULD_NOT_APPEAR");
    expect(formatUtcTimestampLabel("2026-12-08", "UTC")).toBe("2026-12-08T00:00:00Z");

    controller.destroy();
    expect(container.querySelector('[data-testid="vega-safe-text-tooltip"]')).toBeNull();
    container.remove();
  });

  it("prevents linked-selection echo loops and enforces <= 10/s requery rate cap", () => {
    let fakeNow = 1_000;
    const coordinator = new SelectionSyncCoordinator(() => fakeNow);
    let aReceived = 0;
    let bReceived = 0;

    // Widget B echoes every received event back to coordinator; loop must terminate at 1 hop.
    const unsubA = coordinator.subscribe("sync_main", "widget-a", (ev) => {
      aReceived += 1;
      coordinator.publish({
        sourceWidgetId: "widget-a",
        groupId: ev.groupId,
        selectionId: ev.selectionId,
        selectionType: ev.selectionType,
        fields: ev.fields,
        value: ev.value,
      });
    });
    const unsubB = coordinator.subscribe("sync_main", "widget-b", (ev) => {
      bReceived += 1;
      coordinator.publish({
        sourceWidgetId: "widget-b",
        groupId: ev.groupId,
        selectionId: ev.selectionId,
        selectionType: ev.selectionType,
        fields: ev.fields,
        value: ev.value,
      });
    });

    const first = coordinator.publish({
      sourceWidgetId: "widget-a",
      groupId: "sync_main",
      selectionId: "time_window",
      selectionType: "interval",
      fields: ["ts"],
      value: { ts: [1700000000000, 1700086400000] },
    });
    expect(first?.type).toBe("selection.changed");
    expect(bReceived).toBe(1);
    expect(aReceived).toBe(0);

    // Clear selection propagates once and suppresses echo.
    const cleared = coordinator.publish({
      sourceWidgetId: "widget-b",
      groupId: "sync_main",
      selectionId: "time_window",
      selectionType: "interval",
      fields: ["ts"],
      value: null,
    });
    expect(cleared?.type).toBe("selection.cleared");
    expect(aReceived).toBe(1);
    expect(bReceived).toBe(1);

    // Rate cap: <= 10 re-querying selection updates per second per group.
    let acceptedRequeries = 0;
    for (let i = 0; i < 15; i += 1) {
      const res = coordinator.publish({
        sourceWidgetId: "widget-a",
        groupId: "sync_requery",
        selectionId: "time_window",
        selectionType: "interval",
        fields: ["ts"],
        value: { ts: [i, i + 10] },
        requiresRequery: true,
      });
      if (res) acceptedRequeries += 1;
    }
    expect(acceptedRequeries).toBe(MAX_SELECTION_REQUERY_PER_SEC);

    // After 1 second window advances, new requery updates are accepted again.
    fakeNow += 1_050;
    const afterWindow = coordinator.publish({
      sourceWidgetId: "widget-a",
      groupId: "sync_requery",
      selectionId: "time_window",
      selectionType: "interval",
      fields: ["ts"],
      value: { ts: [100, 200] },
      requiresRequery: true,
    });
    expect(afterWindow).not.toBeNull();

    unsubA();
    unsubB();
    expect(coordinator.listenerCount()).toBe(0);
  });

  it("survives 10 rapid mount/unmount cycles cleanly and surfaces localized zh-TW/EN Vega copy", async () => {
    const spec: ChartSpecV2 = {
      spec_version: "2.0",
      chart: {
        node_type: "leaf",
        node_id: "line_leaf",
        kind: "line",
        encodings: {
          x: { field: "ts", type: "temporal" },
          y: { field: "close", type: "quantitative" },
        },
      },
    };
    const rows = sampleOhlcvRows(4);

    for (let cycle = 0; cycle < 10; cycle += 1) {
      const { unmount } = render(
        <VegaLiteChartAdapter
          height={200}
          language="zh-TW"
          rows={rows}
          spec={spec}
          widgetId={`vega-cycle-${cycle}`}
        />,
      );
      expect(screen.getByTestId("chart-renderer-vega-lite")).toBeTruthy();
      unmount();
    }

    // Verify localized zh-TW error copy for unsupported kind and data limit exceeded.
    render(
      <VegaLiteChartAdapter
        height={200}
        language="zh-TW"
        rows={rows}
        spec={{
          spec_version: "2.0",
          chart: {
            node_type: "leaf",
            node_id: "unsupported",
            kind: "network",
            encodings: {
              source: { field: "ts", type: "nominal" },
              target: { field: "regime", type: "nominal" },
            },
          },
        }}
      />,
    );
    await waitFor(() => {
      const alert = screen.getByTestId("vega-adapter-error");
      expect(alert.getAttribute("data-vega-error-code")).toBe("UNSUPPORTED_VEGA_KIND");
      expect(alert.textContent).toContain("此圖表類型暫不支援進階檢視。");
    });

    // Verify all 5 SD_FREEZE_VEGA_LITE §7 keys in both zh-TW and en-US via i18next + helper.
    for (const [keyName, fullKey] of Object.entries(VEGA_WIDGET_I18N_KEYS)) {
      const typedKey = keyName as keyof typeof VEGA_WIDGET_I18N_KEYS;
      expect(i18n.t(fullKey, { lng: "zh-TW" })).toBe(VEGA_WIDGET_COPY.zh[typedKey]);
      expect(i18n.t(fullKey, { lng: "en-US" })).toBe(VEGA_WIDGET_COPY.en[typedKey]);
      expect(vegaWidgetCopy("zh-TW", typedKey)).toBe(VEGA_WIDGET_COPY.zh[typedKey]);
      expect(vegaWidgetCopy("en-US", typedKey)).toBe(VEGA_WIDGET_COPY.en[typedKey]);
    }
    expect(vegaWidgetErrorToCopyKey("UNSUPPORTED_VEGA_KIND")).toBe("unsupportedKind");
    expect(vegaWidgetErrorToCopyKey("VEGA_DATA_LIMIT_EXCEEDED")).toBe("dataLimitExceeded");
    expect(vegaWidgetErrorToCopyKey("VEGA_RENDER_FAILED")).toBe("renderFailed");
    expect(vegaWidgetErrorToCopyKey("VEGA_COMPATIBILITY_UNAVAILABLE")).toBe("compatibilityUnavailable");
    expect(vegaWidgetErrorToCopyKey("UNSUPPORTED_VEGA_TRANSFORM")).toBe("invalidSpec");
  });
});
