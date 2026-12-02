import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { useV5Live, __resetV5LiveCacheForTests } from "@/management/pages/v5/useV5Live";
import { readCockpitDataSources } from "@/lib/bff-v1/managementDataSources";
import { managementConsoleReads } from "@/lib/bff-v1/managementConsoleReads";
import { liveStatus } from "@/lib/bff-v1/liveStatus";

const cockpitKey = readFileSync("src/management/pages/oversight/_core.tsx", "utf8").match(/readCockpitDataSources\(\{ signal \}\).*cacheKey: "([^"]+)"/)![1];
const fullKey = readFileSync("src/management/pages/oversight/dataSources/DataSourceControlCenter.tsx", "utf8").match(/managementConsoleReads.dataSources\(\{ signal \}\).*cacheKey: "([^"]+)"/)![1];
const source = { schema_version: "management_data_source.v2", source_instance_id: "s1", instance: { data_source_id: "s1", display_name: "S1" }, definition: {}, observed: { health_state: "healthy" } };
function Probe({ summary }: { summary: boolean }) {
  const { data, loading } = useV5Live<unknown>((signal) => (summary ? readCockpitDataSources({ signal }) : managementConsoleReads.dataSources({ signal })), [], { cacheKey: summary ? cockpitKey : fullKey });
  return <pre data-testid="result">{loading ? "loading" : JSON.stringify(data)}</pre>;
}
beforeEach(() => {
  __resetV5LiveCacheForTests();
  liveStatus._reset({ mode: "live", effective: "live", baseUrl: "" });
});
afterEach(() => { cleanup(); __resetV5LiveCacheForTests(); vi.restoreAllMocks(); });
function mockFetch() {
  return vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => new Response(JSON.stringify(
    String(input).includes("/data-sources/summary")
      ? { data: { items: [{ id: "s1", name: "S1", status: "healthy", observed_at: null, freshness: null, reason: null }], summary: { total_items: 1, degraded_items: 0, status: "ok" }, status: "ok" } }
      : { data: { items: [source], status: "ok" } }
  ), { status: 200, headers: { "content-type": "application/json" } }));
}
it("navigating from the cockpit to the source page issues the full read and keeps v2 DTOs", async () => {
  const fetchSpy = mockFetch();
  render(<Probe summary />);
  await waitFor(() => expect(screen.getByTestId("result")).toHaveTextContent('"via":"summary"'));
  cleanup();
  render(<Probe summary={false} />);
  await waitFor(() => expect(fetchSpy.mock.calls.some(c => /\/data-sources$/.test(String(c[0])))).toBe(true));
  await waitFor(() => expect(screen.getByTestId("result")).toHaveTextContent("management_data_source.v2"));
});
it("navigating from the source page to the cockpit yields summary totals", async () => {
  const fetchSpy = mockFetch();
  render(<Probe summary={false} />);
  await waitFor(() => expect(screen.getByTestId("result")).toHaveTextContent("management_data_source.v2"));
  cleanup();
  render(<Probe summary />);
  await waitFor(() => expect(fetchSpy.mock.calls.some(c => String(c[0]).includes("/data-sources/summary"))).toBe(true));
  await waitFor(() => expect(screen.getByTestId("result")).toHaveTextContent('"total":1'));
});
