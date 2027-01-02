/**
 * RC6 WP6.5 page assertions/helpers for the existing hosted read-only runner.
 *
 * node scripts/accept-persona-strategy-hosted-readonly.mjs --mode trading-pulse --out-dir <private-dir> < input.json
 * node --test scripts/accept-trading-pulse-hosted-readonly.test.mjs
 *
 * One JSON document on stdin (credentials stay in RAM):
 * { profile:{client_id,client_secret}, expected:{fe,bff,tenant_id},
 *   sources:{tenant_id,captured_at,provenance:[{source,sha256}],
 *     rows:[{persona_id,persona_name,runtime_id,binding_id,underlying_symbol,
 *       stage,ledger_fill_count,pnl,pnl_currency,pnl_period,
 *       pnl_period_end_at?,pnl_definition?,source_status?,return_on_capital?,
 *       filled_quantity,requested_quantity,quantity_unit?,
 *       fill_rate_state?,fill_rate_window?}],
 *     excluded:[{persona_id,persona_name,runtime_id}],
 *     pnl_groups:[{stage,currency,period,period_start_at?,period_end_at?,as_of?,
 *       pnl_definition?,member_runtime_ids?,source_status?,stale_runtime_count?,
 *       value,covered_persona_count,eligible_persona_count}]},
 *   history:{journey_id,event_id,persona_id,persona_name,tenant_id,environment,
 *     symbol,reason_code,reason_text:{"zh-TW":...,"en-US":...},
 *     required,available,requested_quantity,submitted_to_broker,occurred_at} }
 *
 * sources is an independently read, same-tenant CURRENT registry/ledger witness,
 * not a copy of trading-pulse. Retain the raw witness at its existing private
 * evidence location; source and sha256 identify it. E supplies fresh facts from
 * A's owner reads. null means unknown; zero is a measurement. pnl_period is the
 * source's comparable period start/label (not an invented business timestamp).
 * pnl_currency/pnl_period are independently string or explicit null, even when
 * pnl is numeric. Optional fill_rate_state (known/stale/unavailable/no_orders/
 * unknown), fill_rate_window, pnl_period_end_at, pnl_definition and extended
 * pnl_groups fields narrow source-availability and comparable-scope assertions
 * while preserving legacy witness interpretation when absent. Cumulative
 * ledger groups spanning multiple periods require independent member_runtime_ids
 * and an available source_status on each member, including null measurements.
 * Only a stale paper ledger group with a positive stale_runtime_count may
 * include named stale measurements, independently confirmed on the wire.
 * quantity_unit is optional (null/omitted), a literal/canonical label, or
 * locale-keyed labels such as {"zh-TW":"股","en-US":"shares"}, quoted from the
 * witness. History is separately supplied from an immutable event; never apply
 * its old quantities or amounts to current rows. Missing history is a failed proof.
 *
 * Only the maintained dev pair is credentialed. Uses the existing GUI dev-login
 * and cookie session, redactor and write classification. Three isolated browser
 * contexts: zh-TW 1440/390 and en-US 1440. Evidence is exactly one sanitized
 * summary and at most two masked screenshots, <=5 MiB including summary.
 * Browser profiles are temporary and deleted by Playwright close; no storage
 * state, trace, HAR, raw API bodies or credentials are persisted. Daily growth 0.
 * Exit 0 accepted; 1 measured failures/missing evidence; 2 invalid input/runtime.
 * --record-baseline permits missing sources and records observed legacy defects;
 * this mode ALWAYS exits 1 and can never establish acceptance.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import { sha256 } from "./accept-persona-strategy-hosted-readonly.mjs";

export const FE = "https://app.dev.mvl-cap.tw";
export const BFF = "https://api.dev.mvl-cap.tw";
export const PULSE = "/management/trading-pulse";
export const MAX_BYTES = 5 * 1024 * 1024;
export const FILL_RATE_STATES = Object.freeze(["known", "stale", "unavailable", "no_orders", "unknown"]);
export const MAX_RECONCILE_ATTEMPTS = 3;
const TIMEOUT = 20_000;
const unwrap = (v) => v?.data ?? v;
const string = (v) => typeof v === "string" && v.trim().length > 0;
const finite = (v) => typeof v === "number" && Number.isFinite(v);
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
export const digest = (v) => sha256(JSON.stringify(v));

const NOT_A_CURRENCY = new Set(["NULL", "NONE", "UNKNOWN", "MIXED", "NA", "N/A", "UNAVAILABLE", "UNSET"]);
const ISO_TS_RE = /^\d{4}-\d{2}-\d{2}(?:[T\s]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/i;
const WINDOW_KEYS = new Set(["start_at", "end_exclusive_at", "end_at", "as_of", "window", "timezone", "basis"]);
const CANONICAL_UNITS = {
  shares: { "zh-TW": "股", "en-US": "shares" },
  share: { "zh-TW": "股", "en-US": "shares" },
  lots: { "zh-TW": "張", "en-US": "lots" },
  lot: { "zh-TW": "張", "en-US": "lots" },
  contracts: { "zh-TW": "口", "en-US": "contracts" },
  contract: { "zh-TW": "口", "en-US": "contracts" },
};
const CJK_UNITS = ["股", "張", "口", "單位"];
const ASCII_UNITS = ["shares", "share", "lots", "lot", "contracts", "contract", "units", "unit"];
const COMMON_CURRENCIES = /\b(?:TWD|USD|EUR|JPY|GBP|HKD|CNY|RMB|SGD|AUD|CAD|CHF|KRW|USDT)\b/;

export function isIsoCurrency(value) {
  return typeof value === "string" && /^[A-Z]{3,5}$/.test(value) && !NOT_A_CURRENCY.has(value);
}

export function isIsoTimestamp(value) {
  return string(value) && ISO_TS_RE.test(value.trim()) && Number.isFinite(Date.parse(value.trim()));
}

const normalizeSpace = (text) => String(text ?? "").replace(/[\u00a0\u2009\u202f\s]+/g, " ").trim();
const groupStart = (g) => g?.period ?? g?.period_start_at ?? null;
const groupEnd = (g) => g?.period_end_at ?? g?.as_of ?? null;
const groupDefinition = (g) => g?.pnl_definition ?? g?.definition ?? null;
const isExtendedGroup = (g) => Boolean(g && ["period_start_at", "period_end_at", "as_of", "pnl_definition", "definition"]
  .some((k) => Object.hasOwn(g, k)));

export function resolveExpectedUnit(quantityUnit, locale = "zh-TW") {
  if (quantityUnit == null) return null;
  if (typeof quantityUnit === "object") return string(quantityUnit[locale]) ? quantityUnit[locale].trim() : null;
  if (!string(quantityUnit)) return null;
  const trimmed = quantityUnit.trim();
  const mapped = CANONICAL_UNITS[trimmed.toLowerCase()];
  return mapped ? mapped[locale] ?? trimmed : trimmed;
}

function windowBounds(win) {
  if (win == null) return null;
  if (string(win)) return { kind: "label", label: win.trim() };
  if (typeof win !== "object" || Array.isArray(win)) return null;
  const start = win.start_at ?? win.startAt ?? null;
  const end = win.end_exclusive_at ?? win.endExclusiveAt ?? win.end_at ?? win.endAt ?? win.as_of ?? win.asOf ?? null;
  const label = win.window ?? null;
  return { kind: "range", start: string(start) ? start.trim() : null, end: string(end) ? end.trim() : null, label: string(label) ? label.trim() : null };
}

function dateCandidates(timestamp, { locale = "zh-TW", timeZone, formattedDates } = {}) {
  const out = [normalizeSpace(timestamp)];
  if (!isIsoTimestamp(timestamp)) return out;
  if (formattedDates && string(formattedDates[timestamp])) out.push(normalizeSpace(formattedDates[timestamp]));
  const d = new Date(timestamp);
  const opts = string(timeZone) ? { timeZone } : undefined;
  out.push(normalizeSpace(d.toLocaleString(locale, opts)));
  return [...new Set(out.filter(Boolean))];
}

export function findVisibleDateIndex(text, timestamp, dateCtx = {}) {
  if (!string(timestamp)) return -1;
  const normText = normalizeSpace(text);
  let earliest = -1;
  for (const candidate of dateCandidates(timestamp, dateCtx)) {
    const idx = normText.indexOf(candidate);
    if (idx !== -1 && (earliest === -1 || idx < earliest)) earliest = idx;
  }
  return earliest;
}

export function hasVisibleDate(text, timestamp, dateCtx = {}) {
  return findVisibleDateIndex(text, timestamp, dateCtx) !== -1;
}

export function hasVisibleDateRange(text, start, end, dateCtx = {}) {
  const sIdx = findVisibleDateIndex(text, start, dateCtx);
  const eIdx = findVisibleDateIndex(text, end, dateCtx);
  if (sIdx === -1 || eIdx === -1) return false;
  if (start === end) return true;
  if (sIdx < eIdx) return true;
  // Same date may appear multiple times (e.g. localized range then as_of or raw ISO tokens).
  const normText = normalizeSpace(text);
  for (const sc of dateCandidates(start, dateCtx)) {
    const si = normText.indexOf(sc);
    if (si === -1) continue;
    for (const ec of dateCandidates(end, dateCtx)) {
      if (normText.indexOf(ec, si + sc.length) !== -1) return true;
    }
  }
  return false;
}

const LEDGER_PNL = "fill_cash_ledger_mark_to_market";
const PAUSED_PAPER_CARRY = "flat_ledger_book_market_input_paused";
const personaCount = (rows) => new Set(rows.map((r) => r.persona_id)).size;
const stalePnl = (r) => r?.staleness?.is_stale === true ||
  [r?.source_status, r?.staleness?.status].some((status) =>
    ["stale", "unavailable"].includes(String(status ?? "").trim().toLowerCase()));

const availablePnl = (r) => ["available", "ok", "live", "fresh", "verified"]
  .includes(String(r?.source_status ?? "").trim().toLowerCase());

const carriedGroup = (g) => g.source_status === "stale" && g.stage === "paper" &&
  groupDefinition(g) === LEDGER_PNL && Number.isInteger(g.stale_runtime_count) && g.stale_runtime_count > 0 &&
  Array.isArray(g.member_runtime_ids) && g.member_runtime_ids.length > 0;
const freshGroup = (g) => (g.source_status == null || availablePnl(g)) && (g.stale_runtime_count ?? 0) === 0;
const explicitlyStale = (r) => r?.source_status === "stale" &&
  String(r.staleness?.status ?? "").trim().toLowerCase() !== "unavailable";
const staleMeasurement = (r) => explicitlyStale(r) && finite(r.pnl) && r.return_on_capital == null;

// The independent witness owns the flat/open valuation-day decision. Never
// infer membership from containment in the aggregate interval or from the DTO.
function groupProblem(g, rows, claimed, wire = null) {
  const totals = wire ?? g;
  const carried = carriedGroup(g);
  if (!carried && !freshGroup(g)) return "group carry provenance";
  const extended = isExtendedGroup(g), def = groupDefinition(g), explicit = Object.hasOwn(g, "member_runtime_ids");
  // Legacy wire fixtures can predate the registry stage field.
  const stageRows = rows.filter((r) => r.stage === g.stage || (!extended && !string(r.stage)));
  if (carried && wire && rows.some((r) => (r.stage === g.stage) !== (r.deployment_stage === g.stage)))
    return "group stage roster";
  const scoped = stageRows.filter((r) => {
    if (r.pnl_currency !== g.currency) return false;
    if (!extended) return true;
    if (r.pnl_definition !== def) return false;
    // Only the product row carries deployment_stage. Older wire inputs
    // could omit it and rely on the independently verified registry stage.
    if (explicit && Object.hasOwn(r, "deployment_stage")) return r.deployment_stage === g.stage;
    return (r.deployment_stage ?? r.stage) === g.stage;
  });
  const exact = scoped.filter((r) => r.pnl_period === groupStart(g) && (!extended || r.pnl_period_end_at === groupEnd(g)));
  let members = exact;
  if (explicit) {
    const ids = g.member_runtime_ids;
    if (!Array.isArray(ids) || !ids.length || !ids.every(string)) return "group member_runtime_ids";
    const selected = new Set(ids);
    if (selected.size !== ids.length || ids.some((id) => claimed.has(id))) return "unique group member_runtime_ids";
    members = scoped.filter((r) => selected.has(r.runtime_id));
    if (members.length !== ids.length || new Set(members.map((r) => r.runtime_id)).size !== ids.length ||
        members.some((r) => r.pnl_currency_status === "mixed" ||
          (stalePnl(r) ? !carried || !staleMeasurement(r)
            : def === LEDGER_PNL && !availablePnl(r))))
      return "group member identity, scope or freshness";
    if (carried && members.filter(staleMeasurement).length !== g.stale_runtime_count) return "group stale count";
    if (def === LEDGER_PNL) {
      // Null PnL still contributes its own interval, but never a measured zero.
      if (members.some((r) => !isIsoTimestamp(r.pnl_period) || !isIsoTimestamp(r.pnl_period_end_at) ||
          (r.pnl_period_start_at != null && r.pnl_period_start_at !== r.pnl_period) ||
          Date.parse(r.pnl_period) > Date.parse(r.pnl_period_end_at))) return "ledger member period";
      const first = members.reduce((a, b) => Date.parse(a.pnl_period) <= Date.parse(b.pnl_period) ? a : b);
      const last = members.reduce((a, b) => Date.parse(a.pnl_period_end_at) >= Date.parse(b.pnl_period_end_at) ? a : b);
      if (first.pnl_period !== groupStart(g) || last.pnl_period_end_at !== groupEnd(g)) return "ledger group bounds";
    } else if (exact.length !== ids.length || exact.some((r) => !selected.has(r.runtime_id))) {
      return "group exact period membership";
    }
    for (const id of ids) claimed.add(id);
  }
  const covered = members.filter((r) => finite(r.pnl) && (carried || !stalePnl(r)));
  if (!covered.length) return "group requires comparable measured PnL";
  if (personaCount(covered) !== totals.covered_persona_count ||
      personaCount(extended ? stageRows : exact) !== totals.eligible_persona_count) return "group denominator";
  // The witness supplies member IDs and a roster. BFF must report both
  // runtime counts for a carried group, even with multiple runtimes per persona.
  const requireCounts = carried && wire !== null;
  if (explicit && (((requireCounts || totals.covered_runtime_count != null) && totals.covered_runtime_count !== covered.length) ||
      ((requireCounts || totals.eligible_runtime_count != null) && totals.eligible_runtime_count !== stageRows.length)))
    return "group runtime denominator";
  if (Math.abs(covered.reduce((n, r) => n + r.pnl, 0) - totals.value) >= 1e-7) return "comparable group sum";
  return null;
}

export function validateInput(input, now = Date.now(), { baseline = false } = {}) {
  const need = (condition, field) => assert.ok(condition, `invalid input: ${field}`);
  need(string(input?.profile?.client_id) && string(input?.profile?.client_secret), "viewer GUI credentials");
  for (const key of ["fe", "bff"]) need(/^[0-9a-f]{40}$/.test(input.expected?.[key]), `expected.${key}`);
  need(string(input.expected?.tenant_id), "expected.tenant_id");
  if (baseline) return input;
  const s = input.sources;
  need(s?.tenant_id === input.expected.tenant_id, "source tenant");
  need(Math.abs(now - Date.parse(s.captured_at)) <= 15 * 60_000, "source capture within 15 minutes");
  need(Array.isArray(s.provenance) && s.provenance.length > 0 && s.provenance.every((p) =>
    string(p.source) && !/trading-pulse/i.test(p.source) && /^[0-9a-f]{64}$/.test(p.sha256)), "independent source provenance");
  need(Array.isArray(s.rows) && s.rows.length > 0, "nonempty independently verified operator roster (empty is missing evidence)");
  need(Array.isArray(s.excluded) && Array.isArray(s.pnl_groups), "excluded roster and comparable groups");
  for (const r of s.rows) {
    for (const key of ["persona_id", "persona_name", "runtime_id", "binding_id", "underlying_symbol", "stage"])
      need(string(r[key]), `source row ${key}`);
    for (const key of ["ledger_fill_count", "pnl", "filled_quantity", "requested_quantity"])
      need(r[key] === null || finite(r[key]), `source row ${key} (number or explicit null)`);
    need(r.pnl_currency === null || isIsoCurrency(r.pnl_currency), "source row pnl_currency (ISO code or explicit null)");
    need(r.pnl_period === null || string(r.pnl_period), "source row pnl_period (string or explicit null)");
    if (Object.hasOwn(r, "pnl_period_end_at") && r.pnl_period_end_at !== undefined) {
      need(r.pnl_period_end_at === null || string(r.pnl_period_end_at), "source row pnl_period_end_at (string or explicit null)");
      if (isIsoTimestamp(r.pnl_period) && isIsoTimestamp(r.pnl_period_end_at))
        need(Date.parse(r.pnl_period_end_at) >= Date.parse(r.pnl_period), "source row pnl_period_end_at >= pnl_period");
    }
    if (Object.hasOwn(r, "pnl_definition") && r.pnl_definition !== undefined)
      need(r.pnl_definition === null || string(r.pnl_definition), "source row pnl_definition (string or explicit null)");
    if (Object.hasOwn(r, "fill_rate_state") && r.fill_rate_state !== undefined) {
      need(FILL_RATE_STATES.includes(r.fill_rate_state), "source row fill_rate_state");
      if (r.fill_rate_state === "known")
        need(finite(r.filled_quantity) && r.filled_quantity >= 0 && finite(r.requested_quantity) && r.requested_quantity > 0,
          "known fill_rate_state requires nonnegative filled_quantity and positive requested_quantity");
    }
    if (Object.hasOwn(r, "fill_rate_window") && r.fill_rate_window !== undefined && r.fill_rate_window !== null) {
      if (typeof r.fill_rate_window === "string") {
        need(string(r.fill_rate_window), "source row fill_rate_window");
      } else {
        need(typeof r.fill_rate_window === "object" && !Array.isArray(r.fill_rate_window), "source row fill_rate_window");
        const entries = Object.entries(r.fill_rate_window);
        need(entries.length > 0 && entries.every(([k, v]) => WINDOW_KEYS.has(k) && (v === null || string(v))), "source row fill_rate_window fields");
        const ends = ["end_exclusive_at", "end_at", "as_of"].map((k) => r.fill_rate_window[k]).filter(string);
        need(new Set(ends).size <= 1, "source row fill_rate_window consistent end");
        const wb = windowBounds(r.fill_rate_window);
        need(Boolean((wb.start && wb.end) || wb.label), "source row fill_rate_window bounds");
        if (isIsoTimestamp(wb.start) && isIsoTimestamp(wb.end))
          need(Date.parse(wb.end) >= Date.parse(wb.start), "source row fill_rate_window end >= start");
      }
    }
    need(r.quantity_unit == null || string(r.quantity_unit) ||
      (typeof r.quantity_unit === "object" && !Array.isArray(r.quantity_unit) &&
        Object.keys(r.quantity_unit).length > 0 && Object.entries(r.quantity_unit).every(([l, v]) =>
          ["zh-TW", "en-US"].includes(l) && (v === null || string(v)))), "optional localized quantity unit");
  }
  need(new Set(s.rows.map((r) => r.runtime_id)).size === s.rows.length, "unique runtimes");
  need(!s.excluded.some((x) => s.rows.some((r) => r.persona_id === x.persona_id)), "operator/excluded separation");
  const seenGroups = new Set(), claimed = new Set();
  for (const g of s.pnl_groups) {
    const start = groupStart(g);
    need(string(g?.stage) && isIsoCurrency(g?.currency) && string(start) && finite(g?.value), "group scope/value");
    if (isExtendedGroup(g)) {
      if (Object.hasOwn(g, "period") && Object.hasOwn(g, "period_start_at") && g.period != null && g.period_start_at != null)
        need(g.period === g.period_start_at, "group period and period_start_at agreement");
      const end = groupEnd(g), def = groupDefinition(g);
      need(string(end) && string(def), "group end/as_of and pnl_definition");
      if (Object.hasOwn(g, "period_end_at") && Object.hasOwn(g, "as_of") && g.period_end_at != null && g.as_of != null)
        need(g.period_end_at === g.as_of, "group period_end_at and as_of agreement");
      if (Object.hasOwn(g, "pnl_definition") && Object.hasOwn(g, "definition") && g.pnl_definition != null && g.definition != null)
        need(g.pnl_definition === g.definition, "group pnl_definition and definition agreement");
      if (isIsoTimestamp(start) && isIsoTimestamp(end)) need(Date.parse(end) >= Date.parse(start), "group period_end_at >= start");
    }
    const gKey = JSON.stringify([g.stage, g.currency, start, groupEnd(g), groupDefinition(g)]);
    need(!seenGroups.has(gKey), "unique comparable group scope");
    seenGroups.add(gKey);
    const problem = groupProblem(g, s.rows, claimed);
    need(!problem, problem);
  }
  if (input.history) {
    const h = input.history;
    for (const k of ["journey_id", "event_id", "persona_id", "persona_name", "environment", "symbol", "reason_code", "occurred_at"])
      need(string(h[k]), `history.${k}`);
    need(h.tenant_id === s.tenant_id && ["paper", "canary", "live"].includes(h.environment), "historical scope");
    need(["zh-TW", "en-US"].every((l) => string(h.reason_text?.[l])), "source reason business text in both locales");
    need(["required", "available", "requested_quantity"].every((k) => finite(h[k])) &&
      h.submitted_to_broker === false, "historical rejection quantities and pre-broker proof");
  }
  return input;
}

export function safeTarget(href, base = FE) {
  if (!string(href) || href === "#") return null;
  try {
    const u = new URL(href, base);
    return u.origin === base && !u.username && !u.password && u.pathname.startsWith("/management/") && !u.hash ? u : null;
  } catch { return null; }
}

// Tolerates business rounding to 2 decimals, separators and Unicode minus, but
// does not confuse null, an em dash or unrelated digits with a real zero.
export function hasNumber(text, value, decimals = 2) {
  if (!finite(value)) return false;
  const numbers = String(text).replaceAll("−", "-").replaceAll(",", "").match(/-?\d+(?:\.\d+)?/g) || [];
  const expected = Number(value.toFixed(decimals));
  return numbers.some((n) => Number(n) === expected || Math.abs(Number(n) - value) < 1e-7);
}
export function unknownText(text) { return /尚無|尚未|無法|未知|不足|不適用|unavailable|unknown|no (?:fill(?:s|\s+p&l)?|trades|orders|pnl|p&l)|not (?:available|yet)|insufficient|—/i.test(text); }

export function hasPercent(text, expectedPct, decimals = 2) {
  if (!finite(expectedPct)) return false;
  const tokens = String(text).replaceAll("−", "-").match(/-?\d[\d,]*(?:\.\d+)?(?=\s*%)/g) || [];
  return tokens.length > 0 && tokens.every((token) => hasNumber(token, expectedPct, decimals));
}

export function hasCurrentPercentOrRatio(text) {
  const value = String(text ?? "");
  return /-?\d[\d,]*(?:\.\d+)?\s*%/.test(value) ||
    /(?:^|[\s·(（])\d[\d,]*(?:\.\d+)?\s*\/\s*\d[\d,]*(?:\.\d+)?(?!\s*\/)/.test(value) ||
    /(?:區間|該次)?意向\s*\d+|(?:period\s+intent|requested)\s+\d+/i.test(value);
}

const CONTRADICTORY_STALE = /已過期|\bstale\b/i;
const CONTRADICTORY_UNAVAILABLE = /無法取得|temporarily unavailable|(?:data|source)(?:\s+is)?\s+unavailable/i;
const CONTRADICTORY_NO_ORDERS = /尚未有委託|尚無委託|no orders(?:\s+submitted)?/i;

export function matchesFillRateStateMessage(text, state, locale = "zh-TW") {
  const value = String(text ?? "");
  if (hasCurrentPercentOrRatio(value)) return false;
  if (locale === "zh-TW") {
    if (state === "stale") {
      return /上次資料已過期|資料已過期/.test(value) &&
        !CONTRADICTORY_UNAVAILABLE.test(value) &&
        !CONTRADICTORY_NO_ORDERS.test(value) &&
        !/尚無可計算的成交率|成交率未知|無法計算成交率|fill rate (?:not available|unknown|cannot be calculated)/i.test(value);
    }
    if (state === "unavailable") {
      return /(?:資料|來源)?暫時無法取得|(?:資料|來源)無法取得/.test(value) &&
        !CONTRADICTORY_STALE.test(value) &&
        !CONTRADICTORY_NO_ORDERS.test(value) &&
        !/尚無可計算的成交率|成交率未知|無法確認當期成交率|fill rate (?:not available|unknown)|current fill rate unavailable/i.test(value);
    }
    if (state === "no_orders") {
      return /尚未有委託|尚無委託/.test(value) &&
        !CONTRADICTORY_STALE.test(value) &&
        !CONTRADICTORY_UNAVAILABLE.test(value) &&
        !/成交率未知|無法計算成交率|無法確認當期成交率|fill rate (?:unknown|cannot be calculated)|current fill rate unavailable/i.test(value);
    }
    if (state === "unknown") {
      return /尚無可計算的成交率|成交率未知|無法計算成交率/.test(value) &&
        !CONTRADICTORY_STALE.test(value) &&
        !CONTRADICTORY_UNAVAILABLE.test(value) &&
        !CONTRADICTORY_NO_ORDERS.test(value);
    }
  } else if (locale === "en-US") {
    if (state === "stale") {
      return /\bstale\b/i.test(value) &&
        !CONTRADICTORY_UNAVAILABLE.test(value) &&
        !CONTRADICTORY_NO_ORDERS.test(value) &&
        !/fill rate (?:not available|unknown|cannot be calculated)|尚無可計算的成交率|成交率未知|無法計算成交率/i.test(value);
    }
    if (state === "unavailable") {
      return /temporarily unavailable|(?:data|source)(?:\s+is)?\s+unavailable/i.test(value) &&
        !CONTRADICTORY_STALE.test(value) &&
        !CONTRADICTORY_NO_ORDERS.test(value) &&
        !/fill rate (?:not available|unknown)|current fill rate unavailable|尚無可計算的成交率|成交率未知|無法確認當期成交率/i.test(value);
    }
    if (state === "no_orders") {
      return /no orders(?:\s+submitted)?/i.test(value) &&
        !CONTRADICTORY_STALE.test(value) &&
        !CONTRADICTORY_UNAVAILABLE.test(value) &&
        !/fill rate (?:unknown|cannot be calculated)|current fill rate unavailable|成交率未知|無法計算成交率|無法確認當期成交率/i.test(value);
    }
    if (state === "unknown") {
      return /fill rate (?:not available|unknown|unavailable)/i.test(value) &&
        !CONTRADICTORY_STALE.test(value) &&
        !CONTRADICTORY_UNAVAILABLE.test(value) &&
        !CONTRADICTORY_NO_ORDERS.test(value);
    }
  }
  return false;
}

function hasRawOrMixedUnits(text, expectedUnit) {
  const value = String(text ?? "");
  if (/\b(?:SHARES|LOTS|CONTRACTS|absolute_order_quantity|order_quantity)\b/.test(value)) return true;
  if (!string(expectedUnit)) return false;
  for (const unit of CJK_UNITS) {
    if (unit !== expectedUnit && value.includes(unit)) return true;
  }
  for (const unit of ASCII_UNITS) {
    if (unit === expectedUnit) continue;
    if (expectedUnit === "units" && unit === "unit") continue;
    if (expectedUnit === "shares" && unit === "share") continue;
    if (expectedUnit === "lots" && unit === "lot") continue;
    if (expectedUnit === "contracts" && unit === "contract") continue;
    if (new RegExp(`\\b${unit}\\b`, "i").test(value)) return true;
  }
  return false;
}

export function matchFillRateBasis(rate, filled, requested, expectedUnit, locale = "zh-TW") {
  const value = String(rate ?? "");
  if (hasRawOrMixedUnits(value, expectedUnit)) return false;
  const zh = value.match(/(?:區間|該次)?意向\s*([\d,]+(?:\.\d+)?)(?:\s*([^\s、，,）)0-9/%]+))?[^0-9\n]{0,8}成交\s*([\d,]+(?:\.\d+)?)(?:\s*([^\s、，,）)0-9/%]+))?/);
  if (zh) {
    if (locale === "en-US") return false;
    if (!hasNumber(zh[1], requested) || !hasNumber(zh[3], filled)) return false;
    if (string(expectedUnit)) return zh[2] === expectedUnit && zh[4] === expectedUnit;
    return !zh[2] || !zh[4] || zh[2] === zh[4];
  }
  const en = value.match(/(?:period\s+intent|requested)\s+([\d,]+(?:\.\d+)?)(?:\s+([^\s,()（）0-9/%]+))?\s*,\s*filled\s+([\d,]+(?:\.\d+)?)(?:\s+([^\s,()（）0-9/%]+))?/i);
  if (en) {
    if (locale === "zh-TW") return false;
    if (!hasNumber(en[1], requested) || !hasNumber(en[3], filled)) return false;
    if (string(expectedUnit)) return en[2] === expectedUnit && en[4] === expectedUnit;
    return !en[2] || !en[4] || en[2] === en[4];
  }
  const slash = value.match(/(?:^|[\s·(（])([\d,]+(?:\.\d+)?)\s*\/\s*([\d,]+(?:\.\d+)?)(?!\s*\/)(?:\s*([^\s·,;()（）0-9/%]+))?/);
  if (slash) {
    if (!hasNumber(slash[1], filled) || !hasNumber(slash[2], requested)) return false;
    if (string(expectedUnit)) return slash[3] === expectedUnit;
    return true;
  }
  return false;
}

export function pnlDefinitionMatches(text, definition, locale = "zh-TW") {
  if (!string(definition)) return false;
  const value = String(text ?? "");
  if (/損益定義未由來源證實|definition not verified by source/i.test(value)) return false;
  const raw = definition.trim();
  const rawRe = new RegExp(`(?:^|[\\s·(（])${escapePattern(raw)}(?=$|[\\s·)）])`, "i");
  if (rawRe.test(value)) return true;
  const d = raw.toLowerCase();
  if (["realized_plus_unrealized", "combined", "total", "realized_and_unrealized"].includes(d)) {
    return locale === "zh-TW" ? /已實現[＋+]未實現|合計損益/.test(value)
      : /combined realized\s*&\s*unrealized|realized\s*(?:&|\+|and)\s*unrealized/i.test(value);
  }
  if (d === "realized" || d === "realized_only") {
    return locale === "zh-TW" ? /已實現損益/.test(value) && !/未實現/.test(value)
      : /\brealized p&l\b/i.test(value) && !/unrealized/i.test(value);
  }
  if (d === "unrealized" || d === "unrealized_only") {
    return locale === "zh-TW" ? /未實現損益/.test(value) && !/已實現/.test(value)
      : /\bunrealized p&l\b/i.test(value) && !/\brealized/i.test(value);
  }
  if (d === "fill_cash_ledger_mark_to_market") {
    return locale === "zh-TW" ? /市價估值|帳本.*市價|已實現[＋+]未實現|合計損益/.test(value)
      : /mark[- ]to[- ]market|ledger.*valuation|combined realized\s*&\s*unrealized/i.test(value);
  }
  if (d === "net_ledger_pnl") {
    return locale === "zh-TW" ? /帳本淨損益|淨損益|已實現[＋+]未實現|合計損益/.test(value)
      : /net ledger p&l|ledger p&l|combined realized\s*&\s*unrealized/i.test(value);
  }
  return false;
}

export function hasCoverageCounts(text, covered, eligible) {
  const m = String(text ?? "").match(/(?:涵蓋|coverage|covered)[^0-9\n]{0,12}(\d[\d,]*)\s*\/\s*(\d[\d,]*)/i);
  return Boolean(m && hasNumber(m[1], covered, 0) && hasNumber(m[2], eligible, 0));
}

const LABELS = {
  fills: /成交筆數|成交數|交易筆數|成交.*筆|trades|fill count|fills/i,
  pnl: /損益|p&l|pnl/i,
  rate: /成交率|fill rate/i,
};
const stageText = (text, stage) => stage === "paper" ? /模擬|紙上|paper/i.test(text)
  : stage === "canary" ? /canary|金絲雀/i.test(text) : /實盤|live/i.test(text);

export function assessRow(source, row, locale = "zh-TW", dateCtx = {}) {
  const ctx = { locale, ...dateCtx };
  const failures = [];
  const check = (ok, code) => { if (!ok) failures.push(code); };
  check(row?.text?.includes(source.persona_name), "persona_name");
  check(row?.text?.includes(source.underlying_symbol), "symbol");
  check(stageText(row?.text || "", source.stage), "stage");
  const field = (kind) => (row?.fields || []).filter((x) => LABELS[kind].test(x.label)).map((x) => x.value).join(" ");
  const fills = field("fills"), pnl = field("pnl"), rate = field("rate");
  check(source.ledger_fill_count === null ? unknownText(fills) : hasNumber(fills, source.ledger_fill_count, 0), "ledger_fill_count");
  if (source.pnl === null) {
    check(unknownText(pnl) && !hasNumber(pnl, 0), "pnl_value_currency");
  } else {
    const currencyOk = string(source.pnl_currency) ? pnl.includes(source.pnl_currency) : !COMMON_CURRENCIES.test(pnl);
    check(hasNumber(pnl, source.pnl) && currencyOk, "pnl_value_currency");
    if (string(source.pnl_period_end_at)) {
      const periodOk = string(source.pnl_period)
        ? hasVisibleDateRange(pnl, source.pnl_period, source.pnl_period_end_at, ctx)
        : hasVisibleDate(pnl, source.pnl_period_end_at, ctx);
      check(periodOk, "pnl_period");
    }
  }
  const hasExplicitState = Object.hasOwn(source, "fill_rate_state") && source.fill_rate_state !== undefined;
  const effectiveState = hasExplicitState
    ? source.fill_rate_state
    : (source.requested_quantity > 0 && source.filled_quantity !== null ? "known" : "legacy_unknown");
  if (effectiveState === "known") {
    const expectedPct = 100 * source.filled_quantity / source.requested_quantity;
    check(hasPercent(rate, expectedPct), "fill_rate_percent");
    const unit = resolveExpectedUnit(source.quantity_unit, locale);
    check(matchFillRateBasis(rate, source.filled_quantity, source.requested_quantity, unit, locale), "fill_rate_basis_unit");
    const wb = windowBounds(source.fill_rate_window);
    if (wb) {
      const periodOk = !/計算期間未由來源標示|period not specified by source/i.test(rate) && (
        wb.kind === "label" ? rate.includes(wb.label)
          : wb.start && wb.end ? hasVisibleDateRange(rate, wb.start, wb.end, ctx)
            : wb.start ? hasVisibleDate(rate, wb.start, ctx)
              : wb.label ? rate.includes(wb.label) : false
      );
      check(periodOk, "fill_rate_period");
    }
  } else if (effectiveState === "legacy_unknown") {
    check(unknownText(rate) && !hasCurrentPercentOrRatio(rate), "fill_rate_unknown");
  } else {
    if (hasCurrentPercentOrRatio(rate)) failures.push("fill_rate_unexpected_current_percent");
    check(matchesFillRateStateMessage(rate, effectiveState, locale), `fill_rate_${effectiveState}`);
  }
  check(row?.links?.some((l) => {
    const u = safeTarget(l.href);
    const scoped = u?.pathname === `/management/personas/${encodeURIComponent(source.persona_id)}` ||
      (u?.pathname === "/management/trade-journeys" && u.searchParams.get("persona_id") === source.persona_id);
    return scoped && l.visible && l.inViewportX;
  }), "primary_entry_without_horizontal_scroll");
  return failures;
}

function groupCardMatchesScope(text, g, locale, dateCtx) {
  const start = groupStart(g), end = groupEnd(g), def = groupDefinition(g);
  if (!stageText(text, g.stage) || !text.includes(g.currency)) return false;
  if (carriedGroup(g)) {
    if (stageText(text, "live") || stageText(text, "canary")) return false;
    const label = locale === "zh-TW" ? "歷史損益小計 · 估值時間" : "Historical subtotal · Valued at";
    const card = normalizeSpace(text);
    const stamp = dateCandidates(end, dateCtx).map((date) => label + " " + date).find((s) => card.includes(s));
    // Valuation and interval are separate claims. A date or coverage digit
    // cannot substitute for a currency amount, especially a measured zero.
    const amounts = [...card.matchAll(/\b([A-Z]{3,5})\s+([−+-]?\d[\d,]*(?:\.\d+)?)/g)];
    if (!stamp || amounts.length !== 1 || amounts[0][1] !== g.currency || !hasNumber(amounts[0][2], g.value) ||
        !hasCoverageCounts(card, g.covered_persona_count, g.eligible_persona_count)) return false;
    text = card.replace(stamp, "");
  } else if (!freshGroup(g) || /歷史損益小計|historical subtotal/i.test(text)) return false;
  if (string(end)) {
    if (!hasVisibleDateRange(text, start, end, dateCtx)) return false;
  } else if (!hasVisibleDate(text, start, dateCtx)) return false;
  if (string(def) && !pnlDefinitionMatches(text, def, locale)) return false;
  return true;
}

export function assessOverview(sources, snapshot, locale) {
  const dateCtx = { locale, timeZone: snapshot.timeZone, formattedDates: snapshot.formattedDates };
  const failures = [];
  if (snapshot.pageOverflow) failures.push("page_horizontal_overflow");
  for (const [i, r] of sources.rows.entries()) {
    const matches = snapshot.rows.filter((x) => x.text.includes(r.persona_name) && x.text.includes(r.underlying_symbol));
    if (matches.length !== 1) failures.push(`row[${i}]:unique_named_runtime_missing`);
    else {
      const row = matches[0];
      failures.push(...assessRow(r, row, locale, dateCtx).map((f) => `row[${i}]:${f}`));
      if (snapshot.narrow) {
        if (row.fields.length !== 5 || row.fields.some((field) => !field.readable))
          failures.push(`row[${i}]:narrow_persona_fields`);
        if (row.links.some((link) => !link.visible || !link.inViewportX))
          failures.push(`row[${i}]:narrow_persona_links`);
      }
    }
  }
  const ids = sources.rows.flatMap((r) => [r.runtime_id, r.binding_id, r.persona_id]);
  if (ids.some((id) => snapshot.text.includes(id))) failures.push("source_ids_visible_by_default");
  if (sources.excluded.some((r) => Object.values(r).filter(string).some((v) => snapshot.text.includes(v)))) failures.push("probe_persona_visible");
  if (/LIVE BFF|Row health|Checks|runtime_binding_service|telemetry_service|列健康|檢查項/i.test(snapshot.text)) failures.push("engineering_diagnostics_visible_by_default");
  if (!snapshot.diagnosticsCollapsed) failures.push("diagnostics_not_collapsed");
  if (!snapshot.heading.includes(locale === "zh-TW" ? "交易脈動" : "Trading Pulse")) failures.push("locale_heading");
  if (locale === "en-US" && /成交率|資料診斷|模擬交易|尚未成交/.test(snapshot.text)) failures.push("mixed_locale");
  if (locale === "zh-TW" && /Fill Rate|Runtime Status|Execution Quality/.test(snapshot.text)) failures.push("mixed_locale");
  const distinct = new Set(sources.rows.map((r) => r.persona_id)).size;
  const summary = snapshot.summaryText || "";
  if (!/Persona|人數|營運/.test(summary) || !hasNumber(summary, distinct, 0)) failures.push("operator_persona_count");
  for (const [i, g] of sources.pnl_groups.entries()) {
    const candidate = snapshot.groups?.find((x) => groupCardMatchesScope(x, g, locale, dateCtx));
    if (!candidate || !hasNumber(candidate, g.value) ||
      !hasCoverageCounts(candidate, g.covered_persona_count, g.eligible_persona_count)) failures.push(`group[${i}]:scope_value_coverage`);
  }
  // Subtotal regions are separate from row PnL: a finite per-row amount does
  // not authorize summing rows with unverified currency or different periods.
  const claimedSubtotals = new Set();
  for (const text of snapshot.subtotals || []) {
    const match = sources.pnl_groups.find((g) => !claimedSubtotals.has(g) && groupCardMatchesScope(text, g, locale, dateCtx) &&
      hasNumber(text, g.value) &&
      (!/涵蓋|coverage|covered/i.test(text) || hasCoverageCounts(text, g.covered_persona_count, g.eligible_persona_count)));
    if (match) claimedSubtotals.add(match);
    else failures.push("unverified_comparable_subtotal");
  }
  return failures;
}

function wireWindowMatches(actual, expected) {
  const eb = windowBounds(expected);
  if (!eb) return true;
  if (eb.kind === "label") return actual === eb.label || actual?.window === eb.label;
  const ab = windowBounds(actual);
  if (!ab) return false;
  if (eb.start && ab.start !== eb.start) return false;
  if (eb.end && ab.end !== eb.end) return false;
  if (eb.label && !eb.start && ab.label !== eb.label) return false;
  return true;
}

function wireGroupMatchesWitness(actual, g) {
  const actualStart = actual?.period_start_at ?? actual?.period ?? actual?.period_label ?? null;
  if (actual?.stage !== g.stage || !isIsoCurrency(actual?.currency) || actual.currency !== g.currency ||
    actualStart !== groupStart(g)) return false;
  if (carriedGroup(g)) {
    if (actual.source_status !== "stale" || actual.stale_runtime_count !== g.stale_runtime_count ||
        actual.period_start_at !== groupStart(g) ||
        actual.period_end_at !== groupEnd(g) || actual.as_of !== groupEnd(g) ||
        actual.pnl_definition !== LEDGER_PNL) return false;
    if (Object.hasOwn(actual, "member_runtime_ids") && (!Array.isArray(actual.member_runtime_ids) ||
        !eq([...actual.member_runtime_ids].sort(), [...g.member_runtime_ids].sort()))) return false;
  } else if (!freshGroup(g) || !freshGroup(actual)) return false;
  if (isExtendedGroup(g)) {
    const expectedEnd = groupEnd(g), expectedDef = groupDefinition(g);
    const actualEnd = actual?.period_end_at ?? actual?.as_of ?? null;
    const actualDef = actual?.pnl_definition ?? actual?.definition ?? null;
    if (actualEnd !== expectedEnd || actualDef !== expectedDef) return false;
    if (actual.period != null && actual.period !== groupStart(g)) return false;
    if (actual.definition != null && actual.definition !== expectedDef) return false;
    if (actual.period_end_at != null && actual.period_end_at !== expectedEnd) return false;
    if (actual.as_of != null && actual.as_of !== expectedEnd) return false;
  }
  return true;
}

/** Raw BFF checks are separate from visible browser assertions. */
export function assessWire(sources, overview, rankings) {
  const failures = [], data = unwrap(overview), ranks = unwrap(rankings);
  const rows = data?.runtime_rows || [];
  if (!eq(rows.map((r) => r.runtime_id).sort(), sources.rows.map((r) => r.runtime_id).sort())) failures.push("runtime_roster");
  const scope = data?.summary?.operator_scope;
  if (scope?.status !== "verified" || scope?.persona_count !== new Set(sources.rows.map((r) => r.persona_id)).size ||
    scope?.runtime_count !== sources.rows.length) failures.push("operator_scope_denominators");
  const wireRows = [];
  const carriedIds = new Set(sources.pnl_groups.filter(carriedGroup).flatMap((g) => g.member_runtime_ids));
  for (const [i, s] of sources.rows.entries()) {
    const r = rows.find((r) => r.runtime_id === s.runtime_id), c = r?.performance_context;
    const identityValid = r?.persona_id === s.persona_id && r?.persona_name === s.persona_name &&
      (r?.runtime_binding_id ?? r?.binding_id) === s.binding_id;
    if (!identityValid) failures.push(`row[${i}]:identity_binding`);
    if (c?.ledger_fill_count !== s.ledger_fill_count || r?.telemetry_summary?.metrics?.pnl !== s.pnl) failures.push(`row[${i}]:ledger_values`);
    const wireCurrency = c?.pnl_currency ?? null;
    const currencyValid = s.pnl_currency === null ? wireCurrency === null
      : isIsoCurrency(wireCurrency) && wireCurrency === s.pnl_currency && c?.pnl_currency_status !== "mixed";
    const metricUnitValid = !c?.metric_units || !Object.hasOwn(c.metric_units, "pnl") || (c.metric_units.pnl ?? null) === s.pnl_currency;
    const wireStart = c?.pnl_period ?? c?.pnl_period_label ?? c?.pnl_period_start_at ?? null;
    const wireEnd = c?.pnl_period_end_at ?? c?.pnl_at ?? null;
    const periodStartValid = Boolean(c) && ["pnl_period", "pnl_period_label", "pnl_period_start_at"].some((k) => Object.hasOwn(c, k)) &&
      wireStart === s.pnl_period;
    let periodEndValid = true;
    if (Object.hasOwn(s, "pnl_period_end_at") && s.pnl_period_end_at !== undefined) {
      const hasEndKey = Boolean(c) && ["pnl_period_end_at", "pnl_at"].some((k) => Object.hasOwn(c, k));
      const endConsistent = !(c?.pnl_period_end_at != null && c?.pnl_at != null && c.pnl_period_end_at !== c.pnl_at);
      periodEndValid = hasEndKey && wireEnd === s.pnl_period_end_at && endConsistent;
    }
    let defValid = true;
    if (Object.hasOwn(s, "pnl_definition") && s.pnl_definition !== undefined) {
      defValid = Boolean(c) && Object.hasOwn(c, "pnl_definition") && (c.pnl_definition ?? null) === s.pnl_definition;
    }
    if (!c || !Object.hasOwn(c, "pnl_currency") || !currencyValid || !metricUnitValid || !periodStartValid || !periodEndValid || !defValid)
      failures.push(`row[${i}]:pnl_scope`);
    // Project the observed values into the same shape used to audit the
    // witness. A mismatched row cannot back a group even if errors cancel out.
    const validRow = identityValid && r?.telemetry_summary?.metrics?.pnl === s.pnl &&
      currencyValid && metricUnitValid && periodStartValid && periodEndValid && defValid;
    // A stale row may retain its status for this subtotal only. Neither a
    // wire flag alone nor a different stale member with the same amount works.
    const expectedCarry = carriedIds.has(s.runtime_id) && staleMeasurement(s);
    const wireCarry = c?.pnl_carry_basis === PAUSED_PAPER_CARRY && explicitlyStale(c);
    const carryValid = expectedCarry ? wireCarry : c?.pnl_carry_basis == null;
    if (!carryValid) failures.push(`row[${i}]:pnl_carry_basis`);
    const backed = validRow && carryValid && c?.metric_reasons?.pnl_comparison !== "ledger_book_unverified" &&
      (expectedCarry || (!stalePnl(s) && !stalePnl(c)));
    wireRows.push({
      runtime_id: r?.runtime_id, persona_id: r?.persona_id, stage: s.stage, deployment_stage: r?.deployment_stage,
      pnl: r?.telemetry_summary?.metrics?.pnl, pnl_currency: wireCurrency,
      pnl_period: wireStart, pnl_period_start_at: c?.pnl_period_start_at, pnl_period_end_at: wireEnd,
      pnl_definition: c?.pnl_definition,
      source_status: backed ? c?.source_status : "unavailable",
    });
    if (Object.hasOwn(s, "fill_rate_state") && s.fill_rate_state !== undefined) {
      const srcStatus = String(c?.source_status ?? "").trim().toLowerCase();
      const details = c?.fill_rate_details;
      const detStatus = String(details?.status ?? "").trim().toLowerCase();
      const reasons = [c?.metric_reasons?.fill_rate, details?.reason].map((v) => String(v ?? "").trim().toLowerCase()).filter(Boolean);
      const metricVal = r?.telemetry_summary?.metrics?.fill_rate;
      const isStale = srcStatus === "stale" || detStatus === "stale" || reasons.includes("stale") || reasons.includes("telemetry_stale");
      const isUnavailable = srcStatus === "unavailable" || detStatus === "unavailable" || reasons.includes("source_unavailable") || reasons.includes("telemetry_unavailable") || reasons.includes("unavailable");
      const isNoOrders = reasons.includes("no_submitted_orders") || (details?.denominator === 0 && (details?.numerator === 0 || details?.numerator === null));
      let wireFillOk = false;
      if (s.fill_rate_state === "known") {
        const expectedRate = s.filled_quantity / s.requested_quantity;
        const detailsOk = !details || ((!detStatus || ["known", "available", "ok", "verified"].includes(detStatus)) &&
          details.numerator === s.filled_quantity && details.denominator === s.requested_quantity);
        const windowOk = !s.fill_rate_window || wireWindowMatches(details?.window ?? c?.metric_periods?.fill_rate, s.fill_rate_window);
        wireFillOk = !isStale && !isUnavailable && finite(metricVal) && Math.abs(metricVal - expectedRate) < 1e-7 && detailsOk && windowOk;
      } else if (s.fill_rate_state === "stale") {
        wireFillOk = isStale;
      } else if (s.fill_rate_state === "unavailable") {
        wireFillOk = isUnavailable;
      } else if (s.fill_rate_state === "no_orders") {
        wireFillOk = !isStale && !isUnavailable && (metricVal === null || metricVal === undefined) && isNoOrders;
      } else if (s.fill_rate_state === "unknown") {
        wireFillOk = !isStale && !isUnavailable && !isNoOrders && (metricVal === null || metricVal === undefined);
      }
      if (!wireFillOk) failures.push(`row[${i}]:fill_rate_wire`);
    }
  }
  const actualGroups = data?.summary?.pnl_groups || [];
  const unmatchedActual = actualGroups.length !== sources.pnl_groups.length ||
    actualGroups.some((x) => !sources.pnl_groups.some((g) => wireGroupMatchesWitness(x, g)));
  if (unmatchedActual) failures.push("unverified_comparable_subtotal");
  const claimed = new Set();
  for (const [i, g] of sources.pnl_groups.entries()) {
    const matches = actualGroups.filter((x) => wireGroupMatchesWitness(x, g));
    const actual = matches.length === 1 ? matches[0] : null;
    const valsOk = Boolean(actual) && finite(actual.value) && Math.abs(actual.value - g.value) < 1e-7 &&
      actual.covered_persona_count === g.covered_persona_count && actual.eligible_persona_count === g.eligible_persona_count;
    if (!valsOk) { failures.push(`group[${i}]:wire_scope_sum`); continue; }
    if (groupProblem(g, wireRows, claimed, actual))
      failures.push(`group[${i}]:wire_stale_or_unbacked`);
  }
  // ManagementService returns blocks in data.items, and the sorted value is
  // ranking_metric_value. Never fall through a null/missing value to another
  // field: zero is measured, null and an absent measurement are distinct.
  const blocks = ranks?.items;
  const criteria = { "pnl-leaders": ["pnl", "desc"], "drawdown-control": ["drawdown", "asc"],
    "execution-quality": ["fill_rate", "desc"], "sharpe-leaders": ["sharpe_ratio", "desc"] };
  if (!Array.isArray(blocks) || !eq(blocks.map((b) => b?.block_id).sort(), Object.keys(criteria).sort()))
    failures.push("rankings_missing");
  for (const block of Array.isArray(blocks) ? blocks : []) {
    const criterion = criteria[block?.block_id];
    if (!criterion || block.metric !== criterion[0] || block.sort_order !== criterion[1] || !Array.isArray(block.items)) {
      failures.push("rankings_invalid_block"); continue;
    }
    const seen = new Set(), scopes = [];
    for (const item of block.items) {
      const source = sources.rows.find((r) => r.persona_id === item?.persona_id && r.runtime_id === item?.runtime_id);
      const row = rows.find((r) => r.runtime_id === item?.runtime_id), c = row?.performance_context;
      const itemBinding = item?.runtime_binding_id ?? item?.binding_id;
      if (!source || item.persona_name !== source.persona_name || seen.has(item.runtime_id) ||
        (itemBinding !== undefined && itemBinding !== source.binding_id))
        failures.push("rankings_wrong_operator");
      seen.add(item?.runtime_id);
      const value = item?.ranking_metric_value;
      const observed = row?.telemetry_summary?.metrics?.[block.metric];
      const scope = item?.comparison_scope;
      const scopeObj = Boolean(scope) && typeof scope === "object" && !Array.isArray(scope);
      const isReturnOnCapital = block.metric === "pnl" && scopeObj && (
        scope.basis === "return_on_capital" ||
        (Boolean(scope.period) && typeof scope.period === "object" && !Array.isArray(scope.period) &&
          scope.period.basis === "return_on_capital")
      );
      const expectedReturn = source?.return_on_capital;
      const ratiosClose = (a, b) => finite(a) && finite(b) &&
        Math.abs(a - b) <= Math.max(1e-7, 1e-9 * Math.max(Math.abs(a), Math.abs(b)));
      const sourceReturnMalformed = block.metric === "pnl" && Object.hasOwn(source ?? {}, "return_on_capital") &&
        expectedReturn !== undefined && expectedReturn !== null && !finite(expectedReturn);
      const itemReturnMismatch = Object.hasOwn(item ?? {}, "return_on_capital") && item.return_on_capital !== undefined &&
        !ratiosClose(item.return_on_capital, value);
      const valueBad = isReturnOnCapital
        ? (!string(item?.persona_name) || !ratiosClose(value, expectedReturn) || itemReturnMismatch ||
            !finite(source?.pnl) || !finite(observed) || observed !== source.pnl || item?.pnl !== observed)
        : (!string(item?.persona_name) || !finite(value) || value !== observed || sourceReturnMalformed ||
            item?.[block.metric] !== value || (block.metric === "pnl" && value !== source?.pnl));
      if (valueBad) failures.push("rankings_name_or_value");
      const window = c?.fill_rate_details?.window;
      const period = block.metric === "fill_rate" && window?.start_at && window?.end_exclusive_at
        ? window : c?.metric_periods?.[block.metric];
      const sourceStale = ["stale", "unavailable"].includes(String(source?.source_status ?? "").toLowerCase());
      const wireStale = ["stale", "unavailable"].includes(String(c?.source_status ?? "").toLowerCase()) ||
        c?.staleness?.is_stale === true ||
        ["stale", "unavailable"].includes(String(c?.staleness?.status ?? "").toLowerCase());
      const itemCtx = item?.performance_context;
      const itemCtxBad = Boolean(itemCtx) && (
        ["stale", "unavailable"].includes(String(itemCtx.source_status ?? "").toLowerCase()) ||
        itemCtx.staleness?.is_stale === true ||
        ["stale", "unavailable"].includes(String(itemCtx.staleness?.status ?? "").toLowerCase()) ||
        itemCtx.pnl_currency_status === "mixed" ||
        (Object.hasOwn(itemCtx, "pnl_at") && itemCtx.pnl_at !== undefined && itemCtx.pnl_at !== c?.pnl_at) ||
        (Object.hasOwn(itemCtx, "pnl_currency") && itemCtx.pnl_currency !== undefined && itemCtx.pnl_currency !== c?.pnl_currency) ||
        (Object.hasOwn(itemCtx, "pnl_definition") && itemCtx.pnl_definition !== undefined && itemCtx.pnl_definition !== c?.pnl_definition));
      const itemStageBad = Object.hasOwn(item ?? {}, "deployment_stage") && item.deployment_stage !== undefined &&
        item.deployment_stage !== scope?.stage;
      const sourceStageBad = string(source?.stage) && scope?.stage !== source.stage;
      const rankingUnitBad = Object.hasOwn(item ?? {}, "ranking_unit") && item.ranking_unit !== undefined &&
        item.ranking_unit !== scope?.unit;
      const pnlBaseScopeBad = block.metric === "pnl" && (
        !isIsoCurrency(source?.pnl_currency) || !string(source?.pnl_period) ||
        c?.pnl_currency !== source.pnl_currency || c?.pnl_currency_status === "mixed" ||
        c?.metric_units?.pnl !== source.pnl_currency ||
        !period || period.start_at !== source.pnl_period || !string(c?.pnl_at) || !string(c?.pnl_definition) ||
        scope?.definition !== c.pnl_definition ||
        (Object.hasOwn(source ?? {}, "pnl_period_end_at") && source.pnl_period_end_at !== undefined &&
          (!string(source.pnl_period_end_at) || period.as_of !== source.pnl_period_end_at || c.pnl_at !== source.pnl_period_end_at)) ||
        (Object.hasOwn(source ?? {}, "pnl_definition") && source.pnl_definition !== undefined &&
          (!string(source.pnl_definition) || scope?.definition !== source.pnl_definition)));
      const pnlReturnScopeBad = isReturnOnCapital && (
        scope.basis !== "return_on_capital" ||
        !isDeepStrictEqual(scope.period, { basis: "return_on_capital" }) ||
        scope.unit !== "fraction" ||
        !isIsoCurrency(scope.currency) || scope.currency !== source?.pnl_currency ||
        scope.definition !== "fill_cash_ledger_mark_to_market" ||
        c?.pnl_definition !== "fill_cash_ledger_mark_to_market");
      const pnlAmountScopeBad = block.metric === "pnl" && !isReturnOnCapital && (
        scope?.unit !== source?.pnl_currency ||
        (scopeObj && Object.hasOwn(scope, "basis") && scope.basis !== undefined) ||
        finite(expectedReturn));
      const scopeUnitBad = isReturnOnCapital
        ? scope.unit !== "fraction"
        : (!string(scope?.unit) || scope.unit !== c?.metric_units?.[block.metric]);
      const scopePeriodBad = isReturnOnCapital
        ? !isDeepStrictEqual(scope.period, { basis: "return_on_capital" })
        : !isDeepStrictEqual(scope?.period, period);
      const fillRateScopeBad = block.metric === "fill_rate" && (
        scope?.basis !== c?.fill_rate_basis || scope?.quantity_unit !== c?.fill_rate_details?.unit ||
        ["stale", "unavailable"].includes(String(c?.fill_rate_details?.status ?? "").toLowerCase()) ||
        (Object.hasOwn(source ?? {}, "fill_rate_state") && source.fill_rate_state !== undefined && source.fill_rate_state !== "known"));
      if (item?.ranking_eligible !== true || item?.ranking_metric !== block.metric || item?.ranking_block_id !== block.block_id ||
        !scopeObj || !string(scope.stage) || scope.stage !== row?.deployment_stage || sourceStageBad || itemStageBad ||
        scopeUnitBad || rankingUnitBad || sourceStale || wireStale || itemCtxBad || !period ||
        !(string(period.start_at) || (string(period.as_of) && string(period.window))) ||
        scopePeriodBad || pnlBaseScopeBad || pnlReturnScopeBad || pnlAmountScopeBad || fillRateScopeBad)
        failures.push("rankings_unverified_scope");
      // Ranks restart in each comparable scope; never compare different money
      // currencies, stages or observation windows as a single league table.
      const previous = scopes.find((entry) => isDeepStrictEqual(entry.scope, scope));
      if (item?.rank !== (previous?.rank ?? 0) + 1 || (previous &&
        (block.sort_order === "desc" ? value > previous.value : value < previous.value))) failures.push("rankings_invalid_order");
      if (previous) Object.assign(previous, { rank: item?.rank, value });
      else scopes.push({ scope, rank: item?.rank, value });
    }
    if (!Number.isInteger(block.eligible_item_count) || !Number.isInteger(ranks?.summary?.limit) || ranks.summary.limit < 1 ||
      block.items.length !== Math.min(block.eligible_item_count, ranks.summary.limit) ||
      !Number.isInteger(block.missing_metric_count) || !Array.isArray(block.missing_metric_runtime_ids) ||
      block.missing_metric_count !== block.missing_metric_runtime_ids.length ||
      new Set(block.missing_metric_runtime_ids).size !== block.missing_metric_count ||
      block.eligible_item_count + block.missing_metric_count !== rows.length ||
      block.missing_metric_runtime_ids.some((id) => !rows.some((r) => r.runtime_id === id) || seen.has(id)))
      failures.push("rankings_coverage");
  }
  if (!eq(ranks?.summary?.operator_scope, scope)) failures.push("ranking_denominator_mismatch");
  return failures;
}

const SOURCE_TS_FIELDS = [
  "latest_report_at",
  "pnl_at",
  "last_fill_at",
  "collected_at",
  "last_event_at",
  "pnl_period_end_at",
  "fill_rate_window_end_at",
  "pnl_metric_as_of",
];

function extractWireSourceState(overview) {
  const data = unwrap(overview);
  return [...(data?.runtime_rows || [])]
    .sort((a, b) => String(a?.runtime_id || "").localeCompare(String(b?.runtime_id || "")))
    .map((r) => {
      const c = r?.performance_context || {}, t = r?.telemetry_summary || {};
      const frWin = windowBounds(c.fill_rate_details?.window ?? c.metric_periods?.fill_rate);
      return {
        runtime_id: r?.runtime_id ?? null,
        binding_id: r?.runtime_binding_id ?? r?.binding_id ?? null,
        stage: r?.deployment_stage ?? null,
        latest_report_at: c.latest_report_at ?? null,
        pnl_at: c.pnl_at ?? null,
        last_fill_at: c.last_fill_at ?? null,
        collected_at: t.collected_at ?? null,
        last_event_at: t.last_event_at ?? null,
        pnl_period_end_at: c.pnl_period_end_at ?? null,
        fill_rate_window_end_at: frWin?.end ?? null,
        pnl_metric_as_of: c.metric_periods?.pnl?.as_of ?? null,
      };
    });
}

/**
 * Deterministic stamp of underlying overview source identity and source timestamps only.
 * Excludes volatile request-time fields (meta.snapshot_at, performance_context.snapshot_at,
 * staleness.age_seconds) and derived projections (summary.pnl_groups, rankings blocks).
 */
export function wireSourceStamp(overview) {
  return digest({ rows: extractWireSourceState(overview) });
}

/**
 * True only when nextOverview independently demonstrates forward underlying source
 * progression (at least one source timestamp advanced on the same runtime roster,
 * with zero timestamp regressions). Derived ranking/subtotal edits and volatile
 * read-time clocks never qualify.
 */
export function hasSourceProgression(prevOverview, nextOverview) {
  const prevRows = extractWireSourceState(prevOverview);
  const nextRows = extractWireSourceState(nextOverview);
  if (prevRows.length === 0 || prevRows.length !== nextRows.length) return false;
  const prevById = new Map(prevRows.map((r) => [r.runtime_id, r]));
  const nextById = new Map(nextRows.map((r) => [r.runtime_id, r]));
  if (prevById.size !== prevRows.length || nextById.size !== nextRows.length) return false;
  let advanced = false;
  for (const next of nextRows) {
    const prev = prevById.get(next.runtime_id);
    if (!prev || prev.binding_id !== next.binding_id || prev.stage !== next.stage) return false;
    for (const key of SOURCE_TS_FIELDS) {
      const a = prev[key], b = next[key];
      if (a === b) continue;
      if (a == null && isIsoTimestamp(b)) { advanced = true; continue; }
      if (isIsoTimestamp(a) && isIsoTimestamp(b)) {
        const ta = Date.parse(a), tb = Date.parse(b);
        if (tb > ta) { advanced = true; continue; }
        if (tb < ta) return false;
        continue;
      }
      return false;
    }
  }
  return advanced;
}

/**
 * Bounded same-data reconciliation. Retries ONLY when a re-read independently
 * demonstrates forward underlying source progression; stops immediately as
 * source_unchanged so ranking/subtotal-only or uncorroborated flips never
 * retry away failures.
 */
export async function reconcileWireReads({
  sources,
  initialOverview = null,
  initialRankings = null,
  readOverview,
  readRankings,
  maxAttempts = MAX_RECONCILE_ATTEMPTS,
}) {
  assert.ok(Number.isInteger(maxAttempts) && maxAttempts >= 1 && maxAttempts <= 5, "bounded maxAttempts");
  let overview = initialOverview ?? await readOverview();
  let rankings = initialRankings ?? await readRankings();
  let failures = assessWire(sources, overview, rankings);
  if (failures.length === 0) {
    return { failures, overview, rankings, attempts: 1, reconciled: false, source_updates: 0, stopped_reason: "passed" };
  }
  let prevStamp = wireSourceStamp(overview);
  let sourceUpdates = 0;
  for (let attempt = 2; attempt <= maxAttempts; attempt++) {
    const nextOverview = await readOverview();
    const nextRankings = await readRankings();
    const nextStamp = wireSourceStamp(nextOverview);
    if (nextStamp === prevStamp || !hasSourceProgression(overview, nextOverview)) {
      return { failures, overview, rankings, attempts: attempt, reconciled: false, source_updates: sourceUpdates, stopped_reason: "source_unchanged" };
    }
    sourceUpdates++;
    overview = nextOverview;
    rankings = nextRankings;
    prevStamp = nextStamp;
    failures = assessWire(sources, overview, rankings);
    if (failures.length === 0) {
      return { failures, overview, rankings, attempts: attempt, reconciled: true, source_updates: sourceUpdates, stopped_reason: "reconciled" };
    }
  }
  return { failures, overview, rankings, attempts: maxAttempts, reconciled: false, source_updates: sourceUpdates, stopped_reason: "attempt_cap_reached" };
}

export function assessPersona(source, tenant, body, text) {
  const record = unwrap(body), r = record?.persona ?? record;
  const failures = [];
  const ids = [r?.persona_id, r?.id].filter((v) => v !== undefined);
  if (!ids.length || ids.some((id) => id !== source.persona_id)) failures.push("detail_persona_identity");
  const tenants = [r?.tenant_id, r?.tenantId, record?.tenant_id, record?.tenantId].filter((v) => v !== undefined);
  if (!tenants.length || tenants.some((t) => t !== tenant)) failures.push("detail_tenant");
  const symbol = String(source.underlying_symbol || "").replace(/\.(?:TWSE|TPEX)$/, "");
  if (!text.includes(source.persona_name) || !string(symbol) || !(text.includes(source.underlying_symbol) || text.includes(symbol)) || !stageText(text, source.stage)) failures.push("detail_visible_object_and_stage");
  return failures;
}

const escapePattern = (value) => String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// Journey titles put the full/short Persona name directly before the optional
// localized side and symbol. Whitespace alone cannot delimit the Persona name.
export function journeyHeadingPattern(history) {
  const full = history.persona_name.trim();
  const short = full.split(/[｜|]/)[0].trim() || full;
  const names = [...new Set([full, short])].map(escapePattern).join("|");
  const symbols = [...new Set([history.symbol, history.symbol.split(".")[0]])].map(escapePattern).join("|");
  return new RegExp(`^(?:${names})\\s+(?:(?:買|賣|Buy|Sell)\\s+)?(?:${symbols})(?=\\s|$)`);
}

export function assessJourneyReads(history, detail, timeline) {
  const failures = [];
  for (const [label, capture, suffix] of [["detail", detail, ""], ["timeline", timeline, "/timeline"]]) {
    if (capture?.path !== `/bff/management/trade-journeys/${history.journey_id}${suffix}` || capture?.status !== 200)
      failures.push(`journey_${label}_http_200`);
    const query = new URLSearchParams(capture?.query);
    if (query.getAll("tenant_id").length !== 1 || query.get("tenant_id") !== history.tenant_id ||
      query.getAll("environment").length !== 1 || query.get("environment") !== history.environment)
      failures.push(`journey_${label}_query_scope`);
  }
  return failures;
}

export function assessJourney(history, detail, text, locale, heading = text) {
  if (!history) return ["missing_historical_event_witness"];
  const d = unwrap(detail), r = d?.row ?? d?.journey ?? d;
  const failures = [];
  for (const k of ["journey_id", "persona_id", "tenant_id", "environment"])
    if (r?.[k] !== history[k]) failures.push(`journey_${k}`);
  const events = d?.timeline ?? d?.events ?? [];
  const event = events.find((e) => e.source_event_id === history.event_id || e.event_id === history.event_id);
  const outcome = r?.outcome ?? d?.outcome;
  if (!event || !Number.isFinite(Date.parse(event.occurred_at)) || Date.parse(event.occurred_at) !== Date.parse(history.occurred_at)) failures.push("historical_event_time");
  const cause = event?.reason_code === history.reason_code ? event : outcome;
  if (cause?.reason_code !== history.reason_code || cause?.submitted_to_broker !== false ||
    ![event?.source_event_id, event?.event_id, outcome?.source_event_id].includes(history.event_id)) failures.push("historical_source_reason");
  const amounts = cause?.reason_detail ?? cause;
  for (const k of ["required", "available", "requested_quantity"])
    if (amounts?.[k] !== history[k]) failures.push(`historical_${k}`);
  const symbol = new RegExp(`(?:^|\\s)${escapePattern(history.symbol)}(?=\\s|$)`);
  if (!journeyHeadingPattern(history).test(heading) ||
    !(symbol.test(text) || symbol.test(heading)) || !stageText(text, history.environment)) failures.push("journey_visible_object_scope");
  // The immutable witness may use older business wording; the existing Journey
  // page translates this same wire reason_code with these canonical labels.
  const renderedReason = history.reason_code === "insufficient_cash"
    ? { "zh-TW": "現金不足", "en-US": "Not enough cash" }[locale] : null;
  // Journey renders cash in whole units unless rounding hides the pair's
  // difference. Keep legacy decimals and the exact independent wire checks above.
  const wholeCashPair = history.reason_code === "insufficient_cash" && finite(history.required) && finite(history.available) &&
    history.required !== history.available && Math.sign(history.required - history.available) ===
      Math.sign(Number(history.required.toFixed(0)) - Number(history.available.toFixed(0)));
  const visibleAmounts = (hasNumber(text, history.required) && hasNumber(text, history.available)) ||
    (wholeCashPair && hasNumber(text, history.required, 0) && hasNumber(text, history.available, 0));
  if (![history.reason_text[locale], renderedReason].some((reason) => string(reason) && text.includes(reason)) || !visibleAmounts ||
    !hasNumber(text, history.requested_quantity)) failures.push("journey_visible_source_reason");
  return failures;
}

// Semantic DOM only: no adapter imports, no test IDs supplied by A/B/D.
export async function snapshotPage(page, sources) {
  const timestamps = new Set();
  for (const r of sources?.rows || []) {
    for (const candidate of [r?.pnl_period, r?.pnl_period_end_at]) if (isIsoTimestamp(candidate)) timestamps.add(candidate);
    const wb = windowBounds(r?.fill_rate_window);
    if (wb?.kind === "range") {
      if (isIsoTimestamp(wb.start)) timestamps.add(wb.start);
      if (isIsoTimestamp(wb.end)) timestamps.add(wb.end);
    }
  }
  for (const g of sources?.pnl_groups || []) {
    for (const candidate of [g?.period, g?.period_start_at, g?.period_end_at, g?.as_of])
      if (isIsoTimestamp(candidate)) timestamps.add(candidate);
  }
  return page.evaluate(({ sources, timestamps }) => {
    const visible = (e) => !!e && e.getClientRects().length > 0 && getComputedStyle(e).visibility !== "hidden";
    const text = (e) => e?.innerText || "";
    const h1 = [...document.querySelectorAll("h1")].find(visible);
    const root = h1?.closest("section") || document.querySelector("main") || document.body;
    const diagnostic = [...root.querySelectorAll("summary,button")].find((e) => /資料診斷|技術診斷|diagnostic/i.test(text(e)));
    const candidates = [...root.querySelectorAll("tbody tr,article,[role=row],[data-persona-id]")].filter(visible);
    // Accessible card/dialog layouts may use a named group rather than a table.
    for (const r of sources.rows) {
      if (candidates.some((e) => text(e).includes(r.persona_name))) continue;
      const named = [...root.querySelectorAll("h2,h3,h4,a,button")].find((e) => visible(e) && text(e).includes(r.persona_name));
      const group = named?.closest("[role=group],li,article") || named?.parentElement?.parentElement;
      if (group && !candidates.includes(group)) candidates.push(group);
    }
    const narrow = innerWidth < 640;
    const pageOverflow = [document.documentElement, document.body].some((el) => el.scrollWidth > innerWidth);
    // Measure the visible text itself. A clipped or one-character-wide column can
    // fit inside the viewport while the page and its first link still pass.
    const readableField = (cell, label, header) => {
      if (!visible(cell) || !visible(label) || !header || text(label) !== header) return false;
      const range = document.createRange();
      range.selectNodeContents(label);
      const lines = [...range.getClientRects()];
      const box = cell.getBoundingClientRect();
      return lines.length === 1 && lines[0].width > 0 && lines[0].left >= box.left && lines[0].right <= box.right
        && box.left >= 0 && box.right <= innerWidth && cell.scrollWidth <= cell.clientWidth
        && label.scrollWidth <= label.clientWidth;
    };
    const rows = candidates.filter((e) => sources.rows.some((r) => text(e).includes(r.persona_name))).map((e) => {
      const fields = [];
      if (e.tagName === "TR") {
        const headers = [...e.closest("table").querySelectorAll("thead th")].map(text);
        [...e.cells].forEach((cell, i) => {
          const label = headers[i] || "";
          const mobile = cell.querySelector(':scope > [aria-hidden="true"]');
          const value = narrow && visible(mobile) ? text(cell).slice(text(mobile).length).trim() : text(cell);
          fields.push({ label, value, ...(narrow && { readable: !!value && readableField(cell, mobile, label) }) });
        });
      }
      for (const dt of e.querySelectorAll("dt")) fields.push({ label: text(dt), value: text(dt.nextElementSibling) });
      for (const c of e.querySelectorAll("[aria-label]")) fields.push({ label: c.getAttribute("aria-label"), value: text(c) });
      return { text: text(e), fields, links: [...e.querySelectorAll("a")].map((a) => {
        const b = a.getBoundingClientRect();
        // Include clipping ancestors: bounding boxes alone miss scroll-container clipping.
        let inside = b.left >= 0 && b.right <= innerWidth;
        for (let p = a.parentElement; p && p !== root; p = p.parentElement) {
          if (/auto|scroll|hidden|clip/.test(getComputedStyle(p).overflowX)) {
            const box = p.getBoundingClientRect(); inside &&= b.left >= box.left && b.right <= box.right;
          }
        }
        return { href: a.getAttribute("href"), label: text(a), visible: visible(a), inViewportX: inside };
      }) };
    });
    const groups = [...root.querySelectorAll("article,[role=group],dl,section > div > div")].filter(visible).map(text).filter((s) => s.length < 1800);
    const subtotals = [];
    for (const heading of root.querySelectorAll("h2,h3,h4")) {
      if (!visible(heading) || !/(?:損益|p&l|pnl).*?(?:小計|subtotal)|(?:小計|subtotal).*?(?:損益|p&l|pnl)/i.test(text(heading))) continue;
      const region = heading.parentElement?.parentElement;
      if (!region) continue;
      const blocks = [...region.querySelectorAll("[role=group],article,dl")].filter(visible);
      subtotals.push(...blocks.filter((e) => !blocks.some((child) => child !== e && e.contains(child))).map(text));
      // Also catch a plain numeric subtotal, including an invented zero. Counts
      // and dates in explanatory prose are not standalone monetary values.
      if (!blocks.length) subtotals.push(...text(region).split("\n").filter((line) =>
        /^(?:[A-Z]{3}\s*|[$€£¥]\s*)?[−+-]?\d[\d,]*(?:\.\d+)?(?:\s*[A-Z]{3})?(?:\s*[（(](?:持平|虧損|Flat|Loss)[）)])?$/i.test(line.trim())));
    }
    const formattedDates = {};
    for (const ts of timestamps) {
      const d = new Date(ts);
      if (!Number.isNaN(d.getTime())) formattedDates[ts] = d.toLocaleString();
    }
    const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    return { heading: text(h1), text: text(root), rows, groups, subtotals, formattedDates, timeZone, narrow, pageOverflow,
      summaryText: text(root).split(rows[0]?.text || "\0")[0],
      diagnosticsCollapsed: !!diagnostic && (diagnostic.tagName === "SUMMARY" ? !diagnostic.parentElement.open : diagnostic.getAttribute("aria-expanded") === "false") };
  }, { sources, timestamps: [...timestamps] });
}

export async function browserRead(page, endpoint) {
  return page.evaluate(async ({ endpoint, base, timeout }) => {
    const response = await fetch(base + endpoint, { credentials: "include", cache: "no-store", signal: AbortSignal.timeout(timeout) });
    if (!response.ok) throw new Error(`read ${endpoint.split("?")[0]} HTTP ${response.status}`);
    return response.json();
  }, { endpoint, base: BFF, timeout: TIMEOUT });
}

function isObservedGet(u, method) {
  return u.origin === BFF && method === "GET" &&
    /^\/bff\/(?:management\/trading-pulse(?:\/|$)|(?:management\/)?personas\/[^/]+$|management\/trade-journeys\/)/.test(u.pathname);
}

// Shell SSE responses stay open until context close. Only relevant finite JSON
// bodies are evidence; never await an event stream before closing the context.
export async function readObservedJson(response, timeout = TIMEOUT, signal) {
  const u = new URL(response.url());
  if (!isObservedGet(u, response.request().method()) ||
    !/application\/(?:[\w.+-]+\+)?json\b/i.test(response.headers()["content-type"] || "")) return null;
  let timer, abort;
  try {
    const body = await Promise.race([response.json(), new Promise((_, reject) => {
      abort = () => reject(new Error(`JSON body timeout: ${u.pathname}`));
      timer = setTimeout(abort, timeout);
      signal?.addEventListener("abort", abort, { once: true });
    })]);
    return { path: u.pathname, query: u.search, body };
  } finally {
    clearTimeout(timer);
    if (abort) signal?.removeEventListener("abort", abort);
  }
}

// One observer per page. Count from request dispatch (even before headers)
// through JSON completion. Keep response order independent of decode order.
export function observePulseReads(page, onError, timeout = TIMEOUT) {
  const pending = new Map(), observed = [];
  const controller = new AbortController();
  let wake, expired = false;
  const onRequest = (req) => {
    if (isObservedGet(new URL(req.url()), req.method())) pending.set(req, null);
  };
  const finish = (req) => {
    pending.delete(req);
    wake?.();
  };
  const onFailed = (req) => {
    if (!pending.has(req)) return;
    onError("observed GET failed");
    // A failure after headers does not settle the active body promise.
    if (!pending.get(req)) finish(req);
  };
  const onResponse = (res) => {
    const req = res.request();
    if (!pending.has(req)) return;
    const record = { path: new URL(res.url()).pathname, status: res.status() };
    observed.push(record);
    const task = readObservedJson(res, timeout, controller.signal).then((capture) => {
      if (capture) Object.assign(record, capture);
    }).catch((e) => {
      // A JSON parser error may quote part of the response.
      onError(e.name === "SyntaxError" ? "malformed JSON" : e.message);
    }).finally(() => finish(req));
    pending.set(req, task);
  };
  page.on("request", onRequest);
  page.on("requestfailed", onFailed);
  page.on("response", onResponse);

  // A single deadline covers all arrivals, including requests started while
  // an earlier body is being decoded. Only the sequential runner waits here.
  async function drain(required = [], reset = false) {
    if (expired) throw new Error("response drain deadline exhausted");
    const deadline = performance.now() + timeout;
    let timer;
    try {
      for (;;) {
        const matches = required.map((paths) => observed.findLast((o) => paths.includes(o.path)));
        const missing = matches.indexOf(undefined);
        if (performance.now() >= deadline) {
          expired = true;
          throw new Error(missing >= 0 ? `required GET missing at response drain deadline: ${required[missing][0]}` : "response drain deadline exhausted");
        }
        if (!pending.size && missing < 0) {
          for (const match of matches) {
            assert.equal(match.status, 200, `required GET HTTP 200: ${match.path}`);
            assert.ok(match.body && typeof match.body === "object" && !Array.isArray(match.body), `required GET missing JSON object: ${match.path}`);
          }
          if (reset) observed.length = 0;
          return matches;
        }
        await new Promise((resolve) => {
          wake = resolve;
          timer = setTimeout(resolve, deadline - performance.now());
        });
        clearTimeout(timer);
      }
    } finally { wake = undefined; clearTimeout(timer); }
  }
  return {
    drain,
    nextView: () => drain([], true),
    async close() {
      try { if (!expired) await drain(); }
      finally {
        page.off("request", onRequest);
        page.off("requestfailed", onFailed);
        page.off("response", onResponse);
        // Deadline failure is terminal. Settle any late decoders before the
        // context closes so they cannot mutate a finished report.
        controller.abort();
        await Promise.all(pending.values());
      }
    },
  };
}

export async function enterPulseViaScreen(page, locale, beforeNavigate) {
  const nav = page.locator(`a[href="${PULSE}"]:visible`).first();
  if (await nav.isVisible()) { await beforeNavigate?.(); await nav.click(); return "sidebar"; }
  // The maintained shell hides its sidebar below lg and provides Ctrl/Cmd+K.
  await page.keyboard.press("ControlOrMeta+k");
  const dialog = page.getByRole("dialog");
  const name = locale === "zh-TW" ? "交易脈動" : "Trading Pulse";
  await dialog.getByRole("combobox").fill(name);
  await beforeNavigate?.();
  await dialog.getByRole("option", { name, exact: true }).click();
  return "command_palette";
}

export async function keyboardActivate(page, locator, beforeNavigate) {
  await locator.scrollIntoViewIfNeeded();
  // Start at the document boundary and actually traverse the tab order.
  await page.evaluate(() => { document.activeElement?.blur(); document.body.setAttribute("tabindex", "-1"); document.body.focus(); document.body.removeAttribute("tabindex"); });
  for (let i = 0; i < 250; i++) {
    await page.keyboard.press("Tab");
    if (await locator.evaluate((e) => e === document.activeElement)) {
      await beforeNavigate?.();
      await page.keyboard.press("Enter"); return;
    }
  }
  throw new Error("primary link not reachable by keyboard Tab");
}

export async function returnViaScreen(page, targetPath, beforeNavigate) {
  const links = page.locator("a");
  for (let i = 0; i < await links.count(); i++) {
    const link = links.nth(i), u = safeTarget(await link.getAttribute("href"));
    if (u?.pathname === targetPath && await link.isVisible()) { await beforeNavigate?.(); await link.click(); return; }
  }
  throw new Error("missing on-screen return to origin");
}

export function writeEvidence(dir, report, redactor) {
  const file = path.join(dir, "summary.json");
  const images = fs.readdirSync(dir).filter((n) => n.endsWith(".png"));
  assert.ok(images.length <= 2, "two screenshot cap");
  const imageBytes = images.reduce((n, f) => n + fs.statSync(path.join(dir, f)).size, 0);
  report.evidence = { files: ["summary.json", ...images], bytes: 0, max_bytes: MAX_BYTES, routine_daily_growth_bytes: 0 };
  for (let i = 0; i < 8; i++) report.evidence.bytes = imageBytes + Buffer.byteLength(redactor.json(report, 2) + "\n");
  if (report.evidence.bytes > MAX_BYTES) {
    for (const f of images) fs.unlinkSync(path.join(dir, f));
    report.failures.push("evidence_budget_exceeded_screenshots_removed"); report.pass = false;
    if (images.length === 0) {
      // A pathological response/error storm must not recurse forever or write
      // an oversized summary. Retain its digest and an explicit failed result.
      const overflow = digest(report);
      for (const key of Object.keys(report)) delete report[key];
      Object.assign(report, { schema: "trading-pulse-browser-readonly.v1", pass: false,
        failures: ["evidence_summary_budget_exceeded"], overflow_digest: overflow });
    }
    return writeEvidence(dir, report, redactor);
  }
  fs.writeFileSync(file, redactor.json(report, 2) + "\n", { mode: 0o600 });
  assert.equal(report.evidence.bytes, fs.statSync(file).size + imageBytes);
}

