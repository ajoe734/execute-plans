import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { chromium } from "@playwright/test";
import { classifyRequest, makeRedactor, run as runQaCli } from "./accept-persona-strategy-hosted-readonly.mjs";
import { assessJourney, assessJourneyReads, journeyHeadingPattern, assessOverview, assessPersona, assessRow, assessWire, enterPulseViaScreen, hasNumber,
  hasPercent, hasSourceProgression, hasVisibleDate, hasVisibleDateRange, isIsoCurrency, keyboardActivate, matchFillRateBasis, matchesFillRateStateMessage,
  MAX_BYTES, observePulseReads, pnlDefinitionMatches, readObservedJson, reconcileWireReads, returnViaScreen, safeTarget, snapshotPage, validateInput,
  wireSourceStamp, writeEvidence,
} from "./accept-trading-pulse-hosted-readonly.mjs";

// Deliberately synthetic names/IDs/numbers. These never become hosted data and
// must not replace E's fresh owner witness or the known historical source event.
const source = {
  persona_id: "persona-offline", persona_name: "離線甲", runtime_id: "rt-offline", binding_id: "rb-offline",
  underlying_symbol: "1234", stage: "paper", ledger_fill_count: 0, pnl: null,
  pnl_currency: "TWD", pnl_period: "session", filled_quantity: 0, requested_quantity: 7, quantity_unit: "股",
};
const sources = { tenant_id: "offline-tenant", captured_at: new Date().toISOString(),
  provenance: [{ source: "owner-registry-ledger.json", sha256: "a".repeat(64) }], rows: [source],
  excluded: [{ persona_id: "persona-probe", persona_name: "部署測試", runtime_id: "rt-probe" }], pnl_groups: [] };
const input = () => ({ profile: { client_id: "offline-viewer", client_secret: "offline-secret" },
  expected: { fe: "a".repeat(40), bff: "b".repeat(40), tenant_id: "offline-tenant" }, sources: structuredClone(sources) });
const row = () => ({ text: "離線甲 1234 模擬 尚無成交損益", fields: [
  { label: "成交筆數", value: "0 筆" }, { label: "損益", value: "尚無成交損益" },
  { label: "成交率", value: "0% · 0/7 股" },
], links: [{ href: "/management/personas/persona-offline", visible: true, inViewportX: true }] });
const snapshot = () => ({ heading: "交易脈動", text: row().text, rows: [row()], groups: [],
  summaryText: "營運 Persona 1 人 · 模擬 1", diagnosticsCollapsed: true });
const history = { journey_id: "tj-offline", event_id: "event-offline", persona_id: source.persona_id,
  persona_name: source.persona_name, tenant_id: sources.tenant_id, environment: "paper", symbol: "1234",
  reason_code: "insufficient_cash", reason_text: { "zh-TW": "資金不足", "en-US": "Insufficient cash" },
  required: 109.25, available: 100, requested_quantity: 7, submitted_to_broker: false, occurred_at: "2020-01-01T01:02:03Z" };
const journey = () => ({ journey_id: history.journey_id, persona_id: history.persona_id, tenant_id: history.tenant_id,
  environment: "paper", outcome: { reason_code: history.reason_code, source_event_id: history.event_id,
    submitted_to_broker: false, reason_detail: { required: 109.25, available: 100, requested_quantity: 7 } },
  timeline: [{ event_id: "derived", source_event_id: history.event_id, occurred_at: history.occurred_at }] });
const journeyText = "離線甲 1234 模擬 資金不足 109.25 100 7";

test("independent current witness accepts zero and unknown without legacy snapshot numbers", () => {
  assert.equal(validateInput(input()).sources.rows[0].ledger_fill_count, 0);
  assert.deepEqual(assessRow(source, row()), []);
  assert.deepEqual(assessOverview(sources, snapshot(), "zh-TW"), []);
});

for (const [name, mutate] of [
  ["cross tenant", (i) => { i.sources.tenant_id = "other"; }],
  ["stale witness", (i) => { i.sources.captured_at = "2000-01-01"; }],
  ["future witness", (i) => { i.sources.captured_at = "2100-01-01"; }],
  ["pulse copied as oracle", (i) => { i.sources.provenance[0].source = "/bff/management/trading-pulse"; }],
  ["unverified empty roster", (i) => { i.sources.rows = []; }],
  ["unknown omitted instead of null", (i) => { delete i.sources.rows[0].pnl; }],
  ["probe in source roster", (i) => { i.sources.rows[0].persona_id = "persona-probe"; }],
  ["duplicate runtimes", (i) => { i.sources.rows.push(i.sources.rows[0]); }],
]) test(`input rejects ${name}`, () => { const i = input(); mutate(i); assert.throws(() => validateInput(i)); });

test("baseline mode admits missing oracle but normal acceptance fails closed", () => {
  const i = input(); delete i.sources;
  assert.throws(() => validateInput(i));
  assert.equal(validateInput(i, Date.now(), { baseline: true }), i);
});

test("comparable sum and coverage use source scope, not arbitrary arithmetic", () => {
  const i = input(); Object.assign(i.sources.rows[0], { pnl: -12.75, ledger_fill_count: 2 });
  i.sources.pnl_groups = [{ stage: "paper", currency: "TWD", period: "session", value: -12.75, covered_persona_count: 1, eligible_persona_count: 1 }];
  validateInput(i);
  i.sources.pnl_groups[0].value = -127.5; assert.throws(() => validateInput(i));
  i.sources.pnl_groups[0].value = -12.75; i.sources.pnl_groups[0].currency = "USD";
  assert.throws(() => validateInput(i));
});

test("finite PnL admits independently null currency/period while omitted scope stays invalid", () => {
  for (const [currency, period] of [[null, null], [null, "valuation-start-a"], ["USD", null]]) {
    const i = input(); Object.assign(i.sources.rows[0], { pnl: -168.0851249999978, pnl_currency: currency, pnl_period: period });
    validateInput(i);
    const r = row(); r.fields[1].value = `${currency || ""} −168.09`;
    assert.deepEqual(assessRow(i.sources.rows[0], r), []);
    for (const bad of ["尚無成交損益", "0.00", "168.09", "−9.73"]) {
      r.fields[1].value = bad;
      assert.ok(assessRow(i.sources.rows[0], r).includes("pnl_value_currency"));
    }
  }
  for (const key of ["pnl_currency", "pnl_period"]) {
    const i = input(); delete i.sources.rows[0][key]; assert.throws(() => validateInput(i));
  }
});

test("0/452 is measured with optional witnessed units in the selected locale", () => {
  const s = { ...source, underlying_symbol: "2317", requested_quantity: 452,
    quantity_unit: { "zh-TW": "股", "en-US": "shares" } };
  const r = row(); r.text = "離線甲 2317 paper 模擬";
  for (const [locale, unit] of [["zh-TW", "股"], ["en-US", "shares"]]) {
    r.fields[2].value = `0% · 0/452 ${unit}`;
    assert.deepEqual(assessRow(s, r, locale), []);
    assert.ok(assessRow(s, r, locale === "zh-TW" ? "en-US" : "zh-TW").includes("fill_rate_basis_unit"));
  }
  for (const quantity_unit of [null, undefined, { "zh-TW": "股", "en-US": null }]) {
    const i = input(); Object.assign(i.sources.rows[0], s, { quantity_unit }); validateInput(i);
    r.fields[2].value = "0% · 0/452";
    assert.deepEqual(assessRow(i.sources.rows[0], r, "en-US"), []);
    r.fields[2].value = "0% · 0/451";
    assert.ok(assessRow(i.sources.rows[0], r, "en-US").includes("fill_rate_basis_unit"));
  }
  const i = input(); i.sources.rows[0].quantity_unit = { "en-US": 123 };
  assert.throws(() => validateInput(i));
  const translated = { ...sources, rows: [{ ...source, requested_quantity: 452, quantity_unit: s.quantity_unit }] };
  const view = snapshot(); view.heading = "Trading Pulse";
  view.rows[0].fields[2].value = "0% · 0/452 shares";
  assert.deepEqual(assessOverview(translated, view, "en-US"), []);
  view.rows[0].fields[2].value = "0% · 0/452 股";
  assert.ok(assessOverview(translated, view, "en-US").includes("row[0]:fill_rate_basis_unit"));
});

const partialScope = () => {
  const i = input();
  i.sources.rows = [-168.0851249999978, -9.73402125001303].map((pnl, n) => ({ ...source,
    persona_id: `persona-measured-${n}`, persona_name: `離線${n}`, runtime_id: `rt-measured-${n}`,
    binding_id: `rb-measured-${n}`, ledger_fill_count: 1, pnl, pnl_currency: null,
    pnl_period: `valuation-start-${n}` }));
  return i;
};
const partialView = (s) => ({ ...snapshot(), summaryText: "營運 Persona 2 人", text: "可比損益小計 尚無可比範圍",
  rows: s.rows.map((r) => ({ ...row(), text: `${r.persona_name} 1234 模擬`,
    fields: [{ label: "成交筆數", value: "1" }, { label: "損益", value: r.pnl.toFixed(2) }, row().fields[2]],
    links: [{ href: `/management/personas/${r.persona_id}`, visible: true, inViewportX: true }] })), subtotals: [] });
const partialWire = (s) => ({ runtime_rows: s.rows.map((r) => ({ runtime_id: r.runtime_id,
  runtime_binding_id: r.binding_id, persona_id: r.persona_id, persona_name: r.persona_name, telemetry_summary: { metrics: { pnl: r.pnl } },
  performance_context: { ledger_fill_count: r.ledger_fill_count, pnl_currency: r.pnl_currency, pnl_period_start_at: r.pnl_period } })),
  summary: { operator_scope: { status: "verified", persona_count: 2, runtime_count: 2 }, pnl_groups: [] } });

const emptyRanks = (wire) => ({ items: [
  ["pnl-leaders", "pnl", "desc"], ["drawdown-control", "drawdown", "asc"],
  ["execution-quality", "fill_rate", "desc"], ["sharpe-leaders", "sharpe_ratio", "desc"],
].map(([block_id, metric, sort_order]) => ({ block_id, metric, sort_order, items: [], eligible_item_count: 0,
  missing_metric_count: wire.runtime_rows.length, missing_metric_runtime_ids: wire.runtime_rows.map((r) => r.runtime_id) })),
summary: { ...wire.summary, limit: 20 } });

test("partial PnL scope preserves both row amounts and rejects invented UI/wire subtotals", () => {
  const i = partialScope(); validateInput(i);
  const view = partialView(i.sources), wire = partialWire(i.sources), ranks = emptyRanks(wire);
  assert.deepEqual(assessOverview(i.sources, view, "zh-TW"), []);
  assert.deepEqual(assessWire(i.sources, wire, ranks), []);
  for (const value of [-177.82, 0]) {
    view.subtotals = [`模擬 TWD session ${value} 涵蓋 2/2`];
    assert.ok(assessOverview(i.sources, view, "zh-TW").includes("unverified_comparable_subtotal"));
    wire.summary.pnl_groups = [{ stage: "paper", currency: "TWD", period: "session", value,
      covered_persona_count: 2, eligible_persona_count: 2 }];
    assert.ok(assessWire(i.sources, wire, ranks).includes("unverified_comparable_subtotal"));
    i.sources.pnl_groups = wire.summary.pnl_groups;
    assert.throws(() => validateInput(i));
    i.sources.pnl_groups = [];
  }
});

test("known currencies with differing periods do not authorize a combined subtotal", () => {
  const i = partialScope(); i.sources.rows.forEach((r) => { r.pnl_currency = "USD"; });
  validateInput(i);
  i.sources.pnl_groups = [{ stage: "paper", currency: "USD", period: "combined", value: -177.81914625001083,
    covered_persona_count: 2, eligible_persona_count: 2 }];
  assert.throws(() => validateInput(i));
  i.sources.pnl_groups = i.sources.rows.map((r) => ({ stage: r.stage, currency: r.pnl_currency,
    period: r.pnl_period, value: r.pnl, covered_persona_count: 1, eligible_persona_count: 1 }));
  validateInput(i);
  const wire = partialWire(i.sources); wire.summary.pnl_groups = i.sources.pnl_groups;
  assert.deepEqual(assessWire(i.sources, wire, emptyRanks(wire)), []);
});

test("wire scope and amount are checked independently, including unknown versus zero", () => {
  const i = partialScope(), wire = partialWire(i.sources), ranks = emptyRanks(wire);
  wire.runtime_rows[0].performance_context.pnl_currency = "TWD";
  assert.ok(assessWire(i.sources, wire, ranks).includes("row[0]:pnl_scope"));
  wire.runtime_rows[0].performance_context.pnl_currency = null;
  wire.runtime_rows[0].telemetry_summary.metrics.pnl = null;
  assert.ok(assessWire(i.sources, wire, ranks).includes("row[0]:ledger_values"));
  i.sources.rows[0].pnl = null; wire.runtime_rows[0].telemetry_summary.metrics.pnl = 0;
  assert.ok(assessWire(i.sources, wire, ranks).includes("row[0]:ledger_values"));
});

for (const [name, mutate, code] of [
  ["zero fills to unknown", (r) => { r.fields[0].value = "—"; }, "ledger_fill_count"],
  ["unknown PnL to zero", (r) => { r.fields[1].value = "TWD 0"; }, "pnl_value_currency"],
  ["ratio instead of percent", (r) => { r.fields[2].value = "0 · 0/7 股"; }, "fill_rate_percent"],
  ["lost denominator", (r) => { r.fields[2].value = "0%"; }, "fill_rate_basis_unit"],
  ["wrong row", (r) => { r.text = "別人 5678 實盤"; }, "persona_name"],
  ["placeholder target", (r) => { r.links[0].href = "#"; }, "primary_entry_without_horizontal_scroll"],
  ["wrong Persona target", (r) => { r.links[0].href = "/management/personas/wrong"; }, "primary_entry_without_horizontal_scroll"],
  ["unfiltered public list", (r) => { r.links[0].href = "/management/trade-journeys"; }, "primary_entry_without_horizontal_scroll"],
  ["horizontally hidden target", (r) => { r.links[0].inViewportX = false; }, "primary_entry_without_horizontal_scroll"],
]) test(`row rejects ${name}`, () => { const r = row(); mutate(r); assert.ok(assessRow(source, r).includes(code)); });

test("real zero PnL accepted; wrong currency and unlabelled number rejected", () => {
  const s = { ...source, pnl: 0 }, r = row(); r.fields[1].value = "TWD 0.00";
  assert.deepEqual(assessRow(s, r), []);
  r.fields[1].value = "USD 0.00"; assert.ok(assessRow(s, r).includes("pnl_value_currency"));
  r.fields[1].label = "unrelated"; assert.ok(assessRow(s, r).includes("pnl_value_currency"));
});

test("default business screen rejects probes, source IDs, expanded diagnostics and mixed locale", () => {
  const s = snapshot(); s.text += " rt-offline 部署測試 Fill Rate"; s.diagnosticsCollapsed = false;
  const failures = assessOverview(sources, s, "zh-TW");
  for (const code of ["source_ids_visible_by_default", "probe_persona_visible", "diagnostics_not_collapsed", "mixed_locale"]) assert.ok(failures.includes(code));
  assert.ok(assessOverview(sources, snapshot(), "en-US").includes("locale_heading"));
});

test("group scope, value and covered denominator must be rendered together", () => {
  const s = { ...sources, pnl_groups: [{ stage: "paper", currency: "TWD", period: "session", value: -1.25, covered_persona_count: 1, eligible_persona_count: 2 }] };
  const view = snapshot(); view.groups = ["模擬 TWD session -1.25 涵蓋 1/2"];
  assert.ok(!assessOverview(s, view, "zh-TW").some((x) => x.includes("group")));
  view.groups[0] = "模擬 USD session -1.25 涵蓋 1/2";
  assert.ok(assessOverview(s, view, "zh-TW").some((x) => x.includes("group")));
});

test("raw wire roster, ledger values and rankings checked independently of UI", () => {
  const overview = { data: { runtime_rows: [{ runtime_id: source.runtime_id, runtime_binding_id: source.binding_id,
    persona_id: source.persona_id, persona_name: source.persona_name, telemetry_summary: { metrics: { pnl: null } },
    performance_context: { ledger_fill_count: 0, pnl_currency: "TWD", pnl_period: "session" } }],
    summary: { operator_scope: { status: "verified", persona_count: 1, runtime_count: 1 }, pnl_groups: [] } } };
  const ranks = emptyRanks(overview.data);
  assert.deepEqual(assessWire(sources, overview, ranks), []);
  ranks.items[0].items.push({ persona_id: "persona-probe", persona_name: "部署測試", value: 0 });
  assert.ok(assessWire(sources, overview, ranks).includes("rankings_wrong_operator"));
  overview.data.runtime_rows[0].performance_context.ledger_fill_count = null;
  assert.ok(assessWire(sources, overview, ranks).includes("row[0]:ledger_values"));
});

test("Persona detail needs rendered name/symbol/mode and response tenant/object, URL alone insufficient", () => {
  const body = { data: { persona_id: source.persona_id, tenant_id: sources.tenant_id } };
  assert.deepEqual(assessPersona(source, sources.tenant_id, body, row().text), []);
  // Real GET /bff/personas/<id> DTO shape uses id + camelCase tenantId, and Taiwan witness symbols may carry .TWSE/.TPEX suffixes.
  const dtoBody = { data: { id: source.persona_id, tenantId: sources.tenant_id } };
  assert.deepEqual(assessPersona({ ...source, underlying_symbol: "1234.TWSE" }, sources.tenant_id, dtoBody, row().text), []);
  assert.deepEqual(assessPersona({ ...source, underlying_symbol: "6488.TPEX" }, sources.tenant_id, dtoBody, "離線甲 6488 模擬"), []);
  assert.ok(assessPersona({ ...source, underlying_symbol: "5678.TWSE" }, sources.tenant_id, dtoBody, row().text).includes("detail_visible_object_and_stage"));
  // Non-Taiwan dotted tickers such as BRK.B must retain exact symbol identity and never match plain BRK.
  assert.deepEqual(
    assessPersona({ ...source, persona_name: "Review Persona", underlying_symbol: "BRK.B" }, sources.tenant_id, dtoBody, "Review Persona BRK Paper"),
    ["detail_visible_object_and_stage"],
  );
  assert.deepEqual(
    assessPersona({ ...source, persona_name: "Review Persona", underlying_symbol: "BRK.B" }, sources.tenant_id, dtoBody, "Review Persona BRK.B Paper"),
    [],
  );
  assert.ok(assessPersona(source, sources.tenant_id, { data: { id: "wrong", tenantId: sources.tenant_id } }, row().text).includes("detail_persona_identity"));
  assert.ok(assessPersona(source, sources.tenant_id, { data: { persona_id: source.persona_id, id: "wrong", tenantId: sources.tenant_id } }, row().text).includes("detail_persona_identity"));
  assert.ok(assessPersona(source, sources.tenant_id, { data: { id: source.persona_id, tenantId: "other" } }, row().text).includes("detail_tenant"));
  // Conflicting snake_case and camelCase tenant aliases must fail closed and record detail_tenant.
  assert.ok(
    assessPersona(source, sources.tenant_id, { data: { id: source.persona_id, tenant_id: sources.tenant_id, tenantId: "other" } }, row().text).includes("detail_tenant"),
  );
  assert.ok(
    assessPersona(source, sources.tenant_id, { data: { id: source.persona_id, tenant_id: "other", tenantId: sources.tenant_id } }, row().text).includes("detail_tenant"),
  );
  assert.ok(
    assessPersona(source, sources.tenant_id, { data: { persona: { id: source.persona_id, tenantId: sources.tenant_id }, tenant_id: "other" } }, row().text).includes("detail_tenant"),
  );
  body.data.persona_id = "wrong";
  assert.ok(assessPersona(source, sources.tenant_id, body, row().text).includes("detail_persona_identity"));
  body.data.persona_id = source.persona_id; body.data.tenant_id = "other";
  assert.ok(assessPersona(source, sources.tenant_id, body, row().text).includes("detail_tenant"));
});

test("historical event remains separately provable after current Persona starts trading", () => {
  const current = { ...source, ledger_fill_count: 6, pnl: 8.25 };
  assert.equal(current.ledger_fill_count, 6);
  assert.deepEqual(assessJourney(history, journey(), journeyText, "zh-TW"), []);
  assert.deepEqual(assessJourney(undefined, journey(), journeyText, "zh-TW"), ["missing_historical_event_witness"]);
});

// Synthetic identity, with the historical 2317 cash figures supplied by the
// task witness. Visible formatting must never replace the unrounded wire oracle.
const cashHistory = (required = 100034.3461, available = 100000) => ({ ...history,
  symbol: "2317", required, available, requested_quantity: 452 });
const cashJourney = (h) => {
  const j = journey();
  j.outcome.reason_code = h.reason_code;
  j.outcome.reason_detail = { required: h.required, available: h.available, requested_quantity: h.requested_quantity };
  return j;
};
for (const [locale, side, reason, unit] of [
  ["zh-TW", "買", "現金不足", "股"], ["en-US", "Buy", "Not enough cash", "shares"],
]) {
  const heading = `離線甲 ${side} 2317 452 ${unit}`;
  const text = (required, available, shares = 452) => locale === "zh-TW"
    ? `2317 Paper ${reason}：需要 ${required}、可用 ${available}、委託 ${shares} 股`
    : `2317 Paper ${reason}: needs ${required}, ${available} available, requested ${shares} shares`;
  test(`historical cash accepts renderer whole units and legacy decimals (${locale})`, () => {
    const h = cashHistory();
    for (const amount of ["100,034", "100,034.35", "100034.3461"])
      assert.deepEqual(assessJourney(h, cashJourney(h), text(amount, "100,000"), locale, heading), []);
    const roundedUp = cashHistory(100034.6);
    assert.deepEqual(assessJourney(roundedUp, cashJourney(roundedUp), text("100,035", "100,000"), locale, heading), []);
  });
  test(`historical cash rejects wrong visible amounts, shares and missing reason (${locale})`, () => {
    const h = cashHistory();
    for (const bad of [text("100,033", "100,000"), text("100,035", "100,000"),
      text("100,034", "99,999"), text("100,034", "100,001"), text("100,034.34", "100,000"),
      text("100,034", "100,000", 451), text("100,034", "100,000").replace(reason, "other reason")])
      assert.ok(assessJourney(h, cashJourney(h), bad, locale, heading).includes("journey_visible_source_reason"), bad);
    const nonCash = { ...h, reason_code: "insufficient_position", reason_text: { ...h.reason_text, [locale]: reason } };
    assert.ok(assessJourney(nonCash, cashJourney(nonCash), text("100,034", "100,000"), locale, heading)
      .includes("journey_visible_source_reason"));
  });
  test(`historical cash keeps exact independent wire and refusal checks (${locale})`, () => {
    const h = cashHistory();
    for (const [mutate, code] of [
      [(j) => { j.outcome.reason_detail.required = 100034.35; }, "historical_required"],
      [(j) => { j.outcome.reason_detail.available += 0.01; }, "historical_available"],
      [(j) => { j.outcome.reason_detail.requested_quantity = 451; }, "historical_requested_quantity"],
      [(j) => { j.outcome.submitted_to_broker = true; }, "historical_source_reason"],
      [(j) => { delete j.outcome.reason_code; }, "historical_source_reason"],
      [(j) => { j.outcome.source_event_id = "wrong"; j.timeline[0].source_event_id = "wrong"; }, "historical_source_reason"],
      [(j) => { j.timeline = []; }, "historical_event_time"],
      [(j) => { j.timeline[0].occurred_at = "2021-01-01"; }, "historical_event_time"],
      [(j) => { j.tenant_id = "other"; }, "journey_tenant_id"],
    ]) {
      const j = cashJourney(h); mutate(j);
      assert.ok(assessJourney(h, j, text("100,034", "100,000"), locale, heading).includes(code), code);
    }
  });
  test(`close cash amounts retain two decimals and reject ambiguous whole units (${locale})`, () => {
    for (const [required, available] of [[100000.4, 100000.1], [100000.1, 100000.4], [100000.49, 100000.01]]) {
      const h = cashHistory(required, available);
      assert.deepEqual(assessJourney(h, cashJourney(h), text(required.toFixed(2), available.toFixed(2)), locale, heading), []);
      assert.ok(assessJourney(h, cashJourney(h), text("100,000", "100,000"), locale, heading)
        .includes("journey_visible_source_reason"));
    }
  });
}
for (const key of ["journey_id", "persona_id", "tenant_id", "environment"]) test(`history rejects wrong ${key}`, () => {
  const j = journey(); j[key] = "wrong";
  assert.ok(assessJourney(history, j, journeyText, "zh-TW").includes(`journey_${key}`));
});
test("history rejects removed/wrong source event, reason, amounts, broker submission and text", () => {
  for (const change of [
    (j) => { j.timeline = []; }, (j) => { j.timeline[0].occurred_at = "2021-01-01"; },
    (j) => { j.outcome.source_event_id = "wrong"; j.timeline[0].source_event_id = "wrong"; },
    (j) => { j.outcome.reason_code = "long_cash"; }, (j) => { j.outcome.reason_detail.required = 0; },
    (j) => { j.outcome.submitted_to_broker = true; },
  ]) { const j = journey(); change(j); assert.ok(assessJourney(history, j, journeyText, "zh-TW").length > 0); }
  assert.ok(assessJourney(history, journey(), "HTTP 200", "zh-TW").length > 0);
});

for (const separator of ["｜", "|"]) test(`Journey accepts existing short/full visible h1 (${separator}) with canonical bilingual reason`, () => {
  const h = { ...history, persona_name: `離線甲${separator}1234 Paper learning R2` };
  for (const [locale, side, reason, unit] of [["zh-TW", "買", "現金不足", "股"], ["en-US", "Buy", "Not enough cash", "shares"]]) {
    const text = `Paper ${reason} 109.25 100 7`;
    for (const name of ["離線甲", h.persona_name]) {
      const heading = `${name} ${side} 1234 7 ${unit}`;
      assert.ok(journeyHeadingPattern(h).test(heading));
      assert.deepEqual(assessJourney(h, journey(), text, locale, heading), []);
    }
    for (const heading of ["離線甲乙 Buy 1234 7 shares", "乙離線甲 Buy 1234 7 shares", "離線甲|wrong Buy 1234 7 shares", "wrong 1234", "離線甲 Buy 91234 7 shares"]) {
      assert.ok(assessJourney(h, journey(), text + h.persona_name, locale, heading).includes("journey_visible_object_scope"));
    }
    for (const bad of [text.replace(reason, "other reason"), text.replace("109.25", "109.24"), text.replace("100", "99"), text.replace("7", "8")])
      assert.ok(assessJourney(h, journey(), bad, locale, "離線甲 Buy 1234").includes("journey_visible_source_reason"));
    const j = journey(); j.persona_id = "wrong";
    assert.ok(assessJourney(h, j, text, locale, "離線甲 Buy 1234").includes("journey_persona_id"));
  }
});

test("heading name metacharacters are literal and partial names never match", () => {
  const h = { ...history, persona_name: "Persona (A)+｜1234" };
  assert.ok(journeyHeadingPattern(h).test("Persona (A)+ Buy 1234"));
  assert.ok(!journeyHeadingPattern(h).test("Persona A Buy 1234"));
});

for (const [locale, name, symbol, side, reason, unit] of [
  ["zh-TW", "澄川", "2317.TWSE", "買", "現金不足", "股"],
  ["en-US", "離線甲", "1234", "Buy", "Not enough cash", "shares"],
]) test(`Journey rejects whitespace-extended Persona names (${locale})`, () => {
  const h = { ...history, persona_name: `${name}｜${symbol} Paper learning R2`, symbol };
  const text = `${h.persona_name} ${symbol} Paper ${reason} 109.25 100 7`;
  for (const allowedName of [name, h.persona_name]) {
    for (const titleSymbol of [symbol, symbol.split(".")[0]]) {
      for (const direction of ["", "買 ", "賣 ", "Buy ", "Sell "]) {
        const heading = `${allowedName} ${direction}${titleSymbol} 7 ${unit}`;
        assert.ok(journeyHeadingPattern(h).test(heading), heading);
        assert.deepEqual(assessJourney(h, journey(), text, locale, heading), []);
      }
    }
    for (const suffix of [`助理 ${side}`, "助理", `${side} 助理`]) {
      const heading = `${allowedName} ${suffix} ${symbol.split(".")[0]} 7 ${unit}`;
      assert.equal(journeyHeadingPattern(h).test(heading), false, heading);
      assert.ok(assessJourney(h, journey(), text, locale, heading).includes("journey_visible_object_scope"), heading);
    }
  }
});

test("Journey shortSymbol title keeps the full source instrument visible in main", () => {
  const h = { ...history, symbol: "1234.TWSE", persona_name: "離線甲｜1234 Paper" };
  const heading = "離線甲 買 1234 7 股";
  assert.deepEqual(assessJourney(h, journey(), "1234.TWSE Paper 現金不足 109.25 100 7", "zh-TW", heading), []);
  for (const symbol of ["1234.TPEX", "91234.TWSE", "1234"])
    assert.ok(assessJourney(h, journey(), `${symbol} Paper 現金不足 109.25 100 7`, "zh-TW", heading).includes("journey_visible_object_scope"));
});

test("short title cannot weaken immutable history identity, event time, reason or amounts", () => {
  const h = { ...history, persona_name: "離線甲｜1234 Paper learning R2" };
  const text = "Paper 現金不足 109.25 100 7", heading = "離線甲 買 1234 7 股";
  for (const change of [
    (j) => { j.journey_id = "wrong"; }, (j) => { j.persona_id = "wrong"; },
    (j) => { j.tenant_id = "other"; }, (j) => { j.environment = "live"; },
    (j) => { j.timeline[0].source_event_id = "wrong"; j.outcome.source_event_id = "wrong"; },
    (j) => { j.timeline[0].occurred_at = "2021-01-01"; },
    (j) => { j.outcome.reason_code = "insufficient_position"; },
    (j) => { j.outcome.submitted_to_broker = true; },
    ...["required", "available", "requested_quantity"].map((key) => (j) => { j.outcome.reason_detail[key] += 1; }),
  ]) {
    const j = journey(); change(j);
    assert.ok(assessJourney(h, j, text, "zh-TW", heading).length > 0);
  }
});

test("detail AND timeline require exact path, HTTP 200 and unambiguous tenant/environment", () => {
  const capture = (suffix) => ({ path: `/bff/management/trade-journeys/${history.journey_id}${suffix}`,
    query: `?tenant_id=${history.tenant_id}&environment=paper`, status: 200 });
  assert.deepEqual(assessJourneyReads(history, capture(""), capture("/timeline")), []);
  for (const index of [0, 1]) for (const mutate of [
    (c) => { c.path = c.path.replace(history.journey_id, "wrong"); },
    (c) => { c.path += "/evidence"; }, (c) => { c.status = 201; }, (c) => { c.status = 404; },
    (c) => { delete c.status; }, (c) => { c.query = "?tenant_id=other&environment=paper"; },
    (c) => { c.query = `?tenant_id=${history.tenant_id}&environment=live`; },
    (c) => { c.query = ""; }, (c) => { c.query += "&environment=live"; },
    (c) => { c.query += "&tenant_id=other"; },
  ]) {
    const pair = [capture(""), capture("/timeline")]; mutate(pair[index]);
    assert.ok(assessJourneyReads(history, ...pair).length > 0);
  }
  assert.ok(assessJourneyReads(history, capture(""), undefined).length > 0);
});

test("real Chromium selects visible short/full Journey h1 and rejects a wrong h1 despite correct body", async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    const h = { ...history, persona_name: "離線甲｜1234 Paper learning R2" };
    for (const [locale, heading, reason] of [
      ["zh-TW", "離線甲 買 1234 7 股", "現金不足"],
      ["en-US", `${h.persona_name} Buy 1234 7 shares`, "Not enough cash"],
    ]) {
      await page.setContent(`<main><h1>${heading}</h1><p>Paper ${reason} 109.25 100 7</p></main>`);
      const title = page.getByRole("heading", { level: 1, name: journeyHeadingPattern(h) });
      assert.ok(await title.isVisible());
      assert.deepEqual(assessJourney(h, journey(), await page.locator("main").innerText(), locale, await title.innerText()), []);
      await page.locator("main").evaluate((e, name) => e.insertAdjacentHTML("beforeend", `<p>${name}</p>`), h.persona_name);
      for (const wrong of ["離線甲乙 Buy 1234", "離線甲 助理 買 1234 7 股", "離線甲 助理 Buy 1234 7 shares"]) {
        await page.locator("h1").evaluate((e, wrong) => { e.textContent = wrong; }, wrong);
        assert.equal(await title.count(), 0);
        assert.ok(assessJourney(h, journey(), await page.locator("main").innerText(), locale,
          await page.locator("h1").innerText()).includes("journey_visible_object_scope"));
      }
      await page.locator("h1").evaluate((e, heading) => { e.textContent = heading; e.style.display = "none"; }, heading);
      assert.equal(await title.count(), 0);
    }
  } finally { await browser.close(); }
});

test("navigation rejects empty/hash/foreign/javascript/public links", () => {
  for (const href of ["", "#", "javascript:alert(1)", "https://example.com/management/personas/p", "/login", "/management/personas/p#x"])
    assert.equal(safeTarget(href), null);
  assert.equal(safeTarget("/management/personas/p").pathname, "/management/personas/p");
});

test("numeric formatting preserves negatives and never turns missing into zero", () => {
  assert.ok(hasNumber("TWD −1,234.57", -1234.567));
  assert.ok(!hasNumber("—", 0)); assert.ok(!hasNumber("TWD 12", -12)); assert.ok(!hasNumber("452", 52));
});

test("existing request policy allows only reads/auth and blocks business writes", () => {
  for (const method of ["POST", "PUT", "PATCH", "DELETE"]) assert.equal(classifyRequest(method, "/bff/orders"), "block");
  assert.equal(classifyRequest("POST", "/bff/auth/dev-login"), "allow");
  assert.equal(classifyRequest("GET", "/bff/management/trading-pulse"), "allow");
});

test("one summary/two screenshot evidence budget and credential redaction", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pulse-evidence-test-"));
  try {
    fs.writeFileSync(path.join(dir, "desktop.png"), Buffer.alloc(256));
    const report = { pass: true, failures: [], secret: "opaque-super-secret", note: "Bearer 1234567890" };
    writeEvidence(dir, report, makeRedactor(["opaque-super-secret"]));
    const text = fs.readFileSync(path.join(dir, "summary.json"), "utf8");
    assert.ok(!text.includes("opaque-super-secret") && !text.includes("1234567890"));
    assert.equal(report.evidence.bytes, Buffer.byteLength(text) + 256);
    assert.equal(report.evidence.routine_daily_growth_bytes, 0);
    fs.writeFileSync(path.join(dir, "desktop.png"), Buffer.alloc(MAX_BYTES));
    writeEvidence(dir, report, makeRedactor([]));
    assert.equal(report.pass, false); assert.ok(report.evidence.bytes < MAX_BYTES);
    assert.ok(!fs.existsSync(path.join(dir, "desktop.png")));
    report.huge_error = "x".repeat(MAX_BYTES);
    writeEvidence(dir, report, makeRedactor([]));
    assert.equal(report.pass, false); assert.ok(report.evidence.bytes < MAX_BYTES);
    assert.ok(report.failures.includes("evidence_summary_budget_exceeded"));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("response capture excludes open SSE, unrelated shell JSON and Persona sub-resources without reading their bodies", async () => {
  const response = (url, type) => ({ url: () => url, request: () => ({ method: () => "GET" }),
    headers: () => ({ "content-type": type }), json: () => { throw new Error("must not read an open or unrelated body"); } });
  assert.equal(await readObservedJson(response("https://api.dev.mvl-cap.tw/bff/events", "text/event-stream")), null);
  assert.equal(await readObservedJson(response("https://api.dev.mvl-cap.tw/bff/management/trading-pulse", "text/event-stream")), null);
  assert.equal(await readObservedJson(response("https://api.dev.mvl-cap.tw/bff/shell-summary", "application/json")), null);
  assert.equal(await readObservedJson(response("https://api.dev.mvl-cap.tw/bff/personas/persona-offline/route-policy", "application/json")), null);
  assert.equal(await readObservedJson(response("https://api.dev.mvl-cap.tw/bff/personas/persona-offline/memory", "application/json")), null);
  assert.deepEqual(await readObservedJson({ url: () => "https://api.dev.mvl-cap.tw/bff/personas/persona-offline",
    request: () => ({ method: () => "GET" }), headers: () => ({ "content-type": "application/json" }),
    json: async () => ({ data: { id: "persona-offline", tenantId: "offline-tenant" } }) }), {
    path: "/bff/personas/persona-offline", query: "", body: { data: { id: "persona-offline", tenantId: "offline-tenant" } },
  });
});

test("relevant JSON capture is finite, retains query scope and times out an unfinished body", { timeout: 1000 }, async () => {
  const response = { url: () => "https://api.dev.mvl-cap.tw/bff/management/trade-journeys/tj-offline?tenant_id=offline&environment=paper",
    request: () => ({ method: () => "GET" }), headers: () => ({ "content-type": "application/json; charset=utf-8" }),
    json: async () => ({ id: "synthetic" }) };
  assert.deepEqual(await readObservedJson(response), { path: "/bff/management/trade-journeys/tj-offline",
    query: "?tenant_id=offline&environment=paper", body: { id: "synthetic" } });
  await assert.rejects(readObservedJson({ ...response, json: () => new Promise(() => {}) }, 15), /JSON body timeout/);
});

const pulsePath = "/bff/management/trading-pulse";
function pulsePage(timeout = 500) {
  const page = new EventEmitter(), errors = [];
  const reads = observePulseReads(page, (message) => errors.push(message), timeout);
  function request(endpoint = pulsePath) {
    const req = { url: () => "https://api.dev.mvl-cap.tw" + endpoint, method: () => "GET" };
    page.emit("request", req);
    return {
      respond(json, type = "application/json", status = 200) {
        page.emit("response", { request: () => req, url: req.url, headers: () => ({ "content-type": type }), status: () => status, json });
      },
      fail() { page.emit("requestfailed", req); },
    };
  }
  return { page, reads, errors, request };
}

test("drain includes late requests, headers and JSON across each view reset and close", { timeout: 3000 }, async () => {
  const { page, reads, errors, request } = pulsePage();
  const order = [];
  for (const boundary of ["nextView", "close"]) {
    const first = Promise.withResolvers(), late = Promise.withResolvers();
    request().respond(async () => { await first.promise; order.push("overview"); return {}; });
    const done = reads[boundary]().then(() => order.push(boundary));
    const ranking = request(pulsePath + "/rankings");
    first.resolve();
    await new Promise(setImmediate);
    assert.equal(order.at(-1), "overview");
    ranking.respond(async () => { await late.promise; order.push("rankings"); return {}; });
    await new Promise(setImmediate);
    assert.equal(order.at(-1), "overview");
    late.resolve();
    await done;
  }
  assert.deepEqual(order, ["overview", "rankings", "nextView", "overview", "rankings", "close"]);
  assert.deepEqual(errors, []);
  assert.deepEqual(page.eventNames(), []);
});

test("required reads use response order, never another view or context, even for the same path", { timeout: 2000 }, async () => {
  const a = pulsePage(), b = pulsePage(30);
  const slow = Promise.withResolvers();
  a.request().respond(() => slow.promise);
  a.request().respond(async () => ({ version: 2 }));
  const result = a.reads.drain([[pulsePath]]);
  slow.resolve({ version: 1 });
  assert.equal((await result)[0].body.version, 2);
  await assert.rejects(b.reads.drain([[pulsePath]]), /required GET missing/);
  await a.reads.nextView();
  await assert.rejects(a.reads.drain([[pulsePath]]), /required GET missing/);
  await a.reads.close();
  await b.reads.close();
});

test("missing JSON, malformed data, HTTP failures and protocol errors cannot satisfy a required read", { timeout: 2000 }, async () => {
  for (const [json, type, status, expected] of [
    [async () => null, "application/json", 200, []],
    [async () => ({}), "text/html", 200, []],
    [async () => ({}), "application/json", 503, []],
    [async () => { throw new SyntaxError("private parser excerpt"); }, "application/json", 200, ["malformed JSON"]],
    [async () => { throw new Error("Protocol error (Network.getResponseBody)"); }, "application/json", 200, ["Protocol error (Network.getResponseBody)"]],
  ]) {
    const { reads, errors, request } = pulsePage();
    request().respond(json, type, status);
    await assert.rejects(reads.drain([[pulsePath]]), /required GET/);
    await reads.close();
    assert.deepEqual(errors, expected);
  }
});

test("a request failure after headers cannot release an unfinished body or erase its error", { timeout: 1000 }, async () => {
  const { reads, request, errors } = pulsePage();
  const body = Promise.withResolvers(), req = request();
  req.respond(() => body.promise);
  req.fail();
  const done = reads.nextView();
  body.reject(new Error("Protocol error (Network.getResponseBody)"));
  await done;
  assert.deepEqual(errors, ["observed GET failed", "Protocol error (Network.getResponseBody)"]);
  await reads.close();
});

test("one deadline stops navigation even with late work and removes the observer", { timeout: 1000 }, async () => {
  const { page, reads, request, errors } = pulsePage(30);
  request(); // Headers never arrive.
  const done = reads.nextView();
  request(pulsePath + "/rankings").respond(() => new Promise(() => {}));
  await assert.rejects(done, /response drain deadline exhausted/);
  await assert.rejects(reads.nextView(), /deadline exhausted/);
  await reads.close();
  assert.deepEqual(page.eventNames(), []);
  assert.deepEqual(errors, ["JSON body timeout: " + pulsePath + "/rankings"]);
});

// Use the product component, Tailwind utilities and existing wire adapters. A
// hand-styled DOM fixture alone cannot catch a regression in the responsive CSS.
test("Trading Pulse page keeps five readable fields and the same links at 390px in both locales", { timeout: 120_000 }, async () => {
  const { build } = await import("vite");
  const { default: tailwind } = await import("@tailwindcss/vite");
  const entry = "virtual:pulse-fixture";
  const { output } = await build({
    configFile: false, logLevel: "silent", resolve: { alias: { "@": path.resolve("src") } },
    esbuild: { jsx: "automatic" },
    plugins: [tailwind(), {
      name: "pulse-fixture",
      resolveId: (id) => id === entry ? id : null,
      load: (id) => id === entry ? `
        import "@/index.css";
        import "@/i18n";
        import { createElement } from "react";
        import { createRoot } from "react-dom/client";
        import { BrowserRouter } from "react-router-dom";
        import { TradingPulsePage } from "@/management/pages/oversight/_core";
        import { mgmt } from "@/lib/bff-v1";
        import { adaptTradingPulseOverview, adaptTradingPulseRankings } from "@/lib/bff-v1/management";
        import { TRADING_PULSE_HOSTED_WIRE_SAMPLE, TRADING_PULSE_RANKINGS_HOSTED_WIRE_SAMPLE } from "@/lib/bff-v1/__tests__/fixtures/trading-pulse";
        mgmt.tradingPulse.getLiveOnly = async () => adaptTradingPulseOverview(TRADING_PULSE_HOSTED_WIRE_SAMPLE);
        mgmt.tradingPulse.rankingsLiveOnly = async () => adaptTradingPulseRankings(TRADING_PULSE_RANKINGS_HOSTED_WIRE_SAMPLE);
        createRoot(document.getElementById("root")).render(createElement(BrowserRouter, null, createElement(TradingPulsePage)));
      ` : null,
    }],
    build: { write: false, minify: false, rollupOptions: { input: entry, output: { inlineDynamicImports: true } } },
  });
  const browser = await chromium.launch();
  const roster = { rows: ["青禾", "衡岳", "澄川"].map((persona_name) => ({ persona_name })) };
  try {
    for (const locale of ["zh-TW", "en-US"]) {
      const zh = locale === "zh-TW";
      const page = await browser.newPage({ locale, viewport: { width: 1440, height: 1000 } });
      await page.route("**/*", (route) => route.request().isNavigationRequest()
        ? route.fulfill({ contentType: "text/html", body: '<!doctype html><div id="root"></div>' }) : route.abort());
      await page.goto("http://localhost/management/trading-pulse");
      await page.evaluate((lang) => localStorage.setItem("pantheon.locale", lang), locale);
      for (const css of output.filter((file) => file.fileName.endsWith(".css"))) await page.addStyleTag({ content: css.source });
      await page.addScriptTag({ type: "module", content: output.find((file) => file.isEntry).code });
      const section = page.getByTestId("trading-pulse-persona-details");
      await section.waitFor();
      const desktop = await snapshotPage(page, roster);
      assert.equal(desktop.rows.length, 3);
      assert.equal(await section.locator("tbody tr").first().evaluate((el) => getComputedStyle(el).display), "table-row");
      await page.setViewportSize({ width: 390, height: 1000 });
      const mobile = await snapshotPage(page, roster);
      assert.equal(mobile.pageOverflow, false);
      assert.equal(mobile.rows.length, 3);
      assert.deepEqual(await section.getByRole("columnheader").allTextContents(), zh
        ? ["Persona ／ 標的", "帳本成交筆數", "區間成交率", "區間損益", "近期事件與資料時間"]
        : ["Persona & Symbol", "Ledger Fills", "Period Fill Rate", "Period P&L", "Recent Event & Data Time"]);
      for (const [i, row] of mobile.rows.entries()) {
        assert.equal(row.fields.length, 5);
        assert.ok(row.fields.every((f) => f.readable), locale + " row " + i);
        assert.deepEqual(row.fields.map(({ label, value }) => ({ label, value })), desktop.rows[i].fields);
        assert.deepEqual(row.links, desktop.rows[i].links);
        assert.ok(row.links.length >= 2 && row.links.every((link) => link.visible && link.inViewportX));
      }
      assert.match(mobile.rows[0].fields[2].value, /100%/);
      assert.match(mobile.rows[2].fields[4].value, zh ? /資金不足/ : /Insufficient cash/);
      const fillsLabel = section.locator('tbody tr:first-child td:nth-child(2) > [aria-hidden="true"]');
      await fillsLabel.evaluate((el) => { el.style.width = "1em"; el.style.wordBreak = "break-all"; });
      const broken = await snapshotPage(page, roster);
      assert.equal(broken.pageOverflow, false);
      assert.equal(broken.rows[0].fields[1].readable, false);
      await fillsLabel.evaluate((el) => el.removeAttribute("style"));
      const links = section.locator("tbody tr").last().getByRole("link");
      await keyboardActivate(page, links.first());
      assert.match(page.url(), /\/management\/personas\/persona-6507750312870d03a241$/);
      await keyboardActivate(page, links.nth(1));
      assert.match(page.url(), /\/management\/trade-journeys\/tj_79726064-/);
      await page.close();
    }
  } finally { await browser.close(); }
});

test("real Chromium DOM: narrow clipping, diagnostics, actual Tab/Enter, on-screen return and mobile palette", { timeout: 30_000 }, async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 850 } });
    await page.route("https://app.dev.mvl-cap.tw/**", (route) => route.fulfill({ contentType: "text/html; charset=utf-8", body: `
      <main><section><h1>交易脈動</h1><p>營運 Persona 1 人 · 模擬 1</p>
      <div style="max-width:350px;overflow-x:auto"><table style="min-width:1040px"><thead><tr>
      <th>Persona</th><th>成交筆數</th><th>損益</th><th>成交率</th><th>明細</th></tr></thead>
      <tbody><tr><td>離線甲 1234 模擬</td><td>0 筆</td><td>尚無成交損益</td><td>0% 0/7 股</td>
      <td><a href="/management/personas/persona-offline">Persona 明細</a></td></tr></tbody></table></div>
      <details><summary>資料診斷</summary><div>rt-offline rb-offline</div></details>
      <a href="/management/trading-pulse">返回交易脈動</a></section></main>` }));
    await page.goto("https://app.dev.mvl-cap.tw/management/trading-pulse");
    const initial = await snapshotPage(page, sources);
    assert.ok(initial.diagnosticsCollapsed); assert.ok(!initial.text.includes("rt-offline"));
    assert.equal(initial.rows.length, 1);
    assert.ok(assessRow(source, initial.rows[0]).includes("primary_entry_without_horizontal_scroll"));
    assert.ok(assessOverview(sources, initial, "zh-TW").includes("row[0]:narrow_persona_fields"));
    await keyboardActivate(page, page.locator("summary"));
    assert.ok((await page.locator("body").innerText()).includes("rt-offline"));
    await keyboardActivate(page, page.getByRole("link", { name: "Persona 明細", exact: true }));
    await page.waitForURL("**/management/personas/persona-offline");
    assert.equal(new URL(page.url()).pathname, "/management/personas/persona-offline");
    await returnViaScreen(page, "/management/trading-pulse");
    await page.waitForURL("**/management/trading-pulse");
    assert.equal(new URL(page.url()).pathname, "/management/trading-pulse");
    // Moving the main entry before the wide fields makes it operable at 390px.
    await page.locator("tbody tr").evaluate((tr) => tr.firstElementChild.append(tr.querySelector("a")));
    const repaired = await snapshotPage(page, sources);
    assert.ok(!assessRow(source, repaired.rows[0]).includes("primary_entry_without_horizontal_scroll"));
    assert.ok(assessOverview(sources, repaired, "zh-TW").includes("row[0]:narrow_persona_fields"));
    for (const title of ["可比損益小計", "Comparable P&L subtotal"]) {
      await page.locator("section").evaluate((section, title) => section.insertAdjacentHTML("beforeend",
        `<div id="subtotal"><div><h2>${title}</h2><p>Comparable scope</p></div><p>尚無可比範圍</p></div>`), title);
      assert.deepEqual((await snapshotPage(page, sources)).subtotals, []);
      await page.locator("#subtotal").evaluate((region) => region.insertAdjacentHTML("beforeend",
        '<div role="group">模擬 TWD session -177.82 涵蓋 2/2</div>'));
      let view = await snapshotPage(page, sources);
      assert.ok(assessOverview(sources, view, "zh-TW").includes("unverified_comparable_subtotal"));
      const scoped = { ...sources, pnl_groups: [{ stage: "paper", currency: "TWD", period: "session",
        value: -177.82, covered_persona_count: 2, eligible_persona_count: 2 }] };
      assert.ok(!assessOverview(scoped, view, "zh-TW").some((f) => f.includes("subtotal") || f.includes("group")));
      await page.locator('#subtotal [role="group"]').evaluate((group) => { group.outerHTML = "<p>0.00</p>"; });
      view = await snapshotPage(page, sources);
      assert.deepEqual(view.subtotals, ["0.00"]);
      assert.ok(assessOverview(sources, view, "zh-TW").includes("unverified_comparable_subtotal"));
      await page.locator("#subtotal").evaluate((region) => region.remove());
    }
    // Mobile shell has no menu button: use its real documented keyboard entry.
    await page.setContent(`<main><p>Fleet</p></main><script>
      document.addEventListener('keydown', (event) => {
        if ((event.ctrlKey || event.metaKey) && event.key === 'k') {
          event.preventDefault();
          document.body.insertAdjacentHTML('beforeend', '<div role="dialog"><input role="combobox"><button role="option">交易脈動</button></div>');
          document.querySelector('[role="option"]').onclick = () => { history.pushState({}, '', '/management/trading-pulse'); document.querySelector('[role="dialog"]').remove(); };
        }
      });
    </script>`);
    await page.evaluate(() => history.replaceState({}, "", "/management/persona-fleet"));
    assert.equal(await enterPulseViaScreen(page, "zh-TW"), "command_palette");
    assert.equal(new URL(page.url()).pathname, "/management/trading-pulse");
    assert.equal(await page.getByRole("dialog").count(), 0);
  } finally { await browser.close(); }
});

// Projected verbatim from ManagementService + the existing _OperatorStore at
// pantheon d6f959222 (task packet). Removed only unrelated response fields.
// Original fixture SHA-256: e36a57cbd8f53a6e169bbcbf5b446406ad718b10ca428fc455ebc67641c89370
const managementServiceFixtures = [
  {
    "comparable": false,
    "sources": {
      "rows": [
        {
          "runtime_id": "r-p1",
          "binding_id": "b-p1",
          "persona_id": "p1",
          "persona_name": "青禾",
          "ledger_fill_count": 1,
          "pnl": -168.085,
          "pnl_currency": null,
          "pnl_period": "2026-11-01T00:00:00Z"
        },
        {
          "runtime_id": "r-p2",
          "binding_id": "b-p2",
          "persona_id": "p2",
          "persona_name": "澄川",
          "ledger_fill_count": 0,
          "pnl": null,
          "pnl_currency": null,
          "pnl_period": "2026-11-01T00:00:00Z"
        }
      ],
      "pnl_groups": []
    },
    "overview": {
      "data": {
        "summary": {
          "operator_scope": {
            "status": "verified",
            "tenant_id": "tenant-test",
            "persona_count": 2,
            "runtime_count": 2,
            "verified_runtime_count": 2,
            "reason": null,
            "by_stage": {
              "paper": {
                "persona_count": 2,
                "runtime_count": 2
              }
            }
          },
          "pnl_groups": []
        },
        "runtime_rows": [
          {
            "runtime_id": "r-p1",
            "runtime_binding_id": "b-p1",
            "persona_id": "p1",
            "deployment_stage": "paper",
            "telemetry_summary": {
              "window": "1h",
              "collected_at": "2026-11-22T12:00:00Z",
              "metrics": {
                "pnl": -168.085,
                "drawdown": null,
                "sharpe_ratio": null,
                "fill_rate": 0.0,
                "avg_slippage_bps": 0,
                "total_trades": 1
              },
              "binding_id": "b-p1",
              "deployment_stage": "paper",
              "last_event_at": "2026-11-22T12:00:00Z"
            },
            "persona_name": "青禾",
            "performance_context": {
              "ledger_fill_count": 1,
              "pnl_currency": null,
              "pnl_period_start_at": "2026-11-01T00:00:00Z",
              "pnl_at": "2026-11-22T12:00:00Z",
              "pnl_definition": "net_ledger_pnl",
              "fill_rate_details": {
                "status": "known",
                "numerator": 0,
                "denominator": 452,
                "unit": "shares",
                "basis": "filled_quantity_over_submitted_quantity",
                "window": {
                  "start_at": "2026-11-01T00:00:00Z",
                  "end_exclusive_at": "2026-11-22T12:00:00Z"
                }
              },
              "source_status": "available",
              "fill_rate_basis": "filled_quantity_over_submitted_quantity",
              "metric_units": {
                "pnl": null,
                "fill_rate": "fraction",
                "drawdown": "fraction",
                "sharpe_ratio": "ratio",
                "avg_slippage_bps": "bps",
                "total_trades": "fills"
              },
              "metric_periods": {
                "pnl": {
                  "start_at": "2026-11-01T00:00:00Z",
                  "as_of": "2026-11-22T12:00:00Z",
                  "window": "1h"
                },
                "drawdown": {
                  "start_at": "2026-11-01T00:00:00Z",
                  "as_of": "2026-11-22T12:00:00Z",
                  "window": "1h"
                },
                "sharpe_ratio": {
                  "start_at": null,
                  "as_of": "2026-11-22T12:00:00Z",
                  "window": "1h"
                },
                "fill_rate": {
                  "start_at": null,
                  "as_of": null,
                  "window": "1h"
                },
                "avg_slippage_bps": {
                  "start_at": null,
                  "as_of": null,
                  "window": "1h"
                },
                "total_trades": {
                  "start_at": null,
                  "as_of": null,
                  "window": "1h"
                }
              }
            }
          },
          {
            "runtime_id": "r-p2",
            "runtime_binding_id": "b-p2",
            "persona_id": "p2",
            "deployment_stage": "paper",
            "telemetry_summary": {
              "window": "1h",
              "collected_at": "2026-11-22T12:00:00Z",
              "metrics": {
                "pnl": null,
                "drawdown": null,
                "sharpe_ratio": null,
                "fill_rate": 0.0,
                "avg_slippage_bps": 0,
                "total_trades": 0
              },
              "binding_id": "b-p2",
              "deployment_stage": "paper",
              "last_event_at": "2026-11-22T12:00:00Z"
            },
            "persona_name": "澄川",
            "performance_context": {
              "ledger_fill_count": 0,
              "pnl_currency": null,
              "pnl_period_start_at": "2026-11-01T00:00:00Z",
              "pnl_at": "2026-11-22T12:00:00Z",
              "pnl_definition": "net_ledger_pnl",
              "fill_rate_details": {
                "status": "known",
                "numerator": 0,
                "denominator": 452,
                "unit": "shares",
                "basis": "filled_quantity_over_submitted_quantity",
                "window": {
                  "start_at": "2026-11-01T00:00:00Z",
                  "end_exclusive_at": "2026-11-22T12:00:00Z"
                }
              },
              "source_status": "available",
              "fill_rate_basis": "filled_quantity_over_submitted_quantity",
              "metric_units": {
                "pnl": null,
                "fill_rate": "fraction",
                "drawdown": "fraction",
                "sharpe_ratio": "ratio",
                "avg_slippage_bps": "bps",
                "total_trades": "fills"
              },
              "metric_periods": {
                "pnl": {
                  "start_at": "2026-11-01T00:00:00Z",
                  "as_of": "2026-11-22T12:00:00Z",
                  "window": "1h"
                },
                "drawdown": {
                  "start_at": "2026-11-01T00:00:00Z",
                  "as_of": "2026-11-22T12:00:00Z",
                  "window": "1h"
                },
                "sharpe_ratio": {
                  "start_at": null,
                  "as_of": "2026-11-22T12:00:00Z",
                  "window": "1h"
                },
                "fill_rate": {
                  "start_at": null,
                  "as_of": null,
                  "window": "1h"
                },
                "avg_slippage_bps": {
                  "start_at": null,
                  "as_of": null,
                  "window": "1h"
                },
                "total_trades": {
                  "start_at": null,
                  "as_of": null,
                  "window": "1h"
                }
              }
            }
          }
        ]
      }
    },
    "ranking": {
      "data": {
        "id": "management-trading-pulse-rankings",
        "items": [
          {
            "block_id": "pnl-leaders",
            "label": "P&L Leaders",
            "metric": "pnl",
            "sort_order": "desc",
            "items": [],
            "eligible_item_count": 0,
            "missing_metric_count": 2,
            "missing_metric_runtime_ids": [
              "r-p1",
              "r-p2"
            ],
            "ranking_basis": "within_comparison_scope",
            "metric_reasons": {
              "r-p1": "comparison_scope_unverified",
              "r-p2": "no_fills"
            }
          },
          {
            "block_id": "drawdown-control",
            "label": "Drawdown Control",
            "metric": "drawdown",
            "sort_order": "asc",
            "items": [],
            "eligible_item_count": 0,
            "missing_metric_count": 2,
            "missing_metric_runtime_ids": [
              "r-p1",
              "r-p2"
            ],
            "ranking_basis": "within_comparison_scope",
            "metric_reasons": {
              "r-p1": "not_observed",
              "r-p2": "no_fills"
            }
          },
          {
            "block_id": "execution-quality",
            "label": "Execution Quality",
            "metric": "fill_rate",
            "sort_order": "desc",
            "items": [
              {
                "persona_id": "p2",
                "persona_name": "澄川",
                "runtime_id": "r-p2",
                "pnl": null,
                "drawdown": null,
                "sharpe_ratio": null,
                "fill_rate": 0.0,
                "rank": 1,
                "ranking_eligible": true,
                "comparison_scope": {
                  "stage": "paper",
                  "period": {
                    "start_at": "2026-11-01T00:00:00Z",
                    "end_exclusive_at": "2026-11-22T12:00:00Z"
                  },
                  "unit": "fraction",
                  "basis": "filled_quantity_over_submitted_quantity",
                  "quantity_unit": "shares"
                },
                "ranking_block_id": "execution-quality",
                "ranking_metric": "fill_rate",
                "ranking_metric_value": 0.0
              },
              {
                "persona_id": "p1",
                "persona_name": "青禾",
                "runtime_id": "r-p1",
                "pnl": -168.085,
                "drawdown": null,
                "sharpe_ratio": null,
                "fill_rate": 0.0,
                "rank": 2,
                "ranking_eligible": true,
                "comparison_scope": {
                  "stage": "paper",
                  "period": {
                    "start_at": "2026-11-01T00:00:00Z",
                    "end_exclusive_at": "2026-11-22T12:00:00Z"
                  },
                  "unit": "fraction",
                  "basis": "filled_quantity_over_submitted_quantity",
                  "quantity_unit": "shares"
                },
                "ranking_block_id": "execution-quality",
                "ranking_metric": "fill_rate",
                "ranking_metric_value": 0.0
              }
            ],
            "eligible_item_count": 2,
            "missing_metric_count": 0,
            "missing_metric_runtime_ids": [],
            "ranking_basis": "within_comparison_scope",
            "metric_reasons": {},
            "secondary_metric": "avg_slippage_bps"
          },
          {
            "block_id": "sharpe-leaders",
            "label": "Sharpe Leaders",
            "metric": "sharpe_ratio",
            "sort_order": "desc",
            "items": [],
            "eligible_item_count": 0,
            "missing_metric_count": 2,
            "missing_metric_runtime_ids": [
              "r-p1",
              "r-p2"
            ],
            "ranking_basis": "within_comparison_scope",
            "metric_reasons": {
              "r-p1": "insufficient_samples",
              "r-p2": "insufficient_samples"
            }
          }
        ],
        "summary": {
          "operator_scope": {
            "status": "verified",
            "tenant_id": "tenant-test",
            "persona_count": 2,
            "runtime_count": 2,
            "verified_runtime_count": 2,
            "reason": null,
            "by_stage": {
              "paper": {
                "persona_count": 2,
                "runtime_count": 2
              }
            }
          },
          "limit": 20
        }
      },
      "page_info": {
        "next_page_token": null,
        "total": 4,
        "page_size": 4
      },
      "meta": {
        "snapshot_at": "2026-11-22T12:00:00Z",
        "version": "v1",
        "surfaces": {
          "management_trading_pulse": {
            "status": "degraded",
            "source": "bff_composed",
            "message": "Trading pulse aggregate is available, but runtime, telemetry, monitoring, row health, or baseline coverage is degraded.",
            "snapshot_at": "2026-11-22T12:00:00Z"
          },
          "runtime_roster": {
            "status": "ok",
            "source": "service_store"
          },
          "telemetry_summary": {
            "status": "ok",
            "source": "service_store"
          },
          "paper_runtime_monitoring": {
            "status": "degraded",
            "source": "service_store",
            "message": "Paper runtime monitoring session missing for one or more paper runtimes.",
            "staleness": {
              "served_from": "unverifiable",
              "last_known_at": "2026-11-22T12:00:00Z"
            }
          },
          "paper_live_drift": {
            "status": "ok",
            "source": "service_store",
            "message": "No live runtimes require paper/live baseline comparison."
          },
          "baseline_comparison": {
            "status": "ok",
            "source": "bff_composed",
            "snapshot_at": "2026-11-22T12:00:00Z"
          },
          "runtime_row_health": {
            "status": "degraded",
            "source": "bff_composed",
            "snapshot_at": "2026-11-22T12:00:00Z",
            "message": "Trading pulse row health is degraded for 2 runtime(s)."
          },
          "management_trading_pulse_rankings": {
            "status": "degraded",
            "source": "bff_composed",
            "message": "Trading pulse rankings are degraded because runtime or telemetry coverage is degraded.",
            "snapshot_at": "2026-11-22T12:00:00Z"
          }
        },
        "composition_sources": [
          "GET /bff/management/trading-pulse",
          "GET /bff/runtimes",
          "telemetry_summaries",
          "paper_runtime_monitoring_sessions",
          "paper_live_drift_reports"
        ]
      }
    }
  },
  {
    "comparable": true,
    "sources": {
      "rows": [
        {
          "runtime_id": "r-p1",
          "binding_id": "b-p1",
          "persona_id": "p1",
          "persona_name": "青禾",
          "ledger_fill_count": 1,
          "pnl": -168.085,
          "pnl_currency": "TWD",
          "pnl_period": "2026-11-01T00:00:00Z"
        },
        {
          "runtime_id": "r-p2",
          "binding_id": "b-p2",
          "persona_id": "p2",
          "persona_name": "澄川",
          "ledger_fill_count": 0,
          "pnl": null,
          "pnl_currency": "TWD",
          "pnl_period": "2026-11-01T00:00:00Z"
        }
      ],
      "pnl_groups": [
        {
          "stage": "paper",
          "currency": "TWD",
          "period": "2026-11-01T00:00:00Z",
          "value": -168.085,
          "covered_persona_count": 1,
          "eligible_persona_count": 2
        }
      ]
    },
    "overview": {
      "data": {
        "summary": {
          "operator_scope": {
            "status": "verified",
            "tenant_id": "tenant-test",
            "persona_count": 2,
            "runtime_count": 2,
            "verified_runtime_count": 2,
            "reason": null,
            "by_stage": {
              "paper": {
                "persona_count": 2,
                "runtime_count": 2
              }
            }
          },
          "pnl_groups": [
            {
              "stage": "paper",
              "currency": "TWD",
              "period_start_at": "2026-11-01T00:00:00Z",
              "period_end_at": "2026-11-22T12:00:00Z",
              "as_of": "2026-11-22T12:00:00Z",
              "pnl_definition": "net_ledger_pnl",
              "value": -168.085,
              "covered_runtime_count": 1,
              "covered_persona_count": 1,
              "eligible_persona_count": 2,
              "eligible_runtime_count": 2
            }
          ]
        },
        "runtime_rows": [
          {
            "runtime_id": "r-p1",
            "runtime_binding_id": "b-p1",
            "persona_id": "p1",
            "deployment_stage": "paper",
            "telemetry_summary": {
              "window": "1h",
              "collected_at": "2026-11-22T12:00:00Z",
              "metrics": {
                "pnl": -168.085,
                "drawdown": null,
                "sharpe_ratio": null,
                "fill_rate": 0.0,
                "avg_slippage_bps": 0,
                "total_trades": 1
              },
              "binding_id": "b-p1",
              "deployment_stage": "paper",
              "last_event_at": "2026-11-22T12:00:00Z"
            },
            "persona_name": "青禾",
            "performance_context": {
              "ledger_fill_count": 1,
              "pnl_currency": "TWD",
              "pnl_period_start_at": "2026-11-01T00:00:00Z",
              "pnl_at": "2026-11-22T12:00:00Z",
              "pnl_definition": "net_ledger_pnl",
              "fill_rate_details": {
                "status": "known",
                "numerator": 0,
                "denominator": 452,
                "unit": "shares",
                "basis": "filled_quantity_over_submitted_quantity",
                "window": {
                  "start_at": "2026-11-01T00:00:00Z",
                  "end_exclusive_at": "2026-11-22T12:00:00Z"
                }
              },
              "source_status": "available",
              "fill_rate_basis": "filled_quantity_over_submitted_quantity",
              "metric_units": {
                "pnl": "TWD",
                "fill_rate": "fraction",
                "drawdown": "fraction",
                "sharpe_ratio": "ratio",
                "avg_slippage_bps": "bps",
                "total_trades": "fills"
              },
              "metric_periods": {
                "pnl": {
                  "start_at": "2026-11-01T00:00:00Z",
                  "as_of": "2026-11-22T12:00:00Z",
                  "window": "1h"
                },
                "drawdown": {
                  "start_at": "2026-11-01T00:00:00Z",
                  "as_of": "2026-11-22T12:00:00Z",
                  "window": "1h"
                },
                "sharpe_ratio": {
                  "start_at": null,
                  "as_of": "2026-11-22T12:00:00Z",
                  "window": "1h"
                },
                "fill_rate": {
                  "start_at": null,
                  "as_of": null,
                  "window": "1h"
                },
                "avg_slippage_bps": {
                  "start_at": null,
                  "as_of": null,
                  "window": "1h"
                },
                "total_trades": {
                  "start_at": null,
                  "as_of": null,
                  "window": "1h"
                }
              }
            }
          },
          {
            "runtime_id": "r-p2",
            "runtime_binding_id": "b-p2",
            "persona_id": "p2",
            "deployment_stage": "paper",
            "telemetry_summary": {
              "window": "1h",
              "collected_at": "2026-11-22T12:00:00Z",
              "metrics": {
                "pnl": null,
                "drawdown": null,
                "sharpe_ratio": null,
                "fill_rate": 0.0,
                "avg_slippage_bps": 0,
                "total_trades": 0
              },
              "binding_id": "b-p2",
              "deployment_stage": "paper",
              "last_event_at": "2026-11-22T12:00:00Z"
            },
            "persona_name": "澄川",
            "performance_context": {
              "ledger_fill_count": 0,
              "pnl_currency": "TWD",
              "pnl_period_start_at": "2026-11-01T00:00:00Z",
              "pnl_at": "2026-11-22T12:00:00Z",
              "pnl_definition": "net_ledger_pnl",
              "fill_rate_details": {
                "status": "known",
                "numerator": 0,
                "denominator": 452,
                "unit": "shares",
                "basis": "filled_quantity_over_submitted_quantity",
                "window": {
                  "start_at": "2026-11-01T00:00:00Z",
                  "end_exclusive_at": "2026-11-22T12:00:00Z"
                }
              },
              "source_status": "available",
              "fill_rate_basis": "filled_quantity_over_submitted_quantity",
              "metric_units": {
                "pnl": "TWD",
                "fill_rate": "fraction",
                "drawdown": "fraction",
                "sharpe_ratio": "ratio",
                "avg_slippage_bps": "bps",
                "total_trades": "fills"
              },
              "metric_periods": {
                "pnl": {
                  "start_at": "2026-11-01T00:00:00Z",
                  "as_of": "2026-11-22T12:00:00Z",
                  "window": "1h"
                },
                "drawdown": {
                  "start_at": "2026-11-01T00:00:00Z",
                  "as_of": "2026-11-22T12:00:00Z",
                  "window": "1h"
                },
                "sharpe_ratio": {
                  "start_at": null,
                  "as_of": "2026-11-22T12:00:00Z",
                  "window": "1h"
                },
                "fill_rate": {
                  "start_at": null,
                  "as_of": null,
                  "window": "1h"
                },
                "avg_slippage_bps": {
                  "start_at": null,
                  "as_of": null,
                  "window": "1h"
                },
                "total_trades": {
                  "start_at": null,
                  "as_of": null,
                  "window": "1h"
                }
              }
            }
          }
        ]
      }
    },
    "ranking": {
      "data": {
        "id": "management-trading-pulse-rankings",
        "items": [
          {
            "block_id": "pnl-leaders",
            "label": "P&L Leaders",
            "metric": "pnl",
            "sort_order": "desc",
            "items": [
              {
                "persona_id": "p1",
                "persona_name": "青禾",
                "runtime_id": "r-p1",
                "pnl": -168.085,
                "drawdown": null,
                "sharpe_ratio": null,
                "fill_rate": 0.0,
                "rank": 1,
                "ranking_eligible": true,
                "comparison_scope": {
                  "stage": "paper",
                  "period": {
                    "start_at": "2026-11-01T00:00:00Z",
                    "as_of": "2026-11-22T12:00:00Z",
                    "window": "1h"
                  },
                  "unit": "TWD",
                  "definition": "net_ledger_pnl"
                },
                "ranking_block_id": "pnl-leaders",
                "ranking_metric": "pnl",
                "ranking_metric_value": -168.085
              }
            ],
            "eligible_item_count": 1,
            "missing_metric_count": 1,
            "missing_metric_runtime_ids": [
              "r-p2"
            ],
            "ranking_basis": "within_comparison_scope",
            "metric_reasons": {
              "r-p2": "no_fills"
            }
          },
          {
            "block_id": "drawdown-control",
            "label": "Drawdown Control",
            "metric": "drawdown",
            "sort_order": "asc",
            "items": [],
            "eligible_item_count": 0,
            "missing_metric_count": 2,
            "missing_metric_runtime_ids": [
              "r-p1",
              "r-p2"
            ],
            "ranking_basis": "within_comparison_scope",
            "metric_reasons": {
              "r-p1": "not_observed",
              "r-p2": "no_fills"
            }
          },
          {
            "block_id": "execution-quality",
            "label": "Execution Quality",
            "metric": "fill_rate",
            "sort_order": "desc",
            "items": [
              {
                "persona_id": "p2",
                "persona_name": "澄川",
                "runtime_id": "r-p2",
                "pnl": null,
                "drawdown": null,
                "sharpe_ratio": null,
                "fill_rate": 0.0,
                "rank": 1,
                "ranking_eligible": true,
                "comparison_scope": {
                  "stage": "paper",
                  "period": {
                    "start_at": "2026-11-01T00:00:00Z",
                    "end_exclusive_at": "2026-11-22T12:00:00Z"
                  },
                  "unit": "fraction",
                  "basis": "filled_quantity_over_submitted_quantity",
                  "quantity_unit": "shares"
                },
                "ranking_block_id": "execution-quality",
                "ranking_metric": "fill_rate",
                "ranking_metric_value": 0.0
              },
              {
                "persona_id": "p1",
                "persona_name": "青禾",
                "runtime_id": "r-p1",
                "pnl": -168.085,
                "drawdown": null,
                "sharpe_ratio": null,
                "fill_rate": 0.0,
                "rank": 2,
                "ranking_eligible": true,
                "comparison_scope": {
                  "stage": "paper",
                  "period": {
                    "start_at": "2026-11-01T00:00:00Z",
                    "end_exclusive_at": "2026-11-22T12:00:00Z"
                  },
                  "unit": "fraction",
                  "basis": "filled_quantity_over_submitted_quantity",
                  "quantity_unit": "shares"
                },
                "ranking_block_id": "execution-quality",
                "ranking_metric": "fill_rate",
                "ranking_metric_value": 0.0
              }
            ],
            "eligible_item_count": 2,
            "missing_metric_count": 0,
            "missing_metric_runtime_ids": [],
            "ranking_basis": "within_comparison_scope",
            "metric_reasons": {},
            "secondary_metric": "avg_slippage_bps"
          },
          {
            "block_id": "sharpe-leaders",
            "label": "Sharpe Leaders",
            "metric": "sharpe_ratio",
            "sort_order": "desc",
            "items": [],
            "eligible_item_count": 0,
            "missing_metric_count": 2,
            "missing_metric_runtime_ids": [
              "r-p1",
              "r-p2"
            ],
            "ranking_basis": "within_comparison_scope",
            "metric_reasons": {
              "r-p1": "insufficient_samples",
              "r-p2": "insufficient_samples"
            }
          }
        ],
        "summary": {
          "operator_scope": {
            "status": "verified",
            "tenant_id": "tenant-test",
            "persona_count": 2,
            "runtime_count": 2,
            "verified_runtime_count": 2,
            "reason": null,
            "by_stage": {
              "paper": {
                "persona_count": 2,
                "runtime_count": 2
              }
            }
          },
          "limit": 20
        }
      },
      "page_info": {
        "next_page_token": null,
        "total": 4,
        "page_size": 4
      },
      "meta": {
        "snapshot_at": "2026-11-22T12:00:00Z",
        "version": "v1",
        "surfaces": {
          "management_trading_pulse": {
            "status": "degraded",
            "source": "bff_composed",
            "message": "Trading pulse aggregate is available, but runtime, telemetry, monitoring, row health, or baseline coverage is degraded.",
            "snapshot_at": "2026-11-22T12:00:00Z"
          },
          "runtime_roster": {
            "status": "ok",
            "source": "service_store"
          },
          "telemetry_summary": {
            "status": "ok",
            "source": "service_store"
          },
          "paper_runtime_monitoring": {
            "status": "degraded",
            "source": "service_store",
            "message": "Paper runtime monitoring session missing for one or more paper runtimes.",
            "staleness": {
              "served_from": "unverifiable",
              "last_known_at": "2026-11-22T12:00:00Z"
            }
          },
          "paper_live_drift": {
            "status": "ok",
            "source": "service_store",
            "message": "No live runtimes require paper/live baseline comparison."
          },
          "baseline_comparison": {
            "status": "ok",
            "source": "bff_composed",
            "snapshot_at": "2026-11-22T12:00:00Z"
          },
          "runtime_row_health": {
            "status": "degraded",
            "source": "bff_composed",
            "snapshot_at": "2026-11-22T12:00:00Z",
            "message": "Trading pulse row health is degraded for 2 runtime(s)."
          },
          "management_trading_pulse_rankings": {
            "status": "degraded",
            "source": "bff_composed",
            "message": "Trading pulse rankings are degraded because runtime or telemetry coverage is degraded.",
            "snapshot_at": "2026-11-22T12:00:00Z"
          }
        },
        "composition_sources": [
          "GET /bff/management/trading-pulse",
          "GET /bff/runtimes",
          "telemetry_summaries",
          "paper_runtime_monitoring_sessions",
          "paper_live_drift_reports"
        ]
      }
    }
  }
];

for (const fixture of managementServiceFixtures) {
  test(`actual ManagementService wire accepts comparable=${fixture.comparable}`, () => {
    assert.ok(fixture.ranking.data.items.some((b) => b.items.length > 0));
    assert.deepEqual(assessWire(fixture.sources, fixture.overview, fixture.ranking), []);
  });
}

const serviceFixture = (comparable = true) => structuredClone(managementServiceFixtures.find((f) => f.comparable === comparable));
for (const [name, mutate, code] of [
  ["wrong amount", (f) => { f.overview.data.runtime_rows[0].telemetry_summary.metrics.pnl = -1; }, "row[0]:ledger_values"],
  ["missing amount", (f) => { delete f.overview.data.runtime_rows[0].telemetry_summary.metrics.pnl; }, "row[0]:ledger_values"],
  ["null to zero", (f) => { f.overview.data.runtime_rows[1].telemetry_summary.metrics.pnl = 0; }, "row[1]:ledger_values"],
  ["missing blocks", (f) => { delete f.ranking.data.items; }, "rankings_missing"],
  ["empty blocks", (f) => { f.ranking.data.items = []; }, "rankings_missing"],
  ["missing block items", (f) => { delete f.ranking.data.items[0].items; }, "rankings_invalid_block"],
  ["rank value tamper", (f) => { f.ranking.data.items[0].items[0].ranking_metric_value = 0; }, "rankings_name_or_value"],
  ["rank value missing", (f) => { delete f.ranking.data.items[0].items[0].ranking_metric_value; }, "rankings_name_or_value"],
  ["rank value null with fallback", (f) => { f.ranking.data.items[2].items[0].ranking_metric_value = null; }, "rankings_name_or_value"],
  ["wrong operator", (f) => { f.ranking.data.items[2].items[0].persona_id = "intruder"; }, "rankings_wrong_operator"],
  ["duplicate runtime", (f) => { f.ranking.data.items[2].items[1] = structuredClone(f.ranking.data.items[2].items[0]); }, "rankings_wrong_operator"],
  ["illegal rank", (f) => { f.ranking.data.items[2].items[0].rank = 2; }, "rankings_invalid_order"],
  ["ineligible ranking", (f) => { f.ranking.data.items[0].items[0].ranking_eligible = false; }, "rankings_unverified_scope"],
  ["unverified currency", (f) => { f.sources.rows[0].pnl_currency = null; }, "rankings_unverified_scope"],
  ["missing comparison period", (f) => { delete f.ranking.data.items[0].items[0].comparison_scope.period; }, "rankings_unverified_scope"],
  ["wrong denominator", (f) => { f.ranking.data.summary.operator_scope.runtime_count++; }, "ranking_denominator_mismatch"],
  ["invented group", (f) => { f.overview.data.summary.pnl_groups[0].value = 0; }, "group[0]:wire_scope_sum"],
  ["erased ranked evidence", (f) => { f.ranking.data.items[2].items = []; }, "rankings_coverage"],
  ["missing coverage", (f) => { delete f.ranking.data.items[2].missing_metric_count; }, "rankings_coverage"],
]) test(`actual wire rejects ${name}`, () => {
  const f = serviceFixture(); mutate(f);
  assert.ok(assessWire(f.sources, f.overview, f.ranking).includes(code));
});

test("actual wire distinguishes measured zero from null and absent PnL", () => {
  const f = serviceFixture(false), r = f.overview.data.runtime_rows[0];
  f.sources.rows[0].pnl = 0; r.telemetry_summary.metrics.pnl = 0;
  assert.deepEqual(assessWire(f.sources, f.overview, f.ranking), []);
  for (const value of [null, undefined]) {
    r.telemetry_summary.metrics.pnl = value;
    assert.ok(assessWire(f.sources, f.overview, f.ranking).includes("row[0]:ledger_values"));
  }
});


test("missing wire scope is not an explicitly unknown scope", () => {
  for (const key of ["pnl_currency", "pnl_period_start_at"]) {
    const f = serviceFixture(false); delete f.overview.data.runtime_rows[0].performance_context[key];
    assert.ok(assessWire(f.sources, f.overview, f.ranking).includes("row[0]:pnl_scope"));
  }
});

test("actual ranking permits separate scopes to restart at one", () => {
  const f = serviceFixture(), row = f.overview.data.runtime_rows[0];
  row.deployment_stage = "canary";
  for (const block of f.ranking.data.items) for (const item of block.items) if (item.runtime_id === row.runtime_id) {
    item.comparison_scope.stage = "canary"; item.rank = 1;
  }
  assert.deepEqual(assessWire(f.sources, f.overview, f.ranking), []);
});

test("actual ranking rejects reversed values within a scope", () => {
  const f = serviceFixture(), block = f.ranking.data.items[2];
  const item = block.items[1]; item.fill_rate = item.ranking_metric_value = 0.5;
  f.overview.data.runtime_rows.find((r) => r.runtime_id === item.runtime_id).telemetry_summary.metrics.fill_rate = 0.5;
  assert.ok(assessWire(f.sources, f.overview, f.ranking).includes("rankings_invalid_order"));
});


// Projected verbatim from ManagementService at pantheon e2ea916a12c9fff34c91e1f11838ae80c0e5b6df
// (3-persona fresh comparable + Dec 1 stale-telemetry shapes; unrelated ranking fields omitted).
// Projected fixture SHA-256: 201773d8a8ac5d2cef65dee87dc41d509c29fb117dcee04b8dbbcfaf9b2a40a6
const realProducerFixtures = {
  "fresh": {
    "overview": {
      "data": {
        "summary": {
          "operator_scope": {
            "status": "verified",
            "tenant_id": "tenant-dev",
            "persona_count": 3,
            "runtime_count": 3,
            "verified_runtime_count": 3,
            "excluded_non_trading_runtime_count": 0,
            "reason": null,
            "by_stage": {
              "paper": {
                "persona_count": 3,
                "runtime_count": 3
              }
            }
          },
          "pnl_groups": [
            {
              "stage": "paper",
              "currency": "TWD",
              "period_start_at": "2026-11-16T00:00:00Z",
              "period_end_at": "2026-12-01T12:00:00Z",
              "as_of": "2026-12-01T12:00:00Z",
              "pnl_definition": "realized_plus_unrealized",
              "value": 967.1700000000001,
              "covered_runtime_count": 2,
              "covered_persona_count": 2,
              "eligible_persona_count": 3,
              "eligible_runtime_count": 3
            }
          ]
        },
        "runtime_rows": [
          {
            "runtime_id": "r-hy",
            "runtime_binding_id": "b-hy",
            "persona_id": "p-hy",
            "persona_name": "離線衡",
            "deployment_stage": "paper",
            "telemetry_summary": {
              "window": "1h",
              "collected_at": "2026-12-01T12:00:00Z",
              "metrics": {
                "pnl": 843.08,
                "drawdown": 0.004,
                "sharpe_ratio": null,
                "fill_rate": 1.0,
                "avg_slippage_bps": 0,
                "total_trades": 1
              },
              "binding_id": "b-hy",
              "deployment_stage": "paper",
              "last_event_at": "2026-12-01T12:00:00Z",
              "staleness": {
                "is_stale": false,
                "age_seconds": 5,
                "threshold_seconds": 60
              },
              "positions": [
                {
                  "symbol": "0050.TWSE",
                  "quantity": 50,
                  "currency": "TWD"
                }
              ],
              "pnl_currency": "TWD",
              "pnl_currency_status": "single_currency",
              "pnl_currency_reason": null
            },
            "performance_context": {
              "ledger_fill_count": 1,
              "pnl_currency": "TWD",
              "pnl_period_start_at": "2026-11-16T00:00:00Z",
              "pnl_at": "2026-12-01T12:00:00Z",
              "pnl_definition": "realized_plus_unrealized",
              "fill_rate_details": {
                "status": "known",
                "numerator": 1,
                "denominator": 1,
                "unit": "shares",
                "basis": "filled_quantity_over_submitted_quantity",
                "window": {
                  "start_at": "2026-11-16T00:00:00Z",
                  "end_exclusive_at": "2026-12-01T12:00:00Z"
                }
              },
              "sharpe_ratio_status": null,
              "sharpe_ratio_reason": null,
              "staleness": {
                "is_stale": false,
                "age_seconds": 5,
                "threshold_seconds": 60
              },
              "pnl_currency_status": "single_currency",
              "pnl_currency_reason": null,
              "metric_reasons": {
                "sharpe_ratio": "not_observed"
              },
              "latest_report_at": "2026-12-01T12:00:00Z",
              "last_fill_at": null,
              "snapshot_at": "2026-12-01T12:00:00Z",
              "source_status": "available",
              "fill_rate_basis": "filled_quantity_over_submitted_quantity",
              "metric_units": {
                "pnl": "TWD",
                "fill_rate": "fraction",
                "drawdown": "fraction",
                "sharpe_ratio": "ratio",
                "avg_slippage_bps": "bps",
                "total_trades": "fills"
              },
              "metric_periods": {
                "pnl": {
                  "start_at": "2026-11-16T00:00:00Z",
                  "as_of": "2026-12-01T12:00:00Z",
                  "window": "1h"
                },
                "drawdown": {
                  "start_at": "2026-11-16T00:00:00Z",
                  "as_of": "2026-12-01T12:00:00Z",
                  "window": "1h"
                },
                "sharpe_ratio": {
                  "start_at": null,
                  "as_of": null,
                  "window": "1h"
                },
                "fill_rate": {
                  "start_at": null,
                  "as_of": null,
                  "window": "1h"
                },
                "avg_slippage_bps": {
                  "start_at": null,
                  "as_of": null,
                  "window": "1h"
                },
                "total_trades": {
                  "start_at": null,
                  "as_of": null,
                  "window": "1h"
                }
              }
            }
          },
          {
            "runtime_id": "r-qh",
            "runtime_binding_id": "b-qh",
            "persona_id": "p-qh",
            "persona_name": "離線青",
            "deployment_stage": "paper",
            "telemetry_summary": {
              "window": "1h",
              "collected_at": "2026-12-01T12:00:00Z",
              "metrics": {
                "pnl": 124.09,
                "drawdown": 0.012,
                "sharpe_ratio": null,
                "fill_rate": 0.5,
                "avg_slippage_bps": 0,
                "total_trades": 2
              },
              "binding_id": "b-qh",
              "deployment_stage": "paper",
              "last_event_at": "2026-12-01T12:00:00Z",
              "staleness": {
                "is_stale": false,
                "age_seconds": 5,
                "threshold_seconds": 60
              },
              "positions": [
                {
                  "symbol": "2330.TWSE",
                  "quantity": 100,
                  "currency": "TWD"
                }
              ],
              "pnl_currency": "TWD",
              "pnl_currency_status": "single_currency",
              "pnl_currency_reason": null
            },
            "performance_context": {
              "ledger_fill_count": 2,
              "pnl_currency": "TWD",
              "pnl_period_start_at": "2026-11-16T00:00:00Z",
              "pnl_at": "2026-12-01T12:00:00Z",
              "pnl_definition": "realized_plus_unrealized",
              "fill_rate_details": {
                "status": "known",
                "numerator": 226,
                "denominator": 452,
                "unit": "shares",
                "basis": "filled_quantity_over_submitted_quantity",
                "window": {
                  "start_at": "2026-11-16T00:00:00Z",
                  "end_exclusive_at": "2026-12-01T12:00:00Z"
                }
              },
              "sharpe_ratio_status": null,
              "sharpe_ratio_reason": null,
              "staleness": {
                "is_stale": false,
                "age_seconds": 5,
                "threshold_seconds": 60
              },
              "pnl_currency_status": "single_currency",
              "pnl_currency_reason": null,
              "metric_reasons": {
                "sharpe_ratio": "not_observed"
              },
              "latest_report_at": "2026-12-01T12:00:00Z",
              "last_fill_at": null,
              "snapshot_at": "2026-12-01T12:00:00Z",
              "source_status": "available",
              "fill_rate_basis": "filled_quantity_over_submitted_quantity",
              "metric_units": {
                "pnl": "TWD",
                "fill_rate": "fraction",
                "drawdown": "fraction",
                "sharpe_ratio": "ratio",
                "avg_slippage_bps": "bps",
                "total_trades": "fills"
              },
              "metric_periods": {
                "pnl": {
                  "start_at": "2026-11-16T00:00:00Z",
                  "as_of": "2026-12-01T12:00:00Z",
                  "window": "1h"
                },
                "drawdown": {
                  "start_at": "2026-11-16T00:00:00Z",
                  "as_of": "2026-12-01T12:00:00Z",
                  "window": "1h"
                },
                "sharpe_ratio": {
                  "start_at": null,
                  "as_of": null,
                  "window": "1h"
                },
                "fill_rate": {
                  "start_at": null,
                  "as_of": null,
                  "window": "1h"
                },
                "avg_slippage_bps": {
                  "start_at": null,
                  "as_of": null,
                  "window": "1h"
                },
                "total_trades": {
                  "start_at": null,
                  "as_of": null,
                  "window": "1h"
                }
              }
            }
          },
          {
            "runtime_id": "r-cc",
            "runtime_binding_id": "b-cc",
            "persona_id": "p-cc",
            "persona_name": "離線澄",
            "deployment_stage": "paper",
            "telemetry_summary": {
              "window": "1h",
              "collected_at": "2026-12-01T12:00:00Z",
              "metrics": {
                "pnl": null,
                "drawdown": null,
                "sharpe_ratio": null,
                "fill_rate": 0.0,
                "avg_slippage_bps": null,
                "total_trades": 0
              },
              "binding_id": "b-cc",
              "deployment_stage": "paper",
              "last_event_at": "2026-12-01T12:00:00Z",
              "staleness": {
                "is_stale": false,
                "age_seconds": 5,
                "threshold_seconds": 60
              },
              "pnl_currency": "TWD",
              "pnl_currency_status": "single_currency",
              "pnl_currency_reason": null
            },
            "performance_context": {
              "ledger_fill_count": 0,
              "pnl_currency": "TWD",
              "pnl_period_start_at": null,
              "pnl_at": null,
              "pnl_definition": null,
              "fill_rate_details": {
                "status": "known",
                "numerator": 0,
                "denominator": 452,
                "unit": "shares",
                "basis": "filled_quantity_over_submitted_quantity",
                "window": {
                  "start_at": "2026-11-16T00:00:00Z",
                  "end_exclusive_at": "2026-12-01T12:00:00Z"
                }
              },
              "sharpe_ratio_status": null,
              "sharpe_ratio_reason": null,
              "staleness": {
                "is_stale": false,
                "age_seconds": 5,
                "threshold_seconds": 60
              },
              "pnl_currency_status": "single_currency",
              "pnl_currency_reason": null,
              "metric_reasons": {
                "pnl": "no_fills",
                "drawdown": "no_fills",
                "sharpe_ratio": "no_fills",
                "avg_slippage_bps": "not_observed",
                "pnl_comparison": "comparison_scope_unverified"
              },
              "latest_report_at": "2026-12-01T12:00:00Z",
              "last_fill_at": null,
              "snapshot_at": "2026-12-01T12:00:00Z",
              "source_status": "available",
              "fill_rate_basis": "filled_quantity_over_submitted_quantity",
              "metric_units": {
                "pnl": "TWD",
                "fill_rate": "fraction",
                "drawdown": "fraction",
                "sharpe_ratio": "ratio",
                "avg_slippage_bps": "bps",
                "total_trades": "fills"
              },
              "metric_periods": {
                "pnl": {
                  "start_at": null,
                  "as_of": null,
                  "window": "1h"
                },
                "drawdown": {
                  "start_at": null,
                  "as_of": null,
                  "window": "1h"
                },
                "sharpe_ratio": {
                  "start_at": null,
                  "as_of": null,
                  "window": "1h"
                },
                "fill_rate": {
                  "start_at": null,
                  "as_of": null,
                  "window": "1h"
                },
                "avg_slippage_bps": {
                  "start_at": null,
                  "as_of": null,
                  "window": "1h"
                },
                "total_trades": {
                  "start_at": null,
                  "as_of": null,
                  "window": "1h"
                }
              }
            }
          }
        ]
      }
    },
    "ranking": {
      "data": {
        "id": "management-trading-pulse-rankings",
        "summary": {
          "operator_scope": {
            "status": "verified",
            "tenant_id": "tenant-dev",
            "persona_count": 3,
            "runtime_count": 3,
            "verified_runtime_count": 3,
            "excluded_non_trading_runtime_count": 0,
            "reason": null,
            "by_stage": {
              "paper": {
                "persona_count": 3,
                "runtime_count": 3
              }
            }
          },
          "limit": 20
        },
        "items": [
          {
            "block_id": "pnl-leaders",
            "metric": "pnl",
            "sort_order": "desc",
            "eligible_item_count": 2,
            "missing_metric_count": 1,
            "missing_metric_runtime_ids": [
              "r-cc"
            ],
            "items": [
              {
                "persona_id": "p-hy",
                "persona_name": "離線衡",
                "runtime_id": "r-hy",
                "runtime_binding_id": "b-hy",
                "pnl": 843.08,
                "drawdown": 0.004,
                "sharpe_ratio": null,
                "fill_rate": 1.0,
                "rank": 1,
                "ranking_eligible": true,
                "comparison_scope": {
                  "stage": "paper",
                  "period": {
                    "start_at": "2026-11-16T00:00:00Z",
                    "as_of": "2026-12-01T12:00:00Z",
                    "window": "1h"
                  },
                  "unit": "TWD",
                  "definition": "realized_plus_unrealized"
                },
                "ranking_block_id": "pnl-leaders",
                "ranking_metric": "pnl",
                "ranking_metric_value": 843.08
              },
              {
                "persona_id": "p-qh",
                "persona_name": "離線青",
                "runtime_id": "r-qh",
                "runtime_binding_id": "b-qh",
                "pnl": 124.09,
                "drawdown": 0.012,
                "sharpe_ratio": null,
                "fill_rate": 0.5,
                "rank": 2,
                "ranking_eligible": true,
                "comparison_scope": {
                  "stage": "paper",
                  "period": {
                    "start_at": "2026-11-16T00:00:00Z",
                    "as_of": "2026-12-01T12:00:00Z",
                    "window": "1h"
                  },
                  "unit": "TWD",
                  "definition": "realized_plus_unrealized"
                },
                "ranking_block_id": "pnl-leaders",
                "ranking_metric": "pnl",
                "ranking_metric_value": 124.09
              }
            ]
          },
          {
            "block_id": "drawdown-control",
            "metric": "drawdown",
            "sort_order": "asc",
            "eligible_item_count": 2,
            "missing_metric_count": 1,
            "missing_metric_runtime_ids": [
              "r-cc"
            ],
            "items": [
              {
                "persona_id": "p-hy",
                "persona_name": "離線衡",
                "runtime_id": "r-hy",
                "runtime_binding_id": "b-hy",
                "pnl": 843.08,
                "drawdown": 0.004,
                "sharpe_ratio": null,
                "fill_rate": 1.0,
                "rank": 1,
                "ranking_eligible": true,
                "comparison_scope": {
                  "stage": "paper",
                  "period": {
                    "start_at": "2026-11-16T00:00:00Z",
                    "as_of": "2026-12-01T12:00:00Z",
                    "window": "1h"
                  },
                  "unit": "fraction"
                },
                "ranking_block_id": "drawdown-control",
                "ranking_metric": "drawdown",
                "ranking_metric_value": 0.004
              },
              {
                "persona_id": "p-qh",
                "persona_name": "離線青",
                "runtime_id": "r-qh",
                "runtime_binding_id": "b-qh",
                "pnl": 124.09,
                "drawdown": 0.012,
                "sharpe_ratio": null,
                "fill_rate": 0.5,
                "rank": 2,
                "ranking_eligible": true,
                "comparison_scope": {
                  "stage": "paper",
                  "period": {
                    "start_at": "2026-11-16T00:00:00Z",
                    "as_of": "2026-12-01T12:00:00Z",
                    "window": "1h"
                  },
                  "unit": "fraction"
                },
                "ranking_block_id": "drawdown-control",
                "ranking_metric": "drawdown",
                "ranking_metric_value": 0.012
              }
            ]
          },
          {
            "block_id": "execution-quality",
            "metric": "fill_rate",
            "sort_order": "desc",
            "eligible_item_count": 3,
            "missing_metric_count": 0,
            "missing_metric_runtime_ids": [],
            "items": [
              {
                "persona_id": "p-hy",
                "persona_name": "離線衡",
                "runtime_id": "r-hy",
                "runtime_binding_id": "b-hy",
                "pnl": 843.08,
                "drawdown": 0.004,
                "sharpe_ratio": null,
                "fill_rate": 1.0,
                "rank": 1,
                "ranking_eligible": true,
                "comparison_scope": {
                  "stage": "paper",
                  "period": {
                    "start_at": "2026-11-16T00:00:00Z",
                    "end_exclusive_at": "2026-12-01T12:00:00Z"
                  },
                  "unit": "fraction",
                  "basis": "filled_quantity_over_submitted_quantity",
                  "quantity_unit": "shares"
                },
                "ranking_block_id": "execution-quality",
                "ranking_metric": "fill_rate",
                "ranking_metric_value": 1.0
              },
              {
                "persona_id": "p-qh",
                "persona_name": "離線青",
                "runtime_id": "r-qh",
                "runtime_binding_id": "b-qh",
                "pnl": 124.09,
                "drawdown": 0.012,
                "sharpe_ratio": null,
                "fill_rate": 0.5,
                "rank": 2,
                "ranking_eligible": true,
                "comparison_scope": {
                  "stage": "paper",
                  "period": {
                    "start_at": "2026-11-16T00:00:00Z",
                    "end_exclusive_at": "2026-12-01T12:00:00Z"
                  },
                  "unit": "fraction",
                  "basis": "filled_quantity_over_submitted_quantity",
                  "quantity_unit": "shares"
                },
                "ranking_block_id": "execution-quality",
                "ranking_metric": "fill_rate",
                "ranking_metric_value": 0.5
              },
              {
                "persona_id": "p-cc",
                "persona_name": "離線澄",
                "runtime_id": "r-cc",
                "runtime_binding_id": "b-cc",
                "pnl": null,
                "drawdown": null,
                "sharpe_ratio": null,
                "fill_rate": 0.0,
                "rank": 3,
                "ranking_eligible": true,
                "comparison_scope": {
                  "stage": "paper",
                  "period": {
                    "start_at": "2026-11-16T00:00:00Z",
                    "end_exclusive_at": "2026-12-01T12:00:00Z"
                  },
                  "unit": "fraction",
                  "basis": "filled_quantity_over_submitted_quantity",
                  "quantity_unit": "shares"
                },
                "ranking_block_id": "execution-quality",
                "ranking_metric": "fill_rate",
                "ranking_metric_value": 0.0
              }
            ]
          },
          {
            "block_id": "sharpe-leaders",
            "metric": "sharpe_ratio",
            "sort_order": "desc",
            "eligible_item_count": 0,
            "missing_metric_count": 3,
            "missing_metric_runtime_ids": [
              "r-hy",
              "r-qh",
              "r-cc"
            ],
            "items": []
          }
        ]
      }
    }
  },
  "stale": {
    "overview": {
      "data": {
        "summary": {
          "operator_scope": {
            "status": "verified",
            "tenant_id": "tenant-dev",
            "persona_count": 3,
            "runtime_count": 3,
            "verified_runtime_count": 3,
            "excluded_non_trading_runtime_count": 0,
            "reason": null,
            "by_stage": {
              "paper": {
                "persona_count": 3,
                "runtime_count": 3
              }
            }
          },
          "pnl_groups": []
        },
        "runtime_rows": [
          {
            "runtime_id": "r-hy",
            "runtime_binding_id": "b-hy",
            "persona_id": "p-hy",
            "persona_name": "離線衡",
            "deployment_stage": "paper",
            "telemetry_summary": {
              "window": "1h",
              "collected_at": "2026-12-01T12:00:00Z",
              "metrics": {
                "pnl": 843.08,
                "drawdown": 0.004,
                "sharpe_ratio": null,
                "fill_rate": 1.0,
                "avg_slippage_bps": 0,
                "total_trades": 1
              },
              "binding_id": "b-hy",
              "deployment_stage": "paper",
              "last_event_at": "2026-12-01T12:00:00Z",
              "staleness": {
                "is_stale": true,
                "status": "stale",
                "age_seconds": 3600,
                "threshold_seconds": 60
              },
              "positions": [
                {
                  "symbol": "0050.TWSE",
                  "quantity": 50,
                  "currency": "TWD"
                }
              ],
              "pnl_currency": "TWD",
              "pnl_currency_status": "single_currency",
              "pnl_currency_reason": null
            },
            "performance_context": {
              "ledger_fill_count": 1,
              "pnl_currency": "TWD",
              "pnl_period_start_at": "2026-11-16T00:00:00Z",
              "pnl_at": "2026-12-01T12:00:00Z",
              "pnl_definition": "realized_plus_unrealized",
              "fill_rate_details": {
                "status": "known",
                "numerator": 1,
                "denominator": 1,
                "unit": "shares",
                "basis": "filled_quantity_over_submitted_quantity",
                "window": {
                  "start_at": "2026-11-16T00:00:00Z",
                  "end_exclusive_at": "2026-12-01T12:00:00Z"
                }
              },
              "sharpe_ratio_status": null,
              "sharpe_ratio_reason": null,
              "staleness": {
                "is_stale": true,
                "status": "stale",
                "age_seconds": 3600,
                "threshold_seconds": 60
              },
              "pnl_currency_status": "single_currency",
              "pnl_currency_reason": null,
              "metric_reasons": {
                "sharpe_ratio": "not_observed"
              },
              "latest_report_at": "2026-12-01T12:00:00Z",
              "last_fill_at": null,
              "snapshot_at": "2026-12-01T12:00:00Z",
              "source_status": "stale",
              "fill_rate_basis": "filled_quantity_over_submitted_quantity",
              "metric_units": {
                "pnl": "TWD",
                "fill_rate": "fraction",
                "drawdown": "fraction",
                "sharpe_ratio": "ratio",
                "avg_slippage_bps": "bps",
                "total_trades": "fills"
              },
              "metric_periods": {
                "pnl": {
                  "start_at": "2026-11-16T00:00:00Z",
                  "as_of": "2026-12-01T12:00:00Z",
                  "window": "1h"
                },
                "drawdown": {
                  "start_at": "2026-11-16T00:00:00Z",
                  "as_of": "2026-12-01T12:00:00Z",
                  "window": "1h"
                },
                "sharpe_ratio": {
                  "start_at": null,
                  "as_of": null,
                  "window": "1h"
                },
                "fill_rate": {
                  "start_at": null,
                  "as_of": null,
                  "window": "1h"
                },
                "avg_slippage_bps": {
                  "start_at": null,
                  "as_of": null,
                  "window": "1h"
                },
                "total_trades": {
                  "start_at": null,
                  "as_of": null,
                  "window": "1h"
                }
              }
            }
          },
          {
            "runtime_id": "r-qh",
            "runtime_binding_id": "b-qh",
            "persona_id": "p-qh",
            "persona_name": "離線青",
            "deployment_stage": "paper",
            "telemetry_summary": {
              "window": "1h",
              "collected_at": "2026-12-01T12:00:00Z",
              "metrics": {
                "pnl": 124.09,
                "drawdown": 0.012,
                "sharpe_ratio": null,
                "fill_rate": 0.5,
                "avg_slippage_bps": 0,
                "total_trades": 2
              },
              "binding_id": "b-qh",
              "deployment_stage": "paper",
              "last_event_at": "2026-12-01T12:00:00Z",
              "staleness": {
                "is_stale": true,
                "status": "stale",
                "age_seconds": 3600,
                "threshold_seconds": 60
              },
              "positions": [
                {
                  "symbol": "2330.TWSE",
                  "quantity": 100,
                  "currency": "TWD"
                }
              ],
              "pnl_currency": "TWD",
              "pnl_currency_status": "single_currency",
              "pnl_currency_reason": null
            },
            "performance_context": {
              "ledger_fill_count": 2,
              "pnl_currency": "TWD",
              "pnl_period_start_at": "2026-11-16T00:00:00Z",
              "pnl_at": "2026-12-01T12:00:00Z",
              "pnl_definition": "realized_plus_unrealized",
              "fill_rate_details": {
                "status": "known",
                "numerator": 226,
                "denominator": 452,
                "unit": "shares",
                "basis": "filled_quantity_over_submitted_quantity",
                "window": {
                  "start_at": "2026-11-16T00:00:00Z",
                  "end_exclusive_at": "2026-12-01T12:00:00Z"
                }
              },
              "sharpe_ratio_status": null,
              "sharpe_ratio_reason": null,
              "staleness": {
                "is_stale": true,
                "status": "stale",
                "age_seconds": 3600,
                "threshold_seconds": 60
              },
              "pnl_currency_status": "single_currency",
              "pnl_currency_reason": null,
              "metric_reasons": {
                "sharpe_ratio": "not_observed"
              },
              "latest_report_at": "2026-12-01T12:00:00Z",
              "last_fill_at": null,
              "snapshot_at": "2026-12-01T12:00:00Z",
              "source_status": "stale",
              "fill_rate_basis": "filled_quantity_over_submitted_quantity",
              "metric_units": {
                "pnl": "TWD",
                "fill_rate": "fraction",
                "drawdown": "fraction",
                "sharpe_ratio": "ratio",
                "avg_slippage_bps": "bps",
                "total_trades": "fills"
              },
              "metric_periods": {
                "pnl": {
                  "start_at": "2026-11-16T00:00:00Z",
                  "as_of": "2026-12-01T12:00:00Z",
                  "window": "1h"
                },
                "drawdown": {
                  "start_at": "2026-11-16T00:00:00Z",
                  "as_of": "2026-12-01T12:00:00Z",
                  "window": "1h"
                },
                "sharpe_ratio": {
                  "start_at": null,
                  "as_of": null,
                  "window": "1h"
                },
                "fill_rate": {
                  "start_at": null,
                  "as_of": null,
                  "window": "1h"
                },
                "avg_slippage_bps": {
                  "start_at": null,
                  "as_of": null,
                  "window": "1h"
                },
                "total_trades": {
                  "start_at": null,
                  "as_of": null,
                  "window": "1h"
                }
              }
            }
          },
          {
            "runtime_id": "r-cc",
            "runtime_binding_id": "b-cc",
            "persona_id": "p-cc",
            "persona_name": "離線澄",
            "deployment_stage": "paper",
            "telemetry_summary": {
              "window": "1h",
              "collected_at": "2026-12-01T12:00:00Z",
              "metrics": {
                "pnl": null,
                "drawdown": null,
                "sharpe_ratio": null,
                "fill_rate": 0.0,
                "avg_slippage_bps": null,
                "total_trades": 0
              },
              "binding_id": "b-cc",
              "deployment_stage": "paper",
              "last_event_at": "2026-12-01T12:00:00Z",
              "staleness": {
                "is_stale": true,
                "status": "stale",
                "age_seconds": 3600,
                "threshold_seconds": 60
              },
              "pnl_currency": "TWD",
              "pnl_currency_status": "single_currency",
              "pnl_currency_reason": null
            },
            "performance_context": {
              "ledger_fill_count": 0,
              "pnl_currency": "TWD",
              "pnl_period_start_at": null,
              "pnl_at": null,
              "pnl_definition": null,
              "fill_rate_details": {
                "status": "known",
                "numerator": 0,
                "denominator": 452,
                "unit": "shares",
                "basis": "filled_quantity_over_submitted_quantity",
                "window": {
                  "start_at": "2026-11-16T00:00:00Z",
                  "end_exclusive_at": "2026-12-01T12:00:00Z"
                }
              },
              "sharpe_ratio_status": null,
              "sharpe_ratio_reason": null,
              "staleness": {
                "is_stale": true,
                "status": "stale",
                "age_seconds": 3600,
                "threshold_seconds": 60
              },
              "pnl_currency_status": "single_currency",
              "pnl_currency_reason": null,
              "metric_reasons": {
                "pnl": "no_fills",
                "drawdown": "no_fills",
                "sharpe_ratio": "no_fills",
                "avg_slippage_bps": "not_observed"
              },
              "latest_report_at": "2026-12-01T12:00:00Z",
              "last_fill_at": null,
              "snapshot_at": "2026-12-01T12:00:00Z",
              "source_status": "stale",
              "fill_rate_basis": "filled_quantity_over_submitted_quantity",
              "metric_units": {
                "pnl": "TWD",
                "fill_rate": "fraction",
                "drawdown": "fraction",
                "sharpe_ratio": "ratio",
                "avg_slippage_bps": "bps",
                "total_trades": "fills"
              },
              "metric_periods": {
                "pnl": {
                  "start_at": null,
                  "as_of": null,
                  "window": "1h"
                },
                "drawdown": {
                  "start_at": null,
                  "as_of": null,
                  "window": "1h"
                },
                "sharpe_ratio": {
                  "start_at": null,
                  "as_of": null,
                  "window": "1h"
                },
                "fill_rate": {
                  "start_at": null,
                  "as_of": null,
                  "window": "1h"
                },
                "avg_slippage_bps": {
                  "start_at": null,
                  "as_of": null,
                  "window": "1h"
                },
                "total_trades": {
                  "start_at": null,
                  "as_of": null,
                  "window": "1h"
                }
              }
            }
          }
        ]
      }
    },
    "ranking": {
      "data": {
        "id": "management-trading-pulse-rankings",
        "summary": {
          "operator_scope": {
            "status": "verified",
            "tenant_id": "tenant-dev",
            "persona_count": 3,
            "runtime_count": 3,
            "verified_runtime_count": 3,
            "excluded_non_trading_runtime_count": 0,
            "reason": null,
            "by_stage": {
              "paper": {
                "persona_count": 3,
                "runtime_count": 3
              }
            }
          },
          "limit": 20
        },
        "items": [
          {
            "block_id": "pnl-leaders",
            "metric": "pnl",
            "sort_order": "desc",
            "eligible_item_count": 0,
            "missing_metric_count": 3,
            "missing_metric_runtime_ids": [
              "r-hy",
              "r-qh",
              "r-cc"
            ],
            "items": []
          },
          {
            "block_id": "drawdown-control",
            "metric": "drawdown",
            "sort_order": "asc",
            "eligible_item_count": 0,
            "missing_metric_count": 3,
            "missing_metric_runtime_ids": [
              "r-hy",
              "r-qh",
              "r-cc"
            ],
            "items": []
          },
          {
            "block_id": "execution-quality",
            "metric": "fill_rate",
            "sort_order": "desc",
            "eligible_item_count": 0,
            "missing_metric_count": 3,
            "missing_metric_runtime_ids": [
              "r-hy",
              "r-qh",
              "r-cc"
            ],
            "items": []
          },
          {
            "block_id": "sharpe-leaders",
            "metric": "sharpe_ratio",
            "sort_order": "desc",
            "eligible_item_count": 0,
            "missing_metric_count": 3,
            "missing_metric_runtime_ids": [
              "r-hy",
              "r-qh",
              "r-cc"
            ],
            "items": []
          }
        ]
      }
    }
  }
};

const realProducerWitness = (mode = "fresh") => {
  const START = "2026-11-16T00:00:00Z", AT = "2026-12-01T12:00:00Z";
  const isStale = mode === "stale";
  const frState = isStale ? "stale" : "known";
  const rows = [
    {
      persona_id: "p-hy", persona_name: "離線衡", runtime_id: "r-hy", binding_id: "b-hy",
      underlying_symbol: "0050", stage: "paper", ledger_fill_count: 1, pnl: 843.08,
      pnl_currency: "TWD", pnl_period: START, pnl_period_end_at: AT, pnl_definition: "realized_plus_unrealized",
      filled_quantity: 1, requested_quantity: 1, quantity_unit: { "zh-TW": "股", "en-US": "shares" },
      fill_rate_state: frState, fill_rate_window: { start_at: START, end_exclusive_at: AT },
    },
    {
      persona_id: "p-qh", persona_name: "離線青", runtime_id: "r-qh", binding_id: "b-qh",
      underlying_symbol: "2330", stage: "paper", ledger_fill_count: 2, pnl: 124.09,
      pnl_currency: "TWD", pnl_period: START, pnl_period_end_at: AT, pnl_definition: "realized_plus_unrealized",
      filled_quantity: 226, requested_quantity: 452, quantity_unit: "shares",
      fill_rate_state: frState, fill_rate_window: { start_at: START, end_exclusive_at: AT },
    },
    {
      persona_id: "p-cc", persona_name: "離線澄", runtime_id: "r-cc", binding_id: "b-cc",
      underlying_symbol: "2317", stage: "paper", ledger_fill_count: 0, pnl: null,
      pnl_currency: "TWD", pnl_period: null, pnl_period_end_at: null, pnl_definition: null,
      filled_quantity: 0, requested_quantity: 452, quantity_unit: { "zh-TW": "股", "en-US": "shares" },
      fill_rate_state: frState, fill_rate_window: { start_at: START, end_exclusive_at: AT },
    },
  ];
  const pnl_groups = isStale ? [] : [{
    stage: "paper", currency: "TWD", period: START, period_start_at: START, period_end_at: AT, as_of: AT,
    pnl_definition: "realized_plus_unrealized", value: 967.17, covered_persona_count: 2, eligible_persona_count: 3,
  }];
  return {
    tenant_id: "tenant-dev", captured_at: new Date().toISOString(),
    provenance: [{ source: "ledger:/api/v1/telemetry/{runtime}/summary", sha256: "d".repeat(64) }],
    rows, excluded: [{ persona_id: "p-probe", persona_name: "Dev Release Probe", runtime_id: "r-probe" }],
    pnl_groups,
  };
};

test("validateInput accepts optional fill_rate_state, fill_rate_window, pnl_period_end_at, pnl_definition and extended pnl_groups", () => {
  for (const mode of ["fresh", "stale"]) {
    const doc = { ...input(), expected: { ...input().expected, tenant_id: "tenant-dev" }, sources: realProducerWitness(mode) };
    validateInput(doc);
  }
  for (const state of ["stale", "unavailable", "no_orders", "unknown"]) {
    const i = input();
    Object.assign(i.sources.rows[0], {
      fill_rate_state: state,
      fill_rate_window: state === "no_orders" ? null : "1h",
      pnl_period: "2026-11-16T00:00:00Z",
      pnl_period_end_at: "2026-12-01T12:00:00Z",
      pnl_definition: "realized_plus_unrealized",
    });
    validateInput(i);
  }
  for (const [label, mutate] of [
    ["invalid fill_rate_state", (i) => { i.sources.rows[0].fill_rate_state = "bogus"; }],
    ["known state with zero denominator", (i) => { i.sources.rows[0].fill_rate_state = "known"; i.sources.rows[0].requested_quantity = 0; }],
    ["known state with null numerator", (i) => { i.sources.rows[0].fill_rate_state = "known"; i.sources.rows[0].filled_quantity = null; }],
    ["empty fill_rate_window object", (i) => { i.sources.rows[0].fill_rate_window = {}; }],
    ["unknown fill_rate_window key", (i) => { i.sources.rows[0].fill_rate_window = { foo: "bar" }; }],
    ["fill_rate_window end before start", (i) => { i.sources.rows[0].fill_rate_window = { start_at: "2026-12-01T12:00:00Z", end_exclusive_at: "2026-11-16T00:00:00Z" }; }],
    ["pnl_period_end_at before pnl_period", (i) => { i.sources.rows[0].pnl_period = "2026-12-01T12:00:00Z"; i.sources.rows[0].pnl_period_end_at = "2026-11-16T00:00:00Z"; }],
    ["placeholder currency UNKNOWN", (i) => { i.sources.rows[0].pnl_currency = "UNKNOWN"; }],
    ["placeholder currency MIXED", (i) => { i.sources.rows[0].pnl_currency = "MIXED"; }],
    ["non-ISO symbol currency", (i) => { i.sources.rows[0].pnl_currency = "$"; }],
    ["extended group missing pnl_definition", (i) => {
      Object.assign(i.sources.rows[0], { pnl: 10, pnl_period: "2026-11-16T00:00:00Z", pnl_period_end_at: "2026-12-01T12:00:00Z", pnl_definition: "realized_plus_unrealized" });
      i.sources.pnl_groups = [{ stage: "paper", currency: "TWD", period: "2026-11-16T00:00:00Z", period_end_at: "2026-12-01T12:00:00Z", value: 10, covered_persona_count: 1, eligible_persona_count: 1 }];
    }],
    ["extended group conflicting period and period_start_at", (i) => {
      Object.assign(i.sources.rows[0], { pnl: 10, pnl_period: "2026-11-16T00:00:00Z", pnl_period_end_at: "2026-12-01T12:00:00Z", pnl_definition: "realized_plus_unrealized" });
      i.sources.pnl_groups = [{ stage: "paper", currency: "TWD", period: "2026-11-16T00:00:00Z", period_start_at: "2026-11-17T00:00:00Z", period_end_at: "2026-12-01T12:00:00Z", pnl_definition: "realized_plus_unrealized", value: 10, covered_persona_count: 1, eligible_persona_count: 1 }];
    }],
    ["extended group wrong stage denominator", (i) => {
      const w = realProducerWitness("fresh");
      w.pnl_groups[0].eligible_persona_count = 2;
      i.expected.tenant_id = "tenant-dev"; i.sources = w;
    }],
  ]) {
    const i = input(); mutate(i);
    assert.throws(() => validateInput(i), `expected validateInput to reject: ${label}`);
  }
});

test("all four non-known fill_rate_states require state-specific message in both locales and reject current percents or old ratios", () => {
  const messages = {
    stale: { "zh-TW": "上次資料已過期（無法確認當期成交率）", "en-US": "Last data is stale (current fill rate unavailable)" },
    unavailable: { "zh-TW": "資料暫時無法取得（無法計算成交率）", "en-US": "Data temporarily unavailable (fill rate cannot be calculated)" },
    no_orders: { "zh-TW": "尚未有委託（尚無可計算的成交率）", "en-US": "No orders submitted yet (fill rate not available)" },
    unknown: { "zh-TW": "尚無可計算的成交率", "en-US": "Fill rate not available yet" },
  };
  for (const state of ["stale", "unavailable", "no_orders", "unknown"]) {
    // Witness may still hold historical numerator/denominator (e.g. 0/452 on stale Dec 1 telemetry).
    const s = { ...source, underlying_symbol: "2317", filled_quantity: 0, requested_quantity: 452,
      quantity_unit: { "zh-TW": "股", "en-US": "shares" }, fill_rate_state: state };
    for (const locale of ["zh-TW", "en-US"]) {
      const okRow = row(); okRow.text = locale === "zh-TW" ? "離線甲 2317 模擬" : "離線甲 2317 Paper";
      okRow.fields[2].value = messages[state][locale];
      assert.deepEqual(assessRow(s, okRow, locale), [], `${state}/${locale} should accept exact message`);
      assert.ok(matchesFillRateStateMessage(messages[state][locale], state, locale));
      // Reject wrong locale's message
      const otherLocale = locale === "zh-TW" ? "en-US" : "zh-TW";
      okRow.fields[2].value = messages[state][otherLocale];
      assert.ok(assessRow(s, okRow, locale).includes(`fill_rate_${state}`), `${state}/${locale} must reject ${otherLocale} message`);
      // Reject every other state's message
      for (const otherState of Object.keys(messages)) {
        if (otherState === state) continue;
        okRow.fields[2].value = messages[otherState][locale];
        assert.ok(assessRow(s, okRow, locale).includes(`fill_rate_${state}`), `${state}/${locale} must reject ${otherState} message`);
      }
      // Reject stale/unavailable/no_orders/unknown data printed as current percent or old ratio
      for (const printedAsCurrent of [
        "0%（區間意向 452 股、成交 0 股）",
        "0% (Period intent 452 shares, filled 0 shares)",
        `${messages[state][locale]} 0%`,
        `${messages[state][locale]} 0/452 股`,
        "100%（區間意向 1 股、成交 1 股）",
      ]) {
        okRow.fields[2].value = printedAsCurrent;
        const fails = assessRow(s, okRow, locale);
        assert.ok(fails.includes("fill_rate_unexpected_current_percent"), `${state}/${locale} must reject current printout: ${printedAsCurrent}`);
        assert.ok(fails.includes(`fill_rate_${state}`), `${state}/${locale} must fail state check on: ${printedAsCurrent}`);
      }
      // Reject contradictory combined state messages in both locales (including stale + unavailable + no_orders)
      const contradictory = locale === "zh-TW" ? [
        "上次資料已過期 資料暫時無法取得 尚未有委託",
        "上次資料已過期 資料暫時無法取得",
        "上次資料已過期 尚未有委託",
        "上次資料已過期 尚無可計算的成交率",
        "資料暫時無法取得 尚未有委託",
        "資料暫時無法取得 尚無可計算的成交率",
        "尚未有委託 成交率未知",
        "上次資料已過期 No orders submitted yet",
      ] : [
        "Last data is stale. No orders submitted yet. Data temporarily unavailable.",
        "Last data is stale. Data temporarily unavailable.",
        "Last data is stale. Data is unavailable.",
        "Last data is stale. Source unavailable.",
        "Last data is stale. No orders submitted yet.",
        "Last data is stale. Fill rate not available yet.",
        "Data temporarily unavailable. No orders submitted yet.",
        "Data temporarily unavailable. Fill rate not available yet.",
        "No orders submitted yet. Data unavailable.",
        "No orders submitted yet. Fill rate unknown.",
        "Last data is stale 尚未有委託",
      ];
      for (const combined of contradictory) {
        okRow.fields[2].value = combined;
        assert.equal(matchesFillRateStateMessage(combined, state, locale), false, `${state}/${locale} must reject contradictory text: ${combined}`);
        assert.ok(assessRow(s, okRow, locale).includes(`fill_rate_${state}`), `${state}/${locale} assessRow must reject contradictory text: ${combined}`);
      }
    }
  }
});

test("known fill_rate verifies 0% with positive denominator, positive ratios, bound numerator/denominator, units and period in both locales", () => {
  const START = "2026-11-16T00:00:00Z", END = "2026-12-01T12:00:00Z";
  for (const [filled, requested, pct] of [[0, 452, "0%"], [226, 452, "50%"], [1, 1, "100%"], [2, 3, "66.67%"]]) {
    const s = { ...source, underlying_symbol: "2317", filled_quantity: filled, requested_quantity: requested,
      quantity_unit: "shares", fill_rate_state: "known", fill_rate_window: { start_at: START, end_exclusive_at: END } };
    for (const locale of ["zh-TW", "en-US"]) {
      const startVis = new Date(START).toLocaleString(locale, { timeZone: "UTC" });
      const endVis = new Date(END).toLocaleString(locale, { timeZone: "UTC" });
      const r = row(); r.text = locale === "zh-TW" ? "離線甲 2317 模擬" : "離線甲 2317 Paper";
      r.fields[2].value = locale === "zh-TW"
        ? `${pct}（區間意向 ${requested} 股、成交 ${filled} 股）\n計算期間：${startVis} 至 ${endVis}`
        : `${pct} (Period intent ${requested} shares, filled ${filled} shares)\nPeriod: ${startVis} to ${endVis}`;
      assert.deepEqual(assessRow(s, r, locale, { timeZone: "UTC" }), [], `${filled}/${requested} in ${locale}`);
    }
  }
  // Bound numerator/denominator: reject swapped 1/4 vs 4/1 in labelled and slash forms
  const sRatio = { ...source, filled_quantity: 1, requested_quantity: 4, quantity_unit: { "zh-TW": "股", "en-US": "shares" }, fill_rate_state: "known" };
  for (const [locale, badBasis] of [
    ["zh-TW", "25%（區間意向 1 股、成交 4 股）"],
    ["zh-TW", "25% · 4/1 股"],
    ["en-US", "25% (Period intent 1 shares, filled 4 shares)"],
    ["en-US", "25% · 4/1 shares"],
    // Mixed units & raw technical codes
    ["zh-TW", "25%（區間意向 4 股、成交 1 shares）"],
    ["zh-TW", "25%（區間意向 4 張、成交 1 股）"],
    ["zh-TW", "25%（區間意向 4 SHARES、成交 1 SHARES）"],
    ["en-US", "25% (Period intent 4 shares, filled 1 股)"],
    ["en-US", "25% (Period intent 4 shares, filled 1 lots)"],
    ["en-US", "25% (Period intent 4 SHARES, filled 1 SHARES)"],
    ["en-US", "25% (Period intent 4 shares, filled 1 shares) absolute_order_quantity"],
  ]) {
    const r = row(); r.fields[2].value = badBasis;
    assert.ok(assessRow(sRatio, r, locale).includes("fill_rate_basis_unit"), `must reject ${locale}: ${badBasis}`);
  }
  // Wrong percentage even with right basis or right number elsewhere in timestamp
  const rWrongPct = row();
  rWrongPct.fields[2].value = "0%（區間意向 4 股、成交 1 股）\n計算期間：2026/11/25 上午12:00:00 至 2026/12/01";
  assert.ok(assessRow(sRatio, rWrongPct, "zh-TW").includes("fill_rate_percent"));
  // Observed fill_rate_window rejects wrong/swapped/unverified period
  const sWin = { ...sRatio, fill_rate_window: { start_at: START, end_exclusive_at: END } };
  const sVis = new Date(START).toLocaleString("zh-TW", { timeZone: "UTC" });
  const eVis = new Date(END).toLocaleString("zh-TW", { timeZone: "UTC" });
  const badVis = new Date("2026-11-17T00:00:00Z").toLocaleString("zh-TW", { timeZone: "UTC" });
  for (const badPeriod of [
    "25%（區間意向 4 股、成交 1 股）\n計算期間未由來源標示",
    `25%（區間意向 4 股、成交 1 股）\n計算期間：${badVis} 至 ${eVis}`,
    `25%（區間意向 4 股、成交 1 股）\n計算期間：${eVis} 至 ${sVis}`,
  ]) {
    const r = row(); r.fields[2].value = badPeriod;
    assert.ok(assessRow(sWin, r, "zh-TW", { timeZone: "UTC" }).includes("fill_rate_period"), `must reject period: ${badPeriod}`);
  }
  // String window label also supported
  const sStrWin = { ...sRatio, fill_rate_window: "1h" };
  const rStr = row(); rStr.fields[2].value = "25%（區間意向 4 股、成交 1 股）\n統計區間：1h";
  assert.deepEqual(assessRow(sStrWin, rStr, "zh-TW"), []);
  rStr.fields[2].value = "25%（區間意向 4 股、成交 1 股）\n統計區間：24h";
  assert.ok(assessRow(sStrWin, rStr, "zh-TW").includes("fill_rate_period"));
  assert.ok(isIsoCurrency("TWD") && !isIsoCurrency("UNKNOWN") && !isIsoCurrency("MIXED") && !isIsoCurrency("$"));
  assert.ok(hasPercent("66.67% · 2/3", 200 / 3) && !hasPercent("66.67", 200 / 3));
  assert.ok(matchFillRateBasis("25% (Period intent 4 shares, filled 1 shares)", 1, 4, "shares", "en-US"));
  assert.ok(pnlDefinitionMatches("已實現＋未實現合計損益", "realized_plus_unrealized", "zh-TW"));
  assert.ok(pnlDefinitionMatches("按市價估值的帳本損益", "fill_cash_ledger_mark_to_market", "zh-TW"));
  assert.ok(pnlDefinitionMatches("Mark-to-market ledger P&L", "fill_cash_ledger_mark_to_market", "en-US"));
  assert.ok(!pnlDefinitionMatches("損益定義未由來源證實", "fill_cash_ledger_mark_to_market", "zh-TW"));
  assert.ok(!pnlDefinitionMatches("P&L definition not verified by source", "fill_cash_ledger_mark_to_market", "en-US"));
});

test("real ManagementService producer fixtures accept fresh comparable and stale Dec 1 shapes and reject fake zero, false subtotals and stale groups", () => {
  const freshSources = realProducerWitness("fresh");
  const staleSources = realProducerWitness("stale");
  assert.deepEqual(assessWire(freshSources, realProducerFixtures.fresh.overview, realProducerFixtures.fresh.ranking), []);
  assert.deepEqual(assessWire(staleSources, realProducerFixtures.stale.overview, realProducerFixtures.stale.ranking), []);

  // Negative mutations against real fresh ManagementService producer shape
  const freshMut = () => ({
    sources: realProducerWitness("fresh"),
    overview: structuredClone(realProducerFixtures.fresh.overview),
    ranking: structuredClone(realProducerFixtures.fresh.ranking),
  });
  for (const [name, mutate, code] of [
    ["fake zero PnL on zero-fill row", (f) => { f.overview.data.runtime_rows[2].telemetry_summary.metrics.pnl = 0; }, "row[2]:ledger_values"],
    ["placeholder currency UNKNOWN on wire", (f) => { f.overview.data.runtime_rows[0].performance_context.pnl_currency = "UNKNOWN"; }, "row[0]:pnl_scope"],
    ["mixed currency status on wire", (f) => { f.overview.data.runtime_rows[0].performance_context.pnl_currency_status = "mixed"; }, "row[0]:pnl_scope"],
    ["wrong pnl_at vs witness pnl_period_end_at", (f) => { f.overview.data.runtime_rows[0].performance_context.pnl_at = "2026-12-01T11:59:00Z"; }, "row[0]:pnl_scope"],
    ["wrong pnl_definition on wire row", (f) => { f.overview.data.runtime_rows[0].performance_context.pnl_definition = "realized_only"; }, "row[0]:pnl_scope"],
    ["wrong fill_rate_window on wire row", (f) => { f.overview.data.runtime_rows[0].performance_context.fill_rate_details.window.start_at = "2026-11-17T00:00:00Z"; }, "row[0]:fill_rate_wire"],
    ["false subtotal wrong period_end_at", (f) => { f.overview.data.summary.pnl_groups[0].period_end_at = "2026-12-01T11:00:00Z"; }, "unverified_comparable_subtotal"],
    ["false subtotal wrong pnl_definition", (f) => { f.overview.data.summary.pnl_groups[0].pnl_definition = "realized_only"; }, "unverified_comparable_subtotal"],
    ["false subtotal wrong eligible stage denominator", (f) => { f.overview.data.summary.pnl_groups[0].eligible_persona_count = 2; }, "group[0]:wire_scope_sum"],
    ["stale row backing comparable pnl_group", (f) => { f.overview.data.runtime_rows[0].performance_context.source_status = "stale"; }, "group[0]:wire_stale_or_unbacked"],
    ["fake zero fill_rate on no_orders row", (f) => {
      f.sources.rows[2].fill_rate_state = "no_orders";
      f.overview.data.runtime_rows[2].performance_context.fill_rate_details = { status: "unknown", reason: "no_submitted_orders", numerator: 0, denominator: 0, unit: "shares" };
      f.overview.data.runtime_rows[2].telemetry_summary.metrics.fill_rate = 0;
    }, "row[2]:fill_rate_wire"],
  ]) {
    const f = freshMut(); mutate(f);
    assert.ok(assessWire(f.sources, f.overview, f.ranking).includes(code), `fresh producer wire must reject ${name}`);
  }

  // Negative mutations against real stale ManagementService producer shape
  const staleMut = () => ({
    sources: realProducerWitness("stale"),
    overview: structuredClone(realProducerFixtures.stale.overview),
    ranking: structuredClone(realProducerFixtures.stale.ranking),
  });
  // Stale group emitted in summary.pnl_groups must fail closed
  const withStaleGroup = staleMut();
  withStaleGroup.overview.data.summary.pnl_groups = structuredClone(realProducerFixtures.fresh.overview.data.summary.pnl_groups);
  assert.ok(assessWire(withStaleGroup.sources, withStaleGroup.overview, withStaleGroup.ranking).includes("unverified_comparable_subtotal"));
  // Stale row leaked into execution-quality ranking block must fail closed
  const withStaleRank = staleMut();
  withStaleRank.ranking.data.items[2].items = [structuredClone(realProducerFixtures.fresh.ranking.data.items[2].items[0])];
  withStaleRank.ranking.data.items[2].eligible_item_count = 1;
  withStaleRank.ranking.data.items[2].missing_metric_count = 2;
  withStaleRank.ranking.data.items[2].missing_metric_runtime_ids = ["r-qh", "r-cc"];
  assert.ok(assessWire(withStaleRank.sources, withStaleRank.overview, withStaleRank.ranking).includes("rankings_unverified_scope"));
  // Stale witness row whose wire claims available must fail fill_rate_wire
  const staleClaimingFresh = staleMut();
  staleClaimingFresh.overview.data.runtime_rows[0].performance_context.source_status = "available";
  assert.ok(assessWire(staleClaimingFresh.sources, staleClaimingFresh.overview, staleClaimingFresh.ranking).includes("row[0]:fill_rate_wire"));
});

test("real Chromium snapshotPage compares localized safeDateTime dates for extended pnl_groups and rejects stale groups/fake zero/wrong dates", { timeout: 30_000 }, async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const START = "2026-11-16T00:00:00Z", AT = "2026-12-01T12:00:00Z";
    for (const locale of ["zh-TW", "en-US"]) {
      const ctx = await browser.newContext({ locale, viewport: { width: 1440, height: 1000 } });
      const page = await ctx.newPage();
      const s = realProducerWitness("fresh");
      await page.setContent(`
        <main><section>
          <h1>${locale === "zh-TW" ? "交易脈動" : "Trading Pulse"}</h1>
          <p>${locale === "zh-TW" ? "參與營運 Persona：3 人 · 模擬交易 3 人" : "Operational Personas: 3 · Paper: 3"}</p>
          <div id="pnl-card">
            <div><h2>${locale === "zh-TW" ? "可比較損益小計與涵蓋人數" : "Comparable P&L Subtotals & Coverage"}</h2></div>
            <div role="group" id="group-0">
              <span>${locale === "zh-TW" ? "模擬交易" : "Paper"}</span> <span>TWD</span>
              <span id="def">${locale === "zh-TW" ? "已實現＋未實現合計損益" : "Combined realized & unrealized P&L"}</span>
              <div id="val">TWD 967.17</div>
              <div id="cov">${locale === "zh-TW" ? "涵蓋 2 / 3 位 Persona" : "Coverage: 2 / 3 Personas"}</div>
              <div id="range"></div>
              <div id="asof"></div>
            </div>
          </div>
          <table><thead><tr><th>Persona</th><th>${locale === "zh-TW" ? "帳本成交筆數" : "Ledger Fills"}</th><th>${locale === "zh-TW" ? "區間成交率" : "Period Fill Rate"}</th><th>${locale === "zh-TW" ? "區間損益" : "Period P&L"}</th></tr></thead>
          <tbody>
            <tr><td><a href="/management/personas/p-hy">離線衡</a> 0050 ${locale === "zh-TW" ? "模擬交易" : "Paper"}</td><td>${locale === "zh-TW" ? "1 筆成交" : "1 fill"}</td><td id="fr-hy"></td><td id="pnl-hy"></td></tr>
            <tr><td><a href="/management/personas/p-qh">離線青</a> 2330 ${locale === "zh-TW" ? "模擬交易" : "Paper"}</td><td>${locale === "zh-TW" ? "2 筆成交" : "2 fills"}</td><td id="fr-qh"></td><td id="pnl-qh"></td></tr>
            <tr><td><a href="/management/personas/p-cc">離線澄</a> 2317 ${locale === "zh-TW" ? "模擬交易" : "Paper"}</td><td>${locale === "zh-TW" ? "0 筆成交" : "0 fills"}</td><td id="fr-cc"></td><td>${locale === "zh-TW" ? "尚無成交損益（帳本幣別 TWD）" : "No fill P&L yet (ledger currency TWD)"}</td></tr>
          </tbody></table>
          <details><summary>${locale === "zh-TW" ? "資料診斷" : "Data Diagnostics"}</summary><div>r-hy r-qh r-cc</div></details>
        </section></main>
        <script>
          const s = new Date("${START}").toLocaleString();
          const e = new Date("${AT}").toLocaleString();
          const zh = ${JSON.stringify(locale === "zh-TW")};
          const rangeText = zh ? "計算期間：" + s + " 至 " + e : "Period: " + s + " to " + e;
          document.getElementById("range").textContent = rangeText;
          document.getElementById("asof").textContent = zh ? "取樣截至：" + e : "As of: " + e;
          document.getElementById("fr-hy").innerText = (zh ? "100%（區間意向 1 股、成交 1 股）" : "100% (Period intent 1 shares, filled 1 shares)") + "\\n" + rangeText;
          document.getElementById("fr-qh").innerText = (zh ? "50%（區間意向 452 股、成交 226 股）" : "50% (Period intent 452 shares, filled 226 shares)") + "\\n" + rangeText;
          document.getElementById("fr-cc").innerText = (zh ? "0%（區間意向 452 股、成交 0 股）" : "0% (Period intent 452 shares, filled 0 shares)") + "\\n" + rangeText;
          document.getElementById("pnl-hy").innerText = "TWD 843.08\\n" + rangeText;
          document.getElementById("pnl-qh").innerText = "TWD 124.09\\n" + rangeText;
        </script>
      `);
      const snap = await snapshotPage(page, s);
      assert.ok(snap.formattedDates[START] && snap.formattedDates[AT]);
      const groupCard = snap.groups.find((g) => g.includes("TWD 967.17"));
      assert.ok(groupCard, "group card captured in snapshot.groups");
      assert.ok(hasVisibleDate(groupCard, START, { locale, timeZone: snap.timeZone, formattedDates: snap.formattedDates }));
      assert.ok(hasVisibleDateRange(groupCard, START, AT, { locale, timeZone: snap.timeZone, formattedDates: snap.formattedDates }));
      // Raw ISO tokens are NOT in the DOM — only browser-localized safeDateTime dates!
      assert.ok(!snap.text.includes(START) && !snap.text.includes(AT));
      assert.deepEqual(assessOverview(s, snap, locale), [], `fresh localized DOM must pass in ${locale}`);

      // Shifted end date (+1 minute) must fail group scope
      await page.locator("#range").evaluate((el, zh) => {
        const s = new Date("2026-11-16T00:00:00Z").toLocaleString();
        const bad = new Date("2026-12-01T12:01:00Z").toLocaleString();
        el.textContent = zh ? `計算期間：${s} 至 ${bad}` : `Period: ${s} to ${bad}`;
      }, locale === "zh-TW");
      await page.locator("#asof").evaluate((el) => { el.textContent = ""; });
      assert.ok(assessOverview(s, await snapshotPage(page, s), locale).includes("group[0]:scope_value_coverage"));

      // Stale witness (pnl_groups: []) must reject stale group card or unwrapped fake zero TWD 0.00 (Flat)
      const stale = realProducerWitness("stale");
      assert.ok(assessOverview(stale, await snapshotPage(page, stale), locale).includes("unverified_comparable_subtotal"));
      await page.locator("#group-0").evaluate((el, zh) => {
        el.outerHTML = zh ? "<p>TWD 0.00（持平）</p>" : "<p>TWD 0.00 (Flat)</p>";
      }, locale === "zh-TW");
      const fakeZeroSnap = await snapshotPage(page, stale);
      assert.equal(fakeZeroSnap.subtotals.length, 1);
      assert.ok(assessOverview(stale, fakeZeroSnap, locale).includes("unverified_comparable_subtotal"));
      await ctx.close();
    }
  } finally { await browser.close(); }
});

test("reconcileWireReads retries ONLY on demonstrated source updates and stops immediately on unchanged broken read models", async () => {
  const s = realProducerWitness("fresh");
  const okOv = () => structuredClone(realProducerFixtures.fresh.overview);
  const okRk = () => structuredClone(realProducerFixtures.fresh.ranking);

  // 1. Passing on attempt 1 makes zero extra reads
  let reads = 0;
  const pass1 = await reconcileWireReads({
    sources: s, initialOverview: okOv(), initialRankings: okRk(),
    readOverview: async () => { reads++; return okOv(); },
    readRankings: async () => { reads++; return okRk(); },
  });
  assert.deepEqual(pass1.failures, []);
  assert.equal(pass1.attempts, 1);
  assert.equal(pass1.reconciled, false);
  assert.equal(reads, 0);

  // 2. Unchanged broken read model stops immediately on attempt 2 (never calls attempt 3),
  //    even when volatile meta.snapshot_at, performance_context.snapshot_at, and staleness.age_seconds advance!
  let unchangedCalls = 0;
  const brokenOv = (tick) => {
    const ov = okOv();
    ov.data.runtime_rows[0].telemetry_summary.metrics.pnl = -999; // real defect
    ov.meta = { snapshot_at: `2026-12-01T12:00:0${tick}Z` };
    ov.data.runtime_rows[0].performance_context.snapshot_at = `2026-12-01T12:00:0${tick}Z`;
    ov.data.runtime_rows[0].performance_context.staleness.age_seconds = 5 + tick;
    return ov;
  };
  assert.equal(wireSourceStamp(brokenOv(1)), wireSourceStamp(brokenOv(2)));
  assert.equal(hasSourceProgression(brokenOv(1), brokenOv(2)), false);
  const stopped = await reconcileWireReads({
    sources: s, initialOverview: brokenOv(1), initialRankings: okRk(),
    readOverview: async () => { unchangedCalls++; return brokenOv(unchangedCalls + 1); },
    readRankings: async () => okRk(),
    maxAttempts: 3,
  });
  assert.equal(stopped.stopped_reason, "source_unchanged");
  assert.equal(stopped.attempts, 2);
  assert.equal(stopped.source_updates, 0);
  assert.equal(unchangedCalls, 1); // stopped immediately after detecting unchanged source!
  assert.ok(stopped.failures.includes("row[0]:ledger_values"));

  // 2b. Derived ranking-only corruption restored on re-read with unchanged overview/source timestamps
  //     MUST preserve initial ranking failures and stop as source_unchanged (never retry away invalid rankings).
  const badRank = okRk();
  badRank.data.items[0].items[0].ranking_metric_value = -999;
  badRank.data.items[0].items[0].pnl = -999;
  let rankOnlyReads = 0;
  const rankOnly = await reconcileWireReads({
    sources: s, initialOverview: okOv(), initialRankings: badRank,
    readOverview: async () => { rankOnlyReads++; return okOv(); },
    readRankings: async () => okRk(),
    maxAttempts: 3,
  });
  assert.equal(rankOnly.stopped_reason, "source_unchanged");
  assert.equal(rankOnly.attempts, 2);
  assert.equal(rankOnly.reconciled, false);
  assert.equal(rankOnly.source_updates, 0);
  assert.equal(rankOnlyReads, 1);
  assert.ok(rankOnly.failures.includes("rankings_name_or_value"));
  assert.ok(rankOnly.failures.includes("rankings_invalid_order"));

  // 2c. Derived subtotal (pnl_groups)-only corruption restored on re-read with unchanged underlying source
  //     MUST preserve initial subtotal failure and stop as source_unchanged.
  const badSubtotalOv = okOv();
  badSubtotalOv.data.summary.pnl_groups[0].value = 0;
  assert.equal(wireSourceStamp(badSubtotalOv), wireSourceStamp(okOv()));
  assert.equal(hasSourceProgression(badSubtotalOv, okOv()), false);
  let subtotalOnlyReads = 0;
  const subtotalOnly = await reconcileWireReads({
    sources: s, initialOverview: badSubtotalOv, initialRankings: okRk(),
    readOverview: async () => { subtotalOnlyReads++; return okOv(); },
    readRankings: async () => okRk(),
    maxAttempts: 3,
  });
  assert.equal(subtotalOnly.stopped_reason, "source_unchanged");
  assert.equal(subtotalOnly.attempts, 2);
  assert.equal(subtotalOnly.reconciled, false);
  assert.equal(subtotalOnly.source_updates, 0);
  assert.equal(subtotalOnlyReads, 1);
  assert.ok(subtotalOnly.failures.includes("group[0]:wire_scope_sum"));

  // 2d. Uncorroborated metric-only flip without source timestamp progression or timestamp regression
  //     MUST stop as source_unchanged and preserve initial failure.
  assert.equal(hasSourceProgression(brokenOv(1), okOv()), false);
  const metricFlipOnly = await reconcileWireReads({
    sources: s, initialOverview: brokenOv(1), initialRankings: okRk(),
    readOverview: async () => okOv(),
    readRankings: async () => okRk(),
    maxAttempts: 3,
  });
  assert.equal(metricFlipOnly.stopped_reason, "source_unchanged");
  assert.equal(metricFlipOnly.reconciled, false);
  assert.equal(metricFlipOnly.source_updates, 0);
  assert.ok(metricFlipOnly.failures.includes("row[0]:ledger_values"));

  const regressedOv = okOv();
  regressedOv.data.runtime_rows[0].performance_context.latest_report_at = "2026-12-01T11:59:45Z";
  assert.equal(hasSourceProgression(okOv(), regressedOv), false);
  const regressed = await reconcileWireReads({
    sources: s, initialOverview: brokenOv(1), initialRankings: okRk(),
    readOverview: async () => regressedOv,
    readRankings: async () => okRk(),
    maxAttempts: 3,
  });
  assert.equal(regressed.stopped_reason, "source_unchanged");
  assert.equal(regressed.reconciled, false);
  assert.equal(regressed.source_updates, 0);
  assert.ok(regressed.failures.includes("row[0]:ledger_values"));

  // 3. Demonstrated source update (initial overview lagged before heartbeat, attempt 2 moved to current source) reconciles!
  const laggingOv = okOv();
  laggingOv.data.runtime_rows[0].telemetry_summary.metrics.pnl = 800;
  laggingOv.data.runtime_rows[0].performance_context.latest_report_at = "2026-12-01T11:59:45Z";
  laggingOv.data.runtime_rows[0].performance_context.pnl_at = "2026-12-01T11:59:45Z";
  assert.equal(hasSourceProgression(laggingOv, okOv()), true);
  // Null-to-ISO timestamp population (e.g., first fill arriving) also demonstrates source progression
  const fillPopulatedOv = okOv();
  fillPopulatedOv.data.runtime_rows[0].performance_context.last_fill_at = "2026-12-01T12:00:05Z";
  assert.equal(hasSourceProgression(okOv(), fillPopulatedOv), true);
  let moveCalls = 0;
  const reconciled = await reconcileWireReads({
    sources: s, initialOverview: laggingOv, initialRankings: okRk(),
    readOverview: async () => { moveCalls++; return okOv(); },
    readRankings: async () => okRk(),
    maxAttempts: 3,
  });
  assert.deepEqual(reconciled.failures, []);
  assert.equal(reconciled.reconciled, true);
  assert.equal(reconciled.attempts, 2);
  assert.equal(reconciled.source_updates, 1);
  assert.equal(moveCalls, 1);

  // 4. Continuously changing but still mismatched source hits bounded cap (3 attempts) and fails
  let capCalls = 0;
  const capped = await reconcileWireReads({
    sources: s,
    readOverview: async () => {
      capCalls++;
      const ov = okOv();
      ov.data.runtime_rows[0].telemetry_summary.metrics.pnl = 800 + capCalls;
      ov.data.runtime_rows[0].performance_context.latest_report_at = `2026-12-01T12:00:0${capCalls}Z`;
      return ov;
    },
    readRankings: async () => okRk(),
    maxAttempts: 3,
  });
  assert.equal(capped.stopped_reason, "attempt_cap_reached");
  assert.equal(capped.attempts, 3);
  assert.equal(capped.source_updates, 2);
  assert.equal(capCalls, 3);
  assert.ok(capped.failures.includes("row[0]:ledger_values"));
});

async function runPulseFixture({ injectFailures = false, ledger } = {}) {
  const FE_URL = "https://app.dev.mvl-cap.tw", BFF_URL = "https://api.dev.mvl-cap.tw";
  const fe = "a".repeat(40), bff = "b".repeat(40);
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), "pulse-dec1-e2e-"));
  const browser = await chromium.launch({ headless: true });
  const credentials = { client_id: "offline-viewer", client_secret: "offline-viewer-secret" };
  const manifest = { frontendSha: fe, bffCommit: bff, pairId: "offline-pair", deploymentState: "accepted",
    buildMode: { VITE_BFF_MODE: "live", VITE_BFF_FALLBACK: "strict", VITE_BFF_REAL_WRITES: "false" } };
  const version = { source_commit_sha: bff, config_posture: { auth_mode: "strict", auth_stub: false } };
  const witness = ledger?.sources ?? realProducerWitness("stale");
  const product = ledger ?? realProducerFixtures.stale;
  const refusal2317 = {
    journey_id: "tj-2317-refusal", event_id: "ev-2317-refusal", persona_id: "p-cc", persona_name: "離線澄",
    tenant_id: "tenant-dev", environment: "paper", symbol: "2317.TWSE", reason_code: "insufficient_cash",
    reason_text: { "zh-TW": "資金不足", "en-US": "Not enough cash" },
    required: 100034.35, available: 100000, requested_quantity: 452, submitted_to_broker: false,
    occurred_at: "2026-11-19T23:46:17Z",
  };
  const html = `<html><head><style>@media (max-width: 1023px) { nav { display: none; } }</style></head>
    <body><header>Private session</header><nav><a href="/management/trading-pulse">交易脈動 Trading Pulse</a></nav>
    <main><h1>Persona Fleet</h1><input id="dev-account"><input id="dev-password"><button>Sign in</button></main>
    <script>
      const api = '${BFF_URL}';
      const isEn = () => localStorage.getItem('pantheon.locale') === 'en-US';
      async function renderPulse() {
        history.pushState({}, '', '/management/trading-pulse');
        const response = await fetch(api + '/bff/management/trading-pulse');
        const en = isEn();
        const s = new Date('2026-11-16T00:00:00Z').toLocaleString();
        const e = new Date('2026-12-01T12:00:00Z').toLocaleString();
        const range = en ? 'Period: ' + s + ' to ' + e : '計算期間：' + s + ' 至 ' + e;
        const staleMsg = en ? 'Last data is stale (current fill rate unavailable)' : '上次資料已過期（無法確認當期成交率）';
        const stg = en ? 'Paper' : '模擬交易';
        document.querySelector('main').innerHTML =
          '<section><h1>' + (en ? 'Trading Pulse' : '交易脈動') + '</h1>' +
          '<p>' + (en ? 'Operational Personas: 3 · Paper: 3' : '參與營運 Persona：3 人 · 模擬交易 3 人') + '</p>' +
          '<div><div><h2>' + (en ? 'Comparable P&L Subtotals & Coverage' : '可比較損益小計與涵蓋人數') + '</h2></div><p>' +
            (en ? 'No comparable subtotal.' : '尚無可比較損益小計。') + '</p></div>' +
          '<table><thead><tr><th>Persona</th><th>' + (en ? 'Ledger Fills' : '帳本成交筆數') + '</th><th>' + (en ? 'Period Fill Rate' : '區間成交率') + '</th><th>' + (en ? 'Period P&L' : '區間損益') + '</th></tr></thead>' +
          '<tbody>' +
          '<tr><td><a id="persona-entry" href="/management/personas/p-hy">離線衡</a> 0050 ' + stg + '</td><td>' + (en ? '1 fill' : '1 筆成交') + '</td><td>' + staleMsg + '</td><td>TWD 843.08\\n' + range + '</td></tr>' +
          '<tr><td><a href="/management/personas/p-qh">離線青</a> 2330 ' + stg + '</td><td>' + (en ? '2 fills' : '2 筆成交') + '</td><td>' + staleMsg + '</td><td>TWD 124.09\\n' + range + '</td></tr>' +
          '<tr><td><a href="/management/personas/p-cc">離線澄</a> 2317 ' + stg + ' <a id="journey-entry" href="/management/trade-journeys/tj-2317-refusal?tenant_id=tenant-dev&amp;environment=paper&amp;return_to=%2Fmanagement%2Ftrading-pulse">' + (en ? 'View Trade Journey' : '查看交易旅程') + '</a></td><td>' + (en ? '0 fills' : '0 筆成交') + '</td><td>' + staleMsg + '</td><td>' + (en ? 'Last data is stale; P&L unknown' : '上次資料已過期，損益未知') + '</td></tr>' +
          '</tbody></table>' +
          '<details><summary>' + (en ? 'Data Diagnostics' : '資料診斷') + '</summary><div>r-hy r-qh r-cc</div></details></section>';
        if (${Boolean(ledger)}) {
          const data = (await response.json()).data;
          const g = data.summary.pnl_groups[0];
          const dates = (a, b) => new Date(a).toLocaleString() + ' – ' + new Date(b).toLocaleString();
          const card = document.createElement('article');
          card.textContent = stg + ' TWD ' + g.value.toFixed(2) + ' ' +
            (en ? 'Mark-to-market ledger P&L · Coverage ' : '按市價估值的帳本損益 · 涵蓋 ') +
            g.covered_persona_count + ' / ' + g.eligible_persona_count + ' · ' + dates(g.period_start_at, g.as_of);
          if (g.source_status === 'stale') {
            card.textContent += (en ? ' Historical subtotal · Valued at ' : ' 歷史損益小計 · 估值時間 ') +
              new Date(g.as_of).toLocaleString();
          }
          document.querySelector('h2').parentNode.nextElementSibling.replaceWith(card);
          data.runtime_rows.forEach((row, i) => {
            const cells = document.querySelectorAll('tbody tr')[i].cells;
            const c = row.performance_context, w = c.fill_rate_details.window;
            cells[0].querySelector('a').after(' ' + ['0050.TWSE', '2330.TWSE', '2317.TWSE'][i]);
            cells[1].textContent = en ? '1 fill' : '1 筆成交';
            cells[2].textContent = c.source_status === 'stale' ? staleMsg :
              (en ? '100% (Period intent 1 shares, filled 1 shares) ' : '100%（區間意向 1 股、成交 1 股） ') +
              dates(w.start_at, w.end_exclusive_at);
            cells[3].textContent = 'TWD ' + row.telemetry_summary.metrics.pnl.toFixed(2) + ' ' +
              dates(c.pnl_period_start_at, c.pnl_at);
          });
        }
        if (innerWidth === 390) {
          const table = document.querySelector('table');
          const eventHeader = document.createElement('th');
          eventHeader.textContent = en ? 'Recent Event & Data Time' : '近期事件與資料時間';
          table.tHead.rows[0].append(eventHeader);
          table.style.display = table.tBodies[0].style.display = 'block';
          table.tHead.hidden = true;
          for (const row of table.tBodies[0].rows) {
            row.insertCell().textContent = staleMsg;
            row.style.display = 'grid';
            for (const cell of row.cells) {
              const label = document.createElement('span');
              label.setAttribute('aria-hidden', 'true');
              label.style.display = 'block';
              label.textContent = table.tHead.rows[0].cells[cell.cellIndex].textContent;
              cell.prepend(label);
            }
          }
        }
        bindPulseLinks();
        await fetch(api + '/bff/management/trading-pulse/rankings');
      }
      function bindPulseLinks() {
        document.getElementById('persona-entry').onclick = async (e) => {
          e.preventDefault();
          history.pushState({ returnTo: '/management/trading-pulse' }, '', '/management/personas/p-hy');
          await (await fetch(api + '/bff/personas/p-hy')).json();
          document.querySelector('main').innerHTML = '<section><h1>離線衡 0050 Paper</h1><a id="pulse-return" href="/management/trading-pulse">Return</a></section>';
          document.getElementById('pulse-return').onclick = (ev) => { ev.preventDefault(); renderPulse(); };
        };
        document.getElementById('journey-entry').onclick = async (e) => {
          e.preventDefault();
          history.pushState({}, '', '/management/trade-journeys/tj-2317-refusal?tenant_id=tenant-dev&environment=paper&return_to=%2Fmanagement%2Ftrading-pulse');
          await fetch(api + '/bff/management/trade-journeys/tj-2317-refusal?tenant_id=tenant-dev&environment=paper');
          await fetch(api + '/bff/management/trade-journeys/tj-2317-refusal/timeline?tenant_id=tenant-dev&environment=paper');
          const reason = isEn() ? 'Not enough cash' : '現金不足';
          document.querySelector('main').innerHTML = '<section><h1>離線澄 ' + (isEn() ? 'Buy' : '買') + ' 2317 452</h1><p>2317.TWSE Paper ' + reason + ' 100,034.35 100,000 452</p><a id="journey-return" href="/management/trading-pulse">Return</a></section>';
          document.getElementById('journey-return').onclick = (ev) => { ev.preventDefault(); renderPulse(); };
        };
      }
      document.querySelector('button').onclick = async () => {
        await fetch(api + '/bff/auth/dev-login', { method: 'POST', body: JSON.stringify({ client_id: document.querySelector('#dev-account').value, client_secret: document.querySelector('#dev-password').value }) });
      };
      document.querySelector('nav a').onclick = (e) => { e.preventDefault(); renderPulse(); };
      document.addEventListener('keydown', (event) => {
        if ((event.ctrlKey || event.metaKey) && event.key === 'k') {
          event.preventDefault();
          const label = isEn() ? 'Trading Pulse' : '交易脈動';
          document.body.insertAdjacentHTML('beforeend', '<div role="dialog"><input role="combobox"><button role="option">' + label + '</button></div>');
          document.querySelector('[role="option"]').onclick = () => { document.querySelector('[role="dialog"]').remove(); renderPulse(); };
        }
      });
    </script></body></html>`;
  const fixtureChromium = { launch: async () => ({
    newContext: async (options) => {
      const ctx = await browser.newContext(options), install = ctx.route.bind(ctx);
      if (injectFailures && options.locale === "en-US") ctx.once("page", (page) => {
        // A decode failure on the last return must still fail the report,
        // even after the journey itself has passed.
        let visits = 0;
        page.on("response", (response) => {
          if (new URL(response.url()).pathname === pulsePath && ++visits === 3) {
            response.json = async () => { throw new Error("Protocol error (Network.getResponseBody)"); };
          }
        });
      });
      ctx.route = async (pattern, guard) => install(pattern, async (route) => guard({
        request: () => route.request(), abort: (reason) => route.abort(reason),
        continue: async () => {
          const request = route.request(), url = new URL(request.url());
          if (url.origin === FE_URL) return route.fulfill({ contentType: "text/html; charset=utf-8", body: html });
          if (injectFailures && options.locale === "zh-TW") {
            if (options.viewport.width === 1440 && url.pathname === pulsePath + "/rankings")
              return route.fulfill({ contentType: "application/json", body: "private-parser-excerpt" });
            if (options.viewport.width === 390 && url.pathname === "/bff/personas/p-hy")
              return route.fulfill({ contentType: "text/plain", body: "{}" });
          }
          let body = { data: {} };
          if (url.pathname === "/bff/me") body = { data: { tenant_id: "tenant-dev", roles: ["viewer"] } };
          else if (url.pathname === "/bff/management/trading-pulse") body = product.overview;
          else if (url.pathname === "/bff/management/trading-pulse/rankings") body = product.ranking;
          else if (url.pathname === "/bff/personas/p-hy") body = { data: { id: "p-hy", tenantId: "tenant-dev" } };
          else if (url.pathname === "/bff/management/trade-journeys/tj-2317-refusal") {
            body = { data: { journey_id: "tj-2317-refusal", persona_id: "p-cc", tenant_id: "tenant-dev", environment: "paper",
              outcome: { reason_code: "insufficient_cash", source_event_id: "ev-2317-refusal", submitted_to_broker: false,
                reason_detail: { required: 100034.35, available: 100000, requested_quantity: 452 } } } };
          } else if (url.pathname === "/bff/management/trade-journeys/tj-2317-refusal/timeline") {
            body = { data: { items: [{ event_id: "derived", source_event_id: "ev-2317-refusal", occurred_at: "2026-11-19T23:46:17Z" }] } };
          }
          return route.fulfill({ contentType: "application/json", body: JSON.stringify(body) });
        },
      }));
      return ctx;
    }, close: () => browser.close(),
  }) };
  try {
    const result = await runQaCli(
      { profile: credentials, expected: { fe, bff, tenant_id: "tenant-dev" }, sources: witness, history: refusal2317 },
      { mode: "trading-pulse", baseline: false, outDir, chromium: fixtureChromium,
        fetchImpl: async (url) => ({ status: 200, json: async () => url === FE_URL + "/deployment.json" ? manifest : version }) },
    );
    return result.out;
  } finally { await browser.close(); fs.rmSync(outDir, { recursive: true, force: true }); }
}

test("end-to-end 3-scenario Trading Pulse runner preserves probe exclusion, diagnostics, Persona & 2317 refusal roundtrips, read-only and <=5 MiB cap with stale Dec 1 witness", { timeout: 60_000 }, async () => {
  const out = await runPulseFixture();
  assert.deepEqual(out.failures, []);
  assert.equal(out.pass, true);
  assert.equal(out.runs.length, 3);
  assert.equal(out.blocked_writes.length, 0);
  assert.ok(out.evidence.bytes <= MAX_BYTES);
  assert.deepEqual(out.runs.map((r) => [r.locale, r.width, r.reconciliation.wire_attempts]), [
    ["zh-TW", 1440, 1], ["zh-TW", 390, 1], ["en-US", 1440, 1],
  ]);
});

test("runner fails closed on malformed rankings, missing Persona JSON and a final-return protocol error", { timeout: 60_000 }, async () => {
  const out = await runPulseFixture({ injectFailures: true });
  assert.equal(out.pass, false);
  assert.equal(out.runs.length, 3);
  const [desktop, narrow, english] = out.runs;
  assert.ok(desktop.failures.includes("response_body: malformed JSON"));
  assert.ok(!JSON.stringify(out).includes("private-parser-excerpt"));
  assert.match(narrow.failures.join(" "), /persona_detail_roundtrip_keyboard: required GET missing JSON object/);
  assert.ok(english.checks.includes("historical_rejection_roundtrip"));
  assert.deepEqual(english.failures, ["response_body: Protocol error (Network.getResponseBody)"]);
  assert.deepEqual(out.pair_before, out.pair_after);
  assert.deepEqual(out.blocked_writes, []);
});

// Copied verbatim from the independent #8200 Python caller's observed-shape
// producer fixture (be-1a9b7ef/scripts/test_run_dev_trading_pulse_readonly_qa.py,
// WINDOW/LEDGER and witness()), not from the Trading Pulse projection.
const pythonCallerLedgerWitness = {
  "tenant_id": "tenant-1",
  "captured_at": "2026-12-01T14:22:08.080244+00:00",
  "provenance": [
    {
      "source": "registry:/api/v1/personas+/api/v1/runtime-bindings",
      "sha256": "a4c7565fb0090d572d0c866ab58348fe053827d945ce7f655fed4a63a29f4a74"
    },
    {
      "source": "ledger:/api/v1/telemetry/{runtime}/summary",
      "sha256": "9c02c9b53ce72b84feed5519dd6cd21ffb831a9fcc02ae375b4a0710b2fbefd9"
    },
    {
      "source": "strategy:/api/v1/knowledge/strategy-specs/{strategy_id}",
      "sha256": "f5751b7adf2cbc5a08d89e899ecf82109b9cf8d4f50e40193005e97dbf3f8e60"
    }
  ],
  "rows": [
    {
      "persona_id": "p1",
      "persona_name": "澄川",
      "runtime_id": "rt-1",
      "binding_id": "rb-1",
      "underlying_symbol": "2317.TWSE",
      "stage": "paper",
      "ledger_fill_count": 0.0,
      "pnl": -168.0851249999978,
      "pnl_currency": "TWD",
      "pnl_period": "2026-11-18T07:00:04Z",
      "pnl_period_start_at": "2026-11-18T07:00:04Z",
      "pnl_period_end_at": "2026-11-23T23:34:52Z",
      "pnl_definition": "fill_cash_ledger_mark_to_market",
      "source_status": "available",
      "filled_quantity": 0.0,
      "requested_quantity": 452.0,
      "fill_rate_state": "known",
      "fill_rate_window": {
        "start_at": "2026-11-19T00:00:00Z",
        "end_exclusive_at": "2026-11-20T00:00:00Z",
        "timezone": "UTC",
        "basis": "submitted_orders"
      },
      "quantity_unit": {
        "zh-TW": "股",
        "en-US": "shares"
      }
    }
  ],
  "excluded": [
    {
      "persona_id": "p2",
      "persona_name": "Probe",
      "runtime_id": "rt-2"
    }
  ],
  "pnl_groups": [
    {
      "stage": "paper",
      "currency": "TWD",
      "period": "2026-11-18T07:00:04Z",
      "period_start_at": "2026-11-18T07:00:04Z",
      "period_end_at": "2026-11-23T23:34:52Z",
      "as_of": "2026-11-23T23:34:52Z",
      "pnl_definition": "fill_cash_ledger_mark_to_market",
      "value": -168.0851249999978,
      "covered_persona_count": 1,
      "eligible_persona_count": 1
    }
  ]
};

test("original Python caller full window reaches bilingual row assertions and rejects false current percentages", () => {
  for (const locale of ["zh-TW", "en-US"]) {
    const i = input();
    i.sources = structuredClone(pythonCallerLedgerWitness);
    i.expected.tenant_id = i.sources.tenant_id;
    assert.equal(validateInput(i, Date.parse(i.sources.captured_at)), i);
    const s = i.sources.rows[0];
    assert.deepEqual(s.fill_rate_window, { start_at: "2026-11-19T00:00:00Z",
      end_exclusive_at: "2026-11-20T00:00:00Z", timezone: "UTC", basis: "submitted_orders" });
    const date = (v) => new Date(v).toLocaleString(locale, { timeZone: "UTC" });
    const r = { text: `${s.persona_name} 2317.TWSE ${locale === "zh-TW" ? "模擬" : "Paper"}`,
      fields: [
        { label: locale === "zh-TW" ? "帳本成交筆數" : "Ledger fill count", value: "0" },
        { label: locale === "zh-TW" ? "區間成交率" : "Period fill rate",
          value: (locale === "zh-TW" ? "0%（區間意向 452 股、成交 0 股）" : "0% (Period intent 452 shares, filled 0 shares)")
            + ` ${date(s.fill_rate_window.start_at)} — ${date(s.fill_rate_window.end_exclusive_at)}` },
        { label: locale === "zh-TW" ? "區間損益" : "Period P&L",
          value: `TWD −168.09 ${date(s.pnl_period)} — ${date(s.pnl_period_end_at)}` },
      ], links: [{ href: `/management/personas/${s.persona_id}`, visible: true, inViewportX: true }] };
    assert.deepEqual(assessRow(s, r, locale, { timeZone: "UTC" }), []);
    const measured = r.fields[1].value;
    r.fields[1].value = measured.replace("0%", "1%");
    assert.ok(assessRow(s, r, locale).some((f) => f.includes("percent")));
    r.fields[1].value = measured.replace(date(s.fill_rate_window.end_exclusive_at), date(s.fill_rate_window.start_at));
    assert.ok(assessRow(s, r, locale, { timeZone: "UTC" }).includes("fill_rate_period"));
  }
});

test("window metadata cannot replace bounds, mask contradictions, or bypass field validation", () => {
  for (const patch of [
    { start_at: null }, { end_exclusive_at: null },
    { start_at: "2026-11-21T00:00:00Z" },
    { end_at: "2026-11-21T00:00:00Z" }, { as_of: "2026-11-21T00:00:00Z" },
    { timezone: 8 }, { basis: {} }, { timezone: "" }, { basis: "" }, { unexpected: "value" },
  ]) {
    const i = input(); i.sources = structuredClone(pythonCallerLedgerWitness);
    i.expected.tenant_id = i.sources.tenant_id;
    Object.assign(i.sources.rows[0].fill_rate_window, patch);
    assert.throws(() => validateInput(i, Date.parse(i.sources.captured_at)), JSON.stringify(patch));
  }
  const i = input();
  i.sources.rows[0].fill_rate_window = { timezone: "UTC", basis: "submitted_orders" };
  assert.throws(() => validateInput(i), /bounds/);
});

// Exact deployed three-ratio fixture from c3e036c5 + 8090f759 (Root 47182018543,
// artifact 15771443933): three paper TWD fill_cash_ledger_mark_to_market rows with
// distinct inception timestamps (three 1/3 pnl_groups) competing in one
// return_on_capital ranking cohort (0.1695741, 0.0256409, -0.0018495).
function deployedReturnOnCapitalFixture() {
  const AT = "2026-12-03T00:00:00Z";
  const specs = [
    {
      persona_id: "p-hy", persona_name: "離線衡", runtime_id: "r-hy", binding_id: "b-hy",
      underlying_symbol: "0050.TWSE", start: "2026-11-10T07:01:46Z",
      pnl: 16957.40970875, initial_cash: 100000, wire_roc: 0.1695741, drawdown: 0.004,
      filled: 1, requested: 1, fill_rate: 1.0, fills: 1, rank: 1,
    },
    {
      persona_id: "p-qh", persona_name: "離線青", runtime_id: "r-qh", binding_id: "b-qh",
      underlying_symbol: "2330.TWSE", start: "2026-11-10T07:01:47Z",
      pnl: 2564.09, initial_cash: 100000, wire_roc: 0.0256409, drawdown: 0.012,
      filled: 1, requested: 1, fill_rate: 1.0, fills: 1, rank: 2,
    },
    {
      persona_id: "p-cc", persona_name: "離線澄", runtime_id: "r-cc", binding_id: "b-cc",
      underlying_symbol: "2317.TWSE", start: "2026-11-10T07:01:48Z",
      pnl: -184.95, initial_cash: 100000, wire_roc: -0.0018495, drawdown: 0.018,
      filled: 1, requested: 1, fill_rate: 1.0, fills: 1, rank: 3,
    },
  ];
  const operatorScope = {
    status: "verified", tenant_id: "tenant-dev", persona_count: 3, runtime_count: 3,
    verified_runtime_count: 3, excluded_non_trading_runtime_count: 0, reason: null,
    by_stage: { paper: { persona_count: 3, runtime_count: 3 } },
  };
  const sourcesDoc = {
    tenant_id: "tenant-dev",
    captured_at: new Date().toISOString(),
    provenance: [
      { source: "registry:/api/v1/personas+/api/v1/runtime-bindings", sha256: "a".repeat(64) },
      { source: "ledger:/api/v1/telemetry/{runtime}/summary", sha256: "b".repeat(64) },
      { source: "strategy:/api/v1/knowledge/strategy-specs/{strategy_id}", sha256: "c".repeat(64) },
    ],
    rows: specs.map((s) => ({
      persona_id: s.persona_id, persona_name: s.persona_name, runtime_id: s.runtime_id,
      binding_id: s.binding_id, underlying_symbol: s.underlying_symbol, stage: "paper",
      ledger_fill_count: s.fills, pnl: s.pnl, return_on_capital: s.pnl / s.initial_cash,
      pnl_currency: "TWD", pnl_period: s.start, pnl_period_start_at: s.start,
      pnl_period_end_at: AT, pnl_definition: "fill_cash_ledger_mark_to_market",
      source_status: "available", filled_quantity: s.filled, requested_quantity: s.requested,
      quantity_unit: { "zh-TW": "股", "en-US": "shares" }, fill_rate_state: "known",
      fill_rate_window: { start_at: s.start, end_exclusive_at: AT },
    })),
    excluded: [{ persona_id: "p-probe", persona_name: "Dev Release Probe", runtime_id: "r-probe" }],
    pnl_groups: specs.map((s) => ({
      stage: "paper", currency: "TWD", period: s.start, period_start_at: s.start,
      period_end_at: AT, as_of: AT, pnl_definition: "fill_cash_ledger_mark_to_market",
      value: s.pnl, covered_persona_count: 1, eligible_persona_count: 3,
    })),
  };
  const makeContext = (s) => ({
    ledger_fill_count: s.fills, pnl_currency: "TWD", pnl_currency_status: "single_currency",
    pnl_currency_reason: null, pnl_period_start_at: s.start, pnl_at: AT,
    pnl_definition: "fill_cash_ledger_mark_to_market", return_on_capital: s.wire_roc,
    source_status: "available", latest_report_at: AT, snapshot_at: AT,
    staleness: { is_stale: false, status: "fresh", age_seconds: 5, threshold_seconds: 60 },
    fill_rate_basis: "filled_quantity_over_submitted_quantity",
    fill_rate_details: {
      status: "known", numerator: s.filled, denominator: s.requested, unit: "shares",
      basis: "filled_quantity_over_submitted_quantity",
      window: { start_at: s.start, end_exclusive_at: AT },
    },
    metric_units: { pnl: "TWD", fill_rate: "fraction", drawdown: "fraction", sharpe_ratio: "ratio" },
    metric_periods: {
      pnl: { start_at: s.start, as_of: AT, window: "1h" },
      drawdown: { start_at: s.start, as_of: AT, window: "1h" },
      sharpe_ratio: { start_at: null, as_of: null, window: "1h" },
      fill_rate: { start_at: null, as_of: null, window: "1h" },
    },
  });
  const overview = {
    data: {
      summary: { operator_scope: operatorScope, pnl_groups: structuredClone(sourcesDoc.pnl_groups) },
      runtime_rows: specs.map((s) => ({
        runtime_id: s.runtime_id, runtime_binding_id: s.binding_id,
        persona_id: s.persona_id, persona_name: s.persona_name, deployment_stage: "paper",
        return_on_capital: s.wire_roc,
        telemetry_summary: {
          window: "1h", collected_at: AT, last_event_at: AT,
          binding_id: s.binding_id, deployment_stage: "paper",
          metrics: { pnl: s.pnl, drawdown: s.drawdown, sharpe_ratio: null, fill_rate: s.fill_rate, total_trades: s.fills },
        },
        performance_context: makeContext(s),
      })),
    },
  };
  const returnScope = {
    stage: "paper", period: { basis: "return_on_capital" }, unit: "fraction",
    currency: "TWD", definition: "fill_cash_ledger_mark_to_market", basis: "return_on_capital",
  };
  const ranking = {
    data: {
      id: "management-trading-pulse-rankings",
      summary: { operator_scope: operatorScope, limit: 20 },
      items: [
        {
          block_id: "pnl-leaders", metric: "pnl", sort_order: "desc",
          eligible_item_count: 3, missing_metric_count: 0, missing_metric_runtime_ids: [],
          items: specs.map((s) => ({
            persona_id: s.persona_id, persona_name: s.persona_name,
            runtime_id: s.runtime_id, runtime_binding_id: s.binding_id, deployment_stage: "paper",
            pnl: s.pnl, return_on_capital: s.wire_roc, drawdown: s.drawdown,
            sharpe_ratio: null, fill_rate: s.fill_rate, rank: s.rank, ranking_eligible: true,
            ranking_block_id: "pnl-leaders", ranking_metric: "pnl",
            ranking_metric_value: s.wire_roc, ranking_unit: "fraction",
            comparison_scope: structuredClone(returnScope),
            performance_context: makeContext(s),
          })),
        },
        {
          block_id: "drawdown-control", metric: "drawdown", sort_order: "asc",
          eligible_item_count: 3, missing_metric_count: 0, missing_metric_runtime_ids: [],
          items: specs.map((s) => ({
            persona_id: s.persona_id, persona_name: s.persona_name,
            runtime_id: s.runtime_id, runtime_binding_id: s.binding_id, deployment_stage: "paper",
            pnl: s.pnl, return_on_capital: s.wire_roc, drawdown: s.drawdown, sharpe_ratio: null, fill_rate: s.fill_rate,
            rank: 1, ranking_eligible: true, ranking_block_id: "drawdown-control",
            ranking_metric: "drawdown", ranking_metric_value: s.drawdown, ranking_unit: "fraction",
            comparison_scope: { stage: "paper", period: { start_at: s.start, as_of: AT, window: "1h" }, unit: "fraction" },
            performance_context: makeContext(s),
          })),
        },
        {
          block_id: "execution-quality", metric: "fill_rate", sort_order: "desc",
          eligible_item_count: 3, missing_metric_count: 0, missing_metric_runtime_ids: [],
          items: specs.map((s) => ({
            persona_id: s.persona_id, persona_name: s.persona_name,
            runtime_id: s.runtime_id, runtime_binding_id: s.binding_id, deployment_stage: "paper",
            pnl: s.pnl, return_on_capital: s.wire_roc, drawdown: s.drawdown, sharpe_ratio: null, fill_rate: s.fill_rate,
            rank: 1, ranking_eligible: true, ranking_block_id: "execution-quality",
            ranking_metric: "fill_rate", ranking_metric_value: s.fill_rate, ranking_unit: "fraction",
            comparison_scope: {
              stage: "paper", period: { start_at: s.start, end_exclusive_at: AT },
              unit: "fraction", basis: "filled_quantity_over_submitted_quantity", quantity_unit: "shares",
            },
            performance_context: makeContext(s),
          })),
        },
        {
          block_id: "sharpe-leaders", metric: "sharpe_ratio", sort_order: "desc",
          eligible_item_count: 0, missing_metric_count: 3, missing_metric_runtime_ids: specs.map((s) => s.runtime_id),
          items: [],
        },
      ],
    },
  };
  return { sources: sourcesDoc, overview, ranking };
}

test("assessWire accepts exact deployed three-ratio c3e036c5/8090f759 fixture with independent return_on_capital and fails closed when missing", () => {
  const f = deployedReturnOnCapitalFixture();
  const doc = { ...input(), expected: { ...input().expected, tenant_id: "tenant-dev" }, sources: f.sources };
  validateInput(doc);
  assert.deepEqual(assessWire(f.sources, f.overview, f.ranking), []);

  // Poisoning overview derived return_on_capital cannot become the oracle: independent sources.rows governs.
  const poisonedOverview = deployedReturnOnCapitalFixture();
  poisonedOverview.overview.data.runtime_rows[0].return_on_capital = 999;
  poisonedOverview.overview.data.runtime_rows[0].performance_context.return_on_capital = 999;
  assert.deepEqual(assessWire(poisonedOverview.sources, poisonedOverview.overview, poisonedOverview.ranking), []);

  // Missing/null/malformed independent return_on_capital MUST fail closed even when wire DTO carries the ratio.
  const withoutIndependentRatios = deployedReturnOnCapitalFixture();
  for (const r of withoutIndependentRatios.sources.rows) delete r.return_on_capital;
  assert.deepEqual(
    assessWire(withoutIndependentRatios.sources, withoutIndependentRatios.overview, withoutIndependentRatios.ranking),
    ["rankings_name_or_value", "rankings_name_or_value", "rankings_name_or_value"],
  );
  for (const bad of [null, undefined, Number.NaN, Number.POSITIVE_INFINITY, "0.1695741", true]) {
    const m = deployedReturnOnCapitalFixture();
    m.sources.rows[0].return_on_capital = bad;
    assert.ok(assessWire(m.sources, m.overview, m.ranking).includes("rankings_name_or_value"), `must reject source return_on_capital=${String(bad)}`);
  }
});

test("assessWire preserves valid zero return_on_capital while rejecting null/missing ratio masquerading as zero", () => {
  const f = deployedReturnOnCapitalFixture();
  // Set rank-2 row (青禾) to valid measured 0 PnL and 0 return_on_capital.
  f.sources.rows[1].pnl = 0;
  f.sources.rows[1].return_on_capital = 0;
  f.sources.pnl_groups[1].value = 0;
  f.overview.data.summary.pnl_groups[1].value = 0;
  f.overview.data.runtime_rows[1].telemetry_summary.metrics.pnl = 0;
  f.overview.data.runtime_rows[1].return_on_capital = 0;
  f.overview.data.runtime_rows[1].performance_context.return_on_capital = 0;
  const item = f.ranking.data.items[0].items[1];
  item.pnl = 0;
  item.return_on_capital = 0;
  item.ranking_metric_value = 0;
  item.performance_context.return_on_capital = 0;
  assert.deepEqual(assessWire(f.sources, f.overview, f.ranking), []);

  // Null independent return_on_capital with wire 0 must fail closed.
  const nullRatio = structuredClone(f);
  nullRatio.sources.rows[1].return_on_capital = null;
  assert.ok(assessWire(nullRatio.sources, nullRatio.overview, nullRatio.ranking).includes("rankings_name_or_value"));

  // Null independent cash PnL with claimed 0 ratio must fail closed.
  const nullPnl = structuredClone(f);
  nullPnl.sources.rows[1].pnl = null;
  assert.ok(assessWire(nullPnl.sources, nullPnl.overview, nullPnl.ranking).includes("rankings_name_or_value"));

  // Null wire ranking_metric_value when independent return_on_capital is 0 must fail closed.
  const nullWire = structuredClone(f);
  nullWire.ranking.data.items[0].items[1].ranking_metric_value = null;
  assert.ok(assessWire(nullWire.sources, nullWire.overview, nullWire.ranking).includes("rankings_name_or_value"));
});

test("assessWire rejects cash-as-ratio, ratio-as-cash, coarse/tampered ratio, wrong binding, and tampered return scope/currency/stage/freshness", () => {
  for (const [name, mutate, code] of [
    ["cash-as-ratio in ranking_metric_value", (f) => {
      const it = f.ranking.data.items[0].items[0];
      it.ranking_metric_value = 16957.40970875;
      it.return_on_capital = 16957.40970875;
    }, "rankings_name_or_value"],
    ["ratio-as-cash in item.pnl", (f) => {
      f.ranking.data.items[0].items[0].pnl = 0.1695741;
    }, "rankings_name_or_value"],
    ["tampered raw overview cash pnl", (f) => {
      f.overview.data.runtime_rows[0].telemetry_summary.metrics.pnl = 16957.4;
      f.ranking.data.items[0].items[0].pnl = 16957.4;
    }, "row[0]:ledger_values"],
    ["coarse 4-decimal ratio precision drift", (f) => {
      const it = f.ranking.data.items[0].items[0];
      it.ranking_metric_value = 0.1696;
      it.return_on_capital = 0.1696;
    }, "rankings_name_or_value"],
    ["item.return_on_capital disagrees with ranking_metric_value", (f) => {
      f.ranking.data.items[0].items[0].return_on_capital = 0.2;
    }, "rankings_name_or_value"],
    ["item.return_on_capital null", (f) => {
      f.ranking.data.items[0].items[0].return_on_capital = null;
    }, "rankings_name_or_value"],
    ["wrong binding_id on ranked item", (f) => {
      f.ranking.data.items[0].items[0].runtime_binding_id = "b-other";
    }, "rankings_wrong_operator"],
    ["tampered scope currency USD vs source TWD", (f) => {
      f.ranking.data.items[0].items[0].comparison_scope.currency = "USD";
    }, "rankings_unverified_scope"],
    ["missing scope currency", (f) => {
      delete f.ranking.data.items[0].items[0].comparison_scope.currency;
    }, "rankings_unverified_scope"],
    ["placeholder scope currency UNKNOWN", (f) => {
      f.ranking.data.items[0].items[0].comparison_scope.currency = "UNKNOWN";
    }, "rankings_unverified_scope"],
    ["mixed overview pnl_currency_status", (f) => {
      f.overview.data.runtime_rows[0].performance_context.pnl_currency_status = "mixed";
    }, "rankings_unverified_scope"],
    ["pre-fix scope unit TWD instead of fraction", (f) => {
      f.ranking.data.items[0].items[0].comparison_scope.unit = "TWD";
      f.ranking.data.items[0].items[0].ranking_unit = "TWD";
    }, "rankings_unverified_scope"],
    ["pre-fix ranking_unit TWD with fraction scope", (f) => {
      f.ranking.data.items[0].items[0].ranking_unit = "TWD";
    }, "rankings_unverified_scope"],
    ["missing scope basis with return period", (f) => {
      delete f.ranking.data.items[0].items[0].comparison_scope.basis;
    }, "rankings_unverified_scope"],
    ["tampered scope basis", (f) => {
      f.ranking.data.items[0].items[0].comparison_scope.basis = "pnl";
    }, "rankings_unverified_scope"],
    ["extra key in scope.period breaks exact basis period shape", (f) => {
      f.ranking.data.items[0].items[0].comparison_scope.period = { basis: "return_on_capital", window: "1h" };
    }, "rankings_unverified_scope"],
    ["wrong scope.period basis value", (f) => {
      f.ranking.data.items[0].items[0].comparison_scope.period = { basis: "cash" };
    }, "rankings_unverified_scope"],
    ["timestamp scope.period instead of exact basis object", (f) => {
      f.ranking.data.items[0].items[0].comparison_scope.period = { start_at: "2026-11-10T07:01:46Z", as_of: "2026-12-03T00:00:00Z", window: "1h" };
    }, "rankings_unverified_scope"],
    ["non-mark-to-market ledger definition", (f) => {
      f.sources.rows[0].pnl_definition = "realized_plus_unrealized";
      f.sources.pnl_groups[0].pnl_definition = "realized_plus_unrealized";
      f.overview.data.summary.pnl_groups[0].pnl_definition = "realized_plus_unrealized";
      f.overview.data.runtime_rows[0].performance_context.pnl_definition = "realized_plus_unrealized";
      f.ranking.data.items[0].items[0].comparison_scope.definition = "realized_plus_unrealized";
      f.ranking.data.items[0].items[0].performance_context.pnl_definition = "realized_plus_unrealized";
    }, "rankings_unverified_scope"],
    ["tampered scope stage vs source stage", (f) => {
      f.overview.data.runtime_rows[0].deployment_stage = "live";
      f.ranking.data.items[0].items[0].deployment_stage = "live";
      f.ranking.data.items[0].items[0].comparison_scope.stage = "live";
    }, "rankings_unverified_scope"],
    ["stale overview source_status", (f) => {
      f.overview.data.runtime_rows[0].performance_context.source_status = "stale";
    }, "rankings_unverified_scope"],
    ["stale overview staleness.is_stale", (f) => {
      f.overview.data.runtime_rows[0].performance_context.staleness.is_stale = true;
    }, "rankings_unverified_scope"],
    ["stale witness source_status", (f) => {
      f.sources.rows[0].source_status = "stale";
    }, "rankings_unverified_scope"],
    ["stale ranking item performance_context", (f) => {
      f.ranking.data.items[0].items[0].performance_context.source_status = "unavailable";
    }, "rankings_unverified_scope"],
    ["ranking item pnl_at drifted from overview sample", (f) => {
      f.ranking.data.items[0].items[0].performance_context.pnl_at = "2026-12-02T23:59:00Z";
    }, "rankings_unverified_scope"],
    ["downgrade finite return_on_capital witness to amount-only TWD rank", (f) => {
      const it = f.ranking.data.items[0].items[0];
      it.ranking_metric_value = it.pnl;
      it.ranking_unit = "TWD";
      it.comparison_scope = {
        stage: "paper",
        period: { start_at: "2026-11-10T07:01:46Z", as_of: "2026-12-03T00:00:00Z", window: "1h" },
        unit: "TWD",
        definition: "fill_cash_ledger_mark_to_market",
      };
    }, "rankings_unverified_scope"],
    ["reversed ordering within return_on_capital cohort", (f) => {
      const items = f.ranking.data.items[0].items;
      [items[0], items[1]] = [items[1], items[0]];
      items[0].rank = 1;
      items[1].rank = 2;
    }, "rankings_invalid_order"],
  ]) {
    const f = deployedReturnOnCapitalFixture();
    mutate(f);
    assert.ok(assessWire(f.sources, f.overview, f.ranking).includes(code), `must reject: ${name}`);
  }
});

test("assessWire keeps currency/stage cohort restarts, amount-only coexistence, and non-retrying reconcileWireReads", async () => {
  // 1. Separate currency cohort (USD alongside TWD) restarts rank at 1 and passes.
  const multiCurrency = deployedReturnOnCapitalFixture();
  multiCurrency.sources.rows[2].pnl_currency = "USD";
  multiCurrency.sources.pnl_groups[2].currency = "USD";
  multiCurrency.overview.data.summary.pnl_groups[2].currency = "USD";
  const r2 = multiCurrency.overview.data.runtime_rows[2];
  r2.performance_context.pnl_currency = "USD";
  r2.performance_context.metric_units.pnl = "USD";
  for (const block of multiCurrency.ranking.data.items) {
    const it = block.items.find((x) => x.runtime_id === "r-cc");
    if (!it) continue;
    it.performance_context.pnl_currency = "USD";
    it.performance_context.metric_units.pnl = "USD";
    if (block.block_id === "pnl-leaders") {
      it.comparison_scope.currency = "USD";
      it.rank = 1;
    }
  }
  assert.deepEqual(assessWire(multiCurrency.sources, multiCurrency.overview, multiCurrency.ranking), []);

  // 1b. Separate stage cohort (canary alongside paper) restarts rank at 1 and passes.
  const multiStage = deployedReturnOnCapitalFixture();
  multiStage.sources.rows[2].stage = "canary";
  multiStage.sources.pnl_groups[0].eligible_persona_count = 2;
  multiStage.sources.pnl_groups[1].eligible_persona_count = 2;
  multiStage.sources.pnl_groups[2].stage = "canary";
  multiStage.sources.pnl_groups[2].eligible_persona_count = 1;
  multiStage.overview.data.summary.pnl_groups = structuredClone(multiStage.sources.pnl_groups);
  multiStage.overview.data.runtime_rows[2].deployment_stage = "canary";
  for (const block of multiStage.ranking.data.items) {
    const it = block.items.find((x) => x.runtime_id === "r-cc");
    if (!it) continue;
    it.deployment_stage = "canary";
    it.comparison_scope.stage = "canary";
    it.rank = 1;
  }
  assert.deepEqual(assessWire(multiStage.sources, multiStage.overview, multiStage.ranking), []);

  // 2. Amount-only PnL row coexists with return_on_capital rows in separate scopes.
  const mixed = deployedReturnOnCapitalFixture();
  mixed.sources.rows[2].return_on_capital = null;
  mixed.sources.rows[2].pnl_definition = "realized_plus_unrealized";
  mixed.sources.pnl_groups[2].pnl_definition = "realized_plus_unrealized";
  mixed.overview.data.summary.pnl_groups[2].pnl_definition = "realized_plus_unrealized";
  const mr2 = mixed.overview.data.runtime_rows[2];
  mr2.return_on_capital = null;
  mr2.performance_context.return_on_capital = null;
  mr2.performance_context.pnl_definition = "realized_plus_unrealized";
  for (const block of mixed.ranking.data.items) {
    const it = block.items.find((x) => x.runtime_id === "r-cc");
    if (!it) continue;
    it.performance_context.return_on_capital = null;
    it.performance_context.pnl_definition = "realized_plus_unrealized";
  }
  const mi2 = mixed.ranking.data.items[0].items[2];
  mi2.return_on_capital = null;
  mi2.ranking_metric_value = mi2.pnl;
  mi2.ranking_unit = "TWD";
  mi2.rank = 1;
  mi2.comparison_scope = {
    stage: "paper",
    period: { start_at: "2026-11-10T07:01:48Z", as_of: "2026-12-03T00:00:00Z", window: "1h" },
    unit: "TWD",
    definition: "realized_plus_unrealized",
  };
  assert.deepEqual(assessWire(mixed.sources, mixed.overview, mixed.ranking), []);

  // Amount-only row still rejects fraction ranking_unit and bogus scope.basis.
  const badAmtUnit = structuredClone(mixed);
  badAmtUnit.ranking.data.items[0].items[2].ranking_unit = "fraction";
  assert.ok(assessWire(badAmtUnit.sources, badAmtUnit.overview, badAmtUnit.ranking).includes("rankings_unverified_scope"));
  const badAmtBasis = structuredClone(mixed);
  badAmtBasis.ranking.data.items[0].items[2].comparison_scope.basis = "custom";
  assert.ok(assessWire(badAmtBasis.sources, badAmtBasis.overview, badAmtBasis.ranking).includes("rankings_unverified_scope"));

  // 3. reconcileWireReads stops immediately as source_unchanged on corrupted return_on_capital ranking.
  const bad = deployedReturnOnCapitalFixture();
  bad.ranking.data.items[0].items[0].ranking_metric_value = 16957.40970875;
  bad.ranking.data.items[0].items[0].return_on_capital = 16957.40970875;
  const clean = deployedReturnOnCapitalFixture();
  const res = await reconcileWireReads({
    sources: bad.sources,
    initialOverview: bad.overview,
    initialRankings: bad.ranking,
    readOverview: async () => clean.overview,
    readRankings: async () => clean.ranking,
    maxAttempts: 3,
  });
  assert.equal(res.stopped_reason, "source_unchanged");
  assert.equal(res.reconciled, false);
  assert.ok(res.failures.includes("rankings_name_or_value"));
});

// Root 52054260720 attempt 2 bounds, coverage and aggregate. Individual
// amounts and identities are synthetic. Only the independent QA side has IDs.
function cumulativeLedgerFixture() {
  const { sources, overview, ranking } = deployedReturnOnCapitalFixture();
  const latest = "2026-12-17T23:35:23Z", earlier = "2026-12-07T23:35:59Z";
  const value = 17978.114634249985;
  sources.rows[2].pnl = value - sources.rows[0].pnl - sources.rows[1].pnl;
  for (const [i, row] of sources.rows.entries()) {
    const end = i === 0 ? latest : earlier;
    row.pnl_period_end_at = end;
    row.return_on_capital = row.pnl / 100000;
    const wire = overview.data.runtime_rows[i];
    wire.telemetry_summary.metrics.pnl = row.pnl;
    for (const item of [wire, ...ranking.data.items.flatMap((b) => b.items.filter((x) => x.runtime_id === row.runtime_id))]) {
      item.performance_context.pnl_at = end;
      item.performance_context.metric_periods.pnl.as_of = end;
      item.return_on_capital = item.performance_context.return_on_capital = row.return_on_capital;
      if (item !== wire) item.pnl = row.pnl;
      if (item.ranking_metric === "pnl") item.ranking_metric_value = row.return_on_capital;
    }
  }
  const group = { ...sources.pnl_groups[0], period_end_at: latest, as_of: latest, value, covered_persona_count: 3 };
  overview.data.summary.pnl_groups = [group];
  sources.pnl_groups = [{ ...group, member_runtime_ids: sources.rows.map((r) => r.runtime_id).reverse() }];
  const doc = input();
  doc.expected.tenant_id = sources.tenant_id;
  doc.sources = sources;
  return { doc, sources, overview, ranking };
}

test("Root 52054260720 cumulative ledger accepts three distinct row periods and one 3/3 subtotal", () => {
  const { doc, sources, overview, ranking } = cumulativeLedgerFixture();
  validateInput(doc);
  overview.data.runtime_rows.reverse();
  assert.deepEqual(assessWire(sources, overview, ranking), []);
});

test("cumulative ledger CLI reconciles independent membership in all three read-only Chromium contexts", { timeout: 60_000 }, async () => {
  const out = await runPulseFixture({ ledger: cumulativeLedgerFixture() });
  assert.deepEqual(out.failures, []);
  assert.equal(out.pass, true);
  assert.deepEqual(out.blocked_writes, []);
  assert.deepEqual(out.runs.map((r) => [r.locale, r.width, r.reconciliation.wire_attempts]), [
    ["zh-TW", 1440, 1], ["zh-TW", 390, 1], ["en-US", 1440, 1],
  ]);
});

test("cumulative ledger includes unmeasured member bounds and counts only measured personas", () => {
  const { doc, sources, overview, ranking } = cumulativeLedgerFixture();
  const row = sources.rows[0], wire = overview.data.runtime_rows[0];
  const [g] = sources.pnl_groups;
  // The unmeasured member supplies both outer bounds. The third runtime is
  // still stage-eligible even if independently assigned to a different cohort.
  row.pnl = row.return_on_capital = wire.telemetry_summary.metrics.pnl = null;
  const leaders = ranking.data.items[0];
  leaders.items.shift();
  leaders.items.forEach((item, i) => { item.rank = i + 1; });
  leaders.eligible_item_count--;
  leaders.missing_metric_count++;
  leaders.missing_metric_runtime_ids.push(row.runtime_id);
  g.member_runtime_ids = [row.runtime_id, sources.rows[1].runtime_id];
  g.value = sources.rows[1].pnl;
  g.covered_persona_count = 1;
  Object.assign(overview.data.summary.pnl_groups[0], { value: g.value, covered_persona_count: 1 });
  validateInput(doc);
  assert.deepEqual(assessWire(sources, overview, ranking), []);
  wire.performance_context.source_status = "unavailable";
  assert.ok(assessWire(sources, overview, ranking).includes("group[0]:wire_stale_or_unbacked"));
  row.source_status = "stale";
  assert.throws(() => validateInput(doc), /freshness/);
});

test("cumulative ledger rejects unproven or invalid membership, scope, bounds and totals", () => {
  for (const [label, change] of [
    ["absent", (g) => { delete g.member_runtime_ids; }],
    ["empty", (g) => { g.member_runtime_ids = []; }],
    ["malformed", (g) => { g.member_runtime_ids = "r-hy"; }],
    ["duplicate", (g) => g.member_runtime_ids.push("r-hy")],
    ["unknown", (g) => g.member_runtime_ids.push("r-other")],
    ["omitted", (g) => g.member_runtime_ids.shift()],
    ["other stage", (_, r) => { r.stage = "live"; }],
    ["other currency", (_, r) => { r.pnl_currency = "USD"; }],
    ["other definition", (_, r) => { r.pnl_definition = "net_ledger_pnl"; }],
    ["stale", (_, r) => { r.source_status = "stale"; }],
    ["unavailable", (_, r) => { r.source_status = "unavailable"; }],
    ["missing freshness", (_, r) => { delete r.source_status; }],
    ["invalid start", (_, r) => { r.pnl_period = r.pnl_period_start_at = "session"; }],
    ["missing end", (_, r) => { r.pnl_period_end_at = null; }],
    ["reversed", (_, r) => { r.pnl_period_end_at = "2026-10-01T00:00:00Z"; }],
    ["earlier start", (g) => { g.period = g.period_start_at = "2026-11-10T07:01:45Z"; }],
    ["later end", (g) => { g.as_of = g.period_end_at = "2026-12-18T00:00:00Z"; }],
    ["wrong covered", (g) => { g.covered_persona_count--; }],
    ["wrong eligible", (g) => { g.eligible_persona_count++; }],
    ["forged amount", (g) => { g.value++; }],
  ]) {
    const { doc, sources } = cumulativeLedgerFixture();
    change(sources.pnl_groups[0], sources.rows[1]);
    assert.throws(() => validateInput(doc), /invalid input/, label);
  }
  const { doc, sources } = cumulativeLedgerFixture();
  for (const r of [...sources.rows, ...sources.pnl_groups]) r.pnl_definition = "net_ledger_pnl";
  assert.throws(() => validateInput(doc), /exact period/);
});

test("cumulative ledger wire independently rejects invalid rows, periods and group claims", () => {
  for (const [label, change] of [
    ["duplicate runtime", (r, c, g, rows) => { r.runtime_id = rows[0].runtime_id; }],
    ["unknown runtime", (r) => { r.runtime_id = "r-other"; }],
    ["wrong stage", (r) => { r.deployment_stage = "canary"; }],
    ["missing stage", (r) => { delete r.deployment_stage; }],
    ["wrong currency", (_, c) => { c.pnl_currency = "USD"; }],
    ["stale", (_, c) => { c.staleness.is_stale = true; }],
    ["unavailable", (_, c) => { c.source_status = "unavailable"; }],
    ["unverified freshness", (_, c) => { c.source_status = "unverified"; }],
    ["wrong definition", (_, c) => { c.pnl_definition = "realized_only"; }],
    ["wrong inner start", (_, c) => { c.pnl_period_start_at = "2026-11-10T07:01:48Z"; }],
    ["wrong inner end", (_, c) => { c.pnl_at = "2026-12-08T23:35:59Z"; }],
    ["offsetting edits", (r, c, g, rows) => {
      r.telemetry_summary.metrics.pnl++;
      rows[2].telemetry_summary.metrics.pnl--;
    }],
    ["forged total", (_, c, g) => { g.value++; }],
    ["wrong coverage", (_, c, g) => { g.covered_persona_count--; }],
    ["wrong denominator", (_, c, g) => { g.eligible_persona_count++; }],
    ["wrong runtime coverage", (_, c, g) => { g.covered_runtime_count = 2; }],
    ["conflicting start", (_, c, g) => { g.period = "2026-11-10T07:01:47Z"; }],
    ["conflicting end", (_, c, g) => { g.as_of = "2026-12-07T23:35:59Z"; }],
  ]) {
    const { sources, overview, ranking } = cumulativeLedgerFixture();
    const rows = overview.data.runtime_rows;
    change(rows[1], rows[1].performance_context, overview.data.summary.pnl_groups[0], rows);
    assert.ok(assessWire(sources, overview, ranking).some((x) => x.startsWith("group[0]:")), label);
  }
});

test("cumulative ledger cannot reuse a runtime across groups or infer mixed windows from wire", () => {
  const { doc, sources, overview, ranking } = cumulativeLedgerFixture();
  const single = deployedReturnOnCapitalFixture().sources.pnl_groups[1];
  single.period_end_at = single.as_of = sources.rows[1].pnl_period_end_at;
  sources.pnl_groups.push({ ...single, member_runtime_ids: [sources.rows[1].runtime_id] });
  overview.data.summary.pnl_groups.push(single);
  assert.throws(() => validateInput(doc), /unique group/);
  assert.ok(assessWire(sources, overview, ranking).includes("group[1]:wire_stale_or_unbacked"));
  sources.pnl_groups.pop();
  overview.data.summary.pnl_groups.pop();
  overview.data.summary.pnl_groups[0].member_runtime_ids = sources.pnl_groups[0].member_runtime_ids;
  delete sources.pnl_groups[0].member_runtime_ids;
  assert.ok(assessWire(sources, overview, ranking).includes("group[0]:wire_stale_or_unbacked"));
});

// #9530 names the ledger members. #9491 reports runtime counts and the
// carry basis on individual stale books, without listing IDs in the subtotal.
function pausedPaperFixture(staleCount = 1) {
  const fixture = cumulativeLedgerFixture();
  const { sources, overview, ranking } = fixture;
  const provenance = { source_status: "stale", stale_runtime_count: staleCount };
  Object.assign(sources.pnl_groups[0], provenance);
  Object.assign(overview.data.summary.pnl_groups[0], provenance, { covered_runtime_count: 3, eligible_runtime_count: 3 });
  for (const [i, row] of sources.rows.slice(0, staleCount).entries()) {
    Object.assign(row, { source_status: "stale", return_on_capital: null, fill_rate_state: "stale" });
    Object.assign(overview.data.runtime_rows[i].performance_context, {
      source_status: "stale", pnl_carry_basis: "flat_ledger_book_market_input_paused",
      staleness: { is_stale: true, status: "stale" },
    });
    for (const block of ranking.data.items) {
      if (!block.items.some((item) => item.runtime_id === row.runtime_id)) continue;
      block.items = block.items.filter((item) => item.runtime_id !== row.runtime_id);
      if (block.metric === "pnl") block.items.forEach((item, index) => { item.rank = index + 1; });
      block.eligible_item_count--;
      block.missing_metric_count++;
      block.missing_metric_runtime_ids.push(row.runtime_id);
    }
  }
  return fixture;
}

test("paused paper ledger keeps a proven mixed-age subtotal out of all current rankings", async () => {
  const fixture = pausedPaperFixture();
  validateInput(fixture.doc);
  const out = await runPulseFixture({ ledger: fixture });
  assert.deepEqual(out.failures, []);
  assert.equal(out.pass, true);
  assert.deepEqual(out.blocked_writes, []);
  assert.deepEqual(out.runs.map((r) => [r.locale, r.width]), [["zh-TW", 1440], ["zh-TW", 390], ["en-US", 1440]]);
  const ranked = cumulativeLedgerFixture().ranking;
  assert.ok(assessWire(fixture.sources, fixture.overview, ranked).includes("rankings_unverified_scope"));
});

test("Root 52685981233 paper values support 3/3 and exclude a degraded peer from the 2/3 subtotal", () => {
  const { doc, sources, overview, ranking } = pausedPaperFixture(3);
  const data = overview.data;
  // Economic facts from #9530, with synthetic identities and binding IDs.
  const amounts = [16661.588125, 1905.277125, -588.754687];
  for (const [i, row] of sources.rows.entries()) {
    const wire = data.runtime_rows[i];
    row.pnl = wire.telemetry_summary.metrics.pnl = amounts[i];
    row.ledger_fill_count = wire.performance_context.ledger_fill_count = [10, 8, 6][i];
    row.pnl_period = row.pnl_period_start_at = wire.performance_context.pnl_period_start_at =
      ["2026-11-10T07:01:46Z", "2026-11-10T07:01:48Z", "2026-11-10T07:01:47Z"][i];
  }
  const group = sources.pnl_groups[0], wireGroup = data.summary.pnl_groups[0];
  group.value = wireGroup.value = 17978.110563;
  validateInput(doc);
  assert.deepEqual(assessWire(sources, overview, ranking), []);

  group.member_runtime_ids = sources.rows.slice(1).map((r) => r.runtime_id);
  for (const g of [group, wireGroup]) {
    g.period = g.period_start_at = sources.rows[2].pnl_period;
    g.period_end_at = g.as_of = sources.rows[2].pnl_period_end_at;
    g.stale_runtime_count = g.covered_persona_count = 2;
    g.value = amounts[1] + amounts[2];
  }
  wireGroup.covered_runtime_count = 2;
  validateInput(doc);
  assert.ok(assessWire(sources, overview, ranking).includes("row[0]:pnl_carry_basis"));
  delete data.runtime_rows[0].performance_context.pnl_carry_basis;
  assert.deepEqual(assessWire(sources, overview, ranking), []);
  data.runtime_rows[0].deployment_stage = "live";
  assert.ok(assessWire(sources, overview, ranking).includes("group[0]:wire_stale_or_unbacked"));
});

test("carried paper totals tolerate summation order but reject a one-millionth change", () => {
  const { doc, sources, overview, ranking } = pausedPaperFixture(3);
  const { runtime_rows: rows, summary } = overview.data;
  for (const [i, row] of sources.rows.entries()) row.pnl = rows[i].telemetry_summary.metrics.pnl = [0.1, 0.2, 0.3][i];
  const witness = sources.pnl_groups[0], wire = summary.pnl_groups[0];
  witness.value = sources.rows.reduce((sum, row) => sum + row.pnl, 0);
  wire.value = rows.reverse().reduce((sum, row) => sum + row.telemetry_summary.metrics.pnl, 0);
  assert.notEqual(wire.value, witness.value);
  validateInput(doc);
  assert.deepEqual(assessWire(sources, overview, ranking), []);

  wire.value += 1e-6;
  assert.ok(assessWire(sources, overview, ranking).includes("group[0]:wire_scope_sum"));
});

test("carried zero is measured, distinct persona coverage need not equal runtime coverage", () => {
  const { doc, sources, overview, ranking } = pausedPaperFixture(3);
  const data = overview.data;
  sources.rows[2].persona_id = data.runtime_rows[2].persona_id = sources.rows[1].persona_id;
  data.summary.operator_scope.persona_count = 2;
  data.summary.operator_scope.by_stage.paper.persona_count = 2;
  for (const [i, row] of sources.rows.entries()) row.pnl = data.runtime_rows[i].telemetry_summary.metrics.pnl = 0;
  for (const g of [sources.pnl_groups[0], data.summary.pnl_groups[0]])
    Object.assign(g, { value: 0, covered_persona_count: 2, eligible_persona_count: 2 });
  validateInput(doc);
  data.runtime_rows.reverse();
  assert.deepEqual(assessWire(sources, overview, ranking), []);
  const g = sources.pnl_groups[0];
  const card = `模擬交易 TWD 按市價估值的帳本損益 歷史損益小計 · 估值時間 ${g.as_of} TWD 0.00 涵蓋 2/2 ${g.period} 至 ${g.as_of}`;
  const check = (...cards) => assessOverview(sources, { ...snapshot(), groups: cards, subtotals: cards }, "zh-TW")
    .filter((f) => /group|subtotal/.test(f));
  assert.deepEqual(check(card), []);
  for (const fake of [
    card.replace("0.00", "8.00"), card.replace("TWD 0.00", "USD 0.00"), card.replace("歷史損益小計", ""),
    card.replace(g.as_of, g.period), card.replace("模擬交易", "實盤交易"), card.replace("2/2", "2/3"),
  ]) assert.ok(check(fake).length > 0, fake);
  assert.ok(check(card, card).includes("unverified_comparable_subtotal"));
});

test("paused ledger requires independent stale measurements, exact counts, members and economic bounds", () => {
  for (const [name, mutate] of [
    ["no status", (g) => { delete g.source_status; }],
    ["missing count", (g) => { delete g.stale_runtime_count; }],
    ["zero count", (g) => { g.stale_runtime_count = 0; }],
    ["wrong count", (g) => { g.stale_runtime_count = 2; }],
    ["no members", (g) => { delete g.member_runtime_ids; }],
    ["duplicate member", (g) => g.member_runtime_ids.push("r-hy")],
    ["missing stale member", (g) => g.member_runtime_ids.pop()],
    ["not stale", (_, r) => { r.source_status = "available"; }],
    ["unavailable", (_, r) => { r.source_status = "unavailable"; }],
    ["missing measurement", (_, r) => { r.pnl = null; }],
    ["current return", (_, r) => { r.return_on_capital = 0; }],
    ["live", (g, _, rows) => { g.stage = "live"; rows.forEach((r) => { r.stage = "live"; }); }],
    ["canary", (g, _, rows) => { g.stage = "canary"; rows.forEach((r) => { r.stage = "canary"; }); }],
    ["wrong currency", (g) => { g.currency = "USD"; }],
    ["wrong definition", (g) => { g.pnl_definition = "realized_only"; }],
    ["bad bounds", (g) => { g.period_end_at = g.as_of = "2026-12-18T00:00:00Z"; }],
    ["wrong value", (g) => { g.value++; }],
    ["duplicate scope", (g, _, rows, groups) => groups.push({ ...g, source_status: "available", stale_runtime_count: 0 })],
  ]) {
    const { doc, sources } = pausedPaperFixture();
    mutate(sources.pnl_groups[0], sources.rows[0], sources.rows, sources.pnl_groups);
    assert.throws(() => validateInput(doc), /invalid input/, name);
  }
});

test("wire cannot supply missing proof or exchange carried and fresh members", () => {
  for (const [name, mutate] of [
    ["missing carry", (c) => { delete c.pnl_carry_basis; }],
    ["fake basis", (c) => { c.pnl_carry_basis = "paused"; }],
    ["unavailable", (c) => { c.source_status = "unavailable"; }],
    ["unavailable staleness", (c) => { c.staleness.status = "unavailable"; }],
    ["unproven peer", (_, g, peer) => { peer.metric_reasons = { pnl_comparison: "ledger_book_unverified" }; }],
    ["fresh peer stale", (_, g, peer) => { peer.staleness.is_stale = true; }],
    ["swapped carry", (c, g, peer) => {
      Object.assign(peer, { source_status: "stale", pnl_carry_basis: c.pnl_carry_basis });
      delete c.pnl_carry_basis;
      c.source_status = "available";
    }],
    ["unmarked group", (_, g) => { delete g.source_status; }],
    ["count", (_, g) => { g.stale_runtime_count++; }],
    ["member list", (_, g) => { g.member_runtime_ids = ["r-hy"]; }],
    ["scope", (_, g) => { g.stage = "canary"; }],
    ["wrong time", (_, g) => { g.as_of = g.period; }],
    ["wrong currency", (c) => { c.pnl_currency = "USD"; }],
    ["wrong runtime count", (_, g) => { g.covered_runtime_count--; }],
    ["missing runtime denominator", (_, g) => { delete g.eligible_runtime_count; }],
    ["persona denominator", (_, g) => { g.eligible_persona_count++; }],
    ["fake subtotal", (_, g) => { g.value = 0; }],
    ["duplicate group", (_, g, peer, data) => data.summary.pnl_groups.push({ ...g })],
    ["misbound persona", (_, g, peer, data) => { data.runtime_rows[0].persona_id = "other"; }],
  ]) {
    const { sources, overview, ranking } = pausedPaperFixture();
    const data = overview.data;
    mutate(data.runtime_rows[0].performance_context, data.summary.pnl_groups[0], data.runtime_rows[1].performance_context, data);
    assert.ok(assessWire(sources, overview, ranking).length > 0, name);
  }
  const { sources, overview, ranking } = cumulativeLedgerFixture();
  Object.assign(overview.data.summary.pnl_groups[0], { source_status: "stale", stale_runtime_count: 1 });
  assert.ok(assessWire(sources, overview, ranking).includes("unverified_comparable_subtotal"));
});
