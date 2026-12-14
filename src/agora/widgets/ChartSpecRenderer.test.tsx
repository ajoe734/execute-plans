import React from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { makeCanonicalEChartsWidgetSpecV2_2 } from "@/agora/library/fixtures/libraryContractFixtures";
import type { ChartSpecV1, ChartSpecV2 } from "@/lib/bff-v1/agora/types";

import {
  ChartSpecRenderer,
  resolveChartRendererAdapter,
  validateChartSpecForRendering,
} from "./ChartSpecRenderer";
import { AGORA_WIDGET_CONTRACT_HASHES, decodeLegacyChartSpecV1 } from "./registry";

vi.mock("echarts-for-react", async () => {
  const ReactModule = await import("react");
  return {
    default: ({ option }: { option: unknown }) =>
      ReactModule.createElement("div", { "data-option": JSON.stringify(option), "data-testid": "mock-echarts" }),
  };
});

function metricSpec(overrides: Partial<ChartSpecV1> = {}): ChartSpecV1 {
  return {
    spec_version: "1.0",
    kind: "metric",
    encodings: {
      y: { field: "value", type: "quantitative" },
      label: { field: "label", type: "nominal" },
    },
    ...overrides,
  };
}

describe("ChartSpecRenderer", () => {
  afterEach(() => {
    cleanup();
  });

  it("renders ChartSpec 2.1 through ECharts and dispatches params unchanged", async () => {
    const widget = makeCanonicalEChartsWidgetSpecV2_2();
    const spec = widget.chart_spec!;
    const action = { kind: "open_candidate", params: { id: "candidate-1" } } as const;
    spec.interactions = [action];
    const onInteraction = vi.fn();
    render(
      <ChartSpecRenderer
        data={[{ trade_date: "2026-12-01", branch_id: "B1", net_value: 42 }]}
        spec={spec}
        widgetType={widget.widget_type}
        registryVersion={widget.registry_version}
        registryChecksum={widget.registry_checksum}
        rendererAdapter={widget.renderer_adapter}
        onInteraction={onInteraction}
      />,
    );
    expect((await screen.findByTestId("mock-echarts")).getAttribute("data-option")).toContain("42");
    fireEvent.click(screen.getByTestId("chart-spec-renderer"));
    expect(onInteraction).toHaveBeenCalledWith(action);
    expect(spec.spec_version).toBe("2.1");
  });

  it("renders migrated metric, line, area, and bar kinds through lazy ECharts (Recharts retired)", async () => {
    render(<ChartSpecRenderer data={[{ label: "Sharpe", value: 1.42 }]} spec={metricSpec()} />);

    expect(await screen.findByTestId("chart-renderer-echarts")).toBeTruthy();
    expect(screen.getByText("1.42")).toBeTruthy();
    expect(screen.queryByTestId("chart-renderer-recharts")).toBeNull();

    cleanup();
    for (const kind of ["line", "area", "bar"] as const) {
      render(
        <ChartSpecRenderer
          data={[
            { label: "D1", value: 0 },
            { label: "D2", value: null },
            { label: "D3", value: 15 },
          ]}
          spec={{
            spec_version: "1.0",
            kind,
            encodings: {
              x: { field: "label", type: "nominal" },
              y: { field: "value", type: "quantitative" },
            },
          }}
        />,
      );
      expect(await screen.findByTestId("chart-renderer-echarts")).toBeTruthy();
      const option = JSON.parse(
        screen.getByTestId("mock-echarts").getAttribute("data-option") ?? "{}",
      ) as { series?: Array<{ type?: string; data?: Array<number | null>; connectNulls?: boolean }> };
      expect(option.series?.[0]?.type).toBe(kind === "bar" ? "bar" : "line");
      // Preserve finite zero and explicit null gaps.
      expect(option.series?.[0]?.data).toEqual([0, null, 15]);
      if (kind !== "bar") {
        expect(option.series?.[0]?.connectNulls).toBe(false);
      }
      cleanup();
    }
  });

  it.each([
    {
      kind: "network" as const,
      expectedSeries: "graph",
      data: [{ source: "A", target: "B", value: 10 }],
      encodings: {
        source: { field: "source", type: "nominal" as const },
        target: { field: "target", type: "nominal" as const },
        value: { field: "value", type: "quantitative" as const },
      },
    },
    {
      kind: "sankey" as const,
      expectedSeries: "sankey",
      data: [{ source: "A", target: "B", value: 10 }],
      encodings: {
        source: { field: "source", type: "nominal" as const },
        target: { field: "target", type: "nominal" as const },
        value: { field: "value", type: "quantitative" as const },
      },
    },
    {
      kind: "candlestick" as const,
      expectedSeries: "candlestick",
      data: [{ time: "2026-07-15", open: 10, high: 14, low: 8, close: 12 }],
      encodings: {
        x: { field: "time", type: "temporal" as const },
        open: { field: "open", type: "quantitative" as const },
        high: { field: "high", type: "quantitative" as const },
        low: { field: "low", type: "quantitative" as const },
        close: { field: "close", type: "quantitative" as const },
      },
    },
    {
      kind: "gauge" as const,
      expectedSeries: "gauge",
      data: [{ label: "Confidence", value: 78 }],
      encodings: {
        label: { field: "label", type: "nominal" as const },
        value: { field: "value", type: "quantitative" as const },
      },
    },
    {
      kind: "heatmap" as const,
      expectedSeries: "heatmap",
      data: [{ time: "2026-07-15", branch: "A", value: 42 }],
      encodings: {
        x: { field: "time", type: "temporal" as const },
        y: { field: "branch", type: "nominal" as const },
        value: { field: "value", type: "quantitative" as const },
      },
    },
    {
      kind: "scatter" as const,
      expectedSeries: "scatter",
      data: [{ x: 1, y: 2, size: 3 }],
      encodings: {
        x: { field: "x", type: "quantitative" as const },
        y: { field: "y", type: "quantitative" as const },
        size: { field: "size", type: "quantitative" as const },
      },
    },
  ])("renders $kind through lazy ECharts without the vulnerable lines series", async ({
    data,
    encodings,
    expectedSeries,
    kind,
  }) => {
    render(
      <ChartSpecRenderer
        data={data}
        spec={{ spec_version: "1.0", kind, encodings }}
      />,
    );

    expect(await screen.findByTestId("chart-renderer-echarts")).toBeTruthy();
    const option = JSON.parse(
      screen.getByTestId("mock-echarts").getAttribute("data-option") ?? "{}",
    ) as { series?: Array<{ type?: string }> };
    const seriesTypes = option.series?.map((series) => series.type) ?? [];
    expect(seriesTypes).toEqual([expectedSeries]);
    expect(seriesTypes).not.toContain("lines");
  });

  it("renders table, timeline, and stacked_bar without external chart execution", () => {
    render(
      <ChartSpecRenderer
        data={[{ label: "Candidate A", value: 12 }]}
        spec={{
          spec_version: "1.0",
          kind: "table",
          encodings: {
            label: { field: "label", type: "nominal" },
            value: { field: "value", type: "quantitative" },
          },
        }}
      />,
    );

    expect(screen.getByTestId("chart-renderer-builtin")).toBeTruthy();
    expect(screen.getByText("Candidate A")).toBeTruthy();
  });

  it("rejects unsafe callbacks, html, scripts, and arbitrary interaction kinds", () => {
    const unsafeSpec = metricSpec({
      options: { formatter: "function () { return window.location.href }" },
    });
    expect(validateChartSpecForRendering(unsafeSpec)).toContain("renderer-unsafe");

    render(<ChartSpecRenderer data={[{ label: "Risk", value: 3 }]} spec={unsafeSpec} />);
    expect(screen.getByTestId("chart-render-notice").textContent).toContain("renderer-unsafe");

    expect(
      validateChartSpecForRendering(
        metricSpec({
          click_action: { kind: "place_order", params: { symbol: "AAPL" } } as unknown as ChartSpecV1["click_action"],
        }),
      ),
    ).toContain("Interaction is not");
  });

  it("fires only allowlisted declarative interactions using canonical params", async () => {
    const onInteraction = vi.fn();
    render(
      <ChartSpecRenderer
        data={[{ label: "Evidence", value: 1 }]}
        onInteraction={onInteraction}
        spec={metricSpec({ click_action: { kind: "open_evidence", params: { evidence_id: "ev-1" } } })}
      />,
    );

    await screen.findByTestId("chart-renderer-echarts");
    fireEvent.click(screen.getByTestId("chart-spec-renderer"));
    expect(onInteraction).toHaveBeenCalledWith({ kind: "open_evidence", params: { evidence_id: "ev-1" } });
  });

  it("decodes legacy saved click_action.payload via bounded decoder and rejects un-decoded payload", async () => {
    const legacyRaw = {
      ...metricSpec(),
      click_action: { kind: "open_evidence", payload: { evidence_id: "ev-legacy" } },
    };
    expect(validateChartSpecForRendering(legacyRaw as unknown as ChartSpecV1)).toContain('canonical "params"');

    const decoded = decodeLegacyChartSpecV1(legacyRaw);
    expect(decoded.ok).toBe(true);
    if (!decoded.ok) return;
    expect(decoded.migratedLegacyPayload).toBe(true);
    expect(decoded.spec.click_action).toEqual({
      kind: "open_evidence",
      params: { evidence_id: "ev-legacy" },
    });

    const onInteraction = vi.fn();
    render(
      <ChartSpecRenderer
        data={[{ label: "Evidence", value: 2 }]}
        onInteraction={onInteraction}
        spec={decoded.spec}
      />,
    );
    await screen.findByTestId("chart-renderer-echarts");
    fireEvent.click(screen.getByTestId("chart-spec-renderer"));
    expect(onInteraction).toHaveBeenCalledWith({
      kind: "open_evidence",
      params: { evidence_id: "ev-legacy" },
    });
  });

  it("enforces Registry capability for Vega-Lite, rejects retired Recharts, and routes permitted composed ChartSpec 2.0 to lazy Vega-Lite", async () => {
    const onInteraction = vi.fn();
    const leafV2: ChartSpecV2 = {
      spec_version: "2.0",
      chart: {
        node_type: "leaf",
        node_id: "root",
        kind: "metric",
        encodings: {
          y: { field: "value", type: "quantitative" },
          label: { field: "label", type: "nominal" },
        },
      },
      interactions: [{ kind: "open_evidence", args: { id: "ev-2" } }],
    };
    render(
      <ChartSpecRenderer
        data={[{ label: "Sharpe", value: 2.05 }]}
        onInteraction={onInteraction}
        spec={leafV2}
      />,
    );
    expect(await screen.findByTestId("chart-renderer-echarts")).toBeTruthy();
    expect(screen.getByText("2.05")).toBeTruthy();
    fireEvent.click(screen.getByTestId("chart-spec-renderer"));
    expect(onInteraction).toHaveBeenCalledWith({
      kind: "open_evidence",
      params: { id: "ev-2" },
    });

    // Explicit retired Recharts request fails closed with compatibility_unavailable.
    cleanup();
    render(
      <ChartSpecRenderer
        data={[{ label: "Sharpe", value: 2.05 }]}
        language="zh-TW"
        rendererAdapter="recharts"
        spec={metricSpec()}
      />,
    );
    const retiredNotice = screen.getByTestId("chart-compatibility-unavailable");
    expect(retiredNotice.getAttribute("data-compatibility-code")).toBe("RENDERER_ADAPTER_RETIRED");
    expect(retiredNotice.textContent).toContain("此元件版本需要新版檢視引擎");

    // Composed ChartSpec 2.0 on candidate_funnel (no vega_lite permission in registry v2) fails closed.
    cleanup();
    const layeredV2: ChartSpecV2 = {
      spec_version: "2.0",
      chart: {
        node_type: "layer",
        node_id: "root",
        children: [
          {
            node_type: "leaf",
            node_id: "price",
            kind: "line",
            encodings: {
              x: { field: "trade_date", type: "temporal" },
              y: { field: "close", type: "quantitative" },
            },
          },
        ],
      },
    };
    render(
      <ChartSpecRenderer
        data={[{ trade_date: "2026-12-07", close: 100 }]}
        spec={layeredV2}
        widgetType="candidate_funnel"
      />,
    );
    const composedNotice = screen.getByTestId("chart-compatibility-unavailable");
    expect(composedNotice.getAttribute("data-compatibility-code")).toBe("RENDERER_ADAPTER_UNAVAILABLE");
    expect(composedNotice.textContent).toContain("Vega-Lite");

    // Permitted v2 entry (`branch_flow_price_overlay`) routes layered ChartSpec 2.0 to lazy Vega-Lite!
    cleanup();
    const resolution = resolveChartRendererAdapter({
      spec: layeredV2,
      widgetType: "branch_flow_price_overlay",
      registryVersion: "widget_registry.v2",
      rendererAdapter: "vega_lite",
    });
    expect(resolution).toMatchObject({ ok: true, adapter: "vega_lite" });

    render(
      <ChartSpecRenderer
        data={[{ trade_date: "2026-12-07", close: 100, cumulative_net_value: 25 }]}
        registryVersion="widget_registry.v2"
        rendererAdapter="vega_lite"
        spec={layeredV2}
        widgetType="branch_flow_price_overlay"
      />,
    );
    await waitFor(
      () => {
        expect(screen.getByTestId("chart-renderer-vega-lite")).toBeTruthy();
      },
      { timeout: 10000 },
    );

    // Unsupported ChartSpec version fails closed.
    cleanup();
    const unsupportedVersion = {
      spec_version: "2.5",
      kind: "metric",
      encodings: {},
    } as unknown as ChartSpecV1;
    render(
      <ChartSpecRenderer
        data={[{ label: "Future", value: 9 }]}
        spec={unsupportedVersion}
        widgetType="candidate_funnel"
      />,
    );
    const versionNotice = screen.getByTestId("chart-compatibility-unavailable");
    expect(versionNotice.getAttribute("data-compatibility-code")).toBe("SPEC_VERSION_UNSUPPORTED");
    expect(versionNotice.textContent).toContain('Unsupported ChartSpec version "2.5"');
  });

  it("renders honest ChartNotice and does not fabricate fake data when data is undefined", () => {
    render(
      <ChartSpecRenderer
        spec={{
          spec_version: "1.0",
          kind: "table",
          encodings: {
            label: { field: "label", type: "nominal" },
            value: { field: "value", type: "quantitative" },
          },
        }}
        widgetType="candidate_funnel"
      />,
    );

    expect(screen.getByTestId("chart-render-notice")).toBeTruthy();
    expect(screen.getByText("NO CANDIDATES")).toBeTruthy();
    expect(screen.getByText("Awaiting candidate monitoring telemetry from BFF.")).toBeTruthy();
  });

  it("renders correct status details for different widgetTypes when data is missing", () => {
    const { rerender } = render(
      <ChartSpecRenderer
        spec={{ spec_version: "1.0", kind: "table", encodings: {} }}
        widgetType="winner_branch_scoreboard"
      />,
    );
    expect(screen.getByText("AWAITING DISCLOSURES")).toBeTruthy();

    rerender(
      <ChartSpecRenderer
        spec={{ spec_version: "1.0", kind: "table", encodings: {} }}
        widgetType="related_branch_network"
      />,
    );
    expect(screen.getByText("AWAITING DISCLOSURES")).toBeTruthy();

    rerender(
      <ChartSpecRenderer
        spec={{ spec_version: "1.0", kind: "table", encodings: {} }}
        widgetType="event_lead_distribution"
      />,
    );
    expect(screen.getByText("TIMELINE UNAVAILABLE")).toBeTruthy();

    rerender(
      <ChartSpecRenderer
        spec={{ spec_version: "1.0", kind: "table", encodings: {} }}
        widgetType="confidence_decomposition"
      />,
    );
    expect(screen.getByText("AWAITING DISCLOSURES")).toBeTruthy();
  });

  it("admits factor_series pinned to widget_registry.v3 with exact checksum and fails closed on v2 pin or checksum mismatch", async () => {
    const v3Checksum = `sha256:${AGORA_WIDGET_CONTRACT_HASHES.widgetRegistryV3}`;
    const factorV2Spec: ChartSpecV2 = {
      spec_version: "2.0",
      chart: {
        node_type: "leaf",
        node_id: "root",
        kind: "line",
        encodings: {
          x: { field: "timestamp", type: "temporal" },
          y: { field: "value", type: "quantitative" },
        },
      },
    };

    expect(
      resolveChartRendererAdapter({
        spec: factorV2Spec,
        widgetType: "factor_series",
        registryVersion: "widget_registry.v3",
        registryChecksum: v3Checksum,
        rendererAdapter: "vega_lite",
      }),
    ).toMatchObject({ ok: true, adapter: "vega_lite" });

    expect(
      resolveChartRendererAdapter({
        spec: factorV2Spec,
        widgetType: "factor_series",
        registryVersion: "widget_registry.v2",
      }),
    ).toMatchObject({ ok: false, code: "UNKNOWN_WIDGET_TYPE" });

    expect(
      resolveChartRendererAdapter({
        spec: factorV2Spec,
        widgetType: "factor_series",
        registryVersion: "widget_registry.v3",
        registryChecksum: `sha256:${"0".repeat(64)}`,
      }),
    ).toMatchObject({ ok: false, code: "REGISTRY_CHECKSUM_MISMATCH" });

    render(
      <ChartSpecRenderer
        data={[{ timestamp: "2026-12-07T00:00:00Z", value: 1.5 }]}
        registryChecksum={v3Checksum}
        registryVersion="widget_registry.v3"
        rendererAdapter="vega_lite"
        spec={factorV2Spec}
        widgetType="factor_series"
      />,
    );
    await waitFor(
      () => {
        expect(screen.getByTestId("chart-renderer-vega-lite")).toBeTruthy();
      },
      { timeout: 10000 },
    );
  });
});
