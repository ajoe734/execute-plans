import { cleanJournalFieldText, type EvolutionJournalEntry } from "./evolutionJournalFocus";

export function paperPolicyApproval(entry: EvolutionJournalEntry) {
  // mutation_review projects the chain without decision_mode.
  const record = entry.decision ?? entry.record;
  if (!record || (entry.status ?? record.status) !== "approved") return null;
  if (record.status != null && record.status !== "approved") return null;
  if (record.decision_state != null && record.decision_state !== "approved") return null;
  const { metadata, review_chain: chain } = record;
  if (!metadata || typeof metadata !== "object" || !("paper_only" in metadata)
    || metadata.paper_only !== true || !Array.isArray(chain)) return null;

  // Select the latest approval before checking its mode. A newer human
  // decision must supersede an earlier policy approval in either array order.
  let latest: Record<string, unknown> | undefined;
  for (const step of chain) {
    if (step?.step_type !== "approved") continue;
    if (latest) {
      const previous = Date.parse(cleanJournalFieldText(latest.timestamp));
      const current = Date.parse(cleanJournalFieldText(step.timestamp));
      if (!Number.isFinite(previous) || !Number.isFinite(current)) return null;
      if (current < previous) continue;
    }
    latest = step;
  }
  if (latest?.decision_mode !== "paper_auto_policy") return null;

  return {
    timestamp: cleanJournalFieldText(latest.timestamp),
    policyId: cleanJournalFieldText(latest.actor_id),
    reason: "reason" in metadata ? cleanJournalFieldText(metadata.reason) : "",
  };
}
