import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { pluginBlockCopy } from "@/agora/i18n";
import { useWidgetData } from "@/agora/widgets/useWidgetData";
import type { WidgetDataRequest } from "@/agora/widgets/WidgetDataResolver";

import type { PluginHostState, PluginInteractionEvent, PluginTheme } from "./hostApi";
import { PluginHost, type PluginHostOptions, type PluginPin } from "./PluginRuntime";

export interface PluginWidgetHostProps extends Omit<WidgetDataRequest, "widgetType"> {
  widgetType: string;
  pin: PluginPin | null | undefined;
  registryVersion: string;
  theme?: PluginTheme;
  height?: number;
  onInteraction?: (event: PluginInteractionEvent) => void;
  /** Test/ops seam: catalog + artifacts default to the bundled reviewed set. */
  getCatalog?: PluginHostOptions["getCatalog"];
  artifacts?: PluginHostOptions["artifacts"];
}

/** Hosts one reviewed plugin; data comes only from WidgetDataResolver. */
export default function PluginWidgetHost({
  widgetType,
  pin,
  registryVersion,
  strategyId,
  cutoff,
  theme = "dark",
  height = 170,
  onInteraction,
  getCatalog,
  artifacts,
}: PluginWidgetHostProps) {
  const { i18n } = useTranslation();
  const containerRef = useRef<HTMLDivElement>(null);
  const hostRef = useRef<PluginHost | null>(null);
  const onInteractionRef = useRef(onInteraction);
  onInteractionRef.current = onInteraction;
  const [state, setState] = useState<PluginHostState>({ status: "idle" });
  const data = useWidgetData({ widgetType, strategyId, cutoff, registryVersion });
  const dataRef = useRef(data);
  dataRef.current = data;
  const themeRef = useRef(theme);
  themeRef.current = theme;

  const pinKey = pin ? `${pin.plugin_id}@${pin.plugin_version}#${pin.artifact_digest}#${pin.host_api_version}` : "";
  useEffect(() => {
    const container = containerRef.current;
    if (!container || !pin) {
      setState({ status: "blocked", reason: "unpinned" });
      return;
    }
    const host = new PluginHost({
      container,
      pin,
      widgetType,
      data: dataRef.current,
      size: { width: container.clientWidth, height },
      theme: themeRef.current,
      getCatalog,
      artifacts,
      onInteraction: (e) => onInteractionRef.current?.(e),
      onStateChange: setState,
    });
    hostRef.current = host;
    void host.mount();
    const observer =
      typeof ResizeObserver === "undefined"
        ? null
        : new ResizeObserver(() => host.resize({ width: container.clientWidth, height }));
    observer?.observe(container);
    return () => {
      observer?.disconnect();
      host.dispose();
      if (hostRef.current === host) hostRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pinKey, widgetType, height, getCatalog, artifacts]);

  useEffect(() => hostRef.current?.update(data), [data]);
  useEffect(() => hostRef.current?.setTheme(theme), [theme]);

  const blocked = state.status === "blocked" ? state.reason : data.state === "denied" ? "denied" : null;
  return (
    <div data-testid="plugin-widget-host" data-plugin-state={blocked ?? state.status}>
      {blocked ? (
        <div role="status" data-testid="plugin-widget-blocked" data-reason={blocked}>
          {pluginBlockCopy(i18n.language, blocked)}
        </div>
      ) : null}
      <div ref={containerRef} style={{ minHeight: blocked ? 0 : height }} />
    </div>
  );
}
