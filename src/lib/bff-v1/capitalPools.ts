import type {
  CapitalBindingFilters,
  CapitalPool,
  LifecycleState,
  PersonaCapitalBinding,
  PersonaCapitalBindingPersonaRef,
  RiskLevel,
} from "./dto";
import { makeBffError } from "./errors";
import { paths } from "./paths";
import { liveItemsFrom, strictLiveDetail, strictLivePaginatedList, strictLiveRead } from "./domainReads";

type UnknownRecord = Record<string, unknown>;

const RISK_LEVELS: readonly RiskLevel[] = ["info", "low", "medium", "high", "critical"];

const asRecord = (value: unknown): UnknownRecord | undefined =>
  value && typeof value === "object" && !Array.isArray(value) ? value as UnknownRecord : undefined;

const firstArray = <T>(...values: unknown[]): T[] => {
  for (const value of values) {
    if (Array.isArray(value)) return value as T[];
  }
  return [];
};

const asString = (...values: unknown[]): string | undefined => {
  for (const value of values) {
    if (typeof value === "string" && value.trim()) return value.trim();
    if (typeof value === "number" && Number.isFinite(value)) return String(value);
  }
  return undefined;
};

const asNumber = (...values: unknown[]): number | undefined => {
  for (const value of values) {
    if (typeof value === "number" && Number.isFinite(value)) return value;
    if (typeof value === "string" && value.trim()) {
      const parsed = Number(value.replace(/,/g, ""));
      if (Number.isFinite(parsed)) return parsed;
    }
  }
  return undefined;
};

const asFraction = (...values: unknown[]): number | undefined => {
  const value = asNumber(...values);
  if (value === undefined) return undefined;
  return value > 1 ? value / 100 : value;
};

const asRiskLevel = (...values: unknown[]): RiskLevel | undefined => {
  for (const value of values) {
    const risk = String(value ?? "").trim().toLowerCase();
    if ((RISK_LEVELS as readonly string[]).includes(risk)) return risk as RiskLevel;
  }
  return undefined;
};

const normalizeState = (value: unknown): LifecycleState | undefined => {
  const status = String(value ?? "").trim().toLowerCase();
  if (["draft", "new"].includes(status)) return "draft";
  if (["review", "under_review", "rebalancing"].includes(status)) return "review";
  if (["approved"].includes(status)) return "approved";
  if (["paused", "frozen", "restricted", "suspended"].includes(status)) return "paused";
  if (["retired", "archived"].includes(status)) return "retired";
  if (status === "deployed") return "deployed";
  return undefined;
};

const normalizeRisk = (reportedRisk: RiskLevel | undefined, riskBudget: number): RiskLevel => {
  if (reportedRisk) return reportedRisk;
  if (riskBudget >= 0.08) return "critical";
  if (riskBudget >= 0.06) return "high";
  if (riskBudget >= 0.04) return "medium";
  return "low";
};

function unwrapDetailPayload(value: unknown): UnknownRecord | undefined {
  const record = asRecord(value);
  if (!record) return undefined;
  const hasIdentity = record.id !== undefined || record.pool_id !== undefined || record.poolId !== undefined;
  const dataRecord = asRecord(record.data);
  return dataRecord && !hasIdentity ? dataRecord : record;
}

export function normalizeCapitalPool(value: unknown): CapitalPool | undefined {
  const record = unwrapDetailPayload(value);
  if (!record) return undefined;

  const params = asRecord(record.params);
  const poolId = asString(record.pool_id, record.poolId, record.capital_pool_id, record.capitalPoolId);
  const id = poolId ?? asString(record.id, record.ledger_id, record.ledgerId);
  if (!id) return undefined;

  const reportedRiskBudget = asFraction(
    record.riskBudget,
    record.risk_budget,
    record.riskBudgetPct,
    record.risk_budget_pct,
    record.maxDrawdownPct,
    record.max_drawdown_pct,
    params?.riskBudget,
    params?.risk_budget,
  );
  const riskBudget = reportedRiskBudget ?? 0;

  const reportedAllocated = asNumber(
    record.allocated,
    record.capitalAllocation,
    record.capital_allocation,
    record.allocation,
    record.budget,
    record.nav,
    record.totalNav,
    record.total_nav,
    record.aum,
    params?.allocated,
    params?.budget,
  );
  const allocated = reportedAllocated ?? 0;

  const utilizationRatio = asFraction(record.utilizationPct, record.utilization_pct, record.utilizationRate, record.utilization_rate);
  const utilization = asNumber(record.utilization);
  const reportedUtilized = asNumber(
    record.utilized,
    record.used,
    record.capitalUtilized,
    record.capital_utilized,
    record.usedBudget,
    record.used_budget,
    record.exposure,
    record.currentExposure,
    record.current_exposure,
    record.grossExposure,
    record.gross_exposure,
    params?.utilized,
    params?.used,
  ) ?? (utilizationRatio !== undefined && reportedAllocated !== undefined
    ? reportedAllocated * utilizationRatio
    : utilization !== undefined && utilization <= 1 && reportedAllocated !== undefined
      ? reportedAllocated * utilization
      : utilization);
  const utilized = reportedUtilized ?? 0;

  const bindings = firstArray<UnknownRecord>(
    record.bindings,
    record.persona_bindings,
    record.personaBindings,
    record.strategy_bindings,
    record.strategyBindings,
  );
  const bindingCount = asNumber(record.bindingCount, record.binding_count) ?? bindings.length;
  const riskPolicyRef = asString(record.riskPolicyRef, record.risk_policy_ref, record.policy_ref, record.policyRef);
  const status = asString(record.status, record.lifecycleStatus, record.lifecycle_status);
  const reportedCurrency = asString(record.currency, params?.currency);
  const reportedRisk = asRiskLevel(record.risk, record.risk_level, record.riskLevel, params?.risk, params?.risk_level);

  return {
    ...record,
    id,
    poolId: poolId ?? id,
    pool_id: poolId ?? id,
    name: asString(record.name, record.display_name, record.displayName, id) ?? id,
    owner: asString(record.owner, record.owner_id, record.created_by, record.updated_by) ?? "capital",
    updatedAt: asString(record.updatedAt, record.updated_at, record.created_at, record.effective_at) ?? "",
    state: normalizeState(record.state ?? status),
    risk: normalizeRisk(reportedRisk, riskBudget),
    currency: reportedCurrency ?? "USD",
    // Legacy numeric defaults remain for existing callers. Facts panels must
    // not present those defaults as values actually supplied by the owner.
    reportedFields: {
      currency: reportedCurrency !== undefined,
      allocated: reportedAllocated !== undefined,
      utilized: reportedUtilized !== undefined,
      riskBudget: reportedRiskBudget !== undefined,
      risk: reportedRisk !== undefined,
    },
    allocated,
    utilized,
    riskBudget,
    status,
    riskPolicyRef,
    risk_policy_ref: riskPolicyRef,
    bindings: bindings.length ? bindings : undefined,
    bindingCount,
    summary: asString(record.summary, record.description),
  };
}

export function normalizeCapitalPools(values: unknown[]): CapitalPool[] {
  return values
    .map((value) => normalizeCapitalPool(value))
    .filter((value): value is CapitalPool => Boolean(value));
}

export async function listCapitalPools(): Promise<CapitalPool[]> {
  return strictLivePaginatedList<CapitalPool>(
    "capitalPools.list",
    paths.capitalPools(),
    (body) => normalizeCapitalPools(liveItemsFrom<unknown>(body)),
  );
}

export async function getCapitalPool(id: string): Promise<CapitalPool | undefined> {
  return strictLiveDetail<unknown>("capitalPools.get", paths.capitalPool(id)).then(normalizeCapitalPool);
}

function unwrapBindingPayload(value: unknown): UnknownRecord | undefined {
  const record = asRecord(value);
  if (!record) return undefined;
  const hasIdentity =
    record.binding_id !== undefined ||
    record.bindingId !== undefined ||
    record.id !== undefined ||
    record.persona_id !== undefined ||
    record.personaId !== undefined;
  const dataRecord = asRecord(record.data);
  return dataRecord && !hasIdentity ? dataRecord : record;
}

function assertBindingSurfaceAvailable(body: unknown, helperName: string): void {
  const record = asRecord(body);
  const meta = asRecord(record?.meta);
  const surfaces = asRecord(meta?.surfaces);
  if (!surfaces) return;
  for (const key of ["binding_list", "binding_detail", "persona_bindings"] as const) {
    const surface = asRecord(surfaces[key]);
    if (String(surface?.status ?? "").trim().toLowerCase() === "unavailable") {
      const message =
        asString(surface?.message, surface?.reason, surface?.note) ??
        `${helperName}: ${key} surface is unavailable`;
      throw makeBffError({
        code: "BACKEND_UNAVAILABLE",
        message,
      });
    }
  }
}

function normalizePersonaRef(value: unknown): PersonaCapitalBindingPersonaRef | undefined {
  const record = asRecord(value);
  if (!record) return undefined;
  const id = asString(record.persona_id, record.personaId, record.id);
  if (!id) return undefined;
  return {
    ...record,
    id,
    name: asString(record.name, record.display_name, record.displayName),
    archetype: asString(record.archetype),
    status: asString(record.status),
    lifecycleStatus: asString(record.lifecycle_status, record.lifecycleStatus),
    owner: asString(record.owner, record.owner_id, record.ownerId),
  };
}

export function normalizePersonaCapitalBinding(value: unknown): PersonaCapitalBinding | undefined {
  const record = unwrapBindingPayload(value);
  if (!record) return undefined;

  const bindingId = asString(record.binding_id, record.bindingId, record.id);
  if (!bindingId) return undefined;

  const persona = normalizePersonaRef(record.persona);
  const metadata = asRecord(record.metadata);
  const capitalPoolObj = asRecord(record.capital_pool) ?? asRecord(record.capitalPool) ?? asRecord(record.pool);

  const personaId = asString(record.persona_id, record.personaId, persona?.id) ?? "";
  const capitalPoolId = asString(
    record.capital_pool_id,
    record.capitalPoolId,
    record.pool_id,
    record.poolId,
    capitalPoolObj?.pool_id,
    capitalPoolObj?.capital_pool_id,
    capitalPoolObj?.id,
  ) ?? "";

  const personaName = asString(
    record.persona_name,
    record.personaName,
    record.persona_display_name,
    record.personaDisplayName,
    persona?.name,
  );
  const capitalPoolName = asString(
    record.capital_pool_name,
    record.capitalPoolName,
    record.pool_name,
    record.poolName,
    capitalPoolObj?.name,
    capitalPoolObj?.display_name,
    capitalPoolObj?.displayName,
  );
  const capitalSleeveId = asString(record.capital_sleeve_id, record.capitalSleeveId, record.sleeve_id, record.sleeveId);
  const role = asString(record.role) ?? "";
  const allowedDeploymentScope = asString(record.allowed_deployment_scope, record.allowedDeploymentScope, record.scope) ?? "";
  const status = asString(record.status) ?? "";
  const validity = asString(record.validity);

  // Never fabricate a default currency such as "USD" or "$".
  const currency = asString(
    record.currency,
    record.pool_currency,
    record.poolCurrency,
    capitalPoolObj?.currency,
    metadata?.currency,
  );

  const hasNullBudget = record.budget === null;
  const budget = hasNullBudget ? null : asNumber(record.budget, record.allocated, record.capital_allocation);

  const mandate = asString(record.mandate);
  const effectiveFrom = asString(record.effective_from, record.effectiveFrom);
  const effectiveTo = asString(record.effective_to, record.effectiveTo);
  const approvalDecisionId = asString(record.approval_decision_id, record.approvalDecisionId);
  const createdAt = asString(record.created_at, record.createdAt);
  const updatedAt = asString(record.updated_at, record.updatedAt);
  const createdBy = asString(record.created_by, record.createdBy);

  return {
    id: bindingId,
    bindingId,
    binding_id: bindingId,
    personaId,
    persona_id: personaId,
    ...(personaName !== undefined ? { personaName } : {}),
    capitalPoolId,
    capital_pool_id: capitalPoolId,
    ...(capitalPoolName !== undefined ? { capitalPoolName } : {}),
    ...(capitalSleeveId !== undefined ? { capitalSleeveId, capital_sleeve_id: capitalSleeveId } : {}),
    role,
    allowedDeploymentScope,
    allowed_deployment_scope: allowedDeploymentScope,
    status,
    ...(validity !== undefined ? { validity } : {}),
    ...(currency !== undefined ? { currency } : {}),
    ...(budget !== undefined ? { budget } : {}),
    ...(mandate !== undefined ? { mandate } : {}),
    ...(effectiveFrom !== undefined ? { effectiveFrom, effective_from: effectiveFrom } : {}),
    ...(effectiveTo !== undefined ? { effectiveTo, effective_to: effectiveTo } : {}),
    ...(approvalDecisionId !== undefined ? { approvalDecisionId, approval_decision_id: approvalDecisionId } : {}),
    ...(createdAt !== undefined ? { createdAt, created_at: createdAt } : {}),
    ...(updatedAt !== undefined ? { updatedAt, updated_at: updatedAt } : {}),
    ...(createdBy !== undefined ? { createdBy, created_by: createdBy } : {}),
    ...(persona !== undefined ? { persona } : {}),
    ...(metadata !== undefined ? { metadata } : {}),
  };
}

export function normalizePersonaCapitalBindings(values: unknown[]): PersonaCapitalBinding[] {
  return values
    .map((value) => normalizePersonaCapitalBinding(value))
    .filter((value): value is PersonaCapitalBinding => Boolean(value));
}

export async function listCapitalBindings(filters: CapitalBindingFilters = {}): Promise<PersonaCapitalBinding[]> {
  return strictLiveRead<PersonaCapitalBinding[]>(
    "capitalPools.listBindings",
    { method: "GET", path: paths.capitalBindings(filters) },
    (body) => {
      assertBindingSurfaceAvailable(body, "capitalPools.listBindings");
      return normalizePersonaCapitalBindings(liveItemsFrom<unknown>(body));
    },
  );
}

export async function getCapitalBinding(bindingId: string): Promise<PersonaCapitalBinding | undefined> {
  return strictLiveRead<PersonaCapitalBinding | undefined>(
    "capitalPools.getBinding",
    { method: "GET", path: paths.capitalBinding(bindingId) },
    (body) => {
      assertBindingSurfaceAvailable(body, "capitalPools.getBinding");
      return normalizePersonaCapitalBinding(body);
    },
  );
}

export function formatBindingBudget(
  budget?: number | null,
  currency?: string,
  noDataLabel = "—",
): string {
  if (typeof budget !== "number" || !Number.isFinite(budget)) {
    return noDataLabel;
  }
  const amount = Object.is(budget, -0) ? 0 : budget;
  const code = currency?.trim().toUpperCase();
  if (!code) {
    return amount.toLocaleString("en-US");
  }
  const digits = Number.isInteger(amount) ? 0 : 2;
  try {
    return new Intl.NumberFormat("en-US", {
      style: "currency",
      currency: code,
      minimumFractionDigits: digits,
      maximumFractionDigits: digits,
    }).format(amount);
  } catch {
    return `${code} ${amount.toLocaleString("en-US")}`;
  }
}

export const capitalPools = {
  list: listCapitalPools,
  get: getCapitalPool,
  listBindings: listCapitalBindings,
  getBinding: getCapitalBinding,
};
