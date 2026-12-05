// Real Chromium render check of /management/experiments MeetingResearchTicketsSection
// against a local fixture BFF serving the exact 6 recorded hosted ticket shapes from
// research-ticket-work-fields.json / research-interface-hosted.json (2026-12-03).
// Run from repo root:
//   node docs/deployment/evidence/FE-RESEARCH-MEETING-TICKET-READABILITY-20261203/capture.mjs zh-TW
//   node docs/deployment/evidence/FE-RESEARCH-MEETING-TICKET-READABILITY-20261203/capture.mjs en-US
import assert from "node:assert/strict";
import { createServer } from "node:http";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const root = process.cwd();
const require = createRequire(path.join(root, "package.json"));
const { build } = require("esbuild");
const { chromium } = require("@playwright/test");
const outDir = path.dirname(fileURLToPath(import.meta.url));
const lang = process.argv[2] || "zh-TW";

const HENGYUE = { id: "persona-ee7112a829d38b9135ac", name: "衡岳｜0050 台股 Paper 學習 R2" };
const CHENGCHUAN = { id: "persona-6507750312870d03a241", name: "澄川｜2317 台股 Paper 學習 R2" };
const QINGHE = { id: "persona-2448c7053e33ea48da47", name: "青禾｜2330 台股 Paper 學習 R3" };

const ORIGINAL_TICKET = "rt-action-ac71eba28b4007b1941a4c4adceab910";
const AUTHORED_SUBJECT_TICKET = "rt-action-authored-subject-20261203";
const AUTHORED_SUBJECT_ZH = "查核 2317 動能策略的回測基準";
const ANON_SUBJECT_TICKET = "rt-action-anon-subject-20261203";
const ORIGINAL_DELIVERABLE =
  "One read-only research_note for artifact-persona-paper-039ad01f8bcd2b4aa466 covering the baseline lookup, pool version 6 health, and availability of evaluation matched to the registered strategy. Make no state changes.";
const ORIGINAL_CRITERION =
  "Record the exact baseline key and digest, as-of telemetry and registry record references, and replay result. Compare required and observed high-water history, window bounds, observation count, and input completeness; give a reproducible health result with its inputs or name the specific blockers.";
const LONG_LEGACY_DELIVERABLE =
  "Read-only research note that reproduces the baseline linkage and digest for artifact-persona-paper-039ad01f8bcd2b4aa466, supplies pool health inputs with explicit window start/end bounds and high-water history, reconciles the registry(close_to_close_momentum) strategy evaluation, and documents every blocking telemetry gap.";

const recordedTickets = [
  {
    ticket_id: "rt-action-16f4b51de06f6629684a6ab4402dbc5a",
    action_id: "rt-action-16f4b51de06f6629684a6ab4402dbc5a",
    title: "research_note",
    status: "closed",
    action_state: "accepted",
    owner: HENGYUE.id,
    assignee: HENGYUE.id,
    assignee_kind: "persona",
    required_actor: null,
    revision: 4,
    evidence_refs: [{ kind: "research_note", artifact_id: "note-action-hengyue-1" }],
    meeting_action: {
      meeting_id: "mtg-34ee6bcfe9cf8d22",
      meeting_type: "MT-1",
      source_action_id: "mtg-34ee6bcfe9cf8d22:paper-health-research-note",
      assignee_kind: "persona",
      deliverable: "research_note",
      acceptance_criterion: "Verify weekly pool health metrics.",
      next_review: `2026-W49 MT-1 pool evolution review for ${HENGYUE.id}`,
    },
  },
  {
    ticket_id: "rt-action-2062525f1f69efb40a3dee02571203bc",
    action_id: "rt-action-2062525f1f69efb40a3dee02571203bc",
    title: "research_note",
    status: "open",
    action_state: "submitted",
    owner: CHENGCHUAN.id,
    assignee: CHENGCHUAN.id,
    assignee_kind: "persona",
    required_actor: "consultation-svc",
    revision: 1,
    evidence_refs: [{ kind: "research_note", artifact_id: "note-action-cheng-1" }],
    meeting_action: {
      meeting_id: "mtg-9857b34f04dac356",
      meeting_type: "MT-1",
      source_action_id: "mtg-9857b34f04dac356:paper-pool-v7:read-only-evidence-note",
      assignee_kind: "persona",
      deliverable: "research_note",
      acceptance_criterion: "Document paper pool v7 read-only evidence.",
      next_review: `Next MT-1 pool evolution review for ${CHENGCHUAN.id}.`,
    },
  },
  {
    ticket_id: "rt-action-2bebc64659c5aa1913b5e06bea047e92",
    action_id: "rt-action-2bebc64659c5aa1913b5e06bea047e92",
    title: LONG_LEGACY_DELIVERABLE.slice(0, 256),
    status: "open",
    action_state: "open",
    owner: CHENGCHUAN.id,
    assignee: CHENGCHUAN.id,
    assignee_kind: "persona",
    required_actor: CHENGCHUAN.id,
    revision: 0,
    evidence_refs: [],
    meeting_action: {
      meeting_id: "mtg-59471efd53feb455",
      meeting_type: "MT-1",
      source_action_id: "mt1-followup-reproduce-baseline-health-eval-2026W49",
      assignee_kind: "persona",
      deliverable: LONG_LEGACY_DELIVERABLE,
      acceptance_criterion: "Reproduce baseline linkage and window bounds.",
      next_review: `Next MT-1 pool evolution review for ${CHENGCHUAN.id}.`,
    },
  },
  {
    ticket_id: "rt-action-978778a2e816de5292558b64c31fb79e",
    action_id: "rt-action-978778a2e816de5292558b64c31fb79e",
    title: "research_note",
    status: "open",
    action_state: "submitted",
    owner: QINGHE.id,
    assignee: QINGHE.id,
    assignee_kind: "persona",
    required_actor: "consultation-svc",
    revision: 1,
    evidence_refs: [{ kind: "research_note", artifact_id: "note-action-qinghe-v8" }],
    meeting_action: {
      meeting_id: "mtg-dab680d691cfab61",
      meeting_type: "MT-1",
      source_action_id: "mtg-dab680d691cfab61:pool-v8:baseline-health-research-note",
      assignee_kind: "persona",
      deliverable: "research_note",
      acceptance_criterion: "Capture pool v8 baseline health.",
      next_review: `Next MT-1 pool evolution review for ${QINGHE.id} after the 2026-W48 review.`,
    },
  },
  {
    ticket_id: ORIGINAL_TICKET,
    action_id: ORIGINAL_TICKET,
    title: ORIGINAL_DELIVERABLE,
    status: "open",
    action_state: "submitted",
    owner: CHENGCHUAN.id,
    assignee: CHENGCHUAN.id,
    assignee_kind: "persona",
    required_actor: "consultation-svc",
    revision: 1,
    evidence_refs: [
      {
        kind: "research_note",
        artifact_id: "note-action-e9828a0f33fb33dedea2861719268a51",
        checksum: "51a4d79cca63ab2c6a69d40ec3c10c3f691728d6249413f2e4724ebe947c6571",
      },
    ],
    meeting_action: {
      meeting_id: "mtg-e585f6a827ede4d4",
      meeting_type: "MT-2",
      source_action_id: "mtg-e585f6a827ede4d4-baseline-health-note",
      assignee_kind: "persona",
      deliverable: ORIGINAL_DELIVERABLE,
      acceptance_criterion: ORIGINAL_CRITERION,
      next_review: `Next MT-2 optimisation review for ${CHENGCHUAN.id}`,
    },
  },
  {
    ticket_id: "rt-action-c8c0934c075a98f5d94f4bf7f44faacd",
    action_id: "rt-action-c8c0934c075a98f5d94f4bf7f44faacd",
    title: `Research note reproducing the pool-health inputs for ${QINGHE.id} pool version 12`,
    status: "open",
    action_state: "submitted",
    owner: QINGHE.id,
    assignee: QINGHE.id,
    assignee_kind: "persona",
    required_actor: "consultation-svc",
    revision: 1,
    evidence_refs: [{ kind: "research_note", artifact_id: "note-action-qinghe-v12" }],
    meeting_action: {
      meeting_id: "mtg-894de5599dc492ca",
      meeting_type: "MT-2",
      source_action_id: "mt2-894de5599dc492ca-research-pool-health",
      assignee_kind: "persona",
      deliverable: `Research note reproducing the pool-health inputs for ${QINGHE.id} pool version 12`,
      acceptance_criterion: "Reconcile member virtual book baseline.",
      next_review: `next MT-2 optimisation review for ${QINGHE.id}`,
    },
  },
  {
    ticket_id: AUTHORED_SUBJECT_TICKET,
    action_id: AUTHORED_SUBJECT_TICKET,
    title: AUTHORED_SUBJECT_ZH,
    status: "open",
    action_state: "submitted",
    owner: CHENGCHUAN.id,
    assignee: CHENGCHUAN.id,
    assignee_kind: "persona",
    required_actor: "consultation-svc",
    revision: 1,
    evidence_refs: [
      {
        kind: "research_note",
        artifact_id: "note-action-e9828a0f33fb33dedea2861719268a51",
        checksum: "51a4d79cca63ab2c6a69d40ec3c10c3f691728d6249413f2e4724ebe947c6571",
      },
    ],
    meeting_action: {
      meeting_id: "mtg-e585f6a827ede4d4",
      meeting_type: "MT-2",
      source_action_id: "mtg-e585f6a827ede4d4-baseline-health-note",
      assignee_kind: "persona",
      deliverable: ORIGINAL_DELIVERABLE,
      acceptance_criterion: ORIGINAL_CRITERION,
      next_review: `Next MT-2 optimisation review for ${CHENGCHUAN.id}`,
    },
  },
  {
    ticket_id: ANON_SUBJECT_TICKET,
    action_id: ANON_SUBJECT_TICKET,
    title: AUTHORED_SUBJECT_ZH,
    status: "open",
    action_state: "submitted",
    owner_id: CHENGCHUAN.id,
    owner_label: "#1",
    assignee_kind: "persona",
    required_actor: "consultation-svc",
    revision: 1,
    evidence_refs: [{ kind: "research_note", artifact_id: "note-action-anon-1" }],
    meeting_action: {
      meeting_id: "mtg-anon-20261203",
      meeting_type: "MT-2",
      deliverable: ORIGINAL_DELIVERABLE,
      acceptance_criterion: ORIGINAL_CRITERION,
      next_review: `Next MT-2 optimisation review for ${CHENGCHUAN.id}`,
    },
  },
];

const demand = (id, persona) => ({
  demand_id: id,
  persona_id: persona.id,
  persona_display_name: persona.name,
  short_measure: "effective_bets",
  tried_families: ["momentum"],
  missing_datasets: [],
  mandate: "meeting_research_demand",
  created_at: "2026-11-24T02:08:37Z",
  expires_at: "2026-12-24T02:08:37Z",
  status: "open",
  last_template_search_reason: "template_search_unavailable:survivorship_unattested:includes_delisted,includes_suspended",
});

const tasks = [
  {
    id: "rtask-chengchuan",
    task_id: "rtask-chengchuan",
    status: "failed",
    title: "Search registered templates for rd-chengchuan",
    name: "Search registered templates for rd-chengchuan",
    created_by: "persona-pool-cycle",
    updated_at: "2026-12-02T02:10:20Z",
    run_count: 11,
    latest_run: { run_id: "r11", status: "failed", adapter: "template_demand_gate", dispatch_mode: "replication_gate" },
    demand: {
      demand_id: "rd-chengchuan",
      persona_id: CHENGCHUAN.id,
      attempt_count: 11,
      last_reason_code: "template_search_unavailable:survivorship_unattested:includes_delisted,includes_suspended",
      short_measure: "effective_bets",
      status: "open",
    },
  },
  {
    id: "rtask-hengyue",
    task_id: "rtask-hengyue",
    status: "failed",
    title: "Search registered templates for rd-hengyue",
    name: "Search registered templates for rd-hengyue",
    created_by: "persona-pool-cycle",
    updated_at: "2026-12-02T02:12:41Z",
    run_count: 14,
    latest_run: { run_id: "r14", status: "failed", adapter: "template_demand_gate", dispatch_mode: "replication_gate" },
    demand: {
      demand_id: "rd-hengyue",
      persona_id: HENGYUE.id,
      attempt_count: 14,
      last_reason_code: "template_search_unavailable:survivorship_unattested:includes_delisted,includes_suspended",
      short_measure: "effective_bets",
      status: "open",
    },
  },
];

const seenGets = [];
const bff = createServer((req, res) => {
  const url = new URL(req.url, "http://x");
  res.setHeader("Access-Control-Allow-Origin", req.headers.origin || "*");
  res.setHeader("Access-Control-Allow-Credentials", "true");
  res.setHeader("Access-Control-Allow-Headers", req.headers["access-control-request-headers"] || "*");
  res.setHeader("Access-Control-Allow-Methods", "GET,OPTIONS");
  if (req.method === "OPTIONS") { res.writeHead(204); return res.end(); }
  if (req.method === "GET") seenGets.push(url.pathname);
  res.setHeader("Content-Type", "application/json");
  if (url.pathname.endsWith("/research/tickets")) {
    return res.end(JSON.stringify({ data: recordedTickets }));
  }
  if (url.pathname.endsWith("/personas")) {
    return res.end(JSON.stringify({ items: [HENGYUE, CHENGCHUAN, QINGHE] }));
  }
  if (url.pathname.includes("research-tasks")) {
    return res.end(JSON.stringify({
      items: tasks,
      open_demands: [demand("rd-hengyue", HENGYUE), demand("rd-chengchuan", CHENGCHUAN)],
      meta: { hidden_non_real_count: 11, surfaces: { research_demands: { status: "ok" } } },
    }));
  }
  res.end("{}");
});

await new Promise((r) => bff.listen(0, "127.0.0.1", r));
const bffBase = `http://127.0.0.1:${bff.address().port}`;
const out = await build({
  absWorkingDir: root,
  write: false,
  bundle: true,
  format: "iife",
  platform: "browser",
  jsx: "automatic",
  logLevel: "silent",
  stdin: {
    resolveDir: root,
    loader: "tsx",
    contents: `
      import { createRoot } from "react-dom/client";
      import { BrowserRouter, Routes, Route, useLocation } from "react-router-dom";
      import i18n from "@/i18n";
      import { TooltipProvider } from "@/components/ui/tooltip";
      import { ResearchList } from "@/management/pages/Lists";
      void i18n.changeLanguage(${JSON.stringify(lang)});
      function MeetingStub() {
        const loc = useLocation();
        return <div data-testid="meeting-destination">{loc.pathname}{loc.search}</div>;
      }
      createRoot(document.getElementById("root")!).render(
        <TooltipProvider>
          <BrowserRouter>
            <Routes>
              <Route path="/management/experiments" element={<ResearchList />} />
              <Route path="/management/meetings/:id" element={<MeetingStub />} />
            </Routes>
          </BrowserRouter>
        </TooltipProvider>
      );`,
  },
  alias: { "@": path.join(root, "src") },
  define: {
    "import.meta.env": JSON.stringify({
      MODE: "production",
      VITE_BFF_MODE: "live",
      VITE_BFF_BASE_URL: bffBase,
      VITE_BFF_FALLBACK: "strict",
      VITE_BFF_REAL_WRITES: "false",
    }),
    "process.env.NODE_ENV": '"production"',
  },
  loader: { ".css": "empty", ".svg": "dataurl", ".png": "dataurl" },
  plugins: [
    {
      name: "auth-stub",
      setup(b) {
        b.onResolve({ filter: /^@\/lib\/auth\/AuthProvider$/u }, () => ({ path: "auth-stub", namespace: "stub" }));
        b.onLoad({ filter: /.*/u, namespace: "stub" }, () => ({
          contents: 'export const useAuth = () => ({ bffSession: { identity: { tenantId: "tenant-dev" } }, session: null, user: null, loading: false });',
          loader: "js",
          resolveDir: root,
        }));
      },
    },
  ],
});
const html = `<!doctype html><meta charset="utf-8"><style>
  body { font-family: system-ui, -apple-system, sans-serif; margin: 16px; color: #111827; background: #fff; }
  section { border: 1px solid #e5e7eb; border-radius: 6px; padding: 12px; margin-bottom: 16px; }
  ul { list-style: none; padding: 0; margin: 0; }
  li[data-testid="research-ticket-row"] { border: 1px solid #e5e7eb; border-radius: 6px; padding: 10px; margin-bottom: 8px; }
  .text-xs { font-size: 12px; } .text-sm { font-size: 14px; } .font-medium { font-weight: 500; }
  .text-muted-foreground { color: #6b7280; } .flex { display: flex; } .flex-wrap { flex-wrap: wrap; }
  .items-center { align-items: center; } .justify-between { justify-content: space-between; }
  .gap-2 { gap: 8px; } .gap-x-3 { column-gap: 12px; } .gap-y-1 { row-gap: 4px; }
</style><body><div id="root"></div><script>${out.outputFiles[0].text.replace(/<\/script/g, "<\\/script")}</script>`;

const fe = createServer((req, res) => { res.setHeader("Content-Type", "text/html"); res.end(html); });
await new Promise((r) => fe.listen(0, "127.0.0.1", r));
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1280, height: 1000 } });
await page.goto(`http://127.0.0.1:${fe.address().port}/management/experiments`);
await page.waitForSelector('[data-testid="research-ticket-row"]', { timeout: 15000 });
await page.waitForFunction((name) => document.body.innerText.includes(name), QINGHE.name, { timeout: 15000 });

const panel = page.getByTestId("research-tickets");
const origRow = panel.locator(`[data-ticket-id="${ORIGINAL_TICKET}"]`);
const collapsedText = (await origRow.innerText()).replace(/\s+/gu, " ").trim();
const origPrimary = (await origRow.getByTestId("research-ticket-primary-label").innerText()).trim();
assert.equal(origPrimary, lang === "zh-TW" ? "研究筆記" : "Research note", "Submitted Chengchuan row must reflect recorded research_note evidence kind");
assert(!collapsedText.includes("artifact-persona-paper-039ad01f8bcd2b4aa466"), "Collapsed primary view must not be drowned by source prose");
assert(collapsedText.includes(CHENGCHUAN.name), "Original Chengchuan row must show resolved persona name");
assert(!collapsedText.includes(CHENGCHUAN.id), "Collapsed row must not show raw persona ID");

const openProseRow = panel.locator('[data-ticket-id="rt-action-2bebc64659c5aa1913b5e06bea047e92"]');
const openProsePrimary = (await openProseRow.getByTestId("research-ticket-primary-label").innerText()).trim();
assert.equal(openProsePrimary, lang === "zh-TW" ? "會議研究工作" : "Meeting research work", "Open legacy 256-char truncated ticket without returned artifact must use neutral work label");
assert.equal(await openProseRow.getByTestId("research-ticket-subject").count(), 0, "Legacy 256-char truncated title must not render as collapsed subject");

const authoredRow = panel.locator(`[data-ticket-id="${AUTHORED_SUBJECT_TICKET}"]`);
const authoredCollapsedText = (await authoredRow.innerText()).replace(/\s+/gu, " ").trim();
const authoredSubjectText = (await authoredRow.getByTestId("research-ticket-subject").innerText()).trim();
assert.equal(authoredSubjectText, AUTHORED_SUBJECT_ZH, "Standalone short subject must be readable in collapsed state");
assert(authoredCollapsedText.includes(AUTHORED_SUBJECT_ZH), "Collapsed row innerText must expose standalone short subject before opening details");
assert(authoredCollapsedText.includes(lang === "zh-TW" ? "研究筆記" : "Research note"), "Collapsed row must retain structured work kind");
assert(authoredCollapsedText.includes(CHENGCHUAN.name), "Authored-subject row must show resolved persona name");
assert(!authoredCollapsedText.includes("artifact-persona-paper-039ad01f8bcd2b4aa466"), "Collapsed authored-subject row must not be drowned by deliverable prose");

const anonRow = panel.locator(`[data-ticket-id="${ANON_SUBJECT_TICKET}"]`);
const anonCollapsedText = (await anonRow.innerText()).replace(/\s+/gu, " ").trim();
assert(anonCollapsedText.includes(AUTHORED_SUBJECT_ZH), "Anonymous row with clean short subject must show subject in collapsed state");
assert(anonCollapsedText.includes(lang === "zh-TW" ? "匿名參與者（#1）" : "Anonymous participant (#1)"), "Anonymous row must keep anonymous seat projection");
assert(!anonCollapsedText.includes(CHENGCHUAN.name), "Anonymous row must never reveal persona display name");
assert(!anonCollapsedText.includes(CHENGCHUAN.id), "Anonymous row must never reveal raw persona ID");

const file = path.join(outDir, `research-tickets-${lang}.png`);
await page.screenshot({ path: file, fullPage: true });

// Open disclosure and verify verbatim authored text is preserved
await origRow.locator("summary").click();
const expandedText = (await origRow.innerText()).replace(/\s+/gu, " ").trim();
assert(expandedText.includes(ORIGINAL_DELIVERABLE), "Expanded disclosure must preserve authored deliverable verbatim");
assert(expandedText.includes(ORIGINAL_CRITERION), "Expanded disclosure must preserve acceptance criterion verbatim");

await authoredRow.locator("summary").click();
const authoredExpandedText = (await authoredRow.innerText()).replace(/\s+/gu, " ").trim();
assert(authoredExpandedText.includes(ORIGINAL_DELIVERABLE), "Authored-subject expanded disclosure must preserve full deliverable");
assert(authoredExpandedText.includes(ORIGINAL_CRITERION), "Authored-subject expanded disclosure must preserve full criterion");

await anonRow.locator("summary").click();
const anonExpandedText = (await anonRow.innerText()).replace(/\s+/gu, " ").trim();
assert(anonExpandedText.includes(ORIGINAL_DELIVERABLE), "Anonymous expanded disclosure must preserve full deliverable verbatim");
assert(anonExpandedText.includes(ORIGINAL_CRITERION), "Anonymous expanded disclosure must preserve full criterion verbatim");
assert(anonExpandedText.includes("artifact-persona-paper-039ad01f8bcd2b4aa466"), "Anonymous expanded disclosure must preserve composite artifact ID verbatim");
assert(!anonExpandedText.includes("artifact-#"), "Anonymous expanded disclosure must never corrupt composite artifact IDs");
assert(!anonExpandedText.includes(CHENGCHUAN.name), "Anonymous expanded disclosure must never reveal persona display name");
assert(!/(?<![A-Za-z0-9_-])persona-[a-z0-9-]+(?![A-Za-z0-9_-])/i.test(anonExpandedText), "Anonymous expanded disclosure must never reveal standalone persona IDs");

// Click original meeting link and verify exact route with action id
const link = origRow.locator(`a[href*="${ORIGINAL_TICKET}"]`);
assert.equal(await link.count(), 1);
await link.click();
await page.waitForSelector('[data-testid="meeting-destination"]', { timeout: 10000 });
const dest = await page.getByTestId("meeting-destination").innerText();
assert.equal(dest, `/management/meetings/mtg-e585f6a827ede4d4?action=${ORIGINAL_TICKET}`);

assert.equal(seenGets.filter((p) => p.endsWith("/personas")).length, 1, "Expected exactly 1 permitted GET /personas fetch");
assert(!seenGets.some((p) => /\/research\/tickets\/.+/.test(p)), "Must not fan out per ticket");

console.log(JSON.stringify({ lang, file, collapsedText, authoredCollapsedText, anonCollapsedText, destination: dest, personasGets: seenGets.filter((p) => p.endsWith("/personas")).length }, null, 2));
await browser.close();
bff.close();
fe.close();
