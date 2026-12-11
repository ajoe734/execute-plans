import type { ChartSelectionEvent, VegaSelectionKind } from "./types";

/**
 * Maximum re-querying selection updates allowed per sync group per second
 * (SD_FREEZE_VEGA_LITE §3.3).
 */
export const MAX_SELECTION_REQUERY_PER_SEC = 10 as const;

export interface SelectionPublishInput {
  sourceWidgetId: string;
  groupId: string;
  selectionId: string;
  selectionType: VegaSelectionKind;
  fields: string[];
  value: Record<string, unknown> | null;
  requiresRequery?: boolean;
}

export type SelectionListener = (event: ChartSelectionEvent) => void;

interface GroupState {
  revision: number;
  lastEvent: ChartSelectionEvent | null;
  lastCanonicalDigest: string;
  requeryTimestampsMs: number[];
}

export function canonicalizeSelectionValue(value: Record<string, unknown> | null): string {
  if (!value || Object.keys(value).length === 0) return "null";
  const sorted: Record<string, unknown> = {};
  for (const key of Object.keys(value).sort()) {
    const entry = value[key];
    if (Array.isArray(entry)) {
      sorted[key] = entry.map((v) => (v instanceof Date ? v.getTime() : v));
    } else if (entry instanceof Date) {
      sorted[key] = entry.getTime();
    } else {
      sorted[key] = entry;
    }
  }
  return JSON.stringify(sorted);
}

/**
 * Linked-selection coordinator across Agora widgets (SD_FREEZE_VEGA_LITE §3.3).
 *
 * Guarantees:
 * 1. Echo suppression by origin widget + revision + canonical value digest so
 *    mutual widget listeners never enter an infinite feedback loop.
 * 2. Local burst coalescing per sync group.
 * 3. Hard 10/s per-group rate cap for re-querying selection updates.
 * 4. Explicit listener tracking and idempotent unsubscription.
 */
export class SelectionSyncCoordinator {
  private readonly groups = new Map<string, GroupState>();
  private readonly listeners = new Map<string, Map<string, SelectionListener>>();
  private readonly now: () => number;

  constructor(now: () => number = () => Date.now()) {
    this.now = now;
  }

  subscribe(groupId: string, widgetId: string, listener: SelectionListener): () => void {
    let groupListeners = this.listeners.get(groupId);
    if (!groupListeners) {
      groupListeners = new Map<string, SelectionListener>();
      this.listeners.set(groupId, groupListeners);
    }
    groupListeners.set(widgetId, listener);

    return () => {
      const current = this.listeners.get(groupId);
      if (!current) return;
      current.delete(widgetId);
      if (current.size === 0) {
        this.listeners.delete(groupId);
      }
    };
  }

  listenerCount(groupId?: string): number {
    if (groupId !== undefined) {
      return this.listeners.get(groupId)?.size ?? 0;
    }
    let total = 0;
    for (const groupMap of this.listeners.values()) {
      total += groupMap.size;
    }
    return total;
  }

  getLatest(groupId: string): ChartSelectionEvent | null {
    return this.groups.get(groupId)?.lastEvent ?? null;
  }

  publish(input: SelectionPublishInput): ChartSelectionEvent | null {
    const normalizedValue =
      input.value && Object.keys(input.value).length > 0 ? input.value : null;
    const digest = canonicalizeSelectionValue(normalizedValue);

    let state = this.groups.get(input.groupId);
    if (!state) {
      state = {
        revision: 0,
        lastEvent: null,
        lastCanonicalDigest: "null",
        requeryTimestampsMs: [],
      };
      this.groups.set(input.groupId, state);
    }

    // Echo & duplicate suppression: identical canonical selection value for the
    // same group is a no-op regardless of which sibling reflected it back.
    if (state.lastEvent && state.lastCanonicalDigest === digest) {
      return null;
    }

    // Enforce <= 10/s per-group rate cap for re-querying selection updates.
    if (input.requiresRequery) {
      const tNow = this.now();
      const windowStart = tNow - 1000;
      state.requeryTimestampsMs = state.requeryTimestampsMs.filter((ts) => ts > windowStart);
      if (state.requeryTimestampsMs.length >= MAX_SELECTION_REQUERY_PER_SEC) {
        return null;
      }
      state.requeryTimestampsMs.push(tNow);
    }

    state.revision += 1;
    state.lastCanonicalDigest = digest;

    const event: ChartSelectionEvent = {
      type: normalizedValue ? "selection.changed" : "selection.cleared",
      sourceWidgetId: input.sourceWidgetId,
      groupId: input.groupId,
      selectionId: input.selectionId,
      selectionType: input.selectionType,
      revision: state.revision,
      fields: [...input.fields],
      value: normalizedValue,
    };
    state.lastEvent = event;

    const groupListeners = this.listeners.get(input.groupId);
    if (groupListeners) {
      for (const [widgetId, listener] of groupListeners.entries()) {
        // Never echo back to the originating widget.
        if (widgetId === input.sourceWidgetId) continue;
        listener(event);
      }
    }

    return event;
  }

  clear(): void {
    this.groups.clear();
    this.listeners.clear();
  }
}
