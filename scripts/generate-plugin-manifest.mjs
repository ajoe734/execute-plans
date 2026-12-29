/**
 * D1 plugin build manifest + loader-map generator (SD_FREEZE_PLUGIN_RUNTIME, WP-7 D1).
 *
 * Source of truth chain (no handwritten authority):
 *   widget-plugin-catalog.v1.json (approved set) + reviewed sources
 *     -> src/agora/plugins/loaderMap.generated.ts   (Registry-owned literal loader map; `--write-loader`)
 *     -> dist/plugin-manifest.json                   (one canonical PluginArtifactManifestV1 per plugin, covering
 *                                                      the complete emitted artifact graph: entry + every static/dynamic
 *                                                      import chunk + css + assets, each with bytes and sha256)
 * `plugin-manifest.json` is build evidence only. It is NOT a runtime revocation feed: revocation and freshness come
 * exclusively from the authorized BE GET /bff/agora/widget-runtime/status.
 *
 * Usage:
 *   node scripts/generate-plugin-manifest.mjs --write-loader      regenerate the literal loader map
 *   node scripts/generate-plugin-manifest.mjs --check [dist-dir]  verify loader map + emitted graph parity
 */
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const repoRoot = path.resolve(path.dirname(__filename), "..");
export const MANIFEST_FILE = "plugin-manifest.json";
export const MANIFEST_VERSION = "plugin_build_manifest.v2";
export const ARTIFACT_MANIFEST_VERSION = "1.0";
export const LOADER_MAP_REL = "src/agora/plugins/loaderMap.generated.ts";
const CATALOG_REL = "docs/contracts/agora/widget-plugin-catalog.v1.json";
const REVIEWED_DIR_REL = "src/agora/plugins/reviewed";

const sha256Hex = (data) => createHash("sha256").update(data).digest("hex");
const sri384 = (data) => `sha384-${createHash("sha384").update(data).digest("base64")}`;

// Only the two already-installed releases predate graph pins.
const sourceOnly = new Set(["candidate-funnel-bars@1.0.0", "candidate-funnel-bars@1.1.0"]);
const needsGraph = (p) => p.status !== "disabled" && p.status !== "revoked";
const keyOf = (p) => `${p.plugin_id}@${p.plugin_version}`;

/**
 * Chunk isolation: a chunk holding a reviewed plugin may hold exactly that one module (plus Rollup
 * virtual `\0` helpers). A plugin bundled into an app chunk, or sharing with another reviewed
 * plugin, makes per-plugin SRI parity meaningless. Returns a problem string or null.
 */
export function chunkIsolationProblem(moduleIds, plugin, fileName) {
  const ids = moduleIds.filter((i) => i && !i.includes("?") && !i.startsWith("\0")).map((i) => i.replaceAll("\\", "/"));
  const foreign = ids.filter((id) => !id.endsWith(`/${plugin.source}`));
  if (foreign.length) {
    return `${plugin.source} was emitted into shared chunk ${fileName} together with ${foreign.length} other module(s) (${foreign.slice(0, 3).join(", ")}); reviewed plugins must be isolated`;
  }
  return null;
}

export function reviewedSourceRel(entry) {
  return `${REVIEWED_DIR_REL}/${camel(entry.plugin_id)}.${entry.plugin_version}.ts`;
}

function camel(id) {
  return id.replace(/-([a-z0-9])/g, (_, c) => c.toUpperCase());
}

export function loadCatalog(root = repoRoot) {
  return JSON.parse(fs.readFileSync(path.join(root, CATALOG_REL), "utf8"));
}

/**
 * Source-level allowlist: every catalog entry must have a reviewed source whose bytes hash to the
 * pinned digest, and no unlisted file may exist in the reviewed dir. Throws on any violation.
 */
export function buildAllowlist(root = repoRoot, { skipLoaderCheck = false } = {}) {
  const catalog = loadCatalog(root);
  const problems = [];
  const expectedFiles = new Set();
  const plugins = catalog.plugins.map((entry) => {
    const rel = reviewedSourceRel(entry);
    const key = keyOf(entry);
    if (expectedFiles.has(path.basename(rel))) problems.push(`${key}: duplicate reviewed source`);
    expectedFiles.add(path.basename(rel));
    if (entry.host_api_version !== catalog.host_api_version || entry.review?.gate !== "D1" ||
        !entry.review.reviewer?.trim() || !entry.review.ref?.trim()) {
      problems.push(`${key}: missing D1 review or incompatible host API`);
    }
    const abs = path.join(root, rel);
    if (!fs.existsSync(abs)) {
      problems.push(`${entry.plugin_id}@${entry.plugin_version}: reviewed source missing (${rel})`);
      return { ...entry, source: rel, source_sha256: null };
    }
    const bytes = fs.readFileSync(abs);
    const sha = sha256Hex(bytes);
    if (sourceOnly.has(key)) {
      if (`sha256:${sha}` !== entry.artifact_digest || entry.source_digest !== undefined) {
        problems.push(`${key}: historical source digest mismatch`);
      }
      return { ...entry, source: rel, source_sha256: `sha256:${sha}` };
    }
    // Build/config identities are frozen at review. Later app builds must still
    // ship the exact reviewed module and reproduce the whole pinned graph.
    const inputs = entry.source_inputs ?? [];
    const module = inputs.find((input) => input.path === rel);
    if (module?.sha256 !== sha || module.bytes !== bytes.length ||
        !inputs.some((input) => input.path === "package-lock.json") ||
        !inputs.some((input) => input.path === "vite.config.ts") ||
        inputs.some((input, i) => !RAW_SHA.test(input.sha256) || !Number.isSafeInteger(input.bytes) ||
          input.bytes < 0 || (i > 0 && inputs[i - 1].path >= input.path))) {
      problems.push(`${key}: invalid reviewed source inventory`);
    }
    const digest = canonicalDigest(inputs);
    if (digest !== entry.source_digest || !SHA_PIN.test(entry.artifact_digest) || digest === entry.artifact_digest) {
      problems.push(`${key}: invalid source or artifact digest`);
    }
    return { ...entry, source: rel, source_sha256: digest };
  });
  const dir = path.join(root, REVIEWED_DIR_REL);
  for (const f of fs.existsSync(dir) ? fs.readdirSync(dir) : []) {
    if (!expectedFiles.has(f)) problems.push(`unlisted reviewed file ${f} (not in catalog allowlist)`);
  }
  if (!skipLoaderCheck) {
    const lp = loaderMapProblem({ catalog, plugins }, root);
    if (lp) problems.push(lp);
  }
  if (problems.length) throw new Error(`[plugin-manifest] allowlist violation:\n - ${problems.join("\n - ")}`);
  return { catalog, plugins };
}

const camelPath = (rel) => rel.replace(/^src\/agora\/plugins\//, "./").replace(/\.ts$/, "");

/** Registry-owned literal loader map: static `import()` literals only, source digests frozen at generation time. */
export function generateLoaderMapSource(allow) {
  const graphPin = (p) => sourceOnly.has(keyOf(p)) ? "" :
    `    artifact_digest: ${JSON.stringify(p.artifact_digest)},\n    host_api_version: ${JSON.stringify(p.host_api_version)},\n`;
  const rows = allow.plugins.map(
    (p) =>
      `  ${JSON.stringify(keyOf(p))}: {\n    source_digest: ${JSON.stringify(p.source_sha256)},\n${graphPin(p)}    load: () => import(${JSON.stringify(camelPath(p.source))}),\n  },`,
  );
  return `// GENERATED by scripts/generate-plugin-manifest.mjs --write-loader from widget-plugin-catalog.v1.json. DO NOT EDIT.
// Registry-owned literal loader map: the only code a host may execute. Hand edits fail \`--check\` and the build.
import type { WidgetPluginModule } from "./hostApi";

export interface GeneratedPluginLoader {
  /** Reviewed input digest (module bytes only for historical source-only releases). */
  source_digest: string;
  artifact_digest?: string;
  host_api_version?: string;
  load: () => Promise<{ default: WidgetPluginModule }>;
}

export const GENERATED_PLUGIN_LOADERS: Record<string, GeneratedPluginLoader> = {
${rows.join("\n")}
};
`;
}

export function loaderMapProblem(allow, root = repoRoot) {
  const abs = path.join(root, LOADER_MAP_REL);
  if (!fs.existsSync(abs)) return `${LOADER_MAP_REL} missing; run node scripts/generate-plugin-manifest.mjs --write-loader`;
  if (fs.readFileSync(abs, "utf8") !== generateLoaderMapSource(allow)) {
    return `${LOADER_MAP_REL} is stale or hand-edited; run node scripts/generate-plugin-manifest.mjs --write-loader`;
  }
  return null;
}

export function writeLoaderMap(root = repoRoot) {
  const allow = buildAllowlist(root, { skipLoaderCheck: true });
  fs.writeFileSync(path.join(root, LOADER_MAP_REL), generateLoaderMapSource(allow));
  return allow;
}

/** Canonical SHA-256 for the recipe, source inventory and closed PluginArtifactManifestV1. */
export function canonicalDigest(value) {
  const canon = (v) =>
    v && typeof v === "object"
      ? Array.isArray(v)
        ? v.map(canon)
        : Object.fromEntries(Object.keys(v).sort().map((k) => [k, canon(v[k])]))
      : v;
  return `sha256:${sha256Hex(JSON.stringify(canon(value)))}`;
}

export const buildRecipeDigest = canonicalDigest;

/**
 * @param graphs Map<pluginKey, { entry: string, files: Array<{ path: string, kind: "js"|"css"|"asset", data: Buffer }> }>
 * @returns manifest with one canonical PluginArtifactManifestV1 per approved plugin.
 */
export function buildManifest(allow, graphs, recipeDigest) {
  const artifacts = allow.plugins.map((p) => {
    const g = graphs.get(keyOf(p));
    return {
      manifest_version: ARTIFACT_MANIFEST_VERSION,
      plugin_id: p.plugin_id,
      plugin_version: p.plugin_version,
      host_api_version: p.host_api_version,
      source_digest: p.source_sha256,
      build_recipe_digest: recipeDigest,
      entry: g ? g.entry : "",
      files: g
        ? g.files
            .map((f) => ({ path: f.path, kind: f.kind, bytes: f.data.length, sha256: sha256Hex(f.data) }))
            // Code-point order (not locale collation): must match the backend's Python sorted(paths).
            .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
        : [],
    };
  });
  // SRI (sha384) per emitted file lives beside, not inside, the closed PluginArtifactManifestV1 objects.
  const integrity = Object.fromEntries(
    allow.plugins.map((p) => [keyOf(p), Object.fromEntries((graphs.get(keyOf(p))?.files ?? []).map((f) => [f.path, sri384(f.data)]))]),
  );
  return {
    manifest_version: MANIFEST_VERSION,
    catalog_version: allow.catalog.catalog_version,
    host_api_version: allow.catalog.host_api_version,
    artifacts,
    integrity,
  };
}

const kindOf = (file) => (file.endsWith(".js") || file.endsWith(".mjs") ? "js" : file.endsWith(".css") ? "css" : "asset");

/** Transitive emitted graph of one entry chunk: static + dynamic imports, imported css and assets. */
function collectGraph(entryName, bundle, outDir) {
  const seen = new Set();
  const stack = [entryName];
  while (stack.length) {
    const name = stack.pop();
    if (seen.has(name)) continue;
    seen.add(name);
    const out = bundle[name];
    if (!out || out.type !== "chunk") continue;
    stack.push(...(out.imports ?? []), ...(out.dynamicImports ?? []));
    for (const f of [...(out.viteMetadata?.importedCss ?? []), ...(out.viteMetadata?.importedAssets ?? [])]) seen.add(f);
  }
  return {
    entry: entryName,
    files: [...seen].map((f) => ({ path: f, kind: kindOf(f), data: fs.readFileSync(path.join(outDir, f)) })),
  };
}

/** Vite plugin: fail the build on allowlist violations, emit the artifact-graph manifest. */
export function pluginManifestVitePlugin(root = repoRoot) {
  let allow;
  return {
    ...artifactGraphPlugin(() => allow),
    buildStart() {
      allow = buildAllowlist(root);
    },
  };
}

/** Shared emission only. Production always runs buildAllowlist above, including loader parity. */
export function artifactGraphPlugin(inputs) {
  let recipe = {};
  return {
    name: "agora-plugin-manifest",
    apply: "build",
    configResolved(config) {
      const b = config.build ?? {};
      recipe = {
        tool: "vite",
        target: b.target ?? null,
        minify: b.minify ?? null,
        sourcemap: b.sourcemap ?? false,
        cssCodeSplit: b.cssCodeSplit ?? null,
        assetsInlineLimit: typeof b.assetsInlineLimit === "number" ? b.assetsInlineLimit : "fn",
        mode: config.mode,
      };
    },
    // writeBundle (not generateBundle): hash the bytes that actually land on disk, after every other plugin ran.
    writeBundle(opts, bundle) {
      const allow = inputs();
      const outDir = opts.dir ?? path.dirname(opts.file ?? "");
      const graphs = new Map();
      for (const out of Object.values(bundle)) {
        if (out.type !== "chunk") continue;
        const ids = (out.moduleIds ?? [out.facadeModuleId]).filter((i) => i && !i.includes("?")).map((i) => i.replaceAll("\\", "/"));
        for (const p of allow.plugins) {
          if (!ids.some((id) => id.endsWith(`/${p.source}`))) continue;
          const problem = chunkIsolationProblem(out.moduleIds ?? [out.facadeModuleId], p, out.fileName);
          if (problem) this.error(`[plugin-manifest] ${problem}`);
          if (graphs.has(keyOf(p))) this.error(`[plugin-manifest] ${p.source} was emitted into more than one chunk`);
          graphs.set(keyOf(p), collectGraph(out.fileName, bundle, outDir));
        }
      }
      const recipeDigest = buildRecipeDigest({ ...recipe, host_api_version: allow.catalog.host_api_version });
      const manifest = buildManifest(allow, graphs, recipeDigest);
      // An admitted plugin without an emitted graph would fail closed at runtime; fail the build instead.
      const absent = allow.plugins.filter((p) => needsGraph(p) && !graphs.has(keyOf(p)));
      if (absent.length) this.error(`[plugin-manifest] no emitted chunk for active plugin(s): ${absent.map(keyOf).join(", ")}`);
      const problems = checkEmittedGraph(outDir, manifest, allow);
      if (problems.length) this.error(`[plugin-manifest] ${problems.join("\n")}`);
      fs.writeFileSync(path.join(outDir, MANIFEST_FILE), `${JSON.stringify(manifest, null, 2)}\n`);
    },
  };
}

const RAW_SHA = /^[a-f0-9]{64}$/;
const SHA_PIN = /^sha256:[a-f0-9]{64}$/;

/** Relative import specifiers inside an emitted js file (static `from "./x"`, bare `import "./x"`, `import("./x")`). */
function relativeImports(code) {
  const out = new Set();
  for (const m of code.matchAll(/(?:\bfrom|\bimport)\s*\(?\s*["'](\.{1,2}\/[^"']+)["']/g)) out.add(m[1]);
  return [...out];
}

/** Parity check of a built dist dir against its manifest, the catalog and the loader map. Returns problem list. */
export function checkDist(distDir, root = repoRoot) {
  const manifestPath = path.join(distDir, MANIFEST_FILE);
  if (!fs.existsSync(manifestPath)) return [`${MANIFEST_FILE} missing in ${distDir}`];
  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  let allow;
  try {
    allow = buildAllowlist(root);
  } catch (e) {
    return [String(e.message)];
  }
  return checkEmittedGraph(distDir, manifest, allow);
}

export function checkEmittedGraph(distDir, manifest, allow) {
  const problems = [];
  if (manifest.manifest_version !== MANIFEST_VERSION) problems.push(`manifest_version ${manifest.manifest_version}`);
  if ("revoked" in manifest || "disabled" in manifest) problems.push("manifest must not carry a static revoked/disabled feed (BE status is the only authority)");
  const byKey = new Map();
  for (const mp of manifest.artifacts ?? []) {
    const k = keyOf(mp);
    if (byKey.has(k)) problems.push(`${k}: duplicate plugin key in manifest`);
    byKey.set(k, mp);
  }
  const distAbs = path.resolve(distDir);
  const resolveInDist = (rel) => {
    const abs = path.resolve(distAbs, String(rel));
    return path.isAbsolute(String(rel)) || abs === distAbs || !abs.startsWith(distAbs + path.sep) ? null : abs;
  };
  let recipe = null;
  for (const p of allow.plugins) {
    const key = keyOf(p);
    const m = byKey.get(key);
    if (!m) {
      problems.push(`${key}: absent from manifest`);
      continue;
    }
    if (!sourceOnly.has(key) && canonicalDigest(m) !== p.artifact_digest) {
      problems.push(`${key}: artifact digest mismatch`);
    }
    if (m.manifest_version !== ARTIFACT_MANIFEST_VERSION) problems.push(`${key}: artifact manifest_version ${m.manifest_version}`);
    if (m.source_digest !== p.source_sha256) problems.push(`${key}: manifest digest != catalog digest`);
    if (m.host_api_version !== p.host_api_version) problems.push(`${key}: manifest host_api_version != catalog`);
    if (!SHA_PIN.test(String(m.build_recipe_digest))) problems.push(`${key}: build_recipe_digest malformed`);
    recipe ??= m.build_recipe_digest;
    if (m.build_recipe_digest !== recipe) problems.push(`${key}: build_recipe_digest differs between plugins of one build`);
    if (!m.entry || !Array.isArray(m.files) || m.files.length === 0) {
      if (needsGraph(p)) problems.push(`${key}: active but no emitted artifact graph`);
      continue;
    }
    const paths = new Set();
    for (const f of m.files) {
      if (paths.has(f.path)) problems.push(`${key}: duplicate file ${f.path}`);
      paths.add(f.path);
      if (!RAW_SHA.test(String(f.sha256))) problems.push(`${key}: ${f.path} sha256 malformed`);
      const file = resolveInDist(f.path);
      if (!file) {
        problems.push(`${key}: file path ${f.path} escapes dist dir`);
        continue;
      }
      if (!fs.existsSync(file)) {
        problems.push(`${key}: file ${f.path} missing`);
        continue;
      }
      const bytes = fs.readFileSync(file);
      if (bytes.length !== f.bytes) problems.push(`${key}: ${f.path} byte length parity failure`);
      if (sha256Hex(bytes) !== f.sha256) problems.push(`${key}: ${f.path} sha256 parity failure`);
      if (manifest.integrity?.[key]?.[f.path] !== sri384(bytes)) problems.push(`${key}: ${f.path} SRI parity failure`);
      if (f.kind === "js") {
        // Graph closure: an emitted js file may only import files that the manifest also pins.
        for (const spec of relativeImports(bytes.toString("utf8"))) {
          const target = path.posix.normalize(path.posix.join(path.posix.dirname(f.path), spec));
          if (!paths.has(target) && !m.files.some((x) => x.path === target)) {
            problems.push(`${key}: ${f.path} imports ${target} which is not in the manifest graph`);
          }
        }
      }
    }
    if (!paths.has(m.entry)) problems.push(`${key}: entry ${m.entry} not in files`);
  }
  for (const k of byKey.keys()) if (!allow.plugins.some((p) => keyOf(p) === k)) problems.push(`${k}: in manifest but not in catalog`);
  return problems;
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  const args = process.argv.slice(2);
  try {
    if (args[0] === "--write-loader") {
      const allow = writeLoaderMap();
      console.log(`[plugin-manifest] wrote ${LOADER_MAP_REL} (${allow.plugins.length} reviewed plugins)`);
    } else if (args[0] === "--check") {
      const dist = path.resolve(args[1] ?? "dist");
      const problems = checkDist(dist);
      if (problems.length) {
        console.error(`[plugin-manifest] parity check FAILED:\n - ${problems.join("\n - ")}`);
        process.exit(1);
      }
      console.log(`[plugin-manifest] ${dist}: emitted artifact graph parity OK`);
    } else {
      const allow = buildAllowlist();
      console.log(`[plugin-manifest] allowlist OK (${allow.plugins.length} reviewed plugins); the artifact graph is emitted by the Vite build.`);
    }
  } catch (e) {
    console.error(e.message);
    process.exit(1);
  }
}
