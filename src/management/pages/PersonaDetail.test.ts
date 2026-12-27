import { createElement } from "react";
import { act, render, screen, waitFor, fireEvent, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useNavigate } from "react-router-dom";
import { toast } from "sonner";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { resolvePersonaForDetail } from "./personaDetailData";
import {
  PersonaDetail,
  personaHumanInboxUrl,
  personaWinRateDisplay,
  resolvePersonaTradingPulseReturnHref,
  TRADING_PULSE_RETURN_HREF,
} from "./PersonaDetail";
import i18n from "@/i18n";
import { bffV1, setMockResolver, type CapitalPool, type Persona, type Strategy } from "@/lib/bff-v1";
import {
  getPersona,
  getPersonaManagement,
  normalizePersonaRiskPolicyChange,
  PAPER_RUNTIME_READBACK_MAX_ATTEMPTS,
  PAPER_RUNTIME_READBACK_TIMEOUT_MS,
  patchPersonaRisk,
  runPersonaAction,
  waitForPaperRuntimeReadback,
} from "@/lib/bff-v1/personas";
import * as writes from "@/lib/bff-v1/writes";
import { usePlatform } from "@/platform/store";
import * as meSession from "@/lib/v4/session/me";
import { useAgoraWriteAccess } from "@/agora/useAgoraWriteAccess";
import { liveWriteGated } from "@/lib/bff-v1/writeGate";
import { liveStatus } from "@/lib/bff-v1/liveStatus";

vi.mock("@/agora/useAgoraWriteAccess", () => ({ useAgoraWriteAccess: vi.fn() }));
vi.mock("@/lib/bff-v1/writeGate", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/bff-v1/writeGate")>(),
  liveWriteGated: vi.fn(),
}));

const personasHoisted = vi.hoisted(() => ({
  actual: null as unknown as typeof import("@/lib/bff-v1/personas"),
}));

vi.mock("@/lib/bff-v1", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/bff-v1")>();
  return {
    ...actual,
    bffV1: {
      ...actual.bffV1,
      capitalPools: {
        ...actual.bffV1.capitalPools,
        list: vi.fn().mockResolvedValue([]),
        listBindings: vi.fn().mockResolvedValue([]),
      },
      strategies: { ...actual.bffV1.strategies, listForPersona: vi.fn().mockResolvedValue([]) },
      audit: { ...actual.bffV1.audit, list: vi.fn().mockResolvedValue([]) },
    },
  };
});

vi.mock("@/lib/bff-v1/personas", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/bff-v1/personas")>();
  personasHoisted.actual = actual;
  return {
    ...actual,
    getPersona: vi.fn(),
    getPersonaManagement: vi.fn().mockResolvedValue(undefined),
    patchPersonaRisk: vi.fn(actual.patchPersonaRisk),
  };
});

describe("PersonaDetail", () => {
  beforeEach(() => {
    vi.mocked(liveWriteGated).mockReset().mockResolvedValue(true);
    vi.mocked(useAgoraWriteAccess).mockReset().mockReturnValue({
      agoraCapabilities: [], capabilities: [], roles: ["operator"], loading: false,
      interactionAllowed: false, interactionDisabledReason: null,
      writeAllowed: true, writeDisabledReason: null,
    });
    setMockResolver(undefined);
    usePlatform.getState().setRole("admin");
    vi.mocked(getPersona).mockReset();
    vi.mocked(getPersonaManagement).mockReset().mockResolvedValue(undefined);
    vi.mocked(patchPersonaRisk)
      .mockReset()
      .mockImplementation((...args) => personasHoisted.actual.patchPersonaRisk(...args));
    vi.mocked(bffV1.strategies.listForPersona).mockReset().mockResolvedValue([]);
    vi.mocked(bffV1.capitalPools.list).mockReset().mockResolvedValue([]);
    vi.mocked(bffV1.capitalPools.listBindings).mockReset().mockResolvedValue([]);
    vi.mocked(bffV1.audit.list).mockReset().mockResolvedValue([]);
  });

  it("resolves persona detail from the BFF persona endpoint", async () => {
    const persona: Persona = {
      id: "ps_detail",
      name: "Detail Persona",
      owner: "you",
      updatedAt: "2026-05-10T00:00:00.000Z",
      state: "draft",
      risk: "low",
      archetype: "macro",
      routedStrategies: 0,
      successRate: 0,
    };

    vi.mocked(getPersona).mockResolvedValue(persona);

    await expect(resolvePersonaForDetail("ps_detail")).resolves.toMatchObject({
      id: "ps_detail",
      name: "Detail Persona",
    });
    expect(getPersona).toHaveBeenCalledWith("ps_detail");
  });

  it("shows a null win rate as no data and never as 0% (FE-REGISTRY-LISTS-CURRENT-FIRST-20261125)", () => {
    expect(personaWinRateDisplay(null, "No data")).toBe("No data");
    expect(personaWinRateDisplay(undefined, "No data")).toBe("No data");
    expect(personaWinRateDisplay(Number.NaN, "No data")).toBe("No data");
    expect(personaWinRateDisplay(0, "No data")).toBe("0%");
    expect(personaWinRateDisplay(0.62, "No data")).toBe("62%");
  });

  it("builds a persona-scoped Human Inbox entry URL", () => {
    expect(personaHumanInboxUrl("persona/tw equity")).toBe(
      "/management/human-inbox?persona=persona%2Ftw%20equity",
    );
  });

  describe("saved Quarterly Ranking navigation", () => {
    it.each(["ps_detail", "persona/tw equity"])(
      "links to persona-scoped saved rankings for %s and submits no command",
      async (personaId) => {
        vi.mocked(getPersona).mockResolvedValue({
          id: personaId,
          name: "Detail Persona",
          owner: "you",
          updatedAt: "2026-05-10T00:00:00.000Z",
          state: "draft",
          risk: "low",
          archetype: "macro",
          routedStrategies: 0,
          successRate: 0,
        } as Persona);
        const runActionSpy = vi.spyOn(writes, "runAction");
        runActionSpy.mockClear();

        render(
          createElement(
            MemoryRouter,
            { initialEntries: [`/management/personas/${encodeURIComponent(personaId)}`] },
            createElement(
              Routes,
              null,
              createElement(Route, { path: "/management/personas/:id", element: createElement(PersonaDetail) }),
            ),
          ),
        );

        const link = await waitFor(() => {
          const el = screen
            .getAllByRole("link")
            .find((a) => a.getAttribute("href")?.startsWith("/management/rankings"));
          expect(el).toBeTruthy();
          return el as HTMLElement;
        });
        const href = link.getAttribute("href") ?? "";
        const parsed = new URL(href, "https://example.test");
        expect(parsed.pathname).toBe("/management/rankings");
        expect(parsed.searchParams.get("tab")).toBe("quarterly");
        expect(parsed.searchParams.get("persona")).toBe(personaId);
        fireEvent.click(link);
        expect(runActionSpy).not.toHaveBeenCalled();
      },
    );
  });

  describe("runPersonaAction operations", () => {
    it("dispatches restrict_tools with PersonaAction envelope to canonical /bff/v1/commands", async () => {
      const runActionSpy = vi.spyOn(writes, "runAction").mockResolvedValueOnce({
        ok: true,
        data: { commandId: "cmd-restrict-1", status: "accepted" },
      } as any);

      const res = await runPersonaAction("ps_detail", "restrict_tools", { memo: "temporary restriction" });

      expect(runActionSpy).toHaveBeenCalledWith(
        {
          kind: "Persona",
          id: "ps_detail",
          action: "restrict_tools",
          memo: "temporary restriction",
          reason: undefined,
          confirmToken: undefined,
          payload: { memo: "temporary restriction" },
        },
        {
          correlationId: undefined,
          idempotencyKey: undefined,
          confirmToken: undefined,
        },
      );
      expect(res).toMatchObject({ ok: true, data: { commandId: "cmd-restrict-1" } });
    });

    it("dispatches suspend with confirmToken and PersonaAction envelope to canonical /bff/v1/commands", async () => {
      const runActionSpy = vi.spyOn(writes, "runAction").mockResolvedValueOnce({
        ok: true,
        data: { commandId: "cmd-suspend-1", status: "accepted" },
      } as any);

      const res = await runPersonaAction("ps_detail", "suspend", {
        memo: "suspend memo",
        confirmToken: "ctok_suspend_99",
      });

      expect(runActionSpy).toHaveBeenCalledWith(
        {
          kind: "Persona",
          id: "ps_detail",
          action: "suspend",
          memo: "suspend memo",
          reason: undefined,
          confirmToken: "ctok_suspend_99",
          payload: { memo: "suspend memo", confirmToken: "ctok_suspend_99" },
        },
        {
          correlationId: undefined,
          idempotencyKey: undefined,
          confirmToken: "ctok_suspend_99",
        },
      );
      expect(res).toMatchObject({ ok: true, data: { commandId: "cmd-suspend-1" } });
    });

    it("dispatches retire with confirmToken and PersonaAction envelope to canonical /bff/v1/commands", async () => {
      const runActionSpy = vi.spyOn(writes, "runAction").mockResolvedValueOnce({
        ok: true,
        data: { commandId: "cmd-retire-1", status: "accepted" },
      } as any);

      const res = await runPersonaAction("ps_detail", "retire", {
        memo: "retire memo",
        confirmToken: "ctok_retire_99",
      });

      expect(runActionSpy).toHaveBeenCalledWith(
        {
          kind: "Persona",
          id: "ps_detail",
          action: "retire",
          memo: "retire memo",
          reason: undefined,
          confirmToken: "ctok_retire_99",
          payload: { memo: "retire memo", confirmToken: "ctok_retire_99" },
        },
        {
          correlationId: undefined,
          idempotencyKey: undefined,
          confirmToken: "ctok_retire_99",
        },
      );
      expect(res).toMatchObject({ ok: true, data: { commandId: "cmd-retire-1" } });
    });
  });

  describe("retire dialog confirm-token transport", () => {
    const personaId = "ps_retire_confirmation_test";
    const token = "ct_retire_confirmation_test";
    const phrase = `RetirePaperPersonaCase ${personaId}`;
    const memo = "Retire this synthetic draft Persona after reviewing its audit history.";
    let requests: Array<{ path: string; body: Record<string, unknown>; headers: Headers }>;

    beforeEach(() => {
      vi.spyOn(writes, "runAction").mockRestore();
      liveStatus._reset({ mode: "live", effective: "live", baseUrl: "https://persona-bff.test" });
      usePlatform.getState().setEnv("paper");
      requests = [];
      vi.mocked(getPersona).mockResolvedValue({
        id: personaId, name: "Synthetic retire confirmation Persona", owner: "you",
        updatedAt: "2026-11-30T00:00:00Z", state: "draft", risk: "low",
        archetype: "macro", routedStrategies: 0, successRate: 0,
      });
    });

    afterEach(() => {
      vi.useRealTimers();
      liveStatus._reset();
      vi.restoreAllMocks();
    });

    async function openRetireDialog(tokenResult: "success" | "failure" | "empty" = "success") {
      // Every transport call is intercepted; these tests never contact a Persona owner.
      vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
        const path = new URL(String(input), "https://persona-bff.test").pathname;
        const body = JSON.parse(String(init?.body ?? "{}"));
        const headers = new Headers(init?.headers);
        requests.push({ path, body, headers });
        if (path === "/bff/confirm-tokens") {
          if (tokenResult === "failure") throw new Error("Retire confirmation service unavailable");
          return new Response(JSON.stringify({ data: {
            tokenId: tokenResult === "empty" ? "" : token,
            requiredPhrase: phrase,
            expiresAt: new Date(Date.now() + 300_000).toISOString(),
          } }), { status: 201, headers: { "Content-Type": "application/json" } });
        }
        if (path === "/bff/v1/commands") {
          return new Response(JSON.stringify({
            status: "accepted",
            data: { status: "accepted", command: "PersonaAction", command_id: "cmd-retire-test" },
            meta: { durable: true },
          }), { status: 202, headers: { "Content-Type": "application/json" } });
        }
        throw new Error(`Unexpected test transport: ${path}`);
      });
      render(createElement(MemoryRouter, {
        initialEntries: [`/management/personas/${personaId}`],
      }, createElement(Routes, null,
        createElement(Route, { path: "/management/personas/:id", element: createElement(PersonaDetail) }),
        createElement(Route, { path: "/management/personas", element: createElement("div", null, "Persona list") }),
      )));
      expect(requests.filter((r) => r.path === "/bff/confirm-tokens")).toHaveLength(0);
      fireEvent.keyDown(await screen.findByRole("button", { name: i18n.t("persona.ops.more") }), { key: "Enter" });
      fireEvent.click(await screen.findByTestId("persona-retire-item"));
      const dialog = await screen.findByRole("dialog");
      fireEvent.change(dialog.querySelector("textarea")!, { target: { value: memo } });
      return dialog;
    }

    it("requests RetirePaperPersonaCase on the Persona and submits the issued token as X-Confirm-Token", async () => {
      const dialog = await openRetireDialog();
      await waitFor(() => expect(requests.filter((r) => r.path === "/bff/confirm-tokens")).toHaveLength(1));
      expect(requests.find((r) => r.path === "/bff/confirm-tokens")!.body).toMatchObject({
        actionId: "RetirePaperPersonaCase", command: "RetirePaperPersonaCase",
        entityType: "Persona", entityId: personaId, target: { type: "Persona", id: personaId },
      });
      await within(dialog).findByText(/token:/i);
      const confirm = within(dialog).getByRole("button", { name: i18n.t("actions.confirm") });
      expect(confirm).toBeDisabled();
      fireEvent.change(dialog.querySelector("input")!, { target: { value: phrase } });
      expect(confirm).toBeEnabled();
      fireEvent.click(confirm);
      await waitFor(() => expect(requests.filter((r) => r.path === "/bff/v1/commands")).toHaveLength(1));
      const command = requests.find((r) => r.path === "/bff/v1/commands")!;
      expect(command.body).toMatchObject({
        command: "PersonaAction", action: "retire", target: { type: "Persona", id: personaId },
        audit_context: { reason: memo },
      });
      expect(command.headers.get("X-Confirm-Token")).toBe(token);
      expect(command.headers.get("Idempotency-Key")).toBeTruthy();
      await screen.findByText("Persona list");
    });

    it.each(["failure", "empty"] as const)("keeps submission disabled when token issuance returns %s", async (result) => {
      const dialog = await openRetireDialog(result);
      if (result === "failure") {
        await within(dialog).findByText(/Retire confirmation service unavailable/);
      } else {
        await within(dialog).findByText(i18n.t("confirm.typeToConfirm", { token: phrase }));
      }
      fireEvent.change(dialog.querySelector("input")!, { target: { value: phrase } });
      const confirm = within(dialog).getByRole("button", { name: i18n.t("actions.confirm") });
      expect(confirm).toBeDisabled();
      fireEvent.click(confirm);
      expect(requests.filter((r) => r.path === "/bff/v1/commands")).toHaveLength(0);
    });
  });

  describe("header actions and real paper pause (FE-PERSONA-DETAIL-ACTIONS-TRIM-20261201)", () => {
    const personaId = "persona-6507750312870d03a241";
    const runtimeId = "rt-3252fa75";
    const bindingId = "rb-28dfd6af405540ed85facd331c2121c0";
    const token = "ct_pause_resume_test";
    const memo = "Operator pause for the header actions test.";

    const hostedPersona = (paperRuntime: unknown, reason?: string): Persona => ({
      id: personaId, name: "澄川", owner: "pantheon-dev-operator-a",
      updatedAt: "2026-12-01T06:30:00Z", state: "active", lifecycleStatus: "paper_owner",
      risk: "low", archetype: "generalist", routedStrategies: 1, successRate: null,
      capitalMode: "paper", deploymentStage: "paper", runtimeId, runtimeBindingId: bindingId,
      paperRuntime,
      ...(reason !== undefined ? { paperRuntimeUnavailableReason: reason } : { paperRuntimeUnavailableReason: null }),
    } as unknown as Persona);
    const runtime = (status: string, pauseReason: string | null = null) => ({
      runtimeId, runtimeBindingId: bindingId, status, pauseReason,
      pausedAt: pauseReason ? "2026-12-01T06:30:00Z" : null,
      pausedBy: pauseReason ? "pantheon-dev-operator-a" : null,
      pauseExpiresAt: null, pausePolicy: pauseReason ? "until_resume" : null,
    });
    const active = () => hostedPersona(runtime("active"));
    const operatorPaused = () => hostedPersona(runtime("paused", "operator_requested_pause"));
    const marketPaused = () => hostedPersona(runtime("paused", "market_input_stale"));

    let requests: Array<{ path: string; body: Record<string, unknown>; headers: Headers }>;
    let commandResponse: () => Response | Promise<Response>;

    beforeEach(() => {
      liveStatus._reset({ mode: "live", effective: "live", baseUrl: "https://persona-bff.test" });
      usePlatform.getState().setEnv("paper");
      requests = [];
      commandResponse = () => new Response(JSON.stringify({
        status: "accepted",
        data: { status: "accepted", command: "PausePaperRuntime", command_id: "cmd-pause-test" },
        meta: { durable: true },
      }), { status: 202, headers: { "Content-Type": "application/json" } });
      vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
        const path = new URL(String(input), "https://persona-bff.test").pathname;
        const body = JSON.parse(String(init?.body ?? "{}"));
        const headers = new Headers(init?.headers);
        requests.push({ path, body, headers });
        if (path === "/bff/confirm-tokens") {
          return new Response(JSON.stringify({ data: {
            tokenId: token,
            requiredPhrase: String(body.actionId) + " " + runtimeId,
            expiresAt: new Date(Date.now() + 300_000).toISOString(),
          } }), { status: 201, headers: { "Content-Type": "application/json" } });
        }
        if (path === "/bff/v1/commands") return commandResponse();
        throw new Error(`Unexpected test transport: ${path}`);
      });
    });

    afterEach(() => {
      vi.useRealTimers();
      liveStatus._reset();
      vi.restoreAllMocks();
    });

    const renderPage = () => render(createElement(MemoryRouter, {
      initialEntries: [{ pathname: `/management/personas/${personaId}`, state: { returnTo: "/management/trading-pulse" } }],
    }, createElement(Routes, null,
      createElement(Route, { path: "/management/personas/:id", element: createElement(PersonaDetail) }),
    )));

    const headerActionNames = async () => {
      const toggle = await screen.findByTestId("persona-trading-toggle");
      return Array.from(toggle.parentElement!.querySelectorAll(":scope > *"))
        .filter((el) => el.matches("button, a") || el.querySelector("button, a"))
        .map((el) => (el.textContent ?? "").trim())
        .filter((name) => name !== "" && name !== i18n.t("common.back"));
    };

    const kept = (trading: string) => [
      i18n.t("mgmt.pulse.returnToTradingPulse", { defaultValue: "返回交易脈動" }),
      i18n.t("mgmt.inbox.openForPersona"),
      i18n.t("persona.ops.adjustRiskTier"),
      trading,
      i18n.t("persona.ops.more"),
    ];

    it.each([
      ["active", active, i18n.t("persona.ops.pauseTrading")],
      ["operator-paused", operatorPaused, i18n.t("persona.ops.resumeTrading")],
      ["market-paused", marketPaused, i18n.t("persona.ops.pausedMarketData")],
      ["null (no paper binding)", () => hostedPersona(null, "no_paper_binding"), i18n.t("persona.ops.pauseTrading")],
    ])("shows exactly the kept header actions for paperRuntime %s", async (_name, make, tradingLabel) => {
      vi.mocked(getPersona).mockResolvedValue(make());
      renderPage();
      expect(await headerActionNames()).toEqual(kept(tradingLabel));
      for (const gone of [/^Talk/, /^Challenge/, /^Compare/, /^Reflect/, /^Propose/, /Select strategy/]) {
        expect(screen.queryByRole("button", { name: gone })).not.toBeInTheDocument();
      }
      expect(screen.queryByText("以此 Persona 試跑")).not.toBeInTheDocument();
      expect(screen.queryByText("暫時限制工具")).not.toBeInTheDocument();
      expect(screen.queryByText(i18n.t("nav.rankingsCenter"))).not.toBeInTheDocument();
      // The overview keeps one plain link to this persona's quarterly ranking.
      const rankingLinks = screen.getAllByRole("link").filter((a) => a.getAttribute("href")?.startsWith("/management/rankings"));
      expect(rankingLinks).toHaveLength(1);
      expect(rankingLinks[0]).toHaveTextContent(i18n.t("persona.ops.quarterlyRankingLink"));
    });

    it("keeps the retire action inside the More menu with its confirm", async () => {
      vi.mocked(getPersona).mockResolvedValue(active());
      renderPage();
      expect(screen.queryByTestId("persona-retire-item")).not.toBeInTheDocument();
      fireEvent.keyDown(await screen.findByRole("button", { name: i18n.t("persona.ops.more") }), { key: "Enter" });
      fireEvent.click(await screen.findByTestId("persona-retire-item"));
      const dialog = await screen.findByRole("dialog");
      await waitFor(() => expect(requests.find((r) => r.path === "/bff/confirm-tokens")?.body).toMatchObject({
        actionId: "RetirePaperPersonaCase", entityId: personaId,
      }));
      expect(dialog).toBeInTheDocument();
    });

    it.each([
      ["null with no binding", () => hostedPersona(null, "no_paper_binding"), "persona.ops.pauseUnavailable.no_paper_binding"],
      ["null with a failed read", () => hostedPersona(null, "runtime_manager_read_failed"), "persona.ops.pauseUnavailable.runtime_manager_read_failed"],
      ["absent on an older BFF", () => ({ ...active(), paperRuntime: undefined } as Persona), "persona.ops.pauseUnavailable.missing"],
    ])("disables the trading button with the reason as a sentence when paperRuntime is %s", async (_n, make, key) => {
      vi.mocked(getPersona).mockResolvedValue(make());
      renderPage();
      const toggle = await screen.findByTestId("persona-trading-toggle");
      expect(toggle).toBeDisabled();
      expect(toggle).toHaveAttribute("title", i18n.t(key));
      expect(await screen.findByTestId("persona-trading-note")).toHaveTextContent(i18n.t(key));
      fireEvent.click(toggle);
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });

    it("shows a market-data pause as paused, explains it, and offers no resume", async () => {
      vi.mocked(getPersona).mockResolvedValue(marketPaused());
      renderPage();
      const toggle = await screen.findByTestId("persona-trading-toggle");
      expect(toggle).toHaveTextContent("暫停中（行情資料未就緒）");
      expect(toggle).toBeDisabled();
      expect(screen.queryByRole("button", { name: i18n.t("persona.ops.resumeTrading") })).not.toBeInTheDocument();
      expect(await screen.findByTestId("persona-trading-note")).toHaveTextContent(i18n.t("persona.ops.marketPausedNote"));
      fireEvent.click(toggle);
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });

    it("pauses through a confirm token, then re-reads the persona before the button changes", async () => {
      let releaseReread: (persona: Persona) => void = () => {};
      vi.mocked(getPersona)
        .mockResolvedValueOnce(active())
        .mockImplementationOnce(() => new Promise<Persona>((resolve) => { releaseReread = resolve; }));
      renderPage();
      fireEvent.click(await screen.findByRole("button", { name: i18n.t("persona.ops.pauseTrading") }));
      const dialog = await screen.findByRole("dialog");
      // Plain words: new paper orders stop until resumed, the daily cycle keeps running, pause carries over.
      expect(dialog).toHaveTextContent("暫停後，這個 Persona 不會再送出新的紙上委託，直到有人按下「恢復交易」為止。");
      expect(dialog).toHaveTextContent("每日循環仍會照常執行");
      expect(dialog).toHaveTextContent("暫停狀態會一起帶過去");
      await waitFor(() => expect(requests.find((r) => r.path === "/bff/confirm-tokens")?.body).toMatchObject({
        actionId: "PausePaperRuntime", command: "PausePaperRuntime",
        entityType: "Runtime", entityId: runtimeId, target: { type: "Runtime", id: runtimeId },
      }));
      const phrase = `PausePaperRuntime ${runtimeId}`;
      fireEvent.change(dialog.querySelector("textarea")!, { target: { value: memo } });
      fireEvent.change(dialog.querySelector("input")!, { target: { value: phrase } });
      const confirm = within(dialog).getByRole("button", { name: i18n.t("actions.confirm") });
      await waitFor(() => expect(confirm).toBeEnabled());
      fireEvent.click(confirm);

      await waitFor(() => expect(requests.filter((r) => r.path === "/bff/v1/commands")).toHaveLength(1));
      const command = requests.find((r) => r.path === "/bff/v1/commands")!;
      expect(command.body).toMatchObject({
        command: "PausePaperRuntime", target: { type: "Runtime", id: runtimeId },
        params: { runtime_id: runtimeId }, audit_context: { reason: memo },
      });
      expect(command.body.params as Record<string, unknown>).not.toHaveProperty("duration_seconds");
      expect(command.headers.get("X-Confirm-Token")).toBe(token);
      expect(command.headers.get("Idempotency-Key")).toBeTruthy();

      // The accepted command response alone must not flip the button; while waiting it is disabled with a pending label.
      await waitFor(() => expect(getPersona).toHaveBeenCalledTimes(2));
      const pendingToggle = screen.getByTestId("persona-trading-toggle");
      expect(pendingToggle).toBeDisabled();
      expect(pendingToggle).toHaveTextContent(i18n.t("persona.ops.pausingTrading"));
      expect(pendingToggle).not.toHaveTextContent(i18n.t("persona.ops.resumeTrading"));
      await act(async () => { releaseReread(operatorPaused()); });
      await waitFor(() => expect(screen.getByTestId("persona-trading-toggle")).toHaveTextContent(i18n.t("persona.ops.resumeTrading")));
      expect(screen.getByTestId("persona-trading-toggle")).toBeEnabled();
      expect(screen.getByTestId("persona-trading-note")).toHaveTextContent("紙上交易已暫停");
      expect(screen.queryByTestId("persona-trading-error")).not.toBeInTheDocument();
    });

    it("resumes with ResumePaperRuntime on the same runtime and shows active only after the re-read", async () => {
      vi.mocked(getPersona).mockResolvedValueOnce(operatorPaused()).mockResolvedValueOnce(active());
      commandResponse = () => new Response(JSON.stringify({
        status: "accepted",
        data: { status: "accepted", command: "ResumePaperRuntime", command_id: "cmd-resume-test" },
        meta: { durable: true },
      }), { status: 202, headers: { "Content-Type": "application/json" } });
      renderPage();
      fireEvent.click(await screen.findByRole("button", { name: i18n.t("persona.ops.resumeTrading") }));
      const dialog = await screen.findByRole("dialog");
      expect(dialog).toHaveTextContent("重新開始送出紙上委託");
      await waitFor(() => expect(requests.find((r) => r.path === "/bff/confirm-tokens")?.body).toMatchObject({
        actionId: "ResumePaperRuntime", entityType: "Runtime", entityId: runtimeId,
      }));
      fireEvent.change(dialog.querySelector("textarea")!, { target: { value: memo } });
      fireEvent.change(dialog.querySelector("input")!, { target: { value: `ResumePaperRuntime ${runtimeId}` } });
      const confirm = within(dialog).getByRole("button", { name: i18n.t("actions.confirm") });
      await waitFor(() => expect(confirm).toBeEnabled());
      fireEvent.click(confirm);
      await waitFor(() => expect(requests.filter((r) => r.path === "/bff/v1/commands")).toHaveLength(1));
      const command = requests.find((r) => r.path === "/bff/v1/commands")!;
      expect(command.body).toMatchObject({ command: "ResumePaperRuntime", target: { type: "Runtime", id: runtimeId } });
      expect(command.headers.get("X-Confirm-Token")).toBe(token);
      await waitFor(() => expect(screen.getByTestId("persona-trading-toggle")).toHaveTextContent(i18n.t("persona.ops.pauseTrading")));
      expect(getPersona).toHaveBeenCalledTimes(2);
    });

    it("shows a rejected command as a sentence, does not re-read, and leaves the button unchanged", async () => {
      vi.mocked(getPersona).mockResolvedValue(active());
      commandResponse = () => new Response(JSON.stringify({
        status: "rejected",
        data: { status: "rejected", error: { code: "STATE_CONFLICT", message: "runtime is not a paper runtime" } },
      }), { status: 200, headers: { "Content-Type": "application/json" } });
      renderPage();
      fireEvent.click(await screen.findByRole("button", { name: i18n.t("persona.ops.pauseTrading") }));
      const dialog = await screen.findByRole("dialog");
      await waitFor(() => expect(requests.some((r) => r.path === "/bff/confirm-tokens")).toBe(true));
      fireEvent.change(dialog.querySelector("textarea")!, { target: { value: memo } });
      fireEvent.change(dialog.querySelector("input")!, { target: { value: `PausePaperRuntime ${runtimeId}` } });
      const confirm = within(dialog).getByRole("button", { name: i18n.t("actions.confirm") });
      await waitFor(() => expect(confirm).toBeEnabled());
      fireEvent.click(confirm);
      const error = await screen.findByTestId("persona-trading-error");
      expect(error).toHaveTextContent("暫停交易沒有完成：runtime is not a paper runtime");
      expect(getPersona).toHaveBeenCalledTimes(1);
      expect(screen.getByTestId("persona-trading-toggle")).toHaveTextContent(i18n.t("persona.ops.pauseTrading"));
    });

    it("says so when the re-read still shows the old state", async () => {
      vi.mocked(getPersona).mockResolvedValue(active());
      renderPage();
      fireEvent.click(await screen.findByRole("button", { name: i18n.t("persona.ops.pauseTrading") }));
      const dialog = await screen.findByRole("dialog");
      await waitFor(() => expect(requests.some((r) => r.path === "/bff/confirm-tokens")).toBe(true));
      fireEvent.change(dialog.querySelector("textarea")!, { target: { value: memo } });
      fireEvent.change(dialog.querySelector("input")!, { target: { value: `PausePaperRuntime ${runtimeId}` } });
      const confirm = within(dialog).getByRole("button", { name: i18n.t("actions.confirm") });
      await waitFor(() => expect(confirm).toBeEnabled());
      vi.useFakeTimers();
      fireEvent.click(confirm);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(PAPER_RUNTIME_READBACK_TIMEOUT_MS);
      });
      expect(screen.getByTestId("persona-trading-error")).toHaveTextContent("仍然是「active」");
      expect(screen.getByTestId("persona-trading-toggle")).toHaveTextContent(i18n.t("persona.ops.pauseTrading"));
      expect(screen.getByTestId("persona-trading-toggle")).toBeEnabled();
      expect(getPersona).toHaveBeenCalledTimes(1 + PAPER_RUNTIME_READBACK_MAX_ATTEMPTS);
    });

    describe("stale pause after navigation or unmount", () => {
      const runtimeB = "rt-persona-b";
      const personaB = (): Persona => ({
        ...active(), id: "persona-b", name: "Persona B", runtimeId: runtimeB,
        paperRuntime: { ...runtime("active"), runtimeId: runtimeB },
      } as unknown as Persona);
      function deferred<T>() {
        let resolve!: (value: T) => void;
        let reject!: (reason: Error) => void;
        const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
        return { promise, resolve, reject };
      }
      function TradingNavigation() {
        const navigate = useNavigate();
        return createElement("div", null,
          createElement("button", { onClick: () => navigate("/management/personas/persona-b") }, "Go to B"),
          createElement("button", { onClick: () => navigate(`/management/personas/${personaId}`) }, "Back to A"),
        );
      }
      const renderNavigable = () => render(createElement(MemoryRouter, {
        initialEntries: [`/management/personas/${personaId}`],
      }, createElement(TradingNavigation), createElement(Routes, null,
        createElement(Route, { path: "/management/personas/:id", element: createElement(PersonaDetail) }),
      )));
      const confirmPause = async () => {
        fireEvent.click(await screen.findByRole("button", { name: i18n.t("persona.ops.pauseTrading") }));
        const dialog = await screen.findByRole("dialog");
        await waitFor(() => expect(requests.some((r) => r.path === "/bff/confirm-tokens")).toBe(true));
        fireEvent.change(dialog.querySelector("textarea")!, { target: { value: memo } });
        fireEvent.change(dialog.querySelector("input")!, { target: { value: `PausePaperRuntime ${runtimeId}` } });
        const confirm = within(dialog).getByRole("button", { name: i18n.t("actions.confirm") });
        await waitFor(() => expect(confirm).toBeEnabled());
        fireEvent.click(confirm);
        await waitFor(() => expect(requests.filter((r) => r.path === "/bff/v1/commands")).toHaveLength(1));
      };
      const rejected = () => new Response(JSON.stringify({
        status: "rejected",
        data: { status: "rejected", error: { code: "STATE_CONFLICT", message: "stale pause error" } },
      }), { status: 200, headers: { "Content-Type": "application/json" } });

      it.each([
        ["command", "success"], ["command", "failure"], ["readback", "success"], ["readback", "failure"],
      ])("ignores a pending %s %s for persona A after navigating to persona B", async (stage, outcome) => {
        const heldCommand = deferred<Response>();
        const heldRead = deferred<Persona>();
        const success = vi.spyOn(toast, "success");
        let readsOfA = 0;
        vi.mocked(getPersona).mockImplementation(async (id) => {
          if (id !== personaId) return personaB();
          readsOfA += 1;
          return readsOfA === 1 ? active() : heldRead.promise;
        });
        if (stage === "command") commandResponse = () => heldCommand.promise;
        renderNavigable();
        await confirmPause();
        if (stage === "readback") await waitFor(() => expect(readsOfA).toBe(2));
        await act(async () => { fireEvent.click(screen.getByText("Go to B")); });
        await screen.findByRole("heading", { level: 1, name: "Persona B" });
        // The A dialog and any A error must not follow the user onto B.
        expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
        const readsBefore = vi.mocked(getPersona).mock.calls.length;
        await act(async () => {
          if (stage === "command") {
            if (outcome === "success") heldCommand.resolve(new Response(JSON.stringify({
              status: "accepted", data: { status: "accepted", command: "PausePaperRuntime", command_id: "cmd-stale" }, meta: { durable: true },
            }), { status: 202, headers: { "Content-Type": "application/json" } }));
            else heldCommand.resolve(rejected());
          } else if (outcome === "success") heldRead.resolve(operatorPaused());
          else heldRead.reject(new Error("stale GET error"));
        });
        // A stale command never starts an A re-read; a stale re-read never replaces B.
        expect(vi.mocked(getPersona).mock.calls.length).toBe(readsBefore);
        expect(screen.getByRole("heading", { level: 1, name: "Persona B" })).toBeInTheDocument();
        expect(screen.getByTestId("persona-trading-toggle")).toHaveTextContent(i18n.t("persona.ops.pauseTrading"));
        expect(screen.queryByTestId("persona-trading-error")).not.toBeInTheDocument();
        expect(success).not.toHaveBeenCalled();
        // The next toggle still targets B's runtime, not A's.
        const tokenRequestsBefore = requests.filter((r) => r.path === "/bff/confirm-tokens").length;
        fireEvent.click(screen.getByTestId("persona-trading-toggle"));
        await screen.findByRole("dialog");
        await waitFor(() => expect(requests.filter((r) => r.path === "/bff/confirm-tokens").length).toBe(tokenRequestsBefore + 1));
        expect(requests.filter((r) => r.path === "/bff/confirm-tokens").at(-1)?.body).toMatchObject({
          actionId: "PausePaperRuntime", entityType: "Runtime", entityId: runtimeB,
        });
      });

      it.each([
        ["B", "command", "success"], ["B", "command", "failure"], ["B", "readback", "success"], ["B", "readback", "failure"],
        ["A again", "command", "success"], ["A again", "command", "failure"], ["A again", "readback", "success"], ["A again", "readback", "failure"],
      ])("keeps a newer %s confirmation open with its memo when a pending A %s %s settles", async (target, stage, outcome) => {
        const heldCommand = deferred<Response>();
        const heldRead = deferred<Persona>();
        const success = vi.spyOn(toast, "success");
        let readsOfA = 0;
        vi.mocked(getPersona).mockImplementation(async (id) => {
          if (id !== personaId) return personaB();
          readsOfA += 1;
          return stage === "readback" && readsOfA === 2 ? heldRead.promise : active();
        });
        if (stage === "command") commandResponse = () => heldCommand.promise;
        renderNavigable();
        await confirmPause();
        if (stage === "readback") await waitFor(() => expect(readsOfA).toBe(2));
        await act(async () => { fireEvent.click(screen.getByText("Go to B")); });
        await screen.findByRole("heading", { level: 1, name: "Persona B" });
        let expectedRuntime = runtimeB;
        if (target === "A again") {
          await act(async () => { fireEvent.click(screen.getByText("Back to A")); });
          await screen.findByRole("heading", { level: 1, name: "澄川" });
          await waitFor(() => expect(screen.getByTestId("persona-trading-toggle")).toBeEnabled());
          expectedRuntime = runtimeId;
        }
        // Open and fill the newer confirmation before the stale A operation settles.
        const tokenRequestsBefore = requests.filter((r) => r.path === "/bff/confirm-tokens").length;
        fireEvent.click(screen.getByTestId("persona-trading-toggle"));
        const dialog = await screen.findByRole("dialog");
        await waitFor(() => expect(requests.filter((r) => r.path === "/bff/confirm-tokens").length).toBe(tokenRequestsBefore + 1));
        expect(requests.filter((r) => r.path === "/bff/confirm-tokens").at(-1)?.body).toMatchObject({
          actionId: "PausePaperRuntime", entityType: "Runtime", entityId: expectedRuntime,
        });
        const newerMemo = "Newer confirmation memo that must survive.";
        fireEvent.change(dialog.querySelector("textarea")!, { target: { value: newerMemo } });
        const readsBefore = vi.mocked(getPersona).mock.calls.length;
        await act(async () => {
          if (stage === "command") {
            if (outcome === "success") heldCommand.resolve(new Response(JSON.stringify({
              status: "accepted", data: { status: "accepted", command: "PausePaperRuntime", command_id: "cmd-stale" }, meta: { durable: true },
            }), { status: 202, headers: { "Content-Type": "application/json" } }));
            else heldCommand.resolve(rejected());
          } else if (outcome === "success") heldRead.resolve(operatorPaused());
          else heldRead.reject(new Error("stale GET error"));
        });
        // The stale A completion must not close or reset the newer confirmation.
        const still = screen.getByRole("dialog");
        expect(still).toBe(dialog);
        expect(still.querySelector("textarea")!).toHaveValue(newerMemo);
        expect(vi.mocked(getPersona).mock.calls.length).toBe(readsBefore);
        expect(screen.getByTestId("persona-trading-toggle")).toHaveTextContent(i18n.t("persona.ops.pauseTrading"));
        expect(screen.queryByTestId("persona-trading-error")).not.toBeInTheDocument();
        expect(success).not.toHaveBeenCalled();
        // No new token request: the newer dialog keeps its issued token and runtime target.
        expect(requests.filter((r) => r.path === "/bff/confirm-tokens").length).toBe(tokenRequestsBefore + 1);
      });

      it.each(["command", "readback"])("does nothing when the page unmounts during the pending %s", async (stage) => {
        const heldCommand = deferred<Response>();
        const heldRead = deferred<Persona>();
        const success = vi.spyOn(toast, "success");
        vi.mocked(getPersona).mockResolvedValueOnce(active()).mockImplementation(() => heldRead.promise);
        if (stage === "command") commandResponse = () => heldCommand.promise;
        const view = renderNavigable();
        await confirmPause();
        if (stage === "readback") await waitFor(() => expect(getPersona).toHaveBeenCalledTimes(2));
        view.unmount();
        const reads = vi.mocked(getPersona).mock.calls.length;
        await act(async () => {
          if (stage === "command") heldCommand.resolve(new Response(JSON.stringify({
            status: "accepted", data: { status: "accepted", command: "PausePaperRuntime", command_id: "cmd-unmounted" }, meta: { durable: true },
          }), { status: 202, headers: { "Content-Type": "application/json" } }));
          else heldRead.resolve(operatorPaused());
        });
        expect(getPersona).toHaveBeenCalledTimes(reads);
        expect(success).not.toHaveBeenCalled();
      });
    });
  });

  describe("bounded paper trading readback and HUMAN_GATE_PENDING copy (FE-PERSONA-TRADING-TOGGLE-READBACK-20261202)", () => {
    const personaId = "persona-d64835a203ce276b8fbb";
    const runtimeId = "rt-49c1c3d1";
    const bindingId = "rb-23c9d71a91c5420dae77ca14eea9f988";
    const token = "ct_release_probe_toggle_test";
    const memo = "Hosted release-probe operator pause/resume verification.";

    const hostedReleaseProbePersona = (paperRuntime: unknown): Persona => ({
      id: personaId,
      name: "Pantheon Dev Paper Release 43688794313 Attempt 1",
      owner: "pantheon-dev-admin-test",
      updatedAt: "2026-12-02T03:06:23.284798Z",
      state: "active",
      lifecycleStatus: "paper_owner",
      risk: "low",
      archetype: "generalist",
      routedStrategies: 1,
      successRate: null,
      capitalMode: "paper",
      deploymentStage: "paper",
      runtimeId,
      runtimeBindingId: bindingId,
      paperRuntime,
      paperRuntimeUnavailableReason: null,
    } as unknown as Persona);

    const hostedActivePersona = () =>
      hostedReleaseProbePersona({
        runtimeId,
        runtimeBindingId: bindingId,
        status: "active",
        pauseReason: null,
        pausedAt: null,
        pausedBy: null,
        pauseExpiresAt: null,
        pausePolicy: null,
      });

    const hostedOperatorPausedPersona = () =>
      hostedReleaseProbePersona({
        runtimeId,
        runtimeBindingId: bindingId,
        status: "paused",
        pauseReason: "operator_requested_pause",
        pausedAt: "2026-12-02T03:06:23.284798Z",
        pausedBy: "pantheon-dev-admin-test",
        pauseExpiresAt: null,
        pausePolicy: "until_resume",
      });

    const hostedAcceptedReceipt = () =>
      new Response(
        JSON.stringify({
          status: "accepted",
          data: {
            status: "accepted",
            routing_path: "direct",
            accepted_at: "2026-12-02T03:06:22Z",
            expected_completion_at: "2026-12-02T03:06:24Z",
            tracking_url: "/api/v1/operator/commands/cmd-9a9eeb54d4e34a7abaf4a5fed6c01b0c",
          },
          meta: { durable: true },
        }),
        { status: 202, headers: { "Content-Type": "application/json" } },
      );

    const hostedHumanGate409 = () =>
      new Response(
        JSON.stringify({
          error: {
            code: "HUMAN_GATE_PENDING",
            message: "Approval evidence is required before this action can be accepted",
            details: {
              reason: "APPROVAL_EVIDENCE_MISSING",
              precondition_failed: "approval",
              kind: "approval",
              actionId: "ResumePaperRuntime",
              entityType: "Runtime",
              entityId: runtimeId,
            },
          },
        }),
        { status: 409, headers: { "Content-Type": "application/json" } },
      );

    let requests: Array<{ path: string; body: Record<string, unknown>; headers: Headers }>;
    let commandResponse: () => Response | Promise<Response>;

    beforeEach(() => {
      liveStatus._reset({ mode: "live", effective: "live", baseUrl: "https://persona-bff.test" });
      usePlatform.getState().setEnv("paper");
      requests = [];
      commandResponse = hostedAcceptedReceipt;
      vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
        const path = new URL(String(input), "https://persona-bff.test").pathname;
        const body = JSON.parse(String(init?.body ?? "{}"));
        const headers = new Headers(init?.headers);
        requests.push({ path, body, headers });
        if (path === "/bff/confirm-tokens") {
          return new Response(
            JSON.stringify({
              data: {
                tokenId: token,
                requiredPhrase: `${String(body.actionId)} ${runtimeId}`,
                expiresAt: new Date(Date.now() + 300_000).toISOString(),
              },
            }),
            { status: 201, headers: { "Content-Type": "application/json" } },
          );
        }
        if (path === "/bff/v1/commands") return commandResponse();
        throw new Error(`Unexpected test transport: ${path}`);
      });
    });

    afterEach(() => {
      vi.useRealTimers();
      liveStatus._reset();
      vi.restoreAllMocks();
    });

    const renderReleaseProbe = (withNav = false) => {
      function ProbeNav() {
        const navigate = useNavigate();
        return createElement(
          "button",
          { onClick: () => navigate("/management/personas/persona-other") },
          "Go to Other",
        );
      }
      return render(
        createElement(
          MemoryRouter,
          { initialEntries: [`/management/personas/${personaId}`] },
          withNav ? createElement(ProbeNav) : null,
          createElement(
            Routes,
            null,
            createElement(Route, { path: "/management/personas/:id", element: createElement(PersonaDetail) }),
          ),
        ),
      );
    };

    const prepareConfirmDialog = async (action: "PausePaperRuntime" | "ResumePaperRuntime") => {
      const buttonLabel =
        action === "PausePaperRuntime"
          ? i18n.t("persona.ops.pauseTrading")
          : i18n.t("persona.ops.resumeTrading");
      fireEvent.click(await screen.findByRole("button", { name: buttonLabel }));
      const dialog = await screen.findByRole("dialog");
      await waitFor(() => expect(requests.some((r) => r.path === "/bff/confirm-tokens")).toBe(true));
      fireEvent.change(dialog.querySelector("textarea")!, { target: { value: memo } });
      fireEvent.change(dialog.querySelector("input")!, { target: { value: `${action} ${runtimeId}` } });
      const confirm = within(dialog).getByRole("button", { name: i18n.t("actions.confirm") });
      await waitFor(() => expect(confirm).toBeEnabled());
      return confirm;
    };

    it("waits until expected_completion_at, retries after a still-active first re-read, and flips on the second operator-paused re-read", async () => {
      const success = vi.spyOn(toast, "success");
      vi.mocked(getPersona)
        .mockResolvedValueOnce(hostedActivePersona())
        .mockResolvedValueOnce(hostedActivePersona())
        .mockResolvedValueOnce(hostedOperatorPausedPersona());

      renderReleaseProbe();
      const confirm = await prepareConfirmDialog("PausePaperRuntime");

      vi.useFakeTimers();
      vi.setSystemTime(new Date("2026-12-02T03:06:22.000Z"));
      fireEvent.click(confirm);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(0);
      });

      // Immediately after 202 accepted: dialog closes, button shows pending label and is disabled,
      // and no re-read has fired before expected_completion_at (03:06:24Z).
      expect(requests.filter((r) => r.path === "/bff/v1/commands")).toHaveLength(1);
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
      expect(getPersona).toHaveBeenCalledTimes(1);
      const toggle = screen.getByTestId("persona-trading-toggle");
      expect(toggle).toBeDisabled();
      expect(toggle).toHaveTextContent(i18n.t("persona.ops.pausingTrading"));
      expect(toggle).not.toHaveTextContent(i18n.t("persona.ops.resumeTrading"));
      expect(success).not.toHaveBeenCalled();

      // 1ms before expected_completion_at: still no re-read.
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1999);
      });
      expect(getPersona).toHaveBeenCalledTimes(1);
      expect(screen.getByTestId("persona-trading-toggle")).toBeDisabled();
      expect(screen.getByTestId("persona-trading-toggle")).toHaveTextContent(i18n.t("persona.ops.pausingTrading"));

      // At expected_completion_at (03:06:24Z): first re-read fires and still sees active.
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1);
      });
      expect(getPersona).toHaveBeenCalledTimes(2);
      expect(screen.getByTestId("persona-trading-toggle")).toBeDisabled();
      expect(screen.getByTestId("persona-trading-toggle")).toHaveTextContent(i18n.t("persona.ops.pausingTrading"));
      expect(screen.queryByTestId("persona-trading-error")).not.toBeInTheDocument();
      expect(success).not.toHaveBeenCalled();

      // Second re-read fires after retry interval and sees operator_requested_pause.
      await act(async () => {
        await vi.advanceTimersByTimeAsync(2000);
      });
      expect(getPersona).toHaveBeenCalledTimes(3);
      expect(screen.getByTestId("persona-trading-toggle")).toBeEnabled();
      expect(screen.getByTestId("persona-trading-toggle")).toHaveTextContent(i18n.t("persona.ops.resumeTrading"));
      expect(screen.getByTestId("persona-trading-note")).toHaveTextContent("pantheon-dev-admin-test");
      expect(screen.queryByTestId("persona-trading-error")).not.toBeInTheDocument();
      expect(success).toHaveBeenCalledTimes(1);
      expect(success).toHaveBeenCalledWith(i18n.t("persona.ops.paused"));

      // No further polling after reaching the requested state.
      await act(async () => {
        await vi.advanceTimersByTimeAsync(20_000);
      });
      expect(getPersona).toHaveBeenCalledTimes(3);
    });

    it("shows the pending resuming label while waiting for ResumePaperRuntime to land and flips on the second re-read", async () => {
      const success = vi.spyOn(toast, "success");
      vi.mocked(getPersona)
        .mockResolvedValueOnce(hostedOperatorPausedPersona())
        .mockResolvedValueOnce(hostedOperatorPausedPersona())
        .mockResolvedValueOnce(hostedActivePersona());

      renderReleaseProbe();
      const confirm = await prepareConfirmDialog("ResumePaperRuntime");

      vi.useFakeTimers();
      vi.setSystemTime(new Date("2026-12-02T03:06:22.000Z"));
      fireEvent.click(confirm);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(0);
      });

      expect(getPersona).toHaveBeenCalledTimes(1);
      expect(screen.getByTestId("persona-trading-toggle")).toBeDisabled();
      expect(screen.getByTestId("persona-trading-toggle")).toHaveTextContent(i18n.t("persona.ops.resumingTrading"));

      await act(async () => {
        await vi.advanceTimersByTimeAsync(2000);
      });
      expect(getPersona).toHaveBeenCalledTimes(2);
      expect(screen.getByTestId("persona-trading-toggle")).toBeDisabled();
      expect(screen.getByTestId("persona-trading-toggle")).toHaveTextContent(i18n.t("persona.ops.resumingTrading"));

      await act(async () => {
        await vi.advanceTimersByTimeAsync(2000);
      });
      expect(getPersona).toHaveBeenCalledTimes(3);
      expect(screen.getByTestId("persona-trading-toggle")).toBeEnabled();
      expect(screen.getByTestId("persona-trading-toggle")).toHaveTextContent(i18n.t("persona.ops.pauseTrading"));
      expect(success).toHaveBeenCalledTimes(1);
      expect(success).toHaveBeenCalledWith(i18n.t("persona.ops.resumed"));
    });

    it("stops at 6 re-reads within 15s and renders the not-applied sentence when paperRuntime never changes", async () => {
      const success = vi.spyOn(toast, "success");
      vi.mocked(getPersona).mockResolvedValue(hostedActivePersona());

      renderReleaseProbe();
      const confirm = await prepareConfirmDialog("PausePaperRuntime");

      vi.useFakeTimers();
      vi.setSystemTime(new Date("2026-12-02T03:06:22.000Z"));
      fireEvent.click(confirm);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(0);
      });

      // After 5 re-reads (t = +10s), still waiting with no error or toast.
      await act(async () => {
        await vi.advanceTimersByTimeAsync(10_000);
      });
      expect(getPersona).toHaveBeenCalledTimes(6); // 1 initial + 5 re-reads
      expect(screen.getByTestId("persona-trading-toggle")).toBeDisabled();
      expect(screen.getByTestId("persona-trading-toggle")).toHaveTextContent(i18n.t("persona.ops.pausingTrading"));
      expect(screen.queryByTestId("persona-trading-error")).not.toBeInTheDocument();

      // 6th re-read at t = +12s hits the max-attempt bound.
      await act(async () => {
        await vi.advanceTimersByTimeAsync(2000);
      });
      expect(getPersona).toHaveBeenCalledTimes(7); // 1 initial + 6 re-reads
      expect(screen.getByTestId("persona-trading-toggle")).toBeEnabled();
      expect(screen.getByTestId("persona-trading-toggle")).toHaveTextContent(i18n.t("persona.ops.pauseTrading"));
      expect(screen.getByTestId("persona-trading-error")).toHaveTextContent("仍然是「active」");
      expect(success).not.toHaveBeenCalled();

      // No extra reads after hitting the bound.
      await act(async () => {
        await vi.advanceTimersByTimeAsync(30_000);
      });
      expect(getPersona).toHaveBeenCalledTimes(7);
    });

    it("respects the 15-second time bound even when fewer than 6 re-reads fit", async () => {
      let virtualNow = Date.parse("2026-12-02T03:06:22.000Z");
      const readTimes: number[] = [];
      const result = await waitForPaperRuntimeReadback({
        paused: true,
        receipt: {
          commandResponse: {
            data: {
              accepted_at: "2026-12-02T03:06:22Z",
              expected_completion_at: "2026-12-02T03:06:33Z", // +11s
            },
          },
        },
        readPersona: async () => {
          readTimes.push(virtualNow);
          return hostedActivePersona();
        },
        now: () => virtualNow,
        sleep: async (ms) => {
          virtualNow += ms;
          return true;
        },
      });

      expect(result.status).toBe("not_applied");
      expect(result.attempts).toBeLessThan(PAPER_RUNTIME_READBACK_MAX_ATTEMPTS);
      expect(result.attempts).toBe(3); // t = +11s, +13s, +15s
      expect(readTimes[0]).toBeGreaterThanOrEqual(Date.parse("2026-12-02T03:06:33.000Z"));
      expect(virtualNow - Date.parse("2026-12-02T03:06:22.000Z")).toBeLessThanOrEqual(PAPER_RUNTIME_READBACK_TIMEOUT_MS);
    });

    it.each([
      ["zh-TW", "這次恢復交易需要先取得核准，目前無法直接送出（原因：APPROVAL_EVIDENCE_MISSING）。"],
      ["en-US", "This resume requires approval before it can proceed (reason: APPROVAL_EVIDENCE_MISSING)."],
    ] as const)("renders a plain approval sentence with the server reason on 409 HUMAN_GATE_PENDING in %s without the raw English message", async (locale, expectedSentence) => {
      const previousLanguage = i18n.language;
      await i18n.changeLanguage(locale);
      vi.mocked(getPersona).mockResolvedValue(hostedOperatorPausedPersona());
      commandResponse = hostedHumanGate409;

      const view = renderReleaseProbe();
      try {
        const confirm = await prepareConfirmDialog("ResumePaperRuntime");
        fireEvent.click(confirm);

        const error = await screen.findByTestId("persona-trading-error");
        expect(error).toHaveTextContent(expectedSentence);
        expect(error).not.toHaveTextContent("Approval evidence is required before this action can be accepted");
        expect(getPersona).toHaveBeenCalledTimes(1);
        expect(screen.getByTestId("persona-trading-toggle")).toBeEnabled();
        expect(screen.getByTestId("persona-trading-toggle")).toHaveTextContent(i18n.t("persona.ops.resumeTrading"));
      } finally {
        view.unmount();
        await i18n.changeLanguage(previousLanguage);
      }
    });

    it("stops scheduled re-reads on route change or unmount while waiting for expected_completion_at", async () => {
      const otherPersona: Persona = {
        ...hostedActivePersona(),
        id: "persona-other",
        name: "Other Persona",
        runtimeId: "rt-other",
        paperRuntime: {
          runtimeId: "rt-other",
          runtimeBindingId: "rb-other",
          status: "active",
          pauseReason: null,
          pausedAt: null,
          pausedBy: null,
          pauseExpiresAt: null,
          pausePolicy: null,
        },
      } as unknown as Persona;

      let readsOfProbe = 0;
      vi.mocked(getPersona).mockImplementation(async (targetId) => {
        if (targetId === personaId) {
          readsOfProbe += 1;
          return hostedActivePersona();
        }
        return otherPersona;
      });
      const success = vi.spyOn(toast, "success");

      const view = renderReleaseProbe(true);
      const confirm = await prepareConfirmDialog("PausePaperRuntime");

      vi.useFakeTimers();
      vi.setSystemTime(new Date("2026-12-02T03:06:22.000Z"));
      fireEvent.click(confirm);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(0);
      });
      expect(readsOfProbe).toBe(1);
      expect(screen.getByTestId("persona-trading-toggle")).toBeDisabled();

      // Navigate away before expected_completion_at fires.
      await act(async () => {
        fireEvent.click(screen.getByText("Go to Other"));
        await vi.advanceTimersByTimeAsync(0);
      });
      expect(screen.getByRole("heading", { level: 1, name: "Other Persona" })).toBeInTheDocument();
      expect(screen.getByTestId("persona-trading-toggle")).toBeEnabled();
      expect(screen.getByTestId("persona-trading-toggle")).toHaveTextContent(i18n.t("persona.ops.pauseTrading"));

      // Advance well past expected_completion_at and the 15s window; probe persona is never re-read.
      await act(async () => {
        await vi.advanceTimersByTimeAsync(30_000);
      });
      expect(readsOfProbe).toBe(1);
      expect(success).not.toHaveBeenCalled();
      expect(screen.queryByTestId("persona-trading-error")).not.toBeInTheDocument();

      // Also confirm unmount during wait leaves no dangling re-read.
      view.unmount();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(30_000);
      });
      expect(readsOfProbe).toBe(1);
    });
  });

  describe("header lifecycle display", () => {
    it("renders canonical lifecycleStatus research_only instead of contradictory legacy draft state while preserving paper readiness", async () => {
      vi.mocked(getPersona).mockResolvedValue({
        id: "persona-dev-lifecycle-39057282435",
        name: "DEV ACCEPTANCE ONLY: Persona lifecycle JWT 39057282435",
        owner: "pantheon-dev-operator-a",
        updatedAt: "2026-10-19T01:13:49.473740Z",
        state: "draft",
        lifecycleStatus: "research_only",
        risk: "low",
        archetype: "generalist",
        routedStrategies: 0,
        successRate: 0,
      });
      const runActionSpy = vi.spyOn(writes, "runAction");
      runActionSpy.mockClear();

      render(
        createElement(
          MemoryRouter,
          { initialEntries: ["/management/personas/persona-dev-lifecycle-39057282435"] },
          createElement(
            Routes,
            null,
            createElement(Route, { path: "/management/personas/:id", element: createElement(PersonaDetail) }),
          ),
        ),
      );

      expect(await screen.findByText(/^(僅供研究|Research Only)$/i)).toBeInTheDocument();
      expect(screen.queryByText(/^(draft|草稿)$/i)).not.toBeInTheDocument();
      expect(screen.getByText(/0\/5 · persona-dev-lifecycle-39057282435/)).toBeInTheDocument();
      expect(screen.getByText("未升級")).toBeInTheDocument();
      expect(runActionSpy).not.toHaveBeenCalled();
    });

    it.each([undefined, "", "   "])(
      "preserves the legacy state display when canonical lifecycleStatus is %j",
      async (lifecycleStatus) => {
        vi.mocked(getPersona).mockResolvedValue({
          id: "ps_legacy",
          name: "Legacy Persona",
          owner: "you",
          updatedAt: "2026-05-10T00:00:00.000Z",
          state: "draft",
          lifecycleStatus,
          risk: "low",
          archetype: "macro",
          routedStrategies: 0,
          successRate: 0,
        });

        render(
          createElement(
            MemoryRouter,
            { initialEntries: ["/management/personas/ps_legacy"] },
            createElement(
              Routes,
              null,
              createElement(Route, { path: "/management/personas/:id", element: createElement(PersonaDetail) }),
            ),
          ),
        );

        expect(await screen.findByText("草稿")).toBeInTheDocument();
        expect(screen.queryByText(/^(research_only|僅供研究|Research Only)$/i)).not.toBeInTheDocument();
      },
    );
  });

  describe("persona-be19a1fac471247f2b2a capital binding and strategy ownership tabs", () => {
    const realPersona: Persona = {
      id: "persona-be19a1fac471247f2b2a",
      name: "青禾｜2330 台股 Paper 學習 R2",
      owner: "operator",
      updatedAt: "2026-10-18T17:20:36.224810Z",
      state: "approved",
      lifecycleStatus: "paper_active",
      risk: "low",
      archetype: "quant",
      routedStrategies: 1,
      successRate: 0.56,
    };

    const realStrategy: Strategy = {
      id: "strategy-persona-298e138c136c9840b0e4",
      name: "青禾｜2330 台股 Paper 學習 R2 Paper Strategy",
      owner: "operator",
      updatedAt: "2026-10-18T17:20:36.224810Z",
      state: "approved",
      risk: "low",
      alpha: "alpha.tw.2330",
      capitalPoolId: "pool-persona-paper-298e138c136c9840b0e4",
      personaIds: ["persona-be19a1fac471247f2b2a"],
      pnl30d: null,
      sharpe: null,
      drawdown: null,
    };

    const realPool: CapitalPool = {
      id: "pool-persona-paper-298e138c136c9840b0e4",
      name: "pool-persona-paper-298e138c136c9840b0e4",
      owner: "treasury",
      updatedAt: "2026-10-18T17:20:36.224810Z",
      state: "approved",
      risk: "low",
      currency: "USD",
      allocated: Number.NaN,
      utilized: Number.NaN,
      riskBudget: Number.NaN,
    };

    it("renders strategy-persona-298e138c136c9840b0e4 and pool-persona-paper-298e138c136c9840b0e4 on capitalBinding and strategyOwnership tabs", async () => {
      vi.mocked(getPersona).mockResolvedValue(realPersona);
      vi.mocked(bffV1.strategies.listForPersona).mockResolvedValue([realStrategy]);
      vi.mocked(bffV1.capitalPools.listBindings).mockResolvedValue([
        {
          id: "binding-persona-298e138c136c9840b0e4",
          bindingId: "binding-persona-298e138c136c9840b0e4",
          binding_id: "binding-persona-298e138c136c9840b0e4",
          personaId: "persona-be19a1fac471247f2b2a",
          persona_id: "persona-be19a1fac471247f2b2a",
          capitalPoolId: realPool.id,
          capital_pool_id: realPool.id,
          role: "paper_owner",
          allowedDeploymentScope: "paper",
          allowed_deployment_scope: "paper",
          status: "active",
          currency: "USD",
          budget: null,
        },
      ]);

      const selectTab = async (tabNamePattern: RegExp) => {
        const tab = await screen.findByRole("tab", { name: tabNamePattern });
        fireEvent.pointerDown(tab);
        fireEvent.mouseDown(tab);
        fireEvent.pointerUp(tab);
        fireEvent.mouseUp(tab);
        fireEvent.click(tab);
      };

      render(
        createElement(
          MemoryRouter,
          { initialEntries: ["/management/personas/persona-be19a1fac471247f2b2a"] },
          createElement(
            Routes,
            null,
            createElement(Route, { path: "/management/personas/:id", element: createElement(PersonaDetail) }),
          ),
        ),
      );

      await selectTab(/資金綁定|Capital Binding/i);
      expect(await screen.findByText("pool-persona-paper-298e138c136c9840b0e4")).toBeInTheDocument();
      expect(screen.getByText("binding-persona-298e138c136c9840b0e4")).toBeInTheDocument();
      expect(bffV1.capitalPools.listBindings).toHaveBeenCalledWith({
        persona_id: "persona-be19a1fac471247f2b2a",
      });
      expect(bffV1.capitalPools.list).not.toHaveBeenCalled();

      await selectTab(/策略歸屬|Strategy Ownership/i);
      expect(
        await screen.findByText("青禾｜2330 台股 Paper 學習 R2 Paper Strategy"),
      ).toBeInTheDocument();
      expect(bffV1.strategies.listForPersona).toHaveBeenCalledWith("persona-be19a1fac471247f2b2a");
      expect(screen.getByText("strategy-persona-298e138c136c9840b0e4")).toBeInTheDocument();
      const routesTab = screen
        .getAllByRole("tab")
        .find((tab) => (tab.getAttribute("id") ?? "").endsWith("trigger-routes"));
      expect(routesTab).toBeDefined();
      fireEvent.pointerDown(routesTab!);
      fireEvent.mouseDown(routesTab!);
      fireEvent.pointerUp(routesTab!);
      fireEvent.mouseUp(routesTab!);
      fireEvent.click(routesTab!);
      expect(await screen.findByText("alpha.tw.2330")).toBeInTheDocument();
      expect("persona_id" in (realStrategy as unknown as Record<string, unknown>)).toBe(false);
      expect("persona_ids" in (realStrategy as unknown as Record<string, unknown>)).toBe(false);
      expect("personaId" in (realStrategy as unknown as Record<string, unknown>)).toBe(false);
      expect("capital_pool_id" in (realStrategy as unknown as Record<string, unknown>)).toBe(false);
    });

    it("renders unavailable and not no results when strategyOwnership or capitalBinding read fails", async () => {
      vi.mocked(getPersona).mockResolvedValue(realPersona);
      vi.mocked(bffV1.strategies.listForPersona).mockRejectedValue(new Error("strategy read failed"));
      vi.mocked(bffV1.capitalPools.listBindings).mockRejectedValue(new Error("capital binding read failed"));

      const selectTab = async (tabNamePattern: RegExp) => {
        const tab = await screen.findByRole("tab", { name: tabNamePattern });
        fireEvent.pointerDown(tab);
        fireEvent.mouseDown(tab);
        fireEvent.pointerUp(tab);
        fireEvent.mouseUp(tab);
        fireEvent.click(tab);
      };

      render(
        createElement(
          MemoryRouter,
          { initialEntries: ["/management/personas/persona-be19a1fac471247f2b2a"] },
          createElement(
            Routes,
            null,
            createElement(Route, { path: "/management/personas/:id", element: createElement(PersonaDetail) }),
          ),
        ),
      );

      await selectTab(/策略歸屬|Strategy Ownership/i);
      expect(await screen.findByText(/^(無資料|Unavailable)$/i)).toBeInTheDocument();
      expect(screen.queryByText(/^(查無結果|No results found\.?)$/i)).not.toBeInTheDocument();

      await selectTab(/資金綁定|Capital Binding/i);
      expect(await screen.findByText(/^(無資料|Unavailable)$/i)).toBeInTheDocument();
      expect(screen.queryByText(/^(查無結果|No results found\.?)$/i)).not.toBeInTheDocument();
    });

    it("renders authoritative 5/5 Paper Persona readiness instead of false 0/5 onboarding when persona-management returns verified Paper bundle state", async () => {
      vi.mocked(getPersona).mockResolvedValue({
        ...realPersona,
        state: "paper_running",
        lifecycleStatus: "paper_running",
        capitalMode: "paper",
        deploymentStage: "paper",
        paperLedgerId: "paper-ledger-298e138c136c9840b0e4",
        legacyPaperCapitalPoolId: "pool-persona-paper-298e138c136c9840b0e4",
        deploymentPlanId: "plan-persona-paper-298e138c136c9840b0e4",
        runtimeBindingId: "rb-a1c3ada3d5894d57bc2e012f337753be",
        runtimeId: "rt-535a82a3",
      } as unknown as Persona);
      vi.mocked(getPersonaManagement).mockResolvedValue({
        data: {
          persona: {
            id: "persona-be19a1fac471247f2b2a",
            name: "青禾｜2330 台股 Paper 學習 R2",
            lifecycle_state: "draft",
            status: "active",
            metadata: {
              lifecycle_state: "paper_running",
              capital_mode: "paper",
              deployment_stage: "paper",
              paper_ledger_id: "paper-ledger-298e138c136c9840b0e4",
              persona_capital_binding_id: "pcb-persona-paper-298e138c136c9840b0e4",
              deployment_plan_id: "plan-persona-paper-298e138c136c9840b0e4",
              approval_decision_id: "apv-persona-paper-artifact-298e138c136c9840b0e4",
              runtime_binding_id: "rb-a1c3ada3d5894d57bc2e012f337753be",
              runtime_id: "rt-535a82a3",
              provisioning_authoritative_readback: {
                deployment: {
                  plan_id: "plan-persona-paper-298e138c136c9840b0e4",
                  saga_status: "completed",
                  progress_status: "completed",
                },
                runtime_binding: {
                  runtime_binding_id: "rb-a1c3ada3d5894d57bc2e012f337753be",
                  runtime_id: "rt-535a82a3",
                  plan_id: "plan-persona-paper-298e138c136c9840b0e4",
                  status: "active",
                  deployment_mode: "paper",
                },
                paper_worker: {
                  runtime_id: "rt-535a82a3",
                  status: "active",
                  paper_runtime_state: "active",
                },
              },
            },
          },
          bindings: [
            {
              id: "pcb-persona-paper-298e138c136c9840b0e4",
              status: "active",
              approval_decision_id: "apv-persona-paper-298e138c136c9840b0e4",
              capital_pool: {
                id: "pool-persona-paper-298e138c136c9840b0e4",
                status: "active",
              },
            },
          ],
          deploymentPlans: [],
          approvals: [],
          runtimeBindings: [
            {
              id: "rb-a1c3ada3d5894d57bc2e012f337753be",
              runtime_id: "rt-535a82a3",
              plan_id: "plan-persona-paper-298e138c136c9840b0e4",
              status: "active",
              deployment_mode: "paper",
            },
          ],
          health: {
            status: "healthy",
            reasons: [],
            activeSessions: 0,
          },
        },
        meta: {
          surfaces: {
            persona_bindings: { status: "ok", count: 1 },
            deployment_plans: { status: "unavailable", count: 0 },
            approvals: { status: "unavailable", count: 0 },
            persona_health: { status: "ok", count: 1 },
          },
        },
      });

      render(
        createElement(
          MemoryRouter,
          { initialEntries: ["/management/personas/persona-be19a1fac471247f2b2a"] },
          createElement(
            Routes,
            null,
            createElement(Route, { path: "/management/personas/:id", element: createElement(PersonaDetail) }),
          ),
        ),
      );

      expect(await screen.findByText(/5\/5 · persona-be19a1fac471247f2b2a/)).toBeInTheDocument();
      expect(screen.getByText(/Paper runtime · 0 個 active session/i)).toBeInTheDocument();
      expect(screen.getByText(/rt-535a82a3/)).toBeInTheDocument();
      expect(screen.queryByText(/0\/5 · persona-be19a1fac471247f2b2a/)).not.toBeInTheDocument();
      expect(screen.queryByText("未建立")).not.toBeInTheDocument();
      expect(getPersonaManagement).toHaveBeenCalledWith("persona-be19a1fac471247f2b2a");
    });

    it("renders unavailable instead of not-created and does not infer 5/5 from flat IDs when persona-management is unavailable", async () => {
      vi.mocked(getPersona).mockResolvedValue({
        ...realPersona,
        state: "paper_running",
        lifecycleStatus: "paper_running",
        capitalMode: "paper",
        deploymentStage: "paper",
        paperLedgerId: "paper-ledger-298e138c136c9840b0e4",
        deploymentPlanId: "plan-persona-paper-298e138c136c9840b0e4",
        runtimeBindingId: "rb-a1c3ada3d5894d57bc2e012f337753be",
        runtimeId: "rt-535a82a3",
      } as unknown as Persona);
      vi.mocked(getPersonaManagement).mockRejectedValue(new Error("persona-management unavailable"));

      render(
        createElement(
          MemoryRouter,
          { initialEntries: ["/management/personas/persona-be19a1fac471247f2b2a"] },
          createElement(
            Routes,
            null,
            createElement(Route, { path: "/management/personas/:id", element: createElement(PersonaDetail) }),
          ),
        ),
      );

      expect(await screen.findByText(/1\/5 · persona-be19a1fac471247f2b2a/)).toBeInTheDocument();
      expect(screen.getAllByText(/^(暫無資料|unavailable)$/i).length).toBeGreaterThanOrEqual(4);
      expect(screen.queryByText("未建立")).not.toBeInTheDocument();
      expect(screen.queryByText(/5\/5 · persona-be19a1fac471247f2b2a/)).not.toBeInTheDocument();
    });
  });
  describe("strategy pool tab (FE-PERSONA-POOL-VIEWS-20261112)", () => {
    const persona: Persona = {
      id: "persona-pool", name: "Pool persona", owner: "operator", updatedAt: "2026-11-13T00:00:00Z",
      state: "approved", risk: "low", archetype: "quant", routedStrategies: 0, successRate: 0,
    };
    const open = async () => {
      render(createElement(MemoryRouter, { initialEntries: ["/management/personas/persona-pool"] },
        createElement(Routes, null,
          createElement(Route, { path: "/management/personas/:id", element: createElement(PersonaDetail) }))));
      const tab = await screen.findByRole("tab", { name: /策略池|Strategy Pool/i });
      fireEvent.pointerDown(tab); fireEvent.mouseDown(tab); fireEvent.pointerUp(tab); fireEvent.mouseUp(tab); fireEvent.click(tab);
    };

    it("renders pool members from the BFF persona detail read", async () => {
      vi.mocked(getPersona).mockResolvedValue(persona);
      vi.mocked(getPersonaManagement).mockResolvedValue({
        data: { persona: { id: "persona-pool", lifecycle_state: "paper_running" }, strategyPool: {
          current: { tenant_id: "t", persona_id: "persona-pool", pool_version: 2, digest: "d2", members: [
            { artifact_ref: "artifact-momentum", checksum: "sha256:" + "a".repeat(64), stage: "active", risk_weight: 0.4, baseline_ref: "approved-gate-baseline" }] },
          versions: [], memberVirtualBooks: [], health: null, cycles: [], openDemands: [] } },
        meta: { surfaces: { strategy_pool: { status: "ok" }, strategy_pool_versions: { status: "ok" },
          member_virtual_books: { status: "ok" }, pool_health: { status: "unavailable", reason: "latest_cycle_observation_missing" },
          autonomy_cycles: { status: "ok" }, open_demands: { status: "ok" } } },
      });
      await open();
      expect(await screen.findByTestId("pool-member-artifact-momentum")).toBeInTheDocument();
      expect(screen.getByTestId("pool-health-unavailable").textContent).toContain("latest_cycle_observation_missing");
      expect(screen.getByTestId("pool-persona-state").textContent).toBe("運行中");
    });
  });
  describe("daily cycle tab (FE-PERSONA-CYCLE-VIEWS-20261112)", () => {
    const persona: Persona = {
      id: "persona-cycle", name: "Cycle persona", owner: "operator", updatedAt: "2026-11-13T00:00:00Z",
      state: "approved", risk: "low", archetype: "quant", routedStrategies: 0, successRate: 0,
    };
    const ok = { status: "ok" };
    const open = async () => {
      render(createElement(MemoryRouter, { initialEntries: ["/management/personas/persona-cycle"] },
        createElement(Routes, null,
          createElement(Route, { path: "/management/personas/:id", element: createElement(PersonaDetail) }))));
      const tab = await screen.findByRole("tab", { name: /每日循環|Daily Cycle/i });
      fireEvent.pointerDown(tab); fireEvent.mouseDown(tab); fireEvent.pointerUp(tab); fireEvent.mouseUp(tab); fireEvent.click(tab);
    };

    it("renders cycle packets, memory, memos, harness and experiences from the BFF read; unavailable sections stay unavailable", async () => {
      vi.mocked(getPersona).mockResolvedValue(persona);
      vi.mocked(getPersonaManagement).mockResolvedValue({
        data: { persona: { id: "persona-cycle" }, personaCycle: {
          cycle: { health: { status: "failed", last_packet_id: "pkt-2", stage: "failed", failure_reason: "risk_veto" },
            packets: [
              { packet_id: "pkt-2", stage: "failed", updated_at: "2026-11-13T01:00:00Z", phase: "terminal", failure_reason: "risk_veto", harness_version: 2 },
              { packet_id: "pkt-1", stage: "closed", updated_at: "2026-11-12T01:00:00Z", phase: "terminal", failure_reason: null, harness_version: 1 }] },
          memorySummary: { returned: 1, limit: 100, entries: [{ memory_id: "mem-1", memory_type: "episodic", written_at: "2026-11-12T02:00:00Z", source_event_id: "ev-1", summary: "learned a thing" }] },
          consultationMemos: null,
          harness: { active_version: 2, versions: [
            { schema_version: 1, persona_id: "persona-cycle", version: 1, parent_version: null, patch_id: null, created_at: "2026-11-01T00:00:00Z", created_by: "operator", content_digest: "d1" },
            { schema_version: 1, persona_id: "persona-cycle", version: 2, parent_version: 1, patch_id: "patch-9", created_at: "2026-11-10T00:00:00Z", created_by: "review", content_digest: "d2" }] },
          harnessExperiences: [{ memory_id: "mem-x", source_event_id: "ev-9", written_at: "2026-11-12T03:00:00Z", summary: "exp",
            experience: { cue: "gap", lesson: "size down", outcome: "improved", confidence: 0.7, evidence_refs: [], harness_version: 2, proposal_ids: [] } }],
        } },
        meta: { surfaces: { persona_cycles: ok, persona_memory_summary: ok,
          persona_consultation_memos: { status: "unavailable", reason: "no_consultation_memos" },
          persona_harness: ok, harness_experiences: ok } },
      });
      await open();
      expect(await screen.findByTestId("cycle-packet-pkt-2")).toBeInTheDocument();
      expect(screen.getByTestId("cycle-failure-pkt-2").textContent).toContain("risk_veto");
      expect(screen.getByTestId("cycle-memory").textContent).toContain("learned a thing");
      expect(screen.getByTestId("cycle-memos-unavailable").textContent).toContain("no_consultation_memos");
      expect(screen.getByTestId("cycle-harness-v2").textContent).toContain("patch-9");
      expect(screen.getByTestId("cycle-experiences").textContent).toContain("size down");
    });
  });

  describe("Trading Pulse contextual header return link (FE-TRADING-PULSE-PERSONA-RETURN-20261122)", () => {
    const pulsePersona: Persona = {
      id: "persona-2448c7053e33ea48da47",
      name: "青禾｜2330 台股 Paper 學習 R3",
      owner: "operator",
      updatedAt: "2026-11-22T12:00:00Z",
      state: "approved",
      lifecycleStatus: "paper_running",
      risk: "low",
      archetype: "quant",
      routedStrategies: 1,
      successRate: 0.5,
    };

    it("accepts only the canonical fixed in-site /management/trading-pulse return target and rejects direct, foreign, or other-origin state", () => {
      expect(resolvePersonaTradingPulseReturnHref({ returnTo: TRADING_PULSE_RETURN_HREF })).toBe(
        "/management/trading-pulse",
      );
      for (const invalidState of [
        undefined,
        null,
        "",
        "/management/trading-pulse",
        ["/management/trading-pulse"],
        {},
        { returnTo: "" },
        { returnTo: "#" },
        { returnTo: "/management/personas" },
        { returnTo: "/management/persona-fleet" },
        { returnTo: "/management/trading-pulse?tab=rankings" },
        { returnTo: "/management/trading-pulse#top" },
        { returnTo: "/management/trading-pulse/extra" },
        { returnTo: "https://app.dev.mvl-cap.tw/management/trading-pulse" },
        { returnTo: "https://evil.example/management/trading-pulse" },
        { returnTo: "//evil.example/management/trading-pulse" },
        { returnTo: "javascript:alert(1)" },
      ]) {
        expect(resolvePersonaTradingPulseReturnHref(invalidState)).toBeNull();
      }
    });

    it("renders a visible bilingual return link in PersonaDetail header actions when opened from Trading Pulse and navigates back without writes", async () => {
      vi.mocked(getPersona).mockResolvedValue(pulsePersona);
      const runActionSpy = vi.spyOn(writes, "runAction");
      runActionSpy.mockClear();

      for (const [locale, expectedLabel] of [
        ["zh-TW", "返回交易脈動"],
        ["en-US", "Back to Trading Pulse"],
      ] as const) {
        await i18n.changeLanguage(locale);
        const view = render(
          createElement(
            MemoryRouter,
            {
              initialEntries: [
                {
                  pathname: `/management/personas/${pulsePersona.id}`,
                  state: { returnTo: "/management/trading-pulse" },
                },
              ],
            },
            createElement(
              Routes,
              null,
              createElement(Route, {
                path: "/management/personas/:id",
                element: createElement(PersonaDetail),
              }),
              createElement(Route, {
                path: "/management/trading-pulse",
                element: createElement("h1", null, locale === "zh-TW" ? "交易脈動" : "Trading Pulse"),
              }),
            ),
          ),
        );

        expect(await screen.findByRole("heading", { level: 1, name: pulsePersona.name })).toBeInTheDocument();
        const returnLink = screen.getByRole("link", { name: expectedLabel });
        expect(returnLink).toHaveAttribute("href", "/management/trading-pulse");
        fireEvent.click(returnLink);
        expect(
          await screen.findByRole("heading", { level: 1, name: locale === "zh-TW" ? "交易脈動" : "Trading Pulse" }),
        ).toBeInTheDocument();
        expect(runActionSpy).not.toHaveBeenCalled();
        view.unmount();
      }
      await i18n.changeLanguage("zh-TW");
    });

    it.each([
      ["direct navigation without state", "/management/personas/persona-2448c7053e33ea48da47"],
      [
        "navigation from Persona Fleet",
        {
          pathname: "/management/personas/persona-2448c7053e33ea48da47",
          state: { returnTo: "/management/persona-fleet" },
        },
      ],
      [
        "navigation with untrusted foreign URL in state",
        {
          pathname: "/management/personas/persona-2448c7053e33ea48da47",
          state: { returnTo: "https://evil.example/management/trading-pulse" },
        },
      ],
    ] as const)("does not render a Trading Pulse return link on %s", async (_label, initialEntry) => {
      vi.mocked(getPersona).mockResolvedValue(pulsePersona);
      await i18n.changeLanguage("zh-TW");

      render(
        createElement(
          MemoryRouter,
          { initialEntries: [initialEntry] },
          createElement(
            Routes,
            null,
            createElement(Route, {
              path: "/management/personas/:id",
              element: createElement(PersonaDetail),
            }),
          ),
        ),
      );

      expect(await screen.findByRole("heading", { level: 1, name: pulsePersona.name })).toBeInTheDocument();
      expect(screen.queryByRole("link", { name: /返回交易脈動|Back to Trading Pulse/i })).not.toBeInTheDocument();
      const pulseAnchors = screen
        .queryAllByRole("link")
        .filter((a) => a.getAttribute("href") === "/management/trading-pulse");
      expect(pulseAnchors).toHaveLength(0);
    });
  });

  describe("paper Persona risk-tier editor and effective policy status (FE-PERSONA-RISK-PROFILE-CHANGE-20261123)", () => {
    beforeEach(() => {
      vi.spyOn(meSession, "useMe").mockReturnValue({
        me: {
          user: { id: "operator-1", displayName: "Operator", email: "operator@example.test" },
          tenant: { id: "t_default", name: "Default", tz: "Asia/Taipei", locale: "zh-TW" },
          roles: ["ops"], capabilities: ["persona.view", "persona.edit"], env: "dev",
          featureFlags: {}, serverTime: "2026-11-23T02:00:00Z",
          sessionExpiresAt: "2026-11-23T10:00:00Z", permissionsVersion: "v1",
        },
        loading: false, error: null, refresh: vi.fn(),
      });
    });
    afterEach(() => vi.restoreAllMocks());

    const paperPersonaId = "persona-6507750312870d03a241";
    const basePaperPersona: Persona = {
      id: paperPersonaId,
      name: "青禾｜2330 台股 Paper 學習 R1",
      owner: "pantheon-dev-operator-a",
      updatedAt: "2026-11-23T01:00:00Z",
      state: "approved",
      lifecycleStatus: "paper_running",
      capitalMode: "paper",
      deploymentStage: "paper",
      paperLedgerId: "paper-ledger-06d4775a9b6a8f63b311",
      runtimeBindingId: "rb-06d4775a9b6a8f63b311",
      risk: "low",
      archetype: "quant",
      routedStrategies: 1,
      successRate: 0.52,
      riskPolicyChange: {
        requestedRisk: "low",
        effectiveRisk: "low",
        status: "effective",
        policyVersion: "1.0",
        approvalId: "apv-risk-profile-550ae83ccfeaafa69ec1",
      },
    };

    const renderPersonaDetail = (personaId = paperPersonaId, search = "") =>
      render(
        createElement(
          MemoryRouter,
          { initialEntries: [`/management/personas/${encodeURIComponent(personaId)}${search}`] },
          createElement(
            Routes,
            null,
            createElement(Route, {
              path: "/management/personas/:id",
              element: createElement(PersonaDetail),
            }),
          ),
        ),
      );

    function RiskNavigation() {
      const navigate = useNavigate();
      return createElement("div", null,
        createElement("button", { onClick: () => navigate(`/management/personas/${paperPersonaId}`) }, "Return to A"),
        createElement("button", { onClick: () => navigate("/management/personas/persona-b") }, "Go to B"),
      );
    }

    const otherPersona = { ...basePaperPersona, id: "persona-b", name: "Persona B" };
    const renderNavigableDetail = () => render(createElement(MemoryRouter, {
      initialEntries: [`/management/personas/${paperPersonaId}`],
    }, createElement(RiskNavigation), createElement(Routes, null,
      createElement(Route, { path: "/management/personas/:id", element: createElement(PersonaDetail) }),
    )));
    const navigateToB = async () => {
      await act(async () => { fireEvent.click(screen.getByText("Go to B")); });
      await screen.findByRole("heading", { level: 1, name: otherPersona.name });
    };
    const startRiskSave = async () => {
      fireEvent.click(await screen.findByTestId("persona-risk-edit-button"));
      fireEvent.change(await screen.findByTestId("persona-risk-tier-select"), { target: { value: "high" } });
      await act(async () => { fireEvent.click(screen.getByTestId("persona-risk-save-button")); });
    };
    function deferred<T>() {
      let resolve!: (value: T) => void;
      let reject!: (reason: Error) => void;
      const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
      return { promise, resolve, reject };
    }

    it.each(["success", "failure"])("ignores stale PATCH %s after navigation and preserves a newer save", async (outcome) => {
      const oldPatch = deferred<Persona>();
      const newPatch = deferred<Persona>();
      const success = vi.spyOn(toast, "success");
      const info = vi.spyOn(toast, "info");
      vi.mocked(getPersona).mockImplementation(async (id) => id === paperPersonaId ? basePaperPersona : otherPersona);
      vi.mocked(patchPersonaRisk).mockImplementationOnce(() => oldPatch.promise)
        .mockImplementationOnce(() => newPatch.promise).mockResolvedValue(basePaperPersona);
      renderNavigableDetail();
      await startRiskSave();
      await navigateToB();
      // Returning to the same id must still invalidate the original operation.
      await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Return to A" })); });
      await screen.findByRole("heading", { level: 1, name: basePaperPersona.name });
      await startRiskSave();
      const newKey = vi.mocked(patchPersonaRisk).mock.calls[1][2]?.idempotencyKey;
      const readsBeforeCompletion = vi.mocked(getPersona).mock.calls.length;
      await act(async () => {
        if (outcome === "success") oldPatch.resolve(basePaperPersona);
        else oldPatch.reject(new Error("stale PATCH error"));
      });
      expect(getPersona).toHaveBeenCalledTimes(readsBeforeCompletion);
      expect(screen.getByTestId("persona-risk-save-button")).toBeDisabled();
      expect(screen.queryByTestId("persona-risk-edit-error")).not.toBeInTheDocument();
      expect(success).not.toHaveBeenCalled();
      expect(info).not.toHaveBeenCalled();
      fireEvent.click(screen.getByTestId("persona-risk-save-button"));
      expect(patchPersonaRisk).toHaveBeenCalledTimes(2);
      // A failed current operation keeps its own retry key, unaffected by the stale handler.
      await act(async () => newPatch.reject(new Error("current PATCH error")));
      await waitFor(() => expect(screen.getByTestId("persona-risk-save-button")).toBeEnabled());
      await act(async () => { fireEvent.click(screen.getByTestId("persona-risk-save-button")); });
      await waitFor(() => expect(patchPersonaRisk).toHaveBeenCalledTimes(3));
      expect(vi.mocked(patchPersonaRisk).mock.calls[2][2]?.idempotencyKey).toBe(newKey);
    });

    it.each(["effective", "pending_approval", "unavailable", "failed", "missing", "absent", "error", "recovery", "recovery-error"])(
      "ignores stale %s GET completion after navigation while B is saving", async (outcome) => {
        const oldRead = deferred<Persona | undefined>();
        const newPatch = deferred<Persona>();
        const success = vi.spyOn(toast, "success");
        const info = vi.spyOn(toast, "info");
        vi.mocked(getPersona).mockResolvedValueOnce(basePaperPersona)
          .mockImplementationOnce(() => oldRead.promise).mockResolvedValue(otherPersona);
        if (outcome.startsWith("recovery")) vi.mocked(patchPersonaRisk).mockRejectedValueOnce(new Error("lost PATCH"));
        else vi.mocked(patchPersonaRisk).mockResolvedValueOnce(basePaperPersona);
        vi.mocked(patchPersonaRisk).mockImplementationOnce(() => newPatch.promise);
        renderNavigableDetail();
        await startRiskSave();
        await waitFor(() => expect(getPersona).toHaveBeenCalledTimes(2));
        await navigateToB();
        await startRiskSave();
        await act(async () => {
          if (outcome === "error" || outcome === "recovery-error") oldRead.reject(new Error("stale GET error"));
          else oldRead.resolve(outcome === "absent" ? undefined : {
            ...basePaperPersona, riskPolicyChange: outcome === "missing" ? undefined : {
              ...basePaperPersona.riskPolicyChange!, requestedRisk: "high",
              status: outcome === "recovery" ? "effective" : outcome,
            },
          });
        });
        expect(screen.getByRole("heading", { level: 1, name: otherPersona.name, hidden: true })).toBeVisible();
        expect(screen.getByTestId("persona-risk-save-button")).toBeDisabled();
        expect(screen.queryByTestId("persona-risk-edit-error")).not.toBeInTheDocument();
        expect(success).not.toHaveBeenCalled();
        expect(info).not.toHaveBeenCalled();
        fireEvent.click(screen.getByTestId("persona-risk-save-button"));
        expect(patchPersonaRisk).toHaveBeenCalledTimes(2);
        await act(async () => newPatch.resolve(otherPersona));
        await waitFor(() => expect(screen.queryByTestId("persona-risk-editor")).not.toBeInTheDocument());
        expect(success).toHaveBeenCalledTimes(1);
      },
    );

    it.each(["PATCH", "GET"])("invalidates pending %s on unmount without readback or toast", async (stage) => {
      const pending = deferred<Persona>();
      const success = vi.spyOn(toast, "success");
      const info = vi.spyOn(toast, "info");
      vi.mocked(getPersona).mockResolvedValueOnce(basePaperPersona).mockImplementation(() => pending.promise);
      vi.mocked(patchPersonaRisk).mockImplementation(() => stage === "PATCH" ? pending.promise : Promise.resolve(basePaperPersona));
      const view = renderPersonaDetail();
      await startRiskSave();
      await waitFor(() => expect(stage === "PATCH" ? patchPersonaRisk : getPersona).toHaveBeenCalledTimes(stage === "PATCH" ? 1 : 2));
      view.unmount();
      const reads = vi.mocked(getPersona).mock.calls.length;
      await act(async () => pending.resolve(basePaperPersona));
      expect(getPersona).toHaveBeenCalledTimes(reads);
      expect(success).not.toHaveBeenCalled();
      expect(info).not.toHaveBeenCalled();
    });

    it("reads the agreed camelCase policy contract without promoting shadow snake_case fields", () => {
      expect(normalizePersonaRiskPolicyChange(undefined)).toBeNull();
      expect(normalizePersonaRiskPolicyChange(null)).toBeNull();
      expect(
        normalizePersonaRiskPolicyChange({
          requestedRisk: "medium",
          effectiveRisk: "low",
          status: "pending_approval",
          policyVersion: "1.0",
          approvalId: "apv-1",
        }),
      ).toEqual({
        requestedRisk: "medium",
        effectiveRisk: "low",
        status: "pending_approval",
        policyVersion: "1.0",
        approvalId: "apv-1",
      });
      expect(
        normalizePersonaRiskPolicyChange({
          requested_risk: "HIGH",
          effective_risk: null,
          status: "failed",
          policy_version: 2,
          approval_id: "",
          resolution: { reason: "risk_policy_profile_mapping_unapproved" },
        }),
      ).toEqual({
        requestedRisk: null,
        effectiveRisk: null,
        status: "failed",
        policyVersion: null,
        approvalId: null,
      });
    });

    it.each([
      ["read-only deployment", false, false],
      ["write authority still loading", true, true],
    ])("disables operator Edit for %s", async (_label, writeAllowed, loading) => {
      vi.mocked(getPersona).mockResolvedValue(basePaperPersona);
      vi.mocked(useAgoraWriteAccess).mockReturnValue({
        ...vi.mocked(useAgoraWriteAccess)(), writeAllowed, loading,
      });
      renderPersonaDetail();
      const edit = await screen.findByTestId("persona-risk-edit-button");
      expect(edit).toBeDisabled();
      fireEvent.click(edit);
      expect(screen.queryByTestId("persona-risk-editor")).not.toBeInTheDocument();
      expect(patchPersonaRisk).not.toHaveBeenCalled();
    });

    it("saves through a visible risk editor from the identity tab and preserves that tab", async () => {
      vi.mocked(getPersona).mockResolvedValueOnce(basePaperPersona).mockResolvedValue({
        ...basePaperPersona, riskPolicyChange: {
          ...basePaperPersona.riskPolicyChange!, requestedRisk: "high", status: "pending_approval",
        },
      });
      vi.mocked(patchPersonaRisk).mockResolvedValueOnce(basePaperPersona);
      renderPersonaDetail(paperPersonaId, "?tab=identity");
      const edit = await screen.findByTestId("persona-risk-edit-button");
      fireEvent.click(edit);
      expect(await screen.findByRole("dialog")).toBeVisible();
      expect(screen.getByTestId("persona-risk-tier-select")).toBeVisible();
      fireEvent.change(screen.getByTestId("persona-risk-tier-select"), { target: { value: "high" } });
      fireEvent.click(screen.getByTestId("persona-risk-save-button"));
      await waitFor(() => expect(patchPersonaRisk).toHaveBeenCalledWith(
        paperPersonaId, { risk: "high" }, expect.objectContaining({ idempotencyKey: expect.any(String) }),
      ));
      await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
      expect(screen.getByRole("tab", { selected: true })).toHaveTextContent(/身分|Identity/);
    });

    it("disables an open editor if write authority is revoked before save", async () => {
      vi.mocked(getPersona).mockResolvedValue(basePaperPersona);
      const view = renderPersonaDetail();
      fireEvent.click(await screen.findByTestId("persona-risk-edit-button"));
      expect(await screen.findByTestId("persona-risk-tier-select")).toBeVisible();
      vi.mocked(useAgoraWriteAccess).mockReturnValue({
        ...vi.mocked(useAgoraWriteAccess)(), writeAllowed: false,
      });
      view.rerender(createElement(MemoryRouter, {
        initialEntries: [`/management/personas/${paperPersonaId}`],
      }, createElement(Routes, null, createElement(Route, {
        path: "/management/personas/:id", element: createElement(PersonaDetail),
      }))));
      expect(screen.queryByTestId("persona-risk-save-button")).not.toBeInTheDocument();
      expect(screen.getByTestId("persona-risk-readonly-hint")).toBeVisible();
      expect(patchPersonaRisk).not.toHaveBeenCalled();
    });

    it("exercises save and authoritative GET refetch on the actual PATCH/GET request path with Idempotency-Key when policy is effective", async () => {
      await i18n.changeLanguage("zh-TW");
      const requests: Array<{
        method: string;
        path: string;
        headers: Record<string, string>;
        body?: unknown;
      }> = [];

      let serverState: Persona = { ...basePaperPersona };

      setMockResolver((method, path) => {
        if (path === `/bff/personas/${paperPersonaId}` && method.toUpperCase() === "GET") {
          return async (req) => {
            requests.push({ method: req.method, path: req.path, headers: req.headers });
            return {
              kind: "json",
              status: 200,
              body: { data: serverState, meta: { snapshot_at: "2026-11-23T02:00:00Z" } },
            };
          };
        }
        if (path === `/bff/personas/${paperPersonaId}` && method.toUpperCase() === "PATCH") {
          return async (req) => {
            requests.push({
              method: req.method,
              path: req.path,
              headers: req.headers,
              body: req.body,
            });
            const requested = (req.body as { risk?: string })?.risk as "low" | "medium" | "high";
            // Simulate PATCH returning intermediate state while authoritative GET returns full verified policyVersion/approvalId
            serverState = {
              ...serverState,
              risk: requested,
              updatedAt: "2026-11-23T02:01:00Z",
              riskPolicyChange: {
                requestedRisk: requested,
                effectiveRisk: requested,
                status: "effective",
                policyVersion: "2.0",
                approvalId: "apv-risk-profile-medium-v2",
              },
            };
            return {
              kind: "json",
              status: 200,
              body: {
                data: {
                  ...serverState,
                  riskPolicyChange: {
                    requestedRisk: requested,
                    effectiveRisk: "low",
                    status: "pending_approval",
                    policyVersion: "1.0",
                    approvalId: "apv-stale-patch-body",
                  },
                },
                meta: { snapshot_at: "2026-11-23T02:01:00Z" },
              },
            };
          };
        }
        return undefined;
      });
      vi.mocked(getPersona).mockImplementation((id) => personasHoisted.actual.getPersona(id));

      renderPersonaDetail();

      expect(await screen.findByTestId("persona-risk-policy-status")).toBeInTheDocument();
      expect(screen.getByTestId("persona-risk-policy-state")).toHaveTextContent("已生效");
      expect(screen.getByTestId("persona-requested-risk")).toHaveTextContent("低風險");
      expect(screen.getByTestId("persona-effective-risk")).toHaveTextContent("低風險");
      expect(screen.getByTestId("persona-risk-policy-version")).toHaveTextContent("1.0");
      expect(screen.getByTestId("persona-risk-approval-id")).toHaveTextContent("apv-risk-profile-550ae83ccfeaafa69ec1");

      const editButton = screen.getByTestId("persona-risk-edit-button");
      expect(editButton).not.toBeDisabled();
      fireEvent.click(editButton);

      const select = await screen.findByTestId("persona-risk-tier-select");
      expect(select).toHaveValue("low");
      fireEvent.change(select, { target: { value: "medium" } });
      expect(select).toHaveValue("medium");

      const saveButton = screen.getByTestId("persona-risk-save-button");
      fireEvent.click(saveButton);

      await waitFor(() => {
        expect(screen.queryByTestId("persona-risk-editor")).not.toBeInTheDocument();
      });

      // Verify actual HTTP requests: initial GET -> PATCH -> authoritative GET
      expect(requests.map((r) => `${r.method} ${r.path}`)).toEqual([
        `GET /bff/personas/${paperPersonaId}`,
        `PATCH /bff/personas/${paperPersonaId}`,
        `GET /bff/personas/${paperPersonaId}`,
      ]);
      const patchReq = requests[1];
      expect(patchReq.body).toEqual({ risk: "medium" });
      expect(patchReq.headers["Idempotency-Key"]).toMatch(/^idk_/);

      // Authoritative GET state wins over intermediate PATCH response body
      expect(screen.getByTestId("persona-risk-policy-state")).toHaveTextContent("已生效");
      expect(screen.getByTestId("persona-requested-risk")).toHaveTextContent("中風險");
      expect(screen.getByTestId("persona-effective-risk")).toHaveTextContent("中風險");
      expect(screen.getByTestId("persona-risk-policy-version")).toHaveTextContent("2.0");
      expect(screen.getByTestId("persona-risk-approval-id")).toHaveTextContent("apv-risk-profile-medium-v2");
    });

    it("maps pending_approval vs effectiveRisk faithfully on save and reload without claiming unapproved risk is effective", async () => {
      await i18n.changeLanguage("zh-TW");
      const pendingPersona: Persona = {
        ...basePaperPersona,
        risk: "high",
        riskPolicyChange: {
          requestedRisk: "high",
          effectiveRisk: "low",
          status: "pending_approval",
          policyVersion: "1.0",
          approvalId: "apv-risk-profile-550ae83ccfeaafa69ec1",
        },
      };

      vi.mocked(getPersona)
        .mockResolvedValueOnce(basePaperPersona)
        .mockResolvedValueOnce(pendingPersona);
      vi.mocked(patchPersonaRisk).mockResolvedValueOnce(pendingPersona);

      renderPersonaDetail();

      const editButton = await screen.findByTestId("persona-risk-edit-button");
      fireEvent.click(editButton);

      const select = await screen.findByTestId("persona-risk-tier-select");
      fireEvent.change(select, { target: { value: "high" } });
      fireEvent.click(screen.getByTestId("persona-risk-save-button"));

      await waitFor(() => {
        expect(screen.getByTestId("persona-risk-policy-state")).toHaveTextContent("待核准");
      });
      expect(screen.getByTestId("persona-requested-risk")).toHaveTextContent("高風險 (high)");
      expect(screen.getByTestId("persona-effective-risk")).toHaveTextContent("低風險 (low)");
      expect(screen.getByTestId("persona-risk-policy-hint")).toHaveTextContent(
        "新風險等級請求（高風險 (high)）已記錄並等待治理核准；核准前仍維持目前實際生效風險等級（低風險 (low)）。",
      );
    });

    it.each([
      ["zh-TW", "low"],
      ["zh-TW", null],
      ["en-US", "low"],
      ["en-US", null],
    ] as const)("shows pending exposure guards in %s with effectiveRisk=%s", async (language, effectiveRisk) => {
      const previousLanguage = i18n.language;
      await i18n.changeLanguage(language);
      vi.mocked(getPersona).mockResolvedValue({
        ...basePaperPersona,
        risk: "high",
        riskPolicyChange: {
          requestedRisk: "high", effectiveRisk, status: "pending_approval",
          policyVersion: effectiveRisk ? "1.0" : null,
          approvalId: effectiveRisk ? "apv-existing-low" : null,
        },
      });
      const view = renderPersonaDetail();
      try {
        const hint = await screen.findByTestId("persona-risk-policy-hint");
        expect(hint).toBeVisible();
        expect(screen.getByTestId("persona-risk-policy-state")).toHaveTextContent(
          language === "zh-TW" ? "待核准" : "Pending Approval",
        );
        expect(screen.getByTestId("persona-requested-risk")).toHaveTextContent(
          language === "zh-TW" ? "高風險 (high)" : "High (high)",
        );
        expect(screen.getByTestId("persona-effective-risk")).toHaveTextContent(
          effectiveRisk
            ? language === "zh-TW" ? "低風險 (low)" : "Low (low)"
            : language === "zh-TW" ? "尚未生效" : "Not effective",
        );
        const requiredMessages = language === "zh-TW" ? [
          "請求與實際生效等級不同或尚未核准時，暫停加碼及新增曝險",
          "真正減倉或平倉仍可依一般防護規則進行",
          "舊的生效等級不代表已授權新增風險",
        ] : [
          "While requested and effective tiers differ or approval is pending, increases and new exposure are held",
          "genuine reductions or closures may proceed under normal guards",
          "an older effective tier does not authorize new risk",
        ];
        for (const message of requiredMessages) expect(hint).toHaveTextContent(message);
        expect(patchPersonaRisk).not.toHaveBeenCalled();
      } finally {
        view.unmount();
        await i18n.changeLanguage(previousLanguage);
      }
    });

    it("maps pending_approval with null effectiveRisk and failed status on reload faithfully", async () => {
      await i18n.changeLanguage("zh-TW");
      vi.mocked(getPersona).mockResolvedValueOnce({
        ...basePaperPersona,
        risk: "medium",
        riskPolicyChange: {
          requestedRisk: "medium",
          effectiveRisk: null,
          status: "pending_approval",
          policyVersion: null,
          approvalId: null,
        },
      });

      const view = renderPersonaDetail();

      expect(await screen.findByTestId("persona-risk-policy-state")).toHaveTextContent("待核准");
      expect(screen.getByTestId("persona-requested-risk")).toHaveTextContent("中風險 (medium)");
      expect(screen.getByTestId("persona-effective-risk")).toHaveTextContent("尚未生效");
      expect(screen.getByTestId("persona-risk-policy-version")).toHaveTextContent("未綁定");
      expect(screen.getByTestId("persona-risk-approval-id")).toHaveTextContent("尚無核准紀錄");
      expect(screen.getByTestId("persona-risk-policy-hint")).toHaveTextContent(
        "新風險等級請求（中風險 (medium)）已記錄並等待治理核准；目前尚無已驗證生效的風險政策。",
      );
      view.unmount();

      vi.mocked(getPersona).mockResolvedValueOnce({
        ...basePaperPersona,
        risk: "high",
        riskPolicyChange: {
          requestedRisk: "high",
          effectiveRisk: "low",
          status: "failed",
          policyVersion: "1.0",
          approvalId: "apv-risk-profile-550ae83ccfeaafa69ec1",
          reason: "paper_risk_change_binding_readback_failed",
        },
      });

      renderPersonaDetail();
      expect(await screen.findByTestId("persona-risk-policy-state")).toHaveTextContent("變更失敗");
      expect(screen.getByTestId("persona-risk-policy-hint")).toHaveTextContent(
        "paper_risk_change_binding_readback_failed",
      );
    });

    it("surfaces request loss/error on PATCH and post-PATCH GET refetch, and reuses Idempotency-Key on same-tier retry", async () => {
      await i18n.changeLanguage("zh-TW");
      vi.mocked(getPersona).mockResolvedValue(basePaperPersona);
      vi.mocked(patchPersonaRisk)
        .mockRejectedValueOnce(new Error("HTTP 503 Paper risk change unavailable"))
        .mockResolvedValueOnce({
          ...basePaperPersona,
          risk: "medium",
          riskPolicyChange: {
            requestedRisk: "medium",
            effectiveRisk: "low",
            status: "pending_approval",
            policyVersion: "1.0",
            approvalId: "apv-risk-profile-550ae83ccfeaafa69ec1",
          },
        });

      renderPersonaDetail();

      fireEvent.click(await screen.findByTestId("persona-risk-edit-button"));
      fireEvent.change(await screen.findByTestId("persona-risk-tier-select"), {
        target: { value: "medium" },
      });
      fireEvent.click(screen.getByTestId("persona-risk-save-button"));

      const errAlert = await screen.findByTestId("persona-risk-edit-error");
      expect(errAlert).toHaveTextContent("風險等級變更失敗：HTTP 503 Paper risk change unavailable");
      expect(screen.getByTestId("persona-risk-editor")).toBeInTheDocument();

      const firstKey = vi.mocked(patchPersonaRisk).mock.calls[0]?.[2]?.idempotencyKey;
      expect(firstKey).toMatch(/^idk_/);

      // Retry same tier ("medium") -> reuses identical Idempotency-Key; simulate GET refetch failure on second attempt
      vi.mocked(getPersona).mockRejectedValueOnce(new Error("GET readback network timeout"));
      fireEvent.click(screen.getByTestId("persona-risk-save-button"));

      await waitFor(() => {
        expect(screen.getByTestId("persona-risk-edit-error")).toHaveTextContent(
          "風險等級請求已送出，但重新讀取權威生效狀態（GET）失敗：GET readback network timeout",
        );
      });
      const secondKey = vi.mocked(patchPersonaRisk).mock.calls[1]?.[2]?.idempotencyKey;
      expect(secondKey).toBe(firstKey);
      // A PATCH body cannot replace the last verified GET when refetch fails.
      expect(screen.getByTestId("persona-requested-risk")).toHaveTextContent("低風險");
    });

    it("protects against rapid repeat clicks while PATCH/GET save is in flight", async () => {
      await i18n.changeLanguage("zh-TW");
      vi.mocked(getPersona).mockResolvedValue(basePaperPersona);

      let resolvePatch!: (value: Persona) => void;
      vi.mocked(patchPersonaRisk).mockImplementationOnce(
        () =>
          new Promise<Persona>((resolve) => {
            resolvePatch = resolve;
          }),
      );

      renderPersonaDetail();

      fireEvent.click(await screen.findByTestId("persona-risk-edit-button"));
      fireEvent.change(await screen.findByTestId("persona-risk-tier-select"), {
        target: { value: "high" },
      });

      const saveButton = screen.getByTestId("persona-risk-save-button");
      fireEvent.click(saveButton);
      fireEvent.click(saveButton);
      fireEvent.click(saveButton);

      expect(patchPersonaRisk).toHaveBeenCalledTimes(1);
      expect(saveButton).toBeDisabled();

      const updated: Persona = {
        ...basePaperPersona,
        risk: "high",
        riskPolicyChange: {
          requestedRisk: "high",
          effectiveRisk: "high",
          status: "effective",
          policyVersion: "3.0",
          approvalId: "apv-risk-profile-high-v3",
        },
      };
      vi.mocked(getPersona).mockResolvedValue(updated);
      resolvePatch(updated);

      await waitFor(() => {
        expect(screen.getByTestId("persona-effective-risk")).toHaveTextContent("高風險 (high)");
      });
      expect(patchPersonaRisk).toHaveBeenCalledTimes(1);
    });

    it("does not expose unsafe display-only PATCH on older BFF payloads lacking riskPolicyChange or when status is unavailable", async () => {
      await i18n.changeLanguage("zh-TW");
      const legacyPaperPersona: Persona = {
        ...basePaperPersona,
        riskPolicyChange: undefined,
      };
      vi.mocked(getPersona).mockResolvedValueOnce(legacyPaperPersona);

      const view = renderPersonaDetail();

      expect(await screen.findByTestId("persona-risk-policy-status")).toBeInTheDocument();
      expect(screen.getByTestId("persona-risk-policy-state")).toHaveTextContent(
        "未提供生效狀態（舊版回應）",
      );
      expect(screen.getByTestId("persona-risk-policy-hint")).toHaveTextContent(
        "後端未回傳權威風險政策變更狀態（riskPolicyChange），已停用風險等級編輯以避免僅修改顯示標籤。",
      );
      const editButton = screen.getByTestId("persona-risk-edit-button");
      expect(editButton).toBeDisabled();
      fireEvent.click(editButton);
      expect(screen.queryByTestId("persona-risk-editor")).not.toBeInTheDocument();
      expect(patchPersonaRisk).not.toHaveBeenCalled();
      view.unmount();

      // Explicit status="unavailable" from BFF when Capital owner is unreachable
      vi.mocked(getPersona).mockResolvedValueOnce({
        ...basePaperPersona,
        riskPolicyChange: {
          requestedRisk: null,
          effectiveRisk: null,
          status: "unavailable",
          policyVersion: null,
          approvalId: null,
        },
      });

      renderPersonaDetail();
      expect(await screen.findByTestId("persona-risk-policy-state")).toHaveTextContent("暫無資料");
      expect(screen.getByTestId("persona-risk-edit-button")).toBeDisabled();
      expect(screen.queryByTestId("persona-risk-editor")).not.toBeInTheDocument();
    });

    it("enforces read-only access for unprivileged/viewer sessions while still displaying authoritative risk status", async () => {
      await i18n.changeLanguage("zh-TW");
      vi.mocked(getPersona).mockResolvedValue(basePaperPersona);
      const useMeSpy = vi.spyOn(meSession, "useMe").mockReturnValue({
        me: {
          user: { id: "u_viewer", displayName: "Viewer", email: "viewer@pantheon.local" },
          tenant: { id: "t_default", name: "Default", tz: "Asia/Taipei", locale: "zh-TW" },
          roles: ["viewer"],
          capabilities: ["persona.view"],
          env: "dev",
          featureFlags: {},
          serverTime: "2026-11-23T02:00:00Z",
          sessionExpiresAt: "2026-11-23T10:00:00Z",
          permissionsVersion: "v1",
        },
        loading: false,
        error: null,
        refresh: vi.fn(),
      });

      try {
        renderPersonaDetail();

        expect(await screen.findByTestId("persona-risk-policy-status")).toBeInTheDocument();
        expect(screen.getByTestId("persona-risk-policy-state")).toHaveTextContent("已生效");
        expect(screen.getByTestId("persona-risk-readonly-hint")).toHaveTextContent(
          "目前工作階段為唯讀或無操作員權限，僅可檢視風險政策狀態。",
        );
        const editButton = screen.getByTestId("persona-risk-edit-button");
        expect(editButton).toBeDisabled();
        fireEvent.click(editButton);
        expect(screen.queryByTestId("persona-risk-editor")).not.toBeInTheDocument();
        expect(patchPersonaRisk).not.toHaveBeenCalled();
      } finally {
        useMeSpy.mockRestore();
      }
    });
  });
});
