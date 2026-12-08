import { renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { WidgetDataResolver } from "./WidgetDataResolver";
import { useWidgetData } from "./useWidgetData";

vi.mock("@/lib/auth/AuthProvider", () => ({
  useAuth: () => ({
    bffSession: { identity: { tenantId: "t1", userId: "u1", roles: ["viewer"], capabilities: [] } },
  }),
}));
vi.mock("@/lib/bff-v1/headers", () => ({
  getAuthProvider: () => ({ getTenantId: () => null }),
}));

describe("useWidgetData", () => {
  it("uses bffSession identity (dev cookie session) and shares one entitlementKey across widget types", async () => {
    const query = vi.fn(async (_req?: unknown) => ({
      widget_type: "x", status: "ok", source: "s", as_of: "", cutoff: "", lineage: [], data: { rows: [{ a: 1 }] },
    }));
    const resolver = new WidgetDataResolver(query as never);
    const base = { registryVersion: "v2", resolver };
    const a = renderHook(() => useWidgetData({ ...base, widgetType: "a" }));
    const b = renderHook(() => useWidgetData({ ...base, widgetType: "b" }));
    await waitFor(() => expect(a.result.current.state).not.toBe("loading"));
    await waitFor(() => expect(b.result.current.state).not.toBe("loading"));
    expect(query).toHaveBeenCalledTimes(2);
    expect(query.mock.calls[0][0]).toMatchObject({ tenant_id: "t1", user_id: "u1" });
    a.rerender();
    expect(query).toHaveBeenCalledTimes(2);
  });
});
