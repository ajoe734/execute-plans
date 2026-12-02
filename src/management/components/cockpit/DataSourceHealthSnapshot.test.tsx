// FE-COCKPIT-DATA-SOURCE-SUMMARY-20261201 — card renders per-source facts from the summary shape.
import { render, screen } from "@testing-library/react";
import { I18nextProvider } from "react-i18next";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import i18n from "@/i18n";
import { liveStatus } from "@/lib/bff-v1/liveStatus";
import { adaptCockpitSummaryRead, readCockpitDataSources } from "@/lib/bff-v1/managementDataSources";
import { DataSourceHealthSnapshot } from "./DataSourceHealthSnapshot";

const body = {
  data: {
    items: [
      { id: "a", name: "TWSE quotes", status: "healthy", observed_at: "2026-12-01T07:50:00Z", freshness: "fresh", reason: null },
      { id: "b", name: "News feed", status: "degraded", observed_at: "2026-11-30T01:00:00Z", freshness: "stale", reason: "upstream_timeout" },
    ],
    summary: { total_items: 2, returned_items: 2, degraded_items: 1, observed_at: "2026-12-01T07:50:00Z", status: "ok" },
    status: "ok",
  },
};
const NOW = Date.parse("2026-12-01T08:00:00Z");

function renderCard(props: Partial<React.ComponentProps<typeof DataSourceHealthSnapshot>>) {
  void i18n.changeLanguage("en-US");
  return render(
    <I18nextProvider i18n={i18n}><MemoryRouter>
      <DataSourceHealthSnapshot summary={undefined} loading={false} failed={false} now={NOW} {...props} />
    </MemoryRouter></I18nextProvider>,
  );
}

describe("DataSourceHealthSnapshot", () => {
  afterEach(() => vi.restoreAllMocks());
  it("renders name, status, observed time, freshness and reason per source, unhealthy first", () => {
    renderCard({ summary: adaptCockpitSummaryRead(body) });
    const rows = screen.getAllByTestId("data-sources-row");
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveTextContent("News feed");
    expect(rows[0]).toHaveTextContent("degraded");
    expect(rows[0]).toHaveTextContent("stale");
    expect(rows[0]).toHaveTextContent("upstream_timeout");
    expect(rows[1]).toHaveTextContent("TWSE quotes");
    expect(rows[1]).toHaveTextContent("fresh");
  });

  it("shows a named unavailable state with its reason, never an empty healthy card", () => {
    renderCard({ summary: undefined, failed: true, reason: "owner_unreachable" });
    expect(screen.getByTestId("data-sources-unavailable")).toBeInTheDocument();
    expect(screen.getByTestId("data-sources-unavailable-reason")).toHaveTextContent("owner_unreachable");
    expect(screen.queryByTestId("data-sources-row")).toBeNull();
  });

  it("renders the fallback-full card with the same per-source facts", () => {
    const card = adaptCockpitSummaryRead({ data: { items: [] } });
    renderCard({ summary: { ...card, total: 1, degraded: 1, items: [{ id: "s", name: "Old BFF source", status: "degraded", observedAt: "2026-12-01T07:50:00Z", freshness: "stale", reason: "upstream_timeout" }] } });
    const row = screen.getByTestId("data-sources-row");
    expect(row).toHaveTextContent("Old BFF source");
    expect(row).toHaveTextContent("stale");
    expect(row).toHaveTextContent("upstream_timeout");
  });

  it("renders a legacy-state source from the 404 fallback as down and degraded", async () => {
    liveStatus._reset({ mode: "live", effective: "live", baseUrl: "" });
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const notFound = /data-sources\/summary/.test(String(input));
      return new Response(
        JSON.stringify(notFound ? { detail: "Not Found" } : { items: [{ connector_id: "legacy-a", name: "Legacy source", state: "down", observed_at: "2026-12-01T07:50:00Z", freshness: "stale", reason: "upstream_timeout" }] }),
        { status: notFound ? 404 : 200, headers: { "content-type": "application/json" } },
      );
    });
    const card = await readCockpitDataSources();
    expect(card.degraded).toBe(1);
    renderCard({ summary: card });
    const row = screen.getByTestId("data-sources-row");
    expect(row).toHaveTextContent("Legacy source");
    expect(row).toHaveTextContent("down");
    expect(row).toHaveTextContent("upstream_timeout");
    expect(row).toHaveTextContent(/07:50|7:50|Dec|12/);
  });

  it("zh-TW labels exist", () => {
    void i18n.changeLanguage("zh-TW");
    expect(i18n.t("mgmt.cockpit.dataSources.freshness")).toBe("新鮮度");
    expect(i18n.t("mgmt.cockpit.dataSources.unavailableReason", { reason: "x" })).toBe("原因：x");
  });
});
