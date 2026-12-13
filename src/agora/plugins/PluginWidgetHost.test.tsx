import { render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { PLUGIN_CATALOG } from "./catalog";
import PluginWidgetHost from "./PluginWidgetHost";
import { allowLookup, fakeStatusSource, TEST_CONTEXT } from "./pluginStatusTestkit";

const hookResult = vi.hoisted(() => ({ value: { state: "ok", rows: [{ stage: "a", count: 2 }] } as any }));
vi.mock("@/agora/widgets/useWidgetData", () => ({ useWidgetData: () => hookResult.value }));

const e = PLUGIN_CATALOG.plugins[0];
const pin = { plugin_id: e.plugin_id, plugin_version: e.plugin_version, artifact_digest: e.artifact_digest, host_api_version: e.host_api_version };

const statusSource = fakeStatusSource(allowLookup(pin, "w1"));
const wiring = { widgetId: "w1", runtimeContext: TEST_CONTEXT, statusSource };

describe("PluginWidgetHost", () => {
  it("renders the pinned plugin from resolver data", async () => {
    const { container, unmount } = render(<PluginWidgetHost widgetType="candidate_funnel" pin={pin} registryVersion="widget_registry.v2" {...wiring} />);
    await waitFor(() => expect(container.querySelector("[data-stage='a']")).not.toBeNull());
    unmount();
    expect(container.querySelector("[data-stage]")).toBeNull();
  });

  it("shows product-safe copy for an unpinned widget and a revoked artifact", async () => {
    const { rerender } = render(<PluginWidgetHost widgetType="candidate_funnel" pin={null} registryVersion="widget_registry.v2" {...wiring} />);
    expect((await screen.findByTestId("plugin-widget-blocked")).textContent).toMatch(/not pinned|尚未綁定/);
    const revoked = { ...PLUGIN_CATALOG, plugins: PLUGIN_CATALOG.plugins.map((p, i) => (i === 0 ? { ...p, status: "revoked" as const } : p)) };
    rerender(<PluginWidgetHost widgetType="candidate_funnel" pin={pin} registryVersion="widget_registry.v2" {...wiring} getCatalog={() => revoked} />);
    await waitFor(() => expect(screen.getByTestId("plugin-widget-blocked").getAttribute("data-reason")).toBe("revoked"));
    expect(screen.getByTestId("plugin-widget-blocked").textContent).not.toMatch(/revoked|runtime_error/);
  });

  it("never mounts without a Workspace context or without a verified status", async () => {
    const none = render(<PluginWidgetHost widgetType="candidate_funnel" pin={pin} registryVersion="widget_registry.v2" widgetId="w1" statusSource={statusSource} />);
    expect((await screen.findByTestId("plugin-widget-blocked")).getAttribute("data-reason")).toBe("status_unverified");
    expect(none.container.querySelector("[data-stage]")).toBeNull();
    none.unmount();
    const unverified = fakeStatusSource({ ok: false, reason: "status_unverified" });
    const r = render(<PluginWidgetHost widgetType="candidate_funnel" pin={pin} registryVersion="widget_registry.v2" widgetId="w1" runtimeContext={TEST_CONTEXT} statusSource={unverified} />);
    expect((await screen.findByTestId("plugin-widget-blocked")).getAttribute("data-reason")).toBe("status_unverified");
    expect(unverified.acquired).toEqual([{ ctx: TEST_CONTEXT, widgetId: "w1" }]);
    // a verified status landing later mounts it
    unverified.current = allowLookup(pin, "w1");
    unverified.emit();
    await waitFor(() => expect(r.container.querySelector("[data-stage='a']")).not.toBeNull());
  });

  it("denied data shows denied copy", async () => {
    hookResult.value = { state: "denied", rows: [], reason: "FORBIDDEN" };
    render(<PluginWidgetHost widgetType="candidate_funnel" pin={pin} registryVersion="widget_registry.v2" {...wiring} />);
    expect((await screen.findByTestId("plugin-widget-blocked")).getAttribute("data-reason")).toBe("denied");
  });
});
