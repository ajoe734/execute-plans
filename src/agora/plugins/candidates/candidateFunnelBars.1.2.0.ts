import type { WidgetDataResult } from "@/agora/widgets/WidgetDataResolver";
import type { PluginTheme, WidgetPluginModule, PLUGIN_HOST_API_VERSION } from "../hostApi";

const PALETTE = {
  dark: { bar: "#4aa3df", text: "#d6dde6" },
  light: { bar: "#1f6fb2", text: "#1d2733" },
};

function render(root: HTMLElement, data: WidgetDataResult, theme: PluginTheme) {
  root.replaceChildren();
  if (data.state !== "ok" && data.state !== "stale") return;

  const rows = data.rows.filter(
    (row): row is { status: string; count: number } =>
      typeof row.status === "string" && row.status.trim().length > 0 &&
      typeof row.count === "number" && Number.isSafeInteger(row.count) && row.count >= 0,
  );
  const max = rows.reduce((n, row) => Math.max(n, row.count), 1);
  const colors = PALETTE[theme];
  for (const { status, count } of rows) {
    const line = document.createElement("button");
    line.type = "button";
    line.value = status;
    line.title = `${status}: ${count}`;
    line.style.cssText = `display:flex;align-items:center;gap:6px;width:100%;background:none;border:0;padding:2px 0;color:${colors.text};cursor:pointer;font-size:11px;`;
    const label = document.createElement("span");
    label.style.cssText = "flex:0 0 90px;text-align:left;overflow:hidden;text-overflow:ellipsis;";
    label.textContent = status;
    const bar = document.createElement("span");
    bar.style.cssText = `height:10px;border-radius:2px;background:${colors.bar};width:${Math.round((count / max) * 100)}%;`;
    const value = document.createElement("span");
    value.textContent = String(count);
    line.append(label, bar, value);
    root.append(line);
  }
}

const plugin = {
  pluginId: "candidate-funnel-bars",
  pluginVersion: "1.2.0",
  hostApiVersion: "1.0.0",
  mount({ container, host, data, theme }) {
    const root = document.createElement("div");
    root.dataset.plugin = plugin.pluginId;
    container.append(root);
    render(root, data, theme);
    host.addListener(root, "click", (event) => {
      const button = event.target instanceof Element ? event.target.closest("button") : null;
      if (button?.parentElement !== root || !button.value) return;
      host.emit({ kind: "filter_workspace", params: { fields: ["status"], values: [button.value] } });
    });
    return {
      update(next) {
        data = next;
        render(root, data, theme);
      },
      resize() {
        // Bar widths follow the container.
      },
      setTheme(next) {
        theme = next;
        render(root, data, theme);
      },
      dispose() {
        root.remove();
      },
    };
  },
} satisfies WidgetPluginModule & {
  pluginId: string;
  pluginVersion: string;
  hostApiVersion: typeof PLUGIN_HOST_API_VERSION;
};

export default plugin;
