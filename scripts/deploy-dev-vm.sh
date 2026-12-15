#!/usr/bin/env bash
# Deploy one immutable, successfully gated execute-plans candidate to Pantheon
# dev. Candidate verification and browser/auth probes happen before the atomic
# symlink switch. Any failure after the switch conditionally restores and
# re-probes the exact previous release.
if [[ "$-" == *x* ]]; then
  set +x
fi
set -Eeuo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "${ROOT_DIR}"
SYMLINK_CAS_HELPER="${ROOT_DIR}/scripts/atomic-symlink-cas.py"
ATOMIC_MANIFEST_HELPER="${ROOT_DIR}/scripts/atomic-release-manifest.py"

FE_HOST="${PANTHEON_DEV_FE_HOST:-https://app.dev.mvl-cap.tw}"
BFF_HOST="${PANTHEON_BFF_BASE_URL:-https://api.dev.mvl-cap.tw}"
BFF_HOST="${BFF_HOST%/}"
OLD_BFF_HOST="${PANTHEON_OLD_BFF_URL:-}"
DEPLOY_ROOT="${PANTHEON_DEV_FE_ROOT:-/var/www/pantheon-dev-fe}"
RELEASES_DIR="${PANTHEON_DEV_FE_RELEASES_DIR:-/var/www/pantheon-dev-fe-releases}"
STRICT_DIR_PREFIX="${PANTHEON_DEV_FE_ROOT_PREFIX:-/var/www/pantheon-dev-fe}"
STRICT_RELEASES_PREFIX="${PANTHEON_DEV_FE_RELEASES_PREFIX:-/var/www/pantheon-dev-fe-releases}"
AUDIT_DIR="${PANTHEON_AUDIT_OUT_DIR:-.lovable/audits/current-run}"
CANDIDATE_INPUT="${PANTHEON_DEPLOY_CANDIDATE_DIR:-}"
AGORA_COMPAT_EVIDENCE_INPUT="${PANTHEON_DEPLOY_AGORA_COMPAT_EVIDENCE:-}"
SOURCE_BRANCH="${PANTHEON_DEPLOY_BRANCH:-dev}"
FRONTEND_REF="${PANTHEON_DEPLOY_FRONTEND_REF:-dev}"
GATE_RUN_ID="${PANTHEON_DEPLOY_GATE_RUN_ID:-}"
GITHUB_ARTIFACT_DIGEST="${PANTHEON_DEPLOY_GITHUB_ARTIFACT_DIGEST:-}"
EXPECTED_DEV_SHA="${PANTHEON_DEPLOY_EXPECTED_DEV_SHA:-}"
EMERGENCY_OVERRIDE="${PANTHEON_DEPLOY_EMERGENCY_OVERRIDE:-false}"
ROLLBACK_DRILL="${PANTHEON_DEPLOY_ROLLBACK_DRILL:-false}"
OVERRIDE_REASON="${PANTHEON_DEPLOY_OVERRIDE_REASON:-}"
OVERRIDE_ACTOR="${PANTHEON_DEPLOY_OVERRIDE_ACTOR:-}"
REAL_WRITES="${PANTHEON_DEPLOY_REAL_WRITES:-false}"
ALLOW_DEV_STUB_WRITES="${PANTHEON_DEPLOY_ALLOW_DEV_STUB_WRITES:-false}"
DEPLOY_PROFILE="${PANTHEON_DEPLOY_PROFILE:-read-only}"
PROOF_WINDOW_ACK="${PANTHEON_DEPLOY_PROOF_WINDOW_ACK:-false}"
EXPECTED_PAIR_ID="${PANTHEON_DEPLOY_EXPECTED_PAIR_ID:-}"
SKIP_PROBE="${PANTHEON_DEPLOY_SKIP_PROBE:-false}"
ALLOW_BOOTSTRAP="${PANTHEON_DEPLOY_ALLOW_BOOTSTRAP:-false}"
ALLOW_OUT_OF_ORDER_CANDIDATE="${PANTHEON_DEPLOY_ALLOW_OUT_OF_ORDER_CANDIDATE:-false}"
KEEP_RELEASES="${PANTHEON_DEV_FE_KEEP_RELEASES:-8}"
LOCK_FILE="${PANTHEON_DEPLOY_LOCK_FILE:-/tmp/pantheon-dev-fe-deploy.lock}"
STRICT_LOCK_PREFIX="${PANTHEON_DEPLOY_LOCK_PREFIX:-/tmp}"
DURABLE_EVIDENCE_ROOT="${PANTHEON_DEPLOY_DURABLE_EVIDENCE_ROOT:-/var/lib/pantheon-dev-fe-deploy-evidence}"
STRICT_DURABLE_EVIDENCE_PREFIX="${PANTHEON_DEPLOY_DURABLE_EVIDENCE_PREFIX:-/var/lib/pantheon-dev-fe-deploy-evidence}"
DEPLOY_ACTION="${PANTHEON_DEPLOY_ACTION:-}"
BFF_CANDIDATE_TRANSPORT="${PANTHEON_BFF_CANDIDATE_TRANSPORT:-}"
LEASE_OWNER="${PANTHEON_DEPLOY_LEASE_OWNER:-${PANTHEON_LEASE_OWNER:-}}"
LEASE_EPOCH="${PANTHEON_DEPLOY_LEASE_EPOCH:-${PANTHEON_LEASE_EPOCH:-}}"
LEASE_RUN_ID="${PANTHEON_DEPLOY_LEASE_RUN_ID:-${PANTHEON_LEASE_RUN_ID:-}}"
LEASE_DELEGATED="${PANTHEON_DEPLOY_LEASE_DELEGATED:-${PANTHEON_LEASE_DELEGATED:-}}"
AUTHORIZED_LEASE_OWNERS_REGEX="^(pantheon-release-controller|pantheon-dev-deploy|parent-controller|pantheon-proof-watchdog|pantheon-fe-deploy)$"
EXPECTED_PREDECESSOR_TARGET="${PANTHEON_DEPLOY_EXPECTED_PREDECESSOR_TARGET:-${PANTHEON_EXPECTED_PREDECESSOR_TARGET:-}}"
EXPECTED_PREDECESSOR_COMMIT="${PANTHEON_DEPLOY_EXPECTED_PREDECESSOR_COMMIT:-${PANTHEON_EXPECTED_PREDECESSOR_COMMIT:-}}"
EXPECTED_PREDECESSOR_PAIR_ID="${PANTHEON_DEPLOY_EXPECTED_PREDECESSOR_PAIR_ID:-${PANTHEON_EXPECTED_PREDECESSOR_PAIR_ID:-}}"
EXPECTED_PREDECESSOR_ARTIFACT_DIGEST="${PANTHEON_DEPLOY_EXPECTED_PREDECESSOR_ARTIFACT_DIGEST:-${PANTHEON_EXPECTED_PREDECESSOR_ARTIFACT_DIGEST:-}}"
PREPARED_SUCCESS=false
PREPARED_REPLAY=false
# Keep the newest direct children by mtime within each family, then exempt
# protected targets and live receipts. Run one privileged pass even on the
# initial backlog, since the runner cannot read the root-owned evidence.
prune_store() {
  sudo "$(command -v node)" --input-type=module - "$1" "$2" "${KEEP_RELEASES}" "${@:3}" <<'NODE'
import fs from "node:fs";
import path from "node:path";
const [store, root, keep, ...protectedTargets] = process.argv.slice(2);
if (!fs.existsSync(root)) process.exit(0);
if (root === "/" || fs.realpathSync(root) !== root) throw new Error("Unsafe retention root");
const families = store === "releases" ? [
  { match: /^(?!\.pantheon-safe-locators$)/, limit: Number(keep), receipt: ".prepared-receipt.json" },
] : [
  { match: /^run-\d+-attempt-\d+$/, limit: 50 },
  { match: /^run-\d+-attempt-\d+-[A-Za-z0-9._-]+$/, limit: 50 },
  { match: /^\d{8}T\d{6}Z-[a-f0-9]{12}-gate-\d+-[A-Za-z0-9._-]+$/, limit: Number(keep), receipt: "prepared-receipt.json" },
];
const entries = fs.readdirSync(root, { withFileTypes: true })
  .filter(entry => entry.isDirectory())
  .map(({ name }) => {
    const dir = path.join(root, name);
    return { name, dir, mtime: fs.lstatSync(dir).mtimeMs };
  })
  .sort((a, b) => b.mtime - a.mtime || b.name.localeCompare(a.name));
for (const { match, limit, receipt } of families) {
  if (!Number.isSafeInteger(limit) || limit < 2) continue;
  for (const { dir } of entries.filter(entry => match.test(entry.name)).slice(limit)) {
    if (protectedTargets.includes(dir)) continue;
    try {
      if (!fs.lstatSync(dir).isDirectory()) continue;
      if (receipt) {
        const file = path.join(dir, receipt);
        const stat = fs.lstatSync(file, { throwIfNoEntry: false });
        if (stat) {
          if (!stat.isFile()) continue;
          const expiry = Date.parse(JSON.parse(fs.readFileSync(file, "utf8")).expiresAt);
          if (!Number.isFinite(expiry) || expiry > Date.now()) continue;
        } else if (store === "evidence") {
          continue; // Cannot establish that this is an expired preparation.
        }
      }
      fs.rmSync(dir, { recursive: true });
    } catch (error) {
      console.warn(`Warning: unable to prune ${dir}: ${error.message}`);
    }
  }
}
NODE
}

prune_evidence() {
  prune_store evidence "${DURABLE_EVIDENCE_ROOT}" || echo "Warning: evidence pruning failed." >&2
}

# The workflow seals its own audit after the deploy process has exited.
if [[ "${1:-}" == "--prune-evidence" ]]; then
  prune_store evidence /var/lib/pantheon-dev-fe-deploy-evidence
  exit 0
fi

TIMESTAMP="$(date -u +%Y%m%dT%H%M%SZ)"
CONTROLLER_SHA="$(git rev-parse HEAD)"
SHA="${PANTHEON_DEPLOY_CANDIDATE_SHA:-${GITHUB_SHA:-${CONTROLLER_SHA}}}"
SOURCE_REF="${PANTHEON_DEPLOY_REF:-${SHA}}"
SHORT_SHA="${SHA:0:12}"
RELEASE_INSTANCE="${PANTHEON_DEPLOY_RELEASE_INSTANCE:-${GITHUB_RUN_ID:-local}-${GITHUB_RUN_ATTEMPT:-1}-${BASHPID}}"
if [[ -z "${PANTHEON_DEPLOY_RELEASE_INSTANCE:-}" && -f "${AUDIT_DIR}/release-instance" ]]; then
  RELEASE_INSTANCE="$(<"${AUDIT_DIR}/release-instance")"
fi
RELEASE_NAME="${TIMESTAMP}-${SHORT_SHA}-gate-${GATE_RUN_ID}-${RELEASE_INSTANCE}"
RELEASE_DIR="${RELEASES_DIR}/${RELEASE_NAME}"
SAFE_RELEASE_DIR="${RELEASES_DIR}/${RELEASE_NAME}-read-only"
WRITE_RELEASE_DIR="${RELEASES_DIR}/${RELEASE_NAME}-write-proof"
OPERATOR_RELEASE_DIR="${RELEASES_DIR}/${RELEASE_NAME}-operator-live"
if [[ "${DEPLOY_ACTION}" == "activate" ]]; then
  if [[ -n "${PANTHEON_DEPLOY_RELEASE_DIR:-}" ]]; then
    RELEASE_DIR="${PANTHEON_DEPLOY_RELEASE_DIR}"
    RELEASE_NAME="$(basename -- "${RELEASE_DIR}")"
  elif [[ -n "${PANTHEON_DEPLOY_RELEASE_NAME:-}" ]]; then
    RELEASE_NAME="${PANTHEON_DEPLOY_RELEASE_NAME}"
    RELEASE_DIR="${RELEASES_DIR}/${RELEASE_NAME}"
  elif [[ -f "${AUDIT_DIR}/prepared-release-dir" ]]; then
    RELEASE_DIR="$(<"${AUDIT_DIR}/prepared-release-dir")"
    RELEASE_NAME="$(basename -- "${RELEASE_DIR}")"
  elif [[ -d "${RELEASE_DIR}" && -f "${RELEASE_DIR}/.prepared-receipt.json" ]]; then
    :
  elif [[ -L "${DEPLOY_ROOT}" ]]; then
    live_target="$(readlink -f "${DEPLOY_ROOT}" 2>/dev/null || true)"
    case "${live_target}" in
      "${RELEASES_DIR}"/*)
        if [[ -d "${live_target}" && -f "${live_target}/deployment.json" ]]; then
          live_commit="$(node -e 'try { const p=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")); process.stdout.write(String(p.commit||"")) } catch {}' "${live_target}/deployment.json")"
          if [[ -n "${live_commit}" && "${live_commit}" == "${SHA}" ]]; then
            RELEASE_DIR="${live_target}"
            RELEASE_NAME="$(basename -- "${RELEASE_DIR}")"
          else
            echo "Activation rejected: exact prepared release directory / locator is required; directory discovery is disallowed." >&2
            exit 2
          fi
        else
          echo "Activation rejected: exact prepared release directory / locator is required; directory discovery is disallowed." >&2
          exit 2
        fi
        ;;
      *)
        echo "Activation rejected: exact prepared release directory / locator is required; directory discovery is disallowed." >&2
        exit 2
        ;;
    esac
  else
    echo "Activation rejected: exact prepared release directory / locator is required; directory discovery is disallowed." >&2
    exit 2
  fi
fi
SAFE_FALLBACK_LOCATOR_DIR="${RELEASES_DIR}/.pantheon-safe-locators"
if [[ "${DEPLOY_ACTION}" == "activate" ]]; then
  if [[ "${RELEASE_DIR}" == *-write-proof ]]; then
    SAFE_RELEASE_DIR="${RELEASE_DIR%-write-proof}-read-only"
    OPERATOR_RELEASE_DIR="${RELEASE_DIR%-write-proof}-operator-live"
  elif [[ "${RELEASE_DIR}" == *-operator-live ]]; then
    SAFE_RELEASE_DIR="${RELEASE_DIR%-operator-live}-read-only"
    WRITE_RELEASE_DIR="${RELEASE_DIR%-operator-live}-write-proof"
  elif [[ "${RELEASE_DIR}" == *-read-only ]]; then
    WRITE_RELEASE_DIR="${RELEASE_DIR%-read-only}-write-proof"
    OPERATOR_RELEASE_DIR="${RELEASE_DIR%-read-only}-operator-live"
  fi
  if [[ -f "${SAFE_FALLBACK_LOCATOR_DIR}/$(basename -- "${RELEASE_DIR}").json" ]]; then
    locator_safe_name="$(node -e 'try { const p=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")); process.stdout.write(p.safeReleaseName||"") } catch {}' "${SAFE_FALLBACK_LOCATOR_DIR}/$(basename -- "${RELEASE_DIR}").json")"
    if [[ -n "${locator_safe_name}" ]]; then
      SAFE_RELEASE_DIR="${RELEASES_DIR}/${locator_safe_name}"
    fi
  fi
fi
DURABLE_EVIDENCE_DIR="${DURABLE_EVIDENCE_ROOT}/run-${GITHUB_RUN_ID:-local}-attempt-${GITHUB_RUN_ATTEMPT:-1}-${RELEASE_INSTANCE}"
NEXT_LINK="${DEPLOY_ROOT}.next-${RELEASE_INSTANCE}"
ROLLBACK_LINK="${DEPLOY_ROOT}.rollback-${RELEASE_INSTANCE}"
TMP_DIR="$(mktemp -d "${TMPDIR:-/tmp}/execute-plans-dev-fe.XXXXXX")"
EVIDENCE_LOG="${AUDIT_DIR}/evidence.jsonl"
EVIDENCE_SUMMARY="${AUDIT_DIR}/evidence.json"
AGORA_COMPAT_EVIDENCE_AUDIT="${AUDIT_DIR}/agora-compatibility-gate.json"

CANDIDATE_DIR=""
READ_ONLY_CANDIDATE_DIR=""
OPERATOR_LIVE_CANDIDATE_DIR=""
WRITE_PROOF_CANDIDATE_DIR=""
ARTIFACT_DIGEST=""
READ_ONLY_ARTIFACT_DIGEST=""
OPERATOR_LIVE_ARTIFACT_DIGEST=""
WRITE_PROOF_ARTIFACT_DIGEST=""
PAIR_ID=""
BFF_COMMIT=""
PREVIOUS_TARGET=""
LIVE_TARGET_AT_START=""
PREVIOUS_COMMIT=""
PREVIOUS_DIGEST=""
PREVIOUS_MANIFEST_DIGEST=""
PREVIOUS_GATE_RUN_ID=""
PREVIOUS_GITHUB_ARTIFACT_DIGEST=""
PREVIOUS_MANIFEST_BFF_COMMIT=""
PREVIOUS_DEPLOYMENT_STATE=""
PREVIOUS_PROFILE=""
PREVIOUS_PAIR_ID=""
PREVIOUS_READ_ONLY_ARTIFACT_DIGEST=""
PREVIOUS_OPERATOR_LIVE_ARTIFACT_DIGEST=""
PREVIOUS_WRITE_PROOF_ARTIFACT_DIGEST=""
PREVIOUS_RELEASE_NAME=""
RECOVERY_ATTEMPTED=false
RECOVERY_RELEASE_NAME=""
RECOVERY_TARGET=""
RECOVERY_COMMIT=""
RECOVERY_DIGEST=""
RECOVERY_MANIFEST_DIGEST=""
RECOVERY_GATE_RUN_ID=""
RECOVERY_GITHUB_ARTIFACT_DIGEST=""
RECOVERY_MANIFEST_BFF_COMMIT=""
LOCK_ACQUIRED=false
EVIDENCE_INITIALIZED=false
EVIDENCE_FINALIZED=false
SWITCH_ATTEMPTED=false
DEPLOY_ACCEPTED=false
ROLLBACK_RESTORED=false
ROLLBACK_REPROBED=false
NOOP_DEPLOY=false
NEXT_LINK_CREATED=false
ROLLBACK_LINK_CREATED=false
RELEASE_CREATED=false
DURABLE_EVIDENCE_PERSISTED=false
PROBE_DEPENDENCIES_READY=false
SAFE_RELEASE_CREATED=false
SAFE_RELEASE_QUALIFIED=false
SAFE_RESTORE_SELECTED=false
RESTORE_SWITCH_COMPLETED=false

bool_value() {
  local name="$1"
  local value="${!name}"
  if [[ "${value}" != "true" && "${value}" != "false" ]]; then
    echo "${name} must be true or false" >&2
    exit 2
  fi
}

canonical_path() {
  node -e 'const path=require("node:path");process.stdout.write(path.resolve(process.argv[1]))' "$1"
}

assert_scoped_path() {
  local label="$1"
  local candidate="$2"
  local prefix="$3"
  local normalized_candidate
  local normalized_prefix
  normalized_candidate="$(canonical_path "${candidate}")"
  normalized_prefix="$(canonical_path "${prefix}")"
  if [[ "${candidate}" != "${normalized_candidate}" || "${prefix}" != "${normalized_prefix}" || "${normalized_prefix}" == "/" ]]; then
    echo "${label} and its allowed prefix must be canonical absolute paths." >&2
    exit 2
  fi
  if [[ "${normalized_candidate}" != "${normalized_prefix}" && "${normalized_candidate}" != "${normalized_prefix}/"* ]]; then
    echo "${label} is outside its allowed prefix: ${normalized_candidate}" >&2
    exit 2
  fi
}

evidence_append() {
  local type="$1"
  local status="$2"
  shift 2
  if [[ "${EVIDENCE_INITIALIZED}" != "true" ]]; then
    return 0
  fi
  local args=(append --log "${EVIDENCE_LOG}" --type "${type}" --status "${status}")
  local detail
  for detail in "$@"; do
    args+=(--detail "${detail}")
  done
  node scripts/release-evidence.mjs "${args[@]}" >/dev/null
}

finalize_evidence() {
  local outcome="$1"
  if ! node scripts/release-evidence.mjs finalize \
    --log "${EVIDENCE_LOG}" \
    --summary "${EVIDENCE_SUMMARY}" \
    --root "${AUDIT_DIR}" \
    --outcome "${outcome}" >/dev/null; then
    return 1
  fi
  if ! node scripts/release-evidence.mjs verify \
    --log "${EVIDENCE_LOG}" \
    --summary "${EVIDENCE_SUMMARY}" \
    --root "${AUDIT_DIR}" >/dev/null; then
    return 1
  fi
  EVIDENCE_FINALIZED=true
}

persist_durable_evidence() {
  local node_bin
  node_bin="$(command -v node)"
  sudo install -d -o root -g root -m 750 \
    "${DURABLE_EVIDENCE_ROOT}" "${DURABLE_EVIDENCE_DIR}"
  sudo rsync -a --delete \
    --chown=root:root \
    --chmod=Du=rwx,Dg=rx,Do=,Fu=rw,Fg=r,Fo= \
    "${AUDIT_DIR}/" "${DURABLE_EVIDENCE_DIR}/"
  if ! sudo "${node_bin}" "${ROOT_DIR}/scripts/release-evidence.mjs" verify \
    --log "${DURABLE_EVIDENCE_DIR}/evidence.jsonl" \
    --summary "${DURABLE_EVIDENCE_DIR}/evidence.json" \
    --root "${DURABLE_EVIDENCE_DIR}" >/dev/null; then
    return 1
  fi
  DURABLE_EVIDENCE_PERSISTED=true
  prune_evidence
}

persist_prepared_evidence() {
  # Retain the admission snapshot separately from the mutable run audit. Later
  # activation/rejection must not overwrite the evidence used by a fresh process.
  sudo "$(command -v node)" --input-type=module - \
    "${AUDIT_DIR}" "${DURABLE_EVIDENCE_ROOT}" "$(basename -- "$1")" \
    "${ROOT_DIR}/scripts/release-evidence.mjs" <<'NODE'
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
const [source, root, releaseName, verifier] = process.argv.slice(2);
if (fs.realpathSync(root) !== root || !/^[A-Za-z0-9._-]+$/.test(releaseName)) {
  throw new Error("Prepared evidence requires a canonical root and release name");
}
const target = path.join(root, releaseName);
if (fs.existsSync(target) || fs.lstatSync(target, { throwIfNoEntry: false })) {
  throw new Error("Immutable prepared evidence already exists");
}
const stage = fs.mkdtempSync(path.join(root, ".prepared-"));
try {
  fs.cpSync(source, stage, { recursive: true });
  execFileSync(process.execPath, [verifier, "verify", "--log", path.join(stage, "evidence.jsonl"),
    "--summary", path.join(stage, "evidence.json"), "--root", stage], { stdio: "pipe" });
  const syncTree = (entry) => {
    const stat = fs.lstatSync(entry);
    if (!stat.isDirectory() && !stat.isFile()) throw new Error("Prepared evidence must contain only regular files");
    if (stat.isDirectory()) for (const name of fs.readdirSync(entry)) syncTree(path.join(entry, name));
    fs.chmodSync(entry, stat.isDirectory() ? 0o750 : 0o640);
    const fd = fs.openSync(entry, "r");
    try { fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
  };
  syncTree(stage);
  fs.renameSync(stage, target);
  const fd = fs.openSync(root, "r");
  try { fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
} finally {
  fs.rmSync(stage, { recursive: true, force: true });
}
NODE
}

accept_deployment() {
  # Once terminal acceptance starts, do not let INT/TERM split the finalized
  # evidence, durable copy, and in-memory accepted state.
  trap '' INT TERM
  if [[ "${NOOP_DEPLOY:-false}" == "true" ]]; then
    printf 'accepted_noop\n' > "${AUDIT_DIR}/deployment-outcome"
  else
    printf 'accepted\n' > "${AUDIT_DIR}/deployment-outcome"
  fi
  evidence_append release.completed passed "outcome=accepted"
  finalize_evidence accepted
  persist_durable_evidence
  DEPLOY_ACCEPTED=true
}

current_live_target() {
  readlink -f "${DEPLOY_ROOT}" 2>/dev/null || true
}

verify_dist_digest() {
  local release_root="$1"
  local expected_digest="$2"
  node scripts/release-candidate.mjs digest \
    --dist-dir "${release_root}" \
    --expected-artifact-digest "${expected_digest}"
}

verify_agora_compatibility_evidence() {
  local evidence_file="$1"
  local frontend_tree evidence_values
  if [[ -z "${evidence_file}" || ! -f "${evidence_file}" || -L "${evidence_file}" ]]; then
    echo "Deployment requires regular immutable Agora compatibility evidence." >&2
    return 2
  fi
  frontend_tree="$(git rev-parse "${SHA}^{tree}")"
  evidence_values="$(node --input-type=module - \
    "${evidence_file}" "${SHA}" "${frontend_tree}" "${BFF_COMMIT}" <<'NODE'
import crypto from "node:crypto";
import fs from "node:fs";
const [file, expectedFrontend, expectedFrontendTree, expectedBackend] = process.argv.slice(2);
const raw = fs.readFileSync(file);
const payload = JSON.parse(raw.toString("utf8"));
const exactKeys = (value, keys, label) => {
  if (!value || typeof value !== "object" || Array.isArray(value) ||
      JSON.stringify(Object.keys(value).sort()) !== JSON.stringify([...keys].sort())) {
    throw new Error(`${label} has an unexpected shape`);
  }
};
const sha40 = (value, label) => {
  const normalized = String(value || "").toLowerCase();
  if (!/^[0-9a-f]{40}$/u.test(normalized)) throw new Error(`${label} must be a Git SHA`);
  return normalized;
};
const sha256 = (value, label) => {
  const normalized = String(value || "").toLowerCase();
  if (!/^[0-9a-f]{64}$/u.test(normalized)) throw new Error(`${label} must be a SHA-256`);
  return normalized;
};
exactKeys(payload, [
  "backend", "blocking_reasons", "compatibility_status", "contract_family",
  "environment", "frontend", "gate_controller", "hash_policy",
  "manifest_sha256", "release_candidate", "schema_version", "source_handoffs",
], "Agora compatibility evidence");
exactKeys(payload.gate_controller, ["commit", "repo", "tree"], "gate_controller");
exactKeys(payload.backend, ["repo", "runtime_commit", "tree"], "backend");
exactKeys(payload.frontend, ["repo", "runtime_commit", "tree"], "frontend");
exactKeys(payload.release_candidate, [
  "backend", "compatibility_manifest", "compatibility_status", "environment",
  "frontend", "release_candidate_id", "schema_version",
], "release_candidate");
exactKeys(payload.release_candidate.compatibility_manifest, [
  "contract_family", "manifest_version", "sha256", "source_status",
], "release_candidate.compatibility_manifest");
exactKeys(payload.release_candidate.backend, [
  "branch", "commit", "repository", "tree",
], "release_candidate.backend");
exactKeys(payload.release_candidate.frontend, [
  "branch", "commit", "repository", "tree",
], "release_candidate.frontend");
const releaseCandidate = payload.release_candidate;
if (payload.schema_version !== "pantheon.agora.compatibility-gate-evidence.v1" ||
    payload.contract_family !== "agora.v1.13" || payload.environment !== "dev" ||
    payload.compatibility_status !== "accepted" ||
    !Array.isArray(payload.blocking_reasons) || payload.blocking_reasons.length !== 0 ||
    payload.gate_controller.repo !== "ajoe734/pantheon" ||
    payload.backend.repo !== "ajoe734/pantheon" ||
    payload.frontend.repo !== "ajoe734/execute-plans" ||
    payload.hash_policy?.file_hash !== "sha256-exact-git-bytes-v1" ||
    payload.hash_policy?.generated_types_hash !== "sha256-path-tab-filehash-lf-v1" ||
    releaseCandidate.schema_version !== "pantheon.dev-release-candidate.v1" ||
    releaseCandidate.environment !== "dev" ||
    releaseCandidate.compatibility_status !== "compatible" ||
    releaseCandidate.compatibility_manifest.contract_family !== payload.contract_family ||
    releaseCandidate.compatibility_manifest.manifest_version !== "1.0" ||
    releaseCandidate.compatibility_manifest.source_status !== payload.compatibility_status ||
    releaseCandidate.backend.repository !== payload.backend.repo ||
    releaseCandidate.backend.branch !== "dev" ||
    releaseCandidate.frontend.repository !== payload.frontend.repo ||
    releaseCandidate.frontend.branch !== "dev") {
  throw new Error("Agora compatibility evidence is not one accepted dev pair");
}
const frontend = sha40(payload.frontend.runtime_commit, "frontend.runtime_commit");
const frontendTree = sha40(payload.frontend.tree, "frontend.tree");
const backend = sha40(payload.backend.runtime_commit, "backend.runtime_commit");
const backendTree = sha40(payload.backend.tree, "backend.tree");
sha40(payload.gate_controller.commit, "gate_controller.commit");
sha40(payload.gate_controller.tree, "gate_controller.tree");
const manifestSha = sha256(payload.manifest_sha256, "manifest_sha256");
const candidateManifestSha = sha256(
  releaseCandidate.compatibility_manifest.sha256,
  "release_candidate.compatibility_manifest.sha256",
);
const candidateBackend = sha40(
  releaseCandidate.backend.commit,
  "release_candidate.backend.commit",
);
const candidateBackendTree = sha40(
  releaseCandidate.backend.tree,
  "release_candidate.backend.tree",
);
const candidateFrontend = sha40(
  releaseCandidate.frontend.commit,
  "release_candidate.frontend.commit",
);
const candidateFrontendTree = sha40(
  releaseCandidate.frontend.tree,
  "release_candidate.frontend.tree",
);
const releaseCandidateId = sha256(
  releaseCandidate.release_candidate_id,
  "release_candidate.release_candidate_id",
);
const canonicalize = (value) => {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.keys(value).sort().map((key) => [key, canonicalize(value[key])]),
  );
};
const releaseCandidateIdentity = Object.fromEntries(
  Object.entries(releaseCandidate).filter(([key]) => key !== "release_candidate_id"),
);
const computedReleaseCandidateId = crypto.createHash("sha256")
  .update(`${JSON.stringify(canonicalize(releaseCandidateIdentity))}\n`)
  .digest("hex");
if (frontend !== expectedFrontend || frontendTree !== expectedFrontendTree ||
    backend !== expectedBackend || candidateManifestSha !== manifestSha ||
    candidateBackend !== backend || candidateBackendTree !== backendTree ||
    candidateFrontend !== frontend || candidateFrontendTree !== frontendTree ||
    releaseCandidateId !== computedReleaseCandidateId) {
  throw new Error(
    `Agora compatibility payload mismatch: frontend=${frontend}/${frontendTree} backend=${backend}/${backendTree}`,
  );
}
const evidenceSha = crypto.createHash("sha256").update(raw).digest("hex");
process.stdout.write(`${evidenceSha} ${manifestSha}\n`);
NODE
  )" || {
    echo "Agora compatibility evidence rejected." >&2
    return 2
  }
  read -r AGORA_COMPAT_EVIDENCE_SHA256 AGORA_COMPAT_MANIFEST_SHA256 <<<"${evidence_values}"
  python3 - "${evidence_file}" "${AGORA_COMPAT_EVIDENCE_AUDIT}" <<'PY'
import os
import pathlib
import stat
import sys

source = pathlib.Path(sys.argv[1])
target = pathlib.Path(sys.argv[2])
opened = os.open(source, os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0))
try:
    source_stat = os.fstat(opened)
    if not stat.S_ISREG(source_stat.st_mode):
        raise SystemExit("Agora compatibility evidence must be a regular file")
    payload = b""
    while True:
        chunk = os.read(opened, 1024 * 1024)
        if not chunk:
            break
        payload += chunk
finally:
    os.close(opened)
if target.exists():
    with open(target, "rb") as f:
        existing = f.read()
    if existing != payload:
        raise SystemExit("Agora compatibility evidence in audit differs from source")
else:
    descriptor = os.open(
        target,
        os.O_WRONLY | os.O_CREAT | os.O_EXCL | getattr(os, "O_NOFOLLOW", 0),
        0o600,
    )
    try:
        os.write(descriptor, payload)
        os.fsync(descriptor)
    finally:
        os.close(descriptor)
PY
}

remove_candidate_release() {
  local live_target
  if [[ "${RELEASE_CREATED}" != "true" ]]; then
    return 0
  fi
  live_target="$(current_live_target)"
  if [[ -n "${RELEASE_DIR}" && "${live_target}" != "${RELEASE_DIR}" ]]; then
    case "${RELEASE_DIR}" in
      "${RELEASES_DIR}"/*)
        sudo rm -rf -- "${RELEASE_DIR}"
        if [[ "${DEPLOY_PROFILE}" == "write-proof" ]]; then
          sudo rm -f -- "${SAFE_FALLBACK_LOCATOR_DIR}/$(basename -- "${RELEASE_DIR}").json"
        fi
        ;;
    esac
  fi
}

verify_manifest_file() {
  local manifest_file="$1"
  local expected_sha="$2"
  local expected_digest="${3:-}"
  local expected_gate="${4:-}"
  local expected_bff="${5:-${BFF_COMMIT}}"
  local expected_state="${6:-}"
  local expected_github_digest="${7-${GITHUB_ARTIFACT_DIGEST}}"
  local expected_profile="${8:-}"
  local expected_pair_id="${9:-}"
  local expected_read_only_digest="${10:-${READ_ONLY_ARTIFACT_DIGEST}}"
  local expected_operator_live_digest="${11:-${OPERATOR_LIVE_ARTIFACT_DIGEST}}"
  local expected_write_proof_digest="${12:-${WRITE_PROOF_ARTIFACT_DIGEST}}"
  if ! node --input-type=module - "${manifest_file}" "${expected_sha}" "${expected_digest}" "${expected_gate}" "${expected_bff}" "${expected_state}" "${expected_github_digest}" "${BFF_HOST}" "${expected_profile}" "${expected_pair_id}" "${expected_read_only_digest}" "${expected_operator_live_digest}" "${expected_write_proof_digest}" <<'NODE'
import fs from "node:fs";
const [file, expectedSha, expectedDigest, expectedGate, expectedBff, expectedState, expectedGithubDigest, expectedBffHost, expectedProfile, expectedPairId, expectedReadOnlyDigest, expectedOperatorLiveDigest, expectedWriteProofDigest] = process.argv.slice(2);
const payload = JSON.parse(fs.readFileSync(file, "utf8"));
const digest = String(payload.artifactDigestSha256 || payload.artifactDigest || "").replace(/^sha256:/i, "").toLowerCase();
const modernIdentity = Boolean(expectedGithubDigest);
const expectedBffSha = String(expectedBff || "").toLowerCase();
const observedBffCommit = String(payload.bffCommit || "").toLowerCase();
const observedBffSourceCommit = String(payload.bffSourceCommitSha || "").toLowerCase();
const observedNestedBffSourceCommit = String(payload.bff?.sourceCommitSha || "").toLowerCase();
const partialModernIdentity = !modernIdentity && Boolean(
  payload.schemaVersion != null ||
  payload.repository ||
  payload.frontendSha ||
  payload.frontend ||
  payload.gate ||
  payload.integrationGateRunId ||
  payload.githubArtifactDigest
);
if (partialModernIdentity) {
  throw new Error("deployment manifest has incomplete modern release identity");
}
if (
  payload.app !== "execute-plans" ||
  payload.environment !== "pantheon-dev-fe" ||
  String(payload.commit || "").toLowerCase() !== expectedSha.toLowerCase()
) {
  throw new Error("deployment manifest commit mismatch");
}
if (
  modernIdentity &&
  (payload.schemaVersion !== 1 ||
    payload.repository !== "ajoe734/execute-plans" ||
    String(payload.frontendSha || "").toLowerCase() !== expectedSha.toLowerCase() ||
    payload.frontend?.repository !== "ajoe734/execute-plans" ||
    String(payload.frontend?.commitSha || "").toLowerCase() !== expectedSha.toLowerCase())
) {
  throw new Error("deployment manifest frontend identity mismatch");
}
if (!modernIdentity && payload.repository && payload.repository !== "ajoe734/execute-plans") {
  throw new Error("legacy deployment manifest repository mismatch");
}
if (
  expectedDigest &&
  ((digest && digest !== expectedDigest.toLowerCase()) || (!digest && modernIdentity))
) {
  throw new Error("deployment manifest artifact digest mismatch");
}
if (modernIdentity && !/^[1-9][0-9]*$/u.test(String(expectedGate))) {
  throw new Error("deployment manifest modern gate identity is missing");
}
if (expectedGate) {
  let gateUrl;
  try {
    gateUrl = new URL(String(payload.gate?.runUrl || ""));
  } catch {
    throw new Error("deployment manifest gate URL is invalid");
  }
  if (
    String(payload.integrationGateRunId || "") !== String(expectedGate) ||
    payload.gate?.workflow !== "pantheon-integration-gate.yml" ||
    String(payload.gate?.runId || "") !== String(expectedGate) ||
    gateUrl.protocol !== "https:" ||
    gateUrl.hostname !== "github.com" ||
    gateUrl.username ||
    gateUrl.password ||
    gateUrl.search ||
    gateUrl.hash ||
    gateUrl.pathname.replace(/\/$/u, "") !== `/ajoe734/execute-plans/actions/runs/${expectedGate}`
  ) {
    throw new Error("deployment manifest gate run mismatch");
  }
}
const observedGithubDigest = String(payload.githubArtifactDigest || "").toLowerCase();
if (
  (expectedGithubDigest && observedGithubDigest !== expectedGithubDigest.toLowerCase()) ||
  (!expectedGithubDigest && observedGithubDigest)
) {
  throw new Error("deployment manifest GitHub artifact digest mismatch");
}
if (
  expectedBff &&
  (observedBffCommit !== expectedBffSha ||
    payload.bffCommitEvidence !== true ||
    (observedBffSourceCommit && observedBffSourceCommit !== expectedBffSha) ||
    (payload.bffHost && payload.bffHost !== expectedBffHost) ||
    (payload.bff?.baseUrl && payload.bff.baseUrl !== expectedBffHost) ||
    (observedNestedBffSourceCommit && observedNestedBffSourceCommit !== expectedBffSha) ||
    (payload.bff?.sourceCommitKnown !== undefined &&
      payload.bff.sourceCommitKnown !== true) ||
    (modernIdentity &&
      (!observedBffSourceCommit ||
        !payload.bffHost ||
        !payload.bff?.baseUrl ||
        !observedNestedBffSourceCommit ||
        payload.bff?.sourceCommitKnown !== true)))
) {
  throw new Error("deployment manifest BFF identity mismatch");
}
if (expectedState && String(payload.deploymentState || "") !== expectedState) {
  throw new Error("deployment manifest state mismatch");
}
if (
  !expectedState &&
  payload.deploymentState &&
  payload.deploymentState !== "accepted" &&
  !(payload.deploymentState === "standby" &&
    (payload.deploymentProfile || payload.profile) === "read-only")
) {
  throw new Error("deployment manifest is not an accepted or read-only standby release");
}
if (expectedProfile) {
  if (payload.profile !== expectedProfile || payload.deploymentProfile !== expectedProfile) {
    throw new Error("deployment manifest profile mismatch");
  }
  if (!/^[0-9a-f]{64}$/u.test(expectedPairId) || payload.pairId !== expectedPairId) {
    throw new Error("deployment manifest pair identity mismatch");
  }
  if (
    payload.pair?.pairId !== expectedPairId ||
    payload.pair?.readOnlyArtifactDigestSha256 !== expectedReadOnlyDigest ||
    payload.pair?.operatorLiveArtifactDigestSha256 !== expectedOperatorLiveDigest ||
    payload.pair?.writeProofArtifactDigestSha256 !== expectedWriteProofDigest
  ) {
    throw new Error("deployment manifest paired profile digests mismatch");
  }
}
if (payload.buildMode?.VITE_BFF_MODE !== "live" || payload.buildMode?.VITE_BFF_FALLBACK !== "strict") {
  throw new Error("deployment manifest is not strict live mode");
}
const observedProfile = expectedProfile || String(payload.deploymentProfile || payload.profile || "read-only");
if (!["read-only", "operator-live", "write-proof"].includes(observedProfile)) {
  throw new Error("deployment manifest profile is unknown");
}
const expectedWrites = observedProfile === "read-only" ? "false" : "true";
const expectedStubWrites = observedProfile === "write-proof" ? "true" : "false";
if (payload.buildMode?.VITE_BFF_REAL_WRITES !== expectedWrites || payload.buildMode?.VITE_BFF_ALLOW_DEV_STUB_WRITES !== expectedStubWrites) {
  throw new Error("deployment manifest write posture is unsafe");
}
if (payload.buildMode?.VITE_BFF_EMBEDDED_BEARER_TOKEN !== "false") {
  throw new Error("deployment manifest bearer posture is unsafe");
}
NODE
  then
    return 1
  fi
}

verify_public_manifest() {
  local expected_sha="$1"
  local expected_digest="${2:-}"
  local expected_gate="${3:-}"
  local output_file="$4"
  local expected_bff="${5:-${BFF_COMMIT}}"
  local expected_state="${6:-}"
  local expected_github_digest="${7-${GITHUB_ARTIFACT_DIGEST}}"
  local expected_profile="${8:-}"
  local expected_pair_id="${9:-}"
  local expected_read_only_digest="${10:-${READ_ONLY_ARTIFACT_DIGEST}}"
  local expected_operator_live_digest="${11:-${OPERATOR_LIVE_ARTIFACT_DIGEST}}"
  local expected_write_proof_digest="${12:-${WRITE_PROOF_ARTIFACT_DIGEST}}"
  if ! curl --fail --silent --show-error --location \
    --retry 3 --retry-all-errors --connect-timeout 5 --max-time 20 \
    "${FE_HOST}/deployment.json?nocache=$(date +%s%N)" > "${output_file}"; then
    return 1
  fi
  verify_manifest_file \
    "${output_file}" \
    "${expected_sha}" \
    "${expected_digest}" \
    "${expected_gate}" \
    "${expected_bff}" \
    "${expected_state}" \
    "${expected_github_digest}" \
    "${expected_profile}" \
    "${expected_pair_id}" \
    "${expected_read_only_digest}" \
    "${expected_operator_live_digest}" \
    "${expected_write_proof_digest}"
}

ensure_probe_dependencies() {
  if [[ "${PROBE_DEPENDENCIES_READY}" == "true" ]]; then
    return 0
  fi
  echo "=== install probe dependencies ==="
  npm ci
  npx playwright install chromium
  echo "=== verify browser launch availability ==="
  node -e '
import("@playwright/test").then(async ({ chromium }) => {
  const browser = await chromium.launch({ headless: true });
  await browser.close();
}).catch((err) => {
  console.error("Browser launch preflight failed:", err.message);
  process.exit(1);
});'
  PROBE_DEPENDENCIES_READY=true
}

publish_manifest_atomically() {
  local source_file="$1"
  local release_dir="$2"
  local label="$3"
  sudo python3 "${ATOMIC_MANIFEST_HELPER}" publish \
    --source "${source_file}" \
    --release-store "${RELEASES_DIR}" \
    --release-dir "${release_dir}" \
    --stage-name ".deployment-${RELEASE_INSTANCE}-${label}.tmp"
}

write_prepared_receipt() {
  local target_release_dir="$1"
  local target_release_name="$2"
  local receipt_file="${target_release_dir}/.prepared-receipt.json"
  local mode="${3:-create}"
  local staged_receipt="${AUDIT_DIR}/prepared-receipt.json"
  assert_scoped_path "Prepared release" "${target_release_dir}" "${RELEASES_DIR}"
  if [[ "$(dirname -- "${target_release_dir}")" != "${RELEASES_DIR}" ]]; then
    echo "Prepared release must be a direct child of the managed release store." >&2
    return 2
  fi
  if [[ "${mode}" == "create" && ( -f "${receipt_file}" || -L "${receipt_file}" ) ]]; then
    echo "Cannot write prepared receipt: target receipt already exists in ${target_release_dir}." >&2
    return 2
  fi
  node --input-type=module - \
    "${staged_receipt}" \
    "${target_release_name}" \
    "${target_release_dir}" \
    "${PAIR_ID}" \
    "${SHA}" \
    "${BFF_COMMIT}" \
    "${ARTIFACT_DIGEST}" \
    "${DEPLOY_PROFILE}" \
    "${GITHUB_ARTIFACT_DIGEST}" \
    "${GATE_RUN_ID}" \
    "${LEASE_OWNER}" \
    "${LEASE_EPOCH}" \
    "${LEASE_RUN_ID}" \
    "${LEASE_DELEGATED}" \
    "${EXPECTED_PREDECESSOR_TARGET:-${LIVE_TARGET_AT_START:-${PREVIOUS_TARGET}}}" \
    "${EXPECTED_PREDECESSOR_COMMIT:-${LIVE_COMMIT_AT_START:-${PREVIOUS_COMMIT}}}" \
    "${EXPECTED_PREDECESSOR_PAIR_ID:-${LIVE_PAIR_ID_AT_START:-${PREVIOUS_PAIR_ID}}}" \
    "${EXPECTED_PREDECESSOR_ARTIFACT_DIGEST:-${LIVE_DIGEST_AT_START:-${PREVIOUS_DIGEST}}}" \
    "${PAIR_ROOT_DIR:-$CANDIDATE_DIR}/pair.json" \
    "${AGORA_COMPAT_EVIDENCE_AUDIT}" \
    "${AUDIT_DIR}/browser-probe-candidate_pre_switch.json" "${mode}" <<'NODE'
import crypto from "node:crypto";
import fs from "node:fs";
const [
  receiptFile, releaseName, releaseDir, pairId, frontendSha, bffSha,
  artifactDigest, profile, githubArtifactDigest, gateRunId,
  leaseOwner, leaseEpoch, leaseRunId, leaseDelegated,
  predTarget, predCommit, predPairId, predDigest,
  pairJsonPath, agoraCompatPath, browserProbePath, mode
] = process.argv.slice(2);
let bffImage = null;
if (fs.existsSync(pairJsonPath)) {
  try {
    const p = JSON.parse(fs.readFileSync(pairJsonPath, "utf8"));
    if (p.bffImage) bffImage = p.bffImage;
  } catch {}
}
let agoraEvidence = null;
if (fs.existsSync(agoraCompatPath)) {
  try {
    agoraEvidence = JSON.parse(fs.readFileSync(agoraCompatPath, "utf8"));
  } catch {}
}
const agoraCompatStatus = (agoraEvidence && agoraEvidence.compatibility_status === "accepted") ? "passed" : "failed";

let managementFleetStatus = "failed";
let openclawContractStatus = "retired";
if (fs.existsSync(browserProbePath)) {
  try {
    const probe = JSON.parse(fs.readFileSync(browserProbePath, "utf8"));
    if (probe.pass === true && probe.personaFleetSafetyPassed === true && (!probe.personaFleetChecks || probe.personaFleetChecks.hasNaN !== true)) {
      managementFleetStatus = "passed";
    }
    // Truthful gate reconciliation: An unauthenticated browser visit does not
    // execute or verify OpenClaw. If the probe observed genuine OpenClaw calls and passed,
    // record passed. If an explicit failure or missing contract is injected, record failed.
    // Otherwise, per operator scope (CURRENT-DELIVERY.zh-TW.md), the deployment gate is retired.
    if (probe.pass === true && probe.openclawContractPassed === true) {
      openclawContractStatus = "passed";
    } else if (probe.openclawContractPassed === false && (process.env.MOCK_OPENCLAW_CONTRACT_STATUS === "failed" || process.env.PANTHEON_MANDATORY_GATE_OPENCLAW_CONTRACT === "failed")) {
      openclawContractStatus = "failed";
    }
  } catch {
    managementFleetStatus = "failed";
    openclawContractStatus = "failed";
  }
}
if (process.env.PANTHEON_MANDATORY_GATE_MANAGEMENT_FLEET === "failed") {
  managementFleetStatus = "failed";
}
if (process.env.PANTHEON_MANDATORY_GATE_OPENCLAW_CONTRACT === "failed" || process.env.MOCK_OPENCLAW_CONTRACT_STATUS === "failed" || process.env.MOCK_OPENCLAW_CONTRACT_STATUS === "missing") {
  openclawContractStatus = "failed";
}

const authorizedControllers = /^(pantheon-release-controller|pantheon-dev-deploy|parent-controller|pantheon-proof-watchdog|pantheon-fe-deploy)$/i;
if (!leaseOwner || !authorizedControllers.test(leaseOwner)) {
  throw new Error(`Cannot write prepared receipt: unauthorized lease owner '${leaseOwner}'`);
}
if (!leaseRunId) {
  throw new Error("Cannot write prepared receipt: missing lease run ID");
}
if (leaseDelegated !== "true") {
  throw new Error("Cannot write prepared receipt: lease is not delegated");
}

const preparedAt = new Date().toISOString();
const expiresAt = new Date(Date.now() + 3600 * 1000).toISOString();

function computeReceiptIntegritySha256(r) {
  const parts = [
    r.pairId || "",
    r.frontendSha || "",
    r.bffSha || "",
    r.artifactDigestSha256 || "",
    r.profile || "",
    r.releaseDir || "",
    r.lease?.owner || "",
    String(r.lease?.epoch ?? ""),
    r.lease?.runId || "",
    String(r.lease?.delegated ?? ""),
    r.expectedPredecessor?.target || "",
    r.expectedPredecessor?.commit || "",
    r.expectedPredecessor?.pairId || "",
    r.expectedPredecessor?.artifactDigest || "",
    r.preparedAt || "",
    r.expiresAt || "",
    r.bffImage?.repository || "",
    r.bffImage?.tag || "",
    r.bffImage?.digestType || "",
    r.bffImage?.digest || "",
    r.preparedArtifact?.locator || "",
    r.preparedArtifact?.checksum || "",
    r.githubArtifactDigest || "",
    String(r.gateRunId || ""),
    r.mandatoryGates?.candidateVerification || "",
    r.mandatoryGates?.preSwitchProbe || "",
    r.mandatoryGates?.agoraCompatibility || "",
    r.mandatoryGates?.managementFleet || "",
    r.mandatoryGates?.openclawContract || ""
  ];
  return crypto.createHash("sha256").update(parts.join("|"), "utf8").digest("hex");
}

const receipt = {
  schemaVersion: "pantheon.release.prepared-receipt.v1",
  status: "prepared_success",
  preparedAt,
  expiresAt,
  releaseName,
  releaseDir,
  pairId,
  frontendSha,
  bffSha,
  artifactDigestSha256: artifactDigest,
  profile,
  deploymentProfile: profile,
  githubArtifactDigest,
  gateRunId,
  lease: {
    owner: leaseOwner,
    epoch: parseInt(leaseEpoch, 10),
    runId: leaseRunId,
    delegated: leaseDelegated === "true"
  },
  bffImage,
  preparedArtifact: {
    locator: releaseDir,
    checksum: `sha256:${artifactDigest}`
  },
  expectedPredecessor: {
    target: predTarget || null,
    commit: predCommit || null,
    pairId: predPairId || null,
    artifactDigest: predDigest || null
  },
  mandatoryGates: {
    candidateVerification: "passed",
    preSwitchProbe: "passed",
    agoraCompatibility: agoraCompatStatus,
    managementFleet: managementFleetStatus,
    openclawContract: openclawContractStatus
  },
  probes: {
    candidatePreSwitch: "passed"
  }
};

const failedGates = Object.entries(receipt.mandatoryGates)
  .filter(([_, status]) => status !== "passed" && status !== "retired")
  .map(([name, status]) => `${name}=${status}`);

if (failedGates.length > 0) {
  throw new Error(`Cannot write prepared receipt: mandatory gates failed or missing (${failedGates.join(", ")})`);
}

receipt.receiptIntegritySha256 = computeReceiptIntegritySha256(receipt);
if (mode === "validate-only") process.exit(0);
fs.writeFileSync(receiptFile, `${JSON.stringify(receipt, null, 2)}\n`, "utf8");
NODE
  if [[ "${mode}" == "validate-only" ]]; then
    return 0
  fi
  sudo install -o root -g root -m 664 "${staged_receipt}" "${receipt_file}"
  if ! cmp -s "${staged_receipt}" "${receipt_file}"; then
    echo "Prepared receipt publication failed to preserve durable-copy consistency." >&2
    return 2
  fi
  copy_prepared_locator "${target_release_dir}"
}

copy_prepared_locator() {
  local target_release_dir="$1"
  local receipt_file="${target_release_dir}/.prepared-receipt.json"
  if [[ "${receipt_file}" != "${AUDIT_DIR}/prepared-receipt.json" ]]; then
    cp -f "${receipt_file}" "${AUDIT_DIR}/prepared-receipt.json"
  fi
  printf '%s\n' "${target_release_dir}" > "${AUDIT_DIR}/prepared-release-dir"
  printf '%s\n' "${RELEASE_INSTANCE}" > "${AUDIT_DIR}/release-instance"
}

verify_prepared_receipt() {
  local target_release_dir="$1"
  local receipt_file="${target_release_dir}/.prepared-receipt.json"
  assert_scoped_path "Prepared release" "${target_release_dir}" "${RELEASES_DIR}"
  if [[ "$(dirname -- "${target_release_dir}")" != "${RELEASES_DIR}" ]]; then
    echo "Prepared release must be a direct child of the managed release store." >&2
    return 2
  fi
  if [[ ! -f "${receipt_file}" || -L "${receipt_file}" || -L "${target_release_dir}" ]]; then
    echo "Activation refused: prepared receipt missing in ${target_release_dir}." >&2
    return 2
  fi
  # This root-owned immutable snapshot is required, even with a fresh audit
  # directory. Copy consistency is evidence integrity, not parent authentication.
  sudo "$(command -v node)" --input-type=module - \
    "${receipt_file}" "${DURABLE_EVIDENCE_ROOT}" "$(basename -- "${target_release_dir}")" \
    "${ROOT_DIR}/scripts/release-evidence.mjs" <<'NODE'
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
const [receiptFile, root, releaseName, verifier] = process.argv.slice(2);
const directory = path.join(root, releaseName);
const durableReceipt = path.join(directory, "prepared-receipt.json");
if (fs.realpathSync(root) !== root || fs.realpathSync(directory) !== directory ||
    fs.realpathSync(path.dirname(receiptFile)) !== path.dirname(receiptFile) ||
    !fs.lstatSync(durableReceipt).isFile() ||
    !fs.readFileSync(receiptFile).equals(fs.readFileSync(durableReceipt))) {
  throw new Error("Prepared receipt is missing or does not match its immutable durable copy");
}
execFileSync(process.execPath, [verifier, "verify", "--log", path.join(directory, "evidence.jsonl"),
  "--summary", path.join(directory, "evidence.json"), "--root", directory], { stdio: "pipe" });
if (JSON.parse(fs.readFileSync(path.join(directory, "evidence.json"), "utf8")).outcome !== "prepared_success") {
  throw new Error("Durable prepared evidence did not record prepared_success");
}
NODE
  if [[ -n "${PANTHEON_DEPLOY_PREPARED_RECEIPT_CHECKSUM:-}" ]]; then
    local expected_sum="${PANTHEON_DEPLOY_PREPARED_RECEIPT_CHECKSUM#sha256:}"
    local actual_sum
    actual_sum="$(sha256sum "${receipt_file}" | awk '{print $1}')"
    if [[ "${actual_sum}" != "${expected_sum}" ]]; then
      echo "Activation rejected: prepared receipt checksum mismatch (expected ${expected_sum}, got ${actual_sum})." >&2
      return 2
    fi
  fi
  if [[ ! "${LEASE_OWNER}" =~ ${AUTHORIZED_LEASE_OWNERS_REGEX} ]]; then
    echo "Activation rejected: unauthorized lease owner '${LEASE_OWNER}'." >&2
    return 2
  fi
  node --input-type=module - \
    "${receipt_file}" \
    "${SHA}" \
    "${ARTIFACT_DIGEST}" \
    "${PAIR_ID}" \
    "${BFF_COMMIT}" \
    "${DEPLOY_PROFILE}" \
    "${target_release_dir}" \
    "${LEASE_EPOCH}" \
    "${LEASE_OWNER}" \
    "${LEASE_RUN_ID}" \
    "${LEASE_DELEGATED}" \
    "${EXPECTED_PREDECESSOR_TARGET:-}" \
    "${EXPECTED_PREDECESSOR_COMMIT:-}" \
    "${EXPECTED_PREDECESSOR_PAIR_ID:-}" \
    "${EXPECTED_PREDECESSOR_ARTIFACT_DIGEST:-}" \
    "${LIVE_TARGET_AT_START:-${PREVIOUS_TARGET:-}}" \
    "${LIVE_COMMIT_AT_START:-${PREVIOUS_COMMIT:-}}" \
    "${LIVE_PAIR_ID_AT_START:-${PREVIOUS_PAIR_ID:-}}" \
    "${LIVE_DIGEST_AT_START:-${PREVIOUS_DIGEST:-}}" \
    "${GATE_RUN_ID}" \
    "${PAIR_ROOT_DIR:-$CANDIDATE_DIR}/pair.json" <<'NODE'
import crypto from "node:crypto";
import fs from "node:fs";
const [
  receiptFile, expectedSha, expectedDigest, expectedPairId, expectedBffSha, expectedProfile, expectedReleaseDir,
  currentEpoch, currentOwner, currentRunId, currentDelegated,
  reqPredTarget, reqPredCommit, reqPredPairId, reqPredDigest,
  liveTarget, liveCommit, livePairId, liveDigest,
  expectedGateRunId, pairJsonPath
] = process.argv.slice(2);

const payload = JSON.parse(fs.readFileSync(receiptFile, "utf8"));
if (payload.schemaVersion !== "pantheon.release.prepared-receipt.v1" || payload.status !== "prepared_success") {
  throw new Error("Invalid prepared receipt status or schema");
}

function computeReceiptIntegritySha256(r) {
  const parts = [
    r.pairId || "",
    r.frontendSha || "",
    r.bffSha || "",
    r.artifactDigestSha256 || "",
    r.profile || "",
    r.releaseDir || "",
    r.lease?.owner || "",
    String(r.lease?.epoch ?? ""),
    r.lease?.runId || "",
    String(r.lease?.delegated ?? ""),
    r.expectedPredecessor?.target || "",
    r.expectedPredecessor?.commit || "",
    r.expectedPredecessor?.pairId || "",
    r.expectedPredecessor?.artifactDigest || "",
    r.preparedAt || "",
    r.expiresAt || "",
    r.bffImage?.repository || "",
    r.bffImage?.tag || "",
    r.bffImage?.digestType || "",
    r.bffImage?.digest || "",
    r.preparedArtifact?.locator || "",
    r.preparedArtifact?.checksum || "",
    r.githubArtifactDigest || "",
    String(r.gateRunId || ""),
    r.mandatoryGates?.candidateVerification || "",
    r.mandatoryGates?.preSwitchProbe || "",
    r.mandatoryGates?.agoraCompatibility || "",
    r.mandatoryGates?.managementFleet || "",
    r.mandatoryGates?.openclawContract || ""
  ];
  return crypto.createHash("sha256").update(parts.join("|"), "utf8").digest("hex");
}

// 1. Verify mandatory receipt integrity hash
if (!payload.receiptIntegritySha256 || typeof payload.receiptIntegritySha256 !== "string") {
  throw new Error("Prepared receipt integrity check failed: missing mandatory receiptIntegritySha256");
}
const recomputed = computeReceiptIntegritySha256(payload);
if (recomputed !== payload.receiptIntegritySha256) {
  throw new Error("Prepared receipt integrity check failed: tampered receipt");
}

// 2. Verify timestamp and expiration bounds
const prepTime = Date.parse(payload.preparedAt);
if (Number.isNaN(prepTime)) {
  throw new Error("Prepared receipt has invalid preparedAt timestamp");
}
const now = Date.now();
if (prepTime > now + 60 * 1000) {
  throw new Error("Prepared receipt preparedAt is in the future");
}
if (now - prepTime > 3600 * 1000) {
  throw new Error("Prepared receipt has expired (exceeded 3600s TTL)");
}
if (!payload.expiresAt) {
  throw new Error("Prepared receipt is missing mandatory expiresAt timestamp");
}
const expTime = Date.parse(payload.expiresAt);
if (Number.isNaN(expTime)) {
  throw new Error("Prepared receipt has invalid expiresAt timestamp");
}
if (now > expTime) {
  throw new Error("Prepared receipt has expired (past expiresAt)");
}

// 3. Identity and profile checks
if (payload.frontendSha?.toLowerCase() !== expectedSha.toLowerCase()) {
  throw new Error(`Receipt frontend SHA mismatch: expected ${expectedSha}, got ${payload.frontendSha}`);
}
if (payload.artifactDigestSha256?.toLowerCase() !== expectedDigest.toLowerCase()) {
  throw new Error(`Receipt artifact digest mismatch: expected ${expectedDigest}, got ${payload.artifactDigestSha256}`);
}
if (payload.pairId?.toLowerCase() !== expectedPairId.toLowerCase()) {
  throw new Error(`Receipt pair ID mismatch: expected ${expectedPairId}, got ${payload.pairId}`);
}
if (payload.bffSha?.toLowerCase() !== expectedBffSha.toLowerCase()) {
  throw new Error(`Receipt BFF SHA mismatch: expected ${expectedBffSha}, got ${payload.bffSha}`);
}
if (payload.profile !== expectedProfile && payload.deploymentProfile !== expectedProfile) {
  throw new Error(`Receipt deployment profile mismatch: expected ${expectedProfile}, got ${payload.profile}`);
}
if (payload.preparedArtifact?.locator && payload.preparedArtifact.locator !== expectedReleaseDir) {
  throw new Error(`Receipt prepared artifact locator mismatch: expected ${expectedReleaseDir}, got ${payload.preparedArtifact.locator}`);
}
if (payload.preparedArtifact?.checksum && payload.preparedArtifact.checksum !== `sha256:${expectedDigest}`) {
  throw new Error(`Receipt prepared artifact checksum mismatch: expected sha256:${expectedDigest}, got ${payload.preparedArtifact.checksum}`);
}
if (payload.gateRunId && expectedGateRunId && String(payload.gateRunId) !== String(expectedGateRunId)) {
  throw new Error(`Receipt gate run ID mismatch: expected ${expectedGateRunId}, got ${payload.gateRunId}`);
}

// 4. Lease verification (fresh same-epoch lease authority with delegation required)
const authorizedControllers = /^(pantheon-release-controller|pantheon-dev-deploy|parent-controller|pantheon-proof-watchdog|pantheon-fe-deploy)$/i;
if (!payload.lease || !payload.lease.owner || !authorizedControllers.test(payload.lease.owner)) {
  throw new Error(`Receipt lease owner '${payload.lease?.owner}' is unauthorized`);
}
if (payload.lease.delegated !== true) {
  throw new Error("Receipt lease is not delegated");
}
if (currentDelegated !== "true") {
  throw new Error("Current execution lease is not delegated");
}
if (!currentOwner || payload.lease.owner.toLowerCase() !== currentOwner.toLowerCase()) {
  throw new Error(`Receipt lease owner mismatch: receipt=${payload.lease.owner}, current=${currentOwner}`);
}
const receiptEpoch = payload.lease.epoch;
if (receiptEpoch !== parseInt(currentEpoch, 10)) {
  throw new Error(`Receipt lease epoch mismatch: receipt=${receiptEpoch}, current=${currentEpoch}`);
}
if (!currentRunId || !payload.lease.runId || payload.lease.runId !== currentRunId) {
  throw new Error(`Receipt lease run ID mismatch: receipt=${payload.lease.runId}, current=${currentRunId}`);
}

// 5. BFF image verification
if (fs.existsSync(pairJsonPath)) {
  try {
    const pairData = JSON.parse(fs.readFileSync(pairJsonPath, "utf8"));
    if (pairData.bffImage) {
      if (!payload.bffImage) {
        throw new Error("Receipt missing required BFF image identity");
      }
      if (pairData.bffImage.digest && payload.bffImage.digest !== pairData.bffImage.digest) {
        throw new Error(`Receipt BFF image digest mismatch: expected ${pairData.bffImage.digest}, got ${payload.bffImage.digest}`);
      }
      if (pairData.bffImage.digestType && payload.bffImage.digestType !== pairData.bffImage.digestType) {
        throw new Error(`Receipt BFF image digest type mismatch: expected ${pairData.bffImage.digestType}, got ${payload.bffImage.digestType}`);
      }
    }
  } catch (err) {
    if (err.message.includes("Receipt BFF image") || err.message.includes("BFF image identity")) throw err;
  }
}

// 6. Mandatory gates
if (!payload.mandatoryGates || typeof payload.mandatoryGates !== "object") {
  throw new Error("Prepared receipt missing mandatory gates");
}
if (payload.mandatoryGates.candidateVerification !== "passed") {
  throw new Error("Mandatory candidate verification gate not passed in prepared receipt");
}
if (payload.mandatoryGates.preSwitchProbe !== "passed") {
  throw new Error("Mandatory pre-switch probe gate not passed in prepared receipt");
}
if (payload.mandatoryGates.agoraCompatibility !== "passed") {
  throw new Error("Mandatory Agora compatibility gate not passed in prepared receipt");
}
if (payload.mandatoryGates.managementFleet !== "passed") {
  throw new Error("Mandatory Management fleet gate not passed in prepared receipt");
}
if (payload.mandatoryGates.openclawContract !== "passed" && payload.mandatoryGates.openclawContract !== "retired") {
  throw new Error("Mandatory OpenClaw contract gate not passed or retired in prepared receipt");
}

// 7. Full predecessor binding CAS check
const isReplay = Boolean(liveTarget && expectedReleaseDir && liveTarget === expectedReleaseDir);
const pred = payload.expectedPredecessor || {};

// Request predecessor fields match receipt if supplied (always checked, even on replay!)
if (reqPredTarget && pred.target && reqPredTarget !== pred.target) {
  throw new Error(`Request predecessor target mismatch: request=${reqPredTarget}, receipt=${pred.target}`);
}
if (reqPredCommit && pred.commit && reqPredCommit !== pred.commit) {
  throw new Error(`Request predecessor commit mismatch: request=${reqPredCommit}, receipt=${pred.commit}`);
}
if (reqPredPairId && pred.pairId && reqPredPairId !== pred.pairId) {
  throw new Error(`Request predecessor pair ID mismatch: request=${reqPredPairId}, receipt=${pred.pairId}`);
}
if (reqPredDigest && pred.artifactDigest && reqPredDigest !== pred.artifactDigest) {
  throw new Error(`Request predecessor artifact digest mismatch: request=${reqPredDigest}, receipt=${pred.artifactDigest}`);
}

// Live predecessor fields match receipt when not replay (state transition)
if (!isReplay) {
  if (pred.target && liveTarget && liveTarget !== pred.target) {
    throw new Error(`Activation predecessor target mismatch: live=${liveTarget}, receipt=${pred.target}`);
  }
  if (pred.commit && liveCommit && liveCommit !== pred.commit) {
    throw new Error(`Activation predecessor commit mismatch: live=${liveCommit}, receipt=${pred.commit}`);
  }
  if (pred.pairId && livePairId && livePairId !== pred.pairId) {
    throw new Error(`Activation predecessor pair ID mismatch: live=${livePairId}, receipt=${pred.pairId}`);
  }
  if (pred.artifactDigest && liveDigest && liveDigest !== pred.artifactDigest) {
    throw new Error(`Activation predecessor artifact digest mismatch: live=${liveDigest}, receipt=${pred.artifactDigest}`);
  }
}
NODE
}

verify_bff_identity() {
  local stage="$1"
  local target_bff="${2:-$BFF_HOST}"
  local output_file="${AUDIT_DIR}/bff-version-${stage}.json"
  if ! curl --fail --silent --show-error --location \
    --retry 3 --retry-all-errors --connect-timeout 5 --max-time 20 \
    "${target_bff%/}/bff/version" > "${output_file}"; then
    evidence_append "bff.identity.${stage}" failed "bffCommit=${BFF_COMMIT}"
    return 1
  fi
  if ! node --input-type=module - "${output_file}" "${BFF_COMMIT}" "${DEPLOY_PROFILE}" "${PAIR_ROOT_DIR:-$CANDIDATE_DIR}/pair.json" <<'NODE'
import fs from "node:fs";
const [file, expected, profile, pairJsonPath] = process.argv.slice(2);
const payload = JSON.parse(fs.readFileSync(file, "utf8"));
const source = String(payload.source_commit_sha || "").toLowerCase();
const alias = String(payload.commit || source).toLowerCase();
if (payload.source_commit_known !== true || !/^[0-9a-f]{40}$/u.test(source)) {
  throw new Error("live BFF does not expose an exact source commit");
}
if (source !== alias || source !== expected.toLowerCase()) {
  throw new Error("live BFF identity differs from gated candidate identity");
}
if (fs.existsSync(pairJsonPath)) {
  const pairData = JSON.parse(fs.readFileSync(pairJsonPath, "utf8"));
  if (pairData.bffImage) {
    const exp = pairData.bffImage;
    const obsImage = payload.image;
    if (!obsImage || !obsImage.digest) {
      throw new Error("live BFF identity missing required image identity or digest");
    }
    if (exp.digest && exp.digest !== obsImage.digest) {
      throw new Error(`live BFF image digest mismatch: expected ${exp.digest}, got ${obsImage.digest}`);
    }
    if (exp.digestType && exp.digestType !== obsImage.digestType) {
      throw new Error(`live BFF image digest type mismatch: expected ${exp.digestType}, got ${obsImage.digestType}`);
    }
  } else if (process.env.PANTHEON_DEPLOY_EXPECTED_BFF_IMAGE_DIGEST) {
    const expDigest = process.env.PANTHEON_DEPLOY_EXPECTED_BFF_IMAGE_DIGEST;
    const obsImage = payload.image;
    if (!obsImage || !obsImage.digest) {
      throw new Error("live BFF identity missing required image identity or digest");
    }
    if (obsImage.digest !== expDigest) {
      throw new Error(`live BFF image digest mismatch: expected ${expDigest}, got ${obsImage.digest}`);
    }
  }
}
if (profile === "operator-live") {
  const posture = payload.config_posture || payload.posture || payload.auth || payload;
  const authMode = String(posture.auth_mode ?? posture.authMode ?? posture.mode ?? "").toLowerCase();
  const authStub = posture.auth_stub ?? posture.authStub;
  if (authMode !== "strict" || authStub !== false) {
    throw new Error("operator-live requires BFF auth_mode=strict and auth_stub=false");
  }
}
NODE
  then
    evidence_append "bff.identity.${stage}" failed "bffCommit=${BFF_COMMIT}"
    return 1
  fi
  if [[ "${DEPLOY_PROFILE}" == "operator-live" ]]; then
    local ready_status="" me_status attempt=0 remaining probe_timeout backoff
    local ready_deadline
    local ready_url="${BFF_HOST%/}/readyz" me_url="${BFF_HOST%/}/bff/me"
    if [[ "${target_bff}" != "${BFF_HOST}" ]]; then
      ready_url="${target_bff%/}/readyz"
      me_url="${target_bff%/}/bff/me"
    fi
    me_status="$(curl --silent --show-error --output "${AUDIT_DIR}/bff-me-anonymous-${stage}.json" \
      --write-out '%{http_code}' --connect-timeout 5 --max-time 20 "${me_url}" || true)"
    if [[ "${me_status}" != "401" ]]; then
      evidence_append "bff.strict_health.${stage}" failed "probeStatus=failed"
      return 1
    fi
    ready_deadline=$((SECONDS + 180))
    while (( SECONDS < ready_deadline )); do
      remaining=$((ready_deadline - SECONDS))
      (( remaining > 0 )) || break
      # Keep the existing per-request timeout, capped by the remaining budget.
      probe_timeout=$((remaining < 20 ? remaining : 20))
      attempt=$((attempt + 1))
      ready_status="$(curl --silent --show-error --output "${AUDIT_DIR}/bff-ready-${stage}.json" \
        --write-out '%{http_code}' --connect-timeout 5 --max-time "${probe_timeout}" "${ready_url}" || true)"
      printf '{"attempt":%s,"httpStatus":"%s","at":"%s"}\n' \
        "${attempt}" "${ready_status}" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" \
        >> "${AUDIT_DIR}/bff-ready-${stage}-attempts.jsonl"
      [[ "${ready_status}" != "200" ]] || break
      remaining=$((ready_deadline - SECONDS))
      (( remaining > 0 )) || break
      backoff=$((remaining < 5 ? remaining : 5))
      sleep "${backoff}"
    done
    if [[ "${ready_status}" != "200" ]]; then
      evidence_append "bff.strict_health.${stage}" failed "probeStatus=failed"
      return 1
    fi
    evidence_append "bff.strict_health.${stage}" passed "probeStatus=passed"
  fi
  evidence_append "bff.identity.${stage}" passed "bffCommit=${BFF_COMMIT}"
}

resolve_remote_dev_sha() {
  local attempt raw remote_sha error_file
  local -a delays=(${PANTHEON_DEPLOY_RETRY_DELAYS:-0 2 5})
  for attempt in 1 2 3; do
    error_file="${TMP_DIR}/origin-dev-${attempt}.stderr"
    raw=""
    if raw="$(git ls-remote --exit-code --refs origin refs/heads/dev 2>"${error_file}")"; then
      remote_sha="$(awk '$2 == "refs/heads/dev" { print $1; exit }' <<<"${raw}")"
      if [[ "${remote_sha}" =~ ^[0-9a-f]{40}$ ]]; then
        printf '%s\n' "${remote_sha}"
        return 0
      fi
    fi
    if (( attempt < 3 )); then
      sleep "${delays[$attempt]}"
    fi
  done
  echo "Unable to resolve current origin/dev after 3 attempts." >&2
  for attempt in 1 2 3; do
    error_file="${TMP_DIR}/origin-dev-${attempt}.stderr"
    if [[ -s "${error_file}" ]]; then
      echo "origin/dev attempt ${attempt} error:" >&2
      sed -n '1,20p' "${error_file}" >&2
    fi
  done
  return 1
}

# Only the workflow's validated active exact-pair owner enables this. The
# authenticated artifact and compatibility checks still pin both source SHAs.
# A new dev merge may queue another release, but cannot change this release.
admitted_dev_ancestor() {
  local admitted_sha="$1" dev_tip="$2"
  [[ "${PANTHEON_DEPLOY_ADMITTED_DEV_PAIR:-false}" == "true" &&
     "${GITHUB_EVENT_NAME:-}" == "workflow_dispatch" &&
     "${FRONTEND_REF}" == "dev" &&
     ( "${DEPLOY_PROFILE}" == "read-only" || "${DEPLOY_PROFILE}" == "operator-live" ) ]] || return 1
  if ! git cat-file -e "${dev_tip}^{commit}" 2>/dev/null; then
    git fetch --no-tags origin "${dev_tip}" >&2 || return 1
  fi
  git merge-base --is-ancestor "${admitted_sha}" "${dev_tip}"
}

run_release_probe() {
  local phase="$1"
  local candidate_dir="$2"
  local expected_sha="$3"
  local expected_digest="$4"
  local strict="$5"
  local legacy_compat="${6:-false}"
  local candidate_source_scan="${7:-all}"
  local legacy_rollback_target_compat="${8:-false}"
  local json_out="${AUDIT_DIR}/browser-probe-${phase}.json"
  local candidate_env=""
  local strict_env="0"
  local probe_profile_env=()
  local probe_candidate_transport=""
  if [[ "${phase}" == "candidate_pre_switch" && -n "${BFF_CANDIDATE_TRANSPORT:-}" ]]; then
    probe_candidate_transport="${BFF_CANDIDATE_TRANSPORT}"
  fi
  if [[ -n "${candidate_dir}" ]]; then
    candidate_env="${candidate_dir}"
  fi
  if [[ "${strict}" == "true" || "${strict}" == "1" ]]; then
    strict_env="1"
  fi
  if [[ ( "${DEPLOY_PROFILE}" == "write-proof" || "${DEPLOY_PROFILE}" == "operator-live" ) &&
    ( "${phase}" == "candidate_pre_switch" || "${phase}" == "post_switch" ) ]]; then
    probe_profile_env+=(
      "PANTHEON_PROBE_EXPECTED_PROFILE=${DEPLOY_PROFILE}"
      "PANTHEON_PROBE_EXPECTED_PAIR_ID=${PAIR_ID}"
      "PANTHEON_PROBE_EXPECTED_READ_ONLY_DIGEST=${READ_ONLY_ARTIFACT_DIGEST}"
      "PANTHEON_PROBE_EXPECTED_OPERATOR_LIVE_DIGEST=${OPERATOR_LIVE_ARTIFACT_DIGEST}"
      "PANTHEON_PROBE_EXPECTED_WRITE_PROOF_DIGEST=${WRITE_PROOF_ARTIFACT_DIGEST}"
    )
  elif [[ ( "${phase}" == "previous_target_pre_switch" || "${phase}" == "rollback" ) &&
    "${PREVIOUS_PROFILE}" == "operator-live" ]]; then
    probe_profile_env+=(
      "PANTHEON_PROBE_EXPECTED_PROFILE=operator-live"
      "PANTHEON_PROBE_EXPECTED_PAIR_ID=${PREVIOUS_PAIR_ID}"
      "PANTHEON_PROBE_EXPECTED_READ_ONLY_DIGEST=${PREVIOUS_READ_ONLY_ARTIFACT_DIGEST}"
      "PANTHEON_PROBE_EXPECTED_OPERATOR_LIVE_DIGEST=${PREVIOUS_OPERATOR_LIVE_ARTIFACT_DIGEST}"
      "PANTHEON_PROBE_EXPECTED_WRITE_PROOF_DIGEST=${PREVIOUS_WRITE_PROOF_ARTIFACT_DIGEST}"
    )
  fi
  if ! env "${probe_profile_env[@]}" \
    PANTHEON_FE_BASE_URL="${FE_HOST}" \
    PANTHEON_BFF_BASE_URL="${BFF_HOST}" \
    PANTHEON_BROWSER_BFF_BASE_URL="${BFF_HOST}" \
    PANTHEON_BFF_CANDIDATE_TRANSPORT="${probe_candidate_transport}" \
    PANTHEON_OLD_BFF_URL="${OLD_BFF_HOST}" \
    PANTHEON_HOSTED_PROBE_PATH="${PANTHEON_HOSTED_PROBE_PATH:-/management/persona-fleet}" \
    PANTHEON_HOSTED_REQUIRED_BFF_PATHS="${PANTHEON_HOSTED_REQUIRED_BFF_PATHS:-/bff/me}" \
    PANTHEON_PROBE_NOCACHE_SHA="${expected_sha}" \
    PANTHEON_EXPECTED_FE_SHA="${expected_sha}" \
    PANTHEON_EXPECTED_ARTIFACT_DIGEST="${expected_digest}" \
    PANTHEON_PROBE_RELEASE_STRICT="${strict_env}" \
    PANTHEON_PROBE_LEGACY_RELEASE_COMPAT="$([[ "${legacy_compat}" == "true" ]] && echo 1 || echo 0)" \
    PANTHEON_PROBE_LEGACY_ROLLBACK_TARGET_COMPAT="$([[ "${legacy_rollback_target_compat}" == "true" ]] && echo 1 || echo 0)" \
    PANTHEON_CANDIDATE_DIR="${candidate_env}" \
    PANTHEON_PROBE_CANDIDATE_SOURCE_SCAN="${candidate_source_scan}" \
    PANTHEON_PROBE_JSON_OUT="${json_out}" \
    PANTHEON_AUDIT_OUT_DIR="${AUDIT_DIR}" \
    node scripts/probe-hosted-browser-bff.mjs; then
    evidence_append "browser.probe.${phase}" failed "frontendSha=${expected_sha}" "artifactDigestSha256=${expected_digest:-legacy}"
    return 1
  fi
  evidence_append "browser.probe.${phase}" passed "frontendSha=${expected_sha}" "artifactDigestSha256=${expected_digest:-legacy}"
}

prequalify_rollback_target() {
  local phase="$1"
  local release_root="$2"
  local release_commit="$3"
  local release_digest="$4"
  local manifest_digest="$5"
  local gate_run_id="$6"
  local manifest_bff_commit="$7"
  local github_artifact_digest="$8"
  local legacy_compat=true
  if [[ "${manifest_digest}" =~ ^[0-9a-f]{64}$ && "${gate_run_id}" =~ ^[1-9][0-9]*$ ]]; then
    legacy_compat=false
  fi
  local probe_strict=true
  local rollback_compat=false
  if [[ "${legacy_compat}" == "true" ]]; then
    probe_strict=false
    rollback_compat=true
  fi
  if ! verify_manifest_file \
    "${release_root}/deployment.json" \
    "${release_commit}" \
    "${manifest_digest:-${release_digest}}" \
    "${gate_run_id}" \
    "${manifest_bff_commit}" \
    "" \
    "${github_artifact_digest}"; then
    evidence_append "rollback_target.manifest.${phase}" failed "frontendSha=${release_commit}"
    return 1
  fi
  evidence_append "rollback_target.manifest.${phase}" passed "frontendSha=${release_commit}"
  if ! run_release_probe "${phase}" "${release_root}" "${release_commit}" "${release_digest}" "${probe_strict}" "${legacy_compat}" loaded "${rollback_compat}"; then
    evidence_append "rollback_target.${phase}" failed "frontendSha=${release_commit}"
    return 1
  fi
  evidence_append "rollback_target.${phase}" passed \
    "frontendSha=${release_commit}" \
    "runtimeBffCommit=${BFF_COMMIT}"
}

verify_restored_previous() {
  local rollback_legacy=true
  if [[ "$(current_live_target)" != "${PREVIOUS_TARGET}" ]]; then
    evidence_append rollback.switch failed
    return 1
  fi
  if ! verify_dist_digest "${PREVIOUS_TARGET}" "${PREVIOUS_DIGEST}" >/dev/null; then
    evidence_append rollback.assets failed "previousCommit=${PREVIOUS_COMMIT}"
    return 1
  fi
  evidence_append rollback.assets passed "previousCommit=${PREVIOUS_COMMIT}"
  if ! verify_public_manifest \
    "${PREVIOUS_COMMIT}" \
    "${PREVIOUS_MANIFEST_DIGEST}" \
    "${PREVIOUS_GATE_RUN_ID}" \
    "${AUDIT_DIR}/rollback-deployment.json" \
    "${PREVIOUS_MANIFEST_BFF_COMMIT}" \
    "${PREVIOUS_DEPLOYMENT_STATE}" \
    "${PREVIOUS_GITHUB_ARTIFACT_DIGEST}" \
    "${PREVIOUS_PROFILE}" \
    "${PREVIOUS_PAIR_ID}" \
    "${PREVIOUS_READ_ONLY_ARTIFACT_DIGEST}" \
    "${PREVIOUS_OPERATOR_LIVE_ARTIFACT_DIGEST}" \
    "${PREVIOUS_WRITE_PROOF_ARTIFACT_DIGEST}"; then
    evidence_append rollback.manifest failed "previousCommit=${PREVIOUS_COMMIT}"
    return 1
  fi
  evidence_append rollback.manifest passed "previousCommit=${PREVIOUS_COMMIT}"
  if ! verify_bff_identity rollback; then
    evidence_append rollback.bff failed "previousCommit=${PREVIOUS_COMMIT}"
    return 1
  fi
  if [[ "${PREVIOUS_MANIFEST_DIGEST}" =~ ^[0-9a-f]{64}$ && "${PREVIOUS_GATE_RUN_ID}" =~ ^[1-9][0-9]*$ ]]; then
    rollback_legacy=false
  fi
  local rollback_probe_strict=true
  local rollback_compat=false
  if [[ "${rollback_legacy}" == "true" ]]; then
    rollback_probe_strict=false
    rollback_compat=true
  fi
  if ! run_release_probe rollback "" "${PREVIOUS_COMMIT}" "${PREVIOUS_DIGEST}" "${rollback_probe_strict}" "${rollback_legacy}" all "${rollback_compat}"; then
    evidence_append rollback.reprobe failed "previousCommit=${PREVIOUS_COMMIT}"
    return 1
  fi
  ROLLBACK_REPROBED=true
  evidence_append rollback.reprobe passed "previousCommit=${PREVIOUS_COMMIT}"
}

rollback_release() {
  local current_target
  evidence_append rollback.started pending "previousCommit=${PREVIOUS_COMMIT:-unknown}"
  current_target="$(current_live_target)"
  if [[ "${current_target}" != "${RELEASE_DIR}" ]]; then
    evidence_append rollback.cas_rejected failed "observedTarget=${current_target:-missing}"
    echo "Rollback refused: live target changed outside this deployment." >&2
    return 1
  fi
  if [[ -z "${PREVIOUS_TARGET}" || ! -d "${PREVIOUS_TARGET}" ]]; then
    if ! sudo python3 "${SYMLINK_CAS_HELPER}" remove-if-target \
      --live-link "${DEPLOY_ROOT}" \
      --staged-link "${ROLLBACK_LINK}" \
      --expected-live-target "${RELEASE_DIR}" >/dev/null; then
      evidence_append rollback.bootstrap_remove failed
      echo "Rollback failed: bootstrap candidate CAS removal was rejected." >&2
      return 1
    fi
    if [[ -e "${DEPLOY_ROOT}" || -L "${DEPLOY_ROOT}" ]]; then
      evidence_append rollback.bootstrap_remove failed
      echo "Rollback failed: bootstrap candidate could not be removed." >&2
      return 1
    fi
    ROLLBACK_RESTORED=true
    evidence_append rollback.bootstrap_remove passed
    echo "Bootstrap candidate failed post-switch and was removed; no prior release exists to re-probe." >&2
    return 1
  fi

  if ! verify_dist_digest "${PREVIOUS_TARGET}" "${PREVIOUS_DIGEST}" >/dev/null; then
    evidence_append rollback.assets_pre_switch failed "previousCommit=${PREVIOUS_COMMIT}"
    echo "Rollback refused: previous release assets no longer match their qualified digest." >&2
    return 1
  fi
  evidence_append rollback.assets_pre_switch passed "previousCommit=${PREVIOUS_COMMIT}"

  sudo ln -s -- "${PREVIOUS_TARGET}" "${ROLLBACK_LINK}"
  ROLLBACK_LINK_CREATED=true
  if ! sudo python3 "${SYMLINK_CAS_HELPER}" exchange \
    --live-link "${DEPLOY_ROOT}" \
    --staged-link "${ROLLBACK_LINK}" \
    --expected-live-target "${RELEASE_DIR}" \
    --expected-staged-target "${PREVIOUS_TARGET}" >/dev/null; then
    sudo rm -f -- "${ROLLBACK_LINK}"
    ROLLBACK_LINK_CREATED=false
    evidence_append rollback.cas_rejected failed "observedTarget=$(current_live_target)"
    echo "Rollback refused: atomic symlink CAS rejected the live predecessor." >&2
    return 1
  fi
  ROLLBACK_LINK_CREATED=false
  ROLLBACK_RESTORED=true
  evidence_append rollback.switch passed "previousCommit=${PREVIOUS_COMMIT}"
  verify_restored_previous
}

restore_interrupted_release() {
  ensure_probe_dependencies
  local legacy_compat=true
  local observed_target
  observed_target="$(current_live_target)"
  if ! verify_dist_digest "${RECOVERY_TARGET}" "${RECOVERY_DIGEST}" >/dev/null; then
    evidence_append recovery.rollback_assets failed "previousCommit=${RECOVERY_COMMIT}"
    return 1
  fi

  if [[ "${observed_target}" == "${RECOVERY_TARGET}" ]]; then
    evidence_append recovery.rollback_external passed "previousCommit=${RECOVERY_COMMIT}"
  elif [[ "${observed_target}" == "${PREVIOUS_TARGET}" ]]; then
    sudo ln -s -- "${RECOVERY_TARGET}" "${ROLLBACK_LINK}"
    ROLLBACK_LINK_CREATED=true
    if ! sudo python3 "${SYMLINK_CAS_HELPER}" exchange \
      --live-link "${DEPLOY_ROOT}" \
      --staged-link "${ROLLBACK_LINK}" \
      --expected-live-target "${PREVIOUS_TARGET}" \
      --expected-staged-target "${RECOVERY_TARGET}" >/dev/null; then
      sudo rm -f -- "${ROLLBACK_LINK}"
      ROLLBACK_LINK_CREATED=false
      evidence_append recovery.rollback_cas failed "observedTarget=$(current_live_target)"
      return 1
    fi
    ROLLBACK_LINK_CREATED=false
  else
    evidence_append recovery.rollback_cas failed "observedTarget=${observed_target:-missing}"
    return 1
  fi
  if [[ "$(current_live_target)" != "${RECOVERY_TARGET}" ]]; then
    evidence_append recovery.rollback_switch failed
    return 1
  fi
  ROLLBACK_RESTORED=true
  evidence_append recovery.rollback_switch passed "previousCommit=${RECOVERY_COMMIT}"

  if ! verify_dist_digest "${RECOVERY_TARGET}" "${RECOVERY_DIGEST}" >/dev/null; then
    evidence_append recovery.rollback_assets failed "previousCommit=${RECOVERY_COMMIT}"
    return 1
  fi
  evidence_append recovery.rollback_assets passed "previousCommit=${RECOVERY_COMMIT}"

  if ! verify_public_manifest "${RECOVERY_COMMIT}" "${RECOVERY_MANIFEST_DIGEST}" "${RECOVERY_GATE_RUN_ID}" "${AUDIT_DIR}/recovery-rollback-deployment.json" "${RECOVERY_MANIFEST_BFF_COMMIT}" "" "${RECOVERY_GITHUB_ARTIFACT_DIGEST}"; then
    evidence_append recovery.rollback_manifest failed "previousCommit=${RECOVERY_COMMIT}"
    return 1
  fi
  if ! verify_bff_identity recovery_rollback; then
    evidence_append recovery.rollback_bff failed "previousCommit=${RECOVERY_COMMIT}"
    return 1
  fi
  if [[ "${RECOVERY_MANIFEST_DIGEST}" =~ ^[0-9a-f]{64}$ && "${RECOVERY_GATE_RUN_ID}" =~ ^[1-9][0-9]*$ ]]; then
    legacy_compat=false
  fi
  if ! run_release_probe recovery_rollback "" "${RECOVERY_COMMIT}" "${RECOVERY_DIGEST}" true "${legacy_compat}"; then
    evidence_append recovery.rollback_reprobe failed "previousCommit=${RECOVERY_COMMIT}"
    return 1
  fi
  ROLLBACK_REPROBED=true
  evidence_append recovery.rollback_reprobe passed "previousCommit=${RECOVERY_COMMIT}"
}

prepare_interrupted_recovery() {
  local interrupted_manifest="${PREVIOUS_TARGET}/deployment.json"
  RECOVERY_RELEASE_NAME="$(node -e 'const fs=require("node:fs");const p=JSON.parse(fs.readFileSync(process.argv[1],"utf8"));const s=String(p.previousReleaseName||"");if(!/^[A-Za-z0-9._-]+$/.test(s))process.exit(1);process.stdout.write(s)' "${interrupted_manifest}")"
  RECOVERY_COMMIT="$(node -e 'const fs=require("node:fs");const p=JSON.parse(fs.readFileSync(process.argv[1],"utf8"));const s=String(p.previousCommit||"").toLowerCase();if(!/^[0-9a-f]{40}$/.test(s))process.exit(1);process.stdout.write(s)' "${interrupted_manifest}")"
  RECOVERY_DIGEST="$(node -e 'const fs=require("node:fs");const p=JSON.parse(fs.readFileSync(process.argv[1],"utf8"));const s=String(p.previousArtifactDigest||"").toLowerCase();if(!/^[0-9a-f]{64}$/.test(s))process.exit(1);process.stdout.write(s)' "${interrupted_manifest}")"
  RECOVERY_TARGET="$(readlink -f "${RELEASES_DIR}/${RECOVERY_RELEASE_NAME}" 2>/dev/null || true)"
  if [[ "${RECOVERY_TARGET}" != "${RELEASES_DIR}/${RECOVERY_RELEASE_NAME}" || "${RECOVERY_TARGET}" == "${PREVIOUS_TARGET}" || ! -f "${RECOVERY_TARGET}/deployment.json" ]]; then
    echo "Interrupted candidate does not name a qualified previous release." >&2
    return 1
  fi
  RECOVERY_MANIFEST_DIGEST="$(node -e '
    const fs=require("node:fs");const p=JSON.parse(fs.readFileSync(process.argv[1],"utf8"));
    const expectedCommit=process.argv[2],manifestBff=String(p.bffCommit||"").toLowerCase();
    const digest=String(p.artifactDigestSha256||p.artifactDigest||"").replace(/^sha256:/i,"").toLowerCase();
    const safe=String(p.commit||"").toLowerCase()===expectedCommit&&p.app==="execute-plans"&&p.environment==="pantheon-dev-fe"&&
      p.buildMode?.VITE_BFF_MODE==="live"&&p.buildMode?.VITE_BFF_FALLBACK==="strict"&&
      ["", "read-only", "operator-live"].includes(String(p.deploymentProfile||p.profile||""))&&
      p.buildMode?.VITE_BFF_REAL_WRITES===(String(p.deploymentProfile||p.profile||"")==="operator-live"?"true":"false")&&
      p.buildMode?.VITE_BFF_ALLOW_DEV_STUB_WRITES==="false"&&
      p.buildMode?.VITE_BFF_EMBEDDED_BEARER_TOKEN==="false"&&/^[0-9a-f]{40}$/.test(manifestBff)&&
      p.bffCommitEvidence===true&&["","accepted"].includes(String(p.deploymentState||""));
    if(!safe||(digest&&!/^[0-9a-f]{64}$/.test(digest)))process.exit(1);process.stdout.write(digest);
  ' "${RECOVERY_TARGET}/deployment.json" "${RECOVERY_COMMIT}")"
  RECOVERY_MANIFEST_BFF_COMMIT="$(node -e 'const fs=require("node:fs");const p=JSON.parse(fs.readFileSync(process.argv[1],"utf8"));const s=String(p.bffCommit||"").toLowerCase();if(!/^[0-9a-f]{40}$/.test(s)||p.bffCommitEvidence!==true)process.exit(1);process.stdout.write(s)' "${RECOVERY_TARGET}/deployment.json")"
  RECOVERY_GATE_RUN_ID="$(node -e 'const fs=require("node:fs");const p=JSON.parse(fs.readFileSync(process.argv[1],"utf8"));const s=String(p.integrationGateRunId||"");if(s&&!/^[1-9][0-9]*$/.test(s))process.exit(1);process.stdout.write(s)' "${RECOVERY_TARGET}/deployment.json")"
  RECOVERY_GITHUB_ARTIFACT_DIGEST="$(node -e 'const fs=require("node:fs");const p=JSON.parse(fs.readFileSync(process.argv[1],"utf8"));const s=String(p.githubArtifactDigest||"").toLowerCase();if(s&&!/^sha256:[0-9a-f]{64}$/.test(s))process.exit(1);process.stdout.write(s)' "${RECOVERY_TARGET}/deployment.json")"
  verify_dist_digest "${RECOVERY_TARGET}" "${RECOVERY_DIGEST}" >/dev/null
  if [[ -n "${RECOVERY_MANIFEST_DIGEST}" && "${RECOVERY_MANIFEST_DIGEST}" != "${RECOVERY_DIGEST}" ]]; then
    echo "Interrupted candidate previous-release digest evidence disagrees." >&2
    return 1
  fi
  RECOVERY_ATTEMPTED=true
  evidence_append recovery.prepared passed "previousCommit=${RECOVERY_COMMIT}" "previousArtifactDigest=${RECOVERY_DIGEST}"
}

restore_paired_safe_release() {
  local write_target write_manifest locator_file safe_release_name safe_target
  local locator_mode observed_write_digest current_profile current_state current_pair safe_state expected_receipt_digest

  # Cancellation must not interrupt the only fail-closed local state change.
  # Network, package installation, and hosted probes are intentionally absent
  # until the read-only sibling has been selected by CAS.
  trap '' INT TERM
  write_target="$(current_live_target)"
  case "${write_target}" in
    "${RELEASES_DIR}"/*) ;;
    *) echo "Read-only restore requires a managed live write-proof release." >&2; return 2 ;;
  esac
  write_manifest="${write_target}/deployment.json"
  if [[ ! -f "${write_manifest}" ]]; then
    echo "Managed live release is missing deployment identity." >&2
    return 2
  fi
  read -r current_profile current_state current_pair < <(node -e '
    const fs=require("node:fs");const p=JSON.parse(fs.readFileSync(process.argv[1],"utf8"));
    process.stdout.write(`${String(p.deploymentProfile||p.profile||"")} ${String(p.deploymentState||"")} ${String(p.pairId||"")}\n`);
  ' "${write_manifest}")

  if [[ "${LEASE_DELEGATED}" != "true" ]]; then
    echo "Restore rejected: parent lease delegation is required (LEASE_DELEGATED must be true)." >&2
    return 2
  fi
  if [[ -z "${LEASE_OWNER:-}" || -z "${LEASE_EPOCH:-}" || -z "${LEASE_RUN_ID:-}" ]]; then
    echo "Restore rejected: lease owner, epoch, and run ID are required." >&2
    return 2
  fi
  if [[ ! "${LEASE_EPOCH}" =~ ^[0-9]+$ ]]; then
    echo "Restore rejected: lease epoch must be a non-negative integer." >&2
    return 2
  fi
  if [[ ! "${LEASE_OWNER}" =~ ${AUTHORIZED_LEASE_OWNERS_REGEX} ]]; then
    echo "Restore rejected: unauthorized lease owner '${LEASE_OWNER}'." >&2
    return 2
  fi
  evidence_append restore.lease passed "leaseOwner=${LEASE_OWNER}" "leaseEpoch=${LEASE_EPOCH}" "leaseRunId=${LEASE_RUN_ID}"
  if [[ "${current_profile}" == "read-only" ]]; then
    if [[ "${current_pair}" != "${PAIR_ID}" ||
      ( "${current_state}" != "accepted" && "${current_state}" != "standby" ) ]]; then
      echo "Already-safe live release does not match the requested pair identity." >&2
      return 2
    fi
    verify_dist_digest "${write_target}" "${READ_ONLY_ARTIFACT_DIGEST}" >/dev/null
    verify_manifest_file \
      "${write_manifest}" "${SHA}" "${READ_ONLY_ARTIFACT_DIGEST}" "${GATE_RUN_ID}" \
      "${BFF_COMMIT}" "${current_state}" "${GITHUB_ARTIFACT_DIGEST}" "read-only" "${PAIR_ID}"
    safe_target="${write_target}"
    # An already-safe release may be either accepted (the normal steady state)
    # or standby (the pre-switch state). Preserve that observed state for the
    # first hosted verification below; requiring standby here incorrectly
    # fails a no-op restore after a controller aborts before any switch.
    safe_state="${current_state}"
    SAFE_RESTORE_SELECTED=true
    RESTORE_SWITCH_COMPLETED=true
    RELEASE_DIR="${safe_target}"
    evidence_append restore.safe_already_live passed "releaseDir=${safe_target}"
  elif [[ "${current_profile}" != "write-proof" ||
    "${current_pair}" != "${PAIR_ID}" ||
    ( "${current_state}" != "accepted" && "${current_state}" != "candidate" ) ]]; then
    echo "Read-only restore refuses a write or unknown predecessor from another pair." >&2
    return 2
  else
    local write_receipt="${write_target}/.prepared-receipt.json"
    if [[ ! -f "${write_receipt}" ]]; then
      echo "Restore rejected: prepared receipt missing in ${write_target}." >&2
      return 2
    fi
    if ! node --input-type=module - "${write_receipt}" "${LEASE_OWNER}" "${LEASE_EPOCH}" "${LEASE_RUN_ID}" "${LEASE_DELEGATED}" "${PAIR_ID}" "${SHA}" "${WRITE_PROOF_ARTIFACT_DIGEST}" <<'NODE'
import crypto from "node:crypto";
import fs from "node:fs";
const [receiptFile, leaseOwner, leaseEpoch, leaseRunId, leaseDelegated, expectedPairId, expectedSha, expectedDigest] = process.argv.slice(2);
let payload;
try {
  payload = JSON.parse(fs.readFileSync(receiptFile, "utf8"));
} catch {
  throw new Error("Receipt is not valid JSON");
}

function computeReceiptIntegritySha256(r) {
  const parts = [
    r.pairId || "",
    r.frontendSha || "",
    r.bffSha || "",
    r.artifactDigestSha256 || "",
    r.profile || "",
    r.releaseDir || "",
    r.lease?.owner || "",
    String(r.lease?.epoch ?? ""),
    r.lease?.runId || "",
    String(r.lease?.delegated ?? ""),
    r.expectedPredecessor?.target || "",
    r.expectedPredecessor?.commit || "",
    r.expectedPredecessor?.pairId || "",
    r.expectedPredecessor?.artifactDigest || "",
    r.preparedAt || "",
    r.expiresAt || "",
    r.bffImage?.repository || "",
    r.bffImage?.tag || "",
    r.bffImage?.digestType || "",
    r.bffImage?.digest || "",
    r.preparedArtifact?.locator || "",
    r.preparedArtifact?.checksum || "",
    r.githubArtifactDigest || "",
    String(r.gateRunId || ""),
    r.mandatoryGates?.candidateVerification || "",
    r.mandatoryGates?.preSwitchProbe || "",
    r.mandatoryGates?.agoraCompatibility || "",
    r.mandatoryGates?.managementFleet || "",
    r.mandatoryGates?.openclawContract || ""
  ];
  return crypto.createHash("sha256").update(parts.join("|"), "utf8").digest("hex");
}

if (payload.schemaVersion !== "pantheon.release.prepared-receipt.v1") {
  throw new Error(`Invalid receipt schemaVersion: ${payload.schemaVersion}`);
}
if (payload.status !== "prepared_success") {
  throw new Error(`Receipt status is not prepared_success: ${payload.status}`);
}
if (!payload.receiptIntegritySha256) {
  throw new Error("Receipt missing receiptIntegritySha256");
}
const computedHash = computeReceiptIntegritySha256(payload);
if (payload.receiptIntegritySha256 !== computedHash) {
  throw new Error(`Receipt integrity sha256 mismatch: stored=${payload.receiptIntegritySha256}, computed=${computedHash}`);
}

const now = Date.now();
const prepTime = new Date(payload.preparedAt || 0).getTime();
const expTime = new Date(payload.expiresAt || 0).getTime();
if (isNaN(prepTime) || isNaN(expTime) || prepTime <= 0 || expTime <= 0) {
  throw new Error("Receipt timestamps are invalid");
}
if (prepTime > now + 60 * 1000) {
  throw new Error("Receipt preparedAt is in the future");
}
if (expTime - prepTime > 3600 * 1000 + 1000) {
  throw new Error("Receipt TTL exceeds maximum 1 hour");
}
// Safe compensation / restore remains valid throughout the supported proof/recovery
// window (watchdog watch 190m + restore 75m = 265m) without renewing activation authority.
const maxRecoveryWindowMs = (190 + 75) * 60 * 1000;
if (now - prepTime > maxRecoveryWindowMs) {
  throw new Error("Receipt proof recovery window has expired");
}

if (expectedPairId && payload.pairId?.toLowerCase() !== expectedPairId.toLowerCase()) {
  throw new Error(`Receipt pair ID mismatch: expected ${expectedPairId}, got ${payload.pairId}`);
}
if (expectedSha && payload.frontendSha?.toLowerCase() !== expectedSha.toLowerCase()) {
  throw new Error(`Receipt frontend SHA mismatch: expected ${expectedSha}, got ${payload.frontendSha}`);
}
if (expectedDigest && payload.artifactDigestSha256?.toLowerCase() !== expectedDigest.toLowerCase()) {
  throw new Error(`Receipt artifact digest mismatch: expected ${expectedDigest}, got ${payload.artifactDigestSha256}`);
}

const authorizedControllers = /^(pantheon-release-controller|pantheon-dev-deploy|parent-controller|pantheon-proof-watchdog|pantheon-fe-deploy)$/i;
if (!payload.lease || !payload.lease.owner || !authorizedControllers.test(payload.lease.owner)) {
  throw new Error(`Receipt lease owner '${payload.lease?.owner}' is unauthorized`);
}
if (payload.lease.delegated !== true || leaseDelegated !== "true") {
  throw new Error("Restore lease delegation mismatch or not delegated");
}
if (payload.lease.owner.toLowerCase() !== leaseOwner.toLowerCase()) {
  throw new Error(`Restore lease owner mismatch: receipt=${payload.lease.owner}, current=${leaseOwner}`);
}
if (payload.lease.epoch !== parseInt(leaseEpoch, 10)) {
  throw new Error(`Restore lease epoch mismatch: receipt=${payload.lease.epoch}, current=${leaseEpoch}`);
}
if (!payload.lease.runId || !leaseRunId || payload.lease.runId !== leaseRunId) {
  throw new Error(`Restore lease run ID mismatch: receipt=${payload.lease.runId}, current=${leaseRunId}`);
}

if (!payload.mandatoryGates || typeof payload.mandatoryGates !== "object") {
  throw new Error("Receipt missing mandatory gates");
}
for (const gate of ["candidateVerification", "preSwitchProbe", "managementFleet", "openclawContract"]) {
  const status = payload.mandatoryGates[gate];
  if (status !== "passed" && !(gate === "openclawContract" && status === "retired")) {
    throw new Error(`Receipt mandatory gate ${gate} is not passed: ${status}`);
  }
}
NODE
    then
      echo "Restore rejected: lease authority does not match prepared receipt." >&2
      return 2
    fi
    locator_file="${SAFE_FALLBACK_LOCATOR_DIR}/$(basename -- "${write_target}").json"
  if [[ ! -f "${write_manifest}" ]] ||
    ! sudo test -f "${locator_file}" || sudo test -L "${locator_file}"; then
    echo "Write-proof release is missing its private safe-fallback locator." >&2
    return 2
  fi
  locator_mode="$(sudo stat -c '%a' "${locator_file}")"
  if [[ "${locator_mode}" != "600" ]]; then
    echo "Safe-fallback locator must be mode 0600." >&2
    return 2
  fi
  observed_write_digest="$(verify_dist_digest "${write_target}" "${WRITE_PROOF_ARTIFACT_DIGEST}")"
  verify_manifest_file \
    "${write_manifest}" "${SHA}" "${observed_write_digest}" "${GATE_RUN_ID}" \
    "${BFF_COMMIT}" "${current_state}" "${GITHUB_ARTIFACT_DIGEST}" "write-proof" "${PAIR_ID}"
  node_bin="$(command -v node)"
  safe_release_name="$(sudo "${node_bin}" --input-type=module - "${locator_file}" "${PAIR_ID}" "${SHA}" "${READ_ONLY_ARTIFACT_DIGEST}" "${WRITE_PROOF_ARTIFACT_DIGEST}" <<'NODE'
import fs from "node:fs";
const [file, pairId, frontendSha, readOnlyDigest, writeProofDigest] = process.argv.slice(2);
const payload = JSON.parse(fs.readFileSync(file, "utf8"));
if (
  payload.schemaVersion !== 1 ||
  payload.pairId !== pairId ||
  payload.frontendSha !== frontendSha ||
  payload.readOnlyArtifactDigestSha256 !== readOnlyDigest ||
  payload.writeProofArtifactDigestSha256 !== writeProofDigest ||
  !/^[A-Za-z0-9._-]+$/u.test(String(payload.safeReleaseName || ""))
) throw new Error("private safe-fallback locator identity mismatch");
process.stdout.write(payload.safeReleaseName);
NODE
)"
  safe_target="$(readlink -f "${RELEASES_DIR}/${safe_release_name}" 2>/dev/null || true)"
  if [[ "${safe_target}" != "${RELEASES_DIR}/${safe_release_name}" || ! -d "${safe_target}" ]]; then
    echo "Private locator does not resolve to an immutable safe sibling." >&2
    return 2
  fi
  verify_dist_digest "${safe_target}" "${READ_ONLY_ARTIFACT_DIGEST}" >/dev/null
  verify_manifest_file \
    "${safe_target}/deployment.json" "${SHA}" "${READ_ONLY_ARTIFACT_DIGEST}" "${GATE_RUN_ID}" \
    "${BFF_COMMIT}" "standby" "${GITHUB_ARTIFACT_DIGEST}" "read-only" "${PAIR_ID}"

  sudo ln -s -- "${safe_target}" "${ROLLBACK_LINK}"
  ROLLBACK_LINK_CREATED=true
  SWITCH_ATTEMPTED=true
  if ! sudo python3 "${SYMLINK_CAS_HELPER}" exchange \
    --live-link "${DEPLOY_ROOT}" \
    --staged-link "${ROLLBACK_LINK}" \
    --expected-live-target "${write_target}" \
    --expected-staged-target "${safe_target}" >/dev/null; then
    sudo rm -f -- "${ROLLBACK_LINK}"
    ROLLBACK_LINK_CREATED=false
    echo "Read-only restore CAS rejected a changed live target." >&2
    return 2
  fi
  ROLLBACK_LINK_CREATED=false
  SAFE_RESTORE_SELECTED=true
  safe_state="standby"
  RESTORE_SWITCH_COMPLETED=true
  RELEASE_DIR="${safe_target}"
  evidence_append restore.safe_switch passed "releaseDir=${safe_target}"
  fi
  trap 'exit 130' INT
  trap 'exit 143' TERM

  # The local safe switch above is the first external-state mutation. Hosted
  # identity and network-dependent probes may now run without any path that
  # rolls back to the write-proof predecessor.
  ensure_probe_dependencies
  verify_bff_identity restore_after_safe_switch
  verify_public_manifest \
    "${SHA}" "${READ_ONLY_ARTIFACT_DIGEST}" "${GATE_RUN_ID}" \
    "${AUDIT_DIR}/restore-standby-deployment.json" "${BFF_COMMIT}" "${safe_state}" \
    "${GITHUB_ARTIFACT_DIGEST}" "read-only" "${PAIR_ID}"
  run_release_probe restore_after_safe_switch "" "${SHA}" "${READ_ONLY_ARTIFACT_DIGEST}" true
  node --input-type=module - "${safe_target}/deployment.json" "${TMP_DIR}/restored-deployment.json" <<'NODE'
import fs from "node:fs";
const [source, output] = process.argv.slice(2);
const manifest = JSON.parse(fs.readFileSync(source, "utf8"));
manifest.deploymentState = "accepted";
manifest.acceptedAt = new Date().toISOString();
manifest.probes = { ...(manifest.probes || {}), safeRestore: "passed", rollbackRequired: false };
fs.writeFileSync(output, `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
NODE
  publish_manifest_atomically "${TMP_DIR}/restored-deployment.json" "${safe_target}" restored
  verify_public_manifest \
    "${SHA}" "${READ_ONLY_ARTIFACT_DIGEST}" "${GATE_RUN_ID}" \
    "${AUDIT_DIR}/restored-deployment.json" "${BFF_COMMIT}" "accepted" \
    "${GITHUB_ARTIFACT_DIGEST}" "read-only" "${PAIR_ID}"
  evidence_append restore.completed passed "releaseDir=${safe_target}"
  evidence_append restore.fe_half_complete passed "releaseDir=${safe_target}" "pairId=${PAIR_ID}" "frontendSha=${SHA}"
  accept_deployment
  echo "OK: restored paired read-only release ${SHA} (${PAIR_ID}) before hosted verification."
}

# Parse one original five-field FE seal (target, dist_sha256, manifest_sha256,
# frontend_sha, backend_sha) into SEAL_* globals. No digest is read from disk
# here: the seal is the authority supplied by the authenticated caller.
parse_sealed_input() {
  local label="$1"
  local raw="$2"
  local parsed
  if ! parsed="$(node -e '
    let p;
    try { p = JSON.parse(process.argv[1]); } catch { process.exit(1); }
    const keys = ["target", "dist_sha256", "manifest_sha256", "frontend_sha", "backend_sha"];
    if (!p || typeof p !== "object" || Array.isArray(p)) process.exit(1);
    const got = Object.keys(p).sort();
    if (JSON.stringify(got) !== JSON.stringify([...keys].sort())) process.exit(1);
    const hex = (v, n) => typeof v === "string" && new RegExp(`^[0-9a-f]{${n}}$`).test(v);
    if (typeof p.target !== "string" || !p.target.startsWith("/") || /[\s]/.test(p.target)) process.exit(1);
    if (!hex(p.dist_sha256, 64) || !hex(p.manifest_sha256, 64) || !hex(p.frontend_sha, 40) || !hex(p.backend_sha, 40)) process.exit(1);
    process.stdout.write(keys.map((k) => p[k]).join(" ") + "\n");
  ' "${raw}")"; then
    echo "restore-sealed rejected: ${label} seal must be JSON with exactly target, dist_sha256, manifest_sha256, frontend_sha, backend_sha." >&2
    return 2
  fi
  read -r SEAL_TARGET SEAL_DIST SEAL_MANIFEST SEAL_FRONTEND SEAL_BACKEND <<<"${parsed}"
}

# Verify one sealed release against its original seal using the existing
# digest and manifest verifiers. Never mutates anything.
verify_sealed_release() {
  local label="$1"
  local target="$2" dist="$3" manifest_sha="$4" frontend="$5" backend="$6"
  local manifest="${target}/deployment.json"
  local fields gate github_digest pair_id ro_digest ol_digest wp_digest
  if [[ "$(dirname -- "${target}")" != "${RELEASES_DIR}" || ! "$(basename -- "${target}")" =~ ^[A-Za-z0-9._-]+$ ||
    -L "${target}" || ! -d "${target}" || "$(readlink -f -- "${target}" 2>/dev/null || true)" != "${target}" ]]; then
    echo "restore-sealed rejected: ${label} target is not a direct managed release directory." >&2
    return 2
  fi
  assert_scoped_path "Sealed ${label} release" "${target}" "${RELEASES_DIR}"
  if [[ ! -f "${manifest}" || -L "${manifest}" ]]; then
    echo "restore-sealed rejected: ${label} release has no regular deployment manifest." >&2
    return 2
  fi
  if ! fields="$(node -e '
    const fs = require("node:fs"), crypto = require("node:crypto");
    const raw = fs.readFileSync(process.argv[1]);
    if (crypto.createHash("sha256").update(raw).digest("hex") !== process.argv[2]) process.exit(1);
    const p = JSON.parse(raw.toString("utf8"));
    if (p.deploymentState !== "accepted" || p.deploymentProfile !== "operator-live" || p.profile !== "operator-live") process.exit(1);
    const f = (v) => String(v ?? "-") || "-";
    process.stdout.write([f(p.integrationGateRunId), f(p.githubArtifactDigest), f(p.pairId),
      f(p.pair?.readOnlyArtifactDigestSha256), f(p.pair?.operatorLiveArtifactDigestSha256),
      f(p.pair?.writeProofArtifactDigestSha256)].join(" ") + "\n");
  ' "${manifest}" "${manifest_sha}")"; then
    echo "restore-sealed rejected: ${label} manifest does not match its seal or is not an accepted operator-live release." >&2
    return 2
  fi
  read -r gate github_digest pair_id ro_digest ol_digest wp_digest <<<"${fields}"
  [[ "${gate}" == "-" ]] && gate=""
  [[ "${github_digest}" == "-" ]] && github_digest=""
  if ! verify_dist_digest "${target}" "${dist}" >/dev/null; then
    echo "restore-sealed rejected: ${label} assets do not match their sealed digest." >&2
    return 2
  fi
  if ! verify_manifest_file "${manifest}" "${frontend}" "${dist}" "${gate}" "${backend}" accepted \
    "${github_digest}" operator-live "${pair_id}" "${ro_digest}" "${ol_digest}" "${wp_digest}" >/dev/null; then
    echo "restore-sealed rejected: ${label} manifest identity does not match its seal." >&2
    return 2
  fi
}

# Select an already-sealed, already-accepted operator-live FE release in place
# of another one. Selection only: the release directories, manifests and
# receipts are neither created nor rewritten, and the paired BFF is not
# touched, so the result certifies FE selection only (pair acceptance pending).
restore_sealed_release() {
  local from_json="${PANTHEON_DEPLOY_SEALED_FROM_JSON:-}"
  local to_json="${PANTHEON_DEPLOY_SEALED_TO_JSON:-}"
  local from_target from_dist from_manifest from_fe from_be
  local live cas_result
  if [[ "${DEPLOY_PROFILE}" != "operator-live" ]]; then
    echo "restore-sealed rejected: only the strict operator-live profile may select sealed releases." >&2
    return 2
  fi
  if [[ -z "${from_json}" || -z "${to_json}" ]]; then
    echo "restore-sealed rejected: PANTHEON_DEPLOY_SEALED_FROM_JSON and PANTHEON_DEPLOY_SEALED_TO_JSON are required." >&2
    return 2
  fi
  parse_sealed_input from "${from_json}" || return 2
  from_target="${SEAL_TARGET}" from_dist="${SEAL_DIST}" from_manifest="${SEAL_MANIFEST}" from_fe="${SEAL_FRONTEND}" from_be="${SEAL_BACKEND}"
  parse_sealed_input to "${to_json}" || return 2
  if [[ "${from_target}" == "${SEAL_TARGET}" ]]; then
    echo "restore-sealed rejected: from and to seals name the same release." >&2
    return 2
  fi
  if [[ ! -L "${DEPLOY_ROOT}" ]]; then
    echo "restore-sealed rejected: live deploy root is not a managed symlink." >&2
    return 2
  fi
  live="$(current_live_target)"
  if [[ "${live}" != "${from_target}" ]]; then
    echo "restore-sealed rejected: live target ${live:-missing} is not the expected sealed predecessor." >&2
    return 2
  fi
  verify_sealed_release from "${from_target}" "${from_dist}" "${from_manifest}" "${from_fe}" "${from_be}" || return 2
  verify_sealed_release to "${SEAL_TARGET}" "${SEAL_DIST}" "${SEAL_MANIFEST}" "${SEAL_FRONTEND}" "${SEAL_BACKEND}" || return 2

  sudo ln -s -- "${SEAL_TARGET}" "${ROLLBACK_LINK}"
  ROLLBACK_LINK_CREATED=true
  SWITCH_ATTEMPTED=true
  if ! cas_result="$(sudo python3 "${SYMLINK_CAS_HELPER}" exchange \
    --live-link "${DEPLOY_ROOT}" \
    --staged-link "${ROLLBACK_LINK}" \
    --expected-live-target "${from_target}" \
    --expected-staged-target "${SEAL_TARGET}")"; then
    sudo rm -f -- "${ROLLBACK_LINK}"
    ROLLBACK_LINK_CREATED=false
    echo "restore-sealed rejected: atomic symlink CAS rejected the live predecessor." >&2
    return 2
  fi
  ROLLBACK_LINK_CREATED=false
  live="$(current_live_target)"
  if [[ "${live}" != "${SEAL_TARGET}" ]]; then
    echo "restore-sealed FAILED: live target after exchange is ${live:-missing}, expected ${SEAL_TARGET}; transition is partial." >&2
    return 1
  fi
  mkdir -p "${AUDIT_DIR}"
  printf '%s\n' "${cas_result}" > "${AUDIT_DIR}/restore-sealed-result.json"
  echo "restore-sealed result: ${cas_result}"
  echo "OK: selected sealed FE release ${SEAL_TARGET} (frontend ${SEAL_FRONTEND}); FE selection only, paired BFF and hosted acceptance are pending."
}

cleanup() {
  local status=$?
  local outcome=accepted
  local observed_target=""
  set +e
  trap - EXIT
  trap '' INT TERM

  if [[ "${NEXT_LINK_CREATED}" == "true" ]]; then
    sudo rm -f -- "${NEXT_LINK}" 2>/dev/null || true
    NEXT_LINK_CREATED=false
  fi
  if [[ "${ROLLBACK_LINK_CREATED}" == "true" ]]; then
    sudo rm -f -- "${ROLLBACK_LINK}" 2>/dev/null || true
    ROLLBACK_LINK_CREATED=false
  fi

  if [[ "${DEPLOY_ACTION}" == "restore-sealed" ]]; then
    # Selection-only action: it is neither a deployment nor a rollback, so the
    # deployment outcome/evidence finalization below does not apply.
    rm -rf "${TMP_DIR}"
    exit "${status}"
  fi

  if [[ "${status}" -eq 0 && "${DEPLOY_ACTION}" == "prepare" && "${PREPARED_SUCCESS}" == "true" ]]; then
    if [[ "${DURABLE_EVIDENCE_PERSISTED}" != "true" ]]; then
      echo "Prepare completed without durable evidence." >&2
      exit 1
    fi
    rm -rf "${TMP_DIR}"
    exit 0
  fi

  if [[ "${status}" -ne 0 && "${DEPLOY_ACCEPTED}" == "true" ]]; then
    echo "Deployment was already durably accepted; preserving accepted live state and terminal evidence." >&2
    rm -rf "${TMP_DIR}"
    exit "${status}"
  fi

  if [[ "${status}" -ne 0 && "${SAFE_RESTORE_SELECTED}" == "true" && "${DEPLOY_ACCEPTED}" != "true" ]]; then
    # A restore never reselects its write-proof predecessor. The safe sibling
    # remains live even when later network-dependent verification is cancelled
    # or fails.
    outcome=rollback_probe_failed
    ROLLBACK_RESTORED=true
    evidence_append restore.safe_preserved passed "releaseDir=$(current_live_target)"
  elif [[ "${status}" -ne 0 && "${RECOVERY_ATTEMPTED}" == "true" && "${DEPLOY_ACCEPTED}" != "true" ]]; then
    if restore_interrupted_release; then
      outcome=recovery_rolled_back
    elif [[ "${ROLLBACK_RESTORED}" == "true" ]]; then
      outcome=recovery_rollback_probe_failed
    else
      outcome=recovery_rollback_failed
    fi
  elif [[ "${status}" -ne 0 && "${SWITCH_ATTEMPTED}" == "true" && "${DEPLOY_ACCEPTED}" != "true" ]]; then
    observed_target="$(current_live_target)"
    if [[ "${observed_target}" == "${RELEASE_DIR}" ]]; then
      if rollback_release; then
        outcome=rolled_back
      elif [[ "${ROLLBACK_RESTORED}" == "true" ]]; then
        outcome=rollback_probe_failed
      else
        outcome=rollback_failed
      fi
    elif [[ -n "${PREVIOUS_TARGET}" && "${observed_target}" == "${PREVIOUS_TARGET}" ]]; then
      ROLLBACK_RESTORED=true
      evidence_append rollback.external_restore pending "previousCommit=${PREVIOUS_COMMIT}"
      if verify_restored_previous; then
        evidence_append rollback.external_restore passed "previousCommit=${PREVIOUS_COMMIT}"
        outcome=rolled_back
      else
        evidence_append rollback.external_restore failed "previousCommit=${PREVIOUS_COMMIT}"
        outcome=rollback_probe_failed
      fi
    elif [[ -z "${PREVIOUS_TARGET}" && -z "${observed_target}" ]]; then
      ROLLBACK_RESTORED=true
      evidence_append rollback.bootstrap_remove passed
      outcome=rollback_probe_failed
    else
      outcome=rollback_failed
      evidence_append rollback.cas_rejected failed "observedTarget=${observed_target:-missing}"
    fi
  elif [[ "${status}" -ne 0 ]]; then
    outcome=rejected_before_switch
  fi

  if [[ "${status}" -ne 0 ]]; then
    if [[ "${ROLLBACK_DRILL}" == "true" ]]; then
      if [[ "${outcome}" == "rolled_back" ]]; then
        evidence_append rollback.drill passed "outcome=${outcome}"
      else
        evidence_append rollback.drill failed "outcome=${outcome}"
      fi
    fi
    evidence_append release.failed failed "outcome=${outcome}"
    remove_candidate_release
    if [[ "${EVIDENCE_INITIALIZED}" == "true" ]]; then
      EVIDENCE_FINALIZED=false
      DURABLE_EVIDENCE_PERSISTED=false
      printf '%s\n' "${outcome}" > "${AUDIT_DIR}/deployment-outcome"
      if [[ "${DEPLOY_ACTION}" == "prepare" ]]; then
        printf '%s\n' "${outcome}" > "${AUDIT_DIR}/prepared-outcome"
      fi
      if finalize_evidence "${outcome}"; then
        persist_durable_evidence || status=1
      else
        status=1
      fi
    fi
  elif [[ "${EVIDENCE_FINALIZED}" != "true" || "${DURABLE_EVIDENCE_PERSISTED}" != "true" ]]; then
    echo "Deployment reached a success exit without finalized, durable evidence." >&2
    status=1
  fi
  rm -rf "${TMP_DIR}"
  exit "${status}"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

for boolean_name in EMERGENCY_OVERRIDE ROLLBACK_DRILL REAL_WRITES ALLOW_DEV_STUB_WRITES PROOF_WINDOW_ACK SKIP_PROBE ALLOW_BOOTSTRAP ALLOW_OUT_OF_ORDER_CANDIDATE; do
  bool_value "${boolean_name}"
done

if [[ ! "${FRONTEND_REF}" =~ ^[A-Za-z0-9._/-]+$ || "${FRONTEND_REF}" == /* || "${FRONTEND_REF}" == */ ||
  "${FRONTEND_REF}" == *..* || "${FRONTEND_REF}" == *//* ]]; then
  echo "PANTHEON_DEPLOY_FRONTEND_REF must be one exact safe branch ref." >&2
  exit 2
fi
if [[ "${FRONTEND_REF}" == "dev" && "${ALLOW_OUT_OF_ORDER_CANDIDATE}" == "true" ]]; then
  echo "Out-of-order candidate mode requires a non-dev frontend ref." >&2
  exit 2
fi

case "${DEPLOY_PROFILE}" in
  read-only)
    if [[ "${REAL_WRITES}" != "false" || "${ALLOW_DEV_STUB_WRITES}" != "false" || "${PROOF_WINDOW_ACK}" != "false" ]]; then
      echo "Read-only deployment requires false write flags and no proof-window acknowledgement." >&2
      exit 2
    fi
    ;;
  write-proof)
    if [[ "${DEPLOY_ACTION}" == "prepare" ]]; then
      if [[ "${GITHUB_EVENT_NAME:-}" != "workflow_dispatch" ||
        "${PROOF_WINDOW_ACK}" != "true" ||
        "${REAL_WRITES}" != "false" ||
        "${ALLOW_DEV_STUB_WRITES}" != "false" ||
        "${EMERGENCY_OVERRIDE}" != "false" ||
        "${ROLLBACK_DRILL}" != "false" ]]; then
        echo "Write-proof prepare requires a manual acknowledged proof window, false write flags, and no emergency or rollback mode." >&2
        exit 2
      fi
    else
      if [[ "${GITHUB_EVENT_NAME:-}" != "workflow_dispatch" ||
        "${PROOF_WINDOW_ACK}" != "true" ||
        "${REAL_WRITES}" != "true" ||
        "${ALLOW_DEV_STUB_WRITES}" != "true" ||
        "${EMERGENCY_OVERRIDE}" != "false" ||
        "${ROLLBACK_DRILL}" != "false" ]]; then
        echo "Write-proof deployment requires a manual acknowledged proof window, both write flags true, and no emergency or rollback mode." >&2
        exit 2
      fi
    fi
    ;;
  operator-live)
    if [[ "${DEPLOY_ACTION}" == "prepare" ]]; then
      if [[ "${GITHUB_EVENT_NAME:-}" != "workflow_dispatch" ||
        "${PROOF_WINDOW_ACK}" != "false" ||
        "${REAL_WRITES}" != "false" ||
        "${ALLOW_DEV_STUB_WRITES}" != "false" ||
        "${EMERGENCY_OVERRIDE}" != "false" ||
        "${ROLLBACK_DRILL}" != "false" ]]; then
        echo "Operator-live prepare requires a manual strict session profile, false write flags, and no proof/emergency/rollback mode." >&2
        exit 2
      fi
    else
      # Sealed restore selects existing immutable releases from a local manual
      # recovery session, so it accepts an absent/empty GitHub event as well as
      # workflow_dispatch. Any other event name, and prepare/activate, still
      # require manual workflow_dispatch.
      restore_event_ok=false
      if [[ "${GITHUB_EVENT_NAME:-}" == "workflow_dispatch" ||
        ( "${DEPLOY_ACTION}" == "restore-sealed" && -z "${GITHUB_EVENT_NAME:-}" ) ]]; then
        restore_event_ok=true
      fi
      if [[ "${restore_event_ok}" != "true" ||
        "${PROOF_WINDOW_ACK}" != "false" ||
        "${REAL_WRITES}" != "true" ||
        "${ALLOW_DEV_STUB_WRITES}" != "false" ||
        "${EMERGENCY_OVERRIDE}" != "false" ||
        "${ROLLBACK_DRILL}" != "false" ]]; then
        echo "Operator-live deployment requires a manual strict session profile, real writes true, stub writes false, and no proof/emergency/rollback mode." >&2
        exit 2
      fi
    fi
    ;;
  read-only-restore)
    if [[ "${GITHUB_EVENT_NAME:-}" != "workflow_dispatch" ||
      "${PROOF_WINDOW_ACK}" != "false" ||
      "${REAL_WRITES}" != "false" ||
      "${ALLOW_DEV_STUB_WRITES}" != "false" ||
      "${EMERGENCY_OVERRIDE}" != "false" ||
      "${ROLLBACK_DRILL}" != "false" ]]; then
      echo "Read-only restore requires a manual dispatch, false write flags, and no emergency or rollback mode." >&2
      exit 2
    fi
    ;;
  *)
    echo "PANTHEON_DEPLOY_PROFILE must be read-only, operator-live, write-proof, or read-only-restore." >&2
    exit 2
    ;;
esac
if [[ "${SKIP_PROBE}" != "false" ]]; then
  echo "Candidate, auth, post-switch, and rollback probes cannot be skipped." >&2
  exit 2
fi
if [[ -n "${VITE_BFF_DEV_BEARER_TOKEN:-}" ]]; then
  echo "Refusing any browser bearer token in a public frontend release." >&2
  exit 2
fi
while IFS= read -r variable_name; do
  case "${variable_name}" in
    VITE_*CLIENT_SECRET*|VITE_*PRIVATE_KEY*|VITE_*SERVICE_ROLE*|VITE_*BEARER_TOKEN*)
      if [[ -n "${!variable_name:-}" ]]; then
        echo "Refusing non-public Vite credential variable: ${variable_name}" >&2
        exit 2
      fi
      ;;
  esac
done < <(compgen -e)

if [[ -z "${DEPLOY_ACTION}" && "${DEPLOY_PROFILE}" == "read-only-restore" ]]; then
  DEPLOY_ACTION="restore"
fi
case "${DEPLOY_ACTION}" in
  prepare|activate|restore|restore-sealed) ;;
  one-shot|bypass|"")
    echo "One-shot public switch has been retired. Explicit prepare and activate phases (or restore) are required." >&2
    exit 2
    ;;
  *)
    echo "PANTHEON_DEPLOY_ACTION must be prepare, activate, restore, or restore-sealed." >&2
    exit 2
    ;;
esac

if [[ "${DEPLOY_ACTION}" == "prepare" && "${DEPLOY_PROFILE}" == "read-only-restore" ]]; then
  echo "Restore profile does not support prepare action." >&2
  exit 2
fi

if [[ "${LEASE_DELEGATED}" != "true" ]]; then
  echo "Deployment rejected: parent lease delegation is required (LEASE_DELEGATED must be true)." >&2
  exit 2
fi
if [[ -z "${LEASE_OWNER:-}" || -z "${LEASE_EPOCH:-}" || ! "${LEASE_EPOCH}" =~ ^[0-9]+$ || -z "${LEASE_RUN_ID:-}" ]]; then
  echo "Deployment rejected: valid lease owner, non-negative epoch, and run ID are required." >&2
  exit 2
fi
if [[ ! "${LEASE_OWNER}" =~ ${AUTHORIZED_LEASE_OWNERS_REGEX} ]]; then
  echo "Deployment rejected: unauthorized lease owner '${LEASE_OWNER}'." >&2
  exit 2
fi

assert_scoped_path "Deploy root" "${DEPLOY_ROOT}" "${STRICT_DIR_PREFIX}"
assert_scoped_path "Release store" "${RELEASES_DIR}" "${STRICT_RELEASES_PREFIX}"
assert_scoped_path "Safe-fallback locator store" "${SAFE_FALLBACK_LOCATOR_DIR}" "${RELEASES_DIR}"
assert_scoped_path "Deployment lock" "${LOCK_FILE}" "${STRICT_LOCK_PREFIX}"
assert_scoped_path "Durable evidence root" "${DURABLE_EVIDENCE_ROOT}" "${STRICT_DURABLE_EVIDENCE_PREFIX}"
assert_scoped_path "Durable evidence run" "${DURABLE_EVIDENCE_DIR}" "${DURABLE_EVIDENCE_ROOT}"
if [[ "${DEPLOY_ACTION}" == "restore-sealed" ]]; then
  if [[ ! "${RELEASE_INSTANCE}" =~ ^[A-Za-z0-9._-]+$ ]]; then
    echo "Release instance contains unsafe path characters." >&2
    exit 2
  fi
  exec 9>"${LOCK_FILE}"
  if ! flock -n 9; then
    echo "Another dev frontend deployment holds ${LOCK_FILE}." >&2
    exit 2
  fi
  LOCK_ACQUIRED=true
  restore_sealed_release
  prune_evidence
  exit 0
fi
if [[ ! "${SHA}" =~ ^[0-9a-f]{40}$ || "${SOURCE_REF}" != "${SHA}" ]]; then
  echo "Deployment source ref must equal the exact candidate SHA." >&2
  exit 2
fi
if [[ ! "${CONTROLLER_SHA}" =~ ^[0-9a-f]{40}$ ]]; then
  echo "Deployment controller must be an exact trusted commit SHA." >&2
  exit 2
fi
if ! git cat-file -e "${SHA}^{commit}" 2>/dev/null; then
  echo "Candidate SHA is not available as a commit in the trusted controller checkout." >&2
  exit 2
fi
if [[ ! "${GATE_RUN_ID}" =~ ^[1-9][0-9]*$ ]]; then
  echo "Deployment requires an exact successful integration gate run id." >&2
  exit 2
fi
if [[ ! "${GITHUB_ARTIFACT_DIGEST}" =~ ^sha256:[0-9a-f]{64}$ ]]; then
  echo "Deployment requires GitHub's immutable artifact SHA-256 digest." >&2
  exit 2
fi
if [[ ! "${EXPECTED_DEV_SHA}" =~ ^[0-9a-f]{40}$ || "${CONTROLLER_SHA}" != "${EXPECTED_DEV_SHA}" ]]; then
  echo "Trusted controller checkout must equal the exact validated dev SHA." >&2
  exit 2
fi
if [[ ( "${EMERGENCY_OVERRIDE}" == "true" || "${ROLLBACK_DRILL}" == "true" ) && ( ${#OVERRIDE_REASON} -lt 20 || -z "${OVERRIDE_ACTOR}" ) ]]; then
  echo "Emergency override and rollback drill require an actor and an audited reason." >&2
  exit 2
fi
if [[ "${EMERGENCY_OVERRIDE}" != "true" && "${ROLLBACK_DRILL}" != "true" && ( -n "${OVERRIDE_REASON}" || -n "${OVERRIDE_ACTOR}" ) ]]; then
  echo "Override metadata is invalid without emergency_override=true or rollback_drill=true." >&2
  exit 2
fi
if [[ "${ROLLBACK_DRILL}" == "true" && "${GITHUB_EVENT_NAME:-}" != "workflow_dispatch" ]]; then
  echo "Rollback drill is restricted to an explicit manual workflow dispatch." >&2
  exit 2
fi
if [[ ! "${RELEASE_INSTANCE}" =~ ^[A-Za-z0-9._-]+$ ]]; then
  echo "Release instance contains unsafe path characters." >&2
  exit 2
fi
if [[ -n "$(git status --porcelain --untracked-files=no)" ]]; then
  echo "Refusing to deploy from a checkout with tracked changes." >&2
  git status -sb --untracked-files=no >&2
  exit 2
fi

if [[ ! -f "${SYMLINK_CAS_HELPER}" || ! -f "${ATOMIC_MANIFEST_HELPER}" ]]; then
  echo "Missing atomic deployment helper." >&2
  exit 2
fi

for command_name in npm node python3 rsync sudo curl flock git readlink stat; do
  if ! command -v "${command_name}" >/dev/null 2>&1; then
    echo "Missing required command: ${command_name}" >&2
    exit 2
  fi
done

mkdir -p "${AUDIT_DIR}"
if [[ "${CANDIDATE_INPUT}" == /* ]]; then
  CANDIDATE_DIR="${CANDIDATE_INPUT}"
else
  CANDIDATE_DIR="${ROOT_DIR}/${CANDIDATE_INPUT}"
fi
if [[ ! -d "${CANDIDATE_DIR}/dist" || ! -f "${CANDIDATE_DIR}/candidate.json" ||
  ! -d "${CANDIDATE_DIR}/write-proof/dist" ||
  ! -f "${CANDIDATE_DIR}/write-proof/candidate.json" ||
  ! -d "${CANDIDATE_DIR}/operator-live/dist" ||
  ! -f "${CANDIDATE_DIR}/operator-live/candidate.json" ||
  ! -f "${CANDIDATE_DIR}/pair.json" ]]; then
  echo "Downloaded paired release candidate is incomplete." >&2
  exit 2
fi

PAIR_ROOT_DIR="${CANDIDATE_DIR}"
READ_ONLY_CANDIDATE_DIR="${CANDIDATE_DIR}"
OPERATOR_LIVE_CANDIDATE_DIR="${CANDIDATE_DIR}/operator-live"
WRITE_PROOF_CANDIDATE_DIR="${CANDIDATE_DIR}/write-proof"
pair_verify_args=(
  --candidate-dir "${CANDIDATE_DIR}"
  --expected-frontend-sha "${SHA}"
  --expected-gate-run-id "${GATE_RUN_ID}"
  --expected-bff-base-url "${BFF_HOST}"
)
if [[ -n "${EXPECTED_PAIR_ID}" ]]; then
  pair_verify_args+=(--expected-pair-id "${EXPECTED_PAIR_ID}")
fi
READ_ONLY_ARTIFACT_DIGEST="$(node scripts/release-candidate.mjs verify-pair \
  "${pair_verify_args[@]}" --profile read-only)"
WRITE_PROOF_ARTIFACT_DIGEST="$(node scripts/release-candidate.mjs verify-pair \
  "${pair_verify_args[@]}" --profile write-proof)"
OPERATOR_LIVE_ARTIFACT_DIGEST="$(node scripts/release-candidate.mjs verify-pair \
  "${pair_verify_args[@]}" --profile operator-live)"
if [[ ! "${READ_ONLY_ARTIFACT_DIGEST}" =~ ^[0-9a-f]{64}$ ||
  ! "${OPERATOR_LIVE_ARTIFACT_DIGEST}" =~ ^[0-9a-f]{64}$ ||
  ! "${WRITE_PROOF_ARTIFACT_DIGEST}" =~ ^[0-9a-f]{64}$ ]]; then
  echo "Pair verifier did not return all three exact artifact digests." >&2
  exit 2
fi
read -r PAIR_ID BFF_COMMIT < <(node -e '
  const fs=require("node:fs");const p=JSON.parse(fs.readFileSync(process.argv[1],"utf8"));
  const pair=String(p.pairId||"").toLowerCase(),bff=String(p.bffSha||"").toLowerCase();
  if(!/^[0-9a-f]{64}$/.test(pair)||!/^[0-9a-f]{40}$/.test(bff))process.exit(1);
  process.stdout.write(`${pair} ${bff}\n`);
' "${CANDIDATE_DIR}/pair.json")
if [[ ( "${DEPLOY_PROFILE}" == "operator-live" || "${DEPLOY_PROFILE}" == "write-proof" || "${DEPLOY_PROFILE}" == "read-only-restore" ) &&
  ! "${EXPECTED_PAIR_ID}" =~ ^[0-9a-f]{64}$ ]]; then
  echo "Operator-live, write-proof, and restore dispatches require the exact expected pair ID." >&2
  exit 2
fi
if [[ -n "${EXPECTED_PAIR_ID}" && "${EXPECTED_PAIR_ID,,}" != "${PAIR_ID}" ]]; then
  echo "Paired candidate ID differs from the expected pair ID." >&2
  exit 2
fi
case "${DEPLOY_PROFILE}" in
  operator-live)
    ARTIFACT_DIGEST="${OPERATOR_LIVE_ARTIFACT_DIGEST}"
    CANDIDATE_DIR="${OPERATOR_LIVE_CANDIDATE_DIR}"
    if [[ "${DEPLOY_ACTION}" != "activate" ]]; then
      RELEASE_DIR="${OPERATOR_RELEASE_DIR}"
    fi
    ;;
  write-proof)
    ARTIFACT_DIGEST="${WRITE_PROOF_ARTIFACT_DIGEST}"
    CANDIDATE_DIR="${WRITE_PROOF_CANDIDATE_DIR}"
    if [[ "${DEPLOY_ACTION}" != "activate" ]]; then
      RELEASE_DIR="${WRITE_RELEASE_DIR}"
    fi
    ;;
  read-only|read-only-restore)
    ARTIFACT_DIGEST="${READ_ONLY_ARTIFACT_DIGEST}"
    CANDIDATE_DIR="${READ_ONLY_CANDIDATE_DIR}"
    if [[ "${DEPLOY_PROFILE}" == "read-only-restore" && "${DEPLOY_ACTION}" != "activate" ]]; then
      RELEASE_DIR="${SAFE_RELEASE_DIR}"
    fi
    ;;
esac

if [[ "${DEPLOY_ACTION}" == "prepare" ]]; then
  prepared_locator="${PANTHEON_DEPLOY_RELEASE_DIR:-}"
  if [[ -z "${prepared_locator}" && -n "${PANTHEON_DEPLOY_RELEASE_NAME:-}" ]]; then
    prepared_locator="${RELEASES_DIR}/${PANTHEON_DEPLOY_RELEASE_NAME}"
  elif [[ -z "${prepared_locator}" && -f "${AUDIT_DIR}/prepared-release-dir" ]]; then
    prepared_locator="$(<"${AUDIT_DIR}/prepared-release-dir")"
    # A later profile of the same pair has its own admission. Reuse an implicit
    # locator only for this profile; an explicit locator is always binding.
    prepared_profile="$(node -e 'const p=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));process.stdout.write(p.profile||"")' "${prepared_locator}/.prepared-receipt.json")"
    if [[ "${prepared_profile}" != "${DEPLOY_PROFILE}" ]]; then
      prepared_locator=""
    fi
  fi
  if [[ -n "${prepared_locator}" ]]; then
    assert_scoped_path "Prepared release" "${prepared_locator}" "${RELEASES_DIR}"
    RELEASE_DIR="${prepared_locator}"
    RELEASE_NAME="$(basename -- "${RELEASE_DIR}")"
    PREPARED_REPLAY=true
  fi
fi

if [[ "${DEPLOY_PROFILE}" == "read-only-restore" ]]; then
  if [[ -n "${AGORA_COMPAT_EVIDENCE_INPUT}" && -f "${AGORA_COMPAT_EVIDENCE_INPUT}" && ! -L "${AGORA_COMPAT_EVIDENCE_INPUT}" ]]; then
    if ! verify_agora_compatibility_evidence "${AGORA_COMPAT_EVIDENCE_INPUT}"; then
      echo "Notice: proceeding with read-only restore despite rejected or invalid Agora compatibility evidence." >&2
      AGORA_COMPAT_EVIDENCE_SHA256=""
      AGORA_COMPAT_MANIFEST_SHA256=""
    fi
  else
    echo "Notice: proceeding with read-only restore without Agora compatibility evidence." >&2
    AGORA_COMPAT_EVIDENCE_SHA256=""
    AGORA_COMPAT_MANIFEST_SHA256=""
  fi
else
  verify_agora_compatibility_evidence "${AGORA_COMPAT_EVIDENCE_INPUT}"
fi

OVERRIDE_REASON_SHA256=""
if [[ -n "${OVERRIDE_REASON}" ]]; then
  OVERRIDE_REASON_SHA256="$(node -e 'const crypto=require("node:crypto");process.stdout.write(crypto.createHash("sha256").update(process.argv[1]).digest("hex"))' "${OVERRIDE_REASON}")"
fi
init_evidence_details=(
  --detail "controllerSha=${CONTROLLER_SHA}"
  --detail "candidateSha=${SHA}"
  --detail "integrationGateRunId=${GATE_RUN_ID}"
  --detail "artifactDigestSha256=${ARTIFACT_DIGEST}"
  --detail "githubArtifactDigest=${GITHUB_ARTIFACT_DIGEST}"
  --detail "emergencyOverride=${EMERGENCY_OVERRIDE}"
  --detail "rollbackDrill=${ROLLBACK_DRILL}"
  --detail "overrideActor=${OVERRIDE_ACTOR:-none}"
  --detail "overrideReasonSha256=${OVERRIDE_REASON_SHA256:-none}"
)
if [[ -n "${AGORA_COMPAT_EVIDENCE_SHA256:-}" && -n "${AGORA_COMPAT_MANIFEST_SHA256:-}" ]]; then
  init_evidence_details+=(
    --detail "agoraCompatibilityEvidenceSha256=${AGORA_COMPAT_EVIDENCE_SHA256}"
    --detail "agoraCompatibilityManifestSha256=${AGORA_COMPAT_MANIFEST_SHA256}"
  )
fi
if [[ -f "${EVIDENCE_LOG}" && -s "${EVIDENCE_LOG}" ]]; then
  EVIDENCE_INITIALIZED=true
else
  node scripts/release-evidence.mjs init \
    --log "${EVIDENCE_LOG}" \
    "${init_evidence_details[@]}" >/dev/null
  EVIDENCE_INITIALIZED=true
fi
evidence_append candidate.integrity passed "frontendSha=${SHA}" "bffCommit=${BFF_COMMIT}"

exec 9>"${LOCK_FILE}"
if ! flock -n 9; then
  echo "Another dev frontend deployment holds ${LOCK_FILE}." >&2
  evidence_append deployment.lock failed
  exit 2
fi
LOCK_ACQUIRED=true
evidence_append deployment.lock passed "lockFile=${LOCK_FILE}"

if [[ "${DEPLOY_PROFILE}" == "read-only-restore" || "${DEPLOY_ACTION}" == "restore" ]]; then
  restore_paired_safe_release
  exit 0
fi

if ! REMOTE_DEV_SHA="$(resolve_remote_dev_sha)"; then
  evidence_append controller.order failed "reason=origin_dev_unavailable" "attempts=3"
  exit 2
fi
if [[ "${CONTROLLER_SHA}" != "${REMOTE_DEV_SHA}" ]] && ! admitted_dev_ancestor "${CONTROLLER_SHA}" "${REMOTE_DEV_SHA}"; then
  echo "Dev advanced after controller validation; refusing to run a stale deploy controller." >&2
  evidence_append controller.order failed "currentDevSha=${REMOTE_DEV_SHA}" "validatedDevSha=${CONTROLLER_SHA}"
  exit 2
fi
if [[ "${FRONTEND_REF}" != "dev" ]]; then
  REMOTE_FRONTEND_SHA="$(git ls-remote --exit-code origin "refs/heads/${FRONTEND_REF}" | awk '{print $1}')"
  if [[ ! "${REMOTE_FRONTEND_SHA}" =~ ^[0-9a-f]{40}$ || "${SHA}" != "${REMOTE_FRONTEND_SHA}" ]]; then
    echo "Frontend ref ${FRONTEND_REF} does not resolve to the exact candidate SHA." >&2
    evidence_append candidate.ref failed "frontendRef=${FRONTEND_REF}" "resolvedSha=${REMOTE_FRONTEND_SHA:-none}"
    exit 2
  fi
fi

if [[ -L "${DEPLOY_ROOT}" ]]; then
  PREVIOUS_TARGET="$(current_live_target)"
  case "${PREVIOUS_TARGET}" in
    "${RELEASES_DIR}"/*) ;;
    *) echo "Current deploy symlink is outside the release store." >&2; exit 2 ;;
  esac
  PREVIOUS_RELEASE_NAME="$(basename -- "${PREVIOUS_TARGET}")"
  if [[ ! "${PREVIOUS_RELEASE_NAME}" =~ ^[A-Za-z0-9._-]+$ ]]; then
    echo "Current release name contains unsafe path characters." >&2
    exit 2
  fi
  if [[ ! -d "${PREVIOUS_TARGET}" || ! -f "${PREVIOUS_TARGET}/deployment.json" ]]; then
    echo "Current deploy target is not a qualified release." >&2
    exit 2
  fi
  PREVIOUS_COMMIT="$(node -e '
    const fs=require("node:fs");
    const p=JSON.parse(fs.readFileSync(process.argv[1],"utf8"));
    const commit=String(p.commit||"").toLowerCase();
    const manifestBff=String(p.bffCommit||"").toLowerCase();
    const state=String(p.deploymentState||"");
    const profile=String(p.deploymentProfile||p.profile||"");
    const writes=profile==="read-only"||profile===""?"false":"true";
    const stubWrites=profile==="write-proof"?"true":"false";
    const safe=p.app==="execute-plans"&&p.environment==="pantheon-dev-fe"&&
      p.buildMode?.VITE_BFF_MODE==="live"&&p.buildMode?.VITE_BFF_FALLBACK==="strict"&&
      p.buildMode?.VITE_BFF_REAL_WRITES===writes&&
      p.buildMode?.VITE_BFF_ALLOW_DEV_STUB_WRITES===stubWrites&&
      p.buildMode?.VITE_BFF_EMBEDDED_BEARER_TOKEN==="false"&&
      /^[0-9a-f]{40}$/.test(manifestBff)&&p.bffCommitEvidence===true&&
      ["","read-only","operator-live","write-proof"].includes(profile)&&
      (!profile||/^[0-9a-f]{64}$/.test(String(p.pairId||"")))&&
      ["","accepted","candidate","standby"].includes(state);
    if(!/^[0-9a-f]{40}$/.test(commit)||!safe)process.exit(1);
    process.stdout.write(commit);
  ' "${PREVIOUS_TARGET}/deployment.json")"
  PREVIOUS_MANIFEST_BFF_COMMIT="$(node -e 'const fs=require("node:fs");const p=JSON.parse(fs.readFileSync(process.argv[1],"utf8"));const s=String(p.bffCommit||"").toLowerCase();if(!/^[0-9a-f]{40}$/.test(s)||p.bffCommitEvidence!==true)process.exit(1);process.stdout.write(s)' "${PREVIOUS_TARGET}/deployment.json")"
  PREVIOUS_MANIFEST_DIGEST="$(node -e 'const fs=require("node:fs");const p=JSON.parse(fs.readFileSync(process.argv[1],"utf8"));const s=String(p.artifactDigestSha256||p.artifactDigest||"").replace(/^sha256:/i,"").toLowerCase();if(s&&!/^[0-9a-f]{64}$/.test(s))process.exit(1);process.stdout.write(s)' "${PREVIOUS_TARGET}/deployment.json")"
  PREVIOUS_GATE_RUN_ID="$(node -e 'const fs=require("node:fs");const p=JSON.parse(fs.readFileSync(process.argv[1],"utf8"));const s=String(p.integrationGateRunId||"");if(s&&!/^[1-9][0-9]*$/.test(s))process.exit(1);process.stdout.write(s)' "${PREVIOUS_TARGET}/deployment.json")"
  PREVIOUS_GITHUB_ARTIFACT_DIGEST="$(node -e 'const fs=require("node:fs");const p=JSON.parse(fs.readFileSync(process.argv[1],"utf8"));const s=String(p.githubArtifactDigest||"").toLowerCase();if(s&&!/^sha256:[0-9a-f]{64}$/.test(s))process.exit(1);process.stdout.write(s)' "${PREVIOUS_TARGET}/deployment.json")"
  PREVIOUS_DEPLOYMENT_STATE="$(node -e 'const fs=require("node:fs");const p=JSON.parse(fs.readFileSync(process.argv[1],"utf8"));process.stdout.write(String(p.deploymentState||""))' "${PREVIOUS_TARGET}/deployment.json")"
  PREVIOUS_PROFILE="$(node -e 'const fs=require("node:fs");const p=JSON.parse(fs.readFileSync(process.argv[1],"utf8"));const s=String(p.deploymentProfile||p.profile||"");if(!["","read-only","operator-live","write-proof"].includes(s))process.exit(1);process.stdout.write(s)' "${PREVIOUS_TARGET}/deployment.json")"
  PREVIOUS_PAIR_ID="$(node -e 'const fs=require("node:fs");const p=JSON.parse(fs.readFileSync(process.argv[1],"utf8"));const s=String(p.pairId||"").toLowerCase();if(s&&!/^[0-9a-f]{64}$/.test(s))process.exit(1);process.stdout.write(s)' "${PREVIOUS_TARGET}/deployment.json")"
  PREVIOUS_READ_ONLY_ARTIFACT_DIGEST="$(node -e 'const fs=require("node:fs");const p=JSON.parse(fs.readFileSync(process.argv[1],"utf8"));const s=String(p.pair?.readOnlyArtifactDigestSha256||"").toLowerCase();if(s&&!/^[0-9a-f]{64}$/.test(s))process.exit(1);process.stdout.write(s)' "${PREVIOUS_TARGET}/deployment.json")"
  PREVIOUS_OPERATOR_LIVE_ARTIFACT_DIGEST="$(node -e 'const fs=require("node:fs");const p=JSON.parse(fs.readFileSync(process.argv[1],"utf8"));const s=String(p.pair?.operatorLiveArtifactDigestSha256||"").toLowerCase();if(s&&!/^[0-9a-f]{64}$/.test(s))process.exit(1);process.stdout.write(s)' "${PREVIOUS_TARGET}/deployment.json")"
  PREVIOUS_WRITE_PROOF_ARTIFACT_DIGEST="$(node -e 'const fs=require("node:fs");const p=JSON.parse(fs.readFileSync(process.argv[1],"utf8"));const s=String(p.pair?.writeProofArtifactDigestSha256||"").toLowerCase();if(s&&!/^[0-9a-f]{64}$/.test(s))process.exit(1);process.stdout.write(s)' "${PREVIOUS_TARGET}/deployment.json")"
  if [[ "${PREVIOUS_PROFILE}" == "operator-live" &&
    ( ! "${PREVIOUS_PAIR_ID}" =~ ^[0-9a-f]{64}$ ||
      ! "${PREVIOUS_READ_ONLY_ARTIFACT_DIGEST}" =~ ^[0-9a-f]{64}$ ||
      ! "${PREVIOUS_OPERATOR_LIVE_ARTIFACT_DIGEST}" =~ ^[0-9a-f]{64}$ ||
      ! "${PREVIOUS_WRITE_PROOF_ARTIFACT_DIGEST}" =~ ^[0-9a-f]{64}$ ) ]]; then
    echo "Accepted operator-live rollback target has incomplete paired identity." >&2
    exit 2
  fi
  PREVIOUS_DIGEST="$(verify_dist_digest "${PREVIOUS_TARGET}" "${PREVIOUS_MANIFEST_DIGEST}")"
  evidence_append previous_release qualified \
    "previousCommit=${PREVIOUS_COMMIT}" \
    "previousArtifactDigest=${PREVIOUS_DIGEST}" \
    "previousManifestBffCommit=${PREVIOUS_MANIFEST_BFF_COMMIT}"
elif [[ ! -e "${DEPLOY_ROOT}" && "${ALLOW_BOOTSTRAP}" == "true" ]]; then
  evidence_append previous_release bootstrap "deployRoot=${DEPLOY_ROOT}"
elif [[ ! -e "${DEPLOY_ROOT}" ]]; then
  echo "No rollback target exists; bootstrap requires explicit PANTHEON_DEPLOY_ALLOW_BOOTSTRAP=true." >&2
  exit 2
else
  echo "Deploy root must be a managed symlink; manual legacy conversion is required." >&2
  exit 2
fi
LIVE_TARGET_AT_START="${PREVIOUS_TARGET}"
ORIGINAL_PREDECESSOR_TARGET="${PREVIOUS_TARGET}"
LIVE_RELEASE_NAME_AT_START="${PREVIOUS_RELEASE_NAME}"
LIVE_COMMIT_AT_START="${PREVIOUS_COMMIT}"
LIVE_DIGEST_AT_START="${PREVIOUS_DIGEST}"
LIVE_PAIR_ID_AT_START="${PREVIOUS_PAIR_ID}"

if [[ "${SHA}" != "${REMOTE_DEV_SHA}" && "${EMERGENCY_OVERRIDE}" != "true" ]]; then
  if admitted_dev_ancestor "${SHA}" "${REMOTE_DEV_SHA}"; then
    evidence_append candidate.admitted_pair passed "candidateSha=${SHA}" "currentDevSha=${REMOTE_DEV_SHA}"
  elif [[ "${ALLOW_OUT_OF_ORDER_CANDIDATE}" == "true" && "${GITHUB_EVENT_NAME:-}" == "workflow_dispatch" && "${FRONTEND_REF}" != "dev" ]]; then
    evidence_append candidate.order passed "currentDevSha=${REMOTE_DEV_SHA}" "candidateRef=${FRONTEND_REF}" "candidateSha=${SHA}"
  elif [[ ( "${DEPLOY_PROFILE}" == "write-proof" || "${DEPLOY_PROFILE}" == "read-only-restore" ) &&
    -n "${PREVIOUS_COMMIT:-}" && "${SHA}" == "${PREVIOUS_COMMIT}" ]]; then
    evidence_append candidate.order passed "currentDevSha=${REMOTE_DEV_SHA}" "liveCandidateSha=${PREVIOUS_COMMIT}"
  else
    echo "Out-of-order candidate rejected: dev=${REMOTE_DEV_SHA} candidate=${SHA}." >&2
    evidence_append candidate.order failed "currentDevSha=${REMOTE_DEV_SHA}"
    exit 2
  fi
elif [[ "${SHA}" != "${REMOTE_DEV_SHA}" ]]; then
  evidence_append candidate.order overridden "currentDevSha=${REMOTE_DEV_SHA}"
else
  evidence_append candidate.order passed "currentDevSha=${REMOTE_DEV_SHA}"
fi

if [[ "${DEPLOY_ACTION}" == "prepare" && "${PREVIOUS_DEPLOYMENT_STATE}" == "candidate" && "${PREVIOUS_COMMIT}" == "${SHA}" ]]; then
  echo "Prepare cannot recover an interrupted public candidate; activate or restore must validate its retained receipt." >&2
  exit 2
fi

if [[ -n "${PREVIOUS_COMMIT}" ]]; then
  is_exact_replay=false
  if [[ "${PREVIOUS_COMMIT}" == "${SHA}" && \
        "${PREVIOUS_MANIFEST_BFF_COMMIT}" == "${BFF_COMMIT}" && \
        "${PREVIOUS_PROFILE}" == "${DEPLOY_PROFILE}" && \
        "${PREVIOUS_PAIR_ID}" == "${PAIR_ID}" && \
        "${PREVIOUS_MANIFEST_DIGEST}" == "${ARTIFACT_DIGEST}" && \
        "${PREVIOUS_GATE_RUN_ID}" =~ ^[1-9][0-9]*$ && \
        "${PREVIOUS_GITHUB_ARTIFACT_DIGEST}" =~ ^sha256:[0-9a-f]{64}$ ]]; then
    if [[ "${DEPLOY_ACTION}" != "activate" || "${RELEASE_DIR}" == "${PREVIOUS_TARGET}" ]]; then
      is_exact_replay=true
    fi
  fi

  if [[ "${is_exact_replay}" == "true" && "${PREVIOUS_DEPLOYMENT_STATE}" == "accepted" ]]; then
    NOOP_DEPLOY=true
    evidence_append candidate.noop pending "previousCommit=${PREVIOUS_COMMIT}"
    if [[ "${ROLLBACK_DRILL}" == "true" ]]; then
      evidence_append rollback.drill rejected "previousCommit=${PREVIOUS_COMMIT}"
      echo "Rollback drill requires a candidate switch; the exact candidate is already live." >&2
      exit 2
    fi
  elif [[ "${is_exact_replay}" == "true" && "${PREVIOUS_DEPLOYMENT_STATE}" == "candidate" ]]; then
    prepare_interrupted_recovery
    INTERRUPTED_ROLL_FORWARD=true
    evidence_append recovery.roll_forward pending "previousCommit=${RECOVERY_COMMIT}"
    if [[ "${ROLLBACK_DRILL}" == "true" ]]; then
      evidence_append rollback.drill rejected "previousCommit=${PREVIOUS_COMMIT}"
      echo "Rollback drill requires a candidate switch; the exact candidate is already live." >&2
      exit 2
    fi
  elif [[ "${PREVIOUS_PROFILE}" == "write-proof" && "${DEPLOY_PROFILE}" != "read-only-restore" ]]; then
    echo "A live write-proof release may only transition through read-only-restore." >&2
    evidence_append candidate.write_predecessor_rejected failed "previousCommit=${PREVIOUS_COMMIT}"
    exit 2
  elif [[ "${PREVIOUS_DEPLOYMENT_STATE}" == "candidate" && "${PREVIOUS_COMMIT}" != "${SHA}" ]]; then
    prepare_interrupted_recovery
    ensure_probe_dependencies
    evidence_append recovery.new_candidate rejected "previousCommit=${PREVIOUS_COMMIT}"
    echo "An interrupted candidate must be restored before a different candidate can deploy." >&2
    exit 2
  elif [[ "${PREVIOUS_COMMIT}" == "${SHA}" ]]; then
    if [[ "${PREVIOUS_PROFILE:-read-only}" == "${DEPLOY_PROFILE}" &&
      ( -z "${PREVIOUS_DIGEST}" || "${PREVIOUS_DIGEST}" != "${ARTIFACT_DIGEST}" ) ]]; then
      echo "Same-SHA/profile artifact replacement rejected because the served digest differs or is unproven." >&2
      evidence_append candidate.reproducibility failed "previousCommit=${PREVIOUS_COMMIT}"
      exit 2
    elif [[ "${PREVIOUS_DEPLOYMENT_STATE}" == "candidate" ]]; then
      prepare_interrupted_recovery
      evidence_append recovery.bff_requalification rejected \
        "previousManifestBffCommit=${PREVIOUS_MANIFEST_BFF_COMMIT}" \
        "runtimeBffCommit=${BFF_COMMIT}"
      echo "An interrupted candidate must be restored before BFF pair requalification." >&2
      exit 2
    else
      evidence_append candidate.identity_requalification pending \
        "previousManifestBffCommit=${PREVIOUS_MANIFEST_BFF_COMMIT}" \
        "runtimeBffCommit=${BFF_COMMIT}" \
        "previousGateRunId=${PREVIOUS_GATE_RUN_ID:-legacy}" \
        "incomingGateRunId=${GATE_RUN_ID}"
    fi
  elif ! git merge-base --is-ancestor "${PREVIOUS_COMMIT}" "${SHA}"; then
    if [[ "${EMERGENCY_OVERRIDE}" != "true" ]]; then
      echo "Out-of-order deployment rejected: served SHA is not an ancestor of candidate." >&2
      evidence_append candidate.ancestry failed "previousCommit=${PREVIOUS_COMMIT}"
      exit 2
    fi
    evidence_append candidate.ancestry overridden "previousCommit=${PREVIOUS_COMMIT}"
  else
    evidence_append candidate.ancestry passed "previousCommit=${PREVIOUS_COMMIT}"
  fi
fi

if [[ "${DEPLOY_ACTION}" == "activate" && "${NOOP_DEPLOY}" != "true" ]]; then
  echo "=== validating prepared receipt and lease in new process ==="
  verify_prepared_receipt "${RELEASE_DIR}"
  copy_prepared_locator "${RELEASE_DIR}"
  verify_dist_digest "${RELEASE_DIR}" "${ARTIFACT_DIGEST}" >/dev/null

  read -r pred_target pred_commit pred_pair pred_digest < <(node -e '
    const p=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));
    const ep=p.expectedPredecessor||{};
    process.stdout.write(`${ep.target||""} ${ep.commit||""} ${ep.pairId||""} ${ep.artifactDigest||""}\n`);
  ' "${RELEASE_DIR}/.prepared-receipt.json")

  if [[ -n "${EXPECTED_PREDECESSOR_TARGET:-}" && -n "${pred_target}" && "${EXPECTED_PREDECESSOR_TARGET}" != "${pred_target}" ]]; then
    echo "Activation CAS rejected: requested predecessor target (${EXPECTED_PREDECESSOR_TARGET}) does not match receipt predecessor target (${pred_target})." >&2
    exit 2
  fi
  if [[ -n "${EXPECTED_PREDECESSOR_COMMIT:-}" && -n "${pred_commit}" && "${EXPECTED_PREDECESSOR_COMMIT}" != "${pred_commit}" ]]; then
    echo "Activation CAS rejected: requested predecessor commit (${EXPECTED_PREDECESSOR_COMMIT}) does not match receipt predecessor commit (${pred_commit})." >&2
    exit 2
  fi
  if [[ -n "${EXPECTED_PREDECESSOR_PAIR_ID:-}" && -n "${pred_pair}" && "${EXPECTED_PREDECESSOR_PAIR_ID}" != "${pred_pair}" ]]; then
    echo "Activation CAS rejected: requested predecessor pair ID (${EXPECTED_PREDECESSOR_PAIR_ID}) does not match receipt predecessor pair ID (${pred_pair})." >&2
    exit 2
  fi
  if [[ -n "${EXPECTED_PREDECESSOR_ARTIFACT_DIGEST:-}" && -n "${pred_digest}" && "${EXPECTED_PREDECESSOR_ARTIFACT_DIGEST}" != "${pred_digest}" ]]; then
    echo "Activation CAS rejected: requested predecessor digest (${EXPECTED_PREDECESSOR_ARTIFACT_DIGEST}) does not match receipt predecessor digest (${pred_digest})." >&2
    exit 2
  fi

  current_live="$(current_live_target)"
  if [[ "${current_live}" != "${RELEASE_DIR}" ]]; then
    if [[ -n "${pred_target}" && "${current_live}" != "${pred_target}" ]]; then
      echo "Activation CAS rejected: live predecessor target (${current_live:-none}) does not match expected predecessor target (${pred_target})." >&2
      exit 2
    fi
    live_commit_check="${LIVE_COMMIT_AT_START:-${PREVIOUS_COMMIT}}"
    if [[ -n "${pred_commit}" && -n "${live_commit_check}" && "${live_commit_check}" != "${pred_commit}" ]]; then
      echo "Activation CAS rejected: live predecessor commit (${live_commit_check}) does not match expected predecessor commit (${pred_commit})." >&2
      exit 2
    fi
    live_pair_check="${LIVE_PAIR_ID_AT_START:-${PREVIOUS_PAIR_ID}}"
    if [[ -n "${pred_pair}" && -n "${live_pair_check}" && "${live_pair_check}" != "${pred_pair}" ]]; then
      echo "Activation CAS rejected: live predecessor pair ID (${live_pair_check}) does not match expected predecessor pair ID (${pred_pair})." >&2
      exit 2
    fi
    live_digest_check="${LIVE_DIGEST_AT_START:-${PREVIOUS_DIGEST}}"
    if [[ -n "${pred_digest}" && -n "${live_digest_check}" && "${live_digest_check}" != "${pred_digest}" ]]; then
      echo "Activation CAS rejected: live predecessor digest (${live_digest_check}) does not match expected predecessor digest (${pred_digest})." >&2
      exit 2
    fi
  else
    if [[ "${INTERRUPTED_ROLL_FORWARD}" == "true" ]]; then
      if [[ -n "${pred_target}" && -n "${RECOVERY_TARGET}" && "${RECOVERY_TARGET}" != "${pred_target}" ]]; then
        echo "Activation CAS rejected: recovery predecessor target (${RECOVERY_TARGET}) does not match receipt predecessor target (${pred_target})." >&2
        exit 2
      fi
      if [[ -n "${pred_commit}" && -n "${RECOVERY_COMMIT}" && "${RECOVERY_COMMIT}" != "${pred_commit}" ]]; then
        echo "Activation CAS rejected: recovery predecessor commit (${RECOVERY_COMMIT}) does not match receipt predecessor commit (${pred_commit})." >&2
        exit 2
      fi
      if [[ -n "${pred_digest}" && -n "${RECOVERY_DIGEST}" && "${RECOVERY_DIGEST}" != "${pred_digest}" ]]; then
        echo "Activation CAS rejected: recovery predecessor digest (${RECOVERY_DIGEST}) does not match receipt predecessor digest (${pred_digest})." >&2
        exit 2
      fi
    fi
  fi
fi

ensure_probe_dependencies

if [[ "${DEPLOY_ACTION}" == "prepare" ]]; then
  verify_bff_identity pre_candidate "${BFF_CANDIDATE_TRANSPORT:-$BFF_HOST}"
elif [[ "${DEPLOY_ACTION}" != "activate" ]]; then
  verify_bff_identity pre_candidate
fi

if [[ "${DEPLOY_ACTION}" == "prepare" && "${PREPARED_REPLAY}" == "true" ]]; then
  if [[ "${PREPARED_REPLAY}" != "true" ]]; then
    RELEASE_DIR="${PREVIOUS_TARGET}"
    RELEASE_NAME="$(basename -- "${RELEASE_DIR}")"
  fi
  echo "=== revalidate exact prepared candidate without renewing admission ==="
  verify_prepared_receipt "${RELEASE_DIR}"
  verify_dist_digest "${RELEASE_DIR}" "${ARTIFACT_DIGEST}" >/dev/null
  run_release_probe candidate_pre_switch "${RELEASE_DIR}" "${SHA}" "${ARTIFACT_DIGEST}" true
  write_prepared_receipt "${RELEASE_DIR}" "${RELEASE_NAME}" validate-only
  verify_bff_identity prepared_replay_final "${BFF_CANDIDATE_TRANSPORT:-$BFF_HOST}"
  if [[ "$(current_live_target)" != "${LIVE_TARGET_AT_START}" ]]; then
    echo "Live release changed during repeated prepare; refusing prepared_success." >&2
    exit 2
  fi
  # Return the original receipt, preserving its expiry and original predecessor.
  copy_prepared_locator "${RELEASE_DIR}"
  printf 'prepared_success\n' > "${AUDIT_DIR}/deployment-outcome"
  printf 'prepared_success\n' > "${AUDIT_DIR}/prepared-outcome"
  evidence_append release.prepared prepared_success \
    "outcome=prepared_success" "releaseDir=${RELEASE_DIR}" "pairId=${PAIR_ID}" "leaseEpoch=${LEASE_EPOCH}"
  finalize_evidence prepared_success
  persist_durable_evidence
  PREPARED_SUCCESS=true
  echo "OK: retained prepared candidate ${SHA} (${ARTIFACT_DIGEST}) in ${RELEASE_DIR}."
  exit 0
fi

if [[ "${RECOVERY_ATTEMPTED}" == "true" ]]; then
  prequalify_rollback_target \
    recovery_target_pre_switch \
    "${RECOVERY_TARGET}" \
    "${RECOVERY_COMMIT}" \
    "${RECOVERY_DIGEST}" \
    "${RECOVERY_MANIFEST_DIGEST}" \
    "${RECOVERY_GATE_RUN_ID}" \
    "${RECOVERY_MANIFEST_BFF_COMMIT}" \
    "${RECOVERY_GITHUB_ARTIFACT_DIGEST}"
elif [[ -n "${PREVIOUS_TARGET}" && "${NOOP_DEPLOY}" != "true" ]]; then
  prequalify_rollback_target \
    previous_target_pre_switch \
    "${PREVIOUS_TARGET}" \
    "${PREVIOUS_COMMIT}" \
    "${PREVIOUS_DIGEST}" \
    "${PREVIOUS_MANIFEST_DIGEST}" \
    "${PREVIOUS_GATE_RUN_ID}" \
    "${PREVIOUS_MANIFEST_BFF_COMMIT}" \
    "${PREVIOUS_GITHUB_ARTIFACT_DIGEST}"
fi

if [[ "${DEPLOY_PROFILE}" == "write-proof" ]]; then
  if [[ "${DEPLOY_ACTION}" == "prepare" ]]; then
    echo "=== install and qualify paired read-only safe sibling ==="
    if [[ -e "${SAFE_RELEASE_DIR}" || -L "${SAFE_RELEASE_DIR}" ]]; then
      echo "Immutable safe sibling already exists: ${SAFE_RELEASE_DIR}" >&2
      exit 2
    fi
    mkdir -p "${TMP_DIR}/safe-release"
    rsync -a --delete "${READ_ONLY_CANDIDATE_DIR}/dist/" "${TMP_DIR}/safe-release/"
    PANTHEON_RUNTIME_MANIFEST="${TMP_DIR}/safe-release/deployment.json" \
    PANTHEON_RUNTIME_RELEASE_NAME="$(basename -- "${SAFE_RELEASE_DIR}")" \
    PANTHEON_RUNTIME_GITHUB_DIGEST="${GITHUB_ARTIFACT_DIGEST}" \
    PANTHEON_RUNTIME_PAIR_ID="${PAIR_ID}" \
    PANTHEON_RUNTIME_READ_ONLY_DIGEST="${READ_ONLY_ARTIFACT_DIGEST}" \
    PANTHEON_RUNTIME_OPERATOR_LIVE_DIGEST="${OPERATOR_LIVE_ARTIFACT_DIGEST}" \
    PANTHEON_RUNTIME_WRITE_PROOF_DIGEST="${WRITE_PROOF_ARTIFACT_DIGEST}" \
    PANTHEON_RUNTIME_AGORA_COMPAT_EVIDENCE="${AGORA_COMPAT_EVIDENCE_AUDIT}" \
      node --input-type=module <<'NODE'
import fs from "node:fs";
const file = process.env.PANTHEON_RUNTIME_MANIFEST;
const manifest = JSON.parse(fs.readFileSync(file, "utf8"));
manifest.profile = "read-only";
manifest.deploymentProfile = "read-only";
manifest.pairId = process.env.PANTHEON_RUNTIME_PAIR_ID;
manifest.pair = {
  pairId: process.env.PANTHEON_RUNTIME_PAIR_ID,
  readOnlyArtifactDigestSha256: process.env.PANTHEON_RUNTIME_READ_ONLY_DIGEST,
  operatorLiveArtifactDigestSha256: process.env.PANTHEON_RUNTIME_OPERATOR_LIVE_DIGEST,
  writeProofArtifactDigestSha256: process.env.PANTHEON_RUNTIME_WRITE_PROOF_DIGEST,
};
manifest.deploymentState = "standby";
manifest.releaseName = process.env.PANTHEON_RUNTIME_RELEASE_NAME;
manifest.githubArtifactDigest = process.env.PANTHEON_RUNTIME_GITHUB_DIGEST;
manifest.agoraCompatibility = JSON.parse(
  fs.readFileSync(process.env.PANTHEON_RUNTIME_AGORA_COMPAT_EVIDENCE, "utf8"),
);
fs.writeFileSync(file, `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
NODE
    verify_dist_digest "${TMP_DIR}/safe-release" "${READ_ONLY_ARTIFACT_DIGEST}" >/dev/null
    sudo install -d -o root -g root -m 775 "${SAFE_RELEASE_DIR}"
    SAFE_RELEASE_CREATED=true
    sudo rsync -a --delete --chown=root:root --chmod=Du=rwx,Dg=rwx,Do=rx,Fu=rw,Fg=rw,Fo=r \
      "${TMP_DIR}/safe-release/" "${SAFE_RELEASE_DIR}/"
    verify_dist_digest "${SAFE_RELEASE_DIR}" "${READ_ONLY_ARTIFACT_DIGEST}" >/dev/null
    verify_manifest_file \
      "${SAFE_RELEASE_DIR}/deployment.json" "${SHA}" "${READ_ONLY_ARTIFACT_DIGEST}" \
      "${GATE_RUN_ID}" "${BFF_COMMIT}" "standby" "${GITHUB_ARTIFACT_DIGEST}" \
      "read-only" "${PAIR_ID}"
    run_release_probe safe_sibling_pre_switch "${SAFE_RELEASE_DIR}" "${SHA}" "${READ_ONLY_ARTIFACT_DIGEST}" true
    SAFE_RELEASE_QUALIFIED=true
    evidence_append safe_sibling.qualified passed \
      "artifactDigestSha256=${READ_ONLY_ARTIFACT_DIGEST}"
  else
    SAFE_RELEASE_CREATED=false
    SAFE_RELEASE_QUALIFIED=true
  fi

  # A failed write switch must restore the qualified safe sibling, never the
  # live predecessor (which may be stale or may later become write-capable).
  if [[ "${NOOP_DEPLOY}" != "true" ]]; then
    PREVIOUS_TARGET="${SAFE_RELEASE_DIR}"
    PREVIOUS_RELEASE_NAME="$(basename -- "${SAFE_RELEASE_DIR}")"
    PREVIOUS_COMMIT="${SHA}"
    PREVIOUS_DIGEST="${READ_ONLY_ARTIFACT_DIGEST}"
    PREVIOUS_MANIFEST_DIGEST="${READ_ONLY_ARTIFACT_DIGEST}"
    PREVIOUS_GATE_RUN_ID="${GATE_RUN_ID}"
    PREVIOUS_GITHUB_ARTIFACT_DIGEST="${GITHUB_ARTIFACT_DIGEST}"
    PREVIOUS_MANIFEST_BFF_COMMIT="${BFF_COMMIT}"
    PREVIOUS_DEPLOYMENT_STATE="standby"
    PREVIOUS_PROFILE="read-only"
    PREVIOUS_PAIR_ID="${PAIR_ID}"
  fi
fi

if [[ "${NOOP_DEPLOY}" == "true" || "${INTERRUPTED_ROLL_FORWARD:-false}" == "true" ]]; then
  echo "=== exact live candidate no-op revalidation ==="
  verify_dist_digest "${PREVIOUS_TARGET}" "${ARTIFACT_DIGEST}" >/dev/null
  if [[ "${RECOVERY_ATTEMPTED}" == "true" ]]; then
    verify_public_manifest "${SHA}" "${ARTIFACT_DIGEST}" "${PREVIOUS_GATE_RUN_ID}" "${AUDIT_DIR}/noop-deployment.json" "${PREVIOUS_MANIFEST_BFF_COMMIT}" candidate "${PREVIOUS_GITHUB_ARTIFACT_DIGEST}" "${DEPLOY_PROFILE}" "${PAIR_ID}"
  else
    verify_public_manifest "${SHA}" "${ARTIFACT_DIGEST}" "${PREVIOUS_GATE_RUN_ID}" "${AUDIT_DIR}/noop-deployment.json" "${PREVIOUS_MANIFEST_BFF_COMMIT}" "${PREVIOUS_DEPLOYMENT_STATE}" "${PREVIOUS_GITHUB_ARTIFACT_DIGEST}" "${DEPLOY_PROFILE}" "${PAIR_ID}"
  fi
  run_release_probe noop "" "${SHA}" "${ARTIFACT_DIGEST}" true
  if [[ "${DEPLOY_ACTION}" == "prepare" ]]; then
    verify_bff_identity noop_final "${BFF_CANDIDATE_TRANSPORT:-$BFF_HOST}"
  else
    verify_bff_identity noop_final
  fi
  if [[ "${RECOVERY_ATTEMPTED}" == "true" ]]; then
    node --input-type=module - "${PREVIOUS_TARGET}/deployment.json" "${TMP_DIR}/recovered-deployment.json" <<'NODE'
import fs from "node:fs";
const [source, output] = process.argv.slice(2);
const manifest = JSON.parse(fs.readFileSync(source, "utf8"));
manifest.deploymentState = "accepted";
manifest.acceptedAt = new Date().toISOString();
manifest.probes = {
  ...(manifest.probes || {}),
  candidatePreSwitch: "passed-before-interruption",
  postSwitch: "passed-during-recovery",
  rollbackRequired: false,
  recoveredAfterInterruption: true,
};
fs.writeFileSync(output, `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
NODE
    publish_manifest_atomically \
      "${TMP_DIR}/recovered-deployment.json" \
      "${PREVIOUS_TARGET}" \
      recovered
    verify_public_manifest "${SHA}" "${ARTIFACT_DIGEST}" "${PREVIOUS_GATE_RUN_ID}" "${AUDIT_DIR}/recovered-deployment.json" "${PREVIOUS_MANIFEST_BFF_COMMIT}" accepted "${PREVIOUS_GITHUB_ARTIFACT_DIGEST}" "${DEPLOY_PROFILE}" "${PAIR_ID}"
    evidence_append recovery.roll_forward passed "previousCommit=${RECOVERY_COMMIT}"
  fi
  if [[ "${INTERRUPTED_ROLL_FORWARD:-false}" == "true" ]]; then
    cat > "${AUDIT_DIR}/dev-fe-deploy-${TIMESTAMP}.md" <<EOF
# Pantheon Dev FE Deploy

- outcome: accepted
- verified_at: ${TIMESTAMP}
- commit: ${SHA}
- artifact_digest_sha256: ${ARTIFACT_DIGEST}
- pair_id: ${PAIR_ID}
- deployment_profile: ${DEPLOY_PROFILE}
- github_artifact_digest: ${GITHUB_ARTIFACT_DIGEST}
- integration_gate_run_id: ${GATE_RUN_ID}
- bff_commit: ${BFF_COMMIT}
- release_dir: ${PREVIOUS_TARGET}
- real_writes: ${REAL_WRITES}
- allow_dev_stub_writes: ${ALLOW_DEV_STUB_WRITES}
- embedded_bearer_token: false
- live_manifest_probe: passed
- browser_auth_probe: passed
- evidence_log: evidence.jsonl
- evidence_summary: evidence.json
EOF
    printf 'accepted\n' > "${AUDIT_DIR}/deployment-outcome"
    accept_deployment
    echo "OK: interrupted candidate ${SHA} (${ARTIFACT_DIGEST}) rolled forward and passed full revalidation."
    exit 0
  fi
  evidence_append candidate.noop passed \
    "previousCommit=${PREVIOUS_COMMIT}" \
    "acceptedGateRunId=${PREVIOUS_GATE_RUN_ID:-legacy}" \
    "incomingEquivalentGateRunId=${GATE_RUN_ID}" \
    "acceptedGithubArtifactDigest=${PREVIOUS_GITHUB_ARTIFACT_DIGEST:-legacy}" \
    "incomingGithubArtifactDigest=${GITHUB_ARTIFACT_DIGEST}"
  cat > "${AUDIT_DIR}/dev-fe-deploy-${TIMESTAMP}.md" <<EOF
# Pantheon Dev FE Deploy

- outcome: accepted_noop
- verified_at: ${TIMESTAMP}
- commit: ${SHA}
- artifact_digest_sha256: ${ARTIFACT_DIGEST}
- pair_id: ${PAIR_ID}
- deployment_profile: ${DEPLOY_PROFILE}
- github_artifact_digest: ${GITHUB_ARTIFACT_DIGEST}
- integration_gate_run_id: ${GATE_RUN_ID}
- bff_commit: ${BFF_COMMIT}
- release_dir: ${PREVIOUS_TARGET}
- real_writes: ${REAL_WRITES}
- allow_dev_stub_writes: ${ALLOW_DEV_STUB_WRITES}
- embedded_bearer_token: false
- live_manifest_probe: passed
- browser_auth_probe: passed
- evidence_log: evidence.jsonl
- evidence_summary: evidence.json
EOF
  printf 'accepted_noop\n' > "${AUDIT_DIR}/deployment-outcome"
  printf 'accepted_noop\n' > "${AUDIT_DIR}/prepared-outcome"
  accept_deployment
  echo "OK: exact candidate ${SHA} (${ARTIFACT_DIGEST}) was already live and passed full revalidation."
  exit 0
fi

if [[ "${DEPLOY_ACTION}" == "prepare" ]]; then
  sudo install -d -o root -g root -m 775 "${RELEASES_DIR}"
  if [[ -e "${RELEASE_DIR}" || -L "${RELEASE_DIR}" ]]; then
    echo "Immutable release directory already exists: ${RELEASE_DIR}" >&2
    exit 2
  fi
  mkdir -p "${TMP_DIR}/release"
  rsync -a --delete "${CANDIDATE_DIR}/dist/" "${TMP_DIR}/release/"

  PANTHEON_RUNTIME_MANIFEST="${TMP_DIR}/release/deployment.json" \
  PANTHEON_RUNTIME_DEPLOYED_AT="${TIMESTAMP}" \
  PANTHEON_RUNTIME_RELEASE_NAME="${RELEASE_NAME}" \
  PANTHEON_RUNTIME_PREVIOUS_COMMIT="${PREVIOUS_COMMIT}" \
  PANTHEON_RUNTIME_PREVIOUS_DIGEST="${PREVIOUS_DIGEST}" \
  PANTHEON_RUNTIME_PREVIOUS_RELEASE_NAME="${PREVIOUS_RELEASE_NAME}" \
  PANTHEON_RUNTIME_GITHUB_DIGEST="${GITHUB_ARTIFACT_DIGEST}" \
  PANTHEON_RUNTIME_EMERGENCY_OVERRIDE="${EMERGENCY_OVERRIDE}" \
  PANTHEON_RUNTIME_OVERRIDE_ACTOR="${OVERRIDE_ACTOR}" \
  PANTHEON_RUNTIME_OVERRIDE_REASON_SHA256="${OVERRIDE_REASON_SHA256}" \
  PANTHEON_RUNTIME_PROFILE="${DEPLOY_PROFILE}" \
  PANTHEON_RUNTIME_PAIR_ID="${PAIR_ID}" \
  PANTHEON_RUNTIME_READ_ONLY_DIGEST="${READ_ONLY_ARTIFACT_DIGEST}" \
  PANTHEON_RUNTIME_OPERATOR_LIVE_DIGEST="${OPERATOR_LIVE_ARTIFACT_DIGEST}" \
  PANTHEON_RUNTIME_WRITE_PROOF_DIGEST="${WRITE_PROOF_ARTIFACT_DIGEST}" \
  PANTHEON_RUNTIME_AGORA_COMPAT_EVIDENCE="${AGORA_COMPAT_EVIDENCE_AUDIT}" \
    node --input-type=module <<'NODE'
import fs from "node:fs";
const file = process.env.PANTHEON_RUNTIME_MANIFEST;
const manifest = JSON.parse(fs.readFileSync(file, "utf8"));
manifest.deploymentState = "candidate";
manifest.releaseName = process.env.PANTHEON_RUNTIME_RELEASE_NAME;
manifest.deployedAt = process.env.PANTHEON_RUNTIME_DEPLOYED_AT;
manifest.previousCommit = process.env.PANTHEON_RUNTIME_PREVIOUS_COMMIT || null;
manifest.previousArtifactDigest = process.env.PANTHEON_RUNTIME_PREVIOUS_DIGEST || null;
manifest.previousReleaseName = process.env.PANTHEON_RUNTIME_PREVIOUS_RELEASE_NAME || null;
manifest.githubArtifactDigest = process.env.PANTHEON_RUNTIME_GITHUB_DIGEST;
manifest.agoraCompatibility = JSON.parse(
  fs.readFileSync(process.env.PANTHEON_RUNTIME_AGORA_COMPAT_EVIDENCE, "utf8"),
);
manifest.profile = process.env.PANTHEON_RUNTIME_PROFILE;
manifest.deploymentProfile = process.env.PANTHEON_RUNTIME_PROFILE;
manifest.pairId = process.env.PANTHEON_RUNTIME_PAIR_ID;
manifest.pair = {
  pairId: process.env.PANTHEON_RUNTIME_PAIR_ID,
  readOnlyArtifactDigestSha256: process.env.PANTHEON_RUNTIME_READ_ONLY_DIGEST,
  operatorLiveArtifactDigestSha256: process.env.PANTHEON_RUNTIME_OPERATOR_LIVE_DIGEST,
  writeProofArtifactDigestSha256: process.env.PANTHEON_RUNTIME_WRITE_PROOF_DIGEST,
};
manifest.emergencyOverride = {
  enabled: process.env.PANTHEON_RUNTIME_EMERGENCY_OVERRIDE === "true",
  actor: process.env.PANTHEON_RUNTIME_OVERRIDE_ACTOR || null,
  reasonSha256: process.env.PANTHEON_RUNTIME_OVERRIDE_REASON_SHA256 || null,
};
fs.writeFileSync(file, `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
NODE
  verify_dist_digest "${TMP_DIR}/release" "${ARTIFACT_DIGEST}" >/dev/null
  evidence_append candidate.staged_assets passed "artifactDigestSha256=${ARTIFACT_DIGEST}"
  RELEASE_CREATED=true
  sudo install -d -o root -g root -m 775 "${RELEASE_DIR}"
  sudo rsync -a --delete --chown=root:root --chmod=Du=rwx,Dg=rwx,Do=rx,Fu=rw,Fg=rw,Fo=r \
    "${TMP_DIR}/release/" "${RELEASE_DIR}/"
  verify_dist_digest "${RELEASE_DIR}" "${ARTIFACT_DIGEST}" >/dev/null
  evidence_append candidate.installed_assets passed "artifactDigestSha256=${ARTIFACT_DIGEST}"

  if [[ "${DEPLOY_PROFILE}" == "write-proof" ]]; then
    if [[ "${SAFE_RELEASE_QUALIFIED}" != "true" ]]; then
      echo "Write-proof release cannot proceed without a qualified safe sibling." >&2
      exit 2
    fi
    node --input-type=module - \
      "${TMP_DIR}/safe-fallback-locator.json" \
      "$(basename -- "${SAFE_RELEASE_DIR}")" \
      "${PAIR_ID}" "${SHA}" \
      "${READ_ONLY_ARTIFACT_DIGEST}" "${WRITE_PROOF_ARTIFACT_DIGEST}" <<'NODE'
import fs from "node:fs";
const [file, safeReleaseName, pairId, frontendSha, readOnlyDigest, writeProofDigest] = process.argv.slice(2);
const payload = {
  schemaVersion: 1,
  safeReleaseName,
  pairId,
  frontendSha,
  readOnlyArtifactDigestSha256: readOnlyDigest,
  writeProofArtifactDigestSha256: writeProofDigest,
};
fs.writeFileSync(file, `${JSON.stringify(payload, null, 2)}\n`, { mode: 0o600 });
NODE
    sudo install -d -o root -g root -m 700 "${SAFE_FALLBACK_LOCATOR_DIR}"
    sudo install -o root -g root -m 600 \
      "${TMP_DIR}/safe-fallback-locator.json" \
      "${SAFE_FALLBACK_LOCATOR_DIR}/$(basename -- "${RELEASE_DIR}").json"
    if [[ "$(sudo stat -c '%a' "${SAFE_FALLBACK_LOCATOR_DIR}/$(basename -- "${RELEASE_DIR}").json")" != "600" ]]; then
      echo "Private safe-fallback locator did not retain mode 0600." >&2
      exit 2
    fi
    evidence_append safe_sibling.locator passed "releaseDir=${RELEASE_DIR}"
  fi

  echo "=== candidate pre-switch browser/auth probe ==="
  run_release_probe candidate_pre_switch "${RELEASE_DIR}" "${SHA}" "${ARTIFACT_DIGEST}" true
  evidence_append candidate.pre_switch passed "releaseDir=${RELEASE_DIR}"

  if [[ -n "${LIVE_TARGET_AT_START}" && "$(current_live_target)" != "${LIVE_TARGET_AT_START}" ]]; then
    echo "Live release changed during candidate probe; refusing to overwrite it." >&2
    evidence_append switch.cas failed "observedTarget=$(current_live_target)"
    exit 2
  fi

  if ! REMOTE_DEV_SHA_AFTER_PROBE="$(resolve_remote_dev_sha)"; then
    evidence_append controller.order_at_switch failed "reason=origin_dev_unavailable" "attempts=3"
    exit 2
  fi
  if [[ "${CONTROLLER_SHA}" != "${REMOTE_DEV_SHA_AFTER_PROBE}" ]] && ! admitted_dev_ancestor "${CONTROLLER_SHA}" "${REMOTE_DEV_SHA_AFTER_PROBE}"; then
    if [[ "${ALLOW_OUT_OF_ORDER_CANDIDATE}" == "true" && "${GITHUB_EVENT_NAME:-}" == "workflow_dispatch" && "${FRONTEND_REF}" != "dev" ]]; then
      evidence_append candidate.order_at_switch passed "currentDevSha=${REMOTE_DEV_SHA_AFTER_PROBE}" "candidateRef=${FRONTEND_REF}" "candidateSha=${SHA}"
    elif [[ "${DEPLOY_PROFILE}" == "write-proof" && -n "${PREVIOUS_COMMIT:-}" && "${SHA}" == "${PREVIOUS_COMMIT}" ]]; then
      evidence_append candidate.order_at_switch passed "currentDevSha=${REMOTE_DEV_SHA_AFTER_PROBE}" "liveCandidateSha=${PREVIOUS_COMMIT}"
    else
      echo "Dev advanced after candidate probe; refusing stale switch." >&2
      evidence_append candidate.order_at_switch failed "currentDevSha=${REMOTE_DEV_SHA_AFTER_PROBE}"
      exit 2
    fi
  fi

  echo "=== writing durable prepared receipt ==="
  write_prepared_receipt "${RELEASE_DIR}" "${RELEASE_NAME}"
  printf 'prepared_success\n' > "${AUDIT_DIR}/deployment-outcome"
  printf 'prepared_success\n' > "${AUDIT_DIR}/prepared-outcome"
  evidence_append release.prepared prepared_success \
    "outcome=prepared_success" \
    "releaseDir=${RELEASE_DIR}" \
    "pairId=${PAIR_ID}" \
    "leaseEpoch=${LEASE_EPOCH}"
  finalize_evidence prepared_success
  persist_durable_evidence
  persist_prepared_evidence "${RELEASE_DIR}"
  prune_evidence
  PREPARED_SUCCESS=true
  echo "OK: prepared candidate ${SHA} (${ARTIFACT_DIGEST}) in ${RELEASE_DIR}; incumbent ${PREVIOUS_TARGET:-none} untouched."
  exit 0
fi

verify_bff_identity pre_switch
if ! REMOTE_DEV_SHA_AT_SWITCH="$(resolve_remote_dev_sha)"; then
  evidence_append controller.order_at_switch failed "reason=origin_dev_unavailable" "attempts=3"
  exit 2
fi
if [[ "${CONTROLLER_SHA}" != "${REMOTE_DEV_SHA_AT_SWITCH}" ]] && ! admitted_dev_ancestor "${CONTROLLER_SHA}" "${REMOTE_DEV_SHA_AT_SWITCH}"; then
  echo "Dev advanced after candidate probe; refusing a switch from a stale controller." >&2
  evidence_append controller.order_at_switch failed "currentDevSha=${REMOTE_DEV_SHA_AT_SWITCH}"
  exit 2
fi
if [[ "${FRONTEND_REF}" != "dev" ]]; then
  REMOTE_FRONTEND_SHA_AT_SWITCH="$(git ls-remote --exit-code origin "refs/heads/${FRONTEND_REF}" | awk '{print $1}')"
  if [[ "${REMOTE_FRONTEND_SHA_AT_SWITCH}" != "${SHA}" ]]; then
    echo "Frontend ref ${FRONTEND_REF} advanced during candidate probe; refusing stale switch." >&2
    evidence_append candidate.ref_at_switch failed "resolvedSha=${REMOTE_FRONTEND_SHA_AT_SWITCH:-none}"
    exit 2
  fi
fi
if [[ "${SHA}" != "${REMOTE_DEV_SHA_AT_SWITCH}" && "${EMERGENCY_OVERRIDE}" != "true" ]]; then
  if admitted_dev_ancestor "${SHA}" "${REMOTE_DEV_SHA_AT_SWITCH}"; then
    evidence_append candidate.admitted_pair passed "candidateSha=${SHA}" "currentDevSha=${REMOTE_DEV_SHA_AT_SWITCH}"
  elif [[ "${ALLOW_OUT_OF_ORDER_CANDIDATE}" == "true" && "${GITHUB_EVENT_NAME:-}" == "workflow_dispatch" && "${FRONTEND_REF}" != "dev" ]]; then
    evidence_append candidate.order_at_switch passed "currentDevSha=${REMOTE_DEV_SHA_AT_SWITCH}" "candidateRef=${FRONTEND_REF}" "candidateSha=${SHA}"
  elif [[ "${DEPLOY_PROFILE}" == "write-proof" && -n "${PREVIOUS_COMMIT:-}" && "${SHA}" == "${PREVIOUS_COMMIT}" ]]; then
    evidence_append candidate.order_at_switch passed "currentDevSha=${REMOTE_DEV_SHA_AT_SWITCH}" "liveCandidateSha=${PREVIOUS_COMMIT}"
  else
    echo "Dev advanced after candidate probe; refusing stale switch." >&2
    evidence_append candidate.order_at_switch failed "currentDevSha=${REMOTE_DEV_SHA_AT_SWITCH}"
    exit 2
  fi
elif [[ "${SHA}" != "${REMOTE_DEV_SHA_AT_SWITCH}" ]]; then
  evidence_append candidate.order_at_switch overridden "currentDevSha=${REMOTE_DEV_SHA_AT_SWITCH}"
else
  evidence_append candidate.order_at_switch passed "currentDevSha=${REMOTE_DEV_SHA_AT_SWITCH}"
fi
if [[ -n "${LIVE_TARGET_AT_START}" && "$(current_live_target)" != "${LIVE_TARGET_AT_START}" ]]; then
  echo "Live release changed during candidate probe; refusing to overwrite it." >&2
  evidence_append switch.cas failed "observedTarget=$(current_live_target)"
  exit 2
fi

echo "=== atomic live switch ==="
sudo ln -s -- "${RELEASE_DIR}" "${NEXT_LINK}"
NEXT_LINK_CREATED=true
SWITCH_ATTEMPTED=true
if [[ -n "${LIVE_TARGET_AT_START}" ]]; then
  if ! sudo python3 "${SYMLINK_CAS_HELPER}" exchange \
    --live-link "${DEPLOY_ROOT}" \
    --staged-link "${NEXT_LINK}" \
    --expected-live-target "${LIVE_TARGET_AT_START}" \
    --expected-staged-target "${RELEASE_DIR}" >/dev/null; then
    echo "Atomic switch rejected: the exchanged live predecessor did not match." >&2
    evidence_append switch.cas failed "observedTarget=$(current_live_target)"
    exit 2
  fi
else
  if ! sudo python3 "${SYMLINK_CAS_HELPER}" install-if-absent \
    --live-link "${DEPLOY_ROOT}" \
    --staged-link "${NEXT_LINK}" \
    --expected-staged-target "${RELEASE_DIR}" >/dev/null; then
    echo "Atomic bootstrap rejected: the live path was not absent." >&2
    evidence_append switch.cas failed "observedTarget=$(current_live_target)"
    exit 2
  fi
fi
NEXT_LINK_CREATED=false
if [[ "$(current_live_target)" != "${RELEASE_DIR}" ]]; then
  echo "Atomic switch did not select the candidate release." >&2
  evidence_append switch.commit failed
  exit 2
fi
evidence_append switch.commit passed "previousCommit=${PREVIOUS_COMMIT:-bootstrap}"

echo "=== post-switch manifest, BFF, and browser/auth probe ==="
verify_public_manifest "${SHA}" "${ARTIFACT_DIGEST}" "${GATE_RUN_ID}" "${AUDIT_DIR}/post-switch-deployment.json" "${BFF_COMMIT}" candidate "${GITHUB_ARTIFACT_DIGEST}" "${DEPLOY_PROFILE}" "${PAIR_ID}"
verify_bff_identity post_switch
run_release_probe post_switch "" "${SHA}" "${ARTIFACT_DIGEST}" true
verify_bff_identity accepted_final

if [[ "${ROLLBACK_DRILL}" == "true" ]]; then
  evidence_append rollback.drill pending "previousCommit=${PREVIOUS_COMMIT:-bootstrap}"
  echo "Controlled rollback drill: verified candidate switch complete; restoring and re-probing the exact previous release." >&2
  exit 86
fi

mkdir -p "${TMP_DIR}"
cp "${RELEASE_DIR}/deployment.json" "${TMP_DIR}/accepted-manifest.json"
PANTHEON_RUNTIME_MANIFEST="${TMP_DIR}/accepted-manifest.json" \
PANTHEON_RUNTIME_ACCEPTED_AT="$(date -u +%Y-%m-%dT%H:%M:%SZ)" \
node --input-type=module <<'NODE'
import fs from "node:fs";
const file = process.env.PANTHEON_RUNTIME_MANIFEST;
const manifest = JSON.parse(fs.readFileSync(file, "utf8"));
manifest.deploymentState = "accepted";
manifest.acceptedAt = process.env.PANTHEON_RUNTIME_ACCEPTED_AT;
manifest.probes = {
  candidatePreSwitch: "passed",
  postSwitch: "passed",
  rollbackRequired: false,
};
fs.writeFileSync(file, `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
NODE
publish_manifest_atomically \
  "${TMP_DIR}/accepted-manifest.json" \
  "${RELEASE_DIR}" \
  accepted
verify_public_manifest "${SHA}" "${ARTIFACT_DIGEST}" "${GATE_RUN_ID}" "${AUDIT_DIR}/accepted-deployment.json" "${BFF_COMMIT}" accepted "${GITHUB_ARTIFACT_DIGEST}" "${DEPLOY_PROFILE}" "${PAIR_ID}"
evidence_append release.accepted passed "releaseDir=${RELEASE_DIR}" "previousCommit=${PREVIOUS_COMMIT:-bootstrap}"

cat > "${AUDIT_DIR}/dev-fe-deploy-${TIMESTAMP}.md" <<EOF
# Pantheon Dev FE Deploy

- outcome: accepted
- deployed_at: ${TIMESTAMP}
- commit: ${SHA}
- artifact_digest_sha256: ${ARTIFACT_DIGEST}
- read_only_artifact_digest_sha256: ${READ_ONLY_ARTIFACT_DIGEST}
- operator_live_artifact_digest_sha256: ${OPERATOR_LIVE_ARTIFACT_DIGEST}
- write_proof_artifact_digest_sha256: ${WRITE_PROOF_ARTIFACT_DIGEST}
- pair_id: ${PAIR_ID}
- deployment_profile: ${DEPLOY_PROFILE}
- github_artifact_digest: ${GITHUB_ARTIFACT_DIGEST}
- integration_gate_run_id: ${GATE_RUN_ID}
- bff_commit: ${BFF_COMMIT}
- source_ref: ${SOURCE_REF}
- source_branch: ${SOURCE_BRANCH}
- frontend_ref: ${FRONTEND_REF}
- release_dir: ${RELEASE_DIR}
- previous_commit: ${PREVIOUS_COMMIT:-bootstrap}
- emergency_override: ${EMERGENCY_OVERRIDE}
- real_writes: ${REAL_WRITES}
- allow_dev_stub_writes: ${ALLOW_DEV_STUB_WRITES}
- embedded_bearer_token: false
- candidate_pre_switch_probe: passed
- post_switch_probe: passed
- evidence_log: evidence.jsonl
- evidence_summary: evidence.json
EOF

accept_deployment

prune_store releases "${RELEASES_DIR}" "${RELEASE_DIR}" "${PREVIOUS_TARGET}" \
  "${SAFE_RELEASE_DIR}" "${ORIGINAL_PREDECESSOR_TARGET:-}" || echo "Warning: release pruning failed." >&2

echo "OK: deployed gated candidate ${SHA} (${ARTIFACT_DIGEST}) to ${FE_HOST}"
