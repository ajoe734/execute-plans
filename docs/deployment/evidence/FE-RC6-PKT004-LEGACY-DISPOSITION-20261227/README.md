# FE-RC6-PKT004-LEGACY-DISPOSITION-20261227 — RC6 資本明細複驗與 49 張歷史前端單盤點報告

- **產生時間 (UTC)**: `2026-12-26T19:58:57Z`
- **Owner / Reviewer**: `Antigravity` / `Claude`
- **候選版本 (`execute-plans`)**: `875a7fa2233c14986bcdbe06e1a9bf7f4749d86a`（含 PR `#1262`、`#1263`、`#1264` 已合併至 `dev`）
- **Hosted dev 前端**: `de1ea94c0b7dcbcda800ab38ce8f4a586646fe8d`（`accepted` @ `2026-12-26T17:29:40Z`，gate `51966825434` / controller `51974486158`）
- **Hosted dev BFF**: `f393f43e8122830e827b88e06913344cfa84309a`
- **Command runtime**: `4ae1b11f637f14ac5b9db0e8b69f97c378769405`
- **版本落差聲明**: 候選版本 `875a7fa22` 領先線上 `de1ea94c0b7d` 共 3 個 first-parent merge commit（PR `#1262`、`#1263`、`#1264`）；本次 Vitest 與 `typecheck:app` 屬**本地確定性驗證**，不宣告線上 `accepted`。
- **唯讀合規**: 僅讀取 `ajoe734/front-ai-trading-system` 49 張 open issue 標題／標籤／中繼資料與 Pantheon 既有協調紀錄；未讀取或重啟舊庫程式、未對外更新任何議題、未修改任何交易／資金／發布設定或產品程式碼。
- **驗證口徑區分**: 本次對話僅於候選版本實際重跑 8 組資本／綁定相關 Vitest（104/104 tests）與 `npm run typecheck:app`；其餘非資本舊功能標示之 `verified` 係引用倉庫既有測試檔、已合併 PR 與已歸檔任務紀錄，並未於本次對話逐一重跑。
- **規格路徑與精簡格式說明**: `legacy-disposition.json` 內之 `approved_specs` 路徑（`docs/bff/*`、`docs/screens/*`、`docs/pantheon-handoffs/*`、`docs/pantheon-delivery/*`、`support/sidecars/*`）均屬 `ajoe734/pantheon` repo，已統一加上 `pantheon:` 前綴（`AGENTS.md` 則標註 `execute-plans:`）。為符合 `diff_budget.py` 單一 evidence 檔 400 行上限，`legacy-disposition.json` 已縮減為摘要型 JSON（214 行；精簡前完整輸出保留於 git 歷史 `d54bd85218efd6c865b8c528c4afb6a74942bcb6`）。

## 1. 總覽統計

- 舊前端 open issues 總數: **49**（`#1`–`#48`、`#52`），另含跨庫對照 `execute-plans#409`、`pantheon#21`、`pantheon#3927` 與已歸檔 `PKT-004`（`fd754607f`）。
- 合併功能群組: **48**（47 個獨立舊功能 ID ＋ `BFF-2026-05-07-final`）。
- **逐張 issue 處置分布（49 張）**: `duplicate`: **2**, `evidenced_gap`: **4**, `superseded`: **21**, `unverified`: **3**, `verified`: **19**
- **逐功能群組處置分布（48 組）**: `evidenced_gap`: **4**, `superseded`: **22**, `unverified`: **3**, `verified`: **19**
- **逐功能現行產品驗證狀態（48 組）**: `evidenced_gap`: **4**, `superseded_by_architecture`: **4**, `unverified`: **7**, `verified`: **33**

## 2. 優先複驗：資本與綁定明細（PKT-004 / `#409` / `#21` / 舊 `#15`）

| 表面 | BFF 端點 | 現行管理介面入口 | 驗證結果 | 具體證據與缺口 |
|---|---|---|---|---|
| CP-01 Capital Pool List | `GET /bff/capital-pools` | Sidebar → Ranking & Governance → Governance Decisions → Capital tab（`/management/governance-decisions?tab=capital`；`/management/capital-pools` 導轉） | `PASS (local)` | `GovernanceDecisionsPage.test.tsx`、`ObjectListPage.test.tsx`、`capitalPools.test.ts`、`capitalPoolsFleetFallback.test.ts` 通過。 |
| CP-02 Capital Pool Detail | `GET /bff/capital-pools/{pool_id}` | 點擊列表列 → `/management/capital/:id`（別名 `/management/capital-pools/:id`） | `PARTIAL / EVIDENCED GAP` | 既有 `CapitalPoolDetail.test.tsx` 通過；但 (1) Overview 將 `c.bindings` 壓扁為單一字串（`CapitalPoolDetail.tsx:199-203,256`）無 `binding_id`/`validity`/連結；(2) Bindings tab 掛載僅讀策略的 `BindingsMatrix.tsx` stub（line `306`）；(3) Header Edit 按鈕無 `onClick`（line `230`）；(4) `PortfolioExposure.tsx` 無連往 `/management/capital/:id` 的連結。 |
| CP-03 Binding List | `GET /api/v1/bindings`（BFF 已實作於 `runtime/router.py:472`） | **缺漏**（無 route / page） | `EVIDENCED GAP` | `src/lib/bff-v1/paths.ts` 無 path builder；`PersonaCapitalBindingTab.tsx` 改以 client-side join 合併 `capitalPools.list()` + `strategies.listForPersona()`（漏掉無策略綁定），並於 line `85` 硬編碼 `$` 貨幣符號。 |
| CP-04 Binding Detail | `GET /api/v1/bindings/{binding_id}`（BFF 已實作於 `runtime/router.py:629`） | **缺漏**（無 route / page） | `EVIDENCED GAP` | 無 path builder、無 route、無明細頁。 |

### 本地確定性驗證命令結果

| 命令 | Exit | 結果摘要 |
|---|---:|---|
| `npx vitest run src/management/pages/CapitalPoolDetail.test.tsx src/management/pages/centers/GovernanceDecisionsPage.test.tsx src/management/components/detail/PersonaCapitalBindingTab.test.tsx src/management/pages/capitalPoolsFleetFallback.test.ts src/lib/bff-v1/__tests__/capitalPools.test.ts src/management/pages/oversight/PortfolioExposure.test.tsx src/management/navigation/managementRouteManifest.test.ts src/management/pages/ObjectListPage.test.tsx --reporter=default` | `0` | 8 passed (8) test files, 104 passed (104) tests in 21.17s (on refreshed `875a7fa22`) |
| `npm run typecheck:app` | `0` | tsc -p tsconfig.app.json --noEmit passed with exit code 0 (on refreshed `875a7fa22`) |
| `python3 "$PANTHEON_COMMAND_ROOT/scripts/git/diff_budget.py" --base origin/dev --head HEAD` | `0` | production +0 / test +0; each evidence file <= 400 added lines |

## 3. 完整處置表（49 張舊前端單 + `#409` + `#21` + `#3927`）

| Feature ID | 議題 / 對照 | 處置 | 現行驗證 | 現行 `execute-plans` 入口 | 既有證據 / 缺口 | 承接卡 |
|---|---|---|---|---|---|---|
| `PKT-004-capital-binding-drilldowns` | #15 (ui-done, `evidenced_gap`); ajoe734/execute-plans#409; ajoe734/pantheon#21; archived PKT-004 (fd754607f) | `evidenced_gap` | `evidenced_gap` | `/management/governance-decisions?tab=capital`, `/management/capital/:id` … | CapitalPoolDetail.test.tsx (local pass on 875a7fa22); GovernanceDecisionsPage.test.tsx (local pass) | FE-RC6-CAPITAL-BINDING-DRILLDOWNS-20261227 (new Supervisor follow-up) |
| `F-042` | #1 (frontend-feedback, `superseded`); #2 (lovable-prompt, `duplicate`); #2 duplicates #1 for Lovable prompt handoff | `superseded` | `verified` | `/management/human-inbox`, `/management/human-inbox/:id` … | src/management/pages/oversight/HumanGateDetail.test.tsx; src/management/pages/oversight/HumanInboxPage.test.tsx | Existing Human Inbox / Governance Review flow (no new card) |
| `PKT-001-deployment-review` | #3 (backend-delivery, `superseded`) | `superseded` | `unverified` | `/management/deployments`, `/management/deployments/:id` | src/management/pages/DeploymentDetail.test.tsx; missing_original_evidence: no standalone deployment-review console test or operator/deployment-review caller | FE-RC6-DEPLOYMENT-DIFF-VIEW-20261227 (see PKT-007 for diff gap; deployment review itself superseded by DeploymentDetail + GovernanceReview) |
| `PKT-001-governance-review-queue` | #4 (lovable-ui-task, `verified`) | `verified` | `verified` | `/management/governance`, `/management/governance/:id` | src/management/pages/Operations.test.tsx; src/management/pages/approvalsNoPermission.test.tsx | ajoe734/execute-plans#1264 (merged 875a7fa22 for SLA clip fix; no duplicate card) |
| `PKT-002-incident-action-drawer` | #5 (ui-done, `verified`) | `verified` | `verified` | `/management/incidents/:id` | src/management/pages/IncidentDetail.tradeJourneys.test.tsx; src/management/pages/RiskCenter.test.tsx | Existing IncidentDetail surface (no new card) |
| `PKT-002-incident-detail` | #6 (ui-done, `verified`) | `verified` | `verified` | `/management/incidents/:id` | src/management/pages/IncidentDetail.tradeJourneys.test.tsx; src/management/pages/Operations.test.tsx | Existing IncidentDetail surface (no new card) |
| `PKT-002-incident-home` | #7 (backend-delivery, `verified`) | `verified` | `verified` | `/management/incidents` | src/management/pages/Operations.test.tsx (paging, degraded notice, unavailable state, resolved label) | Existing IncidentsPage surface (no new card) |
| `PKT-003-evolution-center` | #8 (lovable-ui-task, `verified`) | `verified` | `verified` | `/management/evolution`, `/management/evolution/:id` … | src/management/pages/EvolutionDetail.test.tsx; src/management/pages/EvolutionDetail.savedConstraint.test.tsx | Existing Evolution pages (no new card) |
| `PKT-003-lineage-view` | #9 (ui-done, `verified`) | `verified` | `verified` | `/management/lineage`, `embedded in detail pages` | src/management/pages/phase2/LineageExplorer.test.tsx; src/platform/components/LineageGraph.test.tsx | ajoe734/execute-plans#1263 (merged at a8a3269cf; error/retry fixed) |
| `PKT-003-post-incident-review` | #10 (ui-done, `evidenced_gap`); RC6 residual: owner service `pantheon:services/postmortems/main.py:1165` (`POST /api/postmortems/{postmortem_id}/status`) lacks auth/tenant/actor checks; `incident.py:1988` lacks lifecycle order check; BFF `postmortems/router.py` is GET-only (L81, L143); no FE review UI | `evidenced_gap` | `evidenced_gap` | `/management/postmortems` | src/management/pages/phase2/PostmortemLibrary.test.tsx (read-only list/detail); src/lib/bff-v1/postmortemClient.test.ts; owner service & BFF route inspection | POSTMORTEM-REVIEW-FLOW-20261227 (new Supervisor cross-repo follow-up: harden owner service + add BFF proxy first, then FE) |
| `PKT-005-degradation-banner` | #11 (backend-delivery, `verified`) | `verified` | `verified` | `global shell (PlatformShell & AgoraLayout)` | src/components/layout/LiveStatusBanner.test.tsx | Existing LiveStatusBanner substrate (no new card) |
| `PKT-005-sse-substrate` | #12 (backend-delivery, `verified`) | `verified` | `verified` | `global SSE substrate` | src/lib/bff-v1/__tests__/sse.test.ts; e2e/08-sse-reconnect.spec.ts | Existing liveSse substrate (no new card) |
| `PKT-004-persona-management` | #13 (lovable-ui-task, `superseded`); archived PKT-004 | `superseded` | `verified` | `/management/personas`, `/management/personas/:id` … | src/management/pages/PersonaDetail.test.ts; src/management/pages/PersonaOnboarding.test.ts | Existing PersonaDetail / PersonaOnboarding pages (no new card) |
| `PKT-004-persona-drilldowns` | #14 (backend-delivery, `verified`); archived PKT-004 | `verified` | `verified` | `/management/personas`, `/management/personas/:id` … | src/management/pages/PersonaDetail.test.ts; src/management/pages/oversight/PersonaFleetPage.test.tsx | Existing Persona drilldowns (no new card) |
| `PKT-004-deployment-approval-drilldowns` | #16 (ui-done, `verified`); archived PKT-004 | `verified` | `verified` | `/management/deployments`, `/management/deployments/:id` … | src/management/pages/DeploymentDetail.test.tsx; src/management/pages/Operations.test.tsx | Existing Deployment / Approval drilldowns (no new card) |
| `PKT-006-approval-queue` | #17 (ui-done, `verified`) | `verified` | `verified` | `/management/approvals`, `/management/human-inbox` | src/management/pages/Operations.test.tsx; src/management/pages/oversight/HumanInboxPage.test.tsx | Existing Approvals & Human Inbox (no new card) |
| `PKT-007-deployment-diff` | #18 (ui-done, `evidenced_gap`) | `evidenced_gap` | `evidenced_gap` | `missing standalone route or DeploymentDetail tab` | evidenced gap: zero grep hits for deployment-diff in execute-plans src/ | FE-RC6-DEPLOYMENT-DIFF-VIEW-20261227 (new Supervisor follow-up) |
| `PKT-008-rollback-review` | #19 (ui-done, `evidenced_gap`) | `evidenced_gap` | `evidenced_gap` | `missing standalone route; generic rollback confirm in DeploymentDetail.tsx` | evidenced gap: zero grep hits for rollback-review in execute-plans src/; no position-impact table or stale-position approval guard | FE-RC6-DEPLOYMENT-DIFF-VIEW-20261227 (bundle with PKT-007 as deployment-diff & rollback-review read-only packet viewer) |
| `PKT-009-governance-audit-rail` | #20 (ui-done, `verified`) | `verified` | `verified` | `/management/audit`, `/audits` | src/management/pages/Operations.test.tsx; e2e/16-audit-correlation.spec.ts | Existing Audit page & AuditTimeline (no new card) |
| `PKT-consultation-workbench` | #21 (spec-request, `superseded`) | `superseded` | `superseded_by_architecture` | `/management/meetings`, `/management/governance/consult` … | src/management/pages/meetings/meetings.test.tsx; src/agora/pages/learning/CommitteePage.test.tsx | Superseded by CW-01..04 & MeetingsCenter (no new card) |
| `PKT-knowledge-workbench` | #22 (spec-request, `superseded`) | `superseded` | `superseded_by_architecture` | `/management/knowledge`, `/management/evidence` … | src/management/pages/phase2/KnowledgeInbox.test.tsx; src/management/pages/oversight/EvidenceExplorerPage.test.tsx | MEMORY-KNOWLEDGE-HOSTED-ACCEPTANCE-20261113 (existing hosted acceptance card) |
| `PKT-010-runtime-state-board` | #23 (ui-done, `verified`) | `verified` | `verified` | `/management/runtimes` | src/management/pages/Runtimes.test.tsx | Existing RuntimesPage (no new card) |
| `PKT-011-health-status-board` | #24 (ui-done, `superseded`) | `superseded` | `verified` | `/management/loops`, `/management/cockpit` … | src/components/management/LoopTruthView.test.tsx; src/management/pages/oversight/Ep5CanaryReadiness.test.tsx | ajoe734/execute-plans#1263 (merged a8a3269cf) & #1264 (merged 875a7fa22; no duplicate card) |
| `PKT-012-alerts-rail` | #25 (ui-done, `verified`) | `verified` | `verified` | `/management/alerts` | src/management/pages/Operations.test.tsx | Existing AlertsPage (no new card) |
| `PKT-013-operator-home` | #26 (ui-done, `superseded`) | `superseded` | `verified` | `/management/cockpit (canonical landing; /overview, /command-center, /one-ring redirect here)` | src/management/pages/oversight/CockpitOverview.test.tsx; src/management/components/cockpit/__tests__/CockpitReadModel.test.tsx | Existing Cockpit overview (no new card; brand typo fixed in PR #1263) |
| `PKT-014-paper-live-drift` | #27 (ui-done, `superseded`) | `superseded` | `unverified` | `/management/strategies/:id (Paper vs Live tab); no standalone /paper-live-drift route` | missing_original_evidence: StrategyPaperLiveTab.tsx has no dedicated unit test file; trading-pulse consistency currently in flight | BFF-MGMT-PNL-AND-PULSE-CONSISTENCY-20261226 (existing active BFF card for pulse/PnL consistency) |
| `PKT-003-inspiration-graph` | #28 (lovable-ui-task, `superseded`) | `superseded` | `superseded_by_architecture` | `superseded by /management/lineage single-object lookup` | src/management/pages/phase2/LineageExplorer.test.tsx | Superseded by 2026-11-25 RC6 operator lineage decision (no new card) |
| `EW-05-mutation-review` | #29 (lovable-ui-task, `superseded`) | `superseded` | `unverified` | `/management/evolution-journal`, `/management/evolution/:id` | src/management/pages/oversight/EvolutionJournalPage.test.tsx; src/management/pages/EvolutionDetail.test.tsx | Existing EvolutionJournal / EvolutionDetail flow (no new card) |
| `CW-01-consult-request` | #30 (ui-done, `superseded`) | `superseded` | `verified` | `/management/meetings`, `/management/governance/consult` | src/management/pages/meetings/meetings.test.tsx; src/management/pages/governance/GovernanceErrorStates.test.tsx | Existing Meetings Center & Consult Rules (no new card) |
| `CW-02-debate-transcript` | #41 (lovable-ui-task, `superseded`) | `superseded` | `verified` | `/management/meetings/:id`, `/agora/committee` | src/management/pages/meetings/meetings.test.tsx; src/agora/pages/learning/learning.pages.test.tsx (rounds/positions assertions) | Existing MeetingDetail & CommitteePage (no new card) |
| `CW-03-committee-board` | #37 (ui-done, `verified`) | `verified` | `verified` | `/agora/committee`, `/management/meetings` | src/agora/pages/learning/CommitteePage.test.tsx; src/agora/pages/learning/learning.pages.test.tsx | Existing CommitteePage (no new card) |
| `CW-04-redteam-memo` | #40 (ui-done, `superseded`) | `superseded` | `verified` | `/agora/committee (dissent memo section)` | src/agora/pages/learning/learning.pages.test.tsx (memo-dissent-1 red-team dissent assertion) | Existing CommitteePage memos/dissent (no new card) |
| `RW-01-research-ticket` | #31 (ui-done, `superseded`) | `superseded` | `verified` | `/management/experiments`, `/management/experiments/:id` | src/management/pages/ResearchList.test.tsx; src/management/pages/ResearchDetail.test.tsx | Existing Experiments pages (no new card) |
| `RW-02-search` | #33 (ui-done, `superseded`) | `superseded` | `unverified` | `/management/experiments`, `/management/alpha-factory` … | src/management/pages/phase2/AlphaFactoryBoard.test.tsx; src/lib/bff-v1/__tests__/searchResults.test.ts | ajoe734/execute-plans#1264 (merged 875a7fa22 for AlphaFactory; BFF route retired) |
| `RW-03-analyze` | #38 (lovable-ui-task, `unverified`) | `unverified` | `unverified` | `/management/experiments/:id (no /research/analyze route)`, `/agora/strategy-workshop` | missing_original_evidence: zero FE callers for /api/v1/research/analysis or /bff/research-analyses in execute-plans src/ | EVOLUTION-RESEARCH-OWNER-CAPTURE-20261226 / ongoing Research consolidation (no duplicate FE card opened pending product confirmation) |
| `RW-04-experiment-launch` | #35 (ui-done, `verified`) | `verified` | `verified` | `/management/experiments`, `/management/experiments/:id` … | src/management/pages/ResearchDetail.test.tsx; src/agora/pages/strategy-workshop/ResearchPlanPanel.test.tsx | Existing Experiments & ResearchPlanPanel (no new card) |
| `RW-05-artifact-compare` | #46 (ui-done, `verified`); #48 (lovable-prompt, `duplicate`); #48 duplicates #46 as Lovable prompt issue | `verified` | `verified` | `/management/artifacts/:id (Diff tab)` | src/management/pages/ArtifactDetail.test.tsx | Existing ArtifactDetail & ArtifactDiffPanel (no new card; #48 duplicate of #46) |
| `KW-01-institutional-memory` | #32 (lovable-ui-task, `superseded`) | `superseded` | `verified` | `/management/persona-tools/memory`, `/management/governance/memory` | src/management/pages/persona-tools/personaTools.pages.test.tsx; src/management/pages/governance/GovernanceErrorStates.test.tsx | MEMORY-KNOWLEDGE-HOSTED-ACCEPTANCE-20261113 (existing hosted acceptance card) |
| `KW-02-research-notes` | #42 (ui-done, `unverified`) | `unverified` | `unverified` | `/management/persona-tools/feedback (notes submission)`, `/management/knowledge` | src/management/pages/persona-tools/personaTools.pages.test.tsx (feedback page); src/management/pages/phase2/KnowledgeInbox.test.tsx (shows unconnected source warning) | MEMORY-KNOWLEDGE-HOSTED-ACCEPTANCE-20261113 (existing hosted acceptance card) |
| `KW-03-evidence-refs` | #43 (lovable-ui-task, `verified`) | `verified` | `verified` | `/management/evidence`, `/management/evidence/:id` | src/management/pages/oversight/EvidenceExplorerPage.test.tsx; PR #1261 (merged de1ea94c0: quarterly evidence refs links) | Existing Evidence Explorer (PR #1261 merged & deployed at de1ea94c0; no new card) |
| `KW-04-insight-cards` | #44 (lovable-ui-task, `unverified`) | `unverified` | `unverified` | `/management/knowledge`, `/management/persona-tools/feedback (insights submission)` | src/management/pages/phase2/KnowledgeInbox.test.tsx (unconnected source honesty check) | MEMORY-KNOWLEDGE-HOSTED-ACCEPTANCE-20261113 (existing hosted acceptance card) |
| `KW-05-strategy-spec` | #45 (backend-delivery, `verified`) | `verified` | `verified` | `/management/strategies/:id (Spec tab)` | src/management/pages/StrategyDetail.spec.test.tsx; src/management/components/detail/StrategySpecTab.poolRules.test.tsx | Existing StrategyDetail spec tab (PR #1263 merged; no new card) |
| `TW-01-teaching-dialog` | #34 (ui-done, `superseded`) | `superseded` | `verified` | `/management/persona-tools/lab`, `/management/persona-tools/feedback` | src/management/pages/persona-tools/personaTools.pages.test.tsx | Existing PersonaLabPage / FeedbackPage (no new card) |
| `TW-02-parameter-controls` | #47 (ui-done, `superseded`) | `superseded` | `verified` | `/management/persona-tools/lab`, `/management/strategies/:id` | src/management/pages/persona-tools/personaTools.pages.test.tsx | Existing PersonaLabPage & StrategyParamsEditor (no new card) |
| `TW-03-before-after-compare` | #39 (ui-done, `superseded`) | `superseded` | `verified` | `/management/persona-tools/lab`, `/agora/trading-room` | src/management/pages/persona-tools/personaTools.pages.test.tsx; src/agora/pages/trading-room/ShadowComparisonPanel.test.tsx | Existing PersonaLabPage & ShadowComparisonPanel (no new card) |
| `TW-04-teaching-replay` | #36 (ui-done, `superseded`) | `superseded` | `verified` | `/management/persona-tools/lab (change log / undo / accept)` | src/management/pages/persona-tools/personaTools.pages.test.tsx | Existing PersonaLabPage (no new card) |
| `MANAGEMENT-AI-LOVABLE-PUBLISH` | #52 (legacy-publish, `superseded`) | `superseded` | `superseded_by_architecture` | `https://app.dev.mvl-cap.tw (Pantheon dev VM via Caddy)` | https://app.dev.mvl-cap.tw/deployment.json (accepted de1ea94c0b7d / f393f43e8122) | Superseded by Pantheon-owned dev hosting (no new card) |
| `BFF-2026-05-07-final` | ajoe734/pantheon#3927 | `superseded` | `verified` | `global BFF client & v1 commands / actions / SSE` | pantheon#3927 (457 BFF tests at d39496c4); D1-D6 checked live against command runtime ecd7b53bb6aed2f0a9756165fb8445516e814d8f | Closed historical backend delivery (no duplicate card; monitor D1 only if product requires intervention decision route) |

## 4. 沿用既有在途卡片（不重複開卡）

- `ajoe734/execute-plans#1263`（已合併於 `a8a3269cf`）：Pantheon 品牌錯字、Strategies 非退役分頁標籤、EP5 refresh/export handlers、RoutePolicies/ConsultRules/PermissionMatrix/LineageExplorer 錯誤重試。
- `ajoe734/execute-plans#1264`（已合併於 `875a7fa22`）：DataSources pills、LoopTruthView badges、AlphaFactory 分頁與文案、GovernanceQueue 1440px 欄位。
- `BFF-MGMT-PNL-AND-PULSE-CONSISTENCY-20261226`（`in_progress`）：exposure PnL、holdings scope、trading pulse 小計與 hold stage。
- `MEMORY-KNOWLEDGE-HOSTED-ACCEPTANCE-20261113`（`in_progress`）：記憶與知識庫 hosted 驗收（KW-01/02/04）。
- `FE-MGMT-ZERO-TOKEN-TIER1-GATE-20261226-DEV`（`in_progress`）與 `OPS-MGMT-CROSS-PAGE-INVARIANT-PROBE-20261226-DEV`（`review`）。

## 5. 交由 Supervisor 接續的唯一可執行修正卡

詳細機器可讀規格見 [`legacy-disposition.json`](./legacy-disposition.json) 的 `supervisor_followup_tasks`：

### `FE-RC6-CAPITAL-BINDING-DRILLDOWNS-20261227`（`execute-plans` / `RC6` / `P2`）
- 涵蓋功能: `PKT-004-capital-binding-drilldowns`（front-ai-trading-system#15, execute-plans#409, pantheon#21）
- 入口: `/management/governance-decisions?tab=capital`, `/management/capital/:id`, `/management/personas/:id (Capital Binding tab)`, `/management/performance?tab=exposure`, `/management/bindings (new read-only CP-03 list route)`, `/management/bindings/:id (new read-only CP-04 detail route)`
- 預計檔案: `src/lib/bff-v1/paths.ts`, `src/lib/bff-v1/capitalPools.ts`, `src/lib/bff-v1/dto.ts`, `src/App.tsx`, `src/management/navigation/managementRouteManifest.ts`, `src/routes/management/registry.tsx`, `src/management/pages/CapitalPoolDetail.tsx`, `src/management/components/detail/BindingsMatrix.tsx` …（共 16 檔，詳見 JSON）
- 驗收條件:
  - Wire read-only CP-03 (GET /api/v1/bindings with server-side persona_id/capital_pool_id/validity params) and CP-04 (GET /api/v1/bindings/{binding_id}) through BFF client with zero client-side joining or writes.
  - CapitalPoolDetail Overview and Bindings tab render actual PersonaCapitalBinding rows with links to Binding Detail and Persona Detail; remove or wire dead Edit button at CapitalPoolDetail.tsx:230 (no silent no-op button).
  - PersonaCapitalBindingTab queries GET /api/v1/bindings?persona_id={personaId} without hiding bindings lacking strategies and formats pool currency truthfully (remove hardcoded '$' at line 85).
  - PortfolioExposure pool rows include a direct link to /management/capital/:id.
  - Focused Vitest suites, npm run typecheck:app, eslint on touched files, npm run test:contract, and governed dev build pass.
  - Preserve cross-family independent review and required CI checks; zero trading, capital-limit, or release mutations.

### `POSTMORTEM-REVIEW-FLOW-20261227`（`pantheon (owner service + new BFF proxy first) -> execute-plans (FE follow-up)` / `RC6` / `P2`）
- 涵蓋功能: `PKT-003-post-incident-review`（front-ai-trading-system#10）
- 入口:
  - `pantheon:POST /api/postmortems/{postmortem_id}/status`（owner service `services/postmortems/main.py:1165` `update_status` — 目前無認證／tenant／actor 依賴；`services/incident/incident.py:1988` 未強制狀態轉移順序）
  - `pantheon:POST /api/v1/postmortems/{report_id}/status`（擬於 `services/control-plane/bff/postmortems/router.py` 新增之認證 BFF 代理路由；現行該檔僅有兩個 GET：L81 與 L143）
  - `execute-plans:/management/postmortems`（`PostmortemLibrary.tsx` 審閱／狀態轉移 UI，呼叫上述新 BFF 代理路由）
- 預計檔案: `pantheon:services/postmortems/main.py`, `pantheon:services/postmortems/models.py`, `pantheon:services/incident/incident.py`, `pantheon:services/postmortems/test_main_routes.py`, `pantheon:services/control-plane/bff/postmortems/router.py`, `pantheon:services/control-plane/bff/postmortems/service.py`, `pantheon:services/control-plane/bff/ports/lifecycle_telemetry_governance.py`, `pantheon:services/control-plane/bff/tests/test_postmortem_router.py`, `execute-plans:src/lib/bff-v1/postmortemClient.ts`, `execute-plans:src/management/pages/phase2/PostmortemLibrary.tsx`, `execute-plans:src/management/pages/phase2/PostmortemLibrary.test.tsx`
- 驗收條件:
  - Harden owner service `pantheon:services/postmortems/main.py:1165` (`POST /api/postmortems/{postmortem_id}/status`) with mandatory write/review authentication, verified tenant boundary, and verified actor identity attribution, and enforce strict lifecycle transition order (`draft -> review -> approved -> published`) in `pantheon:services/incident/incident.py` (`update_postmortem_status`), rejecting unauthenticated, wrong-role, cross-tenant, and out-of-order transitions.
  - Add an authenticated, role-gated BFF proxy route (`POST /api/v1/postmortems/{report_id}/status`) in `pantheon:services/control-plane/bff/postmortems/router.py`, `service.py`, and `ports/lifecycle_telemetry_governance.py` forwarding verified actor/tenant context to the owner service while preserving the existing GET L81/L143 read routes and default hiding of infrastructure drafts.
  - Expose review/status-transition UI in `execute-plans:src/management/pages/phase2/PostmortemLibrary.tsx` via `src/lib/bff-v1/postmortemClient.ts` against the new BFF proxy route (never calling the owner service directly), gated by backend permissions and `realWritesEnabled`.
  - Pass deterministic pytest tests in `pantheon:services/postmortems/test_main_routes.py` (auth/actor/tenant/transition-order + existing EVO-003 delivery tests) and `pantheon:services/control-plane/bff/tests/test_postmortem_router.py`, plus `execute-plans:src/management/pages/phase2/PostmortemLibrary.test.tsx`, `typecheck:app`, cross-family independent review, and required CI checks.

### `FE-RC6-DEPLOYMENT-DIFF-VIEW-20261227`（`execute-plans` / `RC6` / `P3`）
- 涵蓋功能: `PKT-007-deployment-diff`, `PKT-008-rollback-review`（front-ai-trading-system#18, front-ai-trading-system#19）
- 入口: `/management/deployments/:id (Diff & Rollback Review tabs/panels)`
- 預計檔案: `src/lib/bff-v1/paths.ts`, `src/lib/bff-v1/deployments.ts`, `src/management/pages/DeploymentDetail.tsx`, `src/management/pages/DeploymentDetail.test.tsx`, `src/i18n/locales/en-US.ts`, `src/i18n/locales/zh-TW.ts`, `docs/deployment/evidence/FE-RC6-DEPLOYMENT-DIFF-VIEW-20261227/evidence.json`
- 驗收條件:
  - Consume live GET /api/v1/operator/deployment-diff/{plan_id} and GET /api/v1/operator/rollback-review/{rollback_id} via BFF client as read-only inspection views inside DeploymentDetail.
  - Show degraded/stale-position warnings and disable approval CTA when meta.surfaces reports degraded/unavailable.
  - Preserve backend-shaped allowedActions, focused Vitest tests, typecheck:app, eslint, cross-family review, and required CI checks.
