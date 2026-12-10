import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { pluginBlockCopy, widgetDataReasonCopy, widgetDataStateCopy } from "@/agora/i18n";
import { useWidgetData } from "@/agora/widgets/useWidgetData";
import type { WidgetDataRequest } from "@/agora/widgets/WidgetDataResolver";

import type { PluginHostState, PluginInteractionEvent, PluginTheme } from "./hostApi";
import { pluginRevocationStore, type PluginRevocationStore } from "./revocationPolling";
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
  /** Bumped by callers when upstream data changes. */
  refreshToken?: unknown;
  /** Spec-level availability; "unavailable" never queries the BFF. */
  dataAvailability?: string;
  /** Test/ops seam: inject a revocation store (default: app-wide store, polled). */
  revocationStore?: Pick<PluginRevocationStore, "getCatalog" | "subscribe" | "acquire">;
}

function stableJson(value: unknown): string {
  if (!value || typeof value !== "object") return JSON.stringify(value ?? null);
  const obj = value as Record<string, unknown>;
  return `{${Object.keys(obj)
    .sort()
    .map((k) => `${JSON.stringify(k)}:${stableJson(obj[k])}`)
    .join(",")}}`;
}

/** Hosts one reviewed plugin; data comes only from WidgetDataResolver. */
export default function PluginWidgetHost({
  widgetType,
  pin,
  registryVersion,
  strategyId,
  cutoff,
  params,
  dataSource,
  theme = "dark",
  height = 170,
  onInteraction,
  getCatalog,
  artifacts,
  refreshToken,
  dataAvailability,
  revocationStore = pluginRevocationStore,
}: PluginWidgetHostProps) {
  const { i18n } = useTranslation();
  const containerRef = useRef<HTMLDivElement>(null);
  const hostRef = useRef<PluginHost | null>(null);
  const onInteractionRef = useRef(onInteraction);
  onInteractionRef.current = onInteraction;
  // Revocation overlay: default catalog source re-read on every lifecycle call.
  const catalogSource = getCatalog ?? revocationStore.getCatalog;
  const [state, setState] = useState<PluginHostState>({ status: "idle" });
  const data = useWidgetData({
    widgetType,
    strategyId,
    cutoff,
    params,
    dataSource,
    registryVersion,
    refreshToken,
    enabled: dataAvailability !== "unavailable",
  });
  const dataRef = useRef(data);
  dataRef.current = data;
  const themeRef = useRef(theme);
  themeRef.current = theme;

  const heightRef = useRef(height);
  heightRef.current = height;
  const pinKey = pin
    ? `${pin.plugin_id}@${pin.plugin_version}#${pin.artifact_digest}#${pin.host_api_version}#${stableJson(pin.config)}`
    : "";
  useEffect(() => {
    const container = containerRef.current;
    setState({ status: "idle" }); // never carry a stale blocked state into a new pin
    if (!container || !pin) {
      setState({ status: "blocked", reason: "unpinned" });
      return;
    }
    const host = new PluginHost({
      container,
      pin,
      widgetType,
      // Validated by PluginHost.admit(); unsupported versions fail closed as "incompatible".
      registryVersion: registryVersion as PluginHostOptions["registryVersion"],
      data: dataRef.current,
      size: { width: container.clientWidth, height: heightRef.current },
      theme: themeRef.current,
      getCatalog: catalogSource,
      artifacts,
      onInteraction: (e) => onInteractionRef.current?.(e),
      onStateChange: setState,
    });
    hostRef.current = host;
    void host.mount();
    const observer =
      typeof ResizeObserver === "undefined"
        ? null
        : new ResizeObserver(() => host.resize({ width: container.clientWidth, height: heightRef.current }));
    observer?.observe(container);
    return () => {
      observer?.disconnect();
      host.dispose();
      if (hostRef.current === host) hostRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pinKey, widgetType, registryVersion, catalogSource, artifacts]);

  useEffect(() => {
    const container = containerRef.current;
    if (container) hostRef.current?.resize({ width: container.clientWidth, height });
  }, [height]);

  // Bounded ETag revocation polling: ref-counted, released on unmount; a landed revocation blocks immediately.
  useEffect(() => {
    // An injected catalog is an explicit test/ops seam: no network polling then.
    if (getCatalog) return undefined;
    const release = revocationStore.acquire();
    const unsubscribe = revocationStore.subscribe(() => hostRef.current?.recheck());
    return () => {
      unsubscribe();
      release();
    };
  }, [getCatalog, revocationStore]);

  useEffect(() => hostRef.current?.update(data), [data]);
  useEffect(() => hostRef.current?.setTheme(theme), [theme]);

  const blocked = state.status === "blocked" ? state.reason : data.state === "denied" ? "denied" : null;
  const unavailable = !blocked && (dataAvailability === "unavailable" || data.state === "unavailable");
  return (
    <div data-testid="plugin-widget-host" data-plugin-state={blocked ?? (unavailable ? "unavailable" : state.status)}>
      {unavailable ? (
        <div role="status" data-testid="plugin-widget-data-unavailable">
          {widgetDataStateCopy(i18n.language, "unavailable")}
          {widgetDataReasonCopy(i18n.language, data.reason) ? ` · ${widgetDataReasonCopy(i18n.language, data.reason)}` : ""}
        </div>
      ) : null}
      {blocked ? (
        <div role="status" data-testid="plugin-widget-blocked" data-reason={blocked}>
          {pluginBlockCopy(i18n.language, blocked)}
        </div>
      ) : null}
      <div ref={containerRef} style={{ minHeight: blocked ? 0 : height }} />
    </div>
  );
}
