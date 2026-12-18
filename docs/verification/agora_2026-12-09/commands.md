# Executed command record

All commands ran from `/workspace/scratch/cf851ce4a273/audit5_fe` at frontend `38ec85d27e26dd28e8787d244fbac8c04ff3374d`. Backend contract checkout was `341f2bc0f49400f1801c65a185bb80eef155e925`. No hosted test or write command was run.

## Installation, unchanged baseline and configuration limitation

```bash
npm ci --no-audit --no-fund --prefer-offline
CI=true npx --no-install vitest run src/agora/plugins/revocationPolling.test.ts --maxWorkers=2 --testTimeout=15000 --hookTimeout=30000
```

The second command reported both `No test files found` and an unhandled original-globalSetup error because Chromium 1255 and chromium-headless-shell 1255 are not installed. The filter names an existing `revocationPolling.test.ts` file, so there is no verified extension/filter typo. No tests executed in that attempt; it contributes zero cases to the baseline. Both diagnostics remain in `original-vitest-global-setup.log`. No browser was downloaded and no product configuration was changed. `reproduction/audit5-vitest.config.ts` imports the original configuration and clears only the browser globalSetup for the selected jsdom/node tests.

```bash
npx --no-install vitest run --config audit5-vitest.config.ts --maxWorkers=2 --testTimeout=15000 --hookTimeout=30000 --reporter=default --reporter=json --outputFile=/workspace/scratch/cf851ce4a273/audit5_evidence/frontend/targeted-tests.json src/agora/plugins src/agora/widgets src/agora/trading-room/WorkspaceGridEditor.test.tsx src/agora/trading-room/WorkspaceProposalPreview.test.tsx src/agora/trading-room/WorkspaceWidgetRevisionDrawer.test.tsx src/agora/library/LibraryJourneys.test.tsx src/lib/bff-v1/agora/library.test.ts src/lib/bff-v1/agora/tradingRoom.test.ts src/agora/i18n.guard.test.ts src/lib/bff-v1/__tests__/contract-drift.test.ts src/test/contract-generation-provenance.test.ts
npm run typecheck:app
npm run typecheck:agora
PANTHEON_CONTRACT_ROOT=/workspace/scratch/cf851ce4a273/audit5_be node scripts/contract-drift-check.mjs
```

Both typechecks ran against the unchanged product checkout before adding the audit probe file. The correct `PANTHEON_CONTRACT_ROOT` is the backend checkout root, not its `docs/contracts` subdirectory; an initial attempt with that subdirectory returned a path-not-found message and was corrected. The archived `contract-check.log` is the successful run.

## Additional behavior probes

Exact executed source is archived under `reproduction/src/agora/audit5_current_progress.probe.test.ts`. It imports the committed Library fixture factories and actual production Workspace/Registry/resolver/plugin modules. No module loader or plugin code is substituted in the real reviewed-component cases. The query function and authorized status result are controlled doubles, explicitly not live BFF evidence.

```bash
npx --no-install vitest run --config audit5-vitest.config.ts --maxWorkers=2 --testTimeout=15000 --hookTimeout=30000 --reporter=default --reporter=json --reporter=junit --outputFile.json=/workspace/scratch/cf851ce4a273/audit5_evidence/frontend/targeted-probes.json --outputFile.junit=/workspace/scratch/cf851ce4a273/audit5_evidence/frontend/targeted-probes.xml src/agora/audit5_current_progress.probe.test.ts
```

Result: 16 total, 4 pass, 12 fail. These are desired-behavior assertions demonstrating open gaps, not committed product tests. To reproduce in another checkout, copy the two archived reproduction files to the matching repository-relative paths and change the probe's single absolute JSON-output path plus command output paths to a writable evidence directory. Do not include the intentionally red review probes in an unrelated product CI gate or modify their expectations to claim delivery.

## Build and artifact identity

The first `npm run build` had no required public browser auth configuration and stopped in `vite.config.ts`. A second build used the same clearly synthetic public configuration values present in the repository's Vitest config. No bearer token or credential was used:

```bash
VITE_GCP_IDENTITY_API_KEY=AIza00000000000000000000000000000000000 VITE_GCP_IDENTITY_PROJECT_ID=pantheon-test VITE_GCP_IDENTITY_AUTH_DOMAIN=pantheon-test.firebaseapp.com npm run build
node scripts/generate-plugin-manifest.mjs --check dist
PANTHEON_LOAD_BASELINE_OUT_DIR=/workspace/scratch/cf851ce4a273/audit5_evidence/frontend/bundle PANTHEON_BUNDLE_SKIP_BUILD=1 node scripts/bundle-budget-check.mjs
```

The manifest comparison read the emitted `dist/plugin-manifest.json` and the committed `docs/contracts/agora/widget-plugin-catalog.v1.json`. For each artifact object, it computed `sha256:` + SHA-256 of `json.dumps(artifact, sort_keys=True, separators=(',', ':'), ensure_ascii=False).encode('utf-8')`, with no final newline, then compared that digest to the catalog's `artifact_digest` and the emitted `source_digest`. Both versions matched source identity and differed from emitted-manifest identity. Exact inputs and results are archived in `built-plugin-manifest.json` / `artifact-identity-comparison.json`.

## Final source integrity check

`git diff --exit-code` returned 0. The only untracked source-side items from this review are the isolated audit config and audit probe named above; the parent publication task receives copies under the evidence directory. Product source, original tests/configuration, dependencies and lockfile are unchanged. No source from this FE review was placed in the backend checkout.
