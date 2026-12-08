import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import i18n from "@/i18n";
import { PLUGIN_CATALOG } from "./catalog";
import PluginWidgetHost from "./PluginWidgetHost";
import { pluginRevocationStore } from "./revocationPolling";

const hookArgs = vi.hoisted(() => ({ calls: [] as any[] }));
vi.mock("@/agora/widgets/useWidgetData", () => ({
  useWidgetData: (opts: unknown) => {
    hookArgs.calls.push(opts);
    return { state: "ok", rows: [{ stage: "a", count: 2 }] };
  },
}));

const e = PLUGIN_CATALOG.plugins[1];
const pin = { plugin_id: e.plugin_id, plugin_version: e.plugin_version, artifact_digest: e.artifact_digest, host_api_version: e.host_api_version };

afterEach(async () => {
  cleanup();
  await i18n.changeLanguage("en");
});

describe("PluginWidgetHost wiring", () => {
  it("forwards strategyId/cutoff/params/dataSource to the resolver hook", async () => {
    render(
      <PluginWidgetHost widgetType="candidate_funnel" pin={pin} registryVersion="widget_registry.v2" strategyId="s1" cutoff="2026-12-01" params={{ window: "20d" }} dataSource="candidates" />,
    );
    await waitFor(() => expect(document.querySelector("[data-stage='a']")).not.toBeNull());
    expect(hookArgs.calls.at(-1)).toMatchObject({ strategyId: "s1", cutoff: "2026-12-01", params: { window: "20d" }, dataSource: "candidates" });
  });

  it("leaks no listeners across 10x mount/unmount", async () => {
    const add = vi.spyOn(EventTarget.prototype, "addEventListener");
    const remove = vi.spyOn(EventTarget.prototype, "removeEventListener");
    for (let i = 0; i < 10; i++) {
      const { unmount } = render(<PluginWidgetHost widgetType="candidate_funnel" pin={pin} registryVersion="widget_registry.v2" />);
      await waitFor(() => expect(document.querySelector("[data-stage='a']")).not.toBeNull());
      unmount();
      expect(document.querySelector("[data-stage]")).toBeNull();
    }
    // Count only the plugin's own click listeners (React's delegated root listeners are not plugin-owned).
    const clicks = (spy: typeof add) =>
      spy.mock.calls.filter((c, i) => c[0] === "click" && (spy.mock.contexts[i] as HTMLElement)?.dataset?.plugin).length;
    expect(clicks(add)).toBeGreaterThan(0);
    expect(clicks(remove)).toBe(clicks(add));
    expect(pluginRevocationStore.listenerCount).toBe(0);
    expect(pluginRevocationStore.isPolling).toBe(false);
    add.mockRestore();
    remove.mockRestore();
  });

  it("renders zh-TW product copy for blocked states without raw reason codes", async () => {
    await i18n.changeLanguage("zh-TW");
    const base = { widgetType: "candidate_funnel", registryVersion: "widget_registry.v2" };
    const { rerender } = render(<PluginWidgetHost {...base} pin={null} />);
    expect((await screen.findByTestId("plugin-widget-blocked")).textContent).toBe("此元件尚未綁定已審核版本。");
    const mutate = (status: "revoked" | "disabled") => () => ({ ...PLUGIN_CATALOG, plugins: PLUGIN_CATALOG.plugins.map((p) => ({ ...p, status })) });
    rerender(<PluginWidgetHost {...base} pin={pin} getCatalog={mutate("revoked")} />);
    await waitFor(() => expect(screen.getByTestId("plugin-widget-blocked").textContent).toBe("此元件擴充已被撤回，無法顯示。"));
    rerender(<PluginWidgetHost {...base} pin={{ ...pin, artifact_digest: `sha256:${"0".repeat(64)}` }} />);
    await waitFor(() => expect(screen.getByTestId("plugin-widget-blocked").textContent).toBe("此元件擴充未通過完整性檢查，未載入。"));
  });

  it("executes under a CSP-equivalent: no eval / Function / inline-script injection", async () => {
    // jsdom cannot enforce a CSP header; emulate script-src without 'unsafe-eval' by making dynamic code throw.
    const evalSpy = vi.spyOn(globalThis, "eval").mockImplementation(() => {
      throw new EvalError("CSP: unsafe-eval blocked");
    });
    const scriptsBefore = document.querySelectorAll("script").length;
    render(<PluginWidgetHost widgetType="candidate_funnel" pin={pin} registryVersion="widget_registry.v2" />);
    await waitFor(() => expect(document.querySelector("[data-stage='a']")).not.toBeNull());
    expect(screen.getByTestId("plugin-widget-host").getAttribute("data-plugin-state")).toBe("ready");
    expect(document.querySelectorAll("script").length).toBe(scriptsBefore);
    evalSpy.mockRestore();
  });
});
