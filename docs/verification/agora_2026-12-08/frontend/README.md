# Latest frontend direction verification

## Snapshot and conclusion

This is a read-only review of execute-plans `3bf4cc664485e9dd58732f770bfc4c3a6b5bf01b` against Pantheon `a4a7056ff533d9b5af655055971ddd13cdb5eabd`. It does not assert either commit is deployed. All product source and lockfiles are unchanged. Only an isolated checkout's dependencies, ignored build output and untracked audit files were written.

The published code improves Workspace concurrency/retry handling and parameter-sensitive cache identity. Its existing focused tests, both TypeScript gates, canonical contract checker and production build pass. It nevertheless does not yet preserve the user-selected data source across the actual request transport. Query/row/error mappings also remain inconsistent. Passing these existing gates is therefore insufficient evidence of the corrected SD being implemented.

The test results below distinguish current behavior from pending v2.3 activation contracts. Missing Data V2, evaluator-semantic pins and the final Plugin release/status wiring are not described as new regressions or as work that the old PR explicitly promised to finish.

## What actually ran

| Check | Result | Evidence |
|---|---|---|
| `npm ci --no-audit --no-fund --prefer-offline` | exit 0; 947 packages installed | `npm-ci.log` |
| `npm run typecheck:app` | exit 0 | `typecheck-app.log` |
| `npm run typecheck:agora` | exit 0 | `typecheck-agora.log` |
| Selected project tests | 12 files, 289 tests passed | `targeted-baseline.json` |
| Contract/provenance tests | 2 files, 18 tests passed | `contract-tests.json` |
| Agora i18n guard | 1 file, 8 tests passed | `i18n-guard.json` |
| Additional contract probes with actual modules | 1 file, 16 tests; 9 positive controls passed, 7 desired-contract assertions failed | `negative-contract-audit-round2.json` |
| Canonical cross-repo contract drift checker | exit 0; 52 schemas, 99 routes, 78 sha256 entries, 2 Registry releases aligned | `contract-drift-final.log` |
| Production strict-live build | exit 0; Vite reports 30.82 seconds | `production-build.log` |
| Existing Management bundle budget | exit 0 | `bundle-budget-2026-12-08.json` |

Unique final test cases: **331 total, 324 passed, 7 failed**. The 315 existing tests all passed. Do not count the earlier 10-test probe, its later 16-test rerun, or the setup failure as additional independent test cases.

Node: v24.22.3. Tests use Vitest 3.2.7 and jsdom. The actual project config's global setup requires Playwright browser revision 1255 even for selected jsdom tests. That initial run stopped before tests. An actual browser installation was attempted and failed with `CDN Site Unavailable`. The attached audit config preserves the original plugins, aliases, environment and setup files, while explicitly omitting only that browser-download global setup. These are real module/component tests, not a claim that the unmodified full project/browser suite passed. The separate parent audit owns the real Chromium/Firebase CSP test.

### Selected project coverage

`PluginRuntime.test.ts` 23; `PluginWidgetHost.test.tsx` 3; `WorkspaceGridEditor.test.tsx` 16; `WorkspaceProposalPreview.test.tsx` 4; `WorkspaceWidgetRevisionDrawer.test.tsx` 6; `ChartSpecRenderer.test.tsx` 14; `WidgetDataResolver.test.ts` 14; `registry.test.ts` 10; `useWidgetData.test.tsx` 2; `TradingRoomPage.test.tsx` 71; `TradingRoomWorkspace.test.tsx` 51; `tradingRoom.test.ts` 75.

PluginRuntime exercises actual reviewed plugin modules and lifecycle state transitions, including mount/update/theme/resize, denied-to-ok and ok-to-denied, repeated disposal/listener cleanup, stale asynchronous imports, pinned catalog checks and upgrade/rollback. Some negative cases supply synthetic plugin modules/catalogs. PluginWidgetHost mocks its data hook. ChartSpecRenderer tests mock ECharts/Recharts components; they verify dispatch/guards/fallbacks, not actual canvas rendering, frame time or visual parity. These distinctions matter when assessing activation readiness.

## Seven reproduced assertions and their controls

The additional test imports the real Registry, resolver, HTTP query client, query mapper, error normalizer and error-copy function. Only the HTTP boundary is replaced with a capture/fixture; this proves the frontend's actual wire body, while the sibling backend audit separately exercises real HTTP/store behavior.

| ID | Observed behavior | Positive control | Source at the pinned FE commit |
|---|---|---|---|
| FE-01 | Both registered sources `agora.candidate.members` and `agora.candidate.score_components` produce byte-equivalent request bodies: tenant/user, `widget_type`, params only. The selected source never reaches BE. | Real Registry admits both; allowed source fetch succeeds; changing `limit` changes the captured body. | `src/agora/widgets/WidgetDataResolver.ts` 224–249; `widget_registry.v2.json` 234–249 |
| FE-02 | Missing Registry entry is not rejected: `factor_series` is absent from Registry v2, but the resolver dispatches its HTTP query. | Unsupported Registry version and disallowed source on an existing entry both stop before HTTP. | `WidgetDataResolver.ts` 218–237 |
| FE-03 | `evaluator_semantics_version: factor_rule_eval.v2` is silently removed by the Factor mapper. This is a corrected-contract activation blocker, not evidence that Data V2 was already published. | All six currently supported Factor fields are retained. | `src/agora/trading-room/WorkspaceGridEditor.tsx` 320–358 |
| FE-04 | Unknown Factor query fields are silently discarded instead of explicitly rejected or forwarded for BE rejection. | Ordinary supported `limit` and all six supported Factor fields survive. | `WorkspaceGridEditor.tsx` 329–358 |
| FE-05 | A normalized real-shaped BFF 412 envelope with `details.reason=workspace_already_exists` gets generic stale-proposal copy, because FE reads `detail_type`. CAS rejection still occurs; this is an error-copy defect. | The existing test-fixture `detail_type` shape selects the intended specific message. | `src/agora/pages/trading-room/TradingRoomWorkspace.tsx` 62–70; BE `services/control-plane/bff/auth/policy.py` 256–302 |
| FE-06 | Funnel payload `{funnel_stages:{shortlisted:1}}` becomes `{stage:'shortlisted',count:1}` although its actual Registry requires `status,count`. | Already canonical `{status,count}` rows retain those fields. | `WidgetDataResolver.ts` 121–132; `widget_registry.v2.json` 178–193 |
| FE-07 | BE's declared `DATASET_NOT_ENTITLED` reason becomes `unavailable`, not `denied`; the general denial-wide purge branch is not selected. No cross-tenant leak was demonstrated. | `FORBIDDEN` selects denied. | `WidgetDataResolver.ts` 145–152, 259–265; BE `bff/agora/trading_data/models.py` 23–31 |

Minimum corrective direction: preserve a typed source identity and query through the existing operation; reject unsupported/unknown semantics, make Registry admission total, use one canonical adapter row shape, and consume the real BFF reason vocabulary. Do not add another endpoint or a second query/evaluator authority to work around these mismatches. BE's existing request model is still V1 (`tenant_id,user_id,widget_type,cutoff,params`, extra fields forbidden); introducing V2 requires the explicit shared schema/consumer migration rather than unilaterally sending new fields to V1.

## What is correct and what remains unpublished/incomplete

Workspace accept now supplies If-Match, including the no-workspace sentinel; proposal base ETag metadata is retained; retries reuse an idempotency key for the same proposal/If-Match, and 412/428 lead to refresh/review. Relevant files are `src/lib/bff-v1/agora/tradingRoom.ts` 349–355 and 1330–1353, and `src/agora/pages/trading-room/TradingRoomWorkspace.tsx` 834–856. The actual existing tests passed. Do not infer an ETag bypass from the error-copy defect.

Resolver cache identity includes tenant, user, entitlement, Registry version, widget, source, cutoff and serialized params (`WidgetDataResolver.ts` 172–182). This is a useful correction. It cannot repair source identity omitted from the transport. Cache/abort/identity tests passed within the selected suite; this is not an exhaustive security certification.

The current generated contracts **are aligned**. Initial apparent drift was entirely local shallow-git provenance: the generator used the shallow boundary as the latest source commit. After fetching full backend history, the exact unmodified checker passed. Diagnostic logs/diff are retained so this false positive is auditable. CI already uses `fetch-depth: 0` for the Pantheon contract checkout (`.github/workflows/branch-ci.yml` 222–236); there is no finding that CI missed current generated type drift.

There remains an architectural migration issue: the generator reads bundle 1.13, three separately hardcoded v3_1 schemas, and Python models via a regex parser (`scripts/contract-drift-check.mjs` 20–33, 235–364). This can be an explicitly owned interim V1 projection. It is not yet the corrected single-bundle handoff, and should not become a permanent second source list. Pydantic-derived generation itself is not inherently wrong.

Plugin lifecycle work is real but is not full WP-7 completion. `src/agora/plugins/catalog.ts` 1–5, 25–46 imports a hand-maintained catalog plus raw TypeScript source and separately loads the compiled module; `PluginRuntime.ts` 141–154 verifies the raw-source digest. It therefore does not yet verify the emitted runtime artifact graph required by the corrected Freeze. Runtime status defaults to this in-bundle catalog (`PluginRuntime.ts` 218–225); there is no reviewed live status operation shown by this frontend implementation. `WorkspaceGridEditor.tsx` 38, 599–608 dispatches ChartSpecRenderer and does not wire PluginWidgetHost. These are previously documented follow-through items, not a newly discovered regression in v2.3 work.

The actual Registry has 42 entries, 1 allowing Vega-Lite and 0 plugin renderer entries. Current ChartSpec dispatch still selects Recharts for simple kinds (`registry.ts` 530–540; `ChartSpecRenderer.tsx` 637–655), and both ECharts and Recharts are statically imported (`ChartSpecRenderer.tsx` 1–16). The reviewed source does not establish four active permanent renderer engines. The required migration and Vega/plugin activation still need their published implementation/wiring evidence. Unpublished worker-local changes cannot be assessed from these commits.

## Production bundle measurement

The existing checker measures the largest `index-*.js` and `evidence-*.js` only (`scripts/bundle-budget-check.mjs` 18–21, 55–78). Its PASS is valid for those measurements:

| Measurement | JS files | gzip bytes | KiB |
|---|---:|---:|---:|
| Initial entry | 1 | 418,723 | 408.91 |
| Evidence route chunk | 1 | 47,376 | 46.27 |
| Agora route chunk itself | 1 | 590,867 | 577.02 |
| Additional static imports needed for Agora after entry | 38 | 790,555 | 772.03 |
| Cold entry + Agora static dependency closure | 39 | 1,209,278 | 1,180.94 |

The custom read-only measurement uses the Vite manifest, recursively follows `imports`, deduplicates files and uses the same Node gzip level 9 as the existing gate. It does not include dynamic follow-up imports, CSS, auth/SSE network activity, browser execution time or cache effects. `src/routes/agora.tsx` 1–11 statically aggregates the Trading Room, learning, performance and workshop modules, so this is the published Agora route package, not a measurement of one chart alone.

The corrected SD explicitly says the 800 KiB Management initial-entry budget is not an established cap for all Agora lazy chunks (`02_SD` packaging, and Plugin Freeze packaging). Accordingly, the 1,180.94 KiB total is **measured cost, not an invented release-budget failure**. Conversely, the original gate's PASS does not establish a complete Agora route budget or renderer performance acceptance. A scoped route budget and migration evidence remain necessary.

## Reproduction in another isolated checkout

`ROOT` below is a placeholder for an isolated frontend checkout at the pinned SHA, `BE_ROOT` for the backend checkout at its pinned SHA with complete git history, and `EVIDENCE` for this directory. Replace paths; there is no need to use the original workspace path. Product files need no modifications.

1. Use Node 24; run `npm ci --no-audit --no-fund --prefer-offline` in ROOT.
2. Copy `vitest.audit.config.ts` to ROOT and `direction-contract.test.tsx` to ROOT/.audit/. These are untracked audit files; keep the product's original `vitest.config.ts` untouched.
3. Run the exact commands in `summary.json`. The negative probe is expected to exit 1 with the seven assertions above. The positive controls are part of the same test file.
4. Build with the explicit strict-live dev profile in `summary.json`; `--manifest` adds build metadata without changing product source. No deployment occurs.
5. Run the existing budget checker, then `node "$EVIDENCE/measure-route-closure.mjs" "$ROOT" "$EVIDENCE/bundle-route-closure.json"`.

`summary.json` records both portable commands and the actual original working directories. Logs from failed setup/provenance diagnosis are historical diagnostic artifacts; the final results identified in the table are authoritative. The evidence package intentionally omits node_modules and dist; these are reproducible from the lockfile and recorded commands.
