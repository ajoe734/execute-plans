import type { Loader } from "vega";

export class VegaRemoteLoaderDeniedError extends Error {
  readonly code = "VEGA_REMOTE_LOADER_DENIED" as const;
  readonly operation: "load" | "sanitize" | "http" | "file";
  readonly uri: string;

  constructor(operation: "load" | "sanitize" | "http" | "file", uri: string) {
    super(`DENY_REMOTE_LOADER blocked ${operation} for URI.`);
    this.name = "VegaRemoteLoaderDeniedError";
    this.operation = operation;
    this.uri = uri;
  }
}

export interface DenyRemoteLoader extends Loader {
  load: (uri: string, options?: unknown) => Promise<string>;
  sanitize: (uri: string, options?: unknown) => Promise<{ href: string }>;
  http: (uri: string, options?: unknown) => Promise<string>;
  file: (filename: string) => Promise<string>;
}

/**
 * Application-owned fail-closed Vega loader (SD_FREEZE_VEGA_LITE §4.2).
 * Passed in `new vega.View(runtime, { loader: DENY_REMOTE_LOADER })` constructor.
 * Rejects every URI across `load`, `sanitize`, `http`, and `file` without
 * inheriting any default network or filesystem delegate.
 */
export const DENY_REMOTE_LOADER: DenyRemoteLoader = Object.freeze({
  load(uri: string, _options?: unknown): Promise<string> {
    return Promise.reject(new VegaRemoteLoaderDeniedError("load", String(uri ?? "")));
  },
  sanitize(uri: string, _options?: unknown): Promise<{ href: string }> {
    return Promise.reject(new VegaRemoteLoaderDeniedError("sanitize", String(uri ?? "")));
  },
  http(uri: string, _options?: unknown): Promise<string> {
    return Promise.reject(new VegaRemoteLoaderDeniedError("http", String(uri ?? "")));
  },
  file(filename: string): Promise<string> {
    return Promise.reject(new VegaRemoteLoaderDeniedError("file", String(filename ?? "")));
  },
});

const UTC_DATE_ONLY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const UTC_ISO_TIMESTAMP_PATTERN =
  /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d{1,9})?)?(?:Z|[+-]\d{2}:?\d{2})$/;

/**
 * Validate that a temporal value is a governed UTC instant, ISO date, or finite epoch ms.
 * Zone-less date-time strings (e.g. "2026-12-08T09:30:00") are rejected so browser
 * local timezone never shifts or reassigns a bar (SD_FREEZE_VEGA_LITE §4.3).
 */
export function isValidGovernedUtcTimestamp(value: unknown): boolean {
  if (value === null || value === undefined) return true;
  if (typeof value === "number") {
    return Number.isFinite(value);
  }
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed) return false;
    if (UTC_DATE_ONLY_PATTERN.test(trimmed)) {
      return Number.isFinite(Date.parse(`${trimmed}T00:00:00Z`));
    }
    if (UTC_ISO_TIMESTAMP_PATTERN.test(trimmed)) {
      return Number.isFinite(Date.parse(trimmed));
    }
    return false;
  }
  return false;
}

/** Normalize a governed UTC timestamp value to epoch ms or ISO UTC string for display. */
export function formatUtcTimestampLabel(value: unknown, timezone = "UTC"): string {
  if (value === null || value === undefined) return "-";
  let ms: number;
  if (typeof value === "number" && Number.isFinite(value)) {
    ms = value;
  } else if (typeof value === "string") {
    const trimmed = value.trim();
    const normalized = UTC_DATE_ONLY_PATTERN.test(trimmed) ? `${trimmed}T00:00:00Z` : trimmed;
    ms = Date.parse(normalized);
  } else {
    return String(value);
  }
  if (!Number.isFinite(ms)) return String(value);
  const date = new Date(ms);
  if (timezone === "UTC") {
    return date.toISOString().replace(".000Z", "Z");
  }
  try {
    return new Intl.DateTimeFormat("en-CA", {
      timeZone: timezone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: false,
    }).format(date);
  } catch {
    return date.toISOString().replace(".000Z", "Z");
  }
}

export interface SafeTextTooltipController {
  handler: (handler: unknown, event: MouseEvent | PointerEvent | TouchEvent, item: unknown, value: unknown) => void;
  hide: () => void;
  destroy: () => void;
}

function formatTooltipScalar(value: unknown, isTemporal: boolean, timezone: string): string {
  if (value === null || value === undefined) return "null";
  if (isTemporal) {
    return formatUtcTimestampLabel(value, timezone);
  }
  if (typeof value === "number") {
    if (!Number.isFinite(value)) return "null";
    return Number.isInteger(value)
      ? value.toLocaleString("en-US")
      : value.toLocaleString("en-US", { maximumFractionDigits: 6 });
  }
  if (typeof value === "boolean") return String(value);
  if (typeof value === "string") return value;
  return JSON.stringify(value);
}

/**
 * Pure textContent-only tooltip handler over allowlisted tooltip fields (SD_FREEZE_VEGA_LITE §4.3).
 * Never uses `innerHTML`, `outerHTML`, or untrusted HTML formatting.
 */
export function createSafeTextTooltipHandler(options: {
  container: HTMLElement;
  allowedFields: ReadonlySet<string>;
  temporalFields?: ReadonlySet<string>;
  timezone?: string;
}): SafeTextTooltipController {
  const { container, allowedFields, temporalFields = new Set<string>(), timezone = "UTC" } = options;
  let tooltipEl: HTMLDivElement | null = null;
  let destroyed = false;

  const ensureElement = (): HTMLDivElement => {
    if (tooltipEl) return tooltipEl;
    const el = container.ownerDocument.createElement("div");
    el.setAttribute("role", "status");
    el.setAttribute("aria-live", "polite");
    el.setAttribute("data-testid", "vega-safe-text-tooltip");
    el.style.position = "absolute";
    el.style.pointerEvents = "none";
    el.style.zIndex = "30";
    el.style.background = "#171b22";
    el.style.border = "1px solid #3a4254";
    el.style.borderRadius = "6px";
    el.style.padding = "6px 8px";
    el.style.color = "#f0ece4";
    el.style.fontSize = "11px";
    el.style.lineHeight = "1.4";
    el.style.whiteSpace = "pre-line";
    el.style.maxWidth = "260px";
    el.style.boxShadow = "0 8px 20px rgba(0, 0, 0, 0.38)";
    el.style.display = "none";
    container.appendChild(el);
    tooltipEl = el;
    return el;
  };

  const hide = () => {
    if (tooltipEl) {
      tooltipEl.style.display = "none";
      tooltipEl.textContent = "";
    }
  };

  const destroy = () => {
    destroyed = true;
    hide();
    if (tooltipEl && tooltipEl.parentNode) {
      tooltipEl.parentNode.removeChild(tooltipEl);
    }
    tooltipEl = null;
  };

  const handler = (
    _handler: unknown,
    event: MouseEvent | PointerEvent | TouchEvent,
    _item: unknown,
    value: unknown,
  ) => {
    if (destroyed || value === null || value === undefined || value === "") {
      hide();
      return;
    }

    const lines: string[] = [];
    if (typeof value === "object" && !Array.isArray(value)) {
      const record = value as Record<string, unknown>;
      for (const [key, entryVal] of Object.entries(record)) {
        if (allowedFields.size > 0 && !allowedFields.has(key)) continue;
        lines.push(`${key}: ${formatTooltipScalar(entryVal, temporalFields.has(key), timezone)}`);
      }
    } else if (allowedFields.size === 0) {
      lines.push(formatTooltipScalar(value, false, timezone));
    }

    if (lines.length === 0) {
      hide();
      return;
    }

    const el = ensureElement();
    // Strictly textContent only — never innerHTML.
    el.textContent = lines.join("\n");
    el.style.display = "block";

    const rect = container.getBoundingClientRect();
    const clientX = "clientX" in event ? event.clientX : 0;
    const clientY = "clientY" in event ? event.clientY : 0;
    const x = Math.max(8, Math.min(Math.max(rect.width - 180, 8), clientX - rect.left + 12));
    const y = Math.max(8, Math.min(Math.max(rect.height - 60, 8), clientY - rect.top + 12));
    el.style.left = `${Math.round(x)}px`;
    el.style.top = `${Math.round(y)}px`;
  };

  return { handler, hide, destroy };
}
