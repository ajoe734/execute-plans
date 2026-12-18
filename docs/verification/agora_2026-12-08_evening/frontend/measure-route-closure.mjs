// Read-only measurement of the production build's static JS dependency closure.
// Uses the same Node gzip(level: 9) implementation as bundle-budget-check.mjs.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';

const repo = process.argv[2];
const out = process.argv[3];
if (!repo || !out) throw new Error('Usage: node measure-route-closure.mjs REPO OUT_JSON');
const dist = path.join(repo, 'dist');
const manifest = JSON.parse(fs.readFileSync(path.join(dist, '.vite/manifest.json'), 'utf8'));
function closure(start) {
  const seen = new Set();
  function visit(key) {
    if (seen.has(key)) return;
    seen.add(key);
    for (const child of manifest[key].imports ?? []) visit(child);
  }
  for (const key of start) visit(key);
  return seen;
}
function summary(keys) {
  const files = [...keys].flatMap(manifestKey => {
    const file = manifest[manifestKey].file;
    if (!file.endsWith('.js')) return [];
    const data = fs.readFileSync(path.join(dist, file));
    return [{ manifestKey, file, rawBytes: data.length, gzipBytes: zlib.gzipSync(data, { level: 9 }).length, sha256: crypto.createHash('sha256').update(data).digest('hex') }];
  }).sort((a, b) => b.gzipBytes - a.gzipBytes);
  return { fileCount: files.length, rawBytes: files.reduce((n, x) => n + x.rawBytes, 0), gzipBytes: files.reduce((n, x) => n + x.gzipBytes, 0), files };
}
const initial = closure(['index.html']);
const agoraKey = Object.keys(manifest).find(k => manifest[k].name === 'agora' && manifest[k].isDynamicEntry);
if (!agoraKey) throw new Error('No Agora dynamic entry');
const agora = closure([agoraKey]);
const paid = new Set([...initial, ...agora]);
const incremental = key => summary([...closure([key])].filter(k => !paid.has(k)));
const payload = {
  feCommit: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repo, encoding: 'utf8' }).trim(),
  nodeVersion: process.version,
  zlibVersion: process.versions.zlib,
  method: 'Sum per-file Node gzip(level:9) JS bytes across Vite manifest static imports closure. Excludes dynamicImports, CSS, browser cache, HTTP headers, execution/render time. Production strict-live dev-password profile. Not a hosted network/latency measurement.',
  entry: summary(initial),
  agoraManifestKey: agoraKey,
  agoraRouteChunk: summary([agoraKey]),
  echartsIncremental: incremental('src/agora/widgets/adapters/EChartsAdapter.tsx'),
  vegaIncremental: incremental('src/agora/widgets/adapters/VegaLiteChartAdapter.tsx'),
  pluginHostIncremental: incremental('src/agora/plugins/PluginWidgetHost.tsx'),
  agoraRouteIncrementalStaticClosure: summary([...agora].filter(k => !initial.has(k))),
  freshAgoraStaticClosure: summary(new Set([...initial, ...agora])),
  reference800KiBBytes: 800 * 1024,
};
fs.writeFileSync(out, JSON.stringify(payload, null, 2) + '\n');
console.log(JSON.stringify(Object.fromEntries(Object.entries(payload).map(([k,v]) => [k, v?.files ? {fileCount:v.fileCount,rawBytes:v.rawBytes,gzipBytes:v.gzipBytes,gzipKiB:Number((v.gzipBytes/1024).toFixed(2))} : v])), null, 2));
