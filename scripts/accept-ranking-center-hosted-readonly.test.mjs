import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { chromium } from "@playwright/test";
import {
  ALLOWED_WRITE_PATHS,
  assess,
  assessRenderedTab,
  checkFrontend,
  classifyRequest,
  expectedFormulaForTab,
  readQuarterly,
  run,
  validateInput,
} from "./accept-ranking-center-hosted-readonly.mjs";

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

test("formula version must be served by each authoritative source independently (differing versions accepted)", () => {
  const differing = assess({
    rolling: rolling(TRADERS, "rolling-v2"),
    quarterly: quarterly(TRADERS),
    formula: { data: { version: "quarterly-v3" } },
    expected,
  });
  assert.equal(differing.accepted, true, differing.failures.join("; "));
  assert.equal(differing.summary.rolling_formula_version, "rolling-v2");
  assert.equal(differing.summary.formula_version, "quarterly-v3");

  assert.match(
    assess({ rolling: rolling(TRADERS, null), quarterly: quarterly(TRADERS), formula, expected }).failures.join("\n"),
    /rolling: the backend served no formula_version/,
  );
  assert.match(
    assess({ rolling: rolling(TRADERS), quarterly: quarterly(TRADERS), formula: { data: {} }, expected }).failures.join("\n"),
    /formula: the backend served no formula version/,
  );
});

test("classifyRequest enforces read-only guard and FE/BFF origin boundary", () => {
  const scope = { feOrigin: "https://app.dev.mvl-cap.tw", bffOrigin: "https://api.dev.mvl-cap.tw" };
  assert.equal(classifyRequest("GET", "/management/rankings", scope.feOrigin, scope), "allow");
  assert.equal(classifyRequest("GET", "/bff/management/persona-league/rankings", scope.bffOrigin, scope), "allow");
  assert.equal(classifyRequest("HEAD", "/bff/me", scope.bffOrigin, scope), "allow");
  assert.equal(classifyRequest("OPTIONS", "/bff/auth/dev-login", scope.bffOrigin, scope), "allow");
  for (const p of ALLOWED_WRITE_PATHS) {
    assert.equal(classifyRequest("POST", p, scope.bffOrigin, scope), "allow");
    assert.equal(classifyRequest("POST", p, scope.feOrigin, scope), "block");
  }
  assert.equal(classifyRequest("POST", "/bff/management/quarterly-ranking/recommendations", scope.bffOrigin, scope), "block");
  assert.equal(classifyRequest("PUT", "/bff/management/persona-league/rankings", scope.bffOrigin, scope), "block");
  assert.equal(classifyRequest("DELETE", "/bff/personas/1", scope.bffOrigin, scope), "block");
  assert.equal(classifyRequest("GET", "/evil", "https://evil.example", scope), "block");
});

test("validateInput rejects missing credentials and malformed expectations", () => {
  assert.deepEqual(validateInput({ profile: { client_id: "a", client_secret: "b" }, expected }), [])
  assert.ok(validateInput({ profile: { client_id: "a", client_secret: "b" } }).length > 0, "witness required");
  assert.ok(validateInput({ profile: { client_id: "a", client_secret: "b" }, expected: { trading_persona_ids: [] } }).length > 0);
  assert.ok(validateInput({}).length > 0);
  assert.ok(validateInput({ profile: { client_id: "a", client_secret: "b" }, expected: { trading_persona_ids: [1] } }).length > 0);
});

function fakeFetch({ pages, rankingsBody = rolling([...TRADERS, ...RETIRED]), formulaBody = formula, loginOk = true }) {
  const calls = [];
  const impl = async (url, init = {}) => {
    const u = new URL(url);
    calls.push({ method: init.method ?? "GET", path: u.pathname + u.search });
    const json = (body, ok = true, status = 200) => ({ ok, status, json: async () => body });
    if (u.pathname === "/bff/auth/dev-login") return loginOk ? json({ access_token: "tok" }) : json({}, false, 401);
    if (u.pathname.endsWith("/persona-league/rankings")) return json(rankingsBody);
    if (u.pathname.endsWith("/quarterly-ranking/formula")) return json(formulaBody);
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
  fs.mkdirSync(os.tmpdir(), { recursive: true });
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
  assert.match(assessRenderedTab("quarterly", "#1 衡岳\n#2\nprobe", w, ["probe"]).join(), /retired persona probe is rendered with a rank/);
  assert.deepEqual(assessRenderedTab("quarterly", "#1 衡岳\n未排名\nprobe", w, ["probe"]), []);
  assert.match(assessRenderedTab("quarterly", "#1 衡岳 No Live Rows Loaded", w).join(), /No Live Rows Loaded/);
  assert.deepEqual(assessRenderedTab("rolling", "#1 衡岳 pm12-return-on-capital-v2", w, [], "pm12-return-on-capital-v2"), []);
  assert.match(assessRenderedTab("rolling", "#1 衡岳", w, [], "pm12-return-on-capital-v2").join(), /does not show the rankings formula_version pm12-return-on-capital-v2/);
  assert.match(assessRenderedTab("quarterly", "#1 衡岳", w, [], "pm12-return-on-capital-v2").join(), /does not show the formula endpoint version pm12-return-on-capital-v2/);
});

test("assessRenderedTab: rejects rank prefix collisions (#10/#20/#30 for ranks 1/2/3) and cross-row mismatches on both tabs", () => {
  const three = [
    { persona_id: "hengyue", name: "衡岳", rolling_rank: 1, quarterly_rank: 1 },
    { persona_id: "chengchuan", name: "澄川", rolling_rank: 2, quarterly_rank: 2 },
    { persona_id: "qinghe", name: "青禾", rolling_rank: 3, quarterly_rank: 3 },
  ];
  for (const tab of ["rolling", "quarterly"]) {
    // Direct reproduction: #10 / #20 / #30 must NOT pass for ranks 1 / 2 / 3.
    const singleLine = assessRenderedTab(tab, "#10 衡岳 NT$843.08\n#20 澄川 NT$436.05\n#30 青禾 NT$124.09", three);
    assert.equal(singleLine.length, 3, `${tab}: single-line prefix collision must fail all 3`);
    assert.match(singleLine.join("\n"), /衡岳 with #1/);
    assert.match(singleLine.join("\n"), /澄川 with #2/);
    assert.match(singleLine.join("\n"), /青禾 with #3/);

    // Tab-separated table text (rolling and quarterly column layouts) with prefix collisions.
    const tabText = tab === "rolling"
      ? "#10\t衡岳\tA 級\n#20\t澄川\tA 級\n#30\t青禾\tB 級"
      : "#10\t·\t—\t衡岳\tA 級\n#20\t1\t▼ 1\t澄川\tA 級\n#30\t3\t—\t青禾\tB 級";
    assert.equal(assessRenderedTab(tab, tabText, three).length, 3, `${tab}: table-text prefix collision must fail all 3`);

    // Multiline prefix collision (#10\n衡岳, #20\n澄川, #30\n青禾).
    const multiline = "#10\n衡岳\n#20\n澄川\n#30\n青禾";
    assert.equal(assessRenderedTab(tab, multiline, three).length, 3, `${tab}: multiline prefix collision must fail all 3`);

    // Structured DOM tableRows with prefix collisions.
    const tableRows = tab === "rolling"
      ? [["#10", "衡岳\n• 角色艦隊"], ["#20", "澄川\n• 角色艦隊"], ["#30", "青禾\n• 角色艦隊"]]
      : [["#10", "·", "—", "衡岳\n• 角色艦隊"], ["#20", "1", "▼ 1", "澄川\n• 角色艦隊"], ["#30", "3", "—", "青禾\n• 角色艦隊"]];
    assert.equal(assessRenderedTab(tab, tabText, three, [], null, { tableRows }).length, 3, `${tab}: DOM tableRows prefix collision must fail all 3`);
  }

  // Swapped rows, same-line multi-row, unranked leak, secondary rank token, and persona name prefix collision all fail.
  const pair = three.slice(0, 2);
  assert.equal(assessRenderedTab("rolling", "#1 澄川\n#2 衡岳", pair).length, 2);
  assert.equal(assessRenderedTab("rolling", "#1 澄川 #2 衡岳", pair).length, 2);
  assert.equal(assessRenderedTab("quarterly", "#1\n澄川\n#2\n衡岳", pair).length, 2);
  assert.match(assessRenderedTab("rolling", "#1 澄川\n未排名\n衡岳", [pair[0]]).join("\n"), /衡岳 with #1/);
  assert.match(assessRenderedTab("rolling", "#10 衡岳 (vs #1)", [pair[0]]).join("\n"), /衡岳 with #1/);
  assert.match(assessRenderedTab("rolling", "#1 衡岳2 NT$843.08", [pair[0]]).join("\n"), /衡岳 with #1/);

  // Exact multi-digit rank #10 passes for rank 10, while #100 fails for rank 10.
  const rankTen = [{ persona_id: "hengyue", name: "衡岳", rolling_rank: 10, quarterly_rank: 10 }];
  assert.deepEqual(assessRenderedTab("rolling", "#10 衡岳 NT$843.08", rankTen), []);
  assert.match(assessRenderedTab("rolling", "#100 衡岳 NT$843.08", rankTen).join("\n"), /衡岳 with #10/);
});

test("assessRenderedTab: retains valid table whitespace and multiline row handling on both tabs", () => {
  const three = [
    { persona_id: "hengyue", name: "衡岳", rolling_rank: 1, quarterly_rank: 1 },
    { persona_id: "chengchuan", name: "澄川", rolling_rank: 2, quarterly_rank: 2 },
    { persona_id: "qinghe", name: "青禾", rolling_rank: 3, quarterly_rank: 3 },
  ];

  // Rolling tab innerText with tabs and wrapped persona sub-links.
  const rollingInnerText = [
    "公式版本 rolling-v2",
    "#1\t衡岳",
    "• 角色艦隊 • 績效中心\tA 級\t+0.84%\tNT$843.08",
    "#2\t澄川",
    "• 角色艦隊 • 績效中心\tA 級\t+0.44%\tNT$436.05",
    "#3\t青禾",
    "• 角色艦隊 • 績效中心\tB 級\t+0.12%\tNT$124.09",
    "未排名",
    "退役探針1\t未分級\t已退役",
  ].join("\n");
  assert.deepEqual(assessRenderedTab("rolling", rollingInnerText, three, ["退役探針1"], "rolling-v2"), []);

  // Quarterly tab innerText with intermediate prevRank and delta columns.
  const quarterlyInnerText = [
    "公式版本 quarterly-v3",
    "#1\t·\t—\t衡岳",
    "• 角色艦隊 • 績效中心 • 交易旅程\tA 級\t92.5\tNT$843.08",
    "#2\t1\t▼ 1\t澄川",
    "• 角色艦隊 • 績效中心 • 交易旅程\tA 級\t84.0\tNT$436.05",
    "#3\t4\t▲ 1\t青禾",
    "• 角色艦隊 • 績效中心 • 交易旅程\tB 級\t76.2\tNT$124.09",
    "未排名",
    "退役探針1\t無資料\t已退役",
  ].join("\n");
  assert.deepEqual(assessRenderedTab("quarterly", quarterlyInnerText, three, ["退役探針1"], "quarterly-v3"), []);

  // Multiline cells (rank and persona on consecutive lines with indentation/whitespace).
  assert.deepEqual(
    assessRenderedTab("rolling", "#1 \n  衡岳  \nNT$843.08\n#2\n  澄川\nNT$436.05\n#3\n  青禾\nNT$124.09", three),
    [],
  );
  assert.deepEqual(
    assessRenderedTab("quarterly", "#1\n·\n—\n衡岳\n#2\n1\n▼ 1\n澄川\n#3\n4\n▲ 1\n青禾", three),
    [],
  );

  // Structured DOM tableRows with leading/trailing whitespace and multiline persona cells.
  assert.deepEqual(
    assessRenderedTab("quarterly", "公式版本 quarterly-v3", three, ["退役探針1"], "quarterly-v3", {
      tableRows: [
        ["  #1 \n", "·", "—", "衡岳\n• 角色艦隊 • 績效中心"],
        ["\n#2  ", "1", "▼ 1", "澄川\n• 角色艦隊 • 績效中心"],
        [" #3 ", "4", "▲ 1", "青禾\n• 角色艦隊 • 績效中心"],
        ["退役探針1", "無資料", "已退役", "尚無建議"],
      ],
    }),
    [],
  );
});

test("run accepts differing rolling vs quarterly formula versions when each tab renders its own source", async () => {
  const { impl } = fakeFetch({
    pages: { "": { items: [...TRADERS, ...RETIRED], next: null } },
    rankingsBody: rolling([...TRADERS, ...RETIRED], "rolling-v2"),
    formulaBody: { data: { version: "quarterly-v3" } },
  });
  let receivedArgs;
  const out = await run({
    input: { profile: { client_id: "cid", client_secret: "s3cret" }, expected },
    fetchImpl: impl,
    base: "https://api.example.test",
    fe: "https://app.example.test",
    frontend: async (args) => {
      receivedArgs = args;
      assert.equal(expectedFormulaForTab("rolling", args.summary), "rolling-v2");
      assert.equal(expectedFormulaForTab("quarterly", args.summary), "quarterly-v3");
      return [];
    },
  });
  assert.equal(out.exitCode, 0, JSON.stringify(out.result?.failures));
  assert.equal(out.result.accepted, true);
  assert.equal(out.result.summary.rolling_formula_version, "rolling-v2");
  assert.equal(out.result.summary.formula_version, "quarterly-v3");
  assert.equal(receivedArgs.profile.client_id, "cid");
  assert.equal(receivedArgs.fe, "https://app.example.test");
  assert.equal(receivedArgs.bff, "https://api.example.test");
});

/**
 * Spins up two real loopback HTTP servers (distinct FE and BFF origins) exercising the strict
 * browser cookie auth flow: sessionStorage bearer tokens are ignored/forbidden, browser GETs
 * require the HttpOnly cookie set by POST /bff/auth/dev-login, and read-only guard blocks
 * non-auth writes.
 */
async function startCookieAuthPair({
  rollingFormula = "rolling-v2",
  quarterlyFormula = "quarterly-v3",
  swapRenderedFormulas = false,
  triggerRogueWrite = false,
  renderRankMultiplier = 1,
  renderMode = "table",
} = {}) {
  const COOKIE_VALUE = "pantheon_dev_session=cookie-sess-ok";
  const NODE_TOKEN = "node-wire-token-secret";
  const bffRequests = [];
  const traders = [
    { persona_id: "hengyue", id: "hengyue", name: "衡岳", rank: 1, state: "paper_owner", stage: "running" },
    { persona_id: "chengchuan", id: "chengchuan", name: "澄川", rank: 2, state: "paper_owner", stage: "running" },
    { persona_id: "qinghe", id: "qinghe", name: "青禾", rank: 3, state: "paper_owner", stage: "running" },
  ];
  const retired = [
    { persona_id: "probe-1", id: "probe-1", name: "退役探針1", rank: null, state: "retired", stage: "retired" },
  ];
  const rollingPayload = {
    data: {
      ranking_snapshot_id: "snap-cookie-1",
      items: [{ criteria: "overall", ranking_id: "persona-league-overall", formula_version: rollingFormula, items: [...traders, ...retired] }],
    },
  };
  const quarterlyPages = {
    "": { data: { items: [traders[0], ...retired] }, page_info: { next_page_token: "page-2" } },
    "page-2": { data: { items: [traders[1], traders[2]] }, page_info: { next_page_token: null } },
  };
  const formulaPayload = { data: { version: quarterlyFormula } };

  let feOrigin = "";
  const bffServer = http.createServer(async (req, res) => {
    const url = new URL(req.url, "http://127.0.0.1");
    const origin = req.headers.origin || "";
    const cors = {
      ...(origin && origin === feOrigin ? { "Access-Control-Allow-Origin": origin, "Access-Control-Allow-Credentials": "true" } : {}),
      "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type,Accept,Authorization,X-Request-Id",
    };
    if (req.method === "OPTIONS") {
      res.writeHead(204, cors);
      res.end();
      return;
    }
    let rawBody = "";
    for await (const chunk of req) rawBody += chunk;
    bffRequests.push({
      method: req.method,
      path: url.pathname,
      search: url.search,
      origin,
      cookie: req.headers.cookie || "",
      authorization: req.headers.authorization || "",
    });
    const sendJson = (status, body, extra = {}) => {
      res.writeHead(status, { "Content-Type": "application/json", ...cors, ...extra });
      res.end(JSON.stringify(body));
    };

    if (req.method === "POST" && url.pathname === "/bff/auth/dev-login") {
      const parsed = JSON.parse(rawBody || "{}");
      if (parsed.client_id !== "viewer-id" || parsed.client_secret !== "viewer-s3cret") {
        return sendJson(401, { error: "invalid_credentials" });
      }
      return sendJson(
        200,
        { access_token: NODE_TOKEN, authenticated: true },
        { "Set-Cookie": `${COOKIE_VALUE}; Path=/; HttpOnly; SameSite=Lax` },
      );
    }
    if (req.method === "POST" && url.pathname === "/bff/logout") {
      return sendJson(200, { ok: true }, { "Set-Cookie": "pantheon_dev_session=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax" });
    }

    // Browser requests (carrying Origin) MUST authenticate strictly via the HttpOnly cookie
    // (never via Authorization injected from sessionStorage). Node wire fetches authenticate via Bearer.
    const isBrowserReq = Boolean(origin);
    const hasCookie = String(req.headers.cookie || "").includes(COOKIE_VALUE);
    const hasNodeBearer = req.headers.authorization === `Bearer ${NODE_TOKEN}`;
    if (isBrowserReq ? !hasCookie : !hasNodeBearer) {
      return sendJson(401, { error: "AUTH_REQUIRED" });
    }

    if (url.pathname === "/bff/me") {
      return sendJson(200, { data: { session: { authenticated: true, session_kind: "cookie" }, user: { id: "u-viewer" }, tenant: { id: "t-dev" }, roles: ["viewer"] } });
    }
    if (url.pathname === "/bff/auth/readiness") {
      return sendJson(200, { data: { ready: true, authReady: true, providerReady: true, auth: { mode: "strict", strict: true, stub: false, sessionKind: "cookie" } } });
    }
    if (url.pathname === "/bff/management/persona-league/rankings") return sendJson(200, rollingPayload);
    if (url.pathname === "/bff/management/quarterly-ranking/formula") return sendJson(200, formulaPayload);
    if (url.pathname === "/bff/management/quarterly-ranking") {
      const token = url.searchParams.get("page_token") ?? "";
      return sendJson(200, quarterlyPages[token] ?? { data: { items: [] }, page_info: { next_page_token: null } });
    }
    return sendJson(404, { error: "not_found" });
  });

  await new Promise((resolve) => bffServer.listen(0, "127.0.0.1", resolve));
  const bffOrigin = `http://127.0.0.1:${bffServer.address().port}`;

  const feHtml = `<!doctype html><html><body><main id="app">Verifying…</main><script>
    const BFF = ${JSON.stringify(bffOrigin)};
    const SWAP = ${JSON.stringify(swapRenderedFormulas)};
    const ROGUE_WRITE = ${JSON.stringify(triggerRogueWrite)};
    const RANK_MULT = ${JSON.stringify(renderRankMultiplier)};
    const RENDER_MODE = ${JSON.stringify(renderMode)};
    const app = document.getElementById("app");

    // Strict browser auth contract: persistent bearer storage is deliberately ignored and must stay empty.
    if (sessionStorage.getItem("pantheon.bff.bearerToken") !== null) {
      throw new Error("forbidden bearer token found in sessionStorage");
    }

    async function verifySession() {
      const [me, ready] = await Promise.all([
        fetch(BFF + "/bff/me", { credentials: "include" }),
        fetch(BFF + "/bff/auth/readiness", { credentials: "include" }),
      ]);
      return me.ok && ready.ok;
    }

    function renderRows(title, fv, items, tab) {
      const displayRank = (r) => "#" + String(r.rank * RANK_MULT);
      if (RENDER_MODE === "text") {
        const lines = items.map((r) => (r.rank != null ? displayRank(r) + " " + r.name : "未排名 " + r.name));
        app.innerText = [title, "公式版本 " + fv, ...lines].join("\\n");
        return;
      }
      const ranked = items.filter((r) => r.rank != null);
      const unranked = items.filter((r) => r.rank == null);
      const rankedRowsHtml = ranked.map((r) => {
        if (tab === "quarterly") {
          return "<tr><td>\\n  " + displayRank(r) + " \\n</td><td>·</td><td>—</td><td><a href='#'>" + r.name + "</a><div>• 角色艦隊 • 績效中心 • 交易旅程</div></td><td>NT$843.08</td></tr>";
        }
        return "<tr><td>\\n  " + displayRank(r) + " \\n</td><td><a href='#'>" + r.name + "</a><div>• 角色艦隊 • 績效中心</div></td><td>NT$843.08</td></tr>";
      }).join("");
      const unrankedRowsHtml = unranked.map((r) =>
        "<tr><td><a href='#'>" + r.name + "</a><div>• 角色艦隊</div></td><td>已退役</td></tr>"
      ).join("");
      app.innerHTML =
        "<h1>" + title + "</h1>" +
        "<p>公式版本 " + fv + "</p>" +
        "<table><tbody>" + rankedRowsHtml + "</tbody></table>" +
        "<h2>未排名</h2><table><tbody>" + unrankedRowsHtml + "</tbody></table>";
    }

    async function renderTab() {
      const tab = new URLSearchParams(location.search).get("tab") || "rolling";
      if (tab === "rolling") {
        const res = await fetch(BFF + "/bff/management/persona-league/rankings?criteria=overall", { credentials: "include" });
        if (!res.ok) { app.innerText = "Rolling HTTP " + res.status; return; }
        const body = await res.json();
        const group = body.data.items[0];
        const fv = SWAP ? ${JSON.stringify(quarterlyFormula)} : group.formula_version;
        renderRows("滾動排名", fv, group.items, "rolling");
        if (ROGUE_WRITE) {
          fetch(BFF + "/bff/management/quarterly-ranking/recommendations", {
            method: "POST",
            credentials: "include",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ rogue: true }),
          }).catch(() => {});
        }
        return;
      }
      const all = [];
      let pageToken = "";
      for (;;) {
        const qs = "page_size=200" + (pageToken ? "&page_token=" + encodeURIComponent(pageToken) : "");
        const res = await fetch(BFF + "/bff/management/quarterly-ranking?" + qs, { credentials: "include" });
        if (!res.ok) { app.innerText = "Quarterly HTTP " + res.status; return; }
        const body = await res.json();
        all.push(...body.data.items);
        if (!body.page_info?.next_page_token) break;
        pageToken = body.page_info.next_page_token;
      }
      const fRes = await fetch(BFF + "/bff/management/quarterly-ranking/formula", { credentials: "include" });
      if (!fRes.ok) { app.innerText = "Formula HTTP " + fRes.status; return; }
      const fBody = await fRes.json();
      const fv = SWAP ? ${JSON.stringify(rollingFormula)} : fBody.data.version;
      renderRows("季度排名", fv, all, "quarterly");
    }

    function renderLogin() {
      app.innerHTML = '<h1>Sign in</h1><form id="f"><input id="dev-account"><input id="dev-password" type="password"><button type="submit">Sign in</button></form>';
      document.getElementById("f").onsubmit = async (e) => {
        e.preventDefault();
        const res = await fetch(BFF + "/bff/auth/dev-login", {
          method: "POST",
          credentials: "include",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            grant_type: "client_credentials",
            client_id: document.getElementById("dev-account").value,
            client_secret: document.getElementById("dev-password").value,
            browser_session: true,
          }),
        });
        if (!res.ok) { app.innerText = "Login failed " + res.status; return; }
        if (await verifySession()) await renderTab();
      };
    }

    (async () => {
      if (await verifySession()) await renderTab();
      else renderLogin();
    })();
  </script></body></html>`;

  const feServer = http.createServer((_req, res) => {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    res.end(feHtml);
  });
  await new Promise((resolve) => feServer.listen(0, "127.0.0.1", resolve));
  feOrigin = `http://127.0.0.1:${feServer.address().port}`;

  return {
    feOrigin,
    bffOrigin,
    bffRequests,
    cookieValue: COOKIE_VALUE,
    close: async () => {
      feServer.closeAllConnections?.();
      bffServer.closeAllConnections?.();
      await new Promise((resolve) => feServer.close(resolve));
      await new Promise((resolve) => bffServer.close(resolve));
    },
  };
}

test("real Chromium: authenticates protected tabs via maintained browser cookie login, never writes sessionStorage bearer, and checks differing source formula versions", async () => {
  const pair = await startCookieAuthPair({ rollingFormula: "rolling-v2", quarterlyFormula: "quarterly-v3" });
  fs.mkdirSync(os.tmpdir(), { recursive: true });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rank-probe-real-"));
  const outPath = path.join(dir, "result.json");
  try {
    const out = await run({
      input: { profile: { client_id: "viewer-id", client_secret: "viewer-s3cret" }, expected },
      base: pair.bffOrigin,
      fe: pair.feOrigin,
      outPath,
      frontend: (args) => checkFrontend({ chromium, ...args }),
      now: () => new Date("2026-12-03T00:00:00Z"),
    });
    assert.equal(out.exitCode, 0, JSON.stringify(out.result?.failures));
    assert.equal(out.result.accepted, true);
    assert.equal(out.result.summary.frontend_checked, true);
    assert.equal(out.result.summary.rolling_formula_version, "rolling-v2");
    assert.equal(out.result.summary.formula_version, "quarterly-v3");

    // Verify real browser cookie authentication (Cookie header sent, zero Authorization header from browser).
    const browserReqs = pair.bffRequests.filter((r) => r.origin === pair.feOrigin);
    assert.ok(browserReqs.some((r) => r.method === "POST" && r.path === "/bff/auth/dev-login"), "browser performed GUI dev-login");
    for (const apiPath of [
      "/bff/management/persona-league/rankings",
      "/bff/management/quarterly-ranking",
      "/bff/management/quarterly-ranking/formula",
    ]) {
      const hit = browserReqs.find((r) => r.method === "GET" && r.path === apiPath);
      assert.ok(hit, `browser GET ${apiPath} was recorded`);
      assert.ok(hit.cookie.includes(pair.cookieValue), `browser GET ${apiPath} carried HttpOnly session cookie`);
      assert.equal(hit.authorization, "", `browser GET ${apiPath} did not send Authorization from storage`);
    }
    assert.ok(browserReqs.some((r) => r.method === "POST" && r.path === "/bff/logout" && r.cookie.includes(pair.cookieValue)), "teardown logged out cookie session");

    const written = fs.readFileSync(outPath, "utf8");
    assert.ok(!written.includes("viewer-s3cret") && !written.includes("viewer-id") && !written.includes("node-wire-token-secret") && !written.includes("cookie-sess-ok"));
  } finally {
    await pair.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("real Chromium: swapped rendered formula versions fail against each tab's authoritative source", async () => {
  const pair = await startCookieAuthPair({ rollingFormula: "rolling-v2", quarterlyFormula: "quarterly-v3", swapRenderedFormulas: true });
  try {
    const out = await run({
      input: { profile: { client_id: "viewer-id", client_secret: "viewer-s3cret" }, expected },
      base: pair.bffOrigin,
      fe: pair.feOrigin,
      frontend: (args) => checkFrontend({ chromium, ...args }),
    });
    assert.equal(out.exitCode, 1);
    assert.equal(out.result.accepted, false);
    const joined = out.result.failures.join("\n");
    assert.match(joined, /rolling:.*rankings formula_version rolling-v2/);
    assert.match(joined, /quarterly:.*formula endpoint version quarterly-v3/);
  } finally {
    await pair.close();
  }
});

test("real Chromium: rank prefix collisions (#10/#20/#30 rendered for backend ranks 1/2/3) fail on both tabs in HTML tables", async () => {
  const pair = await startCookieAuthPair({ renderRankMultiplier: 10, renderMode: "table" });
  try {
    const out = await run({
      input: { profile: { client_id: "viewer-id", client_secret: "viewer-s3cret" }, expected },
      base: pair.bffOrigin,
      fe: pair.feOrigin,
      frontend: (args) => checkFrontend({ chromium, ...args }),
    });
    assert.equal(out.exitCode, 1);
    assert.equal(out.result.accepted, false);
    const joined = out.result.failures.join("\n");
    assert.match(joined, /rolling: rendered tab does not list 衡岳 with #1/);
    assert.match(joined, /rolling: rendered tab does not list 澄川 with #2/);
    assert.match(joined, /rolling: rendered tab does not list 青禾 with #3/);
    assert.match(joined, /quarterly: rendered tab does not list 衡岳 with #1/);
    assert.match(joined, /quarterly: rendered tab does not list 澄川 with #2/);
    assert.match(joined, /quarterly: rendered tab does not list 青禾 with #3/);
  } finally {
    await pair.close();
  }
});

test("real Chromium: rank prefix collisions (#10/#20/#30 rendered for backend ranks 1/2/3) fail on both tabs in plain-text layout", async () => {
  const pair = await startCookieAuthPair({ renderRankMultiplier: 10, renderMode: "text" });
  try {
    const out = await run({
      input: { profile: { client_id: "viewer-id", client_secret: "viewer-s3cret" }, expected },
      base: pair.bffOrigin,
      fe: pair.feOrigin,
      frontend: (args) => checkFrontend({ chromium, ...args }),
    });
    assert.equal(out.exitCode, 1);
    assert.equal(out.result.accepted, false);
    const joined = out.result.failures.join("\n");
    assert.match(joined, /rolling: rendered tab does not list 衡岳 with #1/);
    assert.match(joined, /rolling: rendered tab does not list 澄川 with #2/);
    assert.match(joined, /quarterly: rendered tab does not list 衡岳 with #1/);
    assert.match(joined, /quarterly: rendered tab does not list 澄川 with #2/);
  } finally {
    await pair.close();
  }
});

test("real Chromium: read-only guard aborts non-auth business writes and fails the probe", async () => {
  const pair = await startCookieAuthPair({ triggerRogueWrite: true });
  try {
    const out = await run({
      input: { profile: { client_id: "viewer-id", client_secret: "viewer-s3cret" }, expected },
      base: pair.bffOrigin,
      fe: pair.feOrigin,
      frontend: (args) => checkFrontend({ chromium, ...args }),
    });
    assert.equal(out.exitCode, 1);
    assert.match(out.result.failures.join("\n"), /blocked non-read or foreign requests: POST \/bff\/management\/quarterly-ranking\/recommendations/);
    assert.equal(
      pair.bffRequests.some((r) => r.path === "/bff/management/quarterly-ranking/recommendations"),
      false,
      "blocked write must never reach the BFF server",
    );
  } finally {
    await pair.close();
  }
});

test("checkFrontend fails closed when profile credentials are missing", async () => {
  const failures = await checkFrontend({
    chromium,
    profile: {},
    summary: { rolling_formula_version: "v1", formula_version: "v1", witness_personas: [] },
  });
  assert.match(failures.join("\n"), /profile\.client_id and profile\.client_secret are required/);
});
