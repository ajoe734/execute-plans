// Management research list over the real BFF envelope shape.
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { I18nextProvider } from "react-i18next";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import i18n from "@/i18n";
import { TooltipProvider } from "@/components/ui/tooltip";
import { liveStatus } from "@/lib/bff-v1/liveStatus";
import { normalizeMeetingAction } from "@/lib/bff-v1/meetings";
import { MeetingResearchTicketsSection } from "./Lists";
import { ResearchList } from "./Lists";

const mocks = vi.hoisted(() => ({ useLiveListV1: vi.fn() }));

vi.mock("@/lib/bff-v1", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/bff-v1")>();
  return { ...actual, useLiveListV1: mocks.useLiveListV1 };
});

const body = (includeNonReal: boolean) => ({
  items: [
    {
      task_id: "rtask-7c1e9a40b2d3",
      id: "rtask-7c1e9a40b2d3",
      name: "rtask-7c1e9a40b2d3",
      name_is_fallback_id: true,
      task_type: "factor_eval",
      display_summary: { symbol: "2330", dataset_ref: "dataset:tw-equity-ohlcv-top50-2024-daily", subject_ref: null },
      status: "completed",
      is_non_real: false,
      run_count: 1,
      latest_run: { run_id: "run-1", status: "completed", adapter: null, dispatch_mode: null },
      created_by: "operator",
      updated_at: "2026-11-20T00:00:00Z",
    },
    ...(includeNonReal
      ? [
          {
            task_id: "rtask-stub-1",
            id: "rtask-stub-1",
            name: "Stub probe",
            status: "completed",
            is_non_real: true,
            run_count: 1,
            latest_run: { run_id: "run-s", status: "completed", adapter: "stub", dispatch_mode: "stub" },
            created_by: "system",
            updated_at: "2026-11-20T00:00:00Z",
          },
        ]
      : []),
  ],
  meta: { hidden_non_real_count: 5 },
});

function renderResearch() {
  return render(
    <I18nextProvider i18n={i18n}>
      <TooltipProvider>
        <MemoryRouter initialEntries={["/management/experiments"]}>
          <Routes>
            <Route path="/management/experiments" element={<ResearchList />} />
          </Routes>
        </MemoryRouter>
      </TooltipProvider>
    </I18nextProvider>,
  );
}

describe("ResearchList (FE-RISK-STRATEGY-RESEARCH-UI-20261120)", () => {
  beforeEach(async () => {
    vi.stubEnv("MODE", "development");
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("VITE_BFF_MODE", "live");
    vi.stubEnv("VITE_BFF_FALLBACK", "strict");
    liveStatus._reset({ mode: "live", effective: "live", baseUrl: "https://bff.example.test" });
    const actual = await vi.importActual<typeof import("@/lib/bff-v1")>("@/lib/bff-v1");
    mocks.useLiveListV1.mockImplementation(actual.useLiveListV1);
    await i18n.changeLanguage("zh-TW");
  });
  afterEach(async () => {
    cleanup();
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    liveStatus._reset();
    await i18n.changeLanguage("en-US");
  });

  it("hides is_non_real rows by default, shows the hidden count and renders readable fallback titles", async () => {
    const urls: string[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input instanceof Request ? input.url : input);
      urls.push(url);
      return new Response(JSON.stringify(body(url.includes("include_non_real=true"))), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    });
    renderResearch();
    const title = await screen.findByTestId("research-row-title");
    expect(title).toHaveTextContent("2330 的因子評估");
    expect(title).not.toHaveTextContent("rtask-7c1e9a40b2d3");
    expect(screen.getByTestId("research-runner-unrecorded")).toHaveTextContent("執行來源未記錄");
    expect(document.body.textContent ?? "").not.toContain("unknown / unknown");
    expect(screen.queryByText("Stub probe")).not.toBeInTheDocument();
    expect(screen.getByTestId("research-toggle-non-real-button")).toHaveTextContent("5");
    expect(urls.some((u) => u.includes("include_non_real=false"))).toBe(true);

    fireEvent.click(screen.getByTestId("research-toggle-non-real-button"));
    expect(await screen.findByText("Stub probe")).toBeInTheDocument();
    expect(urls.some((u) => u.includes("include_non_real=true"))).toBe(true);
  });

  it("switches the existing list to collector checks and resets the research page cursor", async () => {
    const urls: URL[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = new URL(String(input instanceof Request ? input.url : input), "https://bff.example.test");
      urls.push(url);
      const collector = url.searchParams.get("view") === "collector_checks";
      const page = url.searchParams.get("page_token");
      const items = collector ? [{
        id: "collector-weekly",
        task_type: "collector_query_plan",
        name: "Collector query proposal 2026-W47",
        status: "no_change",
        query_plan: { week: "2026-W47", changes: {} },
      }] : [{
        id: page ? "research-next" : "research-first",
        task_type: "rapid_eval",
        name: page ? "Older evaluation" : "rapid eval",
        status: "ready",
      }];
      return new Response(JSON.stringify({ items, page_info: {
        page_size: 1,
        total: collector ? 1 : 2,
        next_page_token: collector || page ? null : "1",
      } }), { headers: { "Content-Type": "application/json" } });
    });
    renderResearch();
    expect(await screen.findByText("快速評估")).toBeInTheDocument();
    expect(screen.getByText("評估對象未記錄")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "查看研究" })).toHaveAttribute("href", "/management/experiments/research-first");
    fireEvent.click(screen.getByTestId("research-page-next"));
    expect(await screen.findByText("Older evaluation")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "資料蒐集檢查" }));
    expect(await screen.findByText("2026-W47 資料蒐集檢查")).toBeInTheDocument();
    expect(screen.getByText("本週無需調整關鍵字")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "查看檢查" })).toHaveAttribute("href", "/management/experiments/collector-weekly");
    expect(urls.some((url) => url.searchParams.get("view") === "collector_checks" && !url.searchParams.has("page_token"))).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "研究評估" }));
    expect(await screen.findByText("快速評估")).toBeInTheDocument();
  });

  describe("open demands, search rows and meeting tickets (FE-RESEARCH-DEMANDS-20261125)", () => {
    const PERSONA_A = "persona-ee7112a829d38b9135ac";
    const DEMAND_A = "rd-975bb89106f1c696a680";
    const demandRow = (over: Record<string, unknown> = {}) => ({
      demand_id: DEMAND_A, persona_id: PERSONA_A, persona_display_name: "Momentum Persona A",
      short_measure: "effective_bets", tried_families: ["momentum"], missing_datasets: [],
      mandate: "meeting_research_demand", created_at: "2026-11-25T05:00:00Z", expires_at: "2026-12-02T05:00:00Z",
      status: "open", evidence_ref: "pool-health:" + PERSONA_A,
      last_template_search_reason: "template_search_unavailable:ValueError:mandate_universe_missing",
      last_discovery_reason: "no_external_match", ...over,
    });
    const searchTask = (code: string | null) => ({
      id: "rtask-tmpl-1", task_id: "rtask-tmpl-1", status: "failed",
      title: "Search registered templates for " + DEMAND_A, name: "Search registered templates for " + DEMAND_A,
      created_by: "persona-pool-cycle", updated_at: "2026-11-25T05:11:00Z", run_count: 2,
      latest_run: { run_id: "r2", status: "failed", adapter: "template_demand_gate", dispatch_mode: "replication_gate" },
      demand: { demand_id: DEMAND_A, persona_id: PERSONA_A, attempt_count: 2, last_reason_code: code, short_measure: "effective_bets", status: "open" },
    });
    const ticket = {
      ticket_id: "rt-20261125-001", title: "Find diversifying template", owner_id: "persona-ee7112a829d38b9135ac",
      owner_display_name: "Momentum Persona A", due_at: "2026-11-30T00:00:00Z", status: "open",
      origin_meeting_id: "mtg-77",
    };
    const mockBff = (opts: { demands?: unknown; surface?: unknown; code?: string | null; tickets?: "ok" | "denied" | "empty" }) => {
      vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
        const url = new URL(String(input instanceof Request ? input.url : input), "https://bff.example.test");
        const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { "Content-Type": "application/json" } });
        if (url.pathname.endsWith("/research/tickets")) {
          if (opts.tickets === "denied") return json({ error: { code: "PERMISSION_DENIED", message: "forbidden" } }, 403);
          return json({ items: opts.tickets === "empty" ? [] : [ticket] });
        }
        return json({
          items: [searchTask(opts.code === undefined ? "template_search_unavailable:ValueError:mandate_universe_missing" : opts.code)],
          open_demands: opts.demands ?? [demandRow()],
          meta: { hidden_non_real_count: 3, surfaces: { research_demands: opts.surface ?? { status: "ok" } } },
        });
      });
    };

    it("lists open demands first with persona, lack, tried, expiry, outcome and links", async () => {
      mockBff({});
      renderResearch();
      const row = await screen.findByTestId("research-demand-row");
      expect(row).toHaveTextContent("Momentum Persona A");
      expect(row).toHaveTextContent("缺少：足夠的獨立押注");
      expect(row).toHaveTextContent("已嘗試：動能");
      expect(row).toHaveTextContent("到期");
      expect(row).toHaveTextContent("已搜尋 2 次");
      expect(screen.getByTestId("research-demand-outcome")).toHaveTextContent("Persona 任務沒有可交易標的範圍");
      expect(within(row).getByRole("link", { name: "Persona 頁面" })).toHaveAttribute("href", "/management/personas/" + PERSONA_A);
      expect(within(row).getByRole("link", { name: "搜尋任務" })).toHaveAttribute("href", "/management/experiments/rtask-tmpl-1");
      expect(screen.getByTestId("research-demands").compareDocumentPosition(screen.getByTestId("research-toggle-non-real-button")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    });

    it("titles the search row by persona and lacking measure and shows attempts and the plain failure reason", async () => {
      mockBff({});
      renderResearch();
      const title = await screen.findByTestId("research-row-title");
      expect(title).toHaveTextContent("為 Momentum Persona A 搜尋範本 · 缺少足夠的獨立押注");
      expect(title).not.toHaveTextContent("rd-975bb");
      const outcome = screen.getByTestId("research-search-outcome");
      expect(outcome).toHaveTextContent("已搜尋 2 次");
      expect(outcome).toHaveTextContent("Persona 任務沒有可交易標的範圍");
      expect(screen.getByTestId("research-toggle-non-real-button")).toHaveTextContent("3");
    });

    it("renders the English reason and shows the raw code only for an unknown reason", async () => {
      await i18n.changeLanguage("en-US");
      mockBff({ code: "template_search_unavailable:RuntimeError:boom" });
      renderResearch();
      const outcome = await screen.findByTestId("research-search-outcome");
      expect(outcome).toHaveTextContent("The template search service failed.");
      expect(screen.getByTestId("research-reason-raw")).toHaveTextContent("template_search_unavailable:RuntimeError:boom");
      cleanup();
      mockBff({ code: "weird_new_code" });
      renderResearch();
      expect(await screen.findByText("Failure reason not recognised")).toBeInTheDocument();
      expect(screen.getByTestId("research-reason-raw")).toHaveTextContent("weird_new_code");
    });

    it("shows unavailable, not zero, when the demand owner is unavailable", async () => {
      mockBff({ demands: [], surface: { status: "unavailable", reason: "owner_read_failed:RuntimeError" } });
      renderResearch();
      expect(await screen.findByTestId("research-demands-unavailable")).toHaveTextContent("不代表沒有需求");
      expect(screen.queryByTestId("research-demands-empty")).not.toBeInTheDocument();
    });

    it("shows an explicit empty state when the owner answered with no open demands", async () => {
      mockBff({ demands: [] });
      renderResearch();
      expect(await screen.findByTestId("research-demands-empty")).toBeInTheDocument();
    });

    it("hides the demand section when the BFF does not return the field", async () => {
      vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
        const url = String(input instanceof Request ? input.url : input);
        return new Response(JSON.stringify(url.includes("/research/tickets") ? { items: [] } : body(false)), { headers: { "Content-Type": "application/json" } });
      });
      renderResearch();
      expect(await screen.findByTestId("research-row-title")).toBeInTheDocument();
      expect(screen.queryByTestId("research-demands")).not.toBeInTheDocument();
    });

    it("lists meeting research tickets with owner, due, state and meeting link", async () => {
      mockBff({ tickets: "ok" });
      renderResearch();
      const row = await screen.findByTestId("research-ticket-row");
      expect(row).toHaveTextContent("Find diversifying template");
      expect(row).toHaveTextContent("負責人：Momentum Persona A");
      expect(within(row).getByRole("link", { name: "開啟會議" })).toHaveAttribute("href", "/management/meetings/mtg-77?action=rt-20261125-001");
    });

    it("shows a denied state, not an empty list, when tickets are forbidden", async () => {
      mockBff({ tickets: "denied" });
      renderResearch();
      expect(await screen.findByTestId("research-tickets-denied")).toHaveTextContent("沒有檢視會議研究工單的權限");
      expect(screen.queryByTestId("research-tickets-empty")).not.toBeInTheDocument();
    });

    it("shows empty only when the ticket read succeeded with no rows", async () => {
      mockBff({ tickets: "empty" });
      renderResearch();
      expect(await screen.findByTestId("research-tickets-empty")).toBeInTheDocument();
    });
  });

  describe("meeting research ticket readability (FE-RESEARCH-MEETING-TICKET-READABILITY-20261203)", () => {
    const CHENGCHUAN_ID = "persona-6507750312870d03a241";
    const CHENGCHUAN_NAME = "澄川｜2317 台股 Paper 學習 R2";
    const HENGYUE_ID = "persona-ee7112a829d38b9135ac";
    const HENGYUE_NAME = "衡岳｜0050 台股 Paper 學習 R2";
    const QINGHE_ID = "persona-2448c7053e33ea48da47";
    const QINGHE_NAME = "青禾｜2330 台股 Paper 學習 R3";
    const ORIGINAL_TICKET_ID = "rt-action-ac71eba28b4007b1941a4c4adceab910";
    const ORIGINAL_DELIVERABLE =
      "One read-only research_note for artifact-persona-paper-039ad01f8bcd2b4aa466 covering the baseline lookup, pool version 6 health, and availability of evaluation matched to the registered strategy. Make no state changes.";
    const ORIGINAL_CRITERION =
      "Record the exact baseline key and digest, as-of telemetry and registry record references, and replay result.";

    function LocationProbe() {
      const loc = useLocation();
      return <output data-testid="navigated-location">{loc.pathname}{loc.search}</output>;
    }

    function renderResearchWithMeetingRoute() {
      return render(
        <I18nextProvider i18n={i18n}>
          <TooltipProvider>
            <MemoryRouter initialEntries={["/management/experiments"]}>
              <Routes>
                <Route path="/management/experiments" element={<ResearchList />} />
                <Route path="/management/meetings/:id" element={<LocationProbe />} />
              </Routes>
            </MemoryRouter>
          </TooltipProvider>
        </I18nextProvider>,
      );
    }

    const recordedTickets = [
      {
        ticket_id: ORIGINAL_TICKET_ID,
        action_id: ORIGINAL_TICKET_ID,
        title: ORIGINAL_DELIVERABLE,
        status: "open",
        action_state: "submitted",
        owner: CHENGCHUAN_ID,
        assignee: CHENGCHUAN_ID,
        assignee_kind: "persona",
        required_actor: "consultation-svc",
        revision: 1,
        evidence_refs: [
          {
            kind: "research_note",
            artifact_id: "note-action-e9828a0f33fb33dedea2861719268a51",
            checksum: "51a4d79cca63ab2c6a69d40ec3c10c3f691728d6249413f2e4724ebe947c6571",
          },
        ],
        meeting_action: {
          meeting_id: "mtg-e585f6a827ede4d4",
          meeting_type: "MT-2",
          source_action_id: "mtg-e585f6a827ede4d4-baseline-health-note",
          assignee_kind: "persona",
          deliverable: ORIGINAL_DELIVERABLE,
          acceptance_criterion: ORIGINAL_CRITERION,
          next_review: `Next MT-2 optimisation review for ${CHENGCHUAN_ID}`,
        },
      },
      {
        ticket_id: "rt-action-16f4b51de06f6629684a6ab4402dbc5a",
        action_id: "rt-action-16f4b51de06f6629684a6ab4402dbc5a",
        title: "research_note",
        status: "closed",
        action_state: "accepted",
        owner: HENGYUE_ID,
        assignee: HENGYUE_ID,
        assignee_kind: "persona",
        required_actor: null,
        revision: 4,
        evidence_refs: [{ kind: "research_note", artifact_id: "note-action-accepted-1" }],
        meeting_action: {
          meeting_id: "mtg-34ee6bcfe9cf8d22",
          meeting_type: "MT-1",
          source_action_id: "mtg-34ee6bcfe9cf8d22:paper-health-research-note",
          assignee_kind: "persona",
          deliverable: "research_note",
          acceptance_criterion: "Verify weekly pool health metrics.",
          next_review: `2026-W49 MT-1 pool evolution review for ${HENGYUE_ID}`,
        },
      },
      {
        ticket_id: "rt-action-c8c0934c075a98f5d94f4bf7f44faacd",
        action_id: "rt-action-c8c0934c075a98f5d94f4bf7f44faacd",
        title: `Research note reproducing the pool-health inputs for ${QINGHE_ID} pool version 12`,
        status: "open",
        action_state: "submitted",
        owner: QINGHE_ID,
        assignee: QINGHE_ID,
        assignee_kind: "persona",
        required_actor: "consultation-svc",
        revision: 1,
        evidence_refs: [{ kind: "research_note", artifact_id: "note-action-qinghe-1" }],
        meeting_action: {
          meeting_id: "mtg-894de5599dc492ca",
          meeting_type: "MT-2",
          source_action_id: "mt2-894de5599dc492ca-research-pool-health",
          assignee_kind: "persona",
          deliverable: `Research note reproducing the pool-health inputs for ${QINGHE_ID} pool version 12`,
          acceptance_criterion: "Reconcile member virtual book baseline.",
          next_review: `next MT-2 optimisation review for ${QINGHE_ID}`,
        },
      },
      {
        ticket_id: "rt-action-freeform-001",
        action_id: "rt-action-freeform-001",
        title: "Verify broker settlement holiday calendar",
        status: "open",
        action_state: "returned",
        owner: CHENGCHUAN_ID,
        assignee: CHENGCHUAN_ID,
        assignee_kind: "persona",
        required_actor: CHENGCHUAN_ID,
        review_reason: "Include clearing cutoff timezone proof.",
        revision: 2,
        evidence_refs: [],
        meeting_action: {
          meeting_id: "mtg-freeform-99",
          meeting_type: "MT-1",
          source_action_id: "mtg-freeform-99-holiday-check",
          assignee_kind: "persona",
          deliverable: "Confirm holiday cut-off schedule with clearing ops",
          acceptance_criterion: "Attach exchange notice link.",
          due_at: "2026-12-10T08:00:00Z",
          next_review: `Next MT-1 pool evolution review for ${CHENGCHUAN_ID}`,
        },
      },
    ];

    it.each(["zh-TW", "en-US"] as const)(
      "renders concise localized work labels, permitted Persona names, next review vs due date, read-back states, intact links and collapsed verbatim disclosure in %s without per-ticket fan-out",
      async (locale) => {
        await i18n.changeLanguage(locale);
        const requestedPaths: string[] = [];
        vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
          const url = new URL(String(input instanceof Request ? input.url : input), "https://bff.example.test");
          requestedPaths.push(url.pathname);
          const json = (payload: unknown, status = 200) =>
            new Response(JSON.stringify(payload), { status, headers: { "Content-Type": "application/json" } });
          if (url.pathname.endsWith("/research/tickets")) {
            return json({ data: recordedTickets });
          }
          if (url.pathname.endsWith("/personas")) {
            return json({
              items: [
                { id: CHENGCHUAN_ID, name: CHENGCHUAN_NAME },
                { id: HENGYUE_ID, name: HENGYUE_NAME },
                { id: QINGHE_ID, name: QINGHE_NAME },
              ],
            });
          }
          return json({
            items: [],
            open_demands: [
              {
                demand_id: "rd-chengchuan",
                persona_id: CHENGCHUAN_ID,
                persona_display_name: CHENGCHUAN_NAME,
                short_measure: "effective_bets",
                tried_families: ["momentum"],
                missing_datasets: [],
                status: "open",
              },
            ],
            meta: { hidden_non_real_count: 11, surfaces: { research_demands: { status: "ok" } } },
          });
        });

        renderResearchWithMeetingRoute();

        const rows = await screen.findAllByTestId("research-ticket-row");
        expect(rows).toHaveLength(4);

        // Wait for permitted personas resolution (Qinghe is not in open_demands)
        await vi.waitFor(() => {
          expect(rows[2]).toHaveTextContent(QINGHE_NAME);
        });

        // Bounded network: exactly one /personas read, zero per-ticket or per-meeting fan-out
        expect(requestedPaths.filter((p) => p.endsWith("/personas"))).toHaveLength(1);
        expect(requestedPaths.some((p) => /\/research\/tickets\/.+/.test(p))).toBe(false);
        expect(requestedPaths.some((p) => p.includes("/meetings/"))).toBe(false);

        const isZh = locale === "zh-TW";
        const noteLabel = isZh ? "研究筆記" : "Research note";
        const genericLabel = isZh ? "會議研究工作" : "Meeting research work";

        // 1. Original 11/24 Chengchuan ticket (free-text research_note, submitted, missing due -> next_review)
        const chengRow = rows[0];
        expect(within(chengRow).getByTestId("research-ticket-primary-label")).toHaveTextContent(noteLabel);
        expect(within(chengRow).getByTestId("research-ticket-primary-label").textContent).not.toContain("artifact-persona-paper");
        expect(within(chengRow).getByTestId("research-ticket-state")).toHaveTextContent(
          isZh ? "已提交，尚未驗收" : "Submitted, not yet accepted",
        );
        expect(within(chengRow).getByTestId("research-ticket-owner")).toHaveTextContent(CHENGCHUAN_NAME);
        expect(within(chengRow).getByTestId("research-ticket-owner").textContent).not.toContain(CHENGCHUAN_ID);
        expect(within(chengRow).getByTestId("research-ticket-when")).toHaveTextContent(
          isZh ? "下次檢視：" : "Next review:",
        );
        expect(within(chengRow).getByTestId("research-ticket-when")).toHaveTextContent(CHENGCHUAN_NAME);
        expect(within(chengRow).getByTestId("research-ticket-when").textContent).not.toContain(
          isZh ? "期限未記錄" : "Due date not recorded",
        );
        expect(within(chengRow).getByTestId("research-ticket-next")).toHaveTextContent(
          isZh ? "等待下次會議審查驗收" : "awaiting review at the next meeting",
        );
        expect(within(chengRow).getByTestId("research-ticket-next").textContent).not.toContain("consultation-svc");

        // Disclosure is collapsed by default and preserves complete authored detail + criterion + identifiers verbatim
        const chengDetails = within(chengRow).getByTestId("research-ticket-details") as HTMLDetailsElement;
        expect(chengDetails.open).toBe(false);
        fireEvent.click(chengDetails.querySelector("summary")!);
        expect(within(chengDetails).getByTestId("research-ticket-authored-deliverable")).toHaveTextContent(ORIGINAL_DELIVERABLE);
        expect(within(chengDetails).getByTestId("research-ticket-criterion")).toHaveTextContent(ORIGINAL_CRITERION);
        const chengTech = within(chengDetails).getByTestId("research-ticket-technical");
        expect(chengTech).toHaveTextContent(ORIGINAL_TICKET_ID);
        expect(chengTech).toHaveTextContent("mtg-e585f6a827ede4d4");
        expect(chengTech).toHaveTextContent("note-action-e9828a0f33fb33dedea2861719268a51");

        // 2. Enum-only accepted ticket with weekly scheduled review
        const enumRow = rows[1];
        expect(within(enumRow).getByTestId("research-ticket-primary-label")).toHaveTextContent(noteLabel);
        expect(within(enumRow).getByTestId("research-ticket-primary-label").textContent).not.toContain("research_note");
        expect(within(enumRow).getByTestId("research-ticket-state")).toHaveTextContent(isZh ? "已驗收" : "Accepted");
        expect(within(enumRow).getByTestId("research-ticket-owner")).toHaveTextContent(HENGYUE_NAME);
        expect(within(enumRow).getByTestId("research-ticket-when")).toHaveTextContent("2026-W49");
        expect(within(enumRow).getByTestId("research-ticket-when")).toHaveTextContent(HENGYUE_NAME);
        expect(within(enumRow).getByTestId("research-ticket-next")).toHaveTextContent(
          isZh ? "已驗收，無待辦後續" : "Accepted; no further action needed",
        );

        // 3. Lowercase "next MT-2" ticket owned by Qinghe (resolved via permitted /personas list)
        const qingheRow = rows[2];
        expect(within(qingheRow).getByTestId("research-ticket-primary-label")).toHaveTextContent(noteLabel);
        expect(within(qingheRow).getByTestId("research-ticket-owner")).toHaveTextContent(QINGHE_NAME);
        expect(within(qingheRow).getByTestId("research-ticket-when")).toHaveTextContent(QINGHE_NAME);
        expect(within(qingheRow).getByTestId("research-ticket-when")).toHaveTextContent(
          isZh ? "優化會議" : "Optimisation Review",
        );

        // 4. Free-form work without recognized kind, returned state, and due_at preferred over next_review
        const freeformRow = rows[3];
        expect(within(freeformRow).getByTestId("research-ticket-primary-label")).toHaveTextContent(genericLabel);
        expect(within(freeformRow).getByTestId("research-ticket-state")).toHaveTextContent(
          isZh ? "退回修正" : "Returned for correction",
        );
        expect(within(freeformRow).getByTestId("research-ticket-when")).toHaveTextContent(isZh ? "前完成" : "Due ");
        expect(within(freeformRow).getByTestId("research-ticket-when").textContent).not.toContain(
          isZh ? "下次檢視：" : "Next review:",
        );
        expect(within(freeformRow).getByTestId("research-ticket-next")).toHaveTextContent(CHENGCHUAN_NAME);
        const freeformDetails = within(freeformRow).getByTestId("research-ticket-details");
        expect(within(freeformDetails).getByTestId("research-ticket-authored-title")).toHaveTextContent(
          "Verify broker settlement holiday calendar",
        );
        expect(within(freeformDetails).getByTestId("research-ticket-authored-deliverable")).toHaveTextContent(
          "Confirm holiday cut-off schedule with clearing ops",
        );
        expect(within(freeformDetails).getByTestId("research-ticket-review-reason")).toHaveTextContent(
          "Include clearing cutoff timezone proof.",
        );

        // Clicking the original meeting link navigates to the exact original action route
        const originalLink = within(chengRow).getByRole("link", { name: isZh ? "開啟會議" : "Open meeting" });
        expect(originalLink).toHaveAttribute(
          "href",
          `/management/meetings/mtg-e585f6a827ede4d4?action=${ORIGINAL_TICKET_ID}`,
        );
        fireEvent.click(originalLink);
        expect(await screen.findByTestId("navigated-location")).toHaveTextContent(
          `/management/meetings/mtg-e585f6a827ede4d4?action=${ORIGINAL_TICKET_ID}`,
        );
      },
    );

    it.each(["zh-TW", "en-US"] as const)(
      "handles unknown/name-unavailable, anonymous/redacted, human, and missing owners cleanly without revealing redacted identities in %s",
      async (locale) => {
        await i18n.changeLanguage(locale);
        vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
          const url = new URL(String(input instanceof Request ? input.url : input), "https://bff.example.test");
          const json = (payload: unknown, status = 200) =>
            new Response(JSON.stringify(payload), { status, headers: { "Content-Type": "application/json" } });
          if (url.pathname.endsWith("/personas")) {
            return json({ error: { code: "PERMISSION_DENIED", message: "forbidden" } }, 403);
          }
          if (url.pathname.endsWith("/research/tickets")) {
            return json({
              data: [
                {
                  ticket_id: "rt-owner-unavailable",
                  action_state: "open",
                  owner: "persona-unlisted-999",
                  assignee_kind: "persona",
                  required_actor: "persona-unlisted-999",
                  meeting_action: {
                    meeting_id: "mtg-1",
                    deliverable: "research_note",
                    next_review: "Next MT-1 pool evolution review for persona-unlisted-999",
                  },
                },
                {
                  ticket_id: "rt-owner-anonymous-seat",
                  action_state: "submitted",
                  owner_id: null,
                  owner_label: "#1",
                  assignee_kind: "persona",
                  meeting_action: {
                    meeting_id: "mtg-2",
                    deliverable: "research_artifact",
                    next_review: "Next MT-2 optimisation review for #1",
                  },
                },
                {
                  ticket_id: "rt-owner-redacted-defense",
                  action_state: "open",
                  owner_id: CHENGCHUAN_ID,
                  owner_label: "#?",
                  assignee_kind: "persona",
                  required_actor: CHENGCHUAN_ID,
                  meeting_action: {
                    meeting_id: "mtg-3",
                    deliverable: "research_note",
                    next_review: `Next MT-2 optimisation review for ${CHENGCHUAN_ID}`,
                  },
                },
                {
                  ticket_id: "rt-owner-redacted-scheduled-alt-persona",
                  action_state: "submitted",
                  owner_id: CHENGCHUAN_ID,
                  owner_label: "#?",
                  assignee_kind: "persona",
                  required_actor: HENGYUE_ID,
                  required_actor_label: HENGYUE_NAME,
                  meeting_action: {
                    meeting_id: "mtg-3b",
                    deliverable: "research_note",
                    next_review: `2026-W49 MT-1 pool evolution review for ${CHENGCHUAN_ID}`,
                  },
                },
                {
                  ticket_id: "rt-owner-redacted-seat-alt-seat",
                  action_state: "submitted",
                  owner_id: CHENGCHUAN_ID,
                  owner_label: "#1",
                  assignee_kind: "persona",
                  required_actor: HENGYUE_ID,
                  required_actor_label: "#2",
                  meeting_action: {
                    meeting_id: "mtg-3c",
                    deliverable: "research_note",
                    next_review: `2026-W49 MT-2 optimisation review for ${CHENGCHUAN_ID}`,
                  },
                },
                {
                  ticket_id: "rt-owner-redacted-alt-human",
                  action_state: "waiting_for_input",
                  owner_id: CHENGCHUAN_ID,
                  owner_label: "#?",
                  assignee_kind: "persona",
                  required_actor: "human-alice",
                  required_actor_label: "Alice Chen",
                  meeting_action: {
                    meeting_id: "mtg-3d",
                    deliverable: "Provide broker statement",
                    next_review: `Next MT-1 pool evolution review for ${CHENGCHUAN_ID} after the 2026-W48 review.`,
                  },
                },
                {
                  ticket_id: "rt-owner-human-named",
                  action_state: "waiting_for_input",
                  owner_id: "human-alice",
                  owner_display_name: "Alice Chen",
                  assignee_kind: "human",
                  required_actor: "human-alice",
                  required_actor_label: "Alice Chen",
                  meeting_action: {
                    meeting_id: "mtg-4",
                    deliverable: "Provide broker statement",
                  },
                },
                {
                  ticket_id: "rt-owner-human-generic",
                  action_state: "open",
                  owner_id: "human",
                  assignee_kind: "human",
                  meeting_action: {
                    meeting_id: "mtg-5",
                    deliverable: "Manual desk sign-off",
                  },
                },
                {
                  ticket_id: "rt-owner-missing",
                  action_state: "open",
                  meeting_action: {
                    meeting_id: "mtg-6",
                    deliverable: "research_note",
                  },
                },
              ],
            });
          }
          return json({
            items: [],
            open_demands: [
              {
                demand_id: "rd-chengchuan",
                persona_id: CHENGCHUAN_ID,
                persona_display_name: CHENGCHUAN_NAME,
                short_measure: "effective_bets",
                tried_families: [],
                missing_datasets: [],
                status: "open",
              },
              {
                demand_id: "rd-hengyue",
                persona_id: HENGYUE_ID,
                persona_display_name: HENGYUE_NAME,
                short_measure: "effective_bets",
                tried_families: [],
                missing_datasets: [],
                status: "open",
              },
            ],
            meta: { hidden_non_real_count: 0, surfaces: { research_demands: { status: "ok" } } },
          });
        });

        renderResearch();
        const rows = await screen.findAllByTestId("research-ticket-row");
        expect(rows).toHaveLength(9);

        const isZh = locale === "zh-TW";
        const expandRow = (row: HTMLElement) => {
          const details = within(row).getByTestId("research-ticket-details") as HTMLDetailsElement;
          if (!details.open) fireEvent.click(details.querySelector("summary")!);
          return details;
        };

        // 1. Persona name unavailable (when /personas is denied 403): primary hides raw ID; original detail link & non-identity IDs stay intact
        expect(within(rows[0]).getByTestId("research-ticket-owner")).toHaveTextContent(
          isZh ? "Persona（名稱無法取得）" : "Persona (name unavailable)",
        );
        expect(within(rows[0]).getByTestId("research-ticket-owner").textContent).not.toContain("persona-unlisted-999");
        expandRow(rows[0]);
        expect(within(rows[0]).getByTestId("research-ticket-technical")).toHaveTextContent("rt-owner-unavailable");
        expect(within(rows[0]).getByRole("link", { name: isZh ? "開啟會議" : "Open meeting" })).toHaveAttribute(
          "href",
          "/management/meetings/mtg-1?action=rt-owner-unavailable",
        );

        // 2. Anonymous seat #1 with research_artifact primary label
        expect(within(rows[1]).getByTestId("research-ticket-primary-label")).toHaveTextContent(
          isZh ? "研究產物" : "Research artifact",
        );
        expect(within(rows[1]).getByTestId("research-ticket-owner")).toHaveTextContent(
          isZh ? "匿名參與者（#1）" : "Anonymous participant (#1)",
        );
        expect(within(rows[1]).getByTestId("research-ticket-when")).toHaveTextContent("#1");
        expandRow(rows[1]);
        expect(rows[1].textContent).not.toMatch(/persona-/i);

        // 3. Redacted defense (relative next_review with raw owner ID): entire row including expanded details must never expose CHENGCHUAN_ID or CHENGCHUAN_NAME
        expect(within(rows[2]).getByTestId("research-ticket-owner")).toHaveTextContent(
          isZh ? "匿名參與者" : "Anonymous participant",
        );
        expect(within(rows[2]).getByTestId("research-ticket-when")).toHaveTextContent(
          isZh ? "匿名參與者" : "Anonymous participant",
        );
        expect(within(rows[2]).getByTestId("research-ticket-next")).toHaveTextContent(
          isZh ? "匿名參與者" : "Anonymous participant",
        );
        expandRow(rows[2]);
        expect(rows[2].textContent).not.toContain(CHENGCHUAN_NAME);
        expect(rows[2].textContent).not.toContain(CHENGCHUAN_ID);
        expect(rows[2].textContent).not.toMatch(/persona-/i);

        // 4. Redacted defense (scheduled YYYY-Www next_review with raw owner ID + alternate persona required_actor)
        expect(within(rows[3]).getByTestId("research-ticket-owner")).toHaveTextContent(
          isZh ? "匿名參與者" : "Anonymous participant",
        );
        expect(within(rows[3]).getByTestId("research-ticket-when")).toHaveTextContent("2026-W49");
        expect(within(rows[3]).getByTestId("research-ticket-when")).toHaveTextContent(
          isZh ? "匿名參與者" : "Anonymous participant",
        );
        expect(within(rows[3]).getByTestId("research-ticket-next")).toHaveTextContent(
          isZh ? "等待 匿名參與者 審查驗收" : "awaiting review by Anonymous participant",
        );
        expandRow(rows[3]);
        expect(rows[3].textContent).not.toContain(CHENGCHUAN_NAME);
        expect(rows[3].textContent).not.toContain(CHENGCHUAN_ID);
        expect(rows[3].textContent).not.toContain(HENGYUE_NAME);
        expect(rows[3].textContent).not.toContain(HENGYUE_ID);
        expect(rows[3].textContent).not.toMatch(/persona-/i);

        // 5. Anonymous seat #1 with alternate seat #2 required_actor and scheduled next_review
        expect(within(rows[4]).getByTestId("research-ticket-owner")).toHaveTextContent(
          isZh ? "匿名參與者（#1）" : "Anonymous participant (#1)",
        );
        expect(within(rows[4]).getByTestId("research-ticket-when")).toHaveTextContent("2026-W49");
        expect(within(rows[4]).getByTestId("research-ticket-when")).toHaveTextContent("#1");
        expect(within(rows[4]).getByTestId("research-ticket-next")).toHaveTextContent(
          isZh ? "匿名參與者（#2）" : "Anonymous participant (#2)",
        );
        expandRow(rows[4]);
        expect(rows[4].textContent).not.toContain(CHENGCHUAN_NAME);
        expect(rows[4].textContent).not.toContain(CHENGCHUAN_ID);
        expect(rows[4].textContent).not.toContain(HENGYUE_NAME);
        expect(rows[4].textContent).not.toContain(HENGYUE_ID);
        expect(rows[4].textContent).not.toMatch(/persona-/i);

        // 6. Anonymous owner with alternate human required_actor and suffixed relative next_review
        expect(within(rows[5]).getByTestId("research-ticket-owner")).toHaveTextContent(
          isZh ? "匿名參與者" : "Anonymous participant",
        );
        expect(within(rows[5]).getByTestId("research-ticket-next")).toHaveTextContent("Alice Chen");
        expandRow(rows[5]);
        expect(rows[5].textContent).not.toContain(CHENGCHUAN_NAME);
        expect(rows[5].textContent).not.toContain(CHENGCHUAN_ID);
        expect(rows[5].textContent).not.toMatch(/persona-/i);

        // 7. Named human owner + waiting_for_input
        expect(within(rows[6]).getByTestId("research-ticket-owner")).toHaveTextContent(
          isZh ? "Alice Chen（人類執行）" : "Alice Chen (Human execution)",
        );
        expect(within(rows[6]).getByTestId("research-ticket-next")).toHaveTextContent("Alice Chen");

        // 8. Generic human owner
        expect(within(rows[7]).getByTestId("research-ticket-owner")).toHaveTextContent(
          isZh ? "人類負責人" : "Human owner",
        );

        // 9. Missing owner and missing timing
        expect(within(rows[8]).getByTestId("research-ticket-owner")).toHaveTextContent(
          isZh ? "負責人未記錄" : "Owner not recorded",
        );
        expect(within(rows[8]).getByTestId("research-ticket-when")).toHaveTextContent(
          isZh ? "期限未記錄" : "Due date not recorded",
        );
      },
    );

    it("shows an unavailable state (not empty) when the ticket owner errors and never calls /personas", async () => {
      const requestedPaths: string[] = [];
      vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
        const url = new URL(String(input instanceof Request ? input.url : input), "https://bff.example.test");
        requestedPaths.push(url.pathname);
        if (url.pathname.endsWith("/research/tickets")) {
          return new Response(JSON.stringify({ error: { code: "BACKEND_UNAVAILABLE", message: "owner down" } }), {
            status: 503,
            headers: { "Content-Type": "application/json" },
          });
        }
        return new Response(JSON.stringify(body(false)), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      });

      renderResearch();
      expect(await screen.findByTestId("research-tickets-unavailable")).toHaveTextContent("目前無法取得會議研究工單");
      expect(screen.queryByTestId("research-tickets-empty")).not.toBeInTheDocument();
      expect(requestedPaths.some((p) => p.endsWith("/personas"))).toBe(false);
    });

    it("never fetches /personas when only anonymous tickets or controller actors exist and keeps anonymous details redacted", async () => {
      const requestedPaths: string[] = [];
      vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
        const url = new URL(String(input instanceof Request ? input.url : input), "https://bff.example.test");
        requestedPaths.push(url.pathname);
        if (url.pathname.endsWith("/research/tickets")) {
          return new Response(
            JSON.stringify({
              data: [
                {
                  ticket_id: "rt-anon-controller",
                  action_state: "submitted",
                  owner_id: CHENGCHUAN_ID,
                  owner_label: "#?",
                  assignee_kind: "persona",
                  required_actor: "persona-pool-cycle",
                  meeting_action: {
                    meeting_id: "mtg-anon-ctrl",
                    deliverable: "research_note",
                    next_review: `2026-W50 MT-2 optimisation review for ${CHENGCHUAN_ID}`,
                  },
                },
              ],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        return new Response(JSON.stringify(body(false)), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      });

      renderResearch();
      const row = await screen.findByTestId("research-ticket-row");
      expect(within(row).getByTestId("research-ticket-next")).toHaveTextContent("等待下次會議審查驗收");
      const details = within(row).getByTestId("research-ticket-details") as HTMLDetailsElement;
      fireEvent.click(details.querySelector("summary")!);
      expect(row.textContent).not.toContain(CHENGCHUAN_ID);
      expect(within(row).getByTestId("research-ticket-technical")).toHaveTextContent("rt-anon-controller");
      expect(within(row).getByTestId("research-ticket-technical")).toHaveTextContent("mtg-anon-ctrl");
      expect(requestedPaths.some((p) => p.endsWith("/personas"))).toBe(false);
    });

    it.each(["zh-TW", "en-US"] as const)(
      "derives primary labels from structured deliverable then submitted evidence kind without guessing from free prose in %s",
      async (locale) => {
        await i18n.changeLanguage(locale);
        vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
          const url = new URL(String(input instanceof Request ? input.url : input), "https://bff.example.test");
          const json = (payload: unknown, status = 200) =>
            new Response(JSON.stringify(payload), { status, headers: { "Content-Type": "application/json" } });
          if (url.pathname.endsWith("/research/tickets")) {
            return json({
              data: [
                {
                  ticket_id: "rt-counter-ref-note-only",
                  action_id: "rt-counter-ref-note-only",
                  title: "Prepare a dataset. Do not submit a research note.",
                  action_state: "open",
                  owner: CHENGCHUAN_ID,
                  assignee_kind: "persona",
                  evidence_refs: [],
                  meeting_action: {
                    meeting_id: "mtg-counter-1",
                    deliverable: "Prepare a dataset. Do not submit a research note.",
                    next_review: `Next MT-1 pool evolution review for ${CHENGCHUAN_ID}.`,
                  },
                },
                {
                  ticket_id: "rt-counter-submitted-artifact",
                  action_id: "rt-counter-submitted-artifact",
                  title: "Produce refreshed artifact referencing the older research note note-prev-99.",
                  action_state: "submitted",
                  owner: CHENGCHUAN_ID,
                  assignee_kind: "persona",
                  required_actor: "consultation-svc",
                  evidence_refs: [
                    { kind: "research_artifact", artifact_id: "artifact-refreshed-20261203" },
                  ],
                  meeting_action: {
                    meeting_id: "mtg-counter-2",
                    deliverable: "Produce refreshed artifact referencing the older research note note-prev-99.",
                    next_review: `Next MT-2 optimisation review for ${CHENGCHUAN_ID}`,
                  },
                },
                {
                  ticket_id: "rt-counter-note-diag-prose",
                  action_id: "rt-counter-note-diag-prose",
                  title: "Diagnose pool version 6 baseline lookup and high-water history gaps.",
                  action_state: "submitted",
                  owner: CHENGCHUAN_ID,
                  assignee_kind: "persona",
                  required_actor: "consultation-svc",
                  evidence_refs: [
                    { kind: "research_note", artifact_id: "note-diag-v6-20261203" },
                  ],
                  meeting_action: {
                    meeting_id: "mtg-counter-3",
                    deliverable: "Diagnose pool version 6 baseline lookup and high-water history gaps.",
                    next_review: `Next MT-2 optimisation review for ${CHENGCHUAN_ID}`,
                  },
                },
                {
                  ticket_id: "rt-structured-beats-evidence",
                  action_id: "rt-structured-beats-evidence",
                  title: "research_artifact",
                  action_state: "submitted",
                  owner: CHENGCHUAN_ID,
                  assignee_kind: "persona",
                  required_actor: "consultation-svc",
                  evidence_refs: [
                    { kind: "research_note", artifact_id: "note-supporting-only" },
                  ],
                  meeting_action: {
                    meeting_id: "mtg-counter-4",
                    deliverable: "research_artifact",
                    next_review: `Next MT-1 pool evolution review for ${CHENGCHUAN_ID}.`,
                  },
                },
                {
                  ticket_id: "rt-action-2bebc64659c5aa1913b5e06bea047e92",
                  action_id: "rt-action-2bebc64659c5aa1913b5e06bea047e92",
                  title: "Read-only research note that reproduces the baseline linkage and digest for artifact-persona-paper-039ad01f8bcd2b4aa466",
                  action_state: "open",
                  owner: CHENGCHUAN_ID,
                  assignee_kind: "persona",
                  required_actor: CHENGCHUAN_ID,
                  evidence_refs: [],
                  meeting_action: {
                    meeting_id: "mtg-59471efd53feb455",
                    deliverable: "Read-only research note that reproduces the baseline linkage and digest for artifact-persona-paper-039ad01f8bcd2b4aa466",
                    next_review: `Next MT-1 pool evolution review for ${CHENGCHUAN_ID}.`,
                  },
                },
              ],
            });
          }
          return json({
            items: [],
            open_demands: [
              {
                demand_id: "rd-chengchuan",
                persona_id: CHENGCHUAN_ID,
                persona_display_name: CHENGCHUAN_NAME,
                short_measure: "effective_bets",
                tried_families: [],
                missing_datasets: [],
                status: "open",
              },
            ],
            meta: { hidden_non_real_count: 0, surfaces: { research_demands: { status: "ok" } } },
          });
        });

        renderResearch();
        const rows = await screen.findAllByTestId("research-ticket-row");
        expect(rows).toHaveLength(5);

        const isZh = locale === "zh-TW";
        const noteLabel = isZh ? "研究筆記" : "Research note";
        const artifactLabel = isZh ? "研究產物" : "Research artifact";
        const genericLabel = isZh ? "會議研究工作" : "Meeting research work";

        // 1. Counterexample 1: prose mentions "research note" ("Do not submit a research note.") with no returned artifact -> neutral label
        expect(within(rows[0]).getByTestId("research-ticket-primary-label")).toHaveTextContent(genericLabel);
        expect(within(rows[0]).getByTestId("research-ticket-primary-label").textContent).not.toContain(noteLabel);
        expect(within(rows[0]).getByTestId("research-ticket-authored-deliverable")).toHaveTextContent(
          "Prepare a dataset. Do not submit a research note.",
        );
        expect(within(rows[0]).getByRole("link", { name: isZh ? "開啟會議" : "Open meeting" })).toHaveAttribute(
          "href",
          "/management/meetings/mtg-counter-1?action=rt-counter-ref-note-only",
        );

        // 2. Counterexample 2: submitted research_artifact whose prose references an older research note -> Research artifact
        expect(within(rows[1]).getByTestId("research-ticket-primary-label")).toHaveTextContent(artifactLabel);
        expect(within(rows[1]).getByTestId("research-ticket-primary-label").textContent).not.toContain(noteLabel);
        expect(within(rows[1]).getByTestId("research-ticket-authored-deliverable")).toHaveTextContent(
          "Produce refreshed artifact referencing the older research note note-prev-99.",
        );
        expect(within(rows[1]).getByTestId("research-ticket-technical")).toHaveTextContent("artifact-refreshed-20261203");
        expect(within(rows[1]).getByRole("link", { name: isZh ? "開啟會議" : "Open meeting" })).toHaveAttribute(
          "href",
          "/management/meetings/mtg-counter-2?action=rt-counter-submitted-artifact",
        );

        // 3. Counterexample 3: submitted research_note with diagnostic prose lacking type keywords -> Research note
        expect(within(rows[2]).getByTestId("research-ticket-primary-label")).toHaveTextContent(noteLabel);
        expect(within(rows[2]).getByTestId("research-ticket-primary-label").textContent).not.toContain(genericLabel);
        expect(within(rows[2]).getByTestId("research-ticket-authored-deliverable")).toHaveTextContent(
          "Diagnose pool version 6 baseline lookup and high-water history gaps.",
        );
        expect(within(rows[2]).getByTestId("research-ticket-technical")).toHaveTextContent("note-diag-v6-20261203");
        expect(within(rows[2]).getByRole("link", { name: isZh ? "開啟會議" : "Open meeting" })).toHaveAttribute(
          "href",
          "/management/meetings/mtg-counter-3?action=rt-counter-note-diag-prose",
        );

        // 4. Explicit structured deliverable takes precedence over returned evidence kind
        expect(within(rows[3]).getByTestId("research-ticket-primary-label")).toHaveTextContent(artifactLabel);

        // 5. Open free-text ticket with no returned artifact stays neutral (does not guess from English prose)
        expect(within(rows[4]).getByTestId("research-ticket-primary-label")).toHaveTextContent(genericLabel);
        expect(within(rows[4]).getByTestId("research-ticket-primary-label").textContent).not.toContain(noteLabel);
        expect(within(rows[4]).getByRole("link", { name: isZh ? "開啟會議" : "Open meeting" })).toHaveAttribute(
          "href",
          "/management/meetings/mtg-59471efd53feb455?action=rt-action-2bebc64659c5aa1913b5e06bea047e92",
        );
      },
    );

    it("keeps a pending /personas lookup stable across delayed demand updates and resolves the owner with a single GET", async () => {
      const json = (payload: unknown, status = 200) =>
        new Response(JSON.stringify(payload), { status, headers: { "Content-Type": "application/json" } });
      let resolveTasks!: (response: Response) => void;
      let resolvePersonas!: (response: Response) => void;
      const tasksPromise = new Promise<Response>((resolve) => {
        resolveTasks = resolve;
      });
      const personasPromise = new Promise<Response>((resolve) => {
        resolvePersonas = resolve;
      });
      const requestedPaths: string[] = [];

      vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
        const url = new URL(String(input instanceof Request ? input.url : input), "https://bff.example.test");
        requestedPaths.push(url.pathname);
        if (url.pathname.endsWith("/research/tickets")) {
          return Promise.resolve(json({ data: recordedTickets }));
        }
        if (url.pathname.endsWith("/personas")) {
          return personasPromise;
        }
        return tasksPromise;
      });

      renderResearchWithMeetingRoute();

      // 1. /research/tickets settles first and dispatches exactly one /personas request while /research-tasks is still pending.
      const rows = await screen.findAllByTestId("research-ticket-row");
      expect(rows).toHaveLength(4);
      await vi.waitFor(() => {
        expect(requestedPaths.filter((p) => p.endsWith("/personas"))).toHaveLength(1);
      });

      // 2. /research-tasks settles later with open_demands, updating ticketPersonaNames while /personas is still in flight.
      resolveTasks(
        json({
          items: [],
          open_demands: [
            {
              demand_id: "rd-chengchuan",
              persona_id: CHENGCHUAN_ID,
              persona_display_name: CHENGCHUAN_NAME,
              short_measure: "effective_bets",
              tried_families: ["momentum"],
              missing_datasets: [],
              status: "open",
            },
          ],
          meta: { hidden_non_real_count: 11, surfaces: { research_demands: { status: "ok" } } },
        }),
      );

      await vi.waitFor(() => {
        expect(within(rows[0]).getByTestId("research-ticket-owner")).toHaveTextContent(CHENGCHUAN_NAME);
      });
      // Demand update must NOT cancel the pending lookup or issue a second /personas GET.
      expect(requestedPaths.filter((p) => p.endsWith("/personas"))).toHaveLength(1);

      // 3. Original pending /personas request settles last; its response must be preserved and resolve Qinghe.
      resolvePersonas(
        json({
          items: [
            { id: CHENGCHUAN_ID, name: CHENGCHUAN_NAME },
            { id: HENGYUE_ID, name: HENGYUE_NAME },
            { id: QINGHE_ID, name: QINGHE_NAME },
          ],
        }),
      );

      await vi.waitFor(() => {
        expect(within(rows[2]).getByTestId("research-ticket-owner")).toHaveTextContent(QINGHE_NAME);
      });
      expect(within(rows[1]).getByTestId("research-ticket-owner")).toHaveTextContent(HENGYUE_NAME);
      expect(requestedPaths.filter((p) => p.endsWith("/personas"))).toHaveLength(1);
      expect(requestedPaths.some((p) => /\/research\/tickets\/.+/.test(p))).toBe(false);
      expect(requestedPaths.some((p) => p.includes("/meetings/"))).toBe(false);
    });

    it("retains collector-view and unmount guards when /personas is pending or collector view is active", async () => {
      const json = (payload: unknown, status = 200) =>
        new Response(JSON.stringify(payload), { status, headers: { "Content-Type": "application/json" } });

      // 1. Direct collector view never fetches /research/tickets or /personas.
      const collectorPaths: string[] = [];
      const collectorSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
        const url = new URL(String(input instanceof Request ? input.url : input), "https://bff.example.test");
        collectorPaths.push(url.pathname);
        return json({
          items: [
            {
              id: "collector-weekly",
              task_type: "collector_query_plan",
              name: "Collector query proposal 2026-W49",
              status: "no_change",
              query_plan: { week: "2026-W49", changes: {} },
            },
          ],
          meta: { hidden_non_real_count: 0 },
        });
      });
      const collectorRender = render(
        <I18nextProvider i18n={i18n}>
          <TooltipProvider>
            <MemoryRouter initialEntries={["/management/experiments?view=collector_checks"]}>
              <Routes>
                <Route path="/management/experiments" element={<ResearchList />} />
              </Routes>
            </MemoryRouter>
          </TooltipProvider>
        </I18nextProvider>,
      );
      expect(await screen.findByText("2026-W49 資料蒐集檢查")).toBeInTheDocument();
      expect(collectorPaths.some((p) => p.endsWith("/personas"))).toBe(false);
      expect(collectorPaths.some((p) => p.endsWith("/research/tickets"))).toBe(false);
      collectorRender.unmount();
      collectorSpy.mockRestore();

      // 2. Switching to collector view while /personas is pending discards the in-flight response,
      //    and returning to research view later still resolves owners cleanly.
      let resolveFirstPersonas!: (response: Response) => void;
      let personasCalls = 0;
      const switchSpy = vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
        const url = new URL(String(input instanceof Request ? input.url : input), "https://bff.example.test");
        if (url.pathname.endsWith("/research/tickets")) {
          return Promise.resolve(json({ data: [recordedTickets[2]] }));
        }
        if (url.pathname.endsWith("/personas")) {
          personasCalls += 1;
          if (personasCalls === 1) {
            return new Promise<Response>((resolve) => {
              resolveFirstPersonas = resolve;
            });
          }
          return Promise.resolve(json({ items: [{ id: QINGHE_ID, name: QINGHE_NAME }] }));
        }
        if (url.searchParams.get("view") === "collector_checks") {
          return Promise.resolve(
            json({
              items: [
                {
                  id: "collector-weekly",
                  task_type: "collector_query_plan",
                  name: "Collector query proposal 2026-W49",
                  status: "no_change",
                  query_plan: { week: "2026-W49", changes: {} },
                },
              ],
            }),
          );
        }
        return Promise.resolve(json({ items: [], meta: { hidden_non_real_count: 0 } }));
      });

      const switchRender = renderResearchWithMeetingRoute();
      await screen.findByTestId("research-ticket-row");
      await vi.waitFor(() => {
        expect(personasCalls).toBe(1);
      });

      fireEvent.click(screen.getByRole("button", { name: "資料蒐集檢查" }));
      expect(await screen.findByText("2026-W49 資料蒐集檢查")).toBeInTheDocument();
      expect(screen.queryByTestId("research-tickets")).not.toBeInTheDocument();

      // Settle the stale pre-switch /personas request while in collector view.
      resolveFirstPersonas(json({ items: [{ id: QINGHE_ID, name: QINGHE_NAME }] }));
      await Promise.resolve();
      expect(screen.queryByText(QINGHE_NAME)).not.toBeInTheDocument();

      // Returning to research view recovers cleanly.
      fireEvent.click(screen.getByRole("button", { name: "研究評估" }));
      await vi.waitFor(() => {
        expect(screen.getByTestId("research-ticket-owner")).toHaveTextContent(QINGHE_NAME);
      });
      switchRender.unmount();
      switchSpy.mockRestore();

      // 3. Unmounting while /personas is pending ignores the settled response safely.
      let resolveUnmountedPersonas!: (response: Response) => void;
      let unmountedPersonasCalls = 0;
      const unmountSpy = vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
        const url = new URL(String(input instanceof Request ? input.url : input), "https://bff.example.test");
        if (url.pathname.endsWith("/research/tickets")) {
          return Promise.resolve(json({ data: [recordedTickets[2]] }));
        }
        if (url.pathname.endsWith("/personas")) {
          unmountedPersonasCalls += 1;
          return new Promise<Response>((resolve) => {
            resolveUnmountedPersonas = resolve;
          });
        }
        return Promise.resolve(json({ items: [], meta: { hidden_non_real_count: 0 } }));
      });
      const unmountRender = renderResearchWithMeetingRoute();
      await screen.findByTestId("research-ticket-row");
      await vi.waitFor(() => {
        expect(unmountedPersonasCalls).toBe(1);
      });
      unmountRender.unmount();
      resolveUnmountedPersonas(json({ items: [{ id: QINGHE_ID, name: QINGHE_NAME }] }));
      await Promise.resolve();
      expect(unmountedPersonasCalls).toBe(1);
      unmountSpy.mockRestore();
    });

    it.each(["zh-TW", "en-US"] as const)(
      "shows standalone short authored subjects in collapsed state while excluding legacy 256-char truncations and preserving full details and original links in %s",
      async (locale) => {
        await i18n.changeLanguage(locale);
        const LONG_LEGACY_DELIVERABLE =
          "Read-only research note that reproduces the baseline linkage and digest for artifact-persona-paper-039ad01f8bcd2b4aa466, supplies pool health inputs with explicit window start/end bounds and high-water history, reconciles the registry(close_to_close_momentum) strategy evaluation, and documents every blocking telemetry gap with exact timestamps.";
        const TRUNCATED_256_TITLE = LONG_LEGACY_DELIVERABLE.slice(0, 256);
        const SUBJECT_ZH = "查核 2317 動能策略的回測基準";
        const OPEN_SUBJECT = "確認 2330 候選策略高水位視窗完整性";

        const requestedPaths: string[] = [];
        vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
          const url = new URL(String(input instanceof Request ? input.url : input), "https://bff.example.test");
          requestedPaths.push(url.pathname);
          const json = (payload: unknown, status = 200) =>
            new Response(JSON.stringify(payload), { status, headers: { "Content-Type": "application/json" } });
          if (url.pathname.endsWith("/research/tickets")) {
            return json({
              data: [
                // 1. Exact 11/24 Chengchuan ticket shape with standalone short subject
                {
                  ticket_id: ORIGINAL_TICKET_ID,
                  action_id: ORIGINAL_TICKET_ID,
                  title: SUBJECT_ZH,
                  status: "open",
                  action_state: "submitted",
                  owner: CHENGCHUAN_ID,
                  assignee: CHENGCHUAN_ID,
                  assignee_kind: "persona",
                  required_actor: "consultation-svc",
                  revision: 1,
                  evidence_refs: [
                    {
                      kind: "research_note",
                      artifact_id: "note-action-e9828a0f33fb33dedea2861719268a51",
                      checksum: "51a4d79cca63ab2c6a69d40ec3c10c3f691728d6249413f2e4724ebe947c6571",
                    },
                  ],
                  meeting_action: {
                    meeting_id: "mtg-e585f6a827ede4d4",
                    meeting_type: "MT-2",
                    source_action_id: "mtg-e585f6a827ede4d4-baseline-health-note",
                    assignee_kind: "persona",
                    deliverable: ORIGINAL_DELIVERABLE,
                    acceptance_criterion: ORIGINAL_CRITERION,
                    next_review: `Next MT-2 optimisation review for ${CHENGCHUAN_ID}`,
                  },
                },
                // 2. Open ticket with standalone short subject before any evidence submission
                {
                  ticket_id: "rt-action-open-subject-001",
                  action_id: "rt-action-open-subject-001",
                  title: OPEN_SUBJECT,
                  status: "open",
                  action_state: "open",
                  owner: QINGHE_ID,
                  assignee: QINGHE_ID,
                  assignee_kind: "persona",
                  required_actor: QINGHE_ID,
                  revision: 0,
                  evidence_refs: [],
                  meeting_action: {
                    meeting_id: "mtg-open-subject-01",
                    meeting_type: "MT-1",
                    deliverable: "Produce read-only verification of high-water history window bounds and observation count.",
                    acceptance_criterion: "Report exact window start/end dates and missing sessions.",
                    next_review: `Next MT-1 pool evolution review for ${QINGHE_ID}.`,
                  },
                },
                // 3. Historical legacy writer `deliverable[:256]` truncation (len(deliverable) > 256)
                {
                  ticket_id: "rt-action-2bebc64659c5aa1913b5e06bea047e92",
                  action_id: "rt-action-2bebc64659c5aa1913b5e06bea047e92",
                  title: TRUNCATED_256_TITLE,
                  status: "open",
                  action_state: "open",
                  owner: CHENGCHUAN_ID,
                  assignee: CHENGCHUAN_ID,
                  assignee_kind: "persona",
                  required_actor: CHENGCHUAN_ID,
                  revision: 0,
                  evidence_refs: [],
                  meeting_action: {
                    meeting_id: "mtg-59471efd53feb455",
                    meeting_type: "MT-1",
                    deliverable: LONG_LEGACY_DELIVERABLE,
                    acceptance_criterion: "Reproduce baseline linkage and window bounds.",
                    next_review: `Next MT-1 pool evolution review for ${CHENGCHUAN_ID}.`,
                  },
                },
                // 4. Historical legacy 256-char title with missing deliverable (must not lose text in details)
                {
                  ticket_id: "rt-action-legacy-title-only-256",
                  action_id: "rt-action-legacy-title-only-256",
                  title: TRUNCATED_256_TITLE,
                  status: "open",
                  action_state: "submitted",
                  owner: CHENGCHUAN_ID,
                  assignee: CHENGCHUAN_ID,
                  assignee_kind: "persona",
                  required_actor: "consultation-svc",
                  revision: 1,
                  evidence_refs: [{ kind: "research_note", artifact_id: "note-legacy-256" }],
                  meeting_action: {
                    meeting_id: "mtg-legacy-256",
                    meeting_type: "MT-2",
                    next_review: `Next MT-2 optimisation review for ${CHENGCHUAN_ID}`,
                  },
                },
                // 5. Legacy ellipsis truncation of deliverable + multi-line/raw-ID exclusions
                {
                  ticket_id: "rt-action-legacy-ellipsis",
                  action_id: "rt-action-legacy-ellipsis",
                  title: `${ORIGINAL_DELIVERABLE.slice(0, 64)}...`,
                  status: "open",
                  action_state: "submitted",
                  owner: HENGYUE_ID,
                  assignee: HENGYUE_ID,
                  assignee_kind: "persona",
                  required_actor: "consultation-svc",
                  revision: 1,
                  evidence_refs: [{ kind: "research_note", artifact_id: "note-ellipsis" }],
                  meeting_action: {
                    meeting_id: "mtg-ellipsis",
                    deliverable: ORIGINAL_DELIVERABLE,
                    acceptance_criterion: ORIGINAL_CRITERION,
                    next_review: `2026-W49 MT-1 pool evolution review for ${HENGYUE_ID}`,
                  },
                },
                // 6. Short subject that embeds a permitted persona ID (resolved via permitted map)
                {
                  ticket_id: "rt-action-subject-persona-ref",
                  action_id: "rt-action-subject-persona-ref",
                  title: `查核 ${QINGHE_ID} 策略基準`,
                  status: "open",
                  action_state: "open",
                  owner: HENGYUE_ID,
                  assignee: HENGYUE_ID,
                  assignee_kind: "persona",
                  required_actor: HENGYUE_ID,
                  revision: 0,
                  evidence_refs: [],
                  meeting_action: {
                    meeting_id: "mtg-persona-ref",
                    deliverable: "Compare baseline digest against registered strategy record.",
                    next_review: `Next MT-1 pool evolution review for ${HENGYUE_ID}.`,
                  },
                },
              ],
            });
          }
          if (url.pathname.endsWith("/personas")) {
            return json({
              items: [
                { id: CHENGCHUAN_ID, name: CHENGCHUAN_NAME },
                { id: HENGYUE_ID, name: HENGYUE_NAME },
                { id: QINGHE_ID, name: QINGHE_NAME },
              ],
            });
          }
          return json({
            items: [],
            open_demands: [
              {
                demand_id: "rd-chengchuan",
                persona_id: CHENGCHUAN_ID,
                persona_display_name: CHENGCHUAN_NAME,
                short_measure: "effective_bets",
                tried_families: ["momentum"],
                missing_datasets: [],
                status: "open",
              },
            ],
            meta: { hidden_non_real_count: 0, surfaces: { research_demands: { status: "ok" } } },
          });
        });

        renderResearchWithMeetingRoute();
        const rows = await screen.findAllByTestId("research-ticket-row");
        expect(rows).toHaveLength(6);

        await vi.waitFor(() => {
          expect(rows[1]).toHaveTextContent(QINGHE_NAME);
        });
        expect(requestedPaths.filter((p) => p.endsWith("/personas"))).toHaveLength(1);
        expect(requestedPaths.some((p) => /\/research\/tickets\/.+/.test(p))).toBe(false);

        const isZh = locale === "zh-TW";
        const noteLabel = isZh ? "研究筆記" : "Research note";
        const genericLabel = isZh ? "會議研究工作" : "Meeting research work";

        // 1. Chengchuan 11/24 shape with standalone short subject: readable while <details> is collapsed
        const chengRow = rows[0];
        const chengDetails = within(chengRow).getByTestId("research-ticket-details") as HTMLDetailsElement;
        expect(chengDetails.open).toBe(false);
        const chengSubject = within(chengRow).getByTestId("research-ticket-subject");
        expect(chengSubject).toHaveTextContent(SUBJECT_ZH);
        expect(chengDetails.contains(chengSubject)).toBe(false);
        expect(within(chengRow).getByTestId("research-ticket-primary-label")).toHaveTextContent(noteLabel);
        expect(within(chengRow).getByTestId("research-ticket-state")).toHaveTextContent(
          isZh ? "已提交，尚未驗收" : "Submitted, not yet accepted",
        );
        expect(within(chengRow).getByTestId("research-ticket-owner")).toHaveTextContent(CHENGCHUAN_NAME);
        expect(within(chengRow).getByTestId("research-ticket-next")).toHaveTextContent(
          isZh ? "等待下次會議審查驗收" : "awaiting review at the next meeting",
        );
        // Opening <details> preserves full original requirement, criterion, and authored title
        fireEvent.click(chengDetails.querySelector("summary")!);
        expect(within(chengDetails).getByTestId("research-ticket-authored-title")).toHaveTextContent(SUBJECT_ZH);
        expect(within(chengDetails).getByTestId("research-ticket-authored-deliverable")).toHaveTextContent(ORIGINAL_DELIVERABLE);
        expect(within(chengDetails).getByTestId("research-ticket-criterion")).toHaveTextContent(ORIGINAL_CRITERION);

        // 2. Open ticket with standalone short subject shows both subject (outside details) and neutral work label
        const openRow = rows[1];
        const openDetails = within(openRow).getByTestId("research-ticket-details") as HTMLDetailsElement;
        const openSubject = within(openRow).getByTestId("research-ticket-subject");
        expect(openSubject).toHaveTextContent(OPEN_SUBJECT);
        expect(openDetails.contains(openSubject)).toBe(false);
        expect(within(openRow).getByTestId("research-ticket-primary-label")).toHaveTextContent(genericLabel);
        expect(within(openRow).getByTestId("research-ticket-owner")).toHaveTextContent(QINGHE_NAME);

        // 3. Legacy 256-char truncation: excluded from collapsed subject, falls back to work label, full deliverable preserved in details
        const truncRow = rows[2];
        expect(within(truncRow).queryByTestId("research-ticket-subject")).not.toBeInTheDocument();
        expect(within(truncRow).getByTestId("research-ticket-primary-label")).toHaveTextContent(genericLabel);
        const truncDetails = within(truncRow).getByTestId("research-ticket-details") as HTMLDetailsElement;
        fireEvent.click(truncDetails.querySelector("summary")!);
        expect(within(truncDetails).queryByTestId("research-ticket-authored-title")).not.toBeInTheDocument();
        expect(within(truncDetails).getByTestId("research-ticket-authored-deliverable")).toHaveTextContent(LONG_LEGACY_DELIVERABLE);
        expect(within(truncDetails).getByTestId("research-ticket-criterion")).toHaveTextContent("Reproduce baseline linkage and window bounds.");

        // 4. Legacy 256-char title with no deliverable: excluded from collapsed subject, still preserved in <details>
        const titleOnlyRow = rows[3];
        expect(within(titleOnlyRow).queryByTestId("research-ticket-subject")).not.toBeInTheDocument();
        expect(within(titleOnlyRow).getByTestId("research-ticket-primary-label")).toHaveTextContent(noteLabel);
        const titleOnlyDetails = within(titleOnlyRow).getByTestId("research-ticket-details") as HTMLDetailsElement;
        fireEvent.click(titleOnlyDetails.querySelector("summary")!);
        expect(within(titleOnlyDetails).getByTestId("research-ticket-authored-title")).toHaveTextContent(TRUNCATED_256_TITLE);

        // 5. Legacy ellipsis truncation of deliverable: excluded from collapsed subject
        const ellipsisRow = rows[4];
        expect(within(ellipsisRow).queryByTestId("research-ticket-subject")).not.toBeInTheDocument();
        expect(within(ellipsisRow).getByTestId("research-ticket-primary-label")).toHaveTextContent(noteLabel);

        // 6. Short subject referencing a permitted persona ID renders resolved name without leaking raw ID
        const personaRefRow = rows[5];
        const personaRefSubject = within(personaRefRow).getByTestId("research-ticket-subject");
        expect(personaRefSubject).toHaveTextContent(`查核 ${QINGHE_NAME} 策略基準`);
        expect(personaRefSubject.textContent).not.toContain(QINGHE_ID);

        // Original meeting link resolves to exact action route
        const originalLink = within(chengRow).getByRole("link", { name: isZh ? "開啟會議" : "Open meeting" });
        expect(originalLink).toHaveAttribute(
          "href",
          `/management/meetings/mtg-e585f6a827ede4d4?action=${ORIGINAL_TICKET_ID}`,
        );
        fireEvent.click(originalLink);
        expect(await screen.findByTestId("navigated-location")).toHaveTextContent(
          `/management/meetings/mtg-e585f6a827ede4d4?action=${ORIGINAL_TICKET_ID}`,
        );
      },
    );

    it.each(["zh-TW", "en-US"] as const)(
      "preserves anonymous projection and permission boundaries for short subjects in %s",
      async (locale) => {
        await i18n.changeLanguage(locale);
        const SUBJECT_ZH = "查核 2317 動能策略的回測基準";
        const STANDALONE_PERSONA_ID_RE = /(?<![A-Za-z0-9_-])persona-[a-z0-9-]+(?![A-Za-z0-9_-])/i;
        const CHENGCHUAN_ARTIFACT_RUN = `artifact-${CHENGCHUAN_ID}-run`;
        const CHENGCHUAN_STRATEGY_ID = `strategy-${CHENGCHUAN_ID}`;
        const HENGYUE_ARTIFACT_RUN = `artifact-${HENGYUE_ID}-run`;
        const HENGYUE_STRATEGY_ID = `strategy-${HENGYUE_ID}`;
        const requestedPaths: string[] = [];
        vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
          const url = new URL(String(input instanceof Request ? input.url : input), "https://bff.example.test");
          requestedPaths.push(url.pathname);
          const json = (payload: unknown, status = 200) =>
            new Response(JSON.stringify(payload), { status, headers: { "Content-Type": "application/json" } });
          if (url.pathname.endsWith("/personas")) {
            return json({ error: { code: "PERMISSION_DENIED", message: "forbidden" } }, 403);
          }
          if (url.pathname.endsWith("/research/tickets")) {
            return json({
              data: [
                // 1. Anonymous seat #1 with clean short subject and composite artifact IDs in deliverable/criterion
                {
                  ticket_id: "rt-anon-short-subject",
                  action_id: "rt-anon-short-subject",
                  title: SUBJECT_ZH,
                  action_state: "submitted",
                  owner_id: CHENGCHUAN_ID,
                  owner_label: "#1",
                  assignee_kind: "persona",
                  required_actor: "consultation-svc",
                  evidence_refs: [{ kind: "research_note", artifact_id: "note-anon-1" }],
                  meeting_action: {
                    meeting_id: "mtg-anon-subject-1",
                    deliverable: ORIGINAL_DELIVERABLE,
                    acceptance_criterion: `${ORIGINAL_CRITERION} Target ${CHENGCHUAN_ARTIFACT_RUN} and ${CHENGCHUAN_STRATEGY_ID} owned by ${CHENGCHUAN_ID}.`,
                    next_review: `Next MT-2 optimisation review for ${CHENGCHUAN_ID}`,
                  },
                },
                // 2. Anonymous redacted #? with both standalone hidden persona IDs and composite technical IDs
                {
                  ticket_id: "rt-anon-subject-raw-id",
                  action_id: "rt-anon-subject-raw-id",
                  title: `查核 ${CHENGCHUAN_ID} 的回測基準`,
                  action_state: "open",
                  owner_id: CHENGCHUAN_ID,
                  owner_label: "#?",
                  assignee_kind: "persona",
                  required_actor: CHENGCHUAN_ID,
                  review_reason: `Re-check ${CHENGCHUAN_ARTIFACT_RUN} submitted by ${CHENGCHUAN_ID}.`,
                  evidence_refs: [],
                  meeting_action: {
                    meeting_id: "mtg-anon-subject-2",
                    deliverable: `Verify artifact-persona-paper-039ad01f8bcd2b4aa466 and ${CHENGCHUAN_ARTIFACT_RUN} for ${CHENGCHUAN_ID} without state mutation.`,
                    acceptance_criterion: `Confirm ${CHENGCHUAN_STRATEGY_ID} owned by ${CHENGCHUAN_ID} and peer ${HENGYUE_ID}.`,
                    next_review: `Follow up on ${CHENGCHUAN_ARTIFACT_RUN} for ${CHENGCHUAN_ID}.`,
                  },
                },
                // 3. Revealed owner with anonymous required_actor (#2): redact standalone hidden actor ID, preserve composite technical IDs
                {
                  ticket_id: "rt-anon-required-actor",
                  action_id: "rt-anon-required-actor",
                  title: `請 ${HENGYUE_ID} 覆核 ${HENGYUE_ARTIFACT_RUN}`,
                  action_state: "submitted",
                  owner_id: CHENGCHUAN_ID,
                  assignee_kind: "persona",
                  required_actor: HENGYUE_ID,
                  required_actor_label: "#2",
                  review_reason: `Awaiting ${HENGYUE_ID} check on ${HENGYUE_ARTIFACT_RUN}.`,
                  evidence_refs: [{ kind: "research_note", artifact_id: "note-anon-req-2" }],
                  meeting_action: {
                    meeting_id: "mtg-anon-req-2",
                    deliverable: `Compare artifact-persona-paper-039ad01f8bcd2b4aa466 and ${HENGYUE_ARTIFACT_RUN} with ${HENGYUE_ID} on ${HENGYUE_STRATEGY_ID}.`,
                    acceptance_criterion: `Sign off by ${HENGYUE_ID} on ${HENGYUE_ARTIFACT_RUN}.`,
                    next_review: `Next MT-1 pool evolution review for ${HENGYUE_ID}.`,
                  },
                },
                // 4. Non-anonymous ticket with unresolved persona ID in short title when /personas is 403
                {
                  ticket_id: "rt-denied-persona-subject",
                  action_id: "rt-denied-persona-subject",
                  title: "查核 persona-unlisted-999 的回測基準",
                  action_state: "open",
                  owner: "persona-unlisted-999",
                  assignee_kind: "persona",
                  required_actor: "persona-unlisted-999",
                  evidence_refs: [],
                  meeting_action: {
                    meeting_id: "mtg-denied-subject-3",
                    deliverable: "Verify baseline without revealing raw persona IDs in primary header.",
                    next_review: "Next MT-1 pool evolution review for persona-unlisted-999.",
                  },
                },
              ],
            });
          }
          return json({
            items: [],
            open_demands: [
              {
                demand_id: "rd-chengchuan",
                persona_id: CHENGCHUAN_ID,
                persona_display_name: CHENGCHUAN_NAME,
                short_measure: "effective_bets",
                tried_families: [],
                missing_datasets: [],
                status: "open",
              },
            ],
            meta: { hidden_non_real_count: 0, surfaces: { research_demands: { status: "ok" } } },
          });
        });

        renderResearchWithMeetingRoute();
        const rows = await screen.findAllByTestId("research-ticket-row");
        expect(rows).toHaveLength(4);

        const isZh = locale === "zh-TW";
        const noteLabel = isZh ? "研究筆記" : "Research note";
        const genericLabel = isZh ? "會議研究工作" : "Meeting research work";

        // 1. Anonymous seat #1: clean short subject readable; composite artifact/strategy IDs preserved verbatim; standalone hidden persona ID redacted
        const anonSeatRow = rows[0];
        const anonSeatDetails = within(anonSeatRow).getByTestId("research-ticket-details") as HTMLDetailsElement;
        const anonSeatSubject = within(anonSeatRow).getByTestId("research-ticket-subject");
        expect(anonSeatSubject).toHaveTextContent(SUBJECT_ZH);
        expect(anonSeatDetails.contains(anonSeatSubject)).toBe(false);
        expect(within(anonSeatRow).getByTestId("research-ticket-primary-label")).toHaveTextContent(noteLabel);
        expect(within(anonSeatRow).getByTestId("research-ticket-owner")).toHaveTextContent(
          isZh ? "匿名參與者（#1）" : "Anonymous participant (#1)",
        );
        expect(within(anonSeatRow).getByRole("link", { name: isZh ? "開啟會議" : "Open meeting" })).toHaveAttribute(
          "href",
          "/management/meetings/mtg-anon-subject-1?action=rt-anon-short-subject",
        );
        fireEvent.click(anonSeatDetails.querySelector("summary")!);
        expect(within(anonSeatDetails).getByTestId("research-ticket-authored-deliverable")).toHaveTextContent(
          ORIGINAL_DELIVERABLE,
        );
        expect(within(anonSeatDetails).getByTestId("research-ticket-criterion")).toHaveTextContent(
          `${ORIGINAL_CRITERION} Target ${CHENGCHUAN_ARTIFACT_RUN} and ${CHENGCHUAN_STRATEGY_ID} owned by #1.`,
        );
        expect(anonSeatRow.textContent).toContain("artifact-persona-paper-039ad01f8bcd2b4aa466");
        expect(anonSeatRow.textContent).toContain(CHENGCHUAN_ARTIFACT_RUN);
        expect(anonSeatRow.textContent).toContain(CHENGCHUAN_STRATEGY_ID);
        expect(anonSeatRow.textContent).not.toContain("artifact-#");
        expect(anonSeatRow.textContent).not.toContain(CHENGCHUAN_NAME);
        expect(anonSeatRow.textContent).not.toMatch(STANDALONE_PERSONA_ID_RE);

        // 2. Anonymous redacted #? with standalone hidden persona IDs + composite technical IDs: standalone IDs projected to #?, technical IDs preserved
        const anonRedactedRow = rows[1];
        const anonRedactedDetails = within(anonRedactedRow).getByTestId("research-ticket-details") as HTMLDetailsElement;
        const anonRedactedSubject = within(anonRedactedRow).getByTestId("research-ticket-subject");
        expect(anonRedactedSubject).toHaveTextContent("查核 #? 的回測基準");
        expect(anonRedactedDetails.contains(anonRedactedSubject)).toBe(false);
        expect(within(anonRedactedRow).getByTestId("research-ticket-owner")).toHaveTextContent(
          isZh ? "匿名參與者" : "Anonymous participant",
        );
        expect(within(anonRedactedRow).getByTestId("research-ticket-when")).toHaveTextContent(
          `Follow up on ${CHENGCHUAN_ARTIFACT_RUN} for #?.`,
        );
        fireEvent.click(anonRedactedDetails.querySelector("summary")!);
        expect(within(anonRedactedDetails).getByTestId("research-ticket-authored-deliverable")).toHaveTextContent(
          `Verify artifact-persona-paper-039ad01f8bcd2b4aa466 and ${CHENGCHUAN_ARTIFACT_RUN} for #? without state mutation.`,
        );
        expect(within(anonRedactedDetails).getByTestId("research-ticket-criterion")).toHaveTextContent(
          `Confirm ${CHENGCHUAN_STRATEGY_ID} owned by #? and peer #?.`,
        );
        expect(within(anonRedactedDetails).getByTestId("research-ticket-review-reason")).toHaveTextContent(
          `Re-check ${CHENGCHUAN_ARTIFACT_RUN} submitted by #?.`,
        );
        expect(anonRedactedRow.textContent).not.toContain("artifact-#");
        expect(anonRedactedRow.textContent).not.toContain(CHENGCHUAN_NAME);
        expect(anonRedactedRow.textContent).not.toContain(HENGYUE_NAME);
        expect(anonRedactedRow.textContent).not.toMatch(STANDALONE_PERSONA_ID_RE);
        expect(within(anonRedactedRow).getByRole("link", { name: isZh ? "開啟會議" : "Open meeting" })).toHaveAttribute(
          "href",
          "/management/meetings/mtg-anon-subject-2?action=rt-anon-subject-raw-id",
        );

        // 3. Revealed owner with anonymous required_actor (#2): owner resolves; standalone required actor redacted to #2; composite technical IDs preserved
        const anonReqRow = rows[2];
        const anonReqDetails = within(anonReqRow).getByTestId("research-ticket-details") as HTMLDetailsElement;
        const anonReqSubject = within(anonReqRow).getByTestId("research-ticket-subject");
        expect(anonReqSubject).toHaveTextContent(`請 #2 覆核 ${HENGYUE_ARTIFACT_RUN}`);
        expect(anonReqDetails.contains(anonReqSubject)).toBe(false);
        expect(within(anonReqRow).getByTestId("research-ticket-owner")).toHaveTextContent(CHENGCHUAN_NAME);
        expect(within(anonReqRow).getByTestId("research-ticket-next")).toHaveTextContent(
          isZh ? "匿名參與者（#2）" : "Anonymous participant (#2)",
        );
        expect(within(anonReqRow).getByTestId("research-ticket-when")).toHaveTextContent("#2");
        fireEvent.click(anonReqDetails.querySelector("summary")!);
        expect(within(anonReqDetails).getByTestId("research-ticket-authored-title")).toHaveTextContent(
          `請 #2 覆核 ${HENGYUE_ARTIFACT_RUN}`,
        );
        expect(within(anonReqDetails).getByTestId("research-ticket-authored-deliverable")).toHaveTextContent(
          `Compare artifact-persona-paper-039ad01f8bcd2b4aa466 and ${HENGYUE_ARTIFACT_RUN} with #2 on ${HENGYUE_STRATEGY_ID}.`,
        );
        expect(within(anonReqDetails).getByTestId("research-ticket-criterion")).toHaveTextContent(
          `Sign off by #2 on ${HENGYUE_ARTIFACT_RUN}.`,
        );
        expect(within(anonReqDetails).getByTestId("research-ticket-review-reason")).toHaveTextContent(
          `Awaiting #2 check on ${HENGYUE_ARTIFACT_RUN}.`,
        );
        expect(anonReqRow.textContent).not.toContain("artifact-#");
        expect(anonReqRow.textContent).not.toContain(HENGYUE_NAME);
        expect(anonReqRow.textContent).not.toMatch(STANDALONE_PERSONA_ID_RE);

        // 4. Unresolved persona ID in short title when /personas is 403: suppressed from collapsed subject, kept in details
        const deniedRow = rows[3];
        expect(within(deniedRow).queryByTestId("research-ticket-subject")).not.toBeInTheDocument();
        expect(within(deniedRow).getByTestId("research-ticket-primary-label")).toHaveTextContent(genericLabel);
        expect(within(deniedRow).getByTestId("research-ticket-owner")).toHaveTextContent(
          isZh ? "Persona（名稱無法取得）" : "Persona (name unavailable)",
        );
        const deniedDetails = within(deniedRow).getByTestId("research-ticket-details") as HTMLDetailsElement;
        fireEvent.click(deniedDetails.querySelector("summary")!);
        expect(within(deniedDetails).getByTestId("research-ticket-authored-title")).toHaveTextContent(
          "查核 persona-unlisted-999 的回測基準",
        );
        expect(requestedPaths.filter((p) => p.endsWith("/personas"))).toHaveLength(1);
      },
    );
  });
});


describe("original research chair review", () => {
  afterEach(cleanup);
  it.each(["zh-TW", "en-US"])("preserves submitted state, original link and same-revision review link (%s)", async (locale) => {
    await i18n.changeLanguage(locale);
    const zh = locale === "zh-TW";
    const tid = "rt-action-2062525f1f69efb40a3dee02571203bc";
    const origin = "mtg-9857b34f04dac356", reviewing = "mtg-59471efd53feb455";
    const raw = { ticket_id: tid, action_state: "submitted", revision: 1, meeting_id: origin,
      owner_display_name: "澄川", assignee: "persona-chengchuan", assignee_kind: "persona", required_actor: "consultation-svc",
      last_failed_chair_review: { action_id: tid, origin_meeting_id: origin, reviewing_meeting_id: reviewing,
        reviewing_meeting_href: "https://untrusted.invalid", submitted_revision: 1,
        reason: "invalid_review_criterion_or_evidence", detail: "criterion_changed", reviewed_at: "2026-12-02T10:15:59Z" } };
    const tickets = [normalizeMeetingAction(raw)!, ...[1, 2, 3].map((i) => normalizeMeetingAction({ ...raw, ticket_id: `ordinary-${i}`, last_failed_chair_review: null })!)];
    render(<I18nextProvider i18n={i18n}><MemoryRouter><MeetingResearchTicketsSection read={{ state: "ok", tickets }} /></MemoryRouter></I18nextProvider>);
    const rows = screen.getAllByTestId("research-ticket-row"), row = within(rows[0]);
    expect(row.getByTestId("research-ticket-state")).toHaveTextContent(zh ? "已提交，尚未驗收" : "Submitted, not yet accepted");
    expect(row.getByTestId("research-ticket-next")).toHaveTextContent(zh ? "由主席依原驗收條件重新審查" : "chair must re-review against the original acceptance criterion");
    expect(row.getByTestId("research-ticket-failed-review")).toHaveTextContent(zh ? "驗收依據與原條件不符" : "acceptance criterion differed from the original");
    expect(row.getByRole("link", { name: zh ? /^開啟會議$/ : /^Open meeting$/ })).toHaveAttribute("href", `/management/meetings/${origin}?action=${tid}`);
    expect(row.getByRole("link", { name: new RegExp(reviewing) })).toHaveAttribute("href", `/management/meetings/${reviewing}?action=${tid}`);
    for (const other of rows.slice(1)) {
      expect(within(other).getByTestId("research-ticket-next")).toHaveTextContent(zh ? "等待下次會議審查驗收" : "awaiting review at the next meeting");
      expect(within(other).queryByTestId("research-ticket-failed-review")).toBeNull();
    }
  });
});
