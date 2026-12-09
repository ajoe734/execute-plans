# Agora frontend verification — 2026-12-09

Fresh fixed-source review of `ajoe734/execute-plans@38ec85d27e26dd28e8787d244fbac8c04ff3374d` against `ajoe734/pantheon@341f2bc0f49400f1801c65a185bb80eef155e925`.

Read [the complete frontend findings](./summary.md), [commands and reproduction instructions](./commands.md), and [the consolidated progress report PR](https://github.com/ajoe734/pantheon/pull/8612). This evidence append stays in [the existing FE audit PR #1206](https://github.com/ajoe734/execute-plans/pull/1206); earlier dated evidence remains historical.

## Outcome

The latest work improves pinned Workspace admission, Data V2 transport/denied states, Plugin initial/status-expiry blocking, generated loader/build-graph evidence, and Library fixtures/i18n. New-contract consumers, the real Plugin release/module path and strict real-BFF Library acceptance remain incomplete.

- Existing targeted tests: **263 passed in 20 files**.
- Additional behavioral probes: **4 passed / 12 failed, 16 distinct cases**. The failures represent shared integration gaps, not 12 independent bugs.
- App/Agora type checks, cross-repository contract drift, local production build, emitted-plugin-manifest self-consistency and the existing bundle budget script passed.
- The observed gaps are valid 2.2/2.1 payload rejection, four silently rewritten invalid query variants, raw-source versus canonical artifact identity mismatch, real bundled plugin row/event incompatibility, and unproven/conditionally skipped hosted Library obligations.

These are selected jsdom/Node tests and a local build. The original-config attempt ran zero tests and reported both `No test files found` and a missing Chromium executable. The isolated audit config removed only the browser global setup, preserving the remaining product settings, setup and assertions. The build used the repository tests' public auth configuration; no hosted token or secret was used. No new Chromium, OAuth, real-BFF/DB or hosted acceptance is claimed. The current Registry rejection of the unapproved plugin fixture is a correct negative control, not a permission to weaken admission.

## Evidence integrity and safe reproduction

`artifact-index.json` records the original 23 evidence files and their exact byte lengths/SHA-256. Its filenames and hashes are preserved. `publication_manifest.json` additionally covers this publication README and the index itself. Original logs keep their bytes, including trailing whitespace. No product source, dependency lock, build configuration or CI policy was modified.

The two files under `reproduction/` are archived frontend-only source/config. For reruns, follow `commands.md` in an isolated checkout at the recorded pin; relocate the absolute checkout/evidence paths and preserve the specified test set. Deliberately failing audit assertions must not be silently changed to pass. Raw bundled modules and generated loader remain the actual product modules; only the documented status/data/identity seams are controlled fixtures.

`dec09_data_factor_audit` independently reviewed the publication copy, schema/ancestry controls, actual plugin source/build hashes and test counts. This is a separate-agent, same-OpenAI-family review, **not canonical cross-family product review or TaskStore attestation**. No review-proof tag was created. The original draft PR remains subject to governed review and merge; publishing this evidence does not deploy or accept the product.
