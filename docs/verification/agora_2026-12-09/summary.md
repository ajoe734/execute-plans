# Agora frontend progress re-audit — 2026-12-09

## Verdict

The latest frontend work fixes several concrete Dec 08 defects, especially record-pinned Workspace admission, Data V2 source/pin transport, denied-state handling, and initial/expired plugin-status blocking. It does **not** complete the published WidgetSpec 2.2 / ChartSpec 2.1 runtime, the approved plugin activation chain, or real BFF/database Library acceptance.

The source/contract sync is green, and all **263 existing targeted tests in 20 files** pass. **16 additional behavioral probes yield 4 passing controls and 12 failing desired-behavior assertions**. The red probes are intentionally retained as evidence of missing behavior; no product assertion was changed to make this audit green. These are jsdom/node results, not hosted browser or database results.

## Immutable scope and provenance

- Frontend: `38ec85d27e26dd28e8787d244fbac8c04ff3374d`, detached checkout `/workspace/scratch/cf851ce4a273/audit5_fe`.
- Backend contract checkout: `341f2bc0f49400f1801c65a185bb80eef155e925`, `/workspace/scratch/cf851ce4a273/audit5_be`.
- Latest frontend feature PRs inspected: #1211 (contract/Registry), #1212 (Workspace/Data V2), #1213 (plugin host/build/status), #1214 (Library fixtures/i18n/journey evidence).
- `AGENTS.md` read. Product source, lockfile, original test configuration and committed tests remain unchanged. No hosted mutations, TaskStore changes, git commit or GitHub write were performed by this audit agent.
- Original Vitest setup was actually attempted with `CI=true`. It reported both `No test files found` and an unhandled globalSetup error for missing Playwright Chromium 1255 / headless-shell executables. The requested `src/agora/plugins/revocationPolling.test.ts` file exists with that exact extension; the diagnostic does not establish a wrong filter or `.tsx` typo. No tests ran in that attempt, and it is excluded from all baseline counts. `original-vitest-global-setup.log` retains both messages. The isolated audit configuration imports the original configuration and replaces **only** `globalSetup` with an empty list. All repository setup files, aliases, jsdom settings, environment, tests and assertions remain in use.
- No Chromium or hosted E2E was executed in this round. The hosted suite creates/releases/installs/revokes assets and was outside this read-only task. Historical worker evidence is explicitly distinguished below.

## Verification actually executed

| Check | Result | Evidence / limitation |
|---|---|---|
| `npm ci --no-audit --no-fund --prefer-offline` | Pass | `npm-ci.log`; no lockfile changes |
| Existing selected Vitest tests | **263 / 263 pass, 20 files** | `targeted-tests.json`, `targeted-tests.log`; jsdom/node under isolated config |
| Added current-progress probes | **4 pass / 12 fail, 16 tests, 1 file** | `targeted-probes.json`, `.xml`, `.log`; complete input/output in `probe-observations.json` |
| `npm run typecheck:app` | Pass | `typecheck-app.log`; run before adding untracked audit probes |
| `npm run typecheck:agora` | Pass | `typecheck-agora.log`; run before adding untracked audit probes |
| Cross-repo contract drift | Pass | 60 schemas, 99 routes, 92 SHA entries, 3 Registry releases; `contract-check.log` |
| Default build without public auth configuration | Environment configuration block | `build.log`; required `VITE_GCP_IDENTITY_API_KEY` absent |
| Production Vite build with the repository test suite's public test auth configuration | Pass, **39.85 seconds** | `build-with-public-test-config.log`; local build, not deployment |
| Emitted plugin graph self-consistency check | Pass | `plugin-manifest-check.log`; see artifact-identity gap below |
| Existing bundle budget script | Pass | Initial management entry **418,807 B gzip / 819,200 B**, Evidence route **48,105 B / 153,600 B**; this script does not measure the complete Agora lazy graph |
| Canonical artifact-manifest identity comparison | Both plugin identities mismatch runtime/catalog pins | `artifact-identity-comparison.json`, `built-plugin-manifest.json` |

The Vitest JSON `numTotalTestSuites` includes nested `describe` groups (64 for the existing tests); **20** is the number of actual test files, and **263** the assertion/test case count. Do not present nested suite counts as file counts. The combined executed count is 279 tests (267 pass / 12 fail), but the existing baseline and added red audit probes should remain separately reported.

## Fixed or substantially improved since Dec 08

1. **Workspace now reaches the pinned canonical validator.** `WorkspaceGridEditor.tsx:532` resolves the record pin and `:533` calls `validateTradingRoomWidgetSpec(widget, workspace)`; `WorkspaceProposalPreview.tsx:101` and `:141` pass proposal context. `workspaceValidation.ts:189` delegates to the Registry validator, replacing the old independent v1/top-level-kind validation. Actual paired probes now admit ChartSpec 2.0 layered Vega and Factor under Registry v3. The same entry correctly rejects `candidate_funnel` with `render_mode=plugin` as `RENDERER_MISMATCH`; this negative control is a real safety fix, not a defect to relax.
2. **Data V2 transport is substantially wired.** `WidgetDataResolver.ts:328` rejects unknown entries before HTTP; `:345` constructs the query and `:347` sends Data V2 with selected `data_source_id`, Registry version/checksum and cutoff. Existing tests cover distinct candidate source/cache identity and invalid entry/source/pins. `tradingRoom.ts:3027` now reads canonical `details.reason` for 422 failures. `WidgetDataResolver.ts:218`–`:236` maps `DATASET_NOT_ENTITLED` / forbidden cases to denied and removes rows; denied responses purge cache. Funnel-map fallback now emits `status/count` (`:201`), matching Registry.
3. **Plugin initial/status-expiry gating is materially fixed.** `revocationPolling.ts:75` uses existing BFF auth/tenant headers and session transport. The store fetches authorized status, validates the envelope/context revision, starts a monotonic lease from request time and clamps it to 120 seconds. Failed polls do not extend the lease; the expiry timer notifies the host. `PluginRuntime.ts:236` blocks absent/stale status and checks decision/pin/ABI identity before mount and after async import. The existing status/lifecycle tests executed successfully, including fresh at 119,999 ms, stale at 120,000 ms, and teardown without further input. This validates FE behavior with controlled status responses; BE authorization/hosted status evidence belongs to the backend audit.
4. **Exact host ABI and one event shape are enforced by the host.** `hostApi.ts:12` uses exact equality; `PluginRuntime.ts:273`–`:284` emits versioned `kind/params`. The reviewed components have not migrated, as detailed below.
5. **Build graph evidence is richer.** `scripts/generate-plugin-manifest.mjs` now emits per-plugin canonical-shaped manifests covering static/dynamic import, CSS and asset reachability, and performs file byte/hash/SRI and containment checks. The literal import loader map is generated and checked against hand edits. The actual production build and parity command passed. This is progress in build evidence, but runtime identity remains the raw source hash.
6. **Library fixture and i18n work improved.** Fixtures derive checksums from real v2/v3 release data and use the registered source identifiers. `i18n.guard.test.ts:31` includes `library/**/*.tsx`; key/placeholder checks passed. A zero-interception hosted test is now written, but not executed or sufficiently strict to close the real journey requirement.

## Remaining delivery blockers / material gaps

### FE-A — Published WidgetSpec 2.2 / ChartSpec 2.1 still cannot run through the production admission entry

**Verified behavior:** the existing ChartSpec 2.0 Vega and Factor fixtures pass. Replacing only their ChartSpec with the published 2.1 factory output returns `SPEC_VERSION_UNSUPPORTED`. Passing the corresponding WidgetSpec 2.2 factory to the canonical Registry validator also returns `SPEC_VERSION_UNSUPPORTED`. This accounts for four red probes, with two paired passing controls.

Source anchors:

- `src/agora/widgets/registry.ts:37` lists WidgetSpec 2.0/2.1 only; `:38` lists ChartSpec 1.0/2.0 only.
- `registry.ts:1222` rejects ChartSpec versions other than 2.0; `:2083`–`:2091` only dispatches WidgetSpec 2.1/2.0.
- `src/lib/bff-v1/agora/tradingRoomTypes.ts:44` still defines `TradingRoomChartSpec` using ChartSpecV1/V2, although generated types include V2_1.
- `src/agora/trading-room/workspaceValidation.ts:215` recognizes incoming spec version 2.2 but `:227` rewrites it as 2.1. It reconstructs dependency pins at `:255` with Registry/plugin only, so the new Vega/Factor contract does not survive that projection intact.
- `src/agora/library/fixtures/libraryContractFixtures.ts:138` deliberately creates a runtime 2.0 factory from the 2.1 factory; the Library parity test validates that older runtime fixture (`LibraryJourneys.test.tsx:121`, `:140`, `:146`) rather than asserting that the canonical 2.2/2.1 payload executes.

**Required completion:** extend the existing version-dispatch validator/TradingRoom projection and renderer path to the generated 2.2/2.1 contracts, preserving the full dependency pins. Keep versioned older readers explicit; do not relabel new payloads as older contracts or add a second validator/entry point.

### FE-B — FE query shaping still hides invalid requests that the current BE correctly rejects

**Verified behavior:** four probes captured the actual requests emitted by `WidgetDataResolver`:

| Input | Actual FE rewrite before calling query |
|---|---|
| Factor `unsupported_extra` | Deleted |
| Factor `evaluator_semantics_version: 9` | Replaced with `factor_rule_eval.v2` |
| Ordinary `filters: {region: "TW"}` | Deleted |
| Ordinary `limit: -1` | Deleted |

Each probe observed a query call with a normalized request and a successful mock result. The mock query intentionally permits inspecting the FE boundary; these are not claims of real provider success. They establish that the invalid original payload is never sent for BE rejection and no FE invalid-request state is produced.

Source: `WidgetDataResolver.ts:83` enumerates Factor fields; `:154` copies only these fields; `:157`–`:162` supplies default semantics even for a non-string input; `:168`–`:182` emits only a trimmed strategy and a valid limit for ordinary queries. The existing test `WidgetDataResolver.test.ts:51` explicitly expects `unsupported_extra` to be stripped.

The frozen `SD_FREEZE_DATA_FACTOR.md` §2.1 says existing unsupported query fields must not be silently dropped. The current BE audit confirms closed Factor/ordinary query models reject unknown fields, invalid limits and invalid semantics. **Required completion:** validate the original query and return the canonical invalid-request state before query, or preserve the invalid fields for the canonical BE rejection; do not normalize an invalid request into a different successful one.

### FE-C — Artifact graph exists as evidence, but `artifact_digest` still means source bytes at runtime

The new graph emitter/checker passes. Nevertheless, the authority chain remains:

`widget-plugin-catalog.v1.json raw-source hash` → `loaderMap.generated.ts source_digest` → `PluginRuntime.ts source_digest == entry.artifact_digest`.

Source anchors:

- `docs/contracts/agora/widget-plugin-catalog.v1.json:4` explicitly says its digest hashes module source bytes.
- `scripts/generate-plugin-manifest.mjs:79` binds catalog `artifact_digest` to exact raw source bytes; `:102` generates loader `source_digest`; `:158` puts that same value in build manifest `source_digest`.
- `src/agora/plugins/loaderMap.generated.ts:7`, `:13`, `:17` have source digests only.
- `src/agora/plugins/PluginRuntime.ts:149` compares `artifact.source_digest` to the catalog entry; it never consumes the canonical emitted-manifest digest.
- The generator's `build_recipe_digest` covers selected Vite output options (`generate-plugin-manifest.mjs:201`), not the complete pinned lockfile/toolchain/source-input identities specified by the freeze.

For this actual build, canonical UTF-8/sorted-key/compact/no-newline manifest hashing yielded:

| Version | Actual canonical artifact-manifest SHA-256 | Runtime/catalog artifact pin |
|---|---|---|
| 1.0.0 | `sha256:3efb99b59720493c6574a6f5b73700695126c66d44b80046985b7b8c972c11bc` | `sha256:ddf23df16870634563a922d3fad0a33012ef32cc0b2a330e05d12b3d701e069d` |
| 1.1.0 | `sha256:b8436de4aa70abe5103b3d5f0268390f1637f3b199b845ec9d07f05440bdf7b1` | `sha256:f474cdac54732f94ebd8607cf9bbf0502502415c9320246323f207f0904c714f` |

Both artifacts are currently single emitted JS files (1,365 B and 1,414 B); the result does not depend on inventing an untested transitive dependency. `artifact-identity-comparison.json` preserves the exact graph/hash data. `SD_FREEZE_PLUGIN_RUNTIME.md:37`–`:52` requires a source-input manifest separately from the canonical emitted artifact identity and prohibits raw source hash fallback. **Required completion:** finish the existing generator's source/build/artifact chain and bind the one generated loader, Registry descriptor, Widget/Library lock and runtime to the same canonical artifact digest. Retire the independent editable catalog authority through that wiring; do not introduce another verifier/runtime.

### FE-D — Real bundled reviewed plugin still has no valid product path and is incompatible with the new rows/events

There are three distinct facts; do not conflate them:

1. **The real Workspace now correctly rejects the Library plugin fixture.** It is `candidate_funnel` plus `render_mode=plugin`, but v3's `candidate_funnel` renderer is `chart_spec`, adapters are ECharts only, and **0 of 43 v3 entries** have a plugin renderer/descriptor. The negative control returns `RENDERER_MISMATCH`. Approving this plugin requires the governed release/descriptor work, not weakening admission.
2. **The actual reviewed 1.0.0 and 1.1.0 modules render zero bars for canonical rows.** Using the real generated module loader and a controlled fresh allow status, `{status,count}` rows lead to host state `ready` and zero buttons. Changing only the row field to legacy `stage` yields two buttons. `candidateFunnelBars.1.0.0.ts:18` and `candidateFunnelBars.1.1.0.ts:18` filter exclusively on `row.stage`.
3. **Those actual modules deliver no interaction even with the legacy rendering control.** `candidateFunnelBars.1.0.0.ts:47` / `.1.1.0.ts:48` still emit `{type,payload}`. The new host drops that shape. Both paired click probes deliver zero events. The current PR changed the actual bundled-module test from expecting a forwarded interaction to `expect(onInteraction).not.toHaveBeenCalled()` (`PluginRuntime.test.ts:116`–`:118`); only a synthetic substituted module is used for the new canonical-event success test at `:124`–`:140`.

`hostApi.ts:39` explicitly retains a retired event type only so old reviewed bytes compile; that compatibility type is not a completed product migration. The four real-module red probes deliberately preserve the real loader/module and only control status/data input. They do not claim the Registry currently admits the plugin or that BE has issued a real allow.

**Required completion:** review a new immutable plugin version that consumes canonical `status/count`, emits `kind/params`, and exercises the actual Workspace bridge. Complete its artifact/Registry/release identity before claiming Plugin activation. Keep the current forbidden-plugin negative control.

### FE-E — Real BFF/database Library journeys remain unproven, and the new hosted test can skip its central obligations

Current worker evidence (`docs/deployment/evidence/AGORA-VIZ-R2-WP8-LIBRARY-REAL-JOURNEYS-FE-20261208/evidence.json:42`, `:47`, `:51`) explicitly records **one local Chromium test passed and one hosted test skipped**, plus the 2.1 runtime limitation. This audit did not rerun either browser test. The local Chromium case intercepts `/bff/` (`e2e/agora-shell-hosted.spec.ts:1900`) and fulfills its own responses (`:2294`), so it is UI/component integration, not real BFF/DB evidence. Unit Library journeys globally stub fetch (`LibraryJourneys.test.tsx:92`).

The new hosted case at `e2e/agora-shell-hosted.spec.ts:1259` does use real requests, which is progress, but:

- Cross-account private denial is optional on a second token (`:1341`).
- It creates five asset types but publishes/installs only the plugin. The comment mentions 1.0.0/1.1.0, but the actual hosted path publishes only 1.0.0 and performs no upgrade/rollback cycle.
- Apply/replay/status/revoke are all inside `if (installPrev.data.canActivate)` (`:1423`), so an installation refusal can skip the central lifecycle while the test remains green.
- The status check only verifies timestamp lease length (`:1470`–`:1472`), not a live expiry/stop or a post-revoke blocked readback. The revoke response is checked, but no subsequent status assertion proves blocking.
- Factor merely requires HTTP `ok()` (`:1497`), without checking response `status`, reason, lineage, points or nulls. A typed HTTP 200 `unavailable`/`denied` envelope can therefore pass. Its `factor_momentum_20d` / repeated-7 digest is a test fixture, not evidence of a real governed Registry rule identity.
- Browser assertions open the Trading Room and Library drawer; they do not prove ECharts/Vega/Factor/plugin widgets rendered with the canonical new payloads or that the old v2-pinned record survived a real install.
- The Library “canonical fixture parity” test checks the plugin's source and checksum (`LibraryJourneys.test.tsx:124`–`:133`) but omits plugin admission, which the audit negative control proves fails.

**Required completion:** make the required hosted steps unconditional success assertions, exercise supported real immutable Registry/provider identities, assert data and release-state readbacks, and run against the real BFF/database with the appropriate authorized acceptance task. Report required actor/fixture absence as blocked, not an optional passing branch. Do not dispatch or perform those writes from this read-only review.

## Additional source-level integration debt (not counted as reproduced red probes)

- `WorkspaceWidgetRevisionDrawer.tsx:567` still validates without workspace/proposal context; `:575` renders only `spec` and empty rows without renderer/Registry/source/status props. Its field summary at `:72` reads top-level `chartSpec.encodings`. The broader Grid/Proposal pin-aware wiring has not completed this preview surface.
- The new status manager does not implement all frozen bounds/session identity rules: `revocationPolling.ts:26` polls every 30 seconds; `:128` keys sessions by context/revision only; `:169` allocates sessions without a two-context/64-widget cap and uses per-context in-flight control. The freeze §4 requires identity/entitlement/build scope, a global bounded manager and one in-flight request. No cross-user exposure is claimed by this source-only finding; those missing boundary guarantees should receive a focused follow-up rather than being inferred from the passing lease test.
- The normal build still includes Recharts for other application areas. Agora Recharts retirement/lazy ECharts/Vega adapters predate these PRs and should not be counted as a new Dec 09 fix. No dependency/lockfile changes occurred in the inspected latest feature diff.

## Recommended closure order without duplicate infrastructure

1. Complete the shared existing 2.2/2.1 validator/codec/Workspace projection path with positive new-version and negative old/invalid-pin controls.
2. Correct FE closed-query handling at the existing resolver boundary; retain the new source/pin/error/denied mapping.
3. Finish one plugin artifact identity chain, review the canonical rows/event implementation as a new immutable version, and govern its Registry release before activation. Preserve the new status fail-closed behavior.
4. Finish the remaining preview/status-session wiring and replace mock-only completion claims with strict real BFF/DB acceptance on the authorized task.

The direction of #1211/#1212/#1213 is mostly the intended in-process reuse/refactor, not a new microservice or second Workspace entry. The main problem is incomplete wiring between independently merged contracts, actual runtime modules and acceptance assertions. Marking these work packages complete from green local tests alone would overstate current delivery.
