import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { I18nextProvider } from "react-i18next";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import i18n from "@/i18n";
import { bffV1, type Tool } from "@/lib/bff-v1";
import { liveStatus } from "@/lib/bff-v1/liveStatus";
import * as ToolSandboxModule from "@/management/components/detail/ToolSchemaPanel";
import { ToolDetail } from "./ToolDetail";

const HOSTED_TOOL_ROWS = [
  {
    id: "read",
    tool_id: "read",
    name: "read",
    description: "Read files available within the persona gateway workspace.",
    category: "gateway_builtin",
    side_effect: "read_only",
    risk: "low",
    status: "active",
    usedBy: 3,
  },
  {
    id: "persona_proposal_submit",
    tool_id: "persona_proposal_submit",
    name: "persona_proposal_submit",
    description: "Record a proposal for owner review; never apply it or place an order.",
    category: "brokered_persona_tool",
    side_effect: "records_proposal_never_applied",
    risk: "medium",
    status: "active",
    usedBy: 3,
  },
  {
    id: "persona_memory_recall",
    tool_id: "persona_memory_recall",
    name: "persona_memory_recall",
    description: "Recall the persona's permitted memory through the adapter.",
    category: "brokered_persona_tool",
    side_effect: "read_only",
    risk: "low",
    status: "active",
    usedBy: 3,
  },
  {
    id: "persona_mental_model_read",
    tool_id: "persona_mental_model_read",
    name: "persona_mental_model_read",
    description: "Read the persona's standing questions and mental model.",
    category: "brokered_persona_tool",
    side_effect: "read_only",
    risk: "low",
    status: "active",
    usedBy: 3,
  },
  {
    id: "persona_capability_snapshot",
    tool_id: "persona_capability_snapshot",
    name: "persona_capability_snapshot",
    description: "Read the session-bound capability snapshot (effective, requestable, unknown/degraded).",
    category: "brokered_persona_tool",
    side_effect: "read_only",
    risk: "low",
    status: "active",
    usedBy: 3,
  },
] as const;

const json = (body: unknown) =>
  new Response(JSON.stringify(body), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });

describe("ToolDetail", () => {
  beforeEach(async () => {
    await i18n.changeLanguage("en-US");
  });

  afterEach(async () => {
    cleanup();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    liveStatus._reset();
    await i18n.changeLanguage("en-US");
  });

  it("removes invented schema, lifecycle, and strategies consumer tabs while keeping sandbox, activity, and audit tabs", async () => {
    const tool: Tool = {
      id: "read",
      name: "read",
      owner: "",
      updatedAt: "",
      state: "deployed",
      status: "active",
      risk: "low",
      category: "gateway_builtin",
      side_effect: "read_only",
      description: "Read files available within the persona gateway workspace.",
      usedBy: 3,
    };

    vi.spyOn(bffV1.tools, "get").mockResolvedValue(tool);
    vi.spyOn(bffV1.audit, "list").mockResolvedValue([]);
    const listNonDraftSpy = vi.spyOn(bffV1.strategies, "listNonDraft");
    const listForPersonaSpy = vi.spyOn(bffV1.strategies, "listForPersona");

    render(
      <I18nextProvider i18n={i18n}>
        <MemoryRouter initialEntries={["/management/tools/read"]}>
          <Routes>
            <Route path="/management/tools/:id" element={<ToolDetail />} />
          </Routes>
        </MemoryRouter>
      </I18nextProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText(tool.description)).toBeInTheDocument();
    });

    expect(listNonDraftSpy).not.toHaveBeenCalled();
    expect(listForPersonaSpy).not.toHaveBeenCalled();

    const tabNames = screen.getAllByRole("tab").map((el) => el.textContent?.trim());
    expect(tabNames).toEqual(["Overview", "Sandbox", "Activity", "Audit Log"]);
    expect(screen.queryByRole("tab", { name: /Schema/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("tab", { name: /Strategies|策略/i })).not.toBeInTheDocument();

    expect("ToolSchemaPanel" in ToolSandboxModule).toBe(false);
    expect("deriveSchemaPreview" in ToolSandboxModule).toBe(false);
    expect(typeof ToolSandboxModule.ToolSandboxPanel).toBe("function");
  });

  it.each(HOSTED_TOOL_ROWS)("renders hosted tool row $id in zh-TW with only code-catalog fields and no invented chrome", async (row) => {
    await i18n.changeLanguage("zh-TW");
    vi.stubEnv("VITE_BFF_MODE", "live");
    vi.stubEnv("VITE_BFF_FALLBACK", "strict");
    liveStatus._reset({ mode: "live", effective: "live", baseUrl: "" });

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes(`/bff/tools/${row.id}`)) return json(row);
      return json({ data: [], items: [] });
    });

    const { container } = render(
      <I18nextProvider i18n={i18n}>
        <MemoryRouter initialEntries={[`/management/tools/${row.id}`]}>
          <Routes>
            <Route path="/management/tools/:id" element={<ToolDetail />} />
          </Routes>
        </MemoryRouter>
      </I18nextProvider>,
    );

    expect(await screen.findByText(row.description)).toBeInTheDocument();

    const expectedCategory =
      row.category === "gateway_builtin" ? "Gateway 內建工具" : "Pantheon 代理工具";
    const expectedSideEffect =
      row.side_effect === "read_only" ? "唯讀" : "只記錄提案供審核，不會套用";
    const expectedRisk = row.risk === "medium" ? "中" : "低";

    expect(screen.getByText(`${expectedCategory} · ${expectedSideEffect}`)).toBeInTheDocument();
    expect(screen.getByText(expectedCategory)).toBeInTheDocument();
    expect(screen.getByText(expectedSideEffect)).toBeInTheDocument();
    expect(screen.getAllByText(expectedRisk).length).toBeGreaterThan(0);
    expect(screen.getAllByText("啟用").length).toBeGreaterThan(0);
    expect(screen.getByText("3")).toBeInTheDocument();

    const tabNames = screen.getAllByRole("tab").map((el) => el.textContent?.trim());
    expect(tabNames).toEqual(["總覽", "沙箱", "活動", "稽核日誌"]);

    const overviewText = container.textContent ?? "";
    for (const bad of [
      "undefined",
      "vundefined",
      "dormant",
      "Tool execution result",
      "testing",
      "負責人",
      "更新時間",
      "版本",
      "Inputs",
      "生命週期",
      "Schema",
      "策略與 Alpha",
      "gateway_builtin",
      "brokered_persona_tool",
      "read_only",
      "records_proposal_never_applied",
    ]) {
      expect(overviewText).not.toContain(bad);
    }

    const sandboxTab = screen.getByRole("tab", { name: "沙箱" });
    fireEvent.pointerDown(sandboxTab);
    fireEvent.mouseDown(sandboxTab);
    fireEvent.pointerUp(sandboxTab);
    fireEvent.mouseUp(sandboxTab);
    fireEvent.click(sandboxTab);

    expect(await screen.findByText(/Tool execution is disabled/i)).toBeInTheDocument();
    const sandboxText = container.textContent ?? "";
    for (const bad of ["undefined", "vundefined", "dormant", "Tool execution result", "testing"]) {
      expect(sandboxText).not.toContain(bad);
    }
  });
});
