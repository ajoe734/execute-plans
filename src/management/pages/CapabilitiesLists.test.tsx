import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { I18nextProvider } from "react-i18next";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { TooltipProvider } from "@/components/ui/tooltip";
import i18n from "@/i18n";
import { liveStatus } from "@/lib/bff-v1/liveStatus";
import {
  SkillsList,
  ToolsList,
  formatSkillStatus,
  formatToolCategory,
  formatToolSideEffect,
} from "./CapabilitiesLists";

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
];

const HOSTED_SKILL_ROWS = [
  {
    id: "trading_room_workspace",
    skill_id: "trading_room_workspace",
    name: "trading_room_workspace",
    description: "Prepare the shared trading-room workspace and its discussion context.",
    caller: "services/control-plane/bff/agora/trading_room/routes/common.py",
    status: "active",
  },
  {
    id: "expert_consult",
    skill_id: "expert_consult",
    name: "expert_consult",
    description: "Prepare a scoped expert consultation with privacy controls.",
    caller: null,
    status: "dormant",
  },
  {
    id: "result_synthesis",
    skill_id: "result_synthesis",
    name: "result_synthesis",
    description: "Combine consultation results while preserving disagreements.",
    caller: null,
    status: "dormant",
  },
  {
    id: "strategy_completeness",
    skill_id: "strategy_completeness",
    name: "strategy_completeness",
    description: "Check whether a strategy specification is complete.",
    caller: null,
    status: "dormant",
  },
];

const FORBIDDEN_STRINGS = [
  "undefined",
  "vundefined",
  "dormant",
  "Tool execution result",
  "testing",
];

const jsonResponse = (body: unknown) =>
  new Response(JSON.stringify(body), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });

describe("CapabilitiesLists with hosted code-catalog rows", () => {
  beforeEach(async () => {
    await i18n.changeLanguage("zh-TW");
    vi.stubEnv("VITE_BFF_MODE", "live");
    vi.stubEnv("VITE_BFF_FALLBACK", "strict");
    liveStatus._reset({ mode: "live", effective: "live", baseUrl: "" });
  });

  afterEach(async () => {
    cleanup();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    liveStatus._reset();
    await i18n.changeLanguage("en-US");
  });

  it("renders SkillsList in zh-TW with only name, status, description, and caller columns and never leaks dormant or empty default columns", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes("/bff/skills")) {
        return jsonResponse({
          data: HOSTED_SKILL_ROWS,
          page_info: { next_page_token: null, total: HOSTED_SKILL_ROWS.length },
          meta: { source: "code_catalog" },
        });
      }
      return jsonResponse({ data: [], items: [] });
    });

    const { container } = render(
      <I18nextProvider i18n={i18n}>
        <TooltipProvider>
          <MemoryRouter initialEntries={["/management/skills"]}>
            <SkillsList />
          </MemoryRouter>
        </TooltipProvider>
      </I18nextProvider>,
    );

    expect(await screen.findByText("trading_room_workspace")).toBeInTheDocument();
    expect(screen.getByText("expert_consult")).toBeInTheDocument();
    expect(screen.getByText("result_synthesis")).toBeInTheDocument();
    expect(screen.getByText("strategy_completeness")).toBeInTheDocument();

    const headers = screen.getAllByRole("columnheader").map((el) => el.textContent?.trim());
    expect(headers).toEqual(["名稱", "狀態", "說明", "呼叫來源"]);

    expect(screen.getAllByText("有現行服務使用")).toHaveLength(1);
    expect(screen.getAllByText("沒有任何現行服務使用")).toHaveLength(3);
    expect(screen.getByText("services/control-plane/bff/agora/trading_room/routes/common.py")).toBeInTheDocument();

    const text = container.textContent ?? "";
    for (const bad of [...FORBIDDEN_STRINGS, "無資料", "風險", "負責人", "更新時間"]) {
      expect(text).not.toContain(bad);
    }
  });

  it("renders ToolsList in zh-TW with only code-catalog columns and translated category and side effect labels", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes("/bff/tools")) {
        return jsonResponse({
          data: HOSTED_TOOL_ROWS,
          page_info: { next_page_token: null, total: HOSTED_TOOL_ROWS.length },
          meta: { source: "code_catalog" },
        });
      }
      return jsonResponse({ data: [], items: [] });
    });

    const { container } = render(
      <I18nextProvider i18n={i18n}>
        <TooltipProvider>
          <MemoryRouter initialEntries={["/management/tools"]}>
            <ToolsList />
          </MemoryRouter>
        </TooltipProvider>
      </I18nextProvider>,
    );

    expect(await screen.findByText("read")).toBeInTheDocument();
    expect(screen.getByText("persona_proposal_submit")).toBeInTheDocument();
    expect(screen.getByText("persona_memory_recall")).toBeInTheDocument();
    expect(screen.getByText("persona_mental_model_read")).toBeInTheDocument();
    expect(screen.getByText("persona_capability_snapshot")).toBeInTheDocument();

    const headers = screen.getAllByRole("columnheader").map((el) => el.textContent?.trim());
    expect(headers).toEqual([
      "名稱",
      "狀態",
      "風險",
      "分類",
      "副作用",
      "說明",
      "使用中的現行交易 Persona",
    ]);

    expect(screen.getAllByText("啟用")).toHaveLength(5);
    expect(screen.getAllByText("低")).toHaveLength(4);
    expect(screen.getAllByText("中")).toHaveLength(1);
    expect(screen.getAllByText("Gateway 內建工具")).toHaveLength(1);
    expect(screen.getAllByText("Pantheon 代理工具")).toHaveLength(4);
    expect(screen.getAllByText("唯讀")).toHaveLength(4);
    expect(screen.getAllByText("只記錄提案供審核，不會套用")).toHaveLength(1);
    expect(screen.getAllByText("3")).toHaveLength(5);

    const text = container.textContent ?? "";
    for (const bad of [
      ...FORBIDDEN_STRINGS,
      "gateway_builtin",
      "brokered_persona_tool",
      "read_only",
      "records_proposal_never_applied",
      "版本",
      "輸入",
      "負責人",
      "更新時間",
    ]) {
      expect(text).not.toContain(bad);
    }
  });

  it("falls back to raw values only for unknown tool category, side effect, and skill status keys", () => {
    const t = i18n.getFixedT("zh-TW");
    expect(formatToolCategory("gateway_builtin", t)).toBe("Gateway 內建工具");
    expect(formatToolCategory("brokered_persona_tool", t)).toBe("Pantheon 代理工具");
    expect(formatToolCategory("custom_unknown_category", t)).toBe("custom_unknown_category");
    expect(formatToolCategory("toString", t)).toBe("toString");
    expect(formatToolCategory(undefined, t)).toBe("—");

    expect(formatToolSideEffect("read_only", t)).toBe("唯讀");
    expect(formatToolSideEffect("records_proposal_never_applied", t)).toBe("只記錄提案供審核，不會套用");
    expect(formatToolSideEffect("custom_side_effect", t)).toBe("custom_side_effect");
    expect(formatToolSideEffect("constructor", t)).toBe("constructor");
    expect(formatToolSideEffect(undefined, t)).toBe("—");

    expect(formatSkillStatus("active", t)).toBe("有現行服務使用");
    expect(formatSkillStatus("dormant", t)).toBe("沒有任何現行服務使用");
    expect(formatSkillStatus("custom_status", t)).toBe("custom_status");
    expect(formatSkillStatus("valueOf", t)).toBe("valueOf");
    expect(formatSkillStatus(undefined, t)).toBe("—");
  });
});
