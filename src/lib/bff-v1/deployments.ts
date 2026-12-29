import type { Deployment, DeploymentStage } from "./dto";
import { paths } from "./paths";
import {
  asRecord,
  firstArray,
  liveDetailFrom,
  liveItemsFrom,
  normalizeDeploymentFields,
  normalizeDeploymentList,
  recordString,
  strictLiveDetail,
  strictLiveList,
  strictLivePaginatedList,
  strictLiveRead,
  type UnknownRecord,
} from "./domainReads";

export async function listDeployments(): Promise<Deployment[]> {
  return strictLivePaginatedList<Deployment>(
    "deployments.list",
    paths.deployments(),
    (body) => normalizeDeploymentList(liveItemsFrom<Deployment>(body)),
  );
}

export async function getDeployment(id: string): Promise<Deployment | undefined> {
  return strictLiveDetail<Deployment>("deployments.get", paths.deployment(id)).then(normalizeDeploymentFields);
}

export async function getDeploymentStages(id: string): Promise<DeploymentStage[]> {
  return strictLiveRead(
    "deploymentStages.forDeployment",
    { method: "GET", path: paths.deployment(id) },
    (body) => {
      const detail = asRecord(liveDetailFrom<UnknownRecord>(body));
      return firstArray(
        detail?.stages,
        detail?.deploymentStages,
        detail?.deployment_stages,
        detail?.stage_history,
      );
    },
  );
}

// Read-only operator inspection views (PKT-007 deployment diff, PKT-008 rollback
// review). Both answer with a top-level payload, not a `data` envelope. Fields
// are kept as the BFF shaped them, `allowedActions` and `meta` included.
export interface DeploymentDiffChange {
  field_path?: string;
  previous_value?: unknown;
  current_value?: unknown;
  change_reason?: string | null;
  change_category?: string;
  risk_tier?: string | null;
}

export interface DeploymentDiff {
  plan_id: string;
  previous_plan_id?: string | null;
  first_deployment?: boolean;
  changes?: DeploymentDiffChange[];
  change_summary?: { total_changes?: number };
  allowedActions?: Record<string, unknown>;
  meta?: UnknownRecord;
}

export interface RollbackReview {
  rollback_id: string;
  target_plan_id?: string | null;
  target_stage?: string | null;
  trigger_reason?: string | null;
  requested_at?: string | null;
  requested_by?: string | null;
  rollback_scope?: unknown;
  affected_bindings?: UnknownRecord[];
  position_impact?: UnknownRecord[];
  trigger_evidence?: unknown;
  allowedActions?: Record<string, unknown>;
  meta?: UnknownRecord;
}

/** Fail closed when a 200 does not identify the object it claims to describe. */
function identifiedPayload<T>(body: unknown, idKey: string): T {
  const record = asRecord(body);
  if (!record || !recordString(record, idKey)) {
    throw new Error(`BFF response is missing ${idKey}`);
  }
  return record as T;
}

export async function getDeploymentDiff(planId: string): Promise<DeploymentDiff> {
  return strictLiveRead(
    "deployments.diff",
    { method: "GET", path: paths.deploymentDiff(planId) },
    (body) => identifiedPayload<DeploymentDiff>(body, "plan_id"),
  );
}

export async function getRollbackReview(rollbackId: string): Promise<RollbackReview> {
  return strictLiveRead(
    "deployments.rollbackReview",
    { method: "GET", path: paths.rollbackReview(rollbackId) },
    (body) => identifiedPayload<RollbackReview>(body, "rollback_id"),
  );
}

/** Rollback record ids of one runtime, used to pick a review to inspect. */
export async function listRuntimeRollbackIds(runtimeId: string): Promise<string[]> {
  return strictLiveList<string>("deployments.runtimeRollbacks", paths.runtimeRollbacks(runtimeId), (body) =>
    liveItemsFrom<UnknownRecord>(body).flatMap((row) => recordString(asRecord(row), "rollback_id", "id") ?? []),
  );
}

export const deployments = {
  list: listDeployments,
  get: getDeployment,
  diff: getDeploymentDiff,
  rollbackReview: getRollbackReview,
  runtimeRollbackIds: listRuntimeRollbackIds,
};

export const deploymentStages = {
  forDeployment: getDeploymentStages,
};
