# Latest Agora frontend audit — source progress versus v2.3 acceptance

## Scope and conclusion

Frontend is pinned to `execute-plans@1f228445b71639d45729e6420c54a040d8726f6b`. The cross-repository contract check uses `pantheon@3c188663bc0b45a84a9c0f8ac6b69662e07a74ce`. The comparison frontend is `3bf4cc664485e9dd58732f770bfc4c3a6b5bf01b`. Product source, lockfiles and existing test configuration were not modified. Only isolated audit files, dependencies and build outputs were created.

**There is substantial implementation progress, but the merged frontend does not satisfy the v2.3 product acceptance path.** The new Vega adapter, lazy loading, plugin host wiring and Library UI are real contributions. Their passing component tests do not prove that a valid pinned Widget can pass the actual Workspace validator, query the intended source, execute only with current authorized plugin status, and complete a real Library install/render/replay journey.

This audit found a particularly consequential integration split: the current canonical WidgetSpec validator and the actual Workspace validator disagree in both directions. Workspace rejects an approved Vega composition and the newly registered Factor Widget, while accepting a plugin configuration the canonical Registry validator rejects. Three isolated probes reproduce these outcomes. Fix the existing Workspace admission path and its consumers; do not add another validator, entry point or host.

This directory contains local source/build/component evidence. It does not claim a new hosted browser, OAuth, real PostgreSQL or live provider run. Those evidence sets are owned separately by the parent audit and backend auditors.

## What improved

| Area | Verified progress | Remaining acceptance boundary |
|---|---|---|
| WP-5 renderer | Real Vega-Lite compiler/adapter/security/selection modules; actual Vega compile/parse/interpreter tests; ECharts, Vega and plugin host use lazy imports | The actual Workspace validator still assumes ChartSpec 1.0 and rejects a valid composed ChartSpec 2.0 before the renderer is reached. Target ChartSpec 2.1 is also not implemented. |
| Renderer retirement | Actual Agora Recharts rendering/dispatch/import path removed; the retired adapter is rejected | Recharts remains for unrelated Management/UI consumers. That is not evidence of a second active Agora renderer. |
| Bundle | Production build and budget gate pass; cold entry + Agora static JS closure reduced from 1,209,278 to 739,670 gzip bytes under the recorded method | Selected ECharts/Vega chunks add bytes when used. No hosted parse/evaluation or visual parity measurement was performed. |
| WP-7 wiring | Existing PluginWidgetHost is now connected to Workspace and suppresses the duplicate outer query; static manifest generation and revocation polling exist | The source-hash catalog, old ABI, unauthenticated static status feed, missing lease expiry and missing Registry authority remain inconsistent with the corrected freeze. |
| WP-8 UI | Shared Library browser/panels, save/publish/import/export/install/upgrade/rollback/revoke controls and real HTTP client methods exist | The six journey tests use a stateful fetch simulator. They do not validate real BE entitlements, replay receipt atomicity or a rendered Vega/plugin installation. |
| Error/localization | New Library mapper supports canonical `details.reason`; Library copy has 168 English and 168 Chinese keys with exact key parity | Older Workspace conflict-copy consumer still depends on `detail_type`. Existing i18n guard does not include the new Library directory in its static key scan. |

## Reproduced blockers

### FE-1 — Workspace admission is a second, incompatible authority

`src/agora/trading-room/workspaceValidation.ts:40–65` calls `getWidgetRegistryEntry(widget.widgetType)` without the record pin. That helper defaults to Registry v1 (`registry.ts:26,485–490`). It then validates `widget.chartSpec.kind`, a top-level ChartSpec 1.0 field. `WorkspaceGridEditor.tsx:469–470` runs that validator before resolving the record's Registry pin; the rendering branch at `717–742` is gated by its result.

`plugin-authority.test.ts` has three distinct failing assertions, each with a positive setup control:

1. `candidate_funnel` declares `renderer: chart_spec` and no plugin descriptor in the current Registry. `validateWidgetSpecV2_1AgainstRegistry` correctly returns `RENDERER_MISMATCH` for a plugin configuration. The actual Workspace validator accepts the corresponding legacy record. Existing `WorkspaceGridEditor.test.tsx:664–699` also mounts that legacy plugin record with mocked data, showing this is a reachable path.
2. `factor_series` is now present and active in Registry v2, and the supplied ChartSpec 1.0 grammar is valid. Workspace still looks in v1 and reports that the Widget type is unregistered. Adding the Registry entry alone did not make the Factor Widget available in Workspace.
3. A `branch_flow_price_overlay` Widget with an approved `vega_lite` layer composition passes the current canonical WidgetSpec 2.1 validator. Workspace rejects it because the composed ChartSpec has no top-level `kind`.

These probes test the canonical version that actually exists today. They do not pretend the target WidgetSpec 2.2/ChartSpec 2.1 implementation exists. The target versions are absent from the supported lists in `registry.ts:32–33`.

Workspace also omits `rendererAdapter` and `onPluginInteraction` when it calls `ChartSpecRenderer`. A valid composition would select Vega automatically after admission is corrected, but explicit adapter choice and reviewed plugin interaction effects are still not fully propagated. The renderer exposes `onPluginInteraction` and forwards it to the host; no Workspace caller provides the callback.

### FE-2 — Approved source identity and query semantics still disappear before HTTP

`WidgetDataResolver.ts:218–249` performs local source checks but builds the actual request with `tenant_id`, `user_id`, `widget_type`, `cutoff` and `params`, without the selected `dataSource`. In the probe, `candidate_ranking_table` has two genuinely approved Registry sources, `agora.candidate.members` and `agora.candidate.score_components`; resolving each produces identical actual HTTP bodies. Different cache keys do not let the backend distinguish the desired source.

The Registry lookup is guarded by `if (entry)`, so a genuinely absent Widget entry still reaches HTTP. The current backend may reject it; the frontend does not fail closed at its declared boundary.

`WorkspaceGridEditor.tsx:369–424` only retains six Factor query fields. It silently drops `evaluator_semantics_version: factor_rule_eval.v2` and unknown query fields. A governed query must not be silently changed before the backend validates it.

The 16-case direction probe also reproduces:

- Real normalized BFF `details.reason: workspace_already_exists` misses the old Workspace consumer's specific recovery copy and becomes generic proposal-stale copy.
- `funnel_stages` is converted to `{stage, count}` although the current `candidate_funnel` Registry requires `{status, count}`.
- `DATASET_NOT_ENTITLED` maps to `unavailable` instead of `denied`.

The original prior audit used missing `factor_series` as its absent-entry case. Since that entry has now been added, this rerun changes only that case's absent-entry target to `audit_missing_widget`. It does not report the old missing Factor Registry entry as still absent. The distinct new Workspace-v1 admission defect is covered separately.

### FE-3 — Plugin release/status wiring does not implement the corrected contract

The target is `SD_FREEZE_PLUGIN_RUNTIME.md`, revision 2.3, in the pinned backend documentation. It explicitly calls for refactoring the existing host/catalog, not creating a second runtime.

**Status freshness is not enforced.** `revocationPolling.ts:1–17,38–53,103–140` reads static `/plugin-manifest.json`, retains the bundled active catalog on failure and can back off to 600 seconds. It has no authorized Workspace/Library context status result or monotonic 120-second execution lease. The actual bundled host remains `ready` when the first status request fails, and remains `ready` after 121 seconds without a successful revalidation. The positive control confirms a received revocation does block the host. These are actual `PluginHost` and `PluginRevocationStore` tests with only the network feed injected, not a reimplementation of the expected behavior.

**Emitted artifact identity is still not the specified authority.** `catalog.ts` retains handwritten loaders and `?raw` source inputs. `PluginRuntime.ts:141–153` verifies a source hash under the name `artifact_digest`. `generate-plugin-manifest.mjs` produces `plugin_build_manifest.v1` containing that source pin plus single emitted-chunk hash/SRI metadata. The script and its check pass against their current definition, but do not generate the required canonical `PluginArtifactManifestV1` identity for the complete approved emitted graph, `source_digest`, `build_recipe_digest` and generated Registry-owned literal loader map. A standalone manifest and metadata comparison are not browser enforcement of integrity over the entire graph.

**Admission and ABI remain old.** Runtime admission checks the independent catalog and Registry version support rather than the canonical WidgetSpec/Registry descriptor and fresh authorized context. `hostApi.ts:19–23` uses `{type, payload}`; the freeze specifies canonical `{kind, params}`. The runtime implements same-major ABI compatibility, while the target requires exact supported ABI identity. Current shipped pins happen to be 1.0.0, so this is a contract implementation gap, not evidence that an incompatible future minor is already being executed.

This finding concerns governed reviewed component activation and revocation. It is not a claim that arbitrary remote user JavaScript can currently be loaded.

### FE-4 — Library journey evidence is not the required real journey

`LibraryJourneys.test.tsx:45–51` replaces all fetch calls with `LibraryJourneyTestHarness`; ECharts is mocked as a div at `36–42`. The tests are useful component/client state-machine coverage, and all six pass. They are not browser-to-real-BFF end-to-end tests.

`fixtures/libraryContractFixtures.ts:33–56` calls its fixture `makeVegaWidgetSpec`, but it creates a ChartSpec **1.0 bar**, for `branch_accumulation_heatmap`, without `renderer_adapter`. It therefore does not prove Vega composition save/install/render. The plugin fixture uses `agora.candidate_pool.stage_counts` (`:83`), while the real `candidate_funnel` Registry permits `agora.candidate.members`. Its hard-coded Registry checksum at `:30–31` also differs from the actual pinned Registry bytes. These fixtures do not exercise canonical Registry admission.

The backend auditor separately verified that the current integrated application factory does not supply the source-entitlement provider; install preview can return 201 with `canActivate: false`, and apply refuses activation. That does not mean create or publish must fail. Backend replay/concurrency/transaction defects are reported in the sibling Library evidence, not counted again as frontend test cases here.

## Verification counts — unique final cases only

| Final report | Files | Passed | Failed | Total | Meaning |
|---|---:|---:|---:|---:|---|
| `focused-suite.json` | 12 | 113 | 0 | 113 | New renderer/plugin/Library components and nearest consumers |
| `regression-suite.json` | 6 | 223 | 0 | 223 | TradingRoom page/workspace/client, contract/provenance and i18n regressions |
| `direction-contract.json` | 1 | 9 | 7 | 16 | Actual Registry/resolver/client/mapper boundary probes |
| `plugin-freshness.json` | 1 | 1 | 2 | 3 | Actual host + shared polling store with controlled network/time |
| `plugin-authority.json` | 1 | 0 | 3 | 3 | Canonical versus actual Workspace admission |
| **Total** | **21** | **346** | **12** | **358** | **336 existing cases + 22 additional cases** |

The twelve failed assertions are deliberately targeted contract expectations. They are not twelve independently deduplicated bugs. Earlier runs of the one-case admission probe are superseded by its final three-case report and are not added again.

The 113 existing focused cases are: LibraryJourneys 6, Library client 6, PluginRuntime 23, PluginWidgetHost 3, PluginWidgetHost lifecycle 6, pluginManifest 4, revocationPolling 6, WorkspaceGridEditor 20, ChartSpecRenderer 14, ChartSpecRenderer plugin 3, WidgetDataResolver 14 and VegaLiteChartAdapter 8.

The 223 additional existing regressions are: TradingRoomPage 71, TradingRoomWorkspace 51, tradingRoom client 75, contract-drift 11, contract-generation-provenance 7 and i18n.guard 8. The direct Library locale scan separately checked 168/168 keys and all statically discoverable `libraryCopy(lang, literal)` calls with no missing key; this static scan is not counted as another test suite.

### Environment disclosure

The first attempt using the repository's original Vitest config stopped in global setup because Playwright Chromium and Chromium headless-shell executables were missing. No cases ran in that attempt. It is recorded in `original-config-attempt.log`, not treated as a product test failure.

All counted Vitest runs use `vitest.audit4.config.ts`. It retains the project's plugins, aliases, jsdom environment, configured environment values and setup files, but removes browser-download `globalSetup`. It adds `.audit/*` to the test include. No product test config was changed. The config's inherited comment about separate browser verification is not a claim that this child ran a browser in this round.

Node was `v24.22.3`, Vitest `3.2.7`. Dependencies were installed using `npm ci --no-audit --no-fund --prefer-offline`. The tests are local jsdom/component and boundary tests, with the specifically stated real compiler/runtime modules. They do not establish hosted identity or live data availability.

## Types, contracts, build and bundle

The following pass; logs are included:

```sh
npm run typecheck:app
npm run typecheck:agora
PANTHEON_CONTRACT_ROOT=/workspace/scratch/cf851ce4a273/audit4_be node scripts/contract-drift-check.mjs --check
VITE_BFF_MODE=live VITE_BFF_BASE_URL=https://api.dev.mvl-cap.tw VITE_BFF_FALLBACK=strict VITE_BFF_REAL_WRITES=false npm run build -- --manifest
node scripts/bundle-budget-check.mjs
node scripts/generate-plugin-manifest.mjs --check dist
node /workspace/scratch/cf851ce4a273/audit4_evidence/frontend/measure-route-closure.mjs /workspace/scratch/cf851ce4a273/audit4_fe /workspace/scratch/cf851ce4a273/audit4_evidence/frontend/bundle-route-closure.json
```

The successful cross-repo check reports **52 schemas, 99 routes, 78 SHA-256 entries and 2 Registry releases** aligned. Its default still selects `bundle_index.v1_13` (`scripts/contract-drift-check.mjs:25`), so it does not prove the corrected v2.3 schema/generator or new Library bundle has been integrated. The first attempt failed only because the sparse backend checkout did not yet contain `docs/contracts`; `contract-drift-final.log` is the authoritative complete run.

The current Registry v2 exact file hash is `a58865fa5718983e180de851840f375cb5ea91c3a9418807964157155b3ccd28` with 43 entries. The previous frontend v2 hash was `b0fc1962165f85580ad9115f9177dc1c524e1e3436674ac48f3d12f9d2b06225` with 42 entries. Adding Factor by changing the same published Registry version is not the immutable successor publication required by the freeze. The parent audit reports this cross-repository release issue.

The production build completes in 41.91 seconds. The budget gate passes initial JS **418,768 < 819,200 bytes** and Evidence route JS **48,105 < 153,600 bytes**. Separate route-closure measurements are:

| Static import closure / incremental selection | JS files | gzip bytes |
|---|---:|---:|
| Initial entry | 1 | 418,768 |
| Agora incremental static dependencies | 31 | 320,902 |
| Cold entry plus Agora static dependencies | 32 | 739,670 |
| ECharts selected after entry + Agora | 1 | 386,406 |
| Vega selected after entry + Agora | 14 | 286,725 |
| PluginHost selected after entry + Agora | 1 | 6,112 |

Method: sum Node gzip level 9 for each JS file in the Vite manifest static import closure. Dynamic imports are excluded until the corresponding selection is measured. CSS, HTTP headers, browser caching and runtime parse/render cost are excluded. The 800 KiB budget check is not a claim that every renderer plus the whole route fits within that amount. The prior comparable cold Agora closure was 1,209,278 bytes; lazy loading is a material improvement.

`production-manifest.json` and `plugin-manifest.json` preserve actual generated metadata; emitted application JS binaries are not included in this evidence directory.

## OAuth comparison limitation

`firebase-source-delta.json` compares 45 Firebase / `@firebase` lock entries and the source paths `src/integrations/gcp`, `src/pages/Auth.tsx`, `src/lib/auth`, and `src/lib/bff-v1/headers.ts` from the previous audited frontend to this one. All are unchanged; Firebase remains 12.16.0. This supports the parent's comparison with previous true browser/CSP evidence, but does not itself rerun or prove a current OAuth interaction.

## Reproduction and evidence inventory

Copy the three probe files into `.audit/` and `vitest.audit4.config.ts` into the root of an isolated checkout at the stated frontend SHA. The selected existing test file paths and per-file counts are recorded in `summary.json`. Every final test command used:

```sh
npx --no-install vitest run --config vitest.audit4.config.ts <listed files> \
  --maxWorkers=2 --testTimeout=15000 --hookTimeout=30000 \
  --reporter=verbose --reporter=json --outputFile.json=<report path>
```

Evidence groups:

- `summary.json`: pins, all unique counts, per-file cases, failures, limitations and measurements.
- `source-excerpts.txt`: relevant source paths and exact line-number excerpts at the frontend pin.
- `focused-suite.*`, `regression-suite.*`: existing selected suite JSON and full logs.
- `direction-contract.*`, `plugin-freshness.*`, `plugin-authority.*`: isolated probe source, final JSON and log for each.
- `vitest.audit4.config.ts`, `original-config-attempt.log`, `npm-ci.log`: exact isolated configuration and environment limitation.
- `typecheck-app.log`, `typecheck-agora.log`, `contract-drift-final.log`: final successful static/contract checks. `contract-drift.log` preserves the earlier sparse-checkout prerequisite failure.
- `production-build.log`, `production-manifest.json`, `bundle-budget.log`, `bundle-route-closure.json`, `bundle-route-closure.log`, `measure-route-closure.mjs`: production output evidence and reproducible measurement.
- `plugin-manifest.json`, `plugin-manifest-check.log`: actual emitted manifest and the successful check under its current, insufficient contract.
- `library-i18n-scan.json`, `firebase-source-delta.json`: targeted supplementary source checks.

## Existing work chains that should finish these gaps

The corrected plan already assigns the necessary owners. First land the canonical schema/data/Registry and plugin release-record seam through the existing schema owner. Then the following can proceed independently: refactor the existing Workspace admission/data mapper; refactor the existing plugin host/ABI/status manager; implement the authoritative backend plugin status adapter; generate the approved emitted graph/loader; and repair Library repository replay/entitlement wiring. Each should extend its current owner/module rather than introduce a parallel API or catalog.

After those producers merge, use the planned thin integration PRs with explicit TaskStore `depends_on` for shared files. They must retire the permissive Workspace/plugin compatibility writer, pass the new canonical pins/query/interaction shape into the existing renderer, publish an immutable Registry successor, and execute real Library → Workspace → data → renderer and status-expiry/revocation journeys. Passing the existing simulator tests is necessary regression evidence, not the final activation gate.
