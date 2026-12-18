// Audit-only configuration; product vitest.config.ts is unchanged.
// Browser download preflight is omitted for these jsdom/node tests because this
// review environment does not contain Playwright Chromium 1255. All other
// repository test settings, setup files, environment and assertions are retained.
import { defineConfig } from "vitest/config";
import original from "./vitest.config";
export default defineConfig({
  ...original,
  test: { ...original.test, globalSetup: [] },
});
