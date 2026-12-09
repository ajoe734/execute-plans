import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { PLUGIN_CATALOG } from "@/agora/plugins/catalog";
import { allowLookup, fakeStatusSource, TEST_CONTEXT } from "@/agora/plugins/pluginStatusTestkit";
import { ChartSpecRenderer } from "./ChartSpecRenderer";

const status = vi.hoisted(() => ({ src: null as any }));
vi.mock("@/agora/plugins/revocationPolling", async (orig) => ({
  ...(await orig<typeof import("@/agora/plugins/revocationPolling")>()),
  pluginRuntimeStatusStore: new Proxy({}, { get: (_t, k) => status.src[k as string] }),
}));
const hook = vi.hoisted(() => ({ calls: [] as any[], throwOn: null as string | null }));
vi.mock("@/agora/widgets/useWidgetData", () => ({
  useWidgetData: (opts: any) => {
    hook.calls.push(opts);
    if (hook.throwOn === opts.strategyId) throw new Error("boom");
    return { state: "ok", rows: [{ stage: "a", count: 1 }] };
  },
}));

const e = PLUGIN_CATALOG.plugins[0];
const pin = { plugin_id: e.plugin_id, plugin_version: e.plugin_version, artifact_digest: e.artifact_digest, host_api_version: e.host_api_version };
const spec = { spec_version: "1.0", kind: "bar", encodings: {} } as any;

status.src = fakeStatusSource(allowLookup(pin, "w1"));
const ctx = { pluginRuntimeContext: TEST_CONTEXT };

afterEach(cleanup);

describe("ChartSpecRenderer plugin mode", () => {
  it("delegates to PluginWidgetHost with resolver params and ignores caller rows", async () => {
    render(
      <ChartSpecRenderer data={[{ leaked: 1 }]} spec={spec} renderMode="plugin" plugin={pin} widgetType="candidate_funnel" widgetId="w1" {...ctx} registryVersion="widget_registry.v2" strategyId="s9" cutoff="c" params={{ k: 1 }} dataSource="d" />,
    );
    await waitFor(() => expect(document.querySelector("[data-stage='a']")).not.toBeNull());
    expect(hook.calls.at(-1)).toMatchObject({ strategyId: "s9", cutoff: "c", params: { k: 1 }, dataSource: "d", widgetType: "candidate_funnel" });
  });

  it("isolates a crashing plugin host in an error boundary without taking down siblings", async () => {
    hook.throwOn = "bad";
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    render(
      <>
        <ChartSpecRenderer spec={spec} renderMode="plugin" plugin={pin} widgetType="candidate_funnel" widgetId="w1" {...ctx} strategyId="bad" registryVersion="widget_registry.v2" />
        <ChartSpecRenderer spec={spec} renderMode="plugin" plugin={pin} widgetType="candidate_funnel" widgetId="w1" {...ctx} strategyId="ok" registryVersion="widget_registry.v2" />
      </>,
    );
    expect(await screen.findByTestId("chart-adapter-error-boundary")).toBeTruthy();
    await waitFor(() => expect(document.querySelector("[data-stage='a']")).not.toBeNull());
    hook.throwOn = null;
    spy.mockRestore();
  });

  it("a plugin click reaches onPluginInteraction as a canonical {event_version, kind, params} event", async () => {
    const onPluginInteraction = vi.fn();
    render(<ChartSpecRenderer spec={spec} renderMode="plugin" plugin={pin} widgetType="candidate_funnel" widgetId="w1" {...ctx} registryVersion="widget_registry.v2" onPluginInteraction={onPluginInteraction} />);
    await waitFor(() => expect(document.querySelector("[data-stage='a']")).not.toBeNull());
    document.querySelector<HTMLElement>("[data-stage='a']")!.click();
    expect(onPluginInteraction).toHaveBeenCalledWith({ event_version: "1.0", kind: "filter_workspace", params: { fields: ["stage"], values: ["a"] } });
  });

  it("without a Workspace runtime context the plugin never mounts (status_unverified)", async () => {
    render(<ChartSpecRenderer spec={spec} renderMode="plugin" plugin={pin} widgetType="candidate_funnel" widgetId="w1" registryVersion="widget_registry.v2" />);
    expect((await screen.findByTestId("plugin-widget-blocked")).getAttribute("data-reason")).toBe("status_unverified");
    expect(document.querySelector("[data-stage]")).toBeNull();
  });

  it("an unpinned plugin widget fails closed with product copy", async () => {
    render(<ChartSpecRenderer spec={spec} renderMode="plugin" plugin={null} widgetType="candidate_funnel" registryVersion="widget_registry.v2" />);
    expect((await screen.findByTestId("plugin-widget-blocked")).getAttribute("data-reason")).toBe("unpinned");
  });
});
