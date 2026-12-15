import React, { useEffect, useMemo, useRef, useState } from "react";
import * as vega from "vega";
import { compile } from "vega-lite";
import { expressionInterpreter } from "vega-interpreter";

import { vegaWidgetCopy, vegaWidgetErrorToCopyKey } from "@/agora/i18n";
import {
  compileChartSpecToVegaLite,
  HOST_DATASET_NAME,
  type CompileToVegaLiteOptions,
  type CompiledSelectionBinding,
  type VegaCompileFailure,
  type VegaCompileSuccess,
} from "./vegaLiteCompiler";
import {
  createSafeTextTooltipHandler,
  DENY_REMOTE_LOADER,
  type SafeTextTooltipController,
} from "./vegaLiteSecurity";
import { canonicalizeSelectionValue } from "./selectionSync";
import { VEGA_DEPENDENCY_PINS, type ChartAdapterProps, type ChartSelectionEvent } from "./types";

export { VEGA_DEPENDENCY_PINS };

export interface VegaRenderTelemetry {
  compileMs: number;
  parseMs: number;
  firstRenderMs: number;
  rowCount: number;
  leafCount: number;
  projectedMarks: number;
}

export interface VegaLiteChartAdapterProps extends Omit<ChartAdapterProps, "spec"> {
  spec: CompileToVegaLiteOptions["spec"];
  onTelemetry?: (telemetry: VegaRenderTelemetry) => void;
}

interface ActiveViewHandle {
  generation: number;
  view: vega.View;
  tooltip: SafeTextTooltipController;
  signalListeners: Array<{ name: string; fn: (name: string, value: unknown) => void }>;
  disposed: boolean;
  inFlightRun: Promise<void> | null;
  pendingData: Record<string, unknown>[] | null;
  pendingWidth: number | null;
  pendingHeight: number | null;
  drainScheduled: boolean;
}

function preferredVegaRenderer(): "canvas" | "none" {
  if (typeof navigator !== "undefined" && /jsdom/i.test(navigator.userAgent)) {
    return "none";
  }
  return "canvas";
}

function selectionTupleFields(binding: CompiledSelectionBinding) {
  return binding.fields.map((field, idx) => ({
    field,
    ...(binding.type === "interval"
      ? { channel: binding.encodings?.[idx] ?? "x", type: "R" }
      : { type: "E" }),
  }));
}

function nowMs(): number {
  return typeof performance !== "undefined" && typeof performance.now === "function"
    ? performance.now()
    : Date.now();
}

function normalizeSignalSelectionValue(raw: unknown): Record<string, unknown> | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const entries = Object.entries(raw as Record<string, unknown>).filter(([, val]) => {
    if (val === null || val === undefined) return false;
    if (Array.isArray(val) && val.length === 0) return false;
    return true;
  });
  if (entries.length === 0) return null;
  return Object.fromEntries(entries);
}

export function VegaLiteChartAdapter({
  spec,
  rows,
  height,
  widgetId = "vega-widget",
  widgetType,
  registryEntry,
  language,
  timezone = "UTC",
  externalSelection,
  onSelectionChange,
  onRenderError,
  onTelemetry,
}: VegaLiteChartAdapterProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const activeRef = useRef<ActiveViewHandle | null>(null);
  const retiringRef = useRef<Promise<void>>(Promise.resolve());
  const generationRef = useRef(0);
  const rafIdRef = useRef<number | null>(null);
  const resizeObserverRef = useRef<ResizeObserver | null>(null);
  const appliedExternalDigestRef = useRef<Map<string, string>>(new Map());
  const localRevisionRef = useRef(0);
  const onSelectionChangeRef = useRef(onSelectionChange);
  const onRenderErrorRef = useRef(onRenderError);
  const onTelemetryRef = useRef(onTelemetry);
  onSelectionChangeRef.current = onSelectionChange;
  onRenderErrorRef.current = onRenderError;
  onTelemetryRef.current = onTelemetry;

  const [containerWidth, setContainerWidth] = useState<number>(520);
  const [runtimeErrorCode, setRuntimeErrorCode] = useState<string | null>(null);
  const [activeSelectionSummary, setActiveSelectionSummary] = useState<string | null>(null);

  // Structural spec key excludes rows so data refreshes reuse the existing View
  // through the serialized `runAsync()` queue (SD_FREEZE_VEGA_LITE §5).
  const specSignature = useMemo(() => JSON.stringify(spec), [spec]);

  const compiled = useMemo(
    () =>
      compileChartSpecToVegaLite({
        spec,
        rows,
        width: containerWidth,
        height,
        registryEntry,
      }),
    [spec, rows, containerWidth, height, registryEntry],
  );

  const compiledSuccess = compiled.ok ? (compiled as VegaCompileSuccess) : null;
  const compiledFailure = compiled.ok ? null : (compiled as VegaCompileFailure);

  const bindingsRef = useRef<CompiledSelectionBinding[]>([]);
  bindingsRef.current = compiledSuccess ? compiledSuccess.selections : [];
  const latestPreparedRowsRef = useRef<Record<string, unknown>[]>([]);
  latestPreparedRowsRef.current = compiledSuccess ? compiledSuccess.preparedRows : [];

  // Idempotent safe disposal: removes listeners, hides tooltip, waits for any
  // in-flight `runAsync()` to settle, then calls `finalize()` and clears refs.
  const retireActiveView = (handle: ActiveViewHandle | null): Promise<void> => {
    if (!handle || handle.disposed) return Promise.resolve();
    handle.disposed = true;
    handle.pendingData = null;
    handle.pendingWidth = null;
    handle.pendingHeight = null;

    for (const { name, fn } of handle.signalListeners) {
      try {
        handle.view.removeSignalListener(name, fn);
      } catch {
        // Ignore already-removed listeners during teardown.
      }
    }
    handle.signalListeners.length = 0;
    handle.tooltip.destroy();

    const settleAndFinalize = async () => {
      if (handle.inFlightRun) {
        try {
          await handle.inFlightRun;
        } catch {
          // Swallowed because this generation is already disposed.
        }
      }
      try {
        handle.view.finalize();
      } catch {
        // Idempotent teardown.
      }
      if (activeRef.current === handle) {
        activeRef.current = null;
      }
    };

    const done = settleAndFinalize();
    retiringRef.current = retiringRef.current.then(() => done, () => done);
    return done;
  };

  // Serialized single-chain update drainer (coalesces data/resize updates).
  const scheduleSerializedDrain = (handle: ActiveViewHandle) => {
    if (handle.disposed || handle.drainScheduled) return;
    handle.drainScheduled = true;

    const drain = async () => {
      try {
        while (!handle.disposed) {
          if (handle.inFlightRun) {
            await handle.inFlightRun;
            if (handle.disposed) break;
          }
          const nextData = handle.pendingData;
          const nextW = handle.pendingWidth;
          const nextH = handle.pendingHeight;
          handle.pendingData = null;
          handle.pendingWidth = null;
          handle.pendingHeight = null;

          if (!nextData && nextW === null && nextH === null) {
            break;
          }

          if (nextData) {
            handle.view.change(
              HOST_DATASET_NAME,
              vega
                .changeset()
                .remove(() => true)
                .insert(nextData),
            );
          }
          if (nextW !== null && nextW > 0) {
            handle.view.width(nextW);
          }
          if (nextH !== null && nextH > 0) {
            handle.view.height(nextH);
          }
          if (nextW !== null || nextH !== null) {
            handle.view.resize();
          }

          const runPromise = handle.view.runAsync().then(() => undefined);
          handle.inFlightRun = runPromise;
          try {
            await runPromise;
          } finally {
            if (handle.inFlightRun === runPromise) {
              handle.inFlightRun = null;
            }
          }
        }
      } catch (err) {
        if (!handle.disposed && generationRef.current === handle.generation) {
          setRuntimeErrorCode("VEGA_RENDER_FAILED");
          onRenderErrorRef.current?.(
            "VEGA_RENDER_FAILED",
            err instanceof Error ? err.message : "Vega-Lite evaluation failed.",
          );
        }
      } finally {
        handle.drainScheduled = false;
      }
    };

    void drain();
  };

  // Observe container resize cleanly and disconnect on unmount.
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const measured = Math.floor(el.getBoundingClientRect().width);
    if (measured >= 160) {
      setContainerWidth(measured);
    }

    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (!entry) return;
      const nextWidth = Math.max(160, Math.floor(entry.contentRect.width));
      if (rafIdRef.current !== null && typeof cancelAnimationFrame === "function") {
        cancelAnimationFrame(rafIdRef.current);
      }
      const applyResize = () => {
        rafIdRef.current = null;
        const active = activeRef.current;
        if (active && !active.disposed) {
          active.pendingWidth = nextWidth;
          scheduleSerializedDrain(active);
        }
      };
      if (typeof requestAnimationFrame === "function") {
        rafIdRef.current = requestAnimationFrame(applyResize);
      } else {
        applyResize();
      }
    });
    observer.observe(el);
    resizeObserverRef.current = observer;

    return () => {
      observer.disconnect();
      if (resizeObserverRef.current === observer) {
        resizeObserverRef.current = null;
      }
      if (rafIdRef.current !== null && typeof cancelAnimationFrame === "function") {
        cancelAnimationFrame(rafIdRef.current);
        rafIdRef.current = null;
      }
    };
  }, []);

  // Mount/replace Vega View on spec structure change; wait for prior View retirement.
  useEffect(() => {
    setRuntimeErrorCode(null);
    if (!compiled.ok) {
      void retireActiveView(activeRef.current);
      return;
    }

    const container = containerRef.current;
    if (!container) return;

    generationRef.current += 1;
    const myGeneration = generationRef.current;
    let cancelled = false;

    const mountView = async () => {
      // Wait for any previous View for this instance to finish retiring (single View invariant).
      await retireActiveView(activeRef.current);
      await retiringRef.current;
      if (cancelled || generationRef.current !== myGeneration) return;

      try {
        const tCompileStart = nowMs();
        const vgSpec = compile(compiled.vegaLiteSpec).spec;
        const compileMs = nowMs() - tCompileStart;

        const tParseStart = nowMs();
        const runtime = vega.parse(vgSpec, undefined, { ast: true });
        const parseMs = nowMs() - tParseStart;

        if (cancelled || generationRef.current !== myGeneration) return;

        // Clear any leftover canvas from a prior View before mounting.
        while (container.firstChild) {
          container.removeChild(container.firstChild);
        }

        const tooltip = createSafeTextTooltipHandler({
          container,
          allowedFields: compiled.allowedTooltipFields,
          temporalFields: compiled.temporalFields,
          timezone,
        });

        const view = new vega.View(runtime, {
          expr: expressionInterpreter,
          loader: DENY_REMOTE_LOADER,
          renderer: preferredVegaRenderer(),
          container,
          hover: true,
          tooltip: tooltip.handler as unknown as vega.TooltipHandler,
        });

        const handle: ActiveViewHandle = {
          generation: myGeneration,
          view,
          tooltip,
          signalListeners: [],
          disposed: false,
          inFlightRun: null,
          pendingData: null,
          pendingWidth: null,
          pendingHeight: null,
          drainScheduled: false,
        };
        activeRef.current = handle;

        // Bind compiler-generated, fixture-verified selection signals.
        for (const binding of compiled.selections) {
          const listener = (_signalName: string, rawVal: unknown) => {
            if (handle.disposed || generationRef.current !== myGeneration) return;
            const normalized = normalizeSignalSelectionValue(rawVal);
            const digest = canonicalizeSelectionValue(normalized);
            const lastExternal = appliedExternalDigestRef.current.get(binding.paramName);
            if (lastExternal !== undefined && lastExternal === digest) {
              // Suppress echo from externally applied selection.
              return;
            }
            appliedExternalDigestRef.current.set(binding.paramName, digest);
            localRevisionRef.current += 1;
            setActiveSelectionSummary(normalized ? `${binding.selectionId}: active` : null);
            const event: ChartSelectionEvent = {
              type: normalized ? "selection.changed" : "selection.cleared",
              sourceWidgetId: widgetId,
              groupId: binding.groupId,
              selectionId: binding.selectionId,
              selectionType: binding.type,
              revision: localRevisionRef.current,
              fields: [...binding.fields],
              value: normalized,
            };
            // Defer notification out of Vega's signal callback to avoid recursive runAsync().
            queueMicrotask(() => {
              if (!handle.disposed && generationRef.current === myGeneration) {
                onSelectionChangeRef.current?.(event);
              }
            });
          };
          try {
            view.addSignalListener(binding.paramName, listener);
            handle.signalListeners.push({ name: binding.paramName, fn: listener });
          } catch {
            // Selection signal absent if no leaf matched; ignored safely.
          }
        }

        // Inject defensive copy of newest host rows and execute first render.
        view.change(
          HOST_DATASET_NAME,
          vega
            .changeset()
            .remove(() => true)
            .insert(latestPreparedRowsRef.current),
        );
        const runPromise = view.runAsync().then(() => undefined);
        handle.inFlightRun = runPromise;
        try {
          await runPromise;
        } finally {
          if (handle.inFlightRun === runPromise) {
            handle.inFlightRun = null;
          }
        }

        const firstRenderMs = nowMs() - tCompileStart;
        if (!handle.disposed && generationRef.current === myGeneration) {
          onTelemetryRef.current?.({
            compileMs,
            parseMs,
            firstRenderMs,
            rowCount: compiled.stats.rowCount,
            leafCount: compiled.stats.leafCount,
            projectedMarks: compiled.stats.projectedMarks,
          });
        }
      } catch (err) {
        if (!cancelled && generationRef.current === myGeneration) {
          setRuntimeErrorCode("VEGA_RENDER_FAILED");
          onRenderErrorRef.current?.(
            "VEGA_RENDER_FAILED",
            err instanceof Error ? err.message : "Vega-Lite initialization failed.",
          );
        }
      }
    };

    void mountView();

    return () => {
      cancelled = true;
      generationRef.current += 1;
      void retireActiveView(activeRef.current);
    };
    // Intentionally re-mounts only when structural spec / timezone / registry entry changes;
    // row updates flow through the serialized `agora_host_rows` update effect below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [specSignature, timezone, registryEntry?.widget_type, height]);

  // Serialized data-only updates for an active View without recreating the View.
  useEffect(() => {
    if (!compiled.ok) return;
    const active = activeRef.current;
    if (!active || active.disposed) return;
    active.pendingData = compiled.preparedRows;
    scheduleSerializedDrain(active);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [compiled]);

  // Apply external linked selections from sibling widgets without echo loops.
  useEffect(() => {
    if (!externalSelection || externalSelection.sourceWidgetId === widgetId) return;
    const active = activeRef.current;
    if (!active || active.disposed) return;

    const matchingBindings = bindingsRef.current.filter(
      (b) => b.groupId === externalSelection.groupId,
    );
    if (matchingBindings.length === 0) return;

    const applyExternal = async () => {
      if (active.inFlightRun) {
        await active.inFlightRun;
      }
      if (active.disposed) return;

      for (const binding of matchingBindings) {
        const digest = canonicalizeSelectionValue(externalSelection.value);
        if (appliedExternalDigestRef.current.get(binding.paramName) === digest) {
          continue;
        }
        appliedExternalDigestRef.current.set(binding.paramName, digest);
        try {
          const tupleFields = selectionTupleFields(binding);
          if (!externalSelection.value) {
            active.view.change(
              binding.storeName,
              vega.changeset().remove(() => true),
            );
          } else {
            const values = binding.fields.map((f) => externalSelection.value?.[f]);
            active.view.change(
              binding.storeName,
              vega
                .changeset()
                .remove(() => true)
                .insert([{ unit: "", fields: tupleFields, values }]),
            );
          }
        } catch {
          // Store unavailable for this leaf; ignore safely.
        }
      }
      const runPromise = active.view.runAsync().then(() => undefined);
      active.inFlightRun = runPromise;
      try {
        await runPromise;
      } finally {
        if (active.inFlightRun === runPromise) {
          active.inFlightRun = null;
        }
      }
    };

    void applyExternal();
  }, [externalSelection, widgetId]);

  // Render controlled localized failure state (SD_FREEZE_VEGA_LITE §7).
  const failureCode = compiledFailure ? compiledFailure.code : runtimeErrorCode;
  if (failureCode || !compiledSuccess) {
    const activeCode = failureCode ?? "INVALID_VEGA_SPEC";
    const copyKey = vegaWidgetErrorToCopyKey(activeCode);
    const localizedMessage = vegaWidgetCopy(language, copyKey);
    const isCompatibility = copyKey === "compatibilityUnavailable";
    return (
      <div
        data-compatibility-code={isCompatibility ? activeCode : undefined}
        data-compatibility-state={isCompatibility ? "compatibility_unavailable" : undefined}
        data-testid={isCompatibility ? "chart-compatibility-unavailable" : "vega-adapter-error"}
        data-vega-error-code={activeCode}
        role="alert"
        style={{
          alignItems: "center",
          background: "#121620",
          border: `1px solid ${isCompatibility ? "#3a2e22" : "#3a2430"}`,
          borderRadius: 6,
          color: "#f0ece4",
          display: "flex",
          flexDirection: "column",
          height: "100%",
          justifyContent: "center",
          minHeight: 120,
          padding: 12,
          textAlign: "center",
        }}
      >
        <div
          style={{
            color: isCompatibility ? "#e8b750" : "#ff6b6b",
            fontSize: 10,
            fontWeight: 800,
            letterSpacing: "0.08em",
            marginBottom: 4,
          }}
        >
          {isCompatibility ? "COMPATIBILITY UNAVAILABLE" : "VEGA-LITE RENDER NOTICE"}
        </div>
        <div style={{ color: "#c4ccda", fontSize: 12, lineHeight: 1.45, maxWidth: 300 }}>
          {localizedMessage}
        </div>
      </div>
    );
  }

  const clearLocalSelections = () => {
    const active = activeRef.current;
    if (!active || active.disposed) return;
    setActiveSelectionSummary(null);
    const clearStores = async () => {
      if (active.inFlightRun) await active.inFlightRun;
      if (active.disposed) return;
      for (const binding of bindingsRef.current) {
        appliedExternalDigestRef.current.set(binding.paramName, "null");
        try {
          active.view.change(binding.storeName, vega.changeset().remove(() => true));
        } catch {
          // Ignore absent store.
        }
        localRevisionRef.current += 1;
        onSelectionChangeRef.current?.({
          type: "selection.cleared",
          sourceWidgetId: widgetId,
          groupId: binding.groupId,
          selectionId: binding.selectionId,
          selectionType: binding.type,
          revision: localRevisionRef.current,
          fields: [...binding.fields],
          value: null,
        });
      }
      const runPromise = active.view.runAsync().then(() => undefined);
      active.inFlightRun = runPromise;
      try {
        await runPromise;
      } finally {
        if (active.inFlightRun === runPromise) active.inFlightRun = null;
      }
    };
    void clearStores();
  };

  return (
    <div
      aria-label={`${widgetType || "vega-lite chart"} (${compiledSuccess.stats.rowCount} rows, ${compiledSuccess.stats.leafCount} views)`}
      data-testid="chart-renderer-vega-lite"
      data-vega-leaves={compiledSuccess.stats.leafCount}
      data-vega-rows={compiledSuccess.stats.rowCount}
      role="img"
      style={{ height, minHeight: 120, position: "relative", width: "100%" }}
    >
      <div
        ref={containerRef}
        style={{ height: "100%", position: "relative", width: "100%" }}
      />
      {compiledSuccess.selections.length > 0 && activeSelectionSummary ? (
        <button
          aria-label="Clear chart selection"
          data-testid="vega-clear-selection"
          onClick={clearLocalSelections}
          style={{
            background: "#1e2330",
            border: "1px solid #3a4254",
            borderRadius: 4,
            color: "#e8b750",
            cursor: "pointer",
            fontSize: 10,
            padding: "2px 6px",
            position: "absolute",
            right: 6,
            top: 4,
            zIndex: 10,
          }}
          type="button"
        >
          Clear selection
        </button>
      ) : null}
    </div>
  );
}

/**
 * Imperative CSP-safe Vega-Lite View mount helper using the exact same closed
 * compiler, AST `expressionInterpreter`, `DENY_REMOTE_LOADER`, and safe text
 * tooltip pipeline as `<VegaLiteChartAdapter>`.
 */
export async function mountCspSafeVegaView(options: {
  spec: CompileToVegaLiteOptions["spec"];
  rows: ChartAdapterProps["rows"];
  container: HTMLElement;
  width: number;
  height: number;
  timezone?: string;
  registryEntry?: ChartAdapterProps["registryEntry"];
}) {
  const compiled = compileChartSpecToVegaLite({
    spec: options.spec,
    rows: options.rows,
    width: options.width,
    height: options.height,
    registryEntry: options.registryEntry,
  });
  if (!compiled.ok) {
    const failure = compiled as VegaCompileFailure;
    throw new Error(`${failure.code}: ${failure.message}`);
  }
  const ok = compiled as VegaCompileSuccess;
  const vgSpec = compile(ok.vegaLiteSpec).spec;
  const runtime = vega.parse(vgSpec, undefined, { ast: true });
  const tooltip = createSafeTextTooltipHandler({
    container: options.container,
    allowedFields: ok.allowedTooltipFields,
    temporalFields: ok.temporalFields,
    timezone: options.timezone ?? "UTC",
  });
  const view = new vega.View(runtime, {
    expr: expressionInterpreter,
    loader: DENY_REMOTE_LOADER,
    renderer: "canvas",
    container: options.container,
    hover: true,
    tooltip: tooltip.handler as unknown as vega.TooltipHandler,
  });
  view.change(
    HOST_DATASET_NAME,
    vega
      .changeset()
      .remove(() => true)
      .insert(ok.preparedRows),
  );
  await view.runAsync();

  return {
    stats: ok.stats,
    selections: ok.selections,
    async applyIntervalSelection(selectionId: string, extent: [number, number]) {
      const binding = ok.selections.find((s) => s.selectionId === selectionId);
      if (!binding) return;
      const tupleFields = selectionTupleFields(binding);
      view.change(
        binding.storeName,
        vega
          .changeset()
          .remove(() => true)
          .insert([{ unit: "", fields: tupleFields, values: [extent] }]),
      );
      await view.runAsync();
    },
    getDatasetRows() {
      return view.data(HOST_DATASET_NAME) as Record<string, unknown>[];
    },
    dispose() {
      tooltip.destroy();
      view.finalize();
      while (options.container.firstChild) {
        options.container.removeChild(options.container.firstChild);
      }
    },
  };
}

export default VegaLiteChartAdapter;
