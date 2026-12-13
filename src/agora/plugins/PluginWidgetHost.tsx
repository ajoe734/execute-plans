import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { pluginBlockCopy, widgetDataReasonCopy, widgetDataStateCopy } from "@/agora/i18n";
import { useWidgetData } from "@/agora/widgets/useWidgetData";
import type { WidgetDataRequest } from "@/agora/widgets/WidgetDataResolver";

import type { PluginHostState, PluginInteractionEvent, PluginTheme } from "./hostApi";
import {
  pluginRuntimeStatusStore,
  type PluginStatusLookup,
  type PluginStatusSource,
  type RuntimeStatusContext,
} from "./revocationPolling";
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
  /** Widget id the BE runtime status is keyed by. */
  widgetId: string;
  /** Workspace/Library context the authorized BE status is queried with; absent => never mounts (status_unverified). */
  runtimeContext?: RuntimeStatusContext | null;
  /** Test/ops seam: inject the status source (default: app-wide store, polled against the BE). */
  statusSource?: PluginStatusSource;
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
  widgetId,
  runtimeContext = null,
  statusSource = pluginRuntimeStatusStore,
}: PluginWidgetHostProps) {
  const { i18n } = useTranslation();
  const containerRef = useRef<HTMLDivElement>(null);
  const hostRef = useRef<PluginHost | null>(null);
  const onInteractionRef = useRef(onInteraction);
  onInteractionRef.current = onInteraction;
  const catalogSource = getCatalog;
  const ctxRef = useRef(runtimeContext);
  ctxRef.current = runtimeContext;
  const ctxKey = runtimeContext ? `${runtimeContext.kind}:${runtimeContext.id}:${runtimeContext.revision}` : "";
  const getStatus = (): PluginStatusLookup =>
    ctxRef.current ? statusSource.lookup(ctxRef.current, widgetId) : { ok: false, reason: "status_unverified" };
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
      getStatus,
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
  }, [pinKey, widgetType, registryVersion, catalogSource, artifacts, ctxKey, widgetId, statusSource]);

  useEffect(() => {
    const container = containerRef.current;
    if (container) hostRef.current?.resize({ width: container.clientWidth, height });
  }, [height]);

  // BE runtime status lease: ref-counted polling, released on unmount. Every verified response and the exact lease
  // expiry instant re-check the host, so a revocation or a >120s-stale status stops the plugin immediately.
  useEffect(() => {
    const ctx = ctxRef.current;
    const unsubscribe = statusSource.subscribe(() => hostRef.current?.recheck());
    const release = ctx ? statusSource.acquire(ctx, widgetId) : () => {};
    return () => {
      unsubscribe();
      release();
    };
  }, [statusSource, ctxKey, widgetId]);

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
