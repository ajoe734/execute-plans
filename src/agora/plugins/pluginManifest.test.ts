import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { buildAllowlist, buildManifest, checkDist, MANIFEST_FILE } from "../../../scripts/generate-plugin-manifest.mjs";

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
});
