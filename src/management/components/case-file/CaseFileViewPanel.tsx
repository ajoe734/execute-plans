// Case-file view (FE-DECISION-CASE-FILE-VIEWS-20261113).
// Shows the case file a decision/memo was made on (groups -> items with excerpt,
// source, retrieval mode), which items each claim/decision cites, and the reason
// uncited contributions were rejected. Renders only what the BFF returned; an
// unavailable view or group shows its recorded reason, never a blank area.

import { useTranslation } from "react-i18next";

import { Badge } from "@/components/ui/badge";
import type {
  CaseFile, CaseFileCitations, CaseFileDecision, CaseFileGroup, CaseFileItem, CaseFileRead, CaseFileView,
} from "@/lib/bff-v1/caseFile";
import { readCaseFileView } from "@/lib/bff-v1/caseFile";

const anchorId = (scope: string, itemId: string) => `cf-${scope}-${itemId}`;
const dash = (v: unknown) => (v === null || v === undefined || v === "" ? "—" : String(v));

const isVisibleMeetingActionResult = (item: CaseFileItem) =>
  item.kind === "meeting_action_result" && item.source_owner === "research-svc";

const isVisibleMeetingActionTicket = (item: CaseFileItem) =>
  item.kind === "meeting_action_ticket" && item.source_owner === "research-svc";

const boundMeetingCitedCount = (
  cases: CaseFile[],
  d: CaseFileDecision,
  predicate: (item: CaseFileItem) => boolean,
): number => {
  if (typeof d.case_file_id !== "string" || !d.case_file_id.trim()) return 0;
  if (!Array.isArray(d.cited_item_ids) || d.cited_item_ids.length === 0) return 0;
  const targetCase = cases.find((c) => c.case_file_id === d.case_file_id);
  if (!targetCase) return 0;
  const qualifiedIds = new Set<string>();
  for (const group of Object.values(targetCase.groups ?? {})) {
    for (const item of group?.items ?? []) {
      if (predicate(item)) qualifiedIds.add(item.item_id);
    }
  }
  const citedQualified = new Set<string>();
  for (const id of d.cited_item_ids) {
    if (qualifiedIds.has(id)) citedQualified.add(id);
  }
  return citedQualified.size;
};

function DecisionSummary({
  decision: d,
  testId,
  meetingResultCount = 0,
  meetingTicketCount = 0,
}: {
  decision: CaseFileDecision;
  testId: string;
  meetingResultCount?: number;
  meetingTicketCount?: number;
}) {
  const { t } = useTranslation();
  const reason = typeof d.reason === "string" && d.reason.trim() ? d.reason : null;
  if (d.kind === "meeting_action") {
    const statuses = new Map([
      ["declined", t("caseFile.meetingActionDeclined")],
      ["submitted", t("caseFile.meetingActionSubmitted")],
      ["adjudicated", t("caseFile.meetingActionAdjudicated")],
      ["rejected", t("caseFile.meetingActionRejected")],
    ]);
    return (
      <>
        {t("caseFile.meetingAction")} · {statuses.get(d.status ?? "") ?? dash(d.status)}
        {reason || d.status === "declined" || d.status === "rejected" ? (
          <p className="mt-1 whitespace-pre-wrap break-words text-sm [overflow-wrap:anywhere]" data-testid={`${testId}-reason`}>
            <span className="font-medium">{t("caseFile.decisionReason")}: </span>
            <span>{reason ?? t("caseFile.reasonNotRecorded")}</span>
          </p>
        ) : null}
      </>
    );
  }
  const isNoActionStatus = d.status === "no_action" || d.status === null || d.status === undefined || d.status === "";
  if (d.kind === "no_action" && isNoActionStatus && meetingResultCount > 0) {
    return (
      <>
        {t("caseFile.noActionThisCycle")} · {t("caseFile.meetingResultCited", { count: meetingResultCount })}
        <p className="mt-1 whitespace-pre-wrap break-words text-sm [overflow-wrap:anywhere]" data-testid={`${testId}-reason`}>
          <span className="font-medium">{t("caseFile.decisionReason")}: </span>
          <span>{reason ?? t("caseFile.noDisplayableReason")}</span>
        </p>
      </>
    );
  }
  if (d.kind === "no_action" && isNoActionStatus && meetingTicketCount > 0) {
    return (
      <>
        {t("caseFile.noActionThisCycle")} · {t("caseFile.meetingTicketCited", { count: meetingTicketCount })}
      </>
    );
  }
  return <>{dash(d.kind)} · {dash(d.status)}</>;
}

function Unavailable({ reason, testId, title }: { reason?: string | null; testId: string; title?: string }) {
  const { t } = useTranslation();
  return (
    <div role="status" data-testid={testId}
         className="min-w-0 break-words rounded border border-dashed border-border p-2 text-sm text-muted-foreground [overflow-wrap:anywhere]">
      {title ? <span className="mr-1 font-medium text-foreground">{title} ·</span> : null}
      {t("caseFile.unavailable")}
      <span className="ml-2 font-mono text-xs [overflow-wrap:anywhere]" data-testid={`${testId}-reason`}>
        ({reason || t("caseFile.reasonNotRecorded")})
      </span>
    </div>
  );
}

function Citations({ resolve, c, testId }: {
  /** Per-item scope lookup; null when the target case file / item is unavailable. */
  resolve: (id: string) => string | null; c: CaseFileCitations; testId: string;
}) {
  const { t } = useTranslation();
  const jump = (id: string) => {
    const sc = resolve(id);
    const el = sc === null ? null : document.getElementById(anchorId(sc, id));
    el?.scrollIntoView?.({ block: "nearest" });
    el?.focus?.();
  };
  if (c.cited_item_ids.length === 0 && c.unresolved_item_ids.length === 0) {
    return <span data-testid={`${testId}-uncited`} className="text-xs text-destructive">{t("caseFile.uncited")}</span>;
  }
  return (
    <span data-testid={`${testId}-cites`} className="inline-flex max-w-full flex-wrap gap-1 text-xs">
      {c.cited_item_ids.map((id) => resolve(id) === null ? (
        <span key={id} data-testid={`${testId}-unavailable-${id}`}
              className="max-w-full rounded border border-destructive px-1 text-left font-mono text-destructive [overflow-wrap:anywhere]"
              title={t("caseFile.unresolvedHint")}>
          {id} · {t("caseFile.unresolved")}
        </span>
      ) : (
        <button key={id} type="button" onClick={() => jump(id)} data-testid={`${testId}-cite-${id}`}
                className="max-w-full rounded border border-border px-1 text-left font-mono underline [overflow-wrap:anywhere]">
          {id}
        </button>
      ))}
      {c.unresolved_item_ids.map((id) => (
        <span key={id} data-testid={`${testId}-unresolved-${id}`}
              className="max-w-full rounded border border-destructive px-1 text-left font-mono text-destructive [overflow-wrap:anywhere]"
              title={t("caseFile.unresolvedHint")}>
          {id} · {t("caseFile.unresolved")}
        </span>
      ))}
    </span>
  );
}

function Group({ scope, name, group }: { scope: string; name: string; group: CaseFileGroup }) {
  const { t } = useTranslation();
  const tid = `case-file-group-${scope}-${name}`;
  const unavailable = group.unavailable.map((u) => (typeof u === "string" ? u : JSON.stringify(u)));
  return (
    <section data-testid={tid} className="space-y-1">
      <div className="flex items-center gap-2">
        <h5 className="text-sm font-medium">{name}</h5>
        {group.status ? <Badge variant="outline" data-testid={`${tid}-status`}>{group.status}</Badge> : null}
        {group.truncated ? <Badge variant="outline">{t("caseFile.truncated")}</Badge> : null}
      </div>
      {group.items.length === 0 ? (
        <Unavailable testId={`${tid}-empty`} reason={group.reason ?? group.status} />
      ) : (
        <ul className="space-y-1">
          {group.items.map((i) => (
            <li key={i.item_id} id={anchorId(scope, i.item_id)} tabIndex={-1}
                data-testid={`case-file-item-${scope}-${i.item_id}`}
                className="min-w-0 break-words rounded border border-border p-2 text-sm [overflow-wrap:anywhere]">
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <code className="min-w-0 break-words [overflow-wrap:anywhere]">{i.item_id}</code>
                <Badge variant="outline">{dash(i.kind)}</Badge>
                <span data-testid={`case-file-item-${scope}-${i.item_id}-mode`}>
                  {t("caseFile.retrieval")}: {dash(i.retrieval_mode)}
                  {i.retrieval_score != null ? ` (${i.retrieval_score})` : ""}
                </span>
                <span data-testid={`case-file-item-${scope}-${i.item_id}-source`}>
                  {t("caseFile.source")}: {dash(i.source_owner)} / {dash(i.source_id)}
                </span>
              </div>
              <p className="mt-1 [overflow-wrap:anywhere]">{dash(i.excerpt)}</p>
            </li>
          ))}
        </ul>
      )}
      {group.items.length > 0 && group.reason ? (
        <p className="text-xs text-muted-foreground">{t("caseFile.groupReason")}: {group.reason}</p>
      ) : null}
      {unavailable.length > 0 ? (
        <p className="text-xs text-muted-foreground" data-testid={`${tid}-unavailable`}>
          {t("caseFile.unavailableParts")}: {unavailable.join(", ")}
        </p>
      ) : null}
    </section>
  );
}

function Case({ scope, c }: { scope: string; c: CaseFile }) {
  const { t } = useTranslation();
  return (
    <div data-testid={`case-file-${scope}`} className="space-y-2">
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <code data-testid={`case-file-${scope}-id`}>{c.case_file_id}</code>
        <span>{dash(c.decision_type)}</span>
        <span>{dash(c.composed_at)}</span>
        {c.private_items_withheld ? (
          <Badge variant="outline" data-testid={`case-file-${scope}-withheld`}>
            {t("caseFile.privateWithheld", { count: c.private_items_withheld })}
          </Badge>
        ) : null}
      </div>
      {Object.entries(c.groups).map(([name, g]) => <Group key={name} scope={scope} name={name} group={g} />)}
    </div>
  );
}

export function CaseFileViewPanel({
  view, read, scope, testId = "case-file-view",
}: {
  /** Raw `case_file_view` value as returned by the BFF (memo/session). */
  view?: unknown;
  /** Alternatively an already-read result (packet detail). */
  read?: CaseFileRead;
  /** Unique scope for DOM ids so several views can coexist on one page. */
  scope: string;
  testId?: string;
}) {
  const { t } = useTranslation();
  const result = read ?? readCaseFileView(view);
  if (result.state === "unavailable") {
    return <Unavailable testId={`${testId}-unavailable`} reason={result.reason} title={t("caseFile.title")} />;
  }
  const v: CaseFileView = result.view;
  const cases = Array.isArray(v.case_files) ? v.case_files : v.case_file ? [v.case_file] : [];
  const citeScope = (c: CaseFile) => (cases.length > 1 ? `${scope}-${c.case_file_id}` : scope);
  // Each cited item resolves separately. A decision bound to a case_file_id only
  // resolves inside that case file; unbound claims use the first case holding the item.
  const hasItem = (c: CaseFile, id: string) =>
    Object.values(c.groups).some((g) => g.items.some((i) => i.item_id === id));
  const resolverFor = (boundId?: string | null) => (id: string): string | null => {
    const pool = boundId ? cases.filter((c) => c.case_file_id === boundId) : cases;
    const hit = pool.find((c) => hasItem(c, id));
    return hit ? citeScope(hit) : null;
  };
  const cite = (c: CaseFileCitations, tid: string, boundId?: string | null) => (
    <Citations resolve={resolverFor(boundId)} c={c} testId={tid} />
  );
  return (
    <div data-testid={testId} className="space-y-3">
      <h4 className="text-sm font-medium">{t("caseFile.title")}</h4>
      {cases.map((c) => <Case key={c.case_file_id} scope={citeScope(c)} c={c} />)}

      {v.decisions && v.decisions.length > 0 ? (
        <section data-testid={`${testId}-decisions`}>
          <h5 className="text-sm font-medium">{t("caseFile.decisions")}</h5>
          <ul className="space-y-1">
            {v.decisions.map((d, n) => (
              <li key={n} data-testid={`${testId}-decision-${n}`} className="min-w-0 break-words text-sm [overflow-wrap:anywhere]">
                <DecisionSummary
                  decision={d}
                  testId={`${testId}-decision-${n}`}
                  meetingResultCount={boundMeetingCitedCount(cases, d, isVisibleMeetingActionResult)}
                  meetingTicketCount={boundMeetingCitedCount(cases, d, isVisibleMeetingActionTicket)}
                />
                {" "}{cite(d, `${testId}-decision-${n}`, d.case_file_id)}
                {d.none_applicable_reason ? (
                  <span className="ml-2 text-xs text-muted-foreground">
                    {t("caseFile.noneApplicable")}: {d.none_applicable_reason}
                  </span>
                ) : null}
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {v.contributions && v.contributions.length > 0 ? (
        <section data-testid={`${testId}-contributions`}>
          <h5 className="text-sm font-medium">{t("caseFile.contributions")}</h5>
          <ul className="space-y-2">
            {v.contributions.map((c, n) => (
              <li key={c.event_id ?? n} data-testid={`${testId}-contribution-${n}`} className="text-sm">
                <p className="text-xs">
                  <code>{dash(c.persona_id)}</code> · {dash(c.role)} · {dash(c.recommendation)}
                </p>
                <ul className="ml-3 list-disc space-y-1">
                  {c.claims.map((cl, k) => (
                    <li key={k} data-testid={`${testId}-contribution-${n}-claim-${k}`}>
                      {dash(cl.claim)} {cite(cl, `${testId}-contribution-${n}-claim-${k}`)}
                    </li>
                  ))}
                </ul>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {v.rejected_contributions && v.rejected_contributions.length > 0 ? (
        <section data-testid={`${testId}-rejected`}>
          <h5 className="text-sm font-medium">{t("caseFile.rejected")}</h5>
          <ul className="space-y-1">
            {v.rejected_contributions.map((r, n) => (
              <li key={`${r.contribution_id}-${n}`} data-testid={`${testId}-rejected-${n}`}
                  className="text-sm text-destructive">
                <code>{dash(r.persona_id)}</code> / <code>{dash(r.contribution_id)}</code>
                {" · "}{t("caseFile.rejectionReason")}: <span data-testid={`${testId}-rejected-${n}-reason`}>{dash(r.reason)}</span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
