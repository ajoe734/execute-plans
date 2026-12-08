// Isolated audit configuration for selected jsdom/component tests.
// Retains the project's plugins, aliases, env and setupFiles. Browser-download
// global setup is omitted only here; actual browser verification runs separately.
import { defineConfig } from "vitest/config";
import original from "./vitest.config";

export default defineConfig({
  ...original,
  test: {
    ...original.test,
    globalSetup: [],
    include: ["src/**/*.{test,spec}.{ts,tsx}", ".audit/*.{test,spec}.{ts,tsx}"],
  },
});
