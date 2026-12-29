// Phase 11.3 — Permission Matrix surface across 4 instances (persona × tool/mcp/skill/lifecycle).
import { useEffect, useState } from "react";
import { PageHeader, PageBody } from "@/platform/components/PageHeader";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { managementConsoleReads, type ManagementListMeta } from "@/lib/bff-v1";
import type { PermissionInstance, PermissionMatrix as Matrix } from "@/lib/bff-v1";
import { PermissionMatrix } from "@/management/components/governance/PermissionMatrix";
import { useT } from "@/platform/hooks";

const TABS: PermissionInstance[] = ["persona-tool", "persona-mcp", "persona-skill", "persona-lifecycle"];
const UNAVAILABLE_STATUSES = new Set(["unavailable", "error", "failed"]);

function isEnvelopeUnavailable(meta: ManagementListMeta | undefined, surface?: string): string | null {
  if (!meta) return null;
  const surfaceMeta = surface ? meta.surfaces?.[surface] : undefined;
  const surfaceStatus = surfaceMeta?.status?.toLowerCase() ?? "";
  if (UNAVAILABLE_STATUSES.has(surfaceStatus)) {
    const surfaceReason =
      typeof (surfaceMeta as { reason?: unknown } | undefined)?.reason === "string"
        ? ((surfaceMeta as { reason?: string }).reason ?? "").trim()
        : "";
    return surfaceReason || surfaceStatus;
  }
  const metaStatus = meta.status?.toLowerCase() ?? "";
  if (UNAVAILABLE_STATUSES.has(metaStatus)) {
    const metaReason = typeof meta.reason === "string" ? meta.reason.trim() : "";
    return metaReason || metaStatus;
  }
  return null;
}

export const PermissionMatrixPage = () => {
  const t = useT();
  const [matrices, setMatrices] = useState<Matrix[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadSeq, setReloadSeq] = useState(0);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError(null);
    managementConsoleReads
      .permissions()
      .then((envelope) => {
        if (!alive) return;
        const unavailableReason = isEnvelopeUnavailable(envelope?.meta, "permissions");
        if (unavailableReason) {
          setMatrices([]);
          setError(unavailableReason);
        } else {
          setMatrices(envelope.items);
          setError(null);
        }
      })
      .catch((err) => {
        if (!alive) return;
        setMatrices([]);
        setError(err instanceof Error ? err.message : String(err));
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [reloadSeq]);

  return (
    <>
      <PageHeader
        title={t("governance.permissions.title")}
        subtitle={t("governance.permissions.subtitle")}
      />
      <PageBody>
        {error ? (
          <Card
            role="alert"
            data-testid="permission-matrix-error"
            className="border-status-failed/40 bg-status-failed/5 p-6 space-y-2"
          >
            <div className="text-sm font-semibold text-foreground">
              {t("governance.permissions.loadErrorTitle")}
            </div>
            <p className="text-xs text-muted-foreground">
              {t("governance.permissions.loadErrorBody")}
            </p>
            <p className="text-mono text-xs text-muted-foreground">{error}</p>
            <div className="pt-1">
              <Button
                type="button"
                size="sm"
                variant="outline"
                data-testid="permission-matrix-retry"
                onClick={() => setReloadSeq((n) => n + 1)}
              >
                {t("common.retry")}
              </Button>
            </div>
          </Card>
        ) : (
          <Tabs defaultValue={TABS[0]}>
            <TabsList>
              {TABS.map((k) => (
                <TabsTrigger key={k} value={k}>{t(`governance.permission.instance.${k}`)}</TabsTrigger>
              ))}
            </TabsList>
            {TABS.map((k) => {
              const m = matrices.find((x) => x.instance === k);
              return (
                <TabsContent key={k} value={k} className="mt-4">
                  {m ? (
                    <PermissionMatrix matrix={m} />
                  ) : (
                    <Card className="p-8 text-center text-sm text-muted-foreground">
                      {loading ? t("common.loading") : t("empty.none")}
                    </Card>
                  )}
                </TabsContent>
              );
            })}
          </Tabs>
        )}
      </PageBody>
    </>
  );
};
