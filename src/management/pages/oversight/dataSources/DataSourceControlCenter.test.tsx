import { fireEvent, render, screen, within } from "@testing-library/react";
import { I18nextProvider } from "react-i18next";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import i18n from "@/i18n";
import { adaptDataSource, adaptDataSourceV2OrLegacy } from "@/lib/bff-v1/managementConsoleReads";
import {
  adaptManagementPersonaFleet,
  type ManagementPersonaFleetRow,
} from "@/lib/bff-v1/management";
import {
  managementDataSourceReads,
  normalizeManagementDataSourceDetail,
  type ManagementDataSourceV2DTO,
} from "@/lib/bff-v1/managementDataSources";
import type { SystemDataSourceRecord } from "@/lib/v5/management/systemDataSources";
import {
  DataSourceControlCenter,
  countFleetConsumingPersonas,
  fallbackPersonaSourceRecord,
  personaDataSourceRecords,
  personaSourceRecord,
} from "./DataSourceControlCenter";
import { DataSourceDetailDrawer } from "./DataSourceDetailDrawer";
import { DataSourceInstancesTable } from "./DataSourceInstancesTable";
import {
  MISSING_DATA_SOURCE_FIELD_LABEL,
  fmtToken,
  resolveLegacyProviderKeyLabel,
  resolveLegacyProviderLabel,
  v2ToLegacyRecord,
} from "./dataSourceModels";

const mocks = vi.hoisted(() => ({
  useV5Live: vi.fn(),
}));

vi.mock("@/management/pages/v5/useV5Live", () => ({
  useV5Live: mocks.useV5Live,
}));

function renderControlCenter(initialEntry = "/management/data-sources") {
  return render(
    <I18nextProvider i18n={i18n}>
      <MemoryRouter initialEntries={[initialEntry]}>
        <Routes>
          <Route path="/management/data-sources" element={<DataSourceControlCenter />} />
        </Routes>
      </MemoryRouter>
    </I18nextProvider>,
  );
}

function legacyConnectorRecord(
  overrides: Partial<SystemDataSourceRecord> = {},
): SystemDataSourceRecord {
  return {
    providerKey: "tw-twse-tpex-official-market",
    provider: "TWSE / TPEX Official Market",
    markets: ["TW"],
    sourceClasses: ["official_reference"],
    status: "enabled",
    tone: "muted",
    credentialState: "unknown",
    readOnly: true,
    orderCapableProvider: false,
    orderSideEffectsAllowed: false,
    capitalSideEffectsAllowed: false,
    liveIngestionEnabled: false,
    consumerPersonaIds: [],
    consumerPersonaNames: [],
    evidenceRefs: [],
    unavailableRefs: [],
    reasons: [],
    ...overrides,
  };
}

describe("DataSourceControlCenter — unavailable, degraded legacy, and nan-free truth (FE-DATA-SOURCES-UNAVAILABLE-NOT-ZERO-20261120)", () => {
  beforeEach(async () => {
    vi.restoreAllMocks();
    mocks.useV5Live.mockReset();
    await i18n.changeLanguage("zh-TW");
  });

  afterEach(async () => {
    await i18n.changeLanguage("en-US");
  });

  it("shows unavailable state and translated read_timeout reason in header and table instead of 0 / 0/0 counts (2026-11-20 02:50Z hosted reproduction)", async () => {
    // Exact hosted shape observed 2026-11-20 02:50Z:
    // GET /bff/management/data-sources returned data.status=unavailable with
    // meta.surfaces.data_sources.reason=read_timeout in 4/4 reads.
    const hostedTimeoutResponse = {
      data: {
        id: "management-data-sources",
        items: [],
        summary: {
          total_items: 0,
          returned_items: 0,
          status: "unavailable",
          source: "unavailable",
        },
        status: "unavailable",
        source: "unavailable",
      },
      items: [],
      meta: {
        status: "unavailable",
        source: "unavailable",
        surfaces: {
          data_sources: {
            status: "unavailable",
            source: "unavailable",
            reason: "read_timeout",
            message: "Source-ingest registry is unavailable or unconfigured.",
          },
        },
        degradation: {
          reason: "read_timeout",
        },
      },
    };

    mocks.useV5Live.mockImplementation(
      (_loader: unknown, _deps: unknown, opts?: { cacheKey?: string }) => {
        if (opts?.cacheKey === "oversight.dataSources") {
          return {
            data: hostedTimeoutResponse,
            loading: false,
            refresh: vi.fn(),
          };
        }
        return {
          data: [],
          loading: false,
          refresh: vi.fn(),
        };
      },
    );

    renderControlCenter();

    // Header shows unavailable status and translated read_timeout reason in zh-TW
    expect(screen.getByTestId("data-sources-header-state")).toHaveTextContent("不可用");
    expect(screen.getByTestId("data-sources-header-reason")).toHaveTextContent("原因：上游讀取逾時");

    // Unavailable banner and table both show unavailable status and translated reason
    const unavailableCard = screen.getByTestId("data-sources-unavailable");
    expect(unavailableCard).toHaveTextContent("不可用");
    expect(unavailableCard).toHaveTextContent("原因：上游讀取逾時");

    const tableSurfaceBar = screen.getByTestId("instances-table-surface-status");
    expect(tableSurfaceBar).toHaveTextContent("不可用");
    expect(tableSurfaceBar).toHaveTextContent("原因：上游讀取逾時");

    const tableEmptyRow = screen.getByTestId("instances-table-empty-row");
    expect(tableEmptyRow).toHaveTextContent("不可用");
    expect(tableEmptyRow).toHaveTextContent("原因：上游讀取逾時");

    // No count is shown as 0 or 0/0 when the surface is unavailable
    expect(screen.queryByText("0")).not.toBeInTheDocument();
    expect(screen.queryByText("0/0")).not.toBeInTheDocument();
    expect(screen.queryByTestId("data-sources-authoritative-empty")).not.toBeInTheDocument();

    // Switch to en-US and verify translated state and reason
    await i18n.changeLanguage("en-US");
    expect(screen.getByTestId("data-sources-header-state")).toHaveTextContent("Unavailable");
    expect(screen.getByTestId("data-sources-header-reason")).toHaveTextContent(
      "Reason: Upstream read timed out",
    );
    expect(screen.getByTestId("instances-table-surface-status")).toHaveTextContent(
      "Reason: Upstream read timed out",
    );
    expect(screen.queryByText("0")).not.toBeInTheDocument();
    expect(screen.queryByText("0/0")).not.toBeInTheDocument();
  });

  it("labels a degraded legacy projection with source legacy_projection and translated reason in header and table without rendering 0 for unverified counts", async () => {
    const degradedLegacyResponse = {
      items: [legacyConnectorRecord()],
      meta: {
        status: "degraded",
        source: "legacy_projection",
        reason:
          "v2 source management store is empty (zero instances); serving source-ingest connector registry as degraded legacy_projection.",
        surfaces: {
          data_sources: {
            status: "degraded",
            source: "legacy_projection",
            reason:
              "v2 source management store is empty (zero instances); serving source-ingest connector registry as degraded legacy_projection.",
          },
        },
      },
    };

    mocks.useV5Live
      .mockReturnValueOnce({
        data: degradedLegacyResponse,
        loading: false,
        refresh: vi.fn(),
      })
      .mockReturnValueOnce({
        data: [],
        loading: false,
        refresh: vi.fn(),
      });

    renderControlCenter();

    // Header labels degraded state, legacy_projection source, and translated reason
    expect(screen.getByTestId("data-sources-header-state")).toHaveTextContent("降級");
    expect(screen.getByTestId("data-sources-header-source")).toHaveTextContent(
      "舊版相容投影 (legacy_projection)",
    );
    expect(screen.getByTestId("data-sources-header-reason")).toHaveTextContent(
      "V2 資料源管理儲存區為空（0 個實例），目前改由舊版相容投影（legacy_projection）提供連接器註冊表資料。",
    );

    // Degraded banner and table status bar also show degraded state, legacy_projection, and translated reason
    const banner = screen.getByTestId("degraded-legacy-banner");
    expect(banner).toHaveTextContent("舊版相容投影模式");
    expect(banner).toHaveTextContent("降級");
    expect(banner).toHaveTextContent("legacy_projection");
    expect(banner).toHaveTextContent(
      "V2 資料源管理儲存區為空（0 個實例），目前改由舊版相容投影（legacy_projection）提供連接器註冊表資料。",
    );

    const tableBar = screen.getByTestId("instances-table-surface-status");
    expect(tableBar).toHaveTextContent("降級");
    expect(tableBar).toHaveTextContent("legacy_projection");

    const table = screen.getByRole("table", { name: "資料源管理" });
    expect(within(table).getByText("TWSE / TPEX Official Market")).toBeInTheDocument();
    expect(within(table).getAllByText("legacy_projection").length).toBeGreaterThan(0);

    // Unverified zero counts in degraded mode show 未回報 / 已降級 rather than 0 or 0/1
    expect(screen.queryByText("0")).not.toBeInTheDocument();
    expect(screen.queryByText("0/1")).not.toBeInTheDocument();
    expect(screen.queryByText("0/0")).not.toBeInTheDocument();
    expect(screen.getAllByText("未回報").length).toBeGreaterThan(0);
  });

  it("shows generic degraded copy for a non-legacy degraded service_client response without claiming legacy projection mode or showing 0 counts", async () => {
    const nonLegacyDegradedResponse = {
      items: [],
      meta: {
        status: "degraded",
        source: "service_client",
        surfaces: {
          data_sources: {
            status: "degraded",
            source: "service_client",
            reason: "read_timeout",
          },
        },
      },
    };

    mocks.useV5Live.mockImplementation(
      (_loader: unknown, _deps: unknown, opts?: { cacheKey?: string }) => {
        if (opts?.cacheKey === "oversight.dataSources") {
          return {
            data: nonLegacyDegradedResponse,
            loading: false,
            refresh: vi.fn(),
          };
        }
        return {
          data: [],
          loading: false,
          refresh: vi.fn(),
        };
      },
    );

    renderControlCenter();

    expect(screen.getByTestId("data-sources-header-state")).toHaveTextContent("降級");
    expect(screen.getByTestId("data-sources-header-reason")).toHaveTextContent("原因：上游讀取逾時");
    expect(screen.queryByTestId("data-sources-header-source")).not.toBeInTheDocument();

    const banner = screen.getByTestId("degraded-legacy-banner");
    expect(banner).toHaveTextContent("資料源表面降級");
    expect(banner).toHaveTextContent("原因：上游讀取逾時");
    expect(banner).not.toHaveTextContent("舊版相容投影模式");
    expect(banner).not.toHaveTextContent("legacy_projection");

    const tableBar = screen.getByTestId("instances-table-surface-status");
    expect(tableBar).toHaveTextContent("降級");
    expect(tableBar).toHaveTextContent("原因：上游讀取逾時");
    expect(tableBar).not.toHaveTextContent("legacy_projection");

    expect(screen.queryByText("0")).not.toBeInTheDocument();
    expect(screen.queryByText("0/0")).not.toBeInTheDocument();
    expect(screen.queryByText(/舊版相容投影/)).not.toBeInTheDocument();
    expect(screen.queryByText(/legacy_projection/i)).not.toBeInTheDocument();

    await i18n.changeLanguage("en-US");
    expect(screen.getByTestId("degraded-legacy-banner")).toHaveTextContent(
      "Data Source Surface Degraded",
    );
    expect(screen.getByTestId("degraded-legacy-banner")).not.toHaveTextContent(
      "Legacy Compatibility Projection Mode",
    );
    expect(screen.queryByText("0")).not.toBeInTheDocument();
    expect(screen.queryByText("0/0")).not.toBeInTheDocument();
  });

  it("renders 未回報 instead of unknown when real adaptDataSourceV2OrLegacy or adaptDataSource omits provider and lifecycle/status fields", () => {
    const adaptedV2 = adaptDataSourceV2OrLegacy(
      {
        source_instance_id: "source-known",
        connector_id: "connector-known",
        definition: {},
        instance: {},
        desired: {},
        observed: {},
      },
      0,
    ) as ManagementDataSourceV2DTO;

    const legacyFromAdapted = v2ToLegacyRecord(adaptedV2);
    expect(legacyFromAdapted.providerKey).toBe("connector-known");
    expect(legacyFromAdapted.provider).toBe("未回報");
    expect(legacyFromAdapted.status).toBe("未回報");

    const adaptedLegacy = adaptDataSource({}, 0);

    mocks.useV5Live
      .mockReturnValueOnce({
        data: {
          items: [adaptedV2, adaptedLegacy],
          meta: {
            status: "ok",
            source: "service_client",
          },
        },
        loading: false,
        refresh: vi.fn(),
      })
      .mockReturnValueOnce({
        data: [],
        loading: false,
        refresh: vi.fn(),
      });

    renderControlCenter();

    const table = screen.getByRole("table", { name: "資料源管理" });
    expect(within(table).getByText("source-known")).toBeInTheDocument();
    // 6 未回報 labels on the V2 row (provider, definition_state, desired_lifecycle, health_state, reconciliation_status, credential_state)
    // plus 5 未回報 labels on the legacy row (provider, providerKey, desired status, observed status, credentialState)
    expect(within(table).getAllByText("未回報").length).toBeGreaterThanOrEqual(6);
    expect(within(table).queryByText(/^unknown$/i)).not.toBeInTheDocument();
    expect(within(table).queryByText(/^nan$/i)).not.toBeInTheDocument();
    expect(within(table).queryByText(/^data-source-1$/i)).not.toBeInTheDocument();
  });

  it("renders 未回報 for a legacy record with a real connector ID when provider is omitted, preserves explicit provider equal to connector key or provider-only responses, and preserves authoritative source-1 / connector-1 view routing IDs", () => {
    const legacyWithConnectorOnly = adaptDataSource(
      { connector_id: "tw-registry", status: "enabled" },
      0,
    );
    const legacyWithMatchingProviderAndConnector = adaptDataSource(
      { connector_id: "twse", provider: "twse", status: "enabled" },
      1,
    );
    const legacyWithProviderOnly = adaptDataSource(
      { provider: "TWSE", status: "enabled" },
      2,
    );
    const v2WithNumericId = adaptDataSourceV2OrLegacy(
      {
        source_instance_id: "source-1",
        connector_id: "connector-1",
        provider: "TWSE",
        definition: {},
        instance: {},
      },
      0,
    );

    expect(resolveLegacyProviderLabel(legacyWithConnectorOnly)).toBe("未回報");
    expect(resolveLegacyProviderKeyLabel(legacyWithConnectorOnly)).toBe("tw-registry");
    expect(resolveLegacyProviderLabel(legacyWithMatchingProviderAndConnector)).toBe("twse");
    expect(resolveLegacyProviderKeyLabel(legacyWithMatchingProviderAndConnector)).toBe("twse");
    expect(resolveLegacyProviderLabel(legacyWithProviderOnly)).toBe("TWSE");
    expect(resolveLegacyProviderKeyLabel(legacyWithProviderOnly)).toBe("TWSE");

    const select = vi.fn();

    render(
      <I18nextProvider i18n={i18n}>
        <MemoryRouter>
          <DataSourceInstancesTable
            records={[
              legacyWithConnectorOnly,
              legacyWithMatchingProviderAndConnector,
              legacyWithProviderOnly,
              v2WithNumericId,
            ]}
            onSelectSource={select}
            onExecuteAction={vi.fn()}
          />
        </MemoryRouter>
      </I18nextProvider>,
    );

    const rows = screen.getAllByRole("row");
    const connectorOnlyCell = within(rows[1]).getAllByRole("cell")[0];
    expect(connectorOnlyCell.querySelector(".font-semibold")).toHaveTextContent(
      "未回報",
    );
    expect(connectorOnlyCell.querySelector(".font-mono")).toHaveTextContent(
      "tw-registry",
    );

    const matchingProviderCell = within(rows[2]).getAllByRole("cell")[0];
    expect(matchingProviderCell.querySelector(".font-semibold")).toHaveTextContent(
      "twse",
    );
    expect(matchingProviderCell.querySelector(".font-mono")).toHaveTextContent(
      "twse",
    );

    const providerOnlyCell = within(rows[3]).getAllByRole("cell")[0];
    expect(providerOnlyCell.querySelector(".font-semibold")).toHaveTextContent(
      "TWSE",
    );
    expect(providerOnlyCell.querySelector(".font-mono")).toHaveTextContent(
      "TWSE",
    );

    fireEvent.click(within(rows[4]).getByRole("button", { name: "檢視" }));
    expect(select).toHaveBeenCalledWith("source-1", v2WithNumericId);
  });

  it("shows 0 and 0/0 counts only when the BFF returns a successful empty list", () => {
    mocks.useV5Live
      .mockReturnValueOnce({
        data: {
          items: [],
          meta: {
            status: "ok",
            source: "service_client",
            surfaces: {
              data_sources: {
                status: "ok",
                source: "service_client",
              },
            },
          },
        },
        loading: false,
        refresh: vi.fn(),
      })
      .mockReturnValueOnce({
        data: [],
        loading: false,
        refresh: vi.fn(),
      });

    renderControlCenter();

    expect(screen.getByTestId("data-sources-authoritative-empty")).toBeInTheDocument();
    expect(screen.getByText("尚未設定資料源")).toBeInTheDocument();
    expect(screen.getByText("0/0")).toBeInTheDocument();
    expect(screen.getAllByText("0").length).toBeGreaterThanOrEqual(4);
    expect(screen.queryByTestId("data-sources-unavailable")).not.toBeInTheDocument();
    expect(screen.queryByTestId("degraded-legacy-banner")).not.toBeInTheDocument();
  });

  it("never falls back to nan in DataSourceControlCenter or its models; missing provider or status reads 未回報", () => {
    expect(MISSING_DATA_SOURCE_FIELD_LABEL).toBe("未回報");
    expect(fmtToken("nan", MISSING_DATA_SOURCE_FIELD_LABEL)).toBe("未回報");
    expect(fmtToken("NaN", MISSING_DATA_SOURCE_FIELD_LABEL)).toBe("未回報");
    expect(fmtToken("", MISSING_DATA_SOURCE_FIELD_LABEL)).toBe("未回報");
    expect(fmtToken(undefined, MISSING_DATA_SOURCE_FIELD_LABEL)).toBe("未回報");

    const personaRow: ManagementPersonaFleetRow = {
      personaId: "persona-missing-source-fields",
      personaName: "Missing Source Persona",
      owner: "pantheon-dev",
      ooda: "Observe",
      autonomy: "supervised",
      perfDelta: 0,
      humanNeeded: false,
      lastMutation: "2026-11-20",
      dataSourceStatus: {
        state: "nan",
        summary: "Summary without declared providers",
        providerStatuses: {},
        providerStatusCounts: {},
        providerCount: 1,
        readbackRefs: [],
        unavailableRefs: [],
        readOnly: true,
        orderSideEffectsAllowed: false,
        capitalSideEffectsAllowed: false,
        liveIngestionEnabled: false,
      },
      dataSources: [],
    };

    const fallbackRecord = fallbackPersonaSourceRecord(personaRow);
    expect(fallbackRecord).not.toBeNull();
    expect(fallbackRecord?.provider).toBe("未回報");
    expect(fallbackRecord?.providerKey).toBe("未回報");
    expect(fallbackRecord?.status).toBe("未回報");

    const explicitNanSourceRecord = personaSourceRecord(personaRow, {
      providerKey: "nan",
      provider: "nan",
      status: "nan",
      readOnly: true,
      orderCapableProvider: false,
      orderSideEffectsAllowed: false,
      capitalSideEffectsAllowed: false,
    });
    expect(explicitNanSourceRecord.provider).toBe("未回報");
    expect(explicitNanSourceRecord.providerKey).toBe("未回報");
    expect(explicitNanSourceRecord.status).toBe("未回報");

    const projectedV2 = v2ToLegacyRecord({
      schema_version: "management_data_source.v2",
      source_instance_id: "nan",
      connector_id: "nan",
      provider: "nan",
      source_class: "nan",
      definition: {
        definition_id: "nan",
        adapter_token: "nan",
        provider: "nan",
        definition_state: "nan",
      },
      instance: {
        data_source_id: "nan",
        source_kind: "data_source",
        definition_id: "nan",
        connector_id: "nan",
        provider: "nan",
        source_class: "nan",
        lifecycle_state: "nan",
      },
      desired: {
        source_instance_id: "nan",
        desired_lifecycle: "nan",
      },
      observed: {
        source_instance_id: "nan",
        effective_lifecycle: "nan",
        health_state: "nan",
      },
      allowed_actions: {
        canValidate: false,
        canCanary: false,
        canEnable: false,
        canDisable: false,
        canDegrade: false,
        canResume: false,
        canChangeSchedule: false,
        canReplace: false,
        canRetire: false,
        blockedReasons: [],
      },
      allowedActions: {
        canValidate: false,
        canCanary: false,
        canEnable: false,
        canDisable: false,
        canDegrade: false,
        canResume: false,
        canChangeSchedule: false,
        canReplace: false,
        canRetire: false,
        blockedReasons: [],
      },
    } as ManagementDataSourceV2DTO);
    expect(projectedV2.provider).toBe("未回報");
    expect(projectedV2.providerKey).toBe("未回報");
    expect(projectedV2.status).toBe("未回報");

    const derivedRecords = personaDataSourceRecords(personaRow);
    expect(derivedRecords).toHaveLength(1);
    expect(derivedRecords[0].provider).toBe("未回報");
    expect(derivedRecords[0].status).toBe("未回報");

    mocks.useV5Live
      .mockReturnValueOnce({
        data: { items: [] },
        loading: false,
        refresh: vi.fn(),
      })
      .mockReturnValueOnce({
        data: [personaRow],
        loading: false,
        refresh: vi.fn(),
      });

    renderControlCenter(
      "/management/data-sources?persona=persona-missing-source-fields",
    );

    expect(screen.getAllByText("未回報").length).toBeGreaterThanOrEqual(2);
    expect(screen.queryByText(/^nan$/i)).not.toBeInTheDocument();
  });
});

describe("DataSourceDetailDrawer — datasets, offering reason and last record time (FE-DATA-SOURCE-DETAIL-DATASETS-AND-OFFERING-20261226)", () => {
  beforeEach(async () => {
    vi.restoreAllMocks();
    // Keep the drawer on the supplied source: every follow-up read fails.
    vi.spyOn(managementDataSourceReads, "detail").mockRejectedValue(new Error("offline"));
    vi.spyOn(managementDataSourceReads, "runs").mockRejectedValue(new Error("offline"));
    vi.spyOn(managementDataSourceReads, "receipts").mockRejectedValue(new Error("offline"));
    await i18n.changeLanguage("en-US");
  });

  function renderDrawer(raw: Record<string, unknown>) {
    const source = normalizeManagementDataSourceDetail({
      source_instance_id: "collector-tw-macro-dgbas",
      ...raw,
    });
    render(
      <I18nextProvider i18n={i18n}>
        <MemoryRouter>
          <DataSourceDetailDrawer
            open
            onOpenChange={vi.fn()}
            sourceInstanceId={source.source_instance_id}
            initialSource={source}
          />
        </MemoryRouter>
      </I18nextProvider>,
    );
  }

  it("renders string and object-shaped datasets by name, never [object Object]", () => {
    renderDrawer({
      instance: {
        datasets: [
          "tw_price_daily",
          { dataset: "TaiwanStockPrice", normalized_dataset: "tw_price_reference" },
          { name: "Monthly revenue", id: "ds-1" },
          { dataset_id: "tw_valuation" },
          { label: "Broker top" },
          {},
          { name: { en: "nested" } },
        ],
      },
    });

    expect(
      screen.getByText("tw_price_daily / TaiwanStockPrice / Monthly revenue / tw_valuation / Broker top"),
    ).toBeInTheDocument();
    expect(document.body).not.toHaveTextContent("[object Object]");
  });

  it.each([
    [
      "controller observed state",
      { observed: { health_state: "healthy", last_run: { collector_offered: false, offering_reason: "upstream returned 403" } } },
    ],
    ["offered flag", { offered: false, offered_reason: "upstream returned 403", observed: { health_state: "healthy" } }],
    [
      "observed offering projection",
      {
        observed: {
          health_state: "degraded",
          collector_offering: { offered: false, reason: "upstream returned 403", collector_status: "partial" },
        },
      },
    ],
    [
      "lineage health offering projection",
      {
        lineage_summary: {
          health: {
            collector_offering: { offered: false, reason: "upstream returned 403", collector_status: null },
          },
        },
      },
    ],
  ])("shows the not-offered state and host reason from the %s", (_shape, raw) => {
    renderDrawer(raw);

    const banner = screen.getByTestId("data-source-not-offered");
    expect(banner).toHaveTextContent("Source is not offered by the collector host");
    expect(banner).toHaveTextContent("Host reason: upstream returned 403");
    expect(screen.getByText("Not offered")).toBeInTheDocument();
  });

  it.each([
    ["no offering field", undefined],
    ["a null offering verdict", { offered: null, reason: null, collector_status: null }],
  ])("shows no not-offered state with %s", (_case, collector_offering) => {
    renderDrawer({ observed: { health_state: "healthy", collector_offering } });

    expect(screen.queryByTestId("data-source-not-offered")).not.toBeInTheDocument();
  });

  it("shows the last record time next to the freshness age", () => {
    renderDrawer({
      observed: {
        freshness: {
          age_seconds: 2756160,
          last_record_at: "2026-12-14T03:00:00Z",
          last_success_at: "2026-12-20T00:00:00Z",
        },
      },
    });

    expect(screen.getByText("31.9d ago")).toBeInTheDocument();
    expect(screen.getByTestId("data-source-last-record")).toHaveTextContent(
      "Last Records Received:2026-12-14 03:00:00",
    );
  });

  it("opens by instance id alone, before the detail read has supplied a source", async () => {
    vi.spyOn(managementDataSourceReads, "detail").mockResolvedValue({
      data: normalizeManagementDataSourceDetail({
        source_instance_id: "collector-tw-macro-dgbas",
        instance: { datasets: [{ dataset_id: "tw_cpi" }] },
      }),
    } as Awaited<ReturnType<typeof managementDataSourceReads.detail>>);

    render(
      <I18nextProvider i18n={i18n}>
        <MemoryRouter>
          <DataSourceDetailDrawer open onOpenChange={vi.fn()} sourceInstanceId="collector-tw-macro-dgbas" />
        </MemoryRouter>
      </I18nextProvider>,
    );

    expect(await screen.findByText("tw_cpi")).toBeInTheDocument();
  });

  it("labels the fallback as last ingest success when no record time is reported", () => {
    renderDrawer({ observed: { freshness: { last_success_at: "2026-12-14T03:00:00Z" } } });

    expect(screen.getByTestId("data-source-last-record")).toHaveTextContent(
      "Last Ingest Success:2026-12-14 03:00:00",
    );
  });
});

describe("DataSourceInstancesTable — not-offered sources and datasets (FE-DATA-SOURCE-LIST-NOT-OFFERED-20261226)", () => {
  beforeEach(async () => {
    await i18n.changeLanguage("en-US");
  });

  function renderRow({ observed = {}, datasets = [] as unknown[], lifecycle = "enabled", scheduleOn = true }) {
    // Same adapter the list read uses.
    const row = adaptDataSourceV2OrLegacy(
      {
        source_instance_id: "collector-tw-macro-dgbas",
        definition: { provider: "DGBAS" },
        instance: { datasets },
        desired: { desired_lifecycle: lifecycle, schedule: { enabled: scheduleOn } },
        observed: { health_state: "healthy", ...observed },
      },
      0,
    );
    render(
      <I18nextProvider i18n={i18n}>
        <MemoryRouter>
          <DataSourceInstancesTable records={[row]} onSelectSource={vi.fn()} onExecuteAction={vi.fn()} />
        </MemoryRouter>
      </I18nextProvider>,
    );
  }

  it("shows the not-offered badge and host reason instead of a healthy, running row", () => {
    renderRow({
      observed: {
        collector_offering: { offered: false, reason: "upstream returned 403 for /cpi", collector_status: "partial" },
      },
    });

    expect(screen.getByText("Not offered")).toBeInTheDocument();
    expect(screen.getByText("Host reason: upstream returned 403 for /cpi")).toBeInTheDocument();
    expect(screen.queryByText("healthy")).not.toBeInTheDocument();
    expect(screen.getByText(i18n.t("mgmt.dataSources.liveOn"))).not.toHaveClass("text-status-success");
  });

  it("says so when the host reports no reason", () => {
    renderRow({ observed: { collector_offering: { offered: false, reason: null, collector_status: null } } });

    expect(screen.getByText("Not offered")).toBeInTheDocument();
    expect(screen.getByText("The host did not report a reason.")).toBeInTheDocument();
  });

  it("keeps the running badges for an offered source", () => {
    renderRow({ observed: { collector_offering: { offered: true, reason: null, collector_status: "ok" } } });

    expect(screen.queryByText("Not offered")).not.toBeInTheDocument();
    expect(screen.getByText("enabled")).toBeInTheDocument();
    expect(screen.getByText("healthy")).toBeInTheDocument();
    expect(screen.getByText(i18n.t("mgmt.dataSources.liveOn"))).toHaveClass("text-status-success");
  });

  it("keeps the paused badges for an offered source", () => {
    renderRow({
      lifecycle: "disabled",
      scheduleOn: false,
      observed: { collector_offering: { offered: true, reason: null, collector_status: "ok" } },
    });

    expect(screen.queryByText("Not offered")).not.toBeInTheDocument();
    expect(screen.getByText("disabled")).toBeInTheDocument();
    expect(screen.getByText("healthy")).toBeInTheDocument();
    expect(screen.getByText(i18n.t("mgmt.dataSources.liveOff"))).toHaveClass("text-muted-foreground");
  });

  it("lists object-shaped datasets by name, never [object Object]", () => {
    renderRow({ datasets: ["tw_price_daily", { name: "Monthly revenue" }, { dataset_id: "tw_cpi" }, {}] });

    expect(screen.getByText("tw_price_daily / Monthly revenue / tw_cpi")).toBeInTheDocument();
    expect(document.body).not.toHaveTextContent("[object Object]");
  });
});

describe("DataSourceControlCenter — consuming personas truth (FE-MGMT-DATASOURCES-TRUTH-AND-ALPHA-PAGING-20261227)", () => {
  beforeEach(async () => {
    vi.restoreAllMocks();
    mocks.useV5Live.mockReset();
    await i18n.changeLanguage("en-US");
  });

  afterEach(async () => {
    await i18n.changeLanguage("en-US");
  });

  function makePersonaRow(
    overrides: Partial<ManagementPersonaFleetRow> & { personaId: string },
  ): ManagementPersonaFleetRow {
    return {
      owner: "pantheon-dev",
      ooda: "Observe",
      autonomy: "supervised",
      perfDelta: 0,
      humanNeeded: false,
      lastMutation: "2026-12-27",
      ...overrides,
    };
  }

  function makeHealthyV2Source(
    sourceId: string,
    dependentRefs?: string[],
  ): ManagementDataSourceV2DTO {
    return {
      schema_version: "management_data_source.v2",
      source_instance_id: sourceId,
      connector_id: sourceId,
      provider: "TWSE",
      source_class: "market_daily",
      definition: {
        definition_id: "twse-daily",
        adapter_token: "TwseAdapter",
        provider: "TWSE",
        definition_state: "supported",
      },
      instance: {
        data_source_id: sourceId,
        source_kind: "data_source",
        definition_id: "twse-daily",
        connector_id: sourceId,
        provider: "TWSE",
        source_class: "market_daily",
        lifecycle_state: "enabled",
        markets: ["TW"],
      },
      desired: {
        source_instance_id: sourceId,
        desired_lifecycle: "enabled",
      },
      observed: {
        source_instance_id: sourceId,
        effective_lifecycle: "enabled",
        health_state: "healthy",
        credential_state: "configured",
        ...(dependentRefs !== undefined ? { dependent_refs: dependentRefs } : {}),
      },
      allowed_actions: {
        canValidate: false,
        canCanary: false,
        canEnable: false,
        canDisable: false,
        canDegrade: false,
        canResume: false,
        canChangeSchedule: false,
        canReplace: false,
        canRetire: false,
        blockedReasons: [],
      },
      allowedActions: {
        canValidate: false,
        canCanary: false,
        canEnable: false,
        canDisable: false,
        canDegrade: false,
        canResume: false,
        canChangeSchedule: false,
        canReplace: false,
        canRetire: false,
        blockedReasons: [],
      },
    } as ManagementDataSourceV2DTO;
  }

  function mockLiveData(sources: ManagementDataSourceV2DTO[], fleetRows: ManagementPersonaFleetRow[]) {
    mocks.useV5Live.mockImplementation(
      (_loader: unknown, _deps: unknown, opts?: { cacheKey?: string }) => {
        if (opts?.cacheKey === "oversight.dataSources") {
          return {
            data: { items: sources, meta: { status: "ok", source: "service_client" } },
            loading: false,
            refresh: vi.fn(),
          };
        }
        return {
          data: fleetRows,
          loading: false,
          refresh: vi.fn(),
        };
      },
    );
  }

  it("counts only unique active non-seed non-archived personas with bound data sources", () => {
    const rows: ManagementPersonaFleetRow[] = [
      makePersonaRow({
        personaId: "p-active-1",
        state: "active",
        dataSources: [{ providerKey: "twse", provider: "TWSE", status: "read_ok", readOnly: true, orderCapableProvider: false, orderSideEffectsAllowed: false, capitalSideEffectsAllowed: false }],
      }),
      makePersonaRow({
        personaId: "p-active-1",
        state: "active",
        dataSources: [{ providerKey: "tpex", provider: "TPEx", status: "read_ok", readOnly: true, orderCapableProvider: false, orderSideEffectsAllowed: false, capitalSideEffectsAllowed: false }],
      }),
      makePersonaRow({
        personaId: "p-active-2",
        state: "paper_running",
        dataSourceStatus: { state: "ok", summary: "ok", providerStatuses: { finmind: "read_ok" }, providerStatusCounts: { read_ok: 1 }, providerCount: 1, readbackRefs: [], unavailableRefs: [], readOnly: true, orderSideEffectsAllowed: false, capitalSideEffectsAllowed: false, liveIngestionEnabled: true },
      }),
      makePersonaRow({
        personaId: "p-canary-running",
        state: "canary_running",
        dataSources: [{ providerKey: "twse", provider: "TWSE", status: "read_ok", readOnly: true, orderCapableProvider: false, orderSideEffectsAllowed: false, capitalSideEffectsAllowed: false }],
      }),
      makePersonaRow({
        personaId: "p-live-running",
        state: "live_running",
        dataSources: [{ providerKey: "twse", provider: "TWSE", status: "read_ok", readOnly: true, orderCapableProvider: false, orderSideEffectsAllowed: false, capitalSideEffectsAllowed: false }],
      }),
      makePersonaRow({
        personaId: "p-running",
        state: "running",
        dataSources: [{ providerKey: "twse", provider: "TWSE", status: "read_ok", readOnly: true, orderCapableProvider: false, orderSideEffectsAllowed: false, capitalSideEffectsAllowed: false }],
      }),
      makePersonaRow({
        personaId: "p-active-empty",
        state: "active",
        dataSources: [],
      }),
      makePersonaRow({
        personaId: "p-missing-state",
        state: undefined,
        dataSourceStatus: { state: "ok", summary: "ok", providerStatuses: { finmind: "read_ok" }, providerStatusCounts: { read_ok: 1 }, providerCount: 1, readbackRefs: [], unavailableRefs: [], readOnly: true, orderSideEffectsAllowed: false, capitalSideEffectsAllowed: false, liveIngestionEnabled: true },
      }),
      makePersonaRow({
        personaId: "p-archived-running",
        state: "paper_running",
        archived: true,
        dataSources: [{ providerKey: "twse", provider: "TWSE", status: "read_ok", readOnly: true, orderCapableProvider: false, orderSideEffectsAllowed: false, capitalSideEffectsAllowed: false }],
      }),
      makePersonaRow({
        personaId: "p-seed",
        state: "active",
        seedRow: true,
        dataSources: [{ providerKey: "twse", provider: "TWSE", status: "read_ok", readOnly: true, orderCapableProvider: false, orderSideEffectsAllowed: false, capitalSideEffectsAllowed: false }],
      }),
      ...[
        "draft",
        "paused",
        "deprecated",
        "retired",
        "archived",
        "failed",
        "stopped",
        "canary_authorized_not_started",
        "needs_human_approval",
        "rollback_required",
      ].map((state) =>
        makePersonaRow({
          personaId: `p-${state}`,
          state,
          dataSources: [{ providerKey: "twse", provider: "TWSE", status: "read_ok", readOnly: true, orderCapableProvider: false, orderSideEffectsAllowed: false, capitalSideEffectsAllowed: false }],
        }),
      ),
    ];

    expect(countFleetConsumingPersonas(undefined)).toBe(0);
    expect(countFleetConsumingPersonas([])).toBe(0);
    expect(countFleetConsumingPersonas(rows)).toBe(5);
  });

  it("renders a dash and unreported subtext when adapted persona fleet contains only inactive or unstarted rows", async () => {
    const fleetRows =
      adaptManagementPersonaFleet([
        {
          persona_id: "p-stopped",
          state: "stopped",
          data_source_status: { provider_count: 1 },
        },
        {
          persona_id: "p-canary-not-started",
          state: "canary_authorized_not_started",
          data_source_status: { provider_count: 1 },
        },
        {
          persona_id: "p-needs-human-approval",
          state: "needs_human_approval",
          data_source_status: { provider_count: 1 },
        },
        {
          persona_id: "p-rollback-required",
          state: "rollback_required",
          data_source_status: { provider_count: 1 },
        },
        {
          persona_id: "p-archived-running",
          state: "paper_running",
          archived: true,
          data_source_status: { provider_count: 1 },
        },
      ]) ?? [];

    mockLiveData([makeHealthyV2Source("ds-1")], fleetRows);

    renderControlCenter();
    const card = screen.getByTestId("data-sources-metric-consumers");
    expect(card).toHaveTextContent("—");
    expect(card).toHaveTextContent("Per-source bindings unreported");
    expect(card).not.toHaveTextContent("From active persona fleet");
    expect(within(card).queryByText("2")).not.toBeInTheDocument();
    expect(within(card).queryByText("0")).not.toBeInTheDocument();

    await i18n.changeLanguage("zh-TW");
    expect(card).toHaveTextContent("未回報單一來源綁定");
  });

  it("counts only confirmed running non-seed non-archived rows from a mixed adapted persona fleet", async () => {
    const fleetRows =
      adaptManagementPersonaFleet([
        {
          persona_id: "p-paper",
          state: "paper_running",
          data_source_status: { provider_count: 1 },
        },
        {
          persona_id: "p-paper",
          state: "paper_running",
          data_source_status: { provider_count: 1 },
        },
        {
          persona_id: "p-canary",
          state: "canary_running",
          data_source_status: { provider_count: 1 },
        },
        {
          persona_id: "p-live",
          state: "live_running",
          data_source_status: { provider_count: 1 },
        },
        {
          persona_id: "p-stopped",
          state: "stopped",
          data_source_status: { provider_count: 1 },
        },
        {
          persona_id: "p-canary-not-started",
          state: "canary_authorized_not_started",
          data_source_status: { provider_count: 1 },
        },
        {
          persona_id: "p-needs-human-approval",
          state: "needs_human_approval",
          data_source_status: { provider_count: 1 },
        },
        {
          persona_id: "p-rollback-required",
          state: "rollback_required",
          data_source_status: { provider_count: 1 },
        },
        {
          persona_id: "p-paused",
          state: "paused",
          data_source_status: { provider_count: 1 },
        },
        {
          persona_id: "p-retired",
          state: "retired",
          data_source_status: { provider_count: 1 },
        },
        {
          persona_id: "p-archived-running",
          state: "paper_running",
          archived: true,
          data_source_status: { provider_count: 1 },
        },
        {
          persona_id: "p-seed-running",
          state: "paper_running",
          seed_row: true,
          data_source_status: { provider_count: 1 },
        },
        {
          persona_id: "p-missing-state",
          data_source_status: { provider_count: 1 },
        },
      ]) ?? [];

    mockLiveData([makeHealthyV2Source("ds-1")], fleetRows);

    renderControlCenter();
    const card = screen.getByTestId("data-sources-metric-consumers");
    expect(card).toHaveTextContent("3");
    expect(card).toHaveTextContent("From active persona fleet");
    expect(card).not.toHaveTextContent("Per-source bindings unreported");

    await i18n.changeLanguage("zh-TW");
    expect(card).toHaveTextContent("來自運行中 Persona 艦隊");
  });

  it("derives active consuming persona count from persona fleet when per-source bindings are omitted or empty", async () => {
    mockLiveData(
      [makeHealthyV2Source("ds-1"), makeHealthyV2Source("ds-2", [])],
      [
        makePersonaRow({
          personaId: "p-active-1",
          state: "active",
          dataSources: [{ providerKey: "twse", provider: "TWSE", status: "read_ok", readOnly: true, orderCapableProvider: false, orderSideEffectsAllowed: false, capitalSideEffectsAllowed: false }],
        }),
        makePersonaRow({
          personaId: "p-active-2",
          state: "active",
          dataSourceStatus: { state: "ok", summary: "ok", providerStatuses: { finmind: "read_ok" }, providerStatusCounts: { read_ok: 1 }, providerCount: 1, readbackRefs: [], unavailableRefs: [], readOnly: true, orderSideEffectsAllowed: false, capitalSideEffectsAllowed: false, liveIngestionEnabled: true },
        }),
        makePersonaRow({
          personaId: "p-retired",
          state: "retired",
          dataSources: [{ providerKey: "twse", provider: "TWSE", status: "read_ok", readOnly: true, orderCapableProvider: false, orderSideEffectsAllowed: false, capitalSideEffectsAllowed: false }],
        }),
        makePersonaRow({
          personaId: "p-seed",
          state: "active",
          seedRow: true,
          dataSources: [{ providerKey: "twse", provider: "TWSE", status: "read_ok", readOnly: true, orderCapableProvider: false, orderSideEffectsAllowed: false, capitalSideEffectsAllowed: false }],
        }),
        makePersonaRow({
          personaId: "p-no-sources",
          state: "active",
          dataSources: [],
        }),
      ],
    );

    renderControlCenter();
    const card = screen.getByTestId("data-sources-metric-consumers");
    expect(card).toHaveTextContent("2");
    expect(card).toHaveTextContent("From active persona fleet");
    expect(card).not.toHaveTextContent(/^Consumer personas0$/);

    await i18n.changeLanguage("zh-TW");
    expect(card).toHaveTextContent("來自運行中 Persona 艦隊");
  });

  it("renders a dash and unreported subtext instead of 0 when neither sources nor fleet report consumers", async () => {
    mockLiveData([makeHealthyV2Source("ds-1"), makeHealthyV2Source("ds-2", [])], []);

    renderControlCenter();
    const card = screen.getByTestId("data-sources-metric-consumers");
    expect(card).toHaveTextContent("—");
    expect(card).toHaveTextContent("Per-source bindings unreported");
    expect(within(card).queryByText("0")).not.toBeInTheDocument();

    await i18n.changeLanguage("zh-TW");
    expect(card).toHaveTextContent("未回報單一來源綁定");
  });

  it("uses canonical dependent_refs count directly without fleet fallback or unreported subtext", () => {
    mockLiveData(
      [makeHealthyV2Source("ds-1", ["persona-a", "persona-b"])],
      [
        makePersonaRow({
          personaId: "p-fleet-1",
          state: "active",
          dataSources: [{ providerKey: "twse", provider: "TWSE", status: "read_ok", readOnly: true, orderCapableProvider: false, orderSideEffectsAllowed: false, capitalSideEffectsAllowed: false }],
        }),
      ],
    );

    renderControlCenter();
    const card = screen.getByTestId("data-sources-metric-consumers");
    expect(card).toHaveTextContent("2");
    expect(card).not.toHaveTextContent("From active persona fleet");
    expect(card).not.toHaveTextContent("Per-source bindings unreported");
  });
});
