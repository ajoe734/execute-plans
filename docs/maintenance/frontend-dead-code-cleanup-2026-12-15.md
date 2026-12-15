# 前端 dead-code 清理與現行入口 — 2026-12-15

## 狀態與範圍

基準為 `ajoe734/execute-plans@dev` `ec0eef45c033d7c2f9e5f6a740f1bd884bd3000b`。本清理 source patch 已完成並完成下述本地驗證，交付狀態為 **CLOSED_SOURCE_PENDING_DELIVERY**；此紀錄不表示已 review、merge、deploy 或完成 hosted 驗收。使用者明確要求把未完成工作任務化、檢查重複入口並刪除沒有執行的廢碼。

此次實際移除 **40 個未使用 source modules、3 個退休主機限定的 manual workflows、15 個專屬 direct dependencies**。package-lock 移除 38 個節點，沒有新增節點、保留節點變更或附帶版本升級。完整逐檔 before SHA、原 importers、保留原因與驗證結果在 [evidence.json](../deployment/evidence/FE-DEAD-CODE-CLEANUP-20261215/evidence.json)。

## 如何判斷可刪除

以 TypeScript compiler AST 盤點全部 1,096 個 tracked JS/TS files，涵蓋 static import/export、literal dynamic import、require、import type、`@` alias 與 bundler resolution；`src/main.tsx` 可到達 517 個 modules。再核對整個 repository 的 scripts、tests、workflows、config、docs 以及 `vite.config.ts` 的 filesystem alias。

初始 37 個無 inbound 的非 test source modules 中，30 個沒有任何具體消費者，另有 10 個只被這些待刪檔案消費的 cascade modules；移除後，已知 graph 中沒有剩餘 importer 指向這 40 個 modules。剩下 7 個「static graph 沒有 inbound」檔案有確定用途，完整保留：candidate1.2 由 candidateArtifact test/builder 消費，6 個 strict-live stubs 由 Vite filesystem alias 消費。沒有把檔名看起來舊或 import graph 不可達直接等同 dead code。

## 舊實作與現行唯一流程對照

| 本次刪除 | 現行流程／刪除依據 |
|---|---|
| `src/platform/components/LiveBffBanner.tsx` | 未 mount；`PlatformShell` 與 Agora layout 使用同一 `src/components/layout/LiveStatusBanner.tsx`。README/env 名稱同步修正。 |
| `src/lib/stateMachine.ts` | 無 caller 的舊 singleton；真實 entity lifecycle 由 `src/lib/stateMachines/` 與各 detail page 使用。 |
| `CriticalAnomalyPanel`、`LoopFlowMap`、`PersonaOodaMatrix` 與私有 `AnomalyBadge/Card/List` chain | 無現行掛載；Cockpit 使用目前 read-model/slim components 與 `CockpitOverview`，原 read-model hooks/頁面不變。 |
| `EvolutionRunsPanel` | 未掛載的舊 G-generation/fitness view；真實 program/runs/error readback 在 `src/management/pages/EvolutionDetail.tsx`。 |
| v3/v5/ooda unused barrels 與僅被它們使用的 v3 helper | 沒有 import/export consumer；目前 `App.tsx`、`managementRouteManifest` 與實際 page 管理路由/tab。其他仍直接被用到的 v3/v4 modules 保留。 |
| `mandateBreachDefaults`、`stateConflictToast` | 無 caller 的舊 normative helper copy；未改 active v4 runtime / optimistic-lock / owner error處理。 |
| 未使用 shadcn/AI component scaffolds、`NavLink`、`use-mobile` | 無 app/test/config/dynamic/public export consumer；未刪現行 Message/Conversation/PromptInput 或其他使用中的 UI 元件。 |

App 與 managementRouteManifest 的 compatibility redirects 只導向同一現行頁面，保留原 URL 相容性；不是另一套業務流程。正式 Plugin catalog/reviewed1.0/1.1 是 immutable 歷史版本；candidate1.2 仍有待完成的 D1 正式准入工作，全部保留。

### 40 個已刪 source modules

- `src/components/NavLink.tsx`
- `src/components/ai-elements/code-block.tsx`
- `src/components/ai-elements/tool.tsx`
- `src/components/ui/alert-dialog.tsx`
- `src/components/ui/aspect-ratio.tsx`
- `src/components/ui/avatar.tsx`
- `src/components/ui/calendar.tsx`
- `src/components/ui/carousel.tsx`
- `src/components/ui/chart.tsx`
- `src/components/ui/collapsible.tsx`
- `src/components/ui/context-menu.tsx`
- `src/components/ui/drawer.tsx`
- `src/components/ui/form.tsx`
- `src/components/ui/input-otp.tsx`
- `src/components/ui/menubar.tsx`
- `src/components/ui/navigation-menu.tsx`
- `src/components/ui/pagination.tsx`
- `src/components/ui/radio-group.tsx`
- `src/components/ui/resizable.tsx`
- `src/components/ui/sidebar.tsx`
- `src/hooks/use-mobile.tsx`
- `src/lib/stateMachine.ts`
- `src/lib/v3/evolutionSchemas.ts`
- `src/lib/v3/index.ts`
- `src/lib/v3/medium-low/index.ts`
- `src/lib/v3/pageTabs.ts`
- `src/lib/v3/processMapping.ts`
- `src/lib/v3/routes.ts`
- `src/lib/v4/mandateBreachDefaults.ts`
- `src/lib/v4/stateConflictToast.ts`
- `src/lib/v5/management/index.ts`
- `src/management/components/anomaly/AnomalyBadge.tsx`
- `src/management/components/anomaly/AnomalyCard.tsx`
- `src/management/components/anomaly/AnomalyList.tsx`
- `src/management/components/cockpit/CriticalAnomalyPanel.tsx`
- `src/management/components/cockpit/LoopFlowMap.tsx`
- `src/management/components/cockpit/PersonaOodaMatrix.tsx`
- `src/management/components/detail/EvolutionRunsPanel.tsx`
- `src/management/components/ooda/index.ts`
- `src/platform/components/LiveBffBanner.tsx`

### 15 個移除的 direct dependencies

- `@radix-ui/react-alert-dialog`
- `@radix-ui/react-aspect-ratio`
- `@radix-ui/react-avatar`
- `@radix-ui/react-collapsible`
- `@radix-ui/react-context-menu`
- `@radix-ui/react-menubar`
- `@radix-ui/react-navigation-menu`
- `@radix-ui/react-radio-group`
- `embla-carousel-react`
- `input-otp`
- `react-day-picker`
- `react-hook-form`
- `react-resizable-panels`
- `shiki`
- `vaul`

移除 direct `shiki` 不表示依賴樹中所有相關 transitive 語法套件或既有 bundle chunks 都消失；此紀錄只聲明無 active importer 的 direct entry 與相應 orphan lock nodes 已刪。

## 退休 hosted wrappers 與保留驗收義務

三個刪除的 workflows 都是 `workflow_dispatch`，不是 reusable `workflow_call`；其預設與 target guard 強制舊 `35.201.204.12.sslip.io` hosts，無法使用現在的 `https://app.dev.mvl-cap.tw` / `https://api.dev.mvl-cap.tw`。本次沒有對退休主機發出請求。

| 刪除 wrapper | 保留演算法與現行承接方式 |
|---|---|
| `.github/workflows/agora-hosted-acceptance.yml` | `agora-product-journey.spec.ts` 仍由目前 PFG Agora workflow / integration gate 執行；`persona-interaction-cross-repo-hosted.spec.ts` 仍由 integration gate 執行。`agora-winner-branch-hosted.spec.ts`、`agora-narrow-responsive-hosted.spec.ts` 保留，unique hosted 義務由既有 RC1 continuation 承接。 |
| `.github/workflows/srcm-p1-mgmt-ui-hosted-acceptance.yml` | `e2e/30-management-data-source-control.spec.ts` 的 `unmocked hosted` case 與現有 auth helper 保留，可使用下述 existing CLI；排入目前 post-deploy owner 的驗收，而非新增 wrapper。 |
| `.github/workflows/ppl-alloc-009-hosted-acceptance.yml` | `e2e/ppl-alloc-009-cross-repo-hosted.spec.ts` 完整保留。**spec 自身仍有 retired-host guard/network filter 與舊 auth 假設，必須先遷移，僅改 env 不足。** 這項 acceptance 仍未關閉。 |

下列目前正式 workflows 全部與基準逐 bytes 相同：`pantheon-integration-gate.yml`、`pantheon-dev-fe-deploy.yml`、`pantheon-proof-watchdog.yml`、`pfg-agora-journey-e2e-hosted-acceptance.yml`、`pfg-mgmt-journey-e2e-hosted-acceptance.yml`。所有 `e2e/` 檔案也逐 bytes 相同。本清理不提前修改既有 RC1 WP1.6 step4b/4c/4d/4e 的正式 delivery 收斂工作。

### 現有 runner 命令與必要前置

以下是現有 CLI 的具體承接方式，**不是本次已執行的 hosted 證據**。由既有 RC1/PFG owner 在合法 current-host session、exact served pair 與相符 deployment profile 下執行。

共同 target 使用 `PANTHEON_FE_BASE_URL=https://app.dev.mvl-cap.tw`、`PANTHEON_BFF_BASE_URL=https://api.dev.mvl-cap.tw`，SRCM 同時設定 `PANTHEON_BROWSER_BFF_BASE_URL` 為相同 BFF。`PANTHEON_HOSTED_E2E=1`、既有 tenant/auth session inputs、`PANTHEON_AUDIT_OUT_DIR` 與本次 exact FE/BFF SHA 由現有 owner 提供。credential 不寫進 repository 或報告。

SRCM 使用 `EXPECTED_FE_SHA` / `EXPECTED_BFF_SHA`（或 spec 接受的 `PANTHEON_FRONTEND_SHA` / `PANTHEON_BFF_SHA`）與現有 strict session。命令：

```sh
npx --no-install playwright test e2e/30-management-data-source-control.spec.ts --project=chromium --grep 'unmocked hosted' --retries=0 --trace=off
```

winner-branch 使用 `AG_DYNUI_FULL_006_HOSTED=1` 或現行 `PANTHEON_HOSTED_E2E=1`，沿用現有短效 session；只執行現有 spec：

```sh
npx --no-install playwright test e2e/agora-winner-branch-hosted.spec.ts --project=chromium --retries=0 --trace=off
```

narrow-responsive 使用 `AG_UIPOL_011_EXPECTED_FE_SHA`，可明確給 `AG_UIPOL_011_FE_BASE_URL` / `AG_UIPOL_011_BFF_BASE_URL`。它的 deployment gate 要求 `VITE_BFF_REAL_WRITES=false`，所以必須先選定符合的現有 read-only profile；不能在 operator-live build 逕自算通過或移除 gate。命令：

```sh
npx --no-install playwright test e2e/agora-narrow-responsive-hosted.spec.ts --project=chromium --retries=0 --trace=off
```

PPL **先完成 F04 migration**，才可執行：

```sh
npx --no-install playwright test e2e/ppl-alloc-009-cross-repo-hosted.spec.ts --project=chromium --retries=0 --trace=off
```

PPL migration 範圍包括 `DEV_FE_HOST`/`DEV_BFF_HOST`、deployment gate、request capture/filter、目前 auth helper，以及 `PPL_ALLOC_009_FE_BASE_URL` / `BFF_BASE_URL` / `EXPECTED_FE_SHA` / `EXPECTED_BFF_SHA` / `QUARTER` / `RUN_KEY` / `EVIDENCE_DIR` 的本次明確輸入。不得沿用過期 quarter/run ID 或用任意 host override 當正常流程。

另 `scripts/probe-persona-governed-proposal-live.mjs` 仍由 integration gate 兩處呼叫，雖 guard 仍含退休 host，也**不是可刪 dead code**；F04 要修復 current-host 契約。`PANTHEON_OLD_BFF_URL` 在 browser probe 用來偵測錯誤舊 target，是 negative sentinel；保留，不能按字面 grep 全刪。

## 已驗證範圍

| 檢查 | 結果 |
|---|---|
| `npm run typecheck` | 通過；所有 source/dependency 清理完成後執行。 |
| production strict-live `npm run build` | 通過，39.05s；有既有 large-chunk warning，未宣稱 bundle performance 任務完成。 |
| `node scripts/generate-plugin-manifest.mjs --check dist` | 通過；emitted artifact graph parity OK。 |
| 標準 focused `CI=1 npm run test -- ...` | 在既有 globalSetup 因缺 `chromium-1255` / `chromium_headless_shell-1255` executable 停止，0 tests 執行；不是測試通過。 |
| 同一組相關 jsdom suites 的受限替代執行 | 外部 config import 原 `vitest.config.ts`、只設 `test.globalSetup=[]`；保留原 setupFiles、environment、transforms、aliases。**11 files / 152 tests 通過**。不表示 browser/hosted 驗收。 |
| lockfile / preserved-files / reference check | 38 removed nodes、0 added/changed retained nodes；上述 5 workflows、全部 E2E 與 Plugin/catalog bytes未變；已刪 modules沒有剩餘已知 importer。 |
| `git diff --check` | 通過。 |

Focused suites 覆蓋現行 LiveStatusBanner、entity stateMachines、Cockpit slim/read-model hooks、Evolution real runs、managementRouteManifest、Agora redirect/routes、Persona/SRCM/PPL source contracts。原 source tests 中只移除已刪 wrapper 的讀檔與兩個 wrapper-only assertion cases；剩餘實際 spec/session/pair/status/error/evidence checks 保留。

外部 test config 的唯一調整為：

```ts
import base from '/absolute/path/to/execute-plans/vitest.config.ts';
export default { ...base, test: { ...base.test, globalSetup: [] } };
```

執行 `npx --no-install vitest run --config <outside-repo-config> --maxWorkers=2 --testTimeout=15000 --hookTimeout=30000` 加上 evidence 中列出的 focused paths。正式 CI 仍使用原 repo config 與瀏覽器安裝步驟；沒有改 repo 測試 gate。

## 未完成工作之明確承接

| 交付索引 | 既有 owner chain 與工作內容 | 狀態 |
|---|---|---|
| F01 | WP7/WP2 與 `AGORA-VIZ-R2-PLUGIN-ARTIFACT-FE-20261212`：candidate1.2 正式 D1、artifact graph pin、status/count、新 emit ABI與 Workspace 互動。與 BE G01 coding 可平行，formal activation 等雙方 source artifacts。 | 待完成；candidate保留。 |
| F02 | WP8 / browser-verdicts：Library 完整 pin、ETag、replay、reopen/upgrade/rollback/revoke；消費 BE G01 shared descriptor resolver。 | 同 pair lifecycle待證。 |
| F03 | `AGORA-VIZ-R2-PROGRAM-HOSTED-ACCEPTANCE-20261208`：Library10 journeys回填原13領域矩陣；一般journeys可平行，Plugin/Factor/budget各依所屬 blocker。 | hosted未接受。 |
| F04 | 既有 RC1 WP1.6 continuation與各 acceptance owner：保留 unique specs，完成 PPL/current-host/auth遷移、仍被呼叫的 proposal probe guard修復，接入現有gate。 | wrapper已刪，義務未關閉。 |
| F05 | `FE-AGORA-TRADING-ROOM-PERFORMANCE-ALIGN-20261127`：`healthClass` 先 includes(healthy/available) 使 unhealthy/unavailable誤變綠色，改 exact mapping與頁面測試。 | 已確認bug；本cleanup未混入功能修復。 |
| F06 | 本次 cleanup交付，正常 dev review/merge/deploy owner。 | source清理完成，待delivery；不是新開發待辦。 |

每項詳細 files/functions、implementation sequence、API/event contracts、負向/重開/回滾驗收、dependencies與budget，由 [Pantheon 中央 task pack](https://github.com/ajoe734/pantheon/tree/task/PANTHEON-DELIVERY-CLEANUP-20261215/docs/04/pantheon_delivery_work_packages_2026-12-15) 的 F01..F06承接；該連結是本次交付分支，PR/merge 後由 publication owner 更新。索引不取代既有正式 task IDs。F06 的 source 清理已完成，只剩正常 review/merge delivery，不能再列成待開發功能。歷史 evidence不重寫，未做的 hosted工作不標完成。
