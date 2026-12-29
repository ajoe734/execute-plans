// FE-QUARTERLY-EVIDENCE-REFS-20261226 - Evidence Packet links on the quarterly ranking tab
import { render, screen } from "@testing-library/react";
import { I18nextProvider } from "react-i18next";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";

import i18n from "@/i18n";
import { adaptQuarterlyRankingRows } from "@/lib/bff-v1/management";
import { defaultQuarterlyFormula, defaultQuarterlyRanking } from "@/lib/v5/management/quarterlyRanking";
import { QuarterlyRankingPage, evidenceRefLinks } from "./QuarterlyRanking";

const mocks = vi.hoisted(() => ({ useV5Live: vi.fn() }));

vi.mock("@/management/pages/v5/useV5Live", () => ({ useV5Live: mocks.useV5Live }));

void i18n.changeLanguage("en-US");

function renderPage(rows: unknown) {
  mocks.useV5Live.mockImplementation((_loader, _deps, opts?: { cacheKey?: string }) => ({
    data: opts?.cacheKey?.includes("recommendations")
      ? []
      : opts?.cacheKey?.includes("formula")
        ? defaultQuarterlyFormula()
        : rows,
    loading: false,
    refresh: vi.fn(),
  }));
  return render(
    <I18nextProvider i18n={i18n}>
      <MemoryRouter initialEntries={["/management/rankings?tab=quarterly"]}>
        <QuarterlyRankingPage />
      </MemoryRouter>
    </I18nextProvider>,
  );
}

const evidenceLinks = () =>
  screen
    .queryAllByRole("link")
    .filter((link) => link.getAttribute("href")?.startsWith("/management/evidence?"))
    .map((link) => [link.textContent, link.getAttribute("href")]);

/** A backend row as served: snake_case `evidence_refs`, passed through the live adapter. */
const backendRows = (...refsPerRow: unknown[][]) =>
  adaptQuarterlyRankingRows({
    items: refsPerRow.map((evidence_refs, index) => {
      const { evidenceRefs: _drop, ...row } = defaultQuarterlyRanking()[index];
      return { ...row, evidence_refs };
    }),
  });

describe("Quarterly Ranking evidence packet links", () => {
  it("links object-shaped refs by ref id and shows their label", () => {
    const { container } = renderPage(
      backendRows([
        { id: "ev-a", ref_id: "ev-a", display_label: "Fill report A" },
        { id: "ev-b" },
        { evidence_ref_id: "ev c", label: "Audit C" },
      ]),
    );

    expect(evidenceLinks()).toEqual([
      ["Fill report A", "/management/evidence?query=ev-a"],
      ["ev-b", "/management/evidence?query=ev-b"],
      ["Audit C", "/management/evidence?query=ev%20c"],
    ]);
    expect(container.innerHTML).not.toMatch(/\[object Object\]|%5Bobject/);
  });

  it("keeps string refs and dedupes by ref id across rows and shapes", () => {
    renderPage(
      backendRows(
        ["ev-a", "ev-b", "ev-b"],
        [{ ref_id: "ev-a", display_label: "Fill report A" }, "ev-b"],
      ),
    );

    expect(evidenceLinks()).toEqual([
      ["Fill report A", "/management/evidence?query=ev-a"],
      ["ev-b", "/management/evidence?query=ev-b"],
    ]);
  });

  it("renders no link for refs without an id", () => {
    renderPage(backendRows([{}, { display_label: "orphan" }, null, "", "[object Object]"]));

    expect(evidenceLinks()).toEqual([]);
  });

  it("reads camelCase evidenceRefs when a row has no raw evidence_refs", () => {
    expect(evidenceRefLinks([{ evidenceRefs: ["ev-a", { ref_id: "ev-b" }] }])).toEqual([
      { id: "ev-a", label: "ev-a" },
      { id: "ev-b", label: "ev-b" },
    ]);
  });
});
