import "@testing-library/jest-dom/vitest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { I18nextProvider } from "react-i18next";
import { MemoryRouter } from "react-router-dom";
import i18n from "@/i18n";
import { bffV1, managementConsoleReads } from "@/lib/bff-v1";
import { liveStatus } from "@/lib/bff-v1/liveStatus";
import * as meetingsClient from "@/lib/bff-v1/meetings";
import routePoliciesFixture from "@/lib/bff-v1/__tests__/fixtures/hosted-20261020/route-policies.json";
import personasFixture from "@/lib/bff-v1/__tests__/fixtures/hosted-20261020/personas.json";
import { RoutePoliciesList } from "./RoutePoliciesList";
import { ConsultRulesPage } from "./ConsultRulesPage";
import { PermissionMatrixPage } from "./PermissionMatrixPage";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function wrap(node: React.ReactNode) {
  return (
    <I18nextProvider i18n={i18n}>
      <MemoryRouter>{node}</MemoryRouter>
    </I18nextProvider>
  );
}

describe("Governance pages explicit error states (FE-MGMT-BRAND-STRATEGIES-DEAD-BTNS-20261226)", () => {
  beforeEach(async () => {
    await i18n.changeLanguage("en-US");
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  describe("RoutePoliciesList", () => {
    beforeEach(() => {
      vi.stubEnv("VITE_BFF_MODE", "live");
      vi.stubEnv("VITE_BFF_FALLBACK", "strict");
      liveStatus._reset({ mode: "live", effective: "live", baseUrl: "" });
    });

    afterEach(() => {
      vi.unstubAllEnvs();
      liveStatus._reset();
    });

    it("renders explicit error alert on HTTP 503 rejection from GET /bff/route-policies and recovers on retry", async () => {
      let calls = 0;
      const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
        const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
        if (url.includes("/bff/route-policies")) {
          calls += 1;
          if (calls === 1) {
            return jsonResponse({ detail: "503 BFF unavailable" }, 503);
          }
          return jsonResponse({
            items: [
              {
                id: "rp-1",
                personaId: "persona-1",
                name: "Default Paper Policy",
                version: "v1",
                rules: [],
                state: "approved",
                risk: "low",
                updatedAt: "2026-12-26T00:00:00Z",
              },
            ],
            meta: {
              status: "ok",
              surfaces: { route_policies: { status: "ok", source: "store" } },
            },
          });
        }
        if (url.endsWith("/bff/personas")) {
          return jsonResponse({ items: [], meta: { status: "ok" } });
        }
        return jsonResponse({ detail: `Unexpected request: ${url}` }, 500);
      });

      render(wrap(<RoutePoliciesList />));

      const alert = await screen.findByTestId("route-policies-error");
      expect(alert).toHaveAttribute("role", "alert");
      expect(alert).toHaveTextContent("Route policies are unavailable");
      expect(screen.queryByText(i18n.t("empty.noResults"))).not.toBeInTheDocument();

      fireEvent.click(screen.getByTestId("route-policies-retry"));

      expect(await screen.findByText("rp-1")).toBeInTheDocument();
      expect(screen.getAllByText("Default Paper Policy").length).toBeGreaterThanOrEqual(1);
      expect(screen.queryByTestId("route-policies-error")).not.toBeInTheDocument();
      expect(calls).toBe(2);
      expect(fetchSpy).toHaveBeenCalled();
    });

    it("renders explicit error alert for HTTP 200 unavailable source=missing with no personas and recovers on retry", async () => {
      let rpCalls = 0;
      const personaRequests: string[] = [];
      vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
        const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
        if (url.includes("/bff/route-policies")) {
          rpCalls += 1;
          if (rpCalls === 1) {
            return jsonResponse({
              data: {
                id: "route-policies",
                items: [],
                summary: { total_items: 0, returned_items: 0, status: "unavailable", source: "missing" },
              },
              page_info: { next_page_token: null, total: 0, page_size: 200, returned: 0, has_more: false },
              meta: {
                status: "unavailable",
                source: "missing",
                surfaces: {
                  route_policies: {
                    status: "unavailable",
                    source: "missing",
                    message: "route_policies source missing",
                  },
                },
              },
            });
          }
          return jsonResponse({
            items: [
              {
                id: "rp-recovered",
                personaId: "persona-1",
                name: "Recovered Policy",
                version: "v2",
                rules: [],
                state: "approved",
                risk: "low",
                updatedAt: "2026-12-26T00:00:00Z",
              },
            ],
            meta: {
              status: "ok",
              source: "store",
              surfaces: { route_policies: { status: "ok", source: "store" } },
            },
          });
        }
        if (url.endsWith("/bff/personas")) {
          personaRequests.push(url);
          return jsonResponse({ items: [], meta: { status: "ok" } });
        }
        return jsonResponse({ detail: `Unexpected request: ${url}` }, 500);
      });

      render(wrap(<RoutePoliciesList />));

      const alert = await screen.findByTestId("route-policies-error");
      expect(alert).toHaveAttribute("role", "alert");
      expect(alert).toHaveTextContent("route_policies source missing");
      expect(screen.queryByText(i18n.t("empty.noResults"))).not.toBeInTheDocument();
      expect(personaRequests).toHaveLength(0);

      fireEvent.click(screen.getByTestId("route-policies-retry"));

      expect(await screen.findByText("rp-recovered")).toBeInTheDocument();
      expect(screen.queryByTestId("route-policies-error")).not.toBeInTheDocument();
      expect(rpCalls).toBe(2);
    });

    it("does not synthesize persona policies on HTTP 200 unavailable source=missing when personas exist and recovers on retry", async () => {
      let rpCalls = 0;
      const personaRequests: string[] = [];
      vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
        const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
        if (url.includes("/bff/route-policies")) {
          rpCalls += 1;
          if (rpCalls === 1) {
            return jsonResponse({
              data: {
                id: "route-policies",
                items: [],
                summary: { total_items: 0, returned_items: 0, status: "unavailable", source: "missing" },
              },
              page_info: { next_page_token: null, total: 0, page_size: 200, returned: 0, has_more: false },
              meta: {
                status: "unavailable",
                source: "missing",
                surfaces: {
                  route_policies: {
                    status: "unavailable",
                    source: "missing",
                    message: "route_policies has no readable source records.",
                  },
                },
              },
            });
          }
          return jsonResponse({
            items: [
              {
                id: "rp-live",
                personaId: "persona-d57f6d76254c20418a9e",
                name: "Live Stored Policy",
                version: "v3",
                rules: [],
                state: "approved",
                risk: "low",
                updatedAt: "2026-12-26T00:00:00Z",
              },
            ],
            meta: {
              status: "ok",
              source: "store",
              surfaces: { route_policies: { status: "ok", source: "store" } },
            },
          });
        }
        if (url.endsWith("/bff/personas")) {
          personaRequests.push(url);
          return jsonResponse(personasFixture);
        }
        return jsonResponse({ detail: `Unexpected request: ${url}` }, 500);
      });

      render(wrap(<RoutePoliciesList />));

      const alert = await screen.findByTestId("route-policies-error");
      expect(alert).toHaveAttribute("role", "alert");
      expect(alert).toHaveTextContent("route_policies has no readable source records.");
      expect(screen.queryByText("persona:persona-d57f6d76254c20418a9e:v1")).not.toBeInTheDocument();
      expect(screen.queryByText("persona:persona-21cdbed183c80cf371df:v1")).not.toBeInTheDocument();
      expect(personaRequests).toHaveLength(0);

      fireEvent.click(screen.getByTestId("route-policies-retry"));

      expect(await screen.findByText("rp-live")).toBeInTheDocument();
      expect(screen.queryByTestId("route-policies-error")).not.toBeInTheDocument();
      expect(rpCalls).toBe(2);
    });

    it("replays hosted-20261020 route-policies and personas fixtures as explicit error without synthesizing policies", async () => {
      const personaRequests: string[] = [];
      vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
        const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
        if (url.includes("/bff/route-policies")) {
          return jsonResponse(routePoliciesFixture);
        }
        if (url.endsWith("/bff/personas")) {
          personaRequests.push(url);
          return jsonResponse(personasFixture);
        }
        return jsonResponse({ detail: `Unexpected request: ${url}` }, 500);
      });

      render(wrap(<RoutePoliciesList />));

      const alert = await screen.findByTestId("route-policies-error");
      expect(alert).toHaveAttribute("role", "alert");
      expect(alert).toHaveTextContent("route_policies has no readable source records.");
      expect(screen.getByTestId("route-policies-retry")).toBeInTheDocument();
      expect(screen.queryByText("Pantheon Dev Paper Baseline 3")).not.toBeInTheDocument();
      expect(screen.queryByText("Pantheon Dev Paper Release 34596927306 Attempt 1")).not.toBeInTheDocument();
      expect(screen.queryByText(i18n.t("empty.noResults"))).not.toBeInTheDocument();
      expect(personaRequests).toHaveLength(0);
    });

    it("renders empty.noResults cleanly for readable degraded empty list (status=degraded, source=store)", async () => {
      vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
        const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
        if (url.includes("/bff/route-policies")) {
          return jsonResponse({
            items: [],
            meta: {
              status: "degraded",
              source: "store",
              surfaces: { route_policies: { status: "degraded", source: "store" } },
            },
          });
        }
        if (url.endsWith("/bff/personas")) {
          return jsonResponse({ items: [], meta: { status: "ok" } });
        }
        return jsonResponse({ detail: `Unexpected request: ${url}` }, 500);
      });

      render(wrap(<RoutePoliciesList />));

      expect(await screen.findByText(i18n.t("empty.noResults"))).toBeInTheDocument();
      expect(screen.queryByTestId("route-policies-error")).not.toBeInTheDocument();
    });

    it("renders empty.noResults cleanly when BFF succeeds with ok status and 0 route policies", async () => {
      vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
        const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
        if (url.includes("/bff/route-policies")) {
          return jsonResponse({
            items: [],
            meta: {
              status: "ok",
              source: "store",
              surfaces: { route_policies: { status: "ok", source: "store" } },
            },
          });
        }
        if (url.endsWith("/bff/personas")) {
          return jsonResponse({ items: [], meta: { status: "ok" } });
        }
        return jsonResponse({ detail: `Unexpected request: ${url}` }, 500);
      });

      render(wrap(<RoutePoliciesList />));

      expect(await screen.findByText(i18n.t("empty.noResults"))).toBeInTheDocument();
      expect(screen.queryByTestId("route-policies-error")).not.toBeInTheDocument();
    });
  });

  describe("ConsultRulesPage", () => {
    it("renders explicit error alert without 0/0/0 KPIs or empty.none on rejection and recovers on retry", async () => {
      const rulesSpy = vi
        .spyOn(managementConsoleReads, "consultRules")
        .mockRejectedValueOnce(new Error("503 consult owner unavailable"))
        .mockResolvedValueOnce({
          items: [
            {
              id: "cr-1",
              name: "Risk veto gate",
              fromPersonaId: "p-a",
              toPersonaId: "p-risk",
              mode: "blocking",
              envScope: ["paper"],
              trigger: "order.risk>=high",
              enabled: true,
              owner: "risk-team",
              updatedAt: "2026-12-26T00:00:00Z",
            },
          ],
          meta: { status: "ok" },
          page_info: { total: 1 },
        } as unknown as Awaited<ReturnType<typeof managementConsoleReads.consultRules>>);
      vi.spyOn(bffV1.personas, "list").mockResolvedValue([]);
      vi.spyOn(meetingsClient, "getMeetingCatalogue").mockResolvedValue({
        state: "ok",
        data: { types: [], schedule: [], refusals: [] },
      });

      render(wrap(<ConsultRulesPage />));

      const alert = await screen.findByTestId("consult-rules-error");
      expect(alert).toHaveAttribute("role", "alert");
      expect(alert).toHaveTextContent("Consult rules are unavailable");
      expect(alert).toHaveTextContent("503 consult owner unavailable");
      expect(screen.queryByText(i18n.t("governance.consult.totalRules"))).not.toBeInTheDocument();
      expect(screen.queryByText(i18n.t("empty.none"))).not.toBeInTheDocument();

      fireEvent.click(screen.getByTestId("consult-rules-retry"));

      expect(await screen.findByDisplayValue("Risk veto gate")).toBeInTheDocument();
      expect(screen.queryByTestId("consult-rules-error")).not.toBeInTheDocument();
      expect(rulesSpy).toHaveBeenCalledTimes(2);
    });

    it("renders explicit error alert when consultRules envelope meta status is unavailable", async () => {
      vi.spyOn(managementConsoleReads, "consultRules").mockResolvedValue({
        items: [],
        meta: { status: "unavailable", reason: "consultation_down" },
        page_info: { total: 0 },
      } as unknown as Awaited<ReturnType<typeof managementConsoleReads.consultRules>>);
      vi.spyOn(bffV1.personas, "list").mockResolvedValue([]);
      vi.spyOn(meetingsClient, "getMeetingCatalogue").mockResolvedValue({
        state: "ok",
        data: { types: [], schedule: [], refusals: [] },
      });

      render(wrap(<ConsultRulesPage />));

      const alert = await screen.findByTestId("consult-rules-error");
      expect(alert).toHaveTextContent("consultation_down");
      expect(screen.queryByText(i18n.t("empty.none"))).not.toBeInTheDocument();
    });

    it("shows personas load warning while keeping consult rules visible and catches catalogue rejection", async () => {
      vi.spyOn(managementConsoleReads, "consultRules").mockResolvedValue({
        items: [
          {
            id: "cr-1",
            name: "Risk gate",
            fromPersonaId: "p-a",
            toPersonaId: "p-risk",
            mode: "blocking",
            envScope: ["paper"],
            trigger: "order.risk>=high",
            enabled: true,
            owner: "risk-team",
            updatedAt: "2026-12-26T00:00:00Z",
          },
        ],
        meta: { status: "ok" },
        page_info: { total: 1 },
      } as unknown as Awaited<ReturnType<typeof managementConsoleReads.consultRules>>);
      vi.spyOn(bffV1.personas, "list").mockRejectedValue(new Error("personas 502"));
      vi.spyOn(meetingsClient, "getMeetingCatalogue").mockRejectedValue(new Error("catalogue 504"));

      render(wrap(<ConsultRulesPage />));

      expect(await screen.findByDisplayValue("Risk gate")).toBeInTheDocument();
      const personasAlert = await screen.findByTestId("consult-personas-error");
      expect(personasAlert).toHaveAttribute("role", "alert");
      expect(personasAlert).toHaveTextContent("personas 502");
      expect(await screen.findByTestId("consult-deliberative-unavailable")).toHaveTextContent(
        "catalogue 504",
      );
    });

    it("renders empty.none when consultRules succeeds with 0 items", async () => {
      vi.spyOn(managementConsoleReads, "consultRules").mockResolvedValue({
        items: [],
        meta: { status: "ok" },
        page_info: { total: 0 },
      } as unknown as Awaited<ReturnType<typeof managementConsoleReads.consultRules>>);
      vi.spyOn(bffV1.personas, "list").mockResolvedValue([]);
      vi.spyOn(meetingsClient, "getMeetingCatalogue").mockResolvedValue({
        state: "ok",
        data: { types: [], schedule: [], refusals: [] },
      });

      render(wrap(<ConsultRulesPage />));

      expect(await screen.findByText(i18n.t("empty.none"))).toBeInTheDocument();
      expect(screen.queryByTestId("consult-rules-error")).not.toBeInTheDocument();
    });
  });

  describe("PermissionMatrixPage", () => {
    it("catches BFF rejection, renders explicit error alert instead of empty.none, and recovers on retry", async () => {
      const spy = vi
        .spyOn(managementConsoleReads, "permissions")
        .mockRejectedValueOnce(new Error("503 permissions down"))
        .mockResolvedValueOnce({
          items: [],
          meta: { status: "ok" },
          page_info: { total: 0 },
        } as unknown as Awaited<ReturnType<typeof managementConsoleReads.permissions>>);

      render(wrap(<PermissionMatrixPage />));

      const alert = await screen.findByTestId("permission-matrix-error");
      expect(alert).toHaveAttribute("role", "alert");
      expect(alert).toHaveTextContent("Permission matrix is unavailable");
      expect(alert).toHaveTextContent("503 permissions down");
      expect(screen.queryByText(i18n.t("empty.none"))).not.toBeInTheDocument();

      fireEvent.click(screen.getByTestId("permission-matrix-retry"));

      await waitFor(() => {
        expect(spy).toHaveBeenCalledTimes(2);
        expect(screen.queryByTestId("permission-matrix-error")).not.toBeInTheDocument();
        expect(screen.getByText(i18n.t("empty.none"))).toBeInTheDocument();
      });
    });

    it("renders explicit error alert when permissions envelope meta status is unavailable", async () => {
      vi.spyOn(managementConsoleReads, "permissions").mockResolvedValue({
        items: [],
        meta: { status: "unavailable", reason: "rbac_owner_unreachable" },
        page_info: { total: 0 },
      } as unknown as Awaited<ReturnType<typeof managementConsoleReads.permissions>>);

      render(wrap(<PermissionMatrixPage />));

      const alert = await screen.findByTestId("permission-matrix-error");
      expect(alert).toHaveTextContent("rbac_owner_unreachable");
      expect(screen.queryByText(i18n.t("empty.none"))).not.toBeInTheDocument();
    });

    it("renders empty.none cleanly when permissions succeeds with 0 matrices", async () => {
      vi.spyOn(managementConsoleReads, "permissions").mockResolvedValue({
        items: [],
        meta: { status: "ok" },
        page_info: { total: 0 },
      } as unknown as Awaited<ReturnType<typeof managementConsoleReads.permissions>>);

      render(wrap(<PermissionMatrixPage />));

      expect(await screen.findByText(i18n.t("empty.none"))).toBeInTheDocument();
      expect(screen.queryByTestId("permission-matrix-error")).not.toBeInTheDocument();
    });
  });
});
