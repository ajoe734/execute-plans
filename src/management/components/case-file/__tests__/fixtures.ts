import type { CaseFileView } from "@/lib/bff-v1/caseFile";

// BFF-shaped case_file_view fixtures (mirror bff/agora/committee/owner.py projections).
const item = (id: string, kind: string, excerpt: string, mode: string) => ({
  item_id: id, kind, excerpt, source_owner: "memory", source_id: `src-${id}`, retrieval_mode: mode, retrieval_score: 0.8,
});
export const caseFile = {
  case_file_id: "cf-1", digest: "d1", decision_type: "consult", persona_id: "persona-a", composed_at: "2026-11-13T01:00:00Z",
  private_items_withheld: 1,
  groups: {
    facts: { status: "ok", reason: null, items: [item("facts:1", "fact", "BTC funding flipped negative", "structured")], unavailable: [], truncated: false },
    similar_history: { status: "ok", reason: null, items: [item("history:1", "memory_episode", "similar drawdown in Q3", "semantic")], unavailable: [], truncated: false },
    lessons: { status: "ok", reason: null, items: [item("lessons:1", "memory_lesson", "cut size after two stops", "tag_match")], unavailable: [], truncated: false },
    evidence: { status: "unavailable", reason: "evidence_owner_unconfigured", items: [], unavailable: ["evidence"], truncated: false },
  },
};
export const panelView = {
  status: "ok", reason: null, case_file: caseFile,
  contributions: [{ persona_id: "persona-a", event_id: "e2", recommendation: "approve", role: "primary_reviewer",
    claims: [{ claim: "grounded claim", cited_item_ids: ["lessons:1"], unresolved_item_ids: [] },
             { claim: "stray claim", cited_item_ids: [], unresolved_item_ids: ["lessons:ghost"] }] }],
  rejected_contributions: [{ persona_id: "persona-b", contribution_id: "c-2", reason: "claim_uncited", cited: false }],
};
export const packetView = {
  status: "ok", reason: null, case_files: [caseFile],
  decisions: [{ kind: "no_action", status: "no_action", case_file_id: "cf-1", case_file_scope: "persona",
    none_applicable_reason: null, cited_item_ids: ["facts:1"], unresolved_item_ids: [] }],
};

// Synthetic public reasons shaped like the two W48 records; these are not hosted evidence.
export const meetingActionTickets = [
  "rt-action-2062525f1f69efb40a3dee02571203bc",
  "rt-action-ac71eba28b4007b1941a4c4adceab910",
];
export const meetingActionReasons = [
  "缺少可重現的輸入資料與時間範圍，暫不接手。\n請補齊 inputs / universe 後重新提出。",
  "Baseline comparison is missing: retain the W48 baseline before proceeding. <recorded text> & no inferred translation.",
];
export const meetingActionView: CaseFileView = {
  status: "ok",
  case_files: [{ ...caseFile, groups: { ...caseFile.groups,
    meeting_actions: { status: "ok", items: meetingActionTickets.map((id) => ({
      item_id: id, kind: "meeting_action", excerpt: "Recorded W48 follow-up ticket", source_owner: "agora", source_id: id,
    })), unavailable: [], truncated: false },
  } }],
  decisions: [
    ...meetingActionTickets.map((id, n) => ({
      kind: "meeting_action", status: "declined", reason: meetingActionReasons[n],
      case_file_id: "cf-1", cited_item_ids: [id], unresolved_item_ids: [],
    })),
    { kind: "meeting_action", status: "declined", case_file_id: "cf-1", cited_item_ids: [], unresolved_item_ids: [] },
  ],
};
