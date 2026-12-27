// CapitalPool ↔ Persona binding matrix plus read-only CP-03/CP-04 views.
import { useEffect, useState, type FormEvent } from "react";
import { Link, useLocation, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { AlertTriangle, Inbox, ShieldAlert } from "lucide-react";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Input } from "@/components/ui/input";
import { bffV1, formatBindingBudget } from "@/lib/bff-v1";
import type { PersonaCapitalBinding, Strategy } from "@/lib/bff-v1";
import { BffError } from "@/lib/bff-v1/errors";
import { isNoPermissionError, noPermissionSurface } from "@/lib/bff-v1/permissionState";
import { NoPermissionState } from "@/platform/components/NoPermissionState";
import { DataTable } from "@/platform/components/DataTable";
import { PageBody, PageHeader } from "@/platform/components/PageHeader";
import { Field, Section } from "@/management/pages/ObjectDetailLayout";
import { useT } from "@/platform/hooks";
import { tradeJourneyHref } from "@/management/navigation/tradeJourneyLinks";

function formatEffectiveWindow(effectiveFrom?: string, effectiveTo?: string): string | undefined {
  if (!effectiveFrom && !effectiveTo) return undefined;
  return `${effectiveFrom ?? "—"} → ${effectiveTo ?? "—"}`;
}

function isBindingNotFoundError(err: unknown): boolean {
  return err instanceof BffError && (err.status === 404 || err.code === "RESOURCE_NOT_FOUND");
}

function isBindingPermissionError(err: unknown): boolean {
  return (
    err instanceof BffError &&
    (err.status === 401 ||
      err.status === 403 ||
      err.code === "AUTH_REQUIRED" ||
      err.code === "TOKEN_EXPIRED" ||
      err.code === "PERMISSION_DENIED" ||
      err.code === "CAPABILITY_MISSING" ||
      err.code === "TENANT_SCOPE_MISMATCH")
  );
}

type BindingListLoadState =
  | { status: "loading" }
  | { status: "ready" }
  | { status: "no_permission"; surface?: string }
  | { status: "error"; message: string };

type BindingDetailLoadState =
  | { status: "loading" }
  | { status: "ready"; binding: PersonaCapitalBinding }
  | { status: "not_found" }
  | { status: "no_permission"; surface?: string }
  | { status: "permission_error"; message: string }
  | { status: "error"; message: string };

export interface BindingsMatrixProps {
  poolId: string;
  poolCurrency?: string;
  bindings?: PersonaCapitalBinding[];
  bindingsStatus?: "loading" | "ready" | "error";
  strategies?: Strategy[];
}

export const BindingsMatrix = ({
  poolId,
  poolCurrency,
  bindings = [],
  bindingsStatus = "ready",
}: BindingsMatrixProps) => {
  const t = useT();
  const location = useLocation();
  const noData = t("common.noData");

  return (
    <Card className="p-4 space-y-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <div className="text-sm font-semibold">{t("capitalPool.bindings.title")}</div>
          <div className="text-xs text-muted-foreground">
            {t("capitalPool.bindings.hint", { pool: poolId })}
          </div>
        </div>
        <Link
          to={`/management/bindings?capital_pool_id=${encodeURIComponent(poolId)}`}
          className="text-xs text-primary hover:underline"
        >
          {t("capitalPool.bindings.viewAll")}
        </Link>
      </div>

      {bindingsStatus === "loading" && (
        <div className="text-xs text-muted-foreground py-6 text-center">{t("common.loading")}</div>
      )}

      {bindingsStatus === "error" && (
        <div className="text-xs text-muted-foreground py-6 text-center">{t("status.unavailable")}</div>
      )}

      {bindingsStatus === "ready" && bindings.length === 0 && (
        <div className="text-xs text-muted-foreground py-6 text-center">{t("empty.none")}</div>
      )}

      {bindingsStatus === "ready" && bindings.length > 0 && (
        <div className="space-y-1.5">
          {bindings.map((b) => {
            const windowText = formatEffectiveWindow(b.effectiveFrom, b.effectiveTo);
            const personaLabel = b.personaName?.trim() || b.personaId;
            return (
              <div
                key={b.id}
                data-testid="pool-binding-row"
                className="w-full flex flex-wrap items-center justify-between gap-3 p-2.5 rounded-md border border-border hover:bg-muted/40"
              >
                <div className="min-w-0 flex-1 space-y-0.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <Link
                      to={`/management/bindings/${encodeURIComponent(b.id)}`}
                      className="text-sm font-medium text-primary hover:underline text-mono"
                    >
                      {b.id}
                    </Link>
                    {b.role && <Badge variant="outline" className="text-[10px]">{b.role}</Badge>}
                    {b.allowedDeploymentScope && (
                      <Badge variant="outline" className="text-[10px] uppercase">{b.allowedDeploymentScope}</Badge>
                    )}
                    {b.status && <Badge variant="secondary" className="text-[10px] uppercase">{b.status}</Badge>}
                    {b.validity && <Badge variant="outline" className="text-[10px]">{b.validity}</Badge>}
                  </div>
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-muted-foreground">
                    <span>
                      {t("capitalPool.bindings.fields.persona")}:{" "}
                      {b.personaId ? (
                        <Link
                          to={`/management/personas/${encodeURIComponent(b.personaId)}`}
                          className="text-primary hover:underline"
                        >
                          {personaLabel}
                        </Link>
                      ) : (
                        noData
                      )}
                      {b.personaName && b.personaId && b.personaName !== b.personaId && (
                        <span className="ml-1 text-mono text-[10px]">({b.personaId})</span>
                      )}
                    </span>
                    <span className="text-mono">
                      {t("capitalPool.bindings.fields.budget")}: {formatBindingBudget(b.budget, b.currency ?? poolCurrency, noData)}
                    </span>
                    {windowText && <span className="text-mono text-[10px]">{windowText}</span>}
                  </div>
                </div>
                {b.personaId && (
                  <Link
                    aria-label={`${b.personaId} trade journeys`}
                    to={tradeJourneyHref(location, { personaId: b.personaId }, `Capital pool ${poolId}`)}
                    className="shrink-0 text-[11px] text-primary hover:underline"
                  >
                    {t("nav.tradeJourneys", { defaultValue: "Trade Journeys" })}
                  </Link>
                )}
              </div>
            );
          })}
        </div>
      )}
    </Card>
  );
};

export const CapitalBindingsList = () => {
  const t = useT();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const personaId = params.get("persona_id")?.trim() || undefined;
  const capitalPoolId = params.get("capital_pool_id")?.trim() || undefined;
  const role = params.get("role")?.trim() || undefined;
  const validity = params.get("validity")?.trim() || undefined;
  const filterKey = [personaId ?? "", capitalPoolId ?? "", role ?? "", validity ?? ""].join("|");

  const [personaInput, setPersonaInput] = useState(personaId ?? "");
  const [poolInput, setPoolInput] = useState(capitalPoolId ?? "");
  const [validityInput, setValidityInput] = useState(validity ?? "");
  const [rows, setRows] = useState<PersonaCapitalBinding[]>([]);
  const [loadState, setLoadState] = useState<BindingListLoadState>({ status: "loading" });
  const [reloadNonce, setReloadNonce] = useState(0);

  useEffect(() => {
    setPersonaInput(personaId ?? "");
    setPoolInput(capitalPoolId ?? "");
    setValidityInput(validity ?? "");
  }, [personaId, capitalPoolId, validity]);

  useEffect(() => {
    let cancelled = false;
    setRows([]);
    setLoadState({ status: "loading" });
    bffV1.capitalPools
      .listBindings({
        persona_id: personaId,
        capital_pool_id: capitalPoolId,
        role,
        validity,
      })
      .then((items) => {
        if (cancelled) return;
        setRows(items);
        setLoadState({ status: "ready" });
      })
      .catch((err) => {
        if (cancelled) return;
        setRows([]);
        if (isNoPermissionError(err)) {
          setLoadState({ status: "no_permission", surface: noPermissionSurface(err) });
          return;
        }
        setLoadState({
          status: "error",
          message: err instanceof Error ? err.message : String(err),
        });
      });
    return () => {
      cancelled = true;
    };
  }, [filterKey, personaId, capitalPoolId, role, validity, reloadNonce]);

  const applyFilters = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const next = new URLSearchParams();
    if (personaInput.trim()) next.set("persona_id", personaInput.trim());
    if (poolInput.trim()) next.set("capital_pool_id", poolInput.trim());
    if (role) next.set("role", role);
    if (validityInput.trim()) next.set("validity", validityInput.trim());
    setParams(next, { replace: true });
  };

  const clearFilters = () => {
    setPersonaInput("");
    setPoolInput("");
    setValidityInput("");
    setParams(new URLSearchParams(), { replace: true });
  };

  const noData = t("common.noData");

  return (
    <>
      <PageHeader
        title={t("capitalPool.bindings.listTitle")}
        subtitle={t("capitalPool.bindings.listSubtitle")}
      />
      <PageBody>
        <div className="space-y-4">
          <Card className="p-4">
            <form onSubmit={applyFilters} className="grid grid-cols-1 md:grid-cols-4 gap-3 items-end">
              <label className="space-y-1 text-xs">
                <span className="text-muted-foreground">{t("capitalPool.bindings.filters.personaId")}</span>
                <Input
                  value={personaInput}
                  onChange={(e) => setPersonaInput(e.target.value)}
                  placeholder="persona-..."
                  aria-label={t("capitalPool.bindings.filters.personaId")}
                />
              </label>
              <label className="space-y-1 text-xs">
                <span className="text-muted-foreground">{t("capitalPool.bindings.filters.capitalPoolId")}</span>
                <Input
                  value={poolInput}
                  onChange={(e) => setPoolInput(e.target.value)}
                  placeholder="pool-..."
                  aria-label={t("capitalPool.bindings.filters.capitalPoolId")}
                />
              </label>
              <label className="space-y-1 text-xs">
                <span className="text-muted-foreground">{t("capitalPool.bindings.filters.validity")}</span>
                <Input
                  value={validityInput}
                  onChange={(e) => setValidityInput(e.target.value)}
                  placeholder={t("capitalPool.bindings.filters.allValidity")}
                  aria-label={t("capitalPool.bindings.filters.validity")}
                />
              </label>
              <div className="flex items-center gap-2">
                <Button type="submit" size="sm">{t("capitalPool.bindings.filters.apply")}</Button>
                <Button type="button" size="sm" variant="outline" onClick={clearFilters}>
                  {t("capitalPool.bindings.filters.clear")}
                </Button>
              </div>
            </form>
          </Card>

          {loadState.status === "no_permission" ? (
            <NoPermissionState surface={loadState.surface} />
          ) : loadState.status === "error" ? (
            <Card
              role="alert"
              data-testid="bindings-list-error"
              className="p-6 border-destructive/40 bg-destructive/5 flex items-start gap-3"
            >
              <AlertTriangle className="h-5 w-5 text-destructive mt-0.5 shrink-0" aria-hidden />
              <div className="space-y-2">
                <div className="text-sm font-semibold text-foreground">
                  {t("capitalPool.bindings.listLoadErrorTitle")}
                </div>
                {loadState.message && (
                  <div className="text-mono text-xs text-muted-foreground">{loadState.message}</div>
                )}
                <Button size="sm" variant="outline" onClick={() => setReloadNonce((n) => n + 1)}>
                  {t("actions.retry", { defaultValue: "Retry" })}
                </Button>
              </div>
            </Card>
          ) : (
          <DataTable
            rows={rows}
            loading={loadState.status === "loading"}
            loadingText={t("common.loading")}
            onRowClick={(row) => navigate(`/management/bindings/${encodeURIComponent(row.id)}`)}
            columns={[
              {
                key: "binding",
                header: t("capitalPool.bindings.fields.bindingId"),
                cell: (r) => (
                  <Link
                    to={`/management/bindings/${encodeURIComponent(r.id)}`}
                    onClick={(e) => e.stopPropagation()}
                    className="text-mono text-xs text-primary hover:underline"
                  >
                    {r.id}
                  </Link>
                ),
              },
              {
                key: "persona",
                header: t("capitalPool.bindings.fields.persona"),
                cell: (r) => r.personaId ? (
                  <Link
                    to={`/management/personas/${encodeURIComponent(r.personaId)}`}
                    onClick={(e) => e.stopPropagation()}
                    className="text-sm text-primary hover:underline"
                  >
                    {r.personaName ?? r.personaId}
                  </Link>
                ) : (
                  <span className="text-xs text-muted-foreground">{noData}</span>
                ),
              },
              {
                key: "pool",
                header: t("capitalPool.bindings.fields.capitalPool"),
                cell: (r) => r.capitalPoolId ? (
                  <Link
                    to={`/management/capital/${encodeURIComponent(r.capitalPoolId)}`}
                    onClick={(e) => e.stopPropagation()}
                    className="text-sm text-primary hover:underline"
                  >
                    {r.capitalPoolName ?? r.capitalPoolId}
                  </Link>
                ) : (
                  <span className="text-xs text-muted-foreground">{noData}</span>
                ),
              },
              {
                key: "role",
                header: t("capitalPool.bindings.fields.role"),
                cell: (r) => <Badge variant="outline" className="text-xs">{r.role || noData}</Badge>,
              },
              {
                key: "scope",
                header: t("capitalPool.bindings.fields.allowedScope"),
                cell: (r) => <span className="text-mono text-xs">{r.allowedDeploymentScope || noData}</span>,
              },
              {
                key: "status",
                header: t("capitalPool.bindings.fields.status"),
                cell: (r) => <Badge variant="secondary" className="text-xs uppercase">{r.status || noData}</Badge>,
              },
              {
                key: "validity",
                header: t("capitalPool.bindings.fields.validity"),
                cell: (r) => <span className="text-mono text-xs">{r.validity || noData}</span>,
              },
              {
                key: "budget",
                header: t("capitalPool.bindings.fields.budget"),
                cell: (r) => (
                  <span className="text-mono text-xs">
                    {formatBindingBudget(r.budget, r.currency, noData)}
                  </span>
                ),
              },
            ]}
            empty={t("empty.noResults")}
          />
          )}
        </div>
      </PageBody>
    </>
  );
};

export const CapitalBindingDetail = () => {
  const { id } = useParams();
  const t = useT();
  const navigate = useNavigate();
  const [state, setState] = useState<BindingDetailLoadState>({ status: "loading" });
  const [reloadNonce, setReloadNonce] = useState(0);

  useEffect(() => {
    let cancelled = false;
    if (!id) {
      setState({ status: "not_found" });
      return;
    }
    setState({ status: "loading" });
    bffV1.capitalPools
      .getBinding(id)
      .then((item) => {
        if (cancelled) return;
        if (!item) {
          setState({ status: "not_found" });
          return;
        }
        setState({ status: "ready", binding: item });
      })
      .catch((err) => {
        if (cancelled) return;
        if (isBindingNotFoundError(err)) {
          setState({ status: "not_found" });
          return;
        }
        if (isNoPermissionError(err)) {
          setState({ status: "no_permission", surface: noPermissionSurface(err) });
          return;
        }
        const message = err instanceof Error ? err.message : String(err);
        if (isBindingPermissionError(err)) {
          setState({ status: "permission_error", message });
          return;
        }
        setState({ status: "error", message });
      });
    return () => {
      cancelled = true;
    };
  }, [id, reloadNonce]);

  if (state.status === "loading") {
    return <div className="p-6 text-muted-foreground">{t("common.loading")}</div>;
  }

  if (state.status === "not_found") {
    return (
      <>
        <PageHeader title={t("capitalPool.bindings.detailTitle")} />
        <PageBody>
          <EmptyState
            icon={<Inbox className="h-8 w-8" />}
            title={t("capitalPool.bindings.notFoundTitle")}
            description={t("capitalPool.bindings.notFoundDescription", { id: id ?? "" })}
            cta={{ label: t("capitalPool.bindings.backToBindings"), onClick: () => navigate("/management/bindings") }}
          />
        </PageBody>
      </>
    );
  }

  if (state.status === "no_permission") {
    return (
      <>
        <PageHeader
          title={t("capitalPool.bindings.detailTitle")}
          subtitle={id}
          actions={
            <Button asChild size="sm" variant="outline">
              <Link to="/management/bindings">{t("capitalPool.bindings.backToBindings")}</Link>
            </Button>
          }
        />
        <PageBody>
          <NoPermissionState surface={state.surface} />
        </PageBody>
      </>
    );
  }

  if (state.status === "permission_error") {
    const description = state.message
      ? t("capitalPool.bindings.accessDeniedWithError", { id: id ?? "", error: state.message })
      : t("capitalPool.bindings.accessDeniedDescription", { id: id ?? "" });
    return (
      <>
        <PageHeader
          title={t("capitalPool.bindings.detailTitle")}
          subtitle={id}
          actions={
            <Button asChild size="sm" variant="outline">
              <Link to="/management/bindings">{t("capitalPool.bindings.backToBindings")}</Link>
            </Button>
          }
        />
        <PageBody>
          <Card
            role="alert"
            data-testid="binding-detail-permission-error"
            className="p-6 border-destructive/40 bg-destructive/5 flex items-start gap-3"
          >
            <ShieldAlert className="h-5 w-5 text-destructive mt-0.5 shrink-0" aria-hidden />
            <div className="space-y-2">
              <div className="text-sm font-semibold text-foreground">
                {t("capitalPool.bindings.accessDeniedTitle")}
              </div>
              <div className="text-xs text-muted-foreground">{description}</div>
              <Button size="sm" variant="outline" onClick={() => navigate("/management/bindings")}>
                {t("capitalPool.bindings.backToBindings")}
              </Button>
            </div>
          </Card>
        </PageBody>
      </>
    );
  }

  if (state.status === "error") {
    const description = state.message
      ? t("capitalPool.bindings.loadErrorWithError", { id: id ?? "", error: state.message })
      : t("capitalPool.bindings.loadErrorDescription", { id: id ?? "" });
    return (
      <>
        <PageHeader
          title={t("capitalPool.bindings.detailTitle")}
          subtitle={id}
          actions={
            <Button asChild size="sm" variant="outline">
              <Link to="/management/bindings">{t("capitalPool.bindings.backToBindings")}</Link>
            </Button>
          }
        />
        <PageBody>
          <Card
            role="alert"
            data-testid="binding-detail-error"
            className="p-6 border-destructive/40 bg-destructive/5 flex items-start gap-3"
          >
            <AlertTriangle className="h-5 w-5 text-destructive mt-0.5 shrink-0" aria-hidden />
            <div className="space-y-2">
              <div className="text-sm font-semibold text-foreground">
                {t("capitalPool.bindings.loadErrorTitle")}
              </div>
              <div className="text-xs text-muted-foreground">{description}</div>
              <div className="flex flex-wrap items-center gap-2">
                <Button size="sm" variant="outline" onClick={() => setReloadNonce((n) => n + 1)}>
                  {t("actions.retry", { defaultValue: "Retry" })}
                </Button>
                <Button asChild size="sm" variant="outline">
                  <Link to="/management/bindings">{t("capitalPool.bindings.backToBindings")}</Link>
                </Button>
              </div>
            </div>
          </Card>
        </PageBody>
      </>
    );
  }

  const { binding } = state;

  const noData = t("common.noData");
  const personaDisplay = binding.persona?.name ?? binding.personaName ?? binding.personaId;
  const windowText = formatEffectiveWindow(binding.effectiveFrom, binding.effectiveTo);

  return (
    <>
      <PageHeader
        title={t("capitalPool.bindings.detailTitle")}
        subtitle={binding.id}
        actions={
          <Button asChild size="sm" variant="outline">
            <Link to="/management/bindings">{t("capitalPool.bindings.backToBindings")}</Link>
          </Button>
        }
      />
      <PageBody>
        <div className="space-y-4">
          <Section title={t("section.details")}>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
              <Field label={t("capitalPool.bindings.fields.bindingId")} value={binding.id} mono />
              <Field label={t("capitalPool.bindings.fields.capitalSleeve")} value={binding.capitalSleeveId ?? noData} mono />
              <Field label={t("capitalPool.bindings.fields.status")} value={<Badge variant="secondary" className="uppercase">{binding.status || noData}</Badge>} />
              <Field label={t("capitalPool.bindings.fields.validity")} value={binding.validity ?? noData} mono />
              <Field label={t("capitalPool.bindings.fields.role")} value={<Badge variant="outline">{binding.role || noData}</Badge>} />
              <Field label={t("capitalPool.bindings.fields.allowedScope")} value={binding.allowedDeploymentScope || noData} mono />
              <Field
                label={t("capitalPool.bindings.fields.persona")}
                value={binding.personaId ? (
                  <Link
                    to={`/management/personas/${encodeURIComponent(binding.personaId)}`}
                    className="text-primary hover:underline"
                  >
                    {personaDisplay}
                  </Link>
                ) : noData}
              />
              <Field
                label={t("capitalPool.bindings.fields.capitalPool")}
                value={binding.capitalPoolId ? (
                  <Link
                    to={`/management/capital/${encodeURIComponent(binding.capitalPoolId)}`}
                    className="text-primary hover:underline"
                  >
                    {binding.capitalPoolName ?? binding.capitalPoolId}
                  </Link>
                ) : noData}
              />
            </div>
          </Section>

          <Section title={t("capitalPool.bindings.fields.mandate")}>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
              <Field label={t("capitalPool.bindings.fields.budget")} value={formatBindingBudget(binding.budget, binding.currency, noData)} mono />
              <Field label={t("capitalPool.bindings.fields.currency")} value={binding.currency ?? noData} mono />
              <Field label={t("capitalPool.bindings.fields.effectiveFrom")} value={binding.effectiveFrom ?? noData} mono />
              <Field label={t("capitalPool.bindings.fields.effectiveTo")} value={binding.effectiveTo ?? noData} mono />
              <Field label={t("capitalPool.bindings.fields.effectiveWindow")} value={windowText ?? noData} mono />
              <Field label={t("capitalPool.bindings.fields.approvalDecision")} value={binding.approvalDecisionId ?? noData} mono />
              <Field label={t("capitalPool.bindings.fields.createdBy")} value={binding.createdBy ?? noData} mono />
              <Field label={t("capitalPool.bindings.fields.createdAt")} value={binding.createdAt ?? noData} mono />
              <Field label={t("capitalPool.bindings.fields.updatedAt")} value={binding.updatedAt ?? noData} mono />
            </div>
            {binding.mandate && (
              <div className="pt-2 border-t border-border text-sm text-foreground">
                {binding.mandate}
              </div>
            )}
          </Section>

          {binding.persona && (
            <Section title={t("capitalPool.bindings.fields.personaDetail")}>
              <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                <Field
                  label={t("capitalPool.bindings.fields.persona")}
                  value={
                    <Link
                      to={`/management/personas/${encodeURIComponent(binding.persona.id)}`}
                      className="text-primary hover:underline"
                    >
                      {binding.persona.name ?? binding.persona.id}
                    </Link>
                  }
                />
                <Field label={t("capitalPool.bindings.fields.archetype")} value={binding.persona.archetype ?? noData} mono />
                <Field label={t("capitalPool.bindings.fields.status")} value={binding.persona.lifecycleStatus ?? binding.persona.status ?? noData} mono />
                <Field label={t("common.owner")} value={binding.persona.owner ?? noData} mono />
              </div>
            </Section>
          )}
        </div>
      </PageBody>
    </>
  );
};
