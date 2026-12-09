// FE-COCKPIT-TENANT-READ-MODEL-20261209 — per-card "updated at" line, plain failed-refresh note and optional last-fill line.
import { useTranslation } from "react-i18next";
import { reasonCodeLabel } from "@/lib/enumLabels";
import type { CockpitSectionMeta } from "@/lib/v5/management/cockpit";
import { ageText, fmtTaipei } from "@/lib/v5/management/cockpit";

export interface SectionFreshnessProps {
  /** Prefix of the data-testid values: `${testId}-updated`, `-refresh-failed`, `-last-fill`. */
  testId: string;
  meta?: CockpitSectionMeta;
  /** meta.read_model.built_at, used when the section surface carries no built_at. */
  fallbackBuiltAt?: string | null;
  /** Latest fill time; the line is omitted when absent. */
  lastFillAt?: string | null;
}

/** Minute-resolution age for the first hour, then the shared hour/day text. */
function sinceText(value: string, lang: string, now: number): string | null {
  const at = Date.parse(value);
  if (!Number.isFinite(at)) return null;
  const zh = lang.toLowerCase().startsWith("zh");
  const minutes = Math.max(0, Math.floor((now - at) / 60_000));
  if (minutes < 1) return zh ? "不到 1 分鐘" : "under 1 minute";
  if (minutes < 60) return zh ? `${minutes} 分鐘` : `${minutes} min`;
  return ageText(value, lang, now);
}

export const SectionFreshness = ({ testId, meta, fallbackBuiltAt, lastFillAt }: SectionFreshnessProps) => {
  const { t, i18n } = useTranslation();
  const builtAt = meta?.builtAt ?? fallbackBuiltAt ?? null;
  const updated = fmtTaipei(builtAt);
  const lastFill = fmtTaipei(lastFillAt);
  const failure = meta?.refreshError ?? null;
  const since = failure && builtAt ? sinceText(builtAt, i18n.language, Date.now()) : null;
  return (
    <>
      {updated && (
        <p className="mt-2 text-xs text-muted-foreground" data-testid={`${testId}-updated`}>{t("mgmt.cockpit.updatedAt", { time: updated })}</p>
      )}
      {lastFill && (
        <p className="text-xs text-muted-foreground" data-testid={`${testId}-last-fill`}>{t("mgmt.cockpit.lastFill", { time: lastFill })}</p>
      )}
      {failure && (
        <p className="mt-1 text-xs text-status-warning" data-testid={`${testId}-refresh-failed`}>
          {since
            ? t("mgmt.cockpit.refreshFailed", { reason: reasonCodeLabel(failure.reason, t), age: since })
            : t("mgmt.cockpit.refreshFailedNoAge", { reason: reasonCodeLabel(failure.reason, t) })}
        </p>
      )}
    </>
  );
};
