#!/usr/bin/env bash
# GitHub's Ubuntu 24.04 x64 image routes Ubuntu through apt-mirrors.txt.
# Probe a bounded allowlist of Ubuntu mirrors (dists/noble/InRelease) and use the
# first reachable one; fail closed if none respond. Keep suites, components and
# Signed-By unchanged; APT still verifies all metadata/package hashes and freshness.
# CI_APT_ROOT is only for isolated filesystem tests.
set -euo pipefail

root="${CI_APT_ROOT:-}"
if [[ "${GITHUB_ACTIONS:-}" != true || "${RUNNER_OS:-}" != Linux || "${RUNNER_ARCH:-}" != X64 ]]; then
  echo 'APT preparation requires a GitHub Ubuntu 24.04 X64 runner' >&2
  exit 1
fi
. "$root/etc/os-release"
if [[ "$ID" != ubuntu || "$VERSION_ID" != 24.04 ]]; then
  echo 'APT preparation refuses an unsupported distribution' >&2
  exit 1
fi

sources="$root/etc/apt/sources.list.d/ubuntu.sources"
mirrors=(
  https://mirrors.ocf.berkeley.edu/ubuntu/
  https://mirrors.mit.edu/ubuntu/
  https://mirror.math.princeton.edu/pub/ubuntu/
  http://azure.archive.ubuntu.com/ubuntu/
  http://archive.ubuntu.com/ubuntu/
)
uri_re='mirror\+file:/etc/apt/apt-mirrors\.txt|https?://(azure\.archive|archive|security)\.ubuntu\.com/ubuntu/?|https://mirrors\.ocf\.berkeley\.edu/ubuntu/?|https://mirrors\.mit\.edu/ubuntu/?|https://mirror\.math\.princeton\.edu/pub/ubuntu/?'
if ! grep -Eq "^URIs: ($uri_re)\$" "$sources"; then
  echo 'APT preparation refuses an unknown Ubuntu source layout' >&2
  exit 1
fi

# Probe sequentially; the first mirror serving noble metadata wins.
# CI_APT_PROBE_CMD (offline tests only) receives the probe URL as $1.
probe() {
  if [[ -n "${CI_APT_PROBE_CMD:-}" ]]; then
    bash -c "$CI_APT_PROBE_CMD" _ "$1"
  else
    curl -fsSLI --max-time 5 -o /dev/null "$1"
  fi
}
selected=
for mirror in "${mirrors[@]}"; do
  if probe "${mirror}dists/noble/InRelease" >/dev/null 2>&1; then
    selected="$mirror"
    break
  fi
  echo "APT mirror unreachable: $mirror" >&2
done
if [[ -z "$selected" ]]; then
  echo 'APT preparation found no reachable Ubuntu mirror' >&2
  exit 1
fi
sed -i -E "s#^URIs: ($uri_re)\$#URIs: $selected#" "$sources"

# These settings also apply to the apt-get calls made inside Playwright.
# A partial metadata refresh must fail, rather than silently use stale indexes.
cat > "$root/etc/apt/apt.conf.d/zzzz-pantheon-browser-ci" <<'APT'
Acquire::Retries "1";
Acquire::http::Timeout "15";
Acquire::https::Timeout "15";
APT::Update::Error-Mode "any";
APT
echo 'Ubuntu CI APT uses official archives with signature verification and bounded acquisition'
cat "$sources"
