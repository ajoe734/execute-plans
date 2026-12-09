import type {
  PluginInstance,
  PluginMountContext,
  PluginSize,
  PluginTheme,
  WidgetPluginModule,
} from "../hostApi";
import type { WidgetDataResult } from "@/agora/widgets/WidgetDataResolver";

const PALETTE = {
  dark: { bar: "#4aa3df", text: "#d6dde6" },
  light: { bar: "#1f6fb2", text: "#1d2733" },
} as const;

function render(root: HTMLElement, data: WidgetDataResult, theme: PluginTheme): void {
  root.textContent = "";
  const colors = PALETTE[theme];
  const rows = data.rows.filter((r) => typeof r.stage === "string" && typeof r.count === "number");
  const max = Math.max(1, ...rows.map((r) => r.count as number));
  for (const row of rows) {
    const line = document.createElement("button");
    line.type = "button";
    line.dataset.stage = String(row.stage);
    line.title = `${String(row.stage)}: ${String(row.count)}`;
    line.style.cssText = `display:flex;align-items:center;gap:6px;width:100%;background:none;border:0;padding:2px 0;color:${colors.text};cursor:pointer;font-size:11px;`;
    const label = document.createElement("span");
    label.style.cssText = "flex:0 0 90px;text-align:left;overflow:hidden;text-overflow:ellipsis;";
    label.textContent = String(row.stage);
    const bar = document.createElement("span");
    bar.style.cssText = `height:10px;border-radius:2px;background:${colors.bar};width:${Math.round(((row.count as number) / max) * 100)}%;`;
    const value = document.createElement("span");
    value.textContent = String(row.count);
    line.append(label, bar, value);
    root.append(line);
  }
}

const plugin: WidgetPluginModule = {
  mount({ container, host, data, theme }: PluginMountContext): PluginInstance {
    const root = document.createElement("div");
    root.dataset.plugin = "candidate-funnel-bars";
    container.append(root);
    let currentData = data;
    let currentTheme = theme;
    render(root, currentData, currentTheme);
    host.addListener(root, "click", (event) => {
      const stage = (event.target as HTMLElement | null)?.closest<HTMLElement>("[data-stage]")?.dataset.stage;
      if (stage) host.emit({ kind: "filter_workspace", params: { fields: ["stage"], values: [stage] } });
    });
    return {
      update(next: WidgetDataResult) {
        currentData = next;
        render(root, currentData, currentTheme);
      },
      resize(_size: PluginSize) {
        /* layout is fluid (percent widths) */
      },
      setTheme(next: PluginTheme) {
        currentTheme = next;
        render(root, currentData, currentTheme);
      },
      dispose() {
        root.remove();
      },
    };
  },
};

export default plugin;
