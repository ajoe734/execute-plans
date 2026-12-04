import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { I18nextProvider } from "react-i18next";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import i18n from "@/i18n";
import { liveStatus } from "@/lib/bff-v1/liveStatus";
import { SkillDetail } from "./SkillDetail";

const ROWS = [
  { id: "trading_room_workspace", skill_id: "trading_room_workspace", name: "trading_room_workspace", description: "Prepare the shared trading-room workspace and its discussion context.", caller: "services/control-plane/bff/agora/trading_room/routes/common.py", status: "active" },
  { id: "expert_consult", skill_id: "expert_consult", name: "expert_consult", description: "Consult an expert.", caller: null, status: "dormant" },
  { id: "result_synthesis", skill_id: "result_synthesis", name: "result_synthesis", description: "Synthesize results.", caller: null, status: "dormant" },
  { id: "strategy_completeness", skill_id: "strategy_completeness", name: "strategy_completeness", description: "Check strategy completeness.", caller: null, status: "dormant" },
];

const json = (body: unknown) =>
  new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });

describe("SkillDetail with code-catalog rows", () => {
  beforeEach(async () => {
    await i18n.changeLanguage("en-US");
    vi.stubEnv("VITE_BFF_MODE", "live");
    vi.stubEnv("VITE_BFF_FALLBACK", "strict");
    liveStatus._reset({ mode: "live", effective: "live", baseUrl: "" });
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    liveStatus._reset();
  });

  it.each(ROWS)("renders $id without invented values", async (row) => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes(`/bff/skills/${row.id}`)) return json(row);
      return json({ data: [], items: [] });
    });
    const { container } = render(
      <I18nextProvider i18n={i18n}>
        <MemoryRouter initialEntries={[`/management/skills/${row.id}`]}>
          <Routes>
            <Route path="/management/skills/:id" element={<SkillDetail />} />
          </Routes>
        </MemoryRouter>
      </I18nextProvider>,
    );
    expect(await screen.findByText(row.description)).toBeInTheDocument();
    const label = row.status === "active" ? "Used by a live service" : "Not used by any live service";
    expect(screen.getAllByText(label).length).toBeGreaterThan(0);
    if (row.caller) expect(screen.getByText(row.caller)).toBeInTheDocument();
    const text = container.textContent ?? "";
    for (const bad of ["undefined", "Archetype", "ev_correctness", "Hallucinated source URL", "trainer/", "Capture macro regime"]) {
      expect(text).not.toContain(bad);
    }
  });
});
