import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import "@/i18n";
import i18n from "@/i18n";
import { readCaseFileView } from "@/lib/bff-v1/caseFile";
import { CaseFileViewPanel } from "./CaseFileViewPanel";
import { caseFile, meetingActionReasons, meetingActionTickets, meetingActionView, packetView, panelView } from "./__tests__/fixtures";

afterEach(async () => { cleanup(); await i18n.changeLanguage("zh-TW"); });

describe("CaseFileViewPanel", () => {
  it.each([
    ["zh-TW", "會議行動 · 已婉拒", "決定原因", "未記錄原因"],
    ["en-US", "Meeting action · Declined", "Decision reason", "no reason recorded"],
  ])("keeps each public reason and citation on its own row in %s", async (locale, label, reasonLabel, missing) => {
    await i18n.changeLanguage(locale);
    render(<CaseFileViewPanel read={readCaseFileView(meetingActionView)} scope="p" testId="v" />);
    meetingActionReasons.forEach((reason, n) => {
      const row = screen.getByTestId(`v-decision-${n}`);
      expect(row.textContent).toContain(label);
      const explanation = within(row).getByTestId(`v-decision-${n}-reason`);
      expect(explanation.textContent).toBe(`${reasonLabel}: ${reason}`);
      expect(row.textContent).not.toContain(meetingActionReasons[1 - n]);
      expect(explanation.querySelector("recorded")).toBeNull();
      fireEvent.click(within(row).getByRole("button", { name: meetingActionTickets[n] }));
      expect(document.activeElement?.id).toBe(`cf-p-${meetingActionTickets[n]}`);
    });
    expect(screen.getByTestId("v-decision-2-reason").textContent).toBe(`${reasonLabel}: ${missing}`);
    expect(screen.getByTestId("case-file-p-withheld")).toBeInTheDocument();
  });

  it.each([
    ["zh-TW", ["已婉拒", "已提交", "已裁定", "已駁回"]],
    ["en-US", ["Declined", "Submitted", "Adjudicated", "Rejected"]],
  ])("distinguishes known dispositions and preserves unknown ones in %s", async (locale, labels) => {
    await i18n.changeLanguage(locale);
    const statuses = ["declined", "submitted", "adjudicated", "rejected", "future_status"];
    render(<CaseFileViewPanel view={{ ...packetView, decisions: statuses.map((status) => ({
      kind: "meeting_action", status, reason: null, cited_item_ids: [], unresolved_item_ids: [],
    })) }} scope="p" testId="v" />);
    statuses.forEach((status, n) => {
      expect(screen.getByTestId(`v-decision-${n}`).textContent).toContain(labels[n] ?? status);
      expect(screen.queryByTestId(`v-decision-${n}-reason`) !== null).toBe(status === "declined" || status === "rejected");
    });
  });

  it("handles blank historical reasons and keeps none-applicable and unrelated decisions", () => {
    render(<CaseFileViewPanel view={{ ...packetView, decisions: [
      { kind: "meeting_action", status: "rejected", reason: "  \n", none_applicable_reason: "no relevant evidence", cited_item_ids: [], unresolved_item_ids: [] },
      { kind: "no_action", status: "no_action", reason: "not a meeting action reason", none_applicable_reason: "no applicable items", cited_item_ids: ["facts:1"], unresolved_item_ids: [] },
    ] }} scope="p" testId="v" />);
    expect(screen.getByTestId("v-decision-0-reason").textContent).toContain("未記錄原因");
    expect(screen.getByTestId("v-decision-0").textContent).toContain("無適用條目原因: no relevant evidence");
    expect(screen.getByTestId("v-decision-1").textContent).toContain("no_action · no_action");
    expect(screen.getByTestId("v-decision-1").textContent).toContain("無適用條目原因: no applicable items");
    expect(screen.queryByText("not a meeting action reason")).toBeNull();
  });

  it("shows groups with excerpt, source and retrieval mode", () => {
    render(<CaseFileViewPanel view={panelView} scope="m" testId="v" />);
    const g = screen.getByTestId("case-file-group-m-similar_history");
    expect(g.textContent).toContain("similar drawdown in Q3");
    expect(screen.getByTestId("case-file-item-m-history:1-mode").textContent).toContain("semantic");
    expect(screen.getByTestId("case-file-item-m-history:1-source").textContent).toContain("src-history:1");
    expect(screen.getByTestId("case-file-m-withheld")).toBeInTheDocument();
  });

  it("shows the recorded reason for an unavailable group instead of a blank area", () => {
    render(<CaseFileViewPanel view={panelView} scope="m" testId="v" />);
    expect(screen.getByTestId("case-file-group-m-evidence-empty-reason").textContent).toContain("evidence_owner_unconfigured");
  });

  it("links each claim to the cited items and flags uncited/unresolved ones", () => {
    render(<CaseFileViewPanel view={panelView} scope="m" testId="v" />);
    const claim0 = screen.getByTestId("v-contribution-0-claim-0");
    fireEvent.click(within(claim0).getByTestId("v-contribution-0-claim-0-cite-lessons:1"));
    expect(document.activeElement?.id).toBe("cf-m-lessons:1");
    const claim1 = screen.getByTestId("v-contribution-0-claim-1");
    expect(within(claim1).getByTestId("v-contribution-0-claim-1-unresolved-lessons:ghost")).toBeInTheDocument();
  });

  it("shows the reason of a rejected uncited contribution", () => {
    render(<CaseFileViewPanel view={panelView} scope="m" testId="v" />);
    expect(screen.getByTestId("v-rejected-0-reason").textContent).toBe("claim_uncited");
  });

  it("shows packet decisions with their citations", () => {
    render(<CaseFileViewPanel view={packetView} scope="p" testId="v" />);
    expect(screen.getByTestId("v-decision-0-cite-facts:1")).toBeInTheDocument();
  });

  it("fails closed with the recorded reason when the view is unavailable or missing", () => {
    const { rerender } = render(<CaseFileViewPanel view={{ status: "unavailable", reason: "no_case_file_recorded", case_file: null }} scope="m" testId="v" />);
    expect(screen.getByTestId("v-unavailable-reason").textContent).toContain("no_case_file_recorded");
    rerender(<CaseFileViewPanel view={undefined} scope="m" testId="v" />);
    expect(screen.getByTestId("v-unavailable-reason").textContent).toContain("case_file_view_not_returned");
  });

  it("honors decision.case_file_id when several case files share an item_id", () => {
    const cf2 = { ...caseFile, case_file_id: "cf-2" };
    const view = { status: "ok", case_files: [caseFile, cf2], decisions: [
      { kind: "a", status: "x", case_file_id: "cf-2", cited_item_ids: ["facts:1"], unresolved_item_ids: [] },
      { kind: "b", status: "x", case_file_id: "cf-9", cited_item_ids: ["facts:1"], unresolved_item_ids: [] },
    ] };
    render(<CaseFileViewPanel view={view} scope="p" testId="v" />);
    fireEvent.click(screen.getByTestId("v-decision-0-cite-facts:1"));
    expect(document.activeElement?.id).toBe("cf-p-cf-2-facts:1");
    expect(screen.queryByTestId("v-decision-1-cite-facts:1")).toBeNull();
    expect(screen.getByTestId("v-decision-1-unavailable-facts:1")).toBeInTheDocument();
  });
});
