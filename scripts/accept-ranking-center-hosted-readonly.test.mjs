import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { assess, assessRenderedTab, checkFrontend, expectedFormulaForTab, readQuarterly, run, validateInput } from "./accept-ranking-center-hosted-readonly.mjs";

const row = (id, rank, state = "paper_owner") => ({ persona_id: id, id, name: `N-${id}`, rank, state, stage: state === "retired" ? "retired" : "running" });
const rolling = (items, fv = "pm12-return-on-capital-v2") => ({ data: { ranking_snapshot_id: "snap-1", items: [{ criteria: "overall", ranking_id: "persona-league-overall", formula_version: fv, items }] } });
const quarterly = (items) => ({ data: { items } });
const formula = { data: { version: "pm12-return-on-capital-v2" } };
const TRADERS = [row("hengyue", 1), row("chengchuan", 2), row("qinghe", 3)];
const RETIRED = [row("probe-1", null, "retired"), row("probe-2", null, "retired")];
const expected = { trading_persona_ids: ["hengyue", "chengchuan", "qinghe"] };

test("accepts trading personas ranked on both tabs, retired unranked, matching formula", () => {
  const r = assess({ rolling: rolling([...TRADERS, ...RETIRED]), quarterly: quarterly([...TRADERS, ...RETIRED]), formula, expected });
  assert.equal(r.accepted, true, r.failures.join("; "));
  assert.equal(r.summary.rolling_ranked, 3);
  assert.equal(r.summary.retired_with_rank, 0);
  assert.equal(r.summary.formula_version, "pm12-return-on-capital-v2");
});

test("2026-12-01 hosted shape (every rank null) fails: no ranked trading persona", () => {
  const all = [...TRADERS.map((t) => row(t.id, null)), ...RETIRED];
  const r = assess({ rolling: rolling(all), quarterly: quarterly(all), formula, expected });
  assert.equal(r.accepted, false);
  assert.match(r.failures.join("\n"), /has no backend rank/);
});

test("a retired persona with a rank fails", () => {
  const r = assess({ rolling: rolling([row("probe-1", 1, "retired"), ...TRADERS.map((t) => ({ ...t, rank: t.rank + 1 }))]), quarterly: quarterly(TRADERS), formula, expected });
  assert.equal(r.accepted, false);
  assert.match(r.failures.join("\n"), /retired persona\(s\) carry a rank: probe-1/);
});

test("rank mismatch between tabs, wrong order and duplicates fail", () => {
  const swapped = [row("hengyue", 2), row("chengchuan", 1), row("qinghe", 3)];
  assert.match(assess({ rolling: rolling(TRADERS), quarterly: quarterly(swapped), formula, expected }).failures.join("\n"), /rank differs between tabs/);
  assert.match(assess({ rolling: rolling(swapped), quarterly: quarterly(TRADERS), formula, expected }).failures.join("\n"), /not in backend rank order/);
  assert.match(assess({ rolling: rolling([row("a", 1), row("b", 1)]), quarterly: quarterly([row("a", 1), row("b", 1)]), formula }).failures.join("\n"), /duplicate rank/);
});

test("formula version must be served and equal on the rolling tab", () => {
  assert.match(assess({ rolling: rolling(TRADERS, "pm12-default-v1"), quarterly: quarterly(TRADERS), formula, expected }).failures.join("\n"), /rolling uses pm12-default-v1 but pm12-return-on-capital-v2 is published/);
  assert.match(assess({ rolling: rolling(TRADERS), quarterly: quarterly(TRADERS), formula: { data: {} }, expected }).failures.join("\n"), /no formula version/);
});

test("validateInput rejects missing credentials and malformed expectations", () => {
  assert.deepEqual(validateInput({ profile: { client_id: "a", client_secret: "b" }, expected }), [])
  assert.ok(validateInput({ profile: { client_id: "a", client_secret: "b" } }).length > 0, "witness required");
  assert.ok(validateInput({ profile: { client_id: "a", client_secret: "b" }, expected: { trading_persona_ids: [] } }).length > 0);
  assert.ok(validateInput({}).length > 0);
  assert.ok(validateInput({ profile: { client_id: "a", client_secret: "b" }, expected: { trading_persona_ids: [1] } }).length > 0);
});

function fakeFetch({ pages, rankingsBody = rolling([...TRADERS, ...RETIRED]), loginOk = true }) {
  const calls = [];
  const impl = async (url, init = {}) => {
    const u = new URL(url);
    calls.push({ method: init.method ?? "GET", path: u.pathname + u.search });
    const json = (body, ok = true, status = 200) => ({ ok, status, json: async () => body });
    if (u.pathname === "/bff/auth/dev-login") return loginOk ? json({ access_token: "tok" }) : json({}, false, 401);
    if (u.pathname.endsWith("/persona-league/rankings")) return json(rankingsBody);
    if (u.pathname.endsWith("/quarterly-ranking/formula")) return json(formula);
    if (u.pathname.endsWith("/quarterly-ranking")) {
      const token = u.searchParams.get("page_token") ?? "";
      const page = pages[token];
      return json({ data: { items: page.items }, page_info: { next_page_token: page.next } });
    }
    return json({}, false, 404);
  };
  return { impl, calls };
}

test("follows quarterly next_page_token so a persona on page 2 is not missed", async () => {
  const { impl, calls } = fakeFetch({ pages: { "": { items: [TRADERS[0], ...RETIRED], next: "20" }, 20: { items: [TRADERS[1], TRADERS[2]], next: null } } });
  const merged = await readQuarterly(impl, "https://x", "tok");
  assert.equal(merged.data.items.length, 5);
  assert.equal(calls.length, 2);
});

test("run: only the login is a write; writes exactly one sanitized result file; never the secret", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rank-probe-"));
  const outPath = path.join(dir, "out", "result.json");
  const { impl, calls } = fakeFetch({ pages: { "": { items: [...TRADERS, ...RETIRED], next: null } } });
  const out = await run({ input: { profile: { client_id: "cid", client_secret: "s3cret" }, expected }, fetchImpl: impl, base: "https://x", outPath, frontend: async () => [], now: () => new Date("2026-12-02T00:00:00Z") });
  assert.equal(out.exitCode, 0, JSON.stringify(out.result?.failures));
  assert.deepEqual(calls.filter((c) => c.method !== "GET").map((c) => c.path), ["/bff/auth/dev-login"]);
  assert.deepEqual(fs.readdirSync(dir), ["out"]);
  const text = fs.readFileSync(outPath, "utf8");
  assert.ok(!text.includes("s3cret") && !text.includes("tok") && !text.includes("cid"));
  assert.equal(JSON.parse(text).accepted, true);
  fs.rmSync(dir, { recursive: true, force: true });
});

test("run: failed login and invalid input exit 2 without reading rankings", async () => {
  const { impl, calls } = fakeFetch({ pages: {}, loginOk: false });
  assert.equal((await run({ input: { profile: { client_id: "a", client_secret: "b" }, expected }, fetchImpl: impl, base: "https://x" })).exitCode, 2);
  assert.equal(calls.length, 1);
  assert.equal((await run({ input: {}, fetchImpl: impl, base: "https://x" })).exitCode, 2);
});

test("run: measured failure exits 1", async () => {
  const all = [...TRADERS.map((t) => row(t.id, null)), ...RETIRED];
  const { impl } = fakeFetch({ pages: { "": { items: all, next: null } }, rankingsBody: rolling(all) });
  assert.equal((await run({ input: { profile: { client_id: "a", client_secret: "b" }, expected }, fetchImpl: impl, base: "https://x", frontend: async () => [] })).exitCode, 1);
});

test("unrelated ranked personas with no witness present are not accepted (no empty-witness pass)", () => {
  const r = assess({ rolling: rolling([row("unrelated-a", 1)]), quarterly: quarterly([row("unrelated-b", 1)]), formula });
  assert.equal(r.accepted, false);
  assert.match(r.failures.join("\n"), /no trading-persona witness/);
  const r2 = assess({ rolling: rolling([row("unrelated-a", 1)]), quarterly: quarterly([row("unrelated-b", 1)]), formula, expected });
  assert.equal(r2.accepted, false);
  assert.match(r2.failures.join("\n"), /trading persona hengyue has no backend rank/);
});

test("a witness missing from one tab or ranked differently fails", () => {
  const r = assess({ rolling: rolling(TRADERS), quarterly: quarterly(TRADERS.slice(0, 2)), formula, expected });
  assert.match(r.failures.join("\n"), /quarterly: trading persona qinghe has no backend rank/);
});

test("run without a frontend checker is not accepted", async () => {
  const { impl } = fakeFetch({ pages: { "": { items: [...TRADERS, ...RETIRED], next: null } } });
  const out = await run({ input: { profile: { client_id: "a", client_secret: "b" }, expected }, fetchImpl: impl, base: "https://x" });
  assert.equal(out.exitCode, 1);
  assert.match(out.result.failures.join("\n"), /rendered-tab assertions were not run/);
});

test("assessRenderedTab: witness must be listed with its rank; retired must not carry a rank; no empty-state claim", () => {
  const w = [{ persona_id: "h", name: "衡岳", rolling_rank: 1, quarterly_rank: 1 }];
  assert.deepEqual(assessRenderedTab("rolling", "#1 衡岳 NT$843.08", w, ["probe"]), []);
  assert.match(assessRenderedTab("rolling", "衡岳 NT$843.08", w).join(), /does not list 衡岳 with #1/);
  assert.match(assessRenderedTab("quarterly", "#1 衡岳\n#2 probe", w, ["probe"]).join(), /retired persona probe is rendered with a rank/);
  assert.match(assessRenderedTab("quarterly", "#1 衡岳 No Live Rows Loaded", w).join(), /No Live Rows Loaded/);
  assert.deepEqual(assessRenderedTab("rolling", "#1 衡岳 pm12-return-on-capital-v2", w, [], "pm12-return-on-capital-v2"), []);
  assert.match(assessRenderedTab("rolling", "#1 衡岳", w, [], "pm12-return-on-capital-v2").join(), /does not show the rankings formula_version pm12-return-on-capital-v2/);
  assert.match(assessRenderedTab("quarterly", "#1 衡岳", w, [], "pm12-return-on-capital-v2").join(), /does not show the formula endpoint version pm12-return-on-capital-v2/);
});

test("checkFrontend checks rolling tab against rankings formula_version and quarterly tab against formula endpoint version", async () => {
  const summary = {
    rolling_formula_version: "rolling-v2",
    formula_version: "quarterly-v3",
    witness_personas: [{ persona_id: "h", name: "衡岳", rolling_rank: 1, quarterly_rank: 1 }],
  };
  assert.equal(expectedFormulaForTab("rolling", summary), "rolling-v2");
  assert.equal(expectedFormulaForTab("quarterly", summary), "quarterly-v3");

  const fakeChromium = (tabTexts) => ({
    launch: async () => ({
      newContext: async () => {
        let currentTab = "";
        return {
          addInitScript: async () => {},
          route: async () => {},
          newPage: async () => ({
            setDefaultTimeout: () => {},
            goto: async (url) => { currentTab = new URL(url).searchParams.get("tab") ?? ""; },
            getByText: () => ({ first: () => ({ waitFor: async () => {} }) }),
            evaluate: async () => tabTexts[currentTab] ?? "",
          }),
          close: async () => {},
        };
      },
      close: async () => {},
    }),
  });

  // Matches each tab's own source version => passes.
  assert.deepEqual(
    await checkFrontend({
      chromium: fakeChromium({ rolling: "#1 衡岳 rolling-v2", quarterly: "#1 衡岳 quarterly-v3" }),
      token: "tok",
      summary,
    }),
    [],
  );

  // Swapped versions => both tabs fail against their respective authoritative sources.
  const swapped = await checkFrontend({
    chromium: fakeChromium({ rolling: "#1 衡岳 quarterly-v3", quarterly: "#1 衡岳 rolling-v2" }),
    token: "tok",
    summary,
  });
  assert.equal(swapped.length, 2);
  assert.match(swapped[0], /rolling:.*rankings formula_version rolling-v2/);
  assert.match(swapped[1], /quarterly:.*formula endpoint version quarterly-v3/);
});
