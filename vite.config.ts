import { defineConfig, loadEnv } from "vite";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react-swc";
import path from "path";
import { componentTagger } from "lovable-tagger";
import { validatePublicBuildBearerToken } from "./src/config/publicBuildAuth";
import { validatePublicGcpIdentityConfig } from "./src/config/publicGcpIdentity";
// @ts-expect-error plain .mjs build script shared with the CLI parity check
import { pluginManifestVitePlugin } from "./scripts/generate-plugin-manifest.mjs";

const bffProxyTarget =
  process.env.PANTHEON_BFF_BASE_URL ||
  process.env.VITE_BFF_PROXY_TARGET ||
  process.env.VITE_BFF_BASE_URL;

const mockFixtureModule = path.resolve(__dirname, "./src/mocks/seed.ts");
const strictLiveFixtureStub = path.resolve(__dirname, "./src/mocks/strictLiveFixtureUnavailable.ts");
const strictLiveSeedTaxonomyStub = path.resolve(__dirname, "./src/mocks/strictLiveSeedTaxonomyStub.json");
const strictLiveWriteOverlayStub = path.resolve(__dirname, "./src/mocks/strictLiveWriteOverlayUnavailable.ts");
const strictLiveMockAdaptersStub = path.resolve(__dirname, "./src/mocks/strictLiveMockAdaptersUnavailable.ts");
const strictLiveMockRegistryStub = path.resolve(__dirname, "./src/mocks/strictLiveMockRegistryUnavailable.ts");
const strictLiveMockPersistenceStub = path.resolve(__dirname, "./src/mocks/strictLiveMockPersistenceUnavailable.ts");
const strictLiveMockScenariosStub = path.resolve(__dirname, "./src/mocks/strictLiveMockScenariosUnavailable.ts");
const strictLiveMockMutationsStub = path.resolve(__dirname, "./src/mocks/strictLiveMockMutationsUnavailable.ts");

const FORBIDDEN_STRICT_LIVE_MODULES = [
  path.resolve(__dirname, "./src/mocks/seed.ts"),
  path.resolve(__dirname, "./src/lib/bff-v1/mocks/adapters.ts"),
  path.resolve(__dirname, "./src/lib/bff-v1/mocks/registry.ts"),
  path.resolve(__dirname, "./src/lib/bff-v1/mocks/persistence.ts"),
  path.resolve(__dirname, "./src/lib/bff-v1/mocks/mutations.ts"),
  path.resolve(__dirname, "./src/lib/bff-v1/mocks/scenarios.ts"),
  path.resolve(__dirname, "./src/lib/bff-v1/seed-taxonomy.json"),
  path.resolve(__dirname, "./src/lib/bff-v1/writeOverlay.ts"),
  path.resolve(__dirname, "./src/lib/v5/overlay.ts"),
  path.resolve(__dirname, "./src/lib/v5/loopOverlay.ts"),
];

function isStrictLiveBuild(env: Record<string, string | undefined>): boolean {
  return env.VITE_BFF_MODE === "live" && env.VITE_BFF_FALLBACK === "strict";
}

function assertStrictLiveFixtureIsolation() {
  return {
    name: "pantheon-strict-live-fixture-isolation",
    generateBundle(_: unknown, bundle: Record<string, { type: string; modules?: Record<string, unknown> }>) {
      for (const output of Object.values(bundle)) {
        if (output.type === "chunk") {
          for (const moduleId of Object.keys(output.modules ?? {})) {
            const resolvedModule = path.resolve(moduleId.split("?")[0]);
            for (const forbidden of FORBIDDEN_STRICT_LIVE_MODULES) {
              if (resolvedModule === forbidden) {
                throw new Error(
                  `Strict-live production bundle must not contain ${forbidden}. `
                  + "Use a typed unavailable state instead of a mock fixture fallback.",
                );
              }
            }
          }
        }
      }
    },
  };
}

// https://vitejs.dev/config/
export default defineConfig(({ mode }) => {
  // VITE_* values are transformed into browser-visible source in both serve
  // and build modes. Validate while the config is loading so `vite` cannot
  // bind a development server with a privileged ambient credential either.
  const loadedEnv = loadEnv(mode, process.cwd(), "VITE_");
  const rawBffMode = process.env.VITE_BFF_MODE ?? loadedEnv.VITE_BFF_MODE;
  const rawBffFallback = process.env.VITE_BFF_FALLBACK ?? loadedEnv.VITE_BFF_FALLBACK;
  const rawRealWrites = process.env.VITE_BFF_REAL_WRITES ?? loadedEnv.VITE_BFF_REAL_WRITES;
  const rawAllowDevStubWrites = process.env.VITE_BFF_ALLOW_DEV_STUB_WRITES ?? loadedEnv.VITE_BFF_ALLOW_DEV_STUB_WRITES;
  const rawEmbeddedBearer = process.env.VITE_BFF_EMBEDDED_BEARER_TOKEN ?? loadedEnv.VITE_BFF_EMBEDDED_BEARER_TOKEN;
  // Vite's production mode also builds the hosted dev release profiles.
  const devPasswordBuild = (process.env.VITE_BFF_BASE_URL ?? loadedEnv.VITE_BFF_BASE_URL)?.replace(/\/$/, "")
    === "https://api.dev.mvl-cap.tw";

  if (mode === "production") {
    if (rawBffMode && rawBffMode !== "live") {
      throw new Error(`Production build forbids VITE_BFF_MODE=${rawBffMode}; must be 'live'`);
    }
    if (rawBffFallback && rawBffFallback !== "strict") {
      throw new Error(`Production build forbids VITE_BFF_FALLBACK=${rawBffFallback}; must be 'strict'`);
    }
    if (rawRealWrites && rawRealWrites !== "false" && !(devPasswordBuild && rawRealWrites === "true")) {
      throw new Error(`Production build forbids VITE_BFF_REAL_WRITES=${rawRealWrites}; must be 'false'`);
    }
    // The existing release archive also seals a bounded dev write-proof
    // profile. Building it does not select it for hosting: normal read-only
    // and operator-live profiles keep this false, and BFF auth still applies.
    const devWriteProofBuild = devPasswordBuild && rawRealWrites === "true"
      && rawAllowDevStubWrites === "true";
    if (rawAllowDevStubWrites && rawAllowDevStubWrites !== "false" && !devWriteProofBuild) {
      throw new Error(`Production build forbids VITE_BFF_ALLOW_DEV_STUB_WRITES=${rawAllowDevStubWrites}; must be 'false'`);
    }
    if (rawEmbeddedBearer && rawEmbeddedBearer !== "false") {
      throw new Error(`Production build forbids VITE_BFF_EMBEDDED_BEARER_TOKEN=${rawEmbeddedBearer}; must be 'false'`);
    }
  }

  const bffMode = rawBffMode ?? (mode === "production" ? "live" : "mock");
  const bffFallback = rawBffFallback ?? (mode === "production" ? "strict" : "auto");
  const realWrites = rawRealWrites ?? "false";
  const allowDevStubWrites = rawAllowDevStubWrites ?? "false";
  const embeddedBearer = rawEmbeddedBearer ?? "false";

  process.env.VITE_BFF_MODE = bffMode;
  process.env.VITE_BFF_FALLBACK = bffFallback;
  process.env.VITE_BFF_REAL_WRITES = realWrites;
  process.env.VITE_BFF_ALLOW_DEV_STUB_WRITES = allowDevStubWrites;
  process.env.VITE_BFF_EMBEDDED_BEARER_TOKEN = embeddedBearer;

  const buildEnv = {
    ...loadedEnv,
    VITE_BFF_MODE: bffMode,
    VITE_BFF_FALLBACK: bffFallback,
    VITE_BFF_REAL_WRITES: realWrites,
    VITE_BFF_ALLOW_DEV_STUB_WRITES: allowDevStubWrites,
    VITE_BFF_EMBEDDED_BEARER_TOKEN: embeddedBearer,
  };
  const strictLiveBuild = isStrictLiveBuild(buildEnv);
  validatePublicBuildBearerToken(
    process.env.VITE_BFF_DEV_BEARER_TOKEN ?? loadedEnv.VITE_BFF_DEV_BEARER_TOKEN,
  );
  // Pantheon-owned dev uses the BFF account/password session, not Firebase.
  // Other build targets retain their existing public Identity Platform checks.
  if (!devPasswordBuild) validatePublicGcpIdentityConfig(
    process.env.VITE_GCP_IDENTITY_API_KEY
      ?? loadedEnv.VITE_GCP_IDENTITY_API_KEY,
    process.env.VITE_GCP_IDENTITY_PROJECT_ID
      ?? loadedEnv.VITE_GCP_IDENTITY_PROJECT_ID,
    process.env.VITE_GCP_IDENTITY_AUTH_DOMAIN
      ?? loadedEnv.VITE_GCP_IDENTITY_AUTH_DOMAIN,
  );

  return {
    define: {
      "import.meta.env.VITE_BFF_MODE": JSON.stringify(bffMode),
      "import.meta.env.VITE_BFF_FALLBACK": JSON.stringify(bffFallback),
      "import.meta.env.VITE_BFF_REAL_WRITES": JSON.stringify(realWrites),
      "import.meta.env.VITE_BFF_ALLOW_DEV_STUB_WRITES": JSON.stringify(allowDevStubWrites),
      "import.meta.env.VITE_BFF_EMBEDDED_BEARER_TOKEN": JSON.stringify(embeddedBearer),
    },
    server: {
      host: "::",
      port: 8080,
      hmr: {
        overlay: false,
      },
      proxy: bffProxyTarget
        ? {
            "/bff": {
              target: bffProxyTarget,
              changeOrigin: true,
              secure: false,
            },
            "/health": {
              target: bffProxyTarget,
              changeOrigin: true,
              secure: false,
            },
            "/healthz": {
              target: bffProxyTarget,
              changeOrigin: true,
              secure: false,
            },
            "/readyz": {
              target: bffProxyTarget,
              changeOrigin: true,
              secure: false,
            },
            "/openapi.json": {
              target: bffProxyTarget,
              changeOrigin: true,
              secure: false,
            },
          }
        : undefined,
    },
    plugins: [
      tailwindcss(),
      react(),
      mode === "development" && componentTagger(),
      strictLiveBuild && assertStrictLiveFixtureIsolation(),
      pluginManifestVitePlugin(),
    ].filter(Boolean),
    resolve: {
      alias: strictLiveBuild
        ? [
            { find: "@/mocks/seed", replacement: strictLiveFixtureStub },
            { find: "@/lib/bff-v1/seed-taxonomy.json", replacement: strictLiveSeedTaxonomyStub },
            { find: "./seed-taxonomy.json", replacement: strictLiveSeedTaxonomyStub },
            { find: "@/lib/bff-v1/writeOverlay", replacement: strictLiveWriteOverlayStub },
            { find: "./writeOverlay", replacement: strictLiveWriteOverlayStub },
            { find: "@/lib/bff-v1/mocks/adapters", replacement: strictLiveMockAdaptersStub },
            { find: "./mocks/adapters", replacement: strictLiveMockAdaptersStub },
            { find: "@/lib/bff-v1/mocks/registry", replacement: strictLiveMockRegistryStub },
            { find: "./mocks/registry", replacement: strictLiveMockRegistryStub },
            { find: "@/lib/bff-v1/mocks/persistence", replacement: strictLiveMockPersistenceStub },
            { find: "./mocks/persistence", replacement: strictLiveMockPersistenceStub },
            { find: "@/lib/bff-v1/mocks/scenarios", replacement: strictLiveMockScenariosStub },
            { find: "./mocks/scenarios", replacement: strictLiveMockScenariosStub },
            { find: "@/lib/bff-v1/mocks/mutations", replacement: strictLiveMockMutationsStub },
            { find: "./mocks/mutations", replacement: strictLiveMockMutationsStub },
            { find: "@/lib/v5/overlay", replacement: strictLiveWriteOverlayStub },
            { find: "./overlay", replacement: strictLiveWriteOverlayStub },
            { find: "@/lib/v5/loopOverlay", replacement: strictLiveWriteOverlayStub },
            { find: "./loopOverlay", replacement: strictLiveWriteOverlayStub },
            { find: "@", replacement: path.resolve(__dirname, "./src") },
          ]
        : {
            "@": path.resolve(__dirname, "./src"),
          },
      dedupe: [
        "react",
        "react-dom",
        "react/jsx-runtime",
        "react/jsx-dev-runtime",
        "@tanstack/react-query",
        "@tanstack/query-core",
      ],
    },
  };
});
