/**
 * FE-RANKING-CENTER-TRADING-RANKS-20261201 — read-only hosted acceptance probe for the Ranking Center.
 *
 *   node scripts/accept-ranking-center-hosted-readonly.mjs --out <result.json> < input.json
 *   node --test scripts/accept-ranking-center-hosted-readonly.test.mjs
 *
 * stdin (credentials stay in RAM, never written): { "profile": {"client_id","client_secret"},
 *   "expected": { "trading_persona_ids": ["persona-..."] (optional, each must be ranked on both tabs),
 *                 "min_ranked": 1 (optional, default 1) } }
 *
 * Login pattern of accept-trading-pulse-hosted-readonly.mjs (dev maintained pair, POST
 * /bff/auth/dev-login; the only write is that login). Everything else is GET:
 *   /bff/management/persona-league/rankings?criteria=overall   (rolling tab source)
 *   /bff/management/quarterly-ranking?page_size=200[&page_token] (quarterly tab source, every page)
 *   /bff/management/quarterly-ranking/formula                   (formula both tabs show)
 * Checks the wire both tabs render from: trading personas carry backend ranks on both tabs with the
 * same rank, no retired persona has a rank, ranks are unique and in order, and the rolling formula
 * version equals the published one. Writes exactly one sanitized result file (--out); no raw bodies,
 * tokens or credentials. No recurring job, no persistent writer. Exit 0 accepted; 1 measured failure;
 * 2 invalid input/runtime.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const BFF = "https://api.dev.mvl-cap.tw";
export const MAX_PAGES = 50;
const TIMEOUT_MS = 30_000;

const isObject = (v) => typeof v === "object" && v !== null && !Array.isArray(v);
const finite = (v) => typeof v === "number" && Number.isFinite(v);
const unwrap = (raw) => (isObject(raw) && "data" in raw ? raw.data : raw);

export function validateInput(input) {
  const errors = [];
  if (!isObject(input)) return ["input must be a JSON object"];
  const p = input.profile;
  if (!isObject(p) || typeof p.client_id !== "string" || !p.client_id || typeof p.client_secret !== "string" || !p.client_secret) {
    errors.push("profile.client_id and profile.client_secret are required");
  }
  const e = input.expected ?? {};
  if (!isObject(e)) errors.push("expected must be an object");
  else {
    if (e.trading_persona_ids !== undefined && (!Array.isArray(e.trading_persona_ids) || e.trading_persona_ids.some((x) => typeof x !== "string" || !x))) {
      errors.push("expected.trading_persona_ids must be an array of persona ids");
    }
    if (e.min_ranked !== undefined && !(Number.isInteger(e.min_ranked) && e.min_ranked >= 0)) errors.push("expected.min_ranked must be a non-negative integer");
  }
  return errors;
}

/** Rolling rows of the overall group plus its group-level facts. */
export function rollingRows(raw) {
  const data = unwrap(raw);
  const items = isObject(data) && Array.isArray(data.items) ? data.items : Array.isArray(data) ? data : [];
  const group = items.find((g) => isObject(g) && Array.isArray(g.items) && (g.criteria === "overall" || g.ranking_id === "persona-league-overall"));
  const rows = (group ? group.items : items.every((r) => isObject(r) && !Array.isArray(r.items)) ? items : []).filter(isObject);
  return { rows, formulaVersion: group?.formula_version ?? rows.find((r) => r.formula_version)?.formula_version ?? null, snapshotId: group?.ranking_snapshot_id ?? (isObject(data) ? data.ranking_snapshot_id : null) ?? null };
}

export const quarterlyRows = (raw) => {
  const data = unwrap(raw);
  return (isObject(data) && Array.isArray(data.items) ? data.items : Array.isArray(data) ? data : []).filter(isObject);
};

const personaId = (r) => String(r.persona_id ?? r.id ?? "");
const rankOf = (r) => (finite(r.rank) ? r.rank : finite(r.current_rank) ? r.current_rank : null);
const isRetired = (r) => r.state === "retired" || r.owner_lifecycle_state === "retired" || r.stage === "retired";

function rankChecks(label, rows) {
  const failures = [];
  const ranked = rows.filter((r) => rankOf(r) !== null);
  const retiredRanked = ranked.filter(isRetired).map(personaId);
  if (retiredRanked.length) failures.push(`${label}: retired persona(s) carry a rank: ${retiredRanked.join(", ")}`);
  const ranks = ranked.map(rankOf);
  if (new Set(ranks).size !== ranks.length) failures.push(`${label}: duplicate rank numbers`);
  if (ranks.some((rank, i) => i > 0 && rank < ranks[i - 1])) failures.push(`${label}: ranked rows are not in backend rank order`);
  return { failures, ranked };
}

/** Pure assessment of the three reads. */
export function assess({ rolling, quarterly, formula, expected = {} }) {
  const failures = [];
  const roll = rollingRows(rolling);
  const qrows = quarterlyRows(quarterly);
  const rollCheck = rankChecks("rolling", roll.rows);
  const quarterCheck = rankChecks("quarterly", qrows);
  failures.push(...rollCheck.failures, ...quarterCheck.failures);

  const rollRank = new Map(rollCheck.ranked.map((r) => [personaId(r), rankOf(r)]));
  const quarterRank = new Map(quarterCheck.ranked.map((r) => [personaId(r), rankOf(r)]));
  const minRanked = expected.min_ranked ?? 1;
  if (rollRank.size < minRanked) failures.push(`rolling: ${rollRank.size} ranked persona(s), expected at least ${minRanked}`);
  if (quarterRank.size < minRanked) failures.push(`quarterly: ${quarterRank.size} ranked persona(s), expected at least ${minRanked}`);
  for (const [id, rank] of rollRank) {
    if (quarterRank.has(id) && quarterRank.get(id) !== rank) failures.push(`rank differs between tabs for ${id}: rolling ${rank}, quarterly ${quarterRank.get(id)}`);
  }
  for (const id of expected.trading_persona_ids ?? []) {
    if (!rollRank.has(id)) failures.push(`rolling: trading persona ${id} has no backend rank`);
    if (!quarterRank.has(id)) failures.push(`quarterly: trading persona ${id} has no backend rank`);
  }
  const data = unwrap(formula);
  const published = isObject(data) ? (data.version ?? data.formula_version ?? null) : null;
  if (!published) failures.push("formula: the backend served no formula version");
  else if (roll.formulaVersion && roll.formulaVersion !== published) failures.push(`formula: rolling uses ${roll.formulaVersion} but ${published} is published`);
  else if (!roll.formulaVersion) failures.push("rolling: the backend served no formula_version");

  return {
    accepted: failures.length === 0,
    failures,
    summary: {
      rolling_rows: roll.rows.length,
      rolling_ranked: rollRank.size,
      quarterly_rows: qrows.length,
      quarterly_ranked: quarterRank.size,
      retired_with_rank: [...rollCheck.ranked, ...quarterCheck.ranked].filter(isRetired).length,
      formula_version: published,
      rolling_formula_version: roll.formulaVersion,
      ranking_snapshot_id: roll.snapshotId,
      ranked_personas: [...rollRank].map(([id, rank]) => ({ persona_id: id, rolling_rank: rank, quarterly_rank: quarterRank.get(id) ?? null })),
    },
  };
}

async function getJson(fetchImpl, base, token, pathname) {
  const res = await fetchImpl(base + pathname, {
    method: "GET",
    headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
    cache: "no-store",
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`GET ${pathname.split("?")[0]} HTTP ${res.status}`);
  return res.json();
}

/** Follows page_info.next_page_token like the quarterly tab; returns the merged `{data:{items}}`. */
export async function readQuarterly(fetchImpl, base, token) {
  const items = [];
  let pageToken;
  const seen = new Set();
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const qs = `page_size=200${pageToken ? `&page_token=${encodeURIComponent(pageToken)}` : ""}`;
    const body = await getJson(fetchImpl, base, token, `/bff/management/quarterly-ranking?${qs}`);
    items.push(...quarterlyRows(body));
    const next = isObject(body.page_info) ? body.page_info.next_page_token : null;
    if (!next || seen.has(next)) return { data: { items } };
    seen.add(next);
    pageToken = next;
  }
  throw new Error(`quarterly-ranking exceeded ${MAX_PAGES} pages`);
}

export async function run({ input, fetchImpl = fetch, base = BFF, outPath, now = () => new Date() }) {
  const errors = validateInput(input);
  if (errors.length) return { exitCode: 2, errors };
  const login = await fetchImpl(`${base}/bff/auth/dev-login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ grant_type: "client_credentials", client_id: input.profile.client_id, client_secret: input.profile.client_secret }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!login.ok) return { exitCode: 2, errors: [`dev-login HTTP ${login.status}`] };
  const token = (await login.json()).access_token;
  if (!token) return { exitCode: 2, errors: ["dev-login returned no access token"] };
  const rolling = await getJson(fetchImpl, base, token, "/bff/management/persona-league/rankings?criteria=overall");
  const quarterly = await readQuarterly(fetchImpl, base, token);
  const formula = await getJson(fetchImpl, base, token, "/bff/management/quarterly-ranking/formula");
  const result = { task: "FE-RANKING-CENTER-TRADING-RANKS-20261201", checked_at: now().toISOString(), target: base, ...assess({ rolling, quarterly, formula, expected: input.expected ?? {} }) };
  if (outPath) {
    fs.mkdirSync(path.dirname(path.resolve(outPath)), { recursive: true });
    fs.writeFileSync(outPath, `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 });
  }
  return { exitCode: result.accepted ? 0 : 1, result };
}

async function main() {
  const outIdx = process.argv.indexOf("--out");
  const outPath = outIdx > -1 ? process.argv[outIdx + 1] : undefined;
  if (!outPath) {
    console.error("usage: accept-ranking-center-hosted-readonly.mjs --out <result.json> < input.json");
    process.exit(2);
  }
  let input;
  try {
    input = JSON.parse(fs.readFileSync(0, "utf8"));
  } catch {
    console.error("stdin is not valid JSON");
    process.exit(2);
  }
  try {
    const out = await run({ input, outPath });
    if (out.errors) console.error(out.errors.join("\n"));
    else console.log(out.result.accepted ? "accepted" : `failed:\n${out.result.failures.join("\n")}`);
    process.exit(out.exitCode);
  } catch (error) {
    console.error(`probe error: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(2);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
