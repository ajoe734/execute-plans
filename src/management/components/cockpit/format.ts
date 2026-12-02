// FE-COCKPIT-TRADING-OVERVIEW-20261201 — shared cockpit formatters.
// Money is TWD with a stated currency; times are Asia/Taipei; a missing value is
// never rendered as a bare dash that could be mistaken for zero.

const TAIPEI = "Asia/Taipei";

export function fmtMoney(value: number | null, currency: string | null): string | null {
  if (value === null || !Number.isFinite(value)) return null;
  const n = new Intl.NumberFormat("en-US", { maximumFractionDigits: 2, minimumFractionDigits: 0 }).format(value);
  return `${currency ?? "TWD"} ${n}`;
}

export function fmtSignedMoney(value: number | null, currency: string | null): string | null {
  const base = fmtMoney(value === null ? null : Math.abs(value), currency);
  if (base === null || value === null) return null;
  return value > 0 ? `+${base}` : value < 0 ? `-${base}` : base;
}

export function fmtPercent(fraction: number | null): string | null {
  if (fraction === null || !Number.isFinite(fraction)) return null;
  const pct = fraction * 100;
  return `${pct > 0 ? "+" : ""}${pct.toFixed(2)}%`;
}

export function fmtTaipei(value: string | null | undefined): string | null {
  if (!value) return null;
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return null;
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: TAIPEI, year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", hour12: false,
  }).formatToParts(d);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")} ${get("hour")}:${get("minute")}`;
}

/** Whole-hour / whole-day age in the active language, relative to `now`. */
export function ageText(value: string | null | undefined, lang: string, now: number = Date.now()): string | null {
  if (!value) return null;
  const at = Date.parse(value);
  if (!Number.isFinite(at)) return null;
  const zh = lang.toLowerCase().startsWith("zh");
  const hours = Math.max(0, Math.floor((now - at) / 3_600_000));
  if (hours < 1) return zh ? "不到 1 小時" : "under 1 hour";
  if (hours < 48) return zh ? `${hours} 小時` : `${hours} h`;
  const days = Math.floor(hours / 24);
  return zh ? `${days} 天` : `${days} days`;
}

export function toneClass(n: number | null): string {
  return n === null ? "text-foreground" : n < 0 ? "text-status-failed" : n > 0 ? "text-status-success" : "text-foreground";
}
