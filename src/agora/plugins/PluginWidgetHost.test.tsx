import { render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { PLUGIN_CATALOG } from "./catalog";
import PluginWidgetHost from "./PluginWidgetHost";

const hookResult = vi.hoisted(() => ({ value: { state: "ok", rows: [{ stage: "a", count: 2 }] } as any }));
vi.mock("@/agora/widgets/useWidgetData", () => ({ useWidgetData: () => hookResult.value }));

const e = PLUGIN_CATALOG.plugins[0];
const pin = { plugin_id: e.plugin_id, plugin_version: e.plugin_version, artifact_digest: e.artifact_digest, host_api_version: e.host_api_version };

describe("PluginWidgetHost", () => {
  it("renders the pinned plugin from resolver data", async () => {
    const { container, unmount } = render(<PluginWidgetHost widgetType="candidate_funnel" pin={pin} registryVersion="widget_registry.v2" />);
    await waitFor(() => expect(container.querySelector("[data-stage='a']")).not.toBeNull());
    unmount();
    expect(container.querySelector("[data-stage]")).toBeNull();
  });

  it("shows product-safe copy for an unpinned widget and a revoked artifact", async () => {
    const { rerender } = render(<PluginWidgetHost widgetType="candidate_funnel" pin={null} registryVersion="widget_registry.v2" />);
    expect((await screen.findByTestId("plugin-widget-blocked")).textContent).toMatch(/not pinned|尚未綁定/);
    const revoked = { ...PLUGIN_CATALOG, plugins: PLUGIN_CATALOG.plugins.map((p, i) => (i === 0 ? { ...p, status: "revoked" as const } : p)) };
    rerender(<PluginWidgetHost widgetType="candidate_funnel" pin={pin} registryVersion="widget_registry.v2" getCatalog={() => revoked} />);
    await waitFor(() => expect(screen.getByTestId("plugin-widget-blocked").getAttribute("data-reason")).toBe("revoked"));
    expect(screen.getByTestId("plugin-widget-blocked").textContent).not.toMatch(/revoked|runtime_error/);
  });

  it("denied data shows denied copy", async () => {
    hookResult.value = { state: "denied", rows: [], reason: "FORBIDDEN" };
    render(<PluginWidgetHost widgetType="candidate_funnel" pin={pin} registryVersion="widget_registry.v2" />);
    expect((await screen.findByTestId("plugin-widget-blocked")).getAttribute("data-reason")).toBe("denied");
  });
});
