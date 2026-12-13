import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { parse } from "yaml";

const helper = resolve("scripts/prepare-ubuntu-ci-apt.sh");
const OCF = "https://mirrors.ocf.berkeley.edu/ubuntu/";
const MIT = "https://mirrors.mit.edu/ubuntu/";
const PRINCETON = "https://mirror.math.princeton.edu/pub/ubuntu/";
const AZURE = "http://azure.archive.ubuntu.com/ubuntu/";
const ARCHIVE = "http://archive.ubuntu.com/ubuntu/";
// Offline probe: succeeds unless the URL contains one of the listed hosts.
const probeFailing = (...hosts) => hosts.length ? `case "$1" in ${hosts.map((h) => `*${h}*`).join("|")}) exit 1;; esac; exit 0` : "exit 0";
const source = `Types: deb
URIs: mirror+file:/etc/apt/apt-mirrors.txt
Suites: noble noble-updates noble-backports noble-security
Components: main restricted universe multiverse
Signed-By: /usr/share/keyrings/ubuntu-archive-keyring.gpg
`;

function fixture(t, sources = source, os = 'ID=ubuntu\nVERSION_ID="24.04"\n') {
  const root = mkdtempSync(join(tmpdir(), "frontend-ci-apt-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, "etc/apt/sources.list.d"), { recursive: true });
  mkdirSync(join(root, "etc/apt/apt.conf.d"));
  const path = join(root, "etc/apt/sources.list.d/ubuntu.sources");
  const config = join(root, "etc/apt/apt.conf.d/zzzz-pantheon-browser-ci");
  writeFileSync(path, sources);
  writeFileSync(join(root, "etc/os-release"), os);
  const thirdParty = join(root, "etc/apt/sources.list.d/microsoft.list");
  writeFileSync(thirdParty, "existing unrelated source\n");
  const run = (env = {}, args = []) => spawnSync("bash", [helper, ...args], {
    env: { ...process.env, CI_APT_PROBE_CMD: probeFailing(), GITHUB_ACTIONS: "true", RUNNER_OS: "Linux", RUNNER_ARCH: "X64", CI_APT_ROOT: root, ...env },
    encoding: "utf8",
    timeout: 15000,
  });
  return { root, path, config, thirdParty, run };
}

test("bypasses the failed mirror selector while preserving signed suites and unrelated sources", (t) => {
  const f = fixture(t);
  const result = f.run();
  assert.equal(result.status, 0, result.stderr);
  assert.equal(readFileSync(f.path, "utf8"), source.replace("mirror+file:/etc/apt/apt-mirrors.txt", OCF));
  assert.equal(readFileSync(f.thirdParty, "utf8"), "existing unrelated source\n");
  const config = readFileSync(f.config, "utf8");
  // Read the effective options with APT itself, rather than only matching text.
  const apt = spawnSync("apt-config", ["-c", f.config, "dump"], { encoding: "utf8", timeout: 5000 });
  assert.equal(apt.status, 0, apt.stderr);
  for (const setting of ['Acquire::Retries "1";', 'Acquire::http::Timeout "15";', 'Acquire::https::Timeout "15";', 'APT::Update::Error-Mode "any";']) {
    assert.ok(apt.stdout.includes(setting), setting);
  }
  assert.doesNotMatch(config, /AllowUnauthenticated|AllowInsecure|Verify-Peer|Proxy/i);
  assert.equal(f.run().status, 0, "preparation is idempotent");
});

test("routes Azure, direct archive and security stanzas through the first reachable mirror", (t) => {
  const sources = source.replace("mirror+file:/etc/apt/apt-mirrors.txt", "http://azure.archive.ubuntu.com/ubuntu/") + "\nTypes: deb\nURIs: https://archive.ubuntu.com/ubuntu/\nSuites: noble-updates\nSigned-By: /usr/share/keyrings/ubuntu-archive-keyring.gpg\n\nTypes: deb\nURIs: https://security.ubuntu.com/ubuntu/\nSuites: noble-security\nSigned-By: /usr/share/keyrings/ubuntu-archive-keyring.gpg\n";
  const f = fixture(t, sources);
  assert.equal(f.run().status, 0);
  assert.equal(readFileSync(f.path, "utf8"), sources.replaceAll(/https?:\/\/(?:azure\.archive|archive|security)\.ubuntu\.com\/ubuntu\//g, OCF));
});

test("falls back past unreachable mirrors in allowlist order", (t) => {
  const cases = [
    [["ocf.berkeley"], MIT],
    [["ocf.berkeley", "mirrors.mit"], PRINCETON],
    [["ocf.berkeley", "mirrors.mit", "princeton"], AZURE],
    [["ocf.berkeley", "mirrors.mit", "princeton", "azure.archive"], ARCHIVE],
  ];
  for (const [down, expected] of cases) {
    const f = fixture(t);
    const result = f.run({ CI_APT_PROBE_CMD: probeFailing(...down) });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(readFileSync(f.path, "utf8"), source.replace("mirror+file:/etc/apt/apt-mirrors.txt", expected));
    assert.ok(readFileSync(f.config, "utf8").includes('APT::Update::Error-Mode "any";'));
  }
});

test("probes dists/noble/InRelease and stops at the first reachable mirror", (t) => {
  const f = fixture(t);
  const log = join(f.root, "probe.log");
  const result = f.run({ CI_APT_PROBE_CMD: `echo "$1" >> ${log}; case "$1" in *ocf.berkeley*) exit 1;; esac` });
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(readFileSync(log, "utf8").trim().split("\n"), [`${OCF}dists/noble/InRelease`, `${MIT}dists/noble/InRelease`]);
});

test("is idempotent across every allowlisted mirror URI and re-selects", (t) => {
  for (const uri of [OCF, MIT, PRINCETON, AZURE, ARCHIVE]) {
    const f = fixture(t, source.replace("mirror+file:/etc/apt/apt-mirrors.txt", uri));
    const result = f.run({ CI_APT_PROBE_CMD: probeFailing("ocf.berkeley") });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(readFileSync(f.path, "utf8"), source.replace("mirror+file:/etc/apt/apt-mirrors.txt", MIT));
  }
});

test("fails closed without modifying sources when no mirror is reachable", (t) => {
  const f = fixture(t);
  const result = f.run({ CI_APT_PROBE_CMD: "exit 1" });
  assert.notEqual(result.status, 0);
  assert.equal(readFileSync(f.path, "utf8"), source);
  assert.throws(() => readFileSync(f.config, "utf8"));
});

test("refuses unsupported hosts before modifying their sources", (t) => {
  for (const os of ['ID=debian\nVERSION_ID=12\n', 'ID=ubuntu\nVERSION_ID=22.04\n']) {
    const f = fixture(t, source, os);
    assert.notEqual(f.run().status, 0);
    assert.equal(readFileSync(f.path, "utf8"), source);
  }
  for (const env of [{ GITHUB_ACTIONS: "false" }, { RUNNER_ARCH: "ARM64" }, { RUNNER_OS: "macOS" }]) {
    const f = fixture(t);
    assert.notEqual(f.run(env).status, 0);
    assert.equal(readFileSync(f.path, "utf8"), source);
  }
});

test("missing or unknown source layout and config write failures propagate nonzero", (t) => {
  const unknown = fixture(t, source.replace("mirror+file:/etc/apt/apt-mirrors.txt", "https://example.invalid/ubuntu/"));
  assert.notEqual(unknown.run().status, 0);
  assert.match(readFileSync(unknown.path, "utf8"), /example.invalid/);
  const missing = fixture(t);
  rmSync(missing.path);
  assert.notEqual(missing.run().status, 0);
  const unwritable = fixture(t);
  mkdirSync(unwritable.config);
  assert.notEqual(unwritable.run().status, 0);
});

test("every active browser install keeps with-deps and hard-failing APT preparation", () => {
  let installs = 0;
  for (const file of ["branch-ci.yml", "pantheon-integration-gate.yml"]) {
    const workflow = parse(readFileSync(resolve(".github/workflows", file), "utf8"));
    for (const job of Object.values(workflow.jobs)) {
      const steps = job.steps || [];
      for (const [index, step] of steps.entries()) {
        if (!/playwright install.*--with-deps/.test(step.run || "")) continue;
        installs++;
        assert.equal(job["runs-on"], "ubuntu-24.04");
        const prep = steps[index - 1];
        assert.equal(prep.run.trim(), "sudo --preserve-env=GITHUB_ACTIONS,RUNNER_OS,RUNNER_ARCH bash scripts/prepare-ubuntu-ci-apt.sh");
        assert.equal(prep["continue-on-error"], undefined);
        assert.equal(prep.if, undefined);
        // No install retries or success-forcing shell branches mask failures.
        assert.doesNotMatch(step.run, /\|\|\s*true|exit 0/);
        if (step.run.includes("tee")) assert.match(step.run, /set -o pipefail/);
      }
    }
  }
  assert.equal(installs, 3);
});
