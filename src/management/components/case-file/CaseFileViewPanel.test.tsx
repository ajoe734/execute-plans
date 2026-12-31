import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import i18n from "@/i18n";
import { readCaseFileView, type CaseFileView } from "@/lib/bff-v1/caseFile";
import { CaseFileViewPanel } from "./CaseFileViewPanel";
import { caseFile, meetingActionReasons, meetingActionTickets, meetingActionView, packetView, panelView } from "./__tests__/fixtures";

const mrItem = (
  id: string,
  excerpt: string,
  over: Partial<{ kind: string; source_owner: string | null; source_id: string }> = {},
) => ({
  item_id: id,
  kind: over.kind ?? "meeting_action_result",
  excerpt,
  source_owner: "source_owner" in over ? over.source_owner : "research-svc",
  source_id: over.source_id ?? id.split(":").pop() ?? id,
  retrieval_mode: "owner_link",
  retrieval_score: null,
});

const MR_RES_A = "facts:meeting_action_result:rt-action-978778a2e816de5292558b64c31fb79e";
const MR_RES_B = "facts:meeting_action_result:rt-action-c8c0934c075a98f5d94f4bf7f44faacd";
const MR_RES_MT2 = "facts:meeting_action_result:rt-action-ac71eba28b4007b1941a4c4adceab910";
const MR_RES_SHARED = "facts:meeting_action_result:rt-action-shared";
const MR_TICKET_ONLY = "facts:meeting_action_ticket:rt-action-02c80692d05b699eefcffe7e2a8ee4dc";
const MR_TICKET_B = "facts:meeting_action_ticket:rt-action-7b2019c4d1a04a11987e3c5f12a0e3fe";
const MR_TICKET_SHARED = "facts:meeting_action_ticket:rt-action-ticket-shared";

const makeMeetingResultView = (
  decisions: CaseFileView["decisions"],
  extraItems: ReturnType<typeof mrItem>[] = [],
): CaseFileView => ({
  status: "ok",
  case_files: [{
    ...caseFile,
    groups: {
      ...caseFile.groups,
      facts: {
        status: "ok",
        reason: null,
        items: [
          ...caseFile.groups.facts.items,
          mrItem(MR_RES_A, "EXCERPT_MUST_NOT_BECOME_REASON_A"),
          mrItem(MR_RES_B, "EXCERPT_MUST_NOT_BECOME_REASON_B (supplement v5)"),
          mrItem(MR_RES_MT2, "[submitted; persona:p] [awaiting_chair_review; not_adopted] EXCERPT_MT2"),
          mrItem(MR_TICKET_ONLY, "Open ticket only", { kind: "meeting_action_ticket" }),
          ...extraItems,
        ],
        unavailable: [],
        truncated: false,
      },
    },
  }],
  decisions,
});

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

  it.each([
    ["zh-TW", "本次未採取行動 · 引用 2 筆會議成果", "決定原因"],
    ["en-US", "No action this cycle · 2 meeting result(s) cited", "Decision reason"],
  ])("shows readable no_action summary, authorized reason, and both meeting-result citations in %s", async (locale, header, reasonLabel) => {
    await i18n.changeLanguage(locale);
    const reasonText = "等待補件 v5 與基線覆核，暫不調整部位。\n<tag> & keep literal text";
    const view = makeMeetingResultView([
      {
        kind: "no_action",
        status: "no_action",
        case_file_id: "cf-1",
        case_file_scope: "cycle",
        reason: reasonText,
        cited_item_ids: [MR_RES_A, MR_RES_B, "facts:1"],
        unresolved_item_ids: [],
      },
    ]);
    render(<CaseFileViewPanel read={readCaseFileView(view)} scope="p" testId="v" />);
    const row = screen.getByTestId("v-decision-0");
    expect(row.textContent).toContain(header);
    expect(row.textContent).not.toContain("no_action · no_action");
    const reasonEl = within(row).getByTestId("v-decision-0-reason");
    expect(reasonEl.textContent).toBe(`${reasonLabel}: ${reasonText}`);
    expect(reasonEl.querySelector("tag")).toBeNull();
    expect(row.textContent).not.toContain("EXCERPT_MUST_NOT_BECOME_REASON");
    for (const id of [MR_RES_A, MR_RES_B]) {
      fireEvent.click(within(row).getByRole("button", { name: id }));
      expect(document.activeElement?.id).toBe(`cf-p-${id}`);
    }
  });

  it("keeps pending chair-review MT2 wording neutral without claiming approval or trade", () => {
    const view = makeMeetingResultView([
      {
        kind: "no_action",
        status: "no_action",
        case_file_id: "cf-1",
        reason: "MT2 成果仍在待審狀態，本次維持觀望。",
        cited_item_ids: [MR_RES_MT2, "facts:1"],
        unresolved_item_ids: [],
      },
    ]);
    render(<CaseFileViewPanel view={view} scope="p" testId="v" />);
    const row = screen.getByTestId("v-decision-0");
    expect(row.textContent).toContain("本次未採取行動 · 引用 1 筆會議成果");
    expect(within(row).getByTestId("v-decision-0-reason").textContent).toBe(
      "決定原因: MT2 成果仍在待審狀態，本次維持觀望。",
    );
    expect(row.textContent).not.toMatch(/已通過|已核准|已提案|已交易|已調整配置|因果|approved|executed/i);
    fireEvent.click(within(row).getByRole("button", { name: MR_RES_MT2 }));
    expect(document.activeElement?.id).toBe(`cf-p-${MR_RES_MT2}`);
  });

  it("keeps distinct reasons isolated when different decisions cite the same meeting result", () => {
    const view = makeMeetingResultView([
      {
        kind: "meeting_action",
        status: "rejected",
        case_file_id: "cf-1",
        reason: "MEETING_ACTION_REASON_ONLY",
        cited_item_ids: [MR_RES_MT2],
        unresolved_item_ids: [],
      },
      {
        kind: "no_action",
        status: "no_action",
        case_file_id: "cf-1",
        reason: "NO_ACTION_REASON_ONE",
        cited_item_ids: [MR_RES_MT2],
        unresolved_item_ids: [],
      },
      {
        kind: "no_action",
        status: "no_action",
        case_file_id: "cf-1",
        reason: null,
        cited_item_ids: [MR_RES_MT2],
        unresolved_item_ids: [],
      },
    ]);
    render(<CaseFileViewPanel view={view} scope="p" testId="v" />);
    const row0 = screen.getByTestId("v-decision-0");
    const row1 = screen.getByTestId("v-decision-1");
    const row2 = screen.getByTestId("v-decision-2");
    expect(within(row0).getByTestId("v-decision-0-reason").textContent).toBe("決定原因: MEETING_ACTION_REASON_ONLY");
    expect(row0.textContent).not.toContain("NO_ACTION_REASON_ONE");
    expect(within(row1).getByTestId("v-decision-1-reason").textContent).toBe("決定原因: NO_ACTION_REASON_ONE");
    expect(row1.textContent).not.toContain("MEETING_ACTION_REASON_ONLY");
    expect(within(row2).getByTestId("v-decision-2-reason").textContent).toBe("決定原因: 無可顯示的理由");
    expect(row2.textContent).not.toContain("NO_ACTION_REASON_ONE");
    expect(row2.textContent).not.toContain("MEETING_ACTION_REASON_ONLY");
    expect(row2.textContent).not.toContain("EXCERPT_MT2");
    for (const row of [row0, row1, row2]) {
      fireEvent.click(within(row).getByRole("button", { name: MR_RES_MT2 }));
      expect(document.activeElement?.id).toBe(`cf-p-${MR_RES_MT2}`);
    }
  });

  it.each([
    ["zh-TW", "決定原因", "無可顯示的理由", "無適用條目原因"],
    ["en-US", "Decision reason", "No displayable reason", "None-applicable reason"],
  ])("shows explicit no-displayable-reason for legacy/blank/non-string reasons in %s and preserves none_applicable_reason", async (locale, reasonLabel, missingLabel, noneApplicableLabel) => {
    await i18n.changeLanguage(locale);
    const view = makeMeetingResultView([
      {
        kind: "no_action",
        status: "no_action",
        case_file_id: "cf-1",
        cited_item_ids: [MR_RES_A],
        unresolved_item_ids: [],
        none_applicable_reason: "quiet day context",
      },
      {
        kind: "no_action",
        status: "no_action",
        case_file_id: "cf-1",
        reason: null,
        cited_item_ids: [MR_RES_A],
        unresolved_item_ids: [],
      },
      {
        kind: "no_action",
        status: "no_action",
        case_file_id: "cf-1",
        reason: "  \n\t ",
        cited_item_ids: [MR_RES_A],
        unresolved_item_ids: [],
      },
      {
        kind: "no_action",
        status: "no_action",
        case_file_id: "cf-1",
        reason: { text: "BAD_NON_STRING_REASON" } as unknown as string,
        cited_item_ids: [MR_RES_A],
        unresolved_item_ids: [],
      },
    ]);
    render(<CaseFileViewPanel view={view} scope="p" testId="v" />);
    for (let n = 0; n < 4; n += 1) {
      const row = screen.getByTestId(`v-decision-${n}`);
      expect(within(row).getByTestId(`v-decision-${n}-reason`).textContent).toBe(`${reasonLabel}: ${missingLabel}`);
      expect(row.textContent).not.toContain("EXCERPT_MUST_NOT_BECOME_REASON_A");
    }
    expect(screen.getByTestId("v-decision-0").textContent).toContain(`${noneApplicableLabel}: quiet day context`);
    expect(screen.queryByText(/BAD_NON_STRING_REASON/)).toBeNull();
  });

  it("keeps resolved meeting-result display with unresolved badges and blocks unresolved-only rows", () => {
    const view = makeMeetingResultView([
      {
        kind: "no_action",
        status: "no_action",
        case_file_id: "cf-1",
        reason: "HENGYUE_AUTHORIZED_REASON",
        cited_item_ids: [MR_RES_A, MR_RES_A, "facts:1"],
        unresolved_item_ids: ["facts:missing-1", "lessons:missing-2"],
      },
      {
        kind: "no_action",
        status: "no_action",
        case_file_id: "cf-1",
        reason: "UNRESOLVED_ONLY_PRIVATE",
        cited_item_ids: [],
        unresolved_item_ids: ["facts:meeting_action_result:rt-action-gone"],
      },
    ]);
    render(<CaseFileViewPanel view={view} scope="p" testId="v" />);
    const row0 = screen.getByTestId("v-decision-0");
    expect(row0.textContent).toContain("本次未採取行動 · 引用 1 筆會議成果");
    expect(within(row0).getByTestId("v-decision-0-reason").textContent).toBe("決定原因: HENGYUE_AUTHORIZED_REASON");
    expect(within(row0).getByTestId("v-decision-0-unresolved-facts:missing-1")).toBeInTheDocument();
    expect(within(row0).getByTestId("v-decision-0-unresolved-lessons:missing-2")).toBeInTheDocument();

    const row1 = screen.getByTestId("v-decision-1");
    expect(row1.textContent).toContain("no_action · no_action");
    expect(within(row1).queryByTestId("v-decision-1-reason")).toBeNull();
    expect(within(row1).getByTestId("v-decision-1-unresolved-facts:meeting_action_result:rt-action-gone")).toBeInTheDocument();
    expect(screen.queryByText(/UNRESOLVED_ONLY_PRIVATE/)).toBeNull();
  });

  it("checks qualification strictly within the bound case_file_id across case files sharing an item_id", () => {
    const cf1 = {
      ...caseFile,
      case_file_id: "cf-1",
      groups: {
        ...caseFile.groups,
        facts: {
          status: "ok",
          reason: null,
          items: [mrItem(MR_RES_SHARED, "non-qualifying copy", { kind: "fact", source_owner: "memory" })],
          unavailable: [],
          truncated: false,
        },
      },
    };
    const cf2 = {
      ...caseFile,
      case_file_id: "cf-2",
      groups: {
        ...caseFile.groups,
        facts: {
          status: "ok",
          reason: null,
          items: [mrItem(MR_RES_SHARED, "qualifying research-svc copy")],
          unavailable: [],
          truncated: false,
        },
      },
    };
    const view: CaseFileView = {
      status: "ok",
      case_files: [cf1, cf2],
      decisions: [
        {
          kind: "no_action",
          status: "no_action",
          case_file_id: "cf-1",
          reason: "CF1_SHOULD_NOT_LEAK",
          cited_item_ids: [MR_RES_SHARED],
          unresolved_item_ids: [],
        },
        {
          kind: "no_action",
          status: "no_action",
          case_file_id: "cf-2",
          reason: "CF2_AUTHORIZED_REASON",
          cited_item_ids: [MR_RES_SHARED],
          unresolved_item_ids: [],
        },
        {
          kind: "no_action",
          status: "no_action",
          case_file_id: null,
          reason: "UNBOUND_NULL_SHOULD_NOT_LEAK",
          cited_item_ids: [MR_RES_SHARED],
          unresolved_item_ids: [],
        },
        {
          kind: "no_action",
          status: "no_action",
          case_file_id: "",
          reason: "UNBOUND_EMPTY_SHOULD_NOT_LEAK",
          cited_item_ids: [MR_RES_SHARED],
          unresolved_item_ids: [],
        },
      ],
    };
    render(<CaseFileViewPanel view={view} scope="p" testId="v" />);

    expect(screen.getByTestId("v-decision-0").textContent).toContain("no_action · no_action");
    expect(screen.queryByTestId("v-decision-0-reason")).toBeNull();
    expect(screen.queryByText(/CF1_SHOULD_NOT_LEAK/)).toBeNull();

    const row1 = screen.getByTestId("v-decision-1");
    expect(row1.textContent).toContain("本次未採取行動 · 引用 1 筆會議成果");
    expect(within(row1).getByTestId("v-decision-1-reason").textContent).toBe("決定原因: CF2_AUTHORIZED_REASON");
    fireEvent.click(within(row1).getByRole("button", { name: MR_RES_SHARED }));
    expect(document.activeElement?.id).toBe(`cf-p-cf-2-${MR_RES_SHARED}`);

    for (const idx of [2, 3]) {
      expect(screen.getByTestId(`v-decision-${idx}`).textContent).toContain("no_action · no_action");
      expect(screen.queryByTestId(`v-decision-${idx}-reason`)).toBeNull();
    }
    expect(screen.queryByText(/UNBOUND_NULL_SHOULD_NOT_LEAK/)).toBeNull();
    expect(screen.queryByText(/UNBOUND_EMPTY_SHOULD_NOT_LEAK/)).toBeNull();
  });

  it("does not expose reasons for non-qualifying no_action citations or unexpected statuses", () => {
    const view = makeMeetingResultView(
      [
        {
          kind: "no_action",
          status: "no_action",
          case_file_id: "cf-1",
          reason: "NO_ACTION_PRIVATE_NOTE",
          cited_item_ids: ["facts:1"],
          unresolved_item_ids: [],
        },
        {
          kind: "no_action",
          status: "no_action",
          case_file_id: "cf-1",
          reason: "TICKET_ONLY_PRIVATE",
          cited_item_ids: [MR_TICKET_ONLY],
          unresolved_item_ids: [],
        },
        {
          kind: "no_action",
          status: "no_action",
          case_file_id: "cf-1",
          reason: "WRONG_OWNER_MEMORY_PRIVATE",
          cited_item_ids: ["facts:meeting_action_result:rt-wrong-mem"],
          unresolved_item_ids: [],
        },
        {
          kind: "no_action",
          status: "no_action",
          case_file_id: "cf-1",
          reason: "WRONG_OWNER_AGORA_PRIVATE",
          cited_item_ids: ["facts:meeting_action_result:rt-wrong-agora"],
          unresolved_item_ids: [],
        },
        {
          kind: "no_action",
          status: "no_action",
          case_file_id: "cf-1",
          reason: "WRONG_OWNER_NULL_PRIVATE",
          cited_item_ids: ["facts:meeting_action_result:rt-wrong-null"],
          unresolved_item_ids: [],
        },
        {
          kind: "no_action",
          status: "no_action",
          case_file_id: "cf-1",
          reason: "PREFIX_SPOOF_PRIVATE",
          cited_item_ids: ["facts:meeting_action_result:rt-spoof"],
          unresolved_item_ids: [],
        },
        {
          kind: "no_action",
          status: "deferred",
          case_file_id: "cf-1",
          reason: "DEFERRED_STATUS_PRIVATE",
          cited_item_ids: [MR_RES_A],
          unresolved_item_ids: [],
        },
      ],
      [
        mrItem("facts:meeting_action_result:rt-wrong-mem", "wrong owner", { source_owner: "memory" }),
        mrItem("facts:meeting_action_result:rt-wrong-agora", "wrong owner", { source_owner: "agora" }),
        mrItem("facts:meeting_action_result:rt-wrong-null", "wrong owner", { source_owner: null }),
        mrItem("facts:meeting_action_result:rt-spoof", "spoof prefix", { kind: "fact", source_owner: "research-svc" }),
      ],
    );
    render(<CaseFileViewPanel view={view} scope="p" testId="v" />);

    for (const n of [0, 2, 3, 4, 5]) {
      expect(screen.getByTestId(`v-decision-${n}`).textContent).toContain("no_action · no_action");
      expect(screen.queryByTestId(`v-decision-${n}-reason`)).toBeNull();
    }
    expect(screen.getByTestId("v-decision-1").textContent).toContain("本次未採取行動 · 引用 1 筆會議交辦單");
    expect(screen.getByTestId("v-decision-1").textContent).not.toContain("no_action · no_action");
    expect(screen.queryByTestId("v-decision-1-reason")).toBeNull();
    expect(screen.getByTestId("v-decision-6").textContent).toContain("no_action · deferred");
    expect(screen.queryByTestId("v-decision-6-reason")).toBeNull();

    for (const leaked of [
      "NO_ACTION_PRIVATE_NOTE",
      "TICKET_ONLY_PRIVATE",
      "WRONG_OWNER_MEMORY_PRIVATE",
      "WRONG_OWNER_AGORA_PRIVATE",
      "WRONG_OWNER_NULL_PRIVATE",
      "PREFIX_SPOOF_PRIVATE",
      "DEFERRED_STATUS_PRIVATE",
    ]) {
      expect(screen.queryByText(new RegExp(leaked))).toBeNull();
    }
  });

  it.each([
    ["zh-TW", "會議行動 · 已駁回", "決定原因", "本次未採取行動 · 引用 1 筆會議交辦單"],
    ["en-US", "Meeting action · Rejected", "Decision reason", "No action this cycle · 1 meeting action ticket(s) cited"],
  ])("shows readable ticket-only no_action label without leaking or borrowing reasons in %s", async (locale, rejectedLabel, reasonLabel, ticketLabel) => {
    await i18n.changeLanguage(locale);
    const view = makeMeetingResultView([
      {
        kind: "meeting_action",
        status: "rejected",
        case_file_id: "cf-1",
        reason: "ROW0_REJECTED_REASON",
        cited_item_ids: [MR_TICKET_ONLY],
        unresolved_item_ids: [],
      },
      {
        kind: "no_action",
        status: "no_action",
        case_file_id: "cf-1",
        reason: "ROW1_PRIVATE_REASON_MUST_NOT_SHOW",
        cited_item_ids: [MR_TICKET_ONLY],
        unresolved_item_ids: [],
        none_applicable_reason: "no open trade action",
      },
    ]);
    render(<CaseFileViewPanel read={readCaseFileView(view)} scope="p" testId="v" />);

    const row0 = screen.getByTestId("v-decision-0");
    expect(row0.textContent).toContain(rejectedLabel);
    expect(within(row0).getByTestId("v-decision-0-reason").textContent).toBe(`${reasonLabel}: ROW0_REJECTED_REASON`);
    fireEvent.click(within(row0).getByRole("button", { name: MR_TICKET_ONLY }));
    expect(document.activeElement?.id).toBe(`cf-p-${MR_TICKET_ONLY}`);

    const row1 = screen.getByTestId("v-decision-1");
    expect(row1.textContent).toContain(ticketLabel);
    expect(row1.textContent).not.toContain("no_action · no_action");
    expect(within(row1).queryByTestId("v-decision-1-reason")).toBeNull();
    expect(row1.textContent).not.toContain("ROW1_PRIVATE_REASON_MUST_NOT_SHOW");
    expect(row1.textContent).not.toContain("ROW0_REJECTED_REASON");
    expect(row1.textContent).not.toContain("Open ticket only");
    expect(row1.textContent).not.toMatch(/已駁回|已婉拒|已完成|已核准|已交易|待人類|rejected|declined|completed|approved|executed|awaiting human/i);
    expect(row1.textContent).toContain("no open trade action");
    fireEvent.click(within(row1).getByRole("button", { name: MR_TICKET_ONLY }));
    expect(document.activeElement?.id).toBe(`cf-p-${MR_TICKET_ONLY}`);
  });

  it("deduplicates tickets, counts distinct tickets, handles null/empty status, and prioritizes meeting results", () => {
    const view = makeMeetingResultView(
      [
        {
          kind: "no_action",
          status: null,
          case_file_id: "cf-1",
          reason: "DUP_TICKET_PRIVATE",
          cited_item_ids: [MR_TICKET_ONLY, MR_TICKET_ONLY],
          unresolved_item_ids: [],
        },
        {
          kind: "no_action",
          status: "",
          case_file_id: "cf-1",
          reason: "MULTI_TICKET_PRIVATE",
          cited_item_ids: [MR_TICKET_ONLY, MR_TICKET_B],
          unresolved_item_ids: [],
        },
        {
          kind: "no_action",
          status: "no_action",
          case_file_id: "cf-1",
          reason: "RESULT_PRIORITY_REASON",
          cited_item_ids: [MR_RES_A, MR_TICKET_ONLY, "facts:1"],
          unresolved_item_ids: [],
        },
      ],
      [mrItem(MR_TICKET_B, "Second open ticket", { kind: "meeting_action_ticket" })],
    );
    render(<CaseFileViewPanel view={view} scope="p" testId="v" />);

    const row0 = screen.getByTestId("v-decision-0");
    expect(row0.textContent).toContain("本次未採取行動 · 引用 1 筆會議交辦單");
    expect(row0.textContent).not.toContain("no_action ·");
    expect(within(row0).queryByTestId("v-decision-0-reason")).toBeNull();
    expect(screen.queryByText(/DUP_TICKET_PRIVATE/)).toBeNull();

    const row1 = screen.getByTestId("v-decision-1");
    expect(row1.textContent).toContain("本次未採取行動 · 引用 2 筆會議交辦單");
    expect(row1.textContent).not.toContain("no_action ·");
    expect(within(row1).queryByTestId("v-decision-1-reason")).toBeNull();
    expect(screen.queryByText(/MULTI_TICKET_PRIVATE/)).toBeNull();
    for (const id of [MR_TICKET_ONLY, MR_TICKET_B]) {
      fireEvent.click(within(row1).getByRole("button", { name: id }));
      expect(document.activeElement?.id).toBe(`cf-p-${id}`);
    }

    const row2 = screen.getByTestId("v-decision-2");
    expect(row2.textContent).toContain("本次未採取行動 · 引用 1 筆會議成果");
    expect(row2.textContent).not.toContain("會議交辦單");
    expect(row2.textContent).not.toContain("引用 2 筆會議成果");
    expect(within(row2).getByTestId("v-decision-2-reason").textContent).toBe("決定原因: RESULT_PRIORITY_REASON");
  });

  it("enforces strict case_file_id binding and rejects non-qualifying ticket citations without leaking reasons", () => {
    const cf1 = {
      ...caseFile,
      case_file_id: "cf-1",
      groups: {
        ...caseFile.groups,
        facts: {
          status: "ok",
          reason: null,
          items: [
            mrItem(MR_TICKET_SHARED, "non-qualifying copy", { kind: "fact", source_owner: "memory" }),
            mrItem(MR_TICKET_ONLY, "Open ticket only", { kind: "meeting_action_ticket" }),
            mrItem("facts:meeting_action_ticket:rt-wrong-mem", "wrong owner", { kind: "meeting_action_ticket", source_owner: "memory" }),
            mrItem("facts:meeting_action_ticket:rt-wrong-agora", "wrong owner", { kind: "meeting_action_ticket", source_owner: "agora" }),
            mrItem("facts:meeting_action_ticket:rt-wrong-null", "wrong owner", { kind: "meeting_action_ticket", source_owner: null }),
            mrItem("facts:meeting_action_ticket:rt-spoof", "spoof prefix", { kind: "fact", source_owner: "research-svc" }),
          ],
          unavailable: [],
          truncated: false,
        },
      },
    };
    const cf2 = {
      ...caseFile,
      case_file_id: "cf-2",
      groups: {
        ...caseFile.groups,
        facts: {
          status: "ok",
          reason: null,
          items: [mrItem(MR_TICKET_SHARED, "qualifying research-svc ticket", { kind: "meeting_action_ticket" })],
          unavailable: [],
          truncated: false,
        },
      },
    };
    const view: CaseFileView = {
      status: "ok",
      case_files: [cf1, cf2],
      decisions: [
        { kind: "no_action", status: "no_action", case_file_id: "cf-1", reason: "CF1_TICKET_PRIVATE", cited_item_ids: [MR_TICKET_SHARED], unresolved_item_ids: [] },
        { kind: "no_action", status: "no_action", case_file_id: "cf-2", reason: "CF2_TICKET_PRIVATE", cited_item_ids: [MR_TICKET_SHARED], unresolved_item_ids: [] },
        { kind: "no_action", status: "no_action", case_file_id: null, reason: "UNBOUND_NULL_TICKET_PRIVATE", cited_item_ids: [MR_TICKET_SHARED], unresolved_item_ids: [] },
        { kind: "no_action", status: "no_action", case_file_id: "", reason: "UNBOUND_EMPTY_TICKET_PRIVATE", cited_item_ids: [MR_TICKET_SHARED], unresolved_item_ids: [] },
        { kind: "no_action", status: "no_action", case_file_id: "  ", reason: "UNBOUND_SPACE_TICKET_PRIVATE", cited_item_ids: [MR_TICKET_SHARED], unresolved_item_ids: [] },
        { kind: "no_action", status: "no_action", case_file_id: "cf-1", reason: "MEM_TICKET_PRIVATE", cited_item_ids: ["facts:meeting_action_ticket:rt-wrong-mem"], unresolved_item_ids: [] },
        { kind: "no_action", status: "no_action", case_file_id: "cf-1", reason: "AGORA_TICKET_PRIVATE", cited_item_ids: ["facts:meeting_action_ticket:rt-wrong-agora"], unresolved_item_ids: [] },
        { kind: "no_action", status: "no_action", case_file_id: "cf-1", reason: "NULL_OWNER_TICKET_PRIVATE", cited_item_ids: ["facts:meeting_action_ticket:rt-wrong-null"], unresolved_item_ids: [] },
        { kind: "no_action", status: "no_action", case_file_id: "cf-1", reason: "SPOOF_TICKET_PRIVATE", cited_item_ids: ["facts:meeting_action_ticket:rt-spoof"], unresolved_item_ids: [] },
        { kind: "no_action", status: "no_action", case_file_id: "cf-1", reason: "UNRESOLVED_TICKET_PRIVATE", cited_item_ids: [], unresolved_item_ids: ["facts:meeting_action_ticket:rt-gone"] },
        { kind: "no_action", status: "deferred", case_file_id: "cf-1", reason: "DEFERRED_TICKET_PRIVATE", cited_item_ids: [MR_TICKET_ONLY], unresolved_item_ids: [] },
        { kind: "other_kind", status: "no_action", case_file_id: "cf-1", reason: "OTHER_KIND_TICKET_PRIVATE", cited_item_ids: [MR_TICKET_ONLY], unresolved_item_ids: [] },
      ],
    };
    render(<CaseFileViewPanel view={view} scope="p" testId="v" />);

    const row1 = screen.getByTestId("v-decision-1");
    expect(row1.textContent).toContain("本次未採取行動 · 引用 1 筆會議交辦單");
    expect(within(row1).queryByTestId("v-decision-1-reason")).toBeNull();
    fireEvent.click(within(row1).getByRole("button", { name: MR_TICKET_SHARED }));
    expect(document.activeElement?.id).toBe(`cf-p-cf-2-${MR_TICKET_SHARED}`);

    for (const n of [0, 2, 3, 4, 5, 6, 7, 8, 9]) {
      expect(screen.getByTestId(`v-decision-${n}`).textContent).toContain("no_action · no_action");
      expect(screen.queryByTestId(`v-decision-${n}-reason`)).toBeNull();
    }
    expect(screen.getByTestId("v-decision-10").textContent).toContain("no_action · deferred");
    expect(screen.queryByTestId("v-decision-10-reason")).toBeNull();
    expect(screen.getByTestId("v-decision-11").textContent).toContain("other_kind · no_action");
    expect(screen.queryByTestId("v-decision-11-reason")).toBeNull();

    for (const leaked of [
      "CF1_TICKET_PRIVATE",
      "CF2_TICKET_PRIVATE",
      "UNBOUND_NULL_TICKET_PRIVATE",
      "UNBOUND_EMPTY_TICKET_PRIVATE",
      "UNBOUND_SPACE_TICKET_PRIVATE",
      "MEM_TICKET_PRIVATE",
      "AGORA_TICKET_PRIVATE",
      "NULL_OWNER_TICKET_PRIVATE",
      "SPOOF_TICKET_PRIVATE",
      "UNRESOLVED_TICKET_PRIVATE",
      "DEFERRED_TICKET_PRIVATE",
      "OTHER_KIND_TICKET_PRIVATE",
    ]) {
      expect(screen.queryByText(new RegExp(leaked))).toBeNull();
    }
  });
});
