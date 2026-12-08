import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { buildAllowlist, buildManifest, checkDist, chunkIsolationProblem, MANIFEST_FILE } from "../../../scripts/generate-plugin-manifest.mjs";

describe("plugin build manifest generator", () => {
  it("allowlist: every catalog digest equals the reviewed source sha256", () => {
    const allow = buildAllowlist();
    expect(allow.plugins).toHaveLength(2);
  });

  it("detects chunk tamper, missing chunk, and catalog/manifest drift", () => {
    const allow = buildAllowlist();
    const dist = fs.mkdtempSync(path.join(os.tmpdir(), "plugin-manifest-"));
    fs.mkdirSync(path.join(dist, "assets"));
    const chunks = new Map<string, { fileName: string; code: Buffer }>();
    for (const p of allow.plugins) {
      const fileName = `assets/${p.plugin_id}-${p.plugin_version}.js`;
      const code = Buffer.from(`export default "${p.plugin_version}"`);
      fs.writeFileSync(path.join(dist, fileName), code);
      chunks.set(`${p.plugin_id}@${p.plugin_version}`, { fileName, code });
    }
    const write = (m: unknown) => fs.writeFileSync(path.join(dist, MANIFEST_FILE), JSON.stringify(m));
    write(buildManifest(allow, chunks));
    expect(checkDist(dist)).toEqual([]);

    const first = [...chunks.values()][0];
    fs.writeFileSync(path.join(dist, first.fileName), "export default 'evil'");
    expect(checkDist(dist).join("\n")).toMatch(/sha256 parity failure[\s\S]*SRI parity failure/);

    fs.rmSync(path.join(dist, first.fileName));
    expect(checkDist(dist).join("\n")).toMatch(/missing/);

    const drift = buildManifest(allow, chunks);
    drift.plugins[0].artifact_digest = `sha256:${"1".repeat(64)}`;
    write(drift);
    expect(checkDist(dist).join("\n")).toMatch(/manifest digest != catalog digest/);
    fs.rmSync(dist, { recursive: true, force: true });
  });

  it("chunk isolation rejects a plugin bundled with app modules or another plugin", () => {
    const [a, b] = buildAllowlist().plugins;
    const abs = (p: { source: string }) => `/repo/${p.source}`;
    expect(chunkIsolationProblem([abs(a), "\0vite/preload-helper"], a, "assets/a.js")).toBeNull();
    expect(chunkIsolationProblem([abs(a), "/repo/src/agora/widgets/ChartSpecRenderer.tsx"], a, "assets/app.js")).toMatch(/shared chunk/);
    expect(chunkIsolationProblem([abs(a), abs(b)], a, "assets/x.js")).toMatch(/shared chunk/);
  });

  it("checkDist flags revoked/disabled drift, duplicate keys and chunk path traversal", () => {
    const allow = buildAllowlist();
    const dist = fs.mkdtempSync(path.join(os.tmpdir(), "plugin-manifest-"));
    fs.mkdirSync(path.join(dist, "assets"));
    const chunks = new Map<string, { fileName: string; code: Buffer }>();
    for (const p of allow.plugins) {
      const fileName = `assets/${p.plugin_id}.js`;
      const code = Buffer.from(`x${p.plugin_version}`);
      fs.writeFileSync(path.join(dist, fileName), code);
      chunks.set(`${p.plugin_id}@${p.plugin_version}`, { fileName, code });
    }
    const write = (m: unknown) => fs.writeFileSync(path.join(dist, MANIFEST_FILE), JSON.stringify(m));
    const base = buildManifest(allow, chunks);
    write({ ...base, revoked: ["x@1.0.0"] });
    expect(checkDist(dist).join("\n")).toMatch(/manifest\.revoked != catalog/);
    write({ ...base, disabled: ["x@1.0.0"] });
    expect(checkDist(dist).join("\n")).toMatch(/manifest\.disabled != catalog/);
    write({ ...base, plugins: [...base.plugins, base.plugins[0]] });
    expect(checkDist(dist).join("\n")).toMatch(/duplicate plugin key/);
    const evil = structuredClone(base);
    evil.plugins[0].chunk.file = "../outside.js";
    write(evil);
    expect(checkDist(dist).join("\n")).toMatch(/escapes dist dir/);
    evil.plugins[0].chunk.file = path.join(os.tmpdir(), "abs.js");
    write(evil);
    expect(checkDist(dist).join("\n")).toMatch(/escapes dist dir/);
    fs.rmSync(dist, { recursive: true, force: true });
  });
});
