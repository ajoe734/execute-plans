import type {
  TradingRoomWidgetSpec,
  TradingRoomDependencyPins,
  TradingRoomWorkspace,
  TradingRoomWorkspaceProposal,
} from "@/lib/bff-v1/agora/tradingRoomTypes";
import type { WidgetSpecV2 } from "@/lib/bff-v1/agora/types";
import {
  loadWidgetRegistry,
  resolveWidgetRegistryPin,
  validateWidgetSpecAgainstRegistry,
  validatePinnedWidgetSpec,
  WIDGET_REGISTRY_VERSION,
  type AnyWidgetRegistryEntry,
  type WidgetRegistryLoadFailure,
  type WidgetRegistryLoadSuccess,
  type WidgetRegistryPinFailure,
  type WidgetRegistryValidationFailure,
  type WidgetRegistryVersion,
  type WidgetValidationErrorCode,
} from "@/agora/widgets/registry";

export type RecordRegistryPinContext =
  | Pick<
      TradingRoomWorkspace,
      "registryVersion" | "registry_version" | "registryChecksum" | "registry_checksum"
    >
  | Pick<
      TradingRoomWorkspaceProposal,
      "registryVersion" | "registry_version" | "registryChecksum" | "registry_checksum"
    >
  | null
  | undefined;

export interface ResolvedRecordRegistryPinSuccess {
  ok: true;
  version: WidgetRegistryVersion;
  checksum: `sha256:${string}`;
  explicitChecksum: boolean;
  entry: AnyWidgetRegistryEntry | undefined;
}

export interface ResolvedRecordRegistryPinFailure {
  ok: false;
  code:
    | "REGISTRY_VERSION_UNSUPPORTED"
    | "REGISTRY_CHECKSUM_MALFORMED"
    | "REGISTRY_CHECKSUM_MISMATCH"
    | "PIN_MISMATCH";
  state?: "compatibility_unavailable";
  version: string;
  checksum?: string;
  message: string;
}

export type ResolvedRecordRegistryPin =
  | ResolvedRecordRegistryPinSuccess
  | ResolvedRecordRegistryPinFailure;

export interface TradingRoomWidgetValidation {
  ok: boolean;
  title: string;
  messages: string[];
  code?: WidgetValidationErrorCode;
  state?: "compatibility_unavailable";
  registryVersion?: string;
  registryChecksum?: `sha256:${string}`;
  entry?: AnyWidgetRegistryEntry;
}

function nonEmptyString(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

export function formatSensitivityLabel(value: TradingRoomWidgetSpec["sensitivity"]): string {
  if (value === "public_market") return "公開市場";
  if (value === "user_private") return "使用者私有";
  if (value === "broker_sensitive") return "券商機敏";
  if (value === "restricted") return "嚴格受限";
  return "受限資料";
}

export function safeWarningText(value: string): string {
  return value
    .replace(/runtime\s*bindings?/giu, "後台執行狀態")
    .replace(/management/giu, "系統治理")
    .replace(new RegExp(["bro", "ker"].join(""), "giu"), "外部連線")
    .replace(/capital\s*binding/giu, "資金連動")
    .replace(/direct\s*orders?/giu, "交易執行");
}

function conflicts(a: unknown, b: unknown): boolean {
  return a !== undefined && b !== undefined && a !== b;
}

// Pin records contain only scalar identity fields. Compare without depending on JSON key order.
function sameDependencyPins(a: TradingRoomDependencyPins, b: TradingRoomDependencyPins): boolean {
  if (a === b) return true;
  if (!a || !b || Object.keys(a).length !== Object.keys(b).length) return false;
  return (["registry", "vega", "plugin"] as const).every((key) => {
    const left = a[key];
    const right = b[key];
    if (left === right) return true;
    return left && right && Object.keys(left).length === Object.keys(right).length &&
      Object.entries(left).every(([field, value]) => right[field] === value);
  });
}

/**
 * Resolve the record's pinned `(registryVersion, registryChecksum)` BEFORE
 * validating any widget fields. Falls back to `widget_registry.v1` only when
 * no explicit pin is present on the widget or workspace/proposal; never resolves
 * `"latest"` and fails closed on unsupported version or checksum mismatch.
 */
export function resolveRecordRegistryPin(
  widget: TradingRoomWidgetSpec,
  context?: RecordRegistryPinContext,
): ResolvedRecordRegistryPin {
  // An installed widget can have a different release from its workspace.
  // A 2.2 widget must carry both pins itself, including after a JSON reopen.
  if (widget.spec_version === "2.2" || widget.specVersion === "2.2") {
    const version = widget.registry_version ?? widget.registryVersion;
    const checksum = widget.registry_checksum ?? widget.registryChecksum;
    const resolved = resolveWidgetRegistryPin(version, checksum);
    if (resolved.ok === false) {
      return { ok: false, code: resolved.code, state: resolved.state,
        version: resolved.requested_version, message: resolved.message };
    }
    const pins = widget.dependency_pins ?? widget.dependencyPins;
    if (
      conflicts(widget.spec_version, widget.specVersion) ||
      conflicts(widget.registry_version, widget.registryVersion) ||
      conflicts(widget.registry_checksum, widget.registryChecksum) ||
      conflicts(widget.render_mode, widget.renderMode) ||
      conflicts(widget.renderer_adapter, widget.rendererAdapter) ||
      pins?.registry?.version !== version || pins.registry.checksum !== checksum ||
      (widget.dependency_pins !== undefined && widget.dependencyPins !== undefined &&
        !sameDependencyPins(widget.dependency_pins, widget.dependencyPins))
    ) {
      return {
        ok: false,
        code: "PIN_MISMATCH",
        version,
        message: "WidgetSpec 2.2 requires matching versions, adapters and dependency pins.",
      };
    }
    return {
      ok: true,
      version: resolved.version,
      checksum: resolved.checksum,
      explicitChecksum: true,
      entry: resolved.entriesByType.get(widget.widgetType),
    };
  }

  const directVersion = nonEmptyString(widget.registry_version ?? widget.registryVersion);
  const depVersion = nonEmptyString(
    widget.dependency_pins?.registry?.version ?? widget.dependencyPins?.registry?.version,
  );
  const contextVersion = nonEmptyString(context?.registry_version ?? context?.registryVersion);

  if (directVersion && depVersion && directVersion !== depVersion) {
    return {
      ok: false,
      code: "PIN_MISMATCH",
      version: directVersion,
      message: `dependency_pins.registry.version "${depVersion}" does not match registry_version "${directVersion}".`,
    };
  }

  const version = directVersion ?? depVersion ?? contextVersion ?? WIDGET_REGISTRY_VERSION;

  const directChecksum = nonEmptyString(widget.registry_checksum ?? widget.registryChecksum);
  const depChecksum = nonEmptyString(
    widget.dependency_pins?.registry?.checksum ?? widget.dependencyPins?.registry?.checksum,
  );
  const contextChecksum = nonEmptyString(context?.registry_checksum ?? context?.registryChecksum);

  if (directChecksum && depChecksum && directChecksum !== depChecksum) {
    return {
      ok: false,
      code: "PIN_MISMATCH",
      version,
      checksum: directChecksum,
      message: `dependency_pins.registry.checksum "${depChecksum}" does not match registry_checksum "${directChecksum}".`,
    };
  }

  const explicitChecksum = directChecksum ?? depChecksum ?? contextChecksum;
  if (explicitChecksum !== undefined) {
    const resolved = resolveWidgetRegistryPin(version, explicitChecksum);
    if (!resolved.ok) {
      const failure = resolved as WidgetRegistryPinFailure;
      return {
        ok: false,
        code: failure.code,
        state: failure.state,
        version,
        checksum: explicitChecksum,
        message: failure.message,
      };
    }
    const okResolved = resolved as WidgetRegistryLoadSuccess;
    return {
      ok: true,
      version: okResolved.version,
      checksum: okResolved.checksum,
      explicitChecksum: true,
      entry: okResolved.entriesByType.get(widget.widgetType),
    };
  }

  const loaded = loadWidgetRegistry(version);
  if (!loaded.ok) {
    const failure = loaded as WidgetRegistryLoadFailure;
    return {
      ok: false,
      code: failure.code,
      state: failure.state,
      version,
      message: failure.message,
    };
  }
  const okLoaded = loaded as WidgetRegistryLoadSuccess;
  return {
    ok: true,
    version: okLoaded.version,
    checksum: okLoaded.checksum,
    explicitChecksum: false,
    entry: okLoaded.entriesByType.get(widget.widgetType),
  };
}

/**
 * Single pin-aware canonical WidgetSpec + Registry validator for all Workspace
 * surfaces (WorkspaceGridEditor, WorkspaceProposalPreview, RevisionDrawer).
 * Resolves the record's pinned `(registryVersion, registryChecksum)` first and
 * delegates to the version-aware registry validators.
 */
export function validateTradingRoomWidgetSpec(
  widget: TradingRoomWidgetSpec,
  context?: RecordRegistryPinContext,
): TradingRoomWidgetValidation {
  const pinResult = resolveRecordRegistryPin(widget, context);
  if (!pinResult.ok) {
    const pinFailure = pinResult as ResolvedRecordRegistryPinFailure;
    return {
      ok: false,
      title: widget.widgetType || "Widget",
      code: pinFailure.code,
      state: pinFailure.state,
      registryVersion: pinFailure.version,
      messages: [pinFailure.message],
    };
  }
  const pin = pinResult as ResolvedRecordRegistryPinSuccess;

  const entryTitle = pin.entry?.display_name ?? widget.widgetType;
  const specVersion = widget.spec_version ?? widget.specVersion;
  const renderMode = widget.render_mode ?? widget.renderMode;
  const rendererAdapter = widget.renderer_adapter ?? widget.rendererAdapter;
  const hasPlugin = widget.plugin !== undefined && widget.plugin !== null;
  const chartSpec = widget.chartSpec;
  if (specVersion !== undefined && specVersion !== "2.0" && specVersion !== "2.1" && specVersion !== "2.2") {
    return { ok: false, title: entryTitle, code: "SPEC_VERSION_UNSUPPORTED",
      state: "compatibility_unavailable", messages: [`Unsupported WidgetSpec version "${specVersion}".`] };
  }

  // Only unversioned historical records may infer their reader from the chart.
  const version = specVersion ?? (chartSpec?.spec_version === "2.0" ||
    renderMode === "plugin" || hasPlugin || chartSpec === undefined ? "2.1" : "2.0");
  if (version !== "2.0") {
    const pins = widget.dependency_pins ?? widget.dependencyPins;
    const legacy = version === "2.1";
    const inferredMode = hasPlugin ? "plugin" : pin.entry?.renderer ?? "chart_spec";
    const result = validatePinnedWidgetSpec({
      spec_version: version,
      widget_type: widget.widgetType,
      data_source_id: widget.dataSource,
      query: widget.query,
      registry_version: pin.version,
      registry_checksum: pin.checksum,
      render_mode: renderMode ?? (legacy ? inferredMode : undefined),
      renderer_adapter: rendererAdapter,
      chart_spec: chartSpec,
      plugin: legacy && widget.plugin
        ? { ...widget.plugin, config: widget.plugin.config ?? {} }
        : widget.plugin ?? undefined,
      dependency_pins: legacy
        ? { ...pins, registry: { version: pin.version, checksum: pin.checksum } }
        : pins,
      interactions: widget.interactions,
      sensitivity: widget.sensitivity,
    }, widget);
    if (result.ok === false) {
      const failure = result;
      return {
        ok: false,
        title: entryTitle,
        code: failure.code,
        state: failure.state,
        registryVersion: pin.version,
        registryChecksum: pin.checksum,
        entry: pin.entry,
        messages: [failure.message],
      };
    }
    return {
      ok: true,
      title: result.entry.display_name,
      registryVersion: result.registry_version,
      registryChecksum: result.registry_checksum,
      entry: result.entry,
      messages: [],
    };
  }

  // ChartSpec 1.0 records pinned to v1/v2/v3: still enforce render_mode and renderer_adapter
  // against the pinned Registry entry before canonical WidgetSpec 2.0 validation.
  if (pin.entry && renderMode !== undefined && renderMode !== pin.entry.renderer) {
    return {
      ok: false,
      title: entryTitle,
      code: "RENDERER_MISMATCH",
      registryVersion: pin.version,
      registryChecksum: pin.checksum,
      entry: pin.entry,
      messages: [
        `render_mode "${renderMode}" does not match registry entry renderer "${pin.entry.renderer}".`,
      ],
    };
  }
  if (
    pin.entry &&
    rendererAdapter !== undefined &&
    "allowed_renderer_adapters" in pin.entry &&
    !pin.entry.allowed_renderer_adapters.includes(rendererAdapter)
  ) {
    return {
      ok: false,
      title: entryTitle,
      code: "ADAPTER_NOT_ALLOWED",
      registryVersion: pin.version,
      registryChecksum: pin.checksum,
      entry: pin.entry,
      messages: [
        `Renderer adapter "${rendererAdapter}" is not allowed for ${widget.widgetType} under ${pin.version}.`,
      ],
    };
  }

  if (chartSpec?.spec_version !== "1.0" || hasPlugin) {
    return { ok: false, title: entryTitle, code: "CHART_VERSION_MISMATCH",
      messages: ["WidgetSpec 2.0 requires ChartSpec 1.0 without a plugin."] };
  }
  const canonicalV2: WidgetSpecV2 = {
    spec_version: "2.0",
    widget_id: widget.id,
    widget_type: widget.widgetType,
    title: widget.title,
    description: widget.purpose,
    why_this_widget: widget.whyIncluded,
    data_source_id: widget.dataSource,
    query: {
      filters: widget.query?.filters ?? {},
      ...(widget.query?.sort ? { sort: widget.query.sort } : {}),
      ...(widget.query?.limit !== undefined ? { limit: widget.query.limit } : {}),
      ...(widget.query?.window !== undefined ? { window: widget.query.window } : {}),
    },
    registry_version: pin.version as WidgetSpecV2["registry_version"],
    chart_spec: chartSpec,
    interactions: (widget.interactions ?? []) as WidgetSpecV2["interactions"],
    sensitivity: widget.sensitivity,
    can_export: widget.sensitivity === "public_market" || widget.sensitivity === "user_private",
    layout_constraints: {
      min_w: widget.placement.minWidth,
      min_h: widget.placement.minHeight,
      ...(widget.placement.maxWidth !== undefined ? { max_w: widget.placement.maxWidth } : {}),
      ...(widget.placement.maxHeight !== undefined ? { max_h: widget.placement.maxHeight } : {}),
    },
    version: 1,
    created_at: "1970-01-01T00:00:00Z",
  };

  const result = validateWidgetSpecAgainstRegistry(canonicalV2);
  if (!result.ok) {
    const failure = result as WidgetRegistryValidationFailure;
    return {
      ok: false,
      title: entryTitle,
      code: failure.code,
      state: failure.state,
      registryVersion: pin.version,
      registryChecksum: pin.checksum,
      entry: pin.entry,
      messages: [failure.message],
    };
  }
  const okResult = result as {
    ok: true;
    entry: AnyWidgetRegistryEntry;
    registry_version: WidgetRegistryVersion;
    registry_checksum: `sha256:${string}`;
  };
  return {
    ok: true,
    title: okResult.entry.display_name,
    registryVersion: okResult.registry_version,
    registryChecksum: okResult.registry_checksum,
    entry: okResult.entry,
    messages: [],
  };
}
