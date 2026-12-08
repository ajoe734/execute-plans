/**
 * D1 plugin build manifest generator (SD_FREEZE_PLUGIN_RUNTIME).
 *
 * Build time: the Vite allowlist plugin emits `plugin-manifest.json` containing, for every
 * D1-reviewed catalog entry, the source sha256 pin (must equal the catalog digest) and the
 * emitted chunk's SRI (sha384) + sha256. Verify time (`--check <dist>`) re-hashes the files
 * on disk and fails on any parity drift. Revocation polling reads this manifest's
 * `revoked` / `disabled` lists (ETag-conditional, same origin only).
 *
 * Usage: node scripts/generate-plugin-manifest.mjs --check [dist-dir]
 */
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const repoRoot = path.resolve(path.dirname(__filename), "..");
export const MANIFEST_FILE = "plugin-manifest.json";
export const MANIFEST_VERSION = "plugin_build_manifest.v1";
const CATALOG_REL = "docs/contracts/agora/widget-plugin-catalog.v1.json";
const REVIEWED_DIR_REL = "src/agora/plugins/reviewed";

const sha256Hex = (data) => createHash("sha256").update(data).digest("hex");
const sri384 = (data) => `sha384-${createHash("sha384").update(data).digest("base64")}`;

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
export function buildAllowlist(root = repoRoot) {
  const catalog = loadCatalog(root);
  const problems = [];
  const expectedFiles = new Set();
  const plugins = catalog.plugins.map((entry) => {
    const rel = reviewedSourceRel(entry);
    expectedFiles.add(path.basename(rel));
    const abs = path.join(root, rel);
    if (!fs.existsSync(abs)) {
      problems.push(`${entry.plugin_id}@${entry.plugin_version}: reviewed source missing (${rel})`);
      return { ...entry, source: rel, source_sha256: null };
    }
    const digest = `sha256:${sha256Hex(fs.readFileSync(abs))}`;
    if (digest !== entry.artifact_digest) {
      problems.push(`${entry.plugin_id}@${entry.plugin_version}: source digest ${digest} != catalog ${entry.artifact_digest}`);
    }
    return { ...entry, source: rel, source_sha256: digest };
  });
  const dir = path.join(root, REVIEWED_DIR_REL);
  for (const f of fs.existsSync(dir) ? fs.readdirSync(dir) : []) {
    if (!expectedFiles.has(f)) problems.push(`unlisted reviewed file ${f} (not in catalog allowlist)`);
  }
  if (problems.length) throw new Error(`[plugin-manifest] allowlist violation:\n - ${problems.join("\n - ")}`);
  return { catalog, plugins };
}

/** @param chunks Map<pluginKey, {fileName, code}> */
export function buildManifest(allow, chunks) {
  const plugins = allow.plugins.map((p) => {
    const key = `${p.plugin_id}@${p.plugin_version}`;
    const chunk = chunks.get(key);
    return {
      plugin_id: p.plugin_id,
      plugin_version: p.plugin_version,
      widget_type: p.widget_type,
      host_api_version: p.host_api_version,
      status: p.status,
      artifact_digest: p.artifact_digest,
      chunk: chunk
        ? { file: chunk.fileName, sha256: `sha256:${sha256Hex(chunk.code)}`, integrity: sri384(chunk.code) }
        : null,
    };
  });
  return {
    manifest_version: MANIFEST_VERSION,
    catalog_version: allow.catalog.catalog_version,
    host_api_version: allow.catalog.host_api_version,
    plugins,
    revoked: plugins.filter((p) => p.status === "revoked").map((p) => `${p.plugin_id}@${p.plugin_version}`),
    disabled: plugins.filter((p) => p.status === "disabled").map((p) => `${p.plugin_id}@${p.plugin_version}`),
  };
}

/** Vite plugin: fail the build on allowlist violations, emit the manifest with chunk integrity. */
export function pluginManifestVitePlugin(root = repoRoot) {
  let allow;
  return {
    name: "agora-plugin-manifest",
    apply: "build",
    buildStart() {
      allow = buildAllowlist(root);
    },
    // writeBundle (not generateBundle): hash the bytes that actually land on disk, after every other plugin ran.
    writeBundle(opts, bundle) {
      const outDir = opts.dir ?? path.dirname(opts.file ?? "");
      const chunks = new Map();
      for (const out of Object.values(bundle)) {
        if (out.type !== "chunk") continue;
        // `?raw` source imports are digest inputs, not executable chunks.
        const ids = (out.moduleIds ?? [out.facadeModuleId]).filter((i) => i && !i.includes("?")).map((i) => i.replaceAll("\\", "/"));
        for (const p of allow.plugins) {
          if (!ids.some((id) => id.endsWith(`/${p.source}`))) continue;
          const problem = chunkIsolationProblem(out.moduleIds ?? [out.facadeModuleId], p, out.fileName);
          if (problem) this.error(`[plugin-manifest] ${problem}`);
          if (chunks.has(keyOf(p))) this.error(`[plugin-manifest] ${p.source} was emitted into more than one chunk`);
          chunks.set(`${p.plugin_id}@${p.plugin_version}`, { fileName: out.fileName, code: fs.readFileSync(path.join(outDir, out.fileName)) });
        }
      }
      const manifest = buildManifest(allow, chunks);
      // An admitted plugin without an emitted chunk would fail closed at runtime; fail the build instead.
      const absent = manifest.plugins.filter((p) => p.status === "active" && !p.chunk);
      if (absent.length) {
        this.error(`[plugin-manifest] no emitted chunk for active plugin(s): ${absent.map((p) => `${p.plugin_id}@${p.plugin_version}`).join(", ")}`);
      }
      fs.writeFileSync(path.join(outDir, MANIFEST_FILE), `${JSON.stringify(manifest, null, 2)}\n`);
    },
  };
}

/** Parity check of a built dist dir against its manifest and the catalog. Returns problem list. */
export function checkDist(distDir, root = repoRoot) {
  const problems = [];
  const manifestPath = path.join(distDir, MANIFEST_FILE);
  if (!fs.existsSync(manifestPath)) return [`${MANIFEST_FILE} missing in ${distDir}`];
  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  let allow;
  try {
    allow = buildAllowlist(root);
  } catch (e) {
    return [String(e.message)];
  }
  if (manifest.manifest_version !== MANIFEST_VERSION) problems.push(`manifest_version ${manifest.manifest_version}`);
  const byKey = new Map();
  for (const mp of manifest.plugins ?? []) {
    const k = keyOf(mp);
    if (byKey.has(k)) problems.push(`${k}: duplicate plugin key in manifest`);
    byKey.set(k, mp);
  }
  const sortedList = (l) => JSON.stringify([...(l ?? [])].sort());
  const expectList = (status) => allow.plugins.filter((p) => p.status === status).map(keyOf);
  if (sortedList(manifest.revoked) !== sortedList(expectList("revoked"))) problems.push("manifest.revoked != catalog revoked set");
  if (sortedList(manifest.disabled) !== sortedList(expectList("disabled"))) problems.push("manifest.disabled != catalog disabled set");
  for (const p of allow.plugins) {
    const key = `${p.plugin_id}@${p.plugin_version}`;
    const m = byKey.get(key);
    if (!m) {
      problems.push(`${key}: absent from manifest`);
      continue;
    }
    if (m.artifact_digest !== p.artifact_digest) problems.push(`${key}: manifest digest != catalog digest`);
    if (m.status !== p.status) problems.push(`${key}: manifest status ${m.status} != catalog ${p.status}`);
    if (!m.chunk) {
      if (p.status === "active") problems.push(`${key}: active but no chunk`);
      continue;
    }
    const distAbs = path.resolve(distDir);
    const file = path.resolve(distAbs, String(m.chunk.file));
    if (path.isAbsolute(String(m.chunk.file)) || (file !== distAbs && !file.startsWith(distAbs + path.sep))) {
      problems.push(`${key}: chunk path ${m.chunk.file} escapes dist dir`);
      continue;
    }
    if (!fs.existsSync(file)) {
      problems.push(`${key}: chunk ${m.chunk.file} missing`);
      continue;
    }
    const bytes = fs.readFileSync(file);
    if (`sha256:${sha256Hex(bytes)}` !== m.chunk.sha256) problems.push(`${key}: chunk sha256 parity failure`);
    if (sri384(bytes) !== m.chunk.integrity) problems.push(`${key}: chunk SRI parity failure`);
  }
  for (const k of byKey.keys()) if (!allow.plugins.some((p) => keyOf(p) === k)) problems.push(`${k}: in manifest but not in catalog`);
  return problems;
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  const args = process.argv.slice(2);
  try {
    if (args[0] === "--check") {
      const dist = path.resolve(args[1] ?? "dist");
      const problems = checkDist(dist);
      if (problems.length) {
        console.error(`[plugin-manifest] parity check FAILED:\n - ${problems.join("\n - ")}`);
        process.exit(1);
      }
      console.log(`[plugin-manifest] ${dist}: chunk SRI/SHA-256 parity OK`);
    } else {
      const allow = buildAllowlist();
      console.log(`[plugin-manifest] allowlist OK (${allow.plugins.length} reviewed plugins); chunk integrity is emitted by the Vite build.`);
    }
  } catch (e) {
    console.error(e.message);
    process.exit(1);
  }
}
