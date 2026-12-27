// RC6 WP6.3 (problem-register.md L2075): pure DOM/assertion helpers and bounded
// read-only drawer runner for /management/data-sources checks in the hosted
// management crawl (scripts/accept-management-hosted-production.mjs).
//
// Strict boundaries:
// - Pure module: zero Node I/O, zero Playwright imports.
// - Read-only GET-only drawer checks; at most MAX_DATA_SOURCE_DRAWERS (2) drawers.
// - Zero secrets, tokens, full API payloads, or raw upstream reason strings in
//   the returned summary (bounded sanitized codes and flags only).

export const MAX_DATA_SOURCE_DRAWERS = 2;
export const EXACT_DGBAS_SOURCE_ID = "collector-tw-macro-dgbas";
export const EXACT_NDC_SOURCE_ID = "collector-tw-macro-ndc";
export const NDC_FRESHNESS_TOLERANCE_SECONDS = 86_400; // 24h tolerance; catches 31.9d vs ~10d regressions.
export const FUTURE_TIMESTAMP_TOLERANCE_SECONDS = 86_400;

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

export const DRAWER_HONESTY_PATTERNS = Object.freeze([
  Object.freeze({ id: "data_source_drawer_raw_object", pattern: /\[object Object\]/ }),
  Object.freeze({ id: "data_source_drawer_raw_undefined", pattern: /\bundefined\b/ }),
  Object.freeze({ id: "data_source_drawer_raw_nan", pattern: /\bNaN\b/ }),
  Object.freeze({ id: "data_source_drawer_invalid_date", pattern: /Invalid Date/ }),
]);

const ALLOWED_HONESTY_CODES = new Set(DRAWER_HONESTY_PATTERNS.map((rule) => rule.id));

const DGBAS_PATTERN = /collector-tw-macro-dgbas|\bdgbas\b/i;
const NDC_PATTERN = /collector-tw-macro-ndc|\bndc\b/i;
const NOT_OFFERED_PATTERN = /\bnot offered\b|未提供/i;
const RUNNING_OR_HEALTHY_BADGE_PATTERN = /^(?:healthy|fresh|ok|running|enabled|正常|健康|運作中|執行中|已啟用)$/i;
const DRAWER_RUNNING_STATUS_PATTERN = /\b(?:running|healthy|active)\b|運作中|執行中/i;
const LAST_RECORD_LABEL_PATTERN = /^(?:last records? received|最後收到資料時間)\s*[:：]?$/i;
const LAST_SUCCESS_FALLBACK_LABEL_PATTERN = /^(?:last ingest success|最後成功擷取時間)\s*[:：]?$/i;
const NO_REASON_PATTERN = /did not report a reason|未回報原因/i;
const HOST_REASON_PATTERN = /(?:host reason[ \t\u00a0\u3000]*[:：]|主機回報原因[ \t\u00a0\u3000]*[:：])[ \t\u00a0\u3000]*([^\r\n]*)/i;
const PLACEHOLDER_REASONS = new Set(["", "—", "-", "null", "undefined", "none", "n/a"]);
const READABLE_TOKEN_PATTERN = /[A-Za-z0-9\u4e00-\u9fff]/;

// --- Pure matchers & parsers -------------------------------------------------

function sanitizeSourceId(value) {
  const cleaned = String(value ?? "").replace(/\s+/g, " ").trim().slice(0, 120);
  return cleaned || "";
}

function sanitizeIdentityField(value) {
  const cleaned = sanitizeSourceId(value);
  if (!cleaned || cleaned === "—" || cleaned === "-" || cleaned === "未回報") return "";
  return cleaned;
}

function rowIdentityFields(row) {
  if (!row || typeof row !== "object") return [];
  return [row.sourceId, row.connectorId, row.providerLabel, row.provider, row.definitionId]
    .map(sanitizeIdentityField)
    .filter(Boolean);
}

export function isExactDgbasSource(row) {
  if (!row || typeof row !== "object") return false;
  const id = sanitizeIdentityField(row.sourceId) || sanitizeIdentityField(row.connectorId);
  return id.toLowerCase() === EXACT_DGBAS_SOURCE_ID;
}

export function isExactNdcSource(row) {
  if (!row || typeof row !== "object") return false;
  const id = sanitizeIdentityField(row.sourceId) || sanitizeIdentityField(row.connectorId);
  return id.toLowerCase() === EXACT_NDC_SOURCE_ID;
}

function extractStatusWithoutHostReason(text) {
  return String(text ?? "")
    .replace(/(?:host reason[ \t\u00a0\u3000]*[:：]|主機回報原因[ \t\u00a0\u3000]*[:：])[^\r\n]*/gi, "")
    .trim();
}

export function isDgbasSource(row) {
  return rowIdentityFields(row).some((field) => DGBAS_PATTERN.test(field));
}

export function isNotOfferedTableRow(row) {
  if (!row || typeof row !== "object") return false;
  return (
    Boolean(row.hasNotOfferedBadge) ||
    NOT_OFFERED_PATTERN.test(extractStatusWithoutHostReason(row.healthCellText || ""))
  );
}

export function isNdcSource(row) {
  return rowIdentityFields(row).some((field) => NDC_PATTERN.test(field));
}

export function extractHostReason(text) {
  const raw = String(text ?? "").trim();
  if (!raw || NO_REASON_PATTERN.test(raw)) return "";
  const match = raw.match(HOST_REASON_PATTERN);
  if (!match) return "";
  const reason = match[1].trim();
  if (reason.length < 2 || PLACEHOLDER_REASONS.has(reason.toLowerCase())) return "";
  return reason;
}

export function hasNonEmptyHostReason(text) {
  return Boolean(extractHostReason(text));
}

export function parseAgeSeconds(ageText) {
  const raw = String(ageText ?? "").trim();
  if (!raw || raw === "—" || raw === "-") return null;
  const match = raw.match(/^([+-]?\d+(?:\.\d+)?)\s*(s|m|h|d)(?:\s+ago)?$/i);
  if (!match) return null;
  const value = Number(match[1]);
  if (!Number.isFinite(value)) return null;
  const unit = match[2].toLowerCase();
  if (unit === "s") return value;
  if (unit === "m") return value * 60;
  if (unit === "h") return value * 3600;
  if (unit === "d") return value * 86_400;
  return null;
}

function isValidCalendarDate(year, month, day, hour = 0, minute = 0, second = 0) {
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  if (hour < 0 || hour > 23 || minute < 0 || minute > 59 || second < 0 || second > 59) return false;
  const d = new Date(Date.UTC(year, month - 1, day, hour, minute, second));
  return (
    d.getUTCFullYear() === year &&
    d.getUTCMonth() === month - 1 &&
    d.getUTCDate() === day &&
    d.getUTCHours() === hour &&
    d.getUTCMinutes() === minute &&
    d.getUTCSeconds() === second
  );
}

export function parseLastRecordTimestampMs(text) {
  const raw = String(text ?? "").trim();
  if (!raw || raw === "—" || raw === "-") return null;

  // Format: "YYYY-MM-DD HH:MM:SS" (DataSourceDetailDrawer formatTime) -> treat as UTC.
  const spaceDt = raw.match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})(?:\.\d+)?$/);
  if (spaceDt) {
    const [, y, mo, d, h, mi, s] = spaceDt;
    const nums = [y, mo, d, h, mi, s].map(Number);
    if (!isValidCalendarDate(...nums)) return null;
    return Date.UTC(nums[0], nums[1] - 1, nums[2], nums[3], nums[4], nums[5]);
  }

  // Format: ISO-8601 with explicit timezone ("Z" or "+/-HH:MM" / "+/-HHMM").
  const isoTz = raw.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})$/i);
  if (isoTz) {
    const [, y, mo, d, h, mi, s] = isoTz;
    if (!isValidCalendarDate(Number(y), Number(mo), Number(d), Number(h), Number(mi), Number(s))) return null;
    const parsed = Date.parse(raw);
    return Number.isFinite(parsed) ? parsed : null;
  }

  // Format: "YYYY-MM-DD" date only -> treat as UTC midnight.
  const dateOnly = raw.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (dateOnly) {
    const [, y, mo, d] = dateOnly;
    if (!isValidCalendarDate(Number(y), Number(mo), Number(d))) return null;
    return Date.UTC(Number(y), Number(mo) - 1, Number(d));
  }

  return null;
}

export function selectDataSourceDrawerTargets(rows, maxDrawers = MAX_DATA_SOURCE_DRAWERS) {
  const limit = Math.max(0, Math.min(Number(maxDrawers) || 0, MAX_DATA_SOURCE_DRAWERS));
  if (!Array.isArray(rows) || rows.length === 0 || limit === 0) return [];

  const indexed = rows
    .map((row, fallbackIndex) => ({
      row,
      rowIndex: typeof row?.rowIndex === "number" ? row.rowIndex : fallbackIndex,
    }))
    .filter(({ row }) => row && typeof row === "object");

  if (indexed.length === 0) return [];

  const pickBest = (predicate, excludeIndices = null) => {
    const matches = indexed.filter(
      ({ row, rowIndex }) => (!excludeIndices || !excludeIndices.has(rowIndex)) && predicate(row),
    );
    if (matches.length === 0) return null;
    return matches.find(({ row }) => row.hasViewButton !== false) || matches[0];
  };

  // Tiered matching ensures exact canonical IDs always beat sourceId pattern
  // matches, which always beat fallback identity fields, even when View is missing.
  const pickTiered = (tiers, excludeIndices = null) => {
    for (const tier of tiers) {
      const match = pickBest(tier, excludeIndices);
      if (match) return match;
    }
    return null;
  };

  const dgbasTiers = [
    (row) => isExactDgbasSource(row),
    (row) => DGBAS_PATTERN.test(sanitizeIdentityField(row?.sourceId)),
    (row) => isDgbasSource(row),
  ];
  const ndcTiers = [
    (row) => isExactNdcSource(row),
    (row) => NDC_PATTERN.test(sanitizeIdentityField(row?.sourceId)),
    (row) => isNdcSource(row),
  ];

  const dgbasTarget = pickTiered(dgbasTiers);
  const ndcTarget = pickTiered(ndcTiers);

  let notOfferedTarget = dgbasTarget;
  if (!notOfferedTarget) {
    const excludeNdc = ndcTarget ? new Set([ndcTarget.rowIndex]) : null;
    notOfferedTarget = pickBest(isNotOfferedTableRow, excludeNdc) || pickBest(isNotOfferedTableRow);
  }

  const selected = [];
  const byRowIndex = new Map();

  const assignRole = (entry, role) => {
    if (!entry) return;
    const existing = byRowIndex.get(entry.rowIndex);
    if (existing) {
      if (!existing.roles.includes(role)) {
        existing.roles.push(role);
        existing.role = existing.roles.join("+");
      }
      return;
    }
    if (selected.length >= limit) return;
    const target = {
      role,
      roles: [role],
      rowIndex: entry.rowIndex,
      sourceId: sanitizeSourceId(entry.row.sourceId),
      hasViewButton: entry.row.hasViewButton !== false,
      row: entry.row,
    };
    byRowIndex.set(entry.rowIndex, target);
    selected.push(target);
  };

  assignRole(notOfferedTarget, "dgbas_not_offered");
  assignRole(ndcTarget, "ndc_freshness");

  // Fallback: if neither matched, open 1 sample drawer for dataset/honesty verification.
  if (selected.length === 0) {
    assignRole(indexed.find(({ row }) => row.hasViewButton !== false) || indexed[0], "datasets_sample");
  }

  return selected;
}

// --- Pure assertion evaluators -----------------------------------------------

function pushUnique(list, code) {
  if (!list.includes(code)) list.push(code);
}

export function checkNotOfferedSource({ row, drawer } = {}) {
  const violations = [];
  const tableNotOffered = isNotOfferedTableRow(row);
  const hasExplicitBadgeList = Array.isArray(row?.healthBadges) && row.healthBadges.length > 0;
  const tableHasRunningOrHealthy =
    (typeof row?.hasRunningOrHealthyBadge === "boolean" && row.hasRunningOrHealthyBadge) ||
    (hasExplicitBadgeList
      ? row.healthBadges.some((badge) => RUNNING_OR_HEALTHY_BADGE_PATTERN.test(String(badge || "").trim()))
      : DRAWER_RUNNING_STATUS_PATTERN.test(extractStatusWithoutHostReason(row?.healthCellText || "")));

  if (!tableNotOffered || tableHasRunningOrHealthy) {
    pushUnique(violations, "data_source_dgbas_table_not_offered_missing");
  }

  const tableReasonSource =
    typeof row?.healthReasonText === "string" && row.healthReasonText.length > 0
      ? row.healthReasonText
      : typeof row?.healthCellText === "string"
        ? row.healthCellText
        : String(row?.text ?? "");
  const tableReasonOk = hasNonEmptyHostReason(tableReasonSource);
  if (!tableReasonOk) {
    pushUnique(violations, "data_source_dgbas_table_reason_missing");
  }

  const drawerBannerVisible = Boolean(drawer?.notOfferedBannerPresent) && drawer?.notOfferedBannerVisible !== false;
  const drawerBannerStatusText = extractStatusWithoutHostReason(drawer?.notOfferedBannerText || "");
  const drawerBannerStatusNotOffered =
    drawerBannerVisible &&
    NOT_OFFERED_PATTERN.test(drawerBannerStatusText) &&
    !DRAWER_RUNNING_STATUS_PATTERN.test(drawerBannerStatusText);
  const drawerReasonOk = drawerBannerVisible && hasNonEmptyHostReason(drawer?.notOfferedBannerText || "");

  if (!drawerBannerVisible) {
    pushUnique(violations, "data_source_drawer_not_offered_missing");
  } else {
    if (!drawerBannerStatusNotOffered) {
      pushUnique(violations, "data_source_drawer_not_offered_status_invalid");
    }
    if (!drawerReasonOk) {
      pushUnique(violations, "data_source_drawer_not_offered_reason_empty");
    }
  }

  return {
    pass: violations.length === 0,
    tableNotOffered,
    tableHasRunningOrHealthy,
    tableReasonOk,
    drawerBannerPresent: drawerBannerVisible,
    drawerNotOfferedStatusOk: drawerBannerStatusNotOffered,
    drawerReasonOk,
    violations,
  };
}

function areNonEmptyDatasetsReadable(datasetsText) {
  const raw = String(datasetsText ?? "").trim();
  if (!raw || raw === "—" || raw === "-") return false;
  if (/\[object Object\]|\{[^}]*\}|\bundefined\b|\bNaN\b|Invalid Date/.test(raw)) return false;
  const parts = raw.split(" / ").map((part) => part.trim());
  if (parts.some((part) => !part || !READABLE_TOKEN_PATTERN.test(part))) return false;
  return true;
}

export function checkDrawerDatasetsAndHonesty(
  drawer,
  {
    tableDatasetsText = "",
    tableHasDatasets,
    tableDatasetsReadable,
    tableHonestyViolationCodes,
    tableDatasetsScannedInPage = false,
  } = {},
) {
  const violations = [];
  const text = String(drawer?.text ?? "");

  for (const rule of DRAWER_HONESTY_PATTERNS) {
    if (rule.pattern.test(text)) pushUnique(violations, rule.id);
  }
  if (Array.isArray(drawer?.honestyViolationCodes)) {
    for (const code of drawer.honestyViolationCodes) {
      if (ALLOWED_HONESTY_CODES.has(code)) pushUnique(violations, code);
    }
  }

  const rawTableDatasets = String(tableDatasetsText || drawer?.tableDatasetsText || "").trim();
  const resolvedTableHasDatasets = tableDatasetsScannedInPage
    ? Boolean(tableHasDatasets)
    : Boolean(rawTableDatasets) && rawTableDatasets !== "—" && rawTableDatasets !== "-";

  let datasetsPresent = false;
  let datasetsReadable = true;

  if (drawer?.datasetsScannedInPage) {
    datasetsPresent = Boolean(drawer.datasetsPresent);
    const datasetsEmpty = Boolean(drawer.datasetsEmpty);
    const datasetsIsDash = Boolean(drawer.datasetsIsDash);
    if (!datasetsPresent) {
      datasetsReadable = false;
      pushUnique(violations, "data_source_drawer_datasets_missing");
    } else if (datasetsEmpty) {
      datasetsReadable = false;
      pushUnique(violations, "data_source_drawer_datasets_unreadable");
    } else if (datasetsIsDash) {
      if (resolvedTableHasDatasets) {
        datasetsReadable = false;
        pushUnique(violations, "data_source_drawer_datasets_missing");
      } else {
        datasetsReadable = true;
      }
    } else {
      datasetsReadable = Boolean(drawer.datasetsReadable);
      if (!datasetsReadable) {
        pushUnique(violations, "data_source_drawer_datasets_unreadable");
      }
    }
  } else {
    const rawDrawerDatasets = String(drawer?.datasetsText ?? "").trim();
    datasetsPresent =
      typeof drawer?.datasetsPresent === "boolean" ? drawer.datasetsPresent : rawDrawerDatasets.length > 0;
    const drawerIsDash = rawDrawerDatasets === "—" || rawDrawerDatasets === "-";

    if (rawDrawerDatasets) {
      for (const rule of DRAWER_HONESTY_PATTERNS) {
        if (rule.pattern.test(rawDrawerDatasets)) pushUnique(violations, rule.id);
      }
    }

    if (!datasetsPresent) {
      datasetsReadable = false;
      pushUnique(violations, "data_source_drawer_datasets_missing");
    } else if (!rawDrawerDatasets) {
      datasetsReadable = false;
      pushUnique(violations, "data_source_drawer_datasets_unreadable");
    } else if (drawerIsDash) {
      if (resolvedTableHasDatasets) {
        datasetsReadable = false;
        pushUnique(violations, "data_source_drawer_datasets_missing");
      } else {
        datasetsReadable = true;
      }
    } else {
      datasetsReadable = areNonEmptyDatasetsReadable(rawDrawerDatasets);
      if (!datasetsReadable) {
        pushUnique(violations, "data_source_drawer_datasets_unreadable");
      }
    }
  }

  let resolvedTableDatasetsReadable = true;
  if (tableDatasetsScannedInPage) {
    resolvedTableDatasetsReadable = !resolvedTableHasDatasets || Boolean(tableDatasetsReadable);
    if (Array.isArray(tableHonestyViolationCodes)) {
      for (const code of tableHonestyViolationCodes) {
        if (ALLOWED_HONESTY_CODES.has(code)) pushUnique(violations, code);
      }
    }
  } else {
    resolvedTableDatasetsReadable = !resolvedTableHasDatasets || areNonEmptyDatasetsReadable(rawTableDatasets);
    if (rawTableDatasets) {
      for (const rule of DRAWER_HONESTY_PATTERNS) {
        if (rule.pattern.test(rawTableDatasets)) pushUnique(violations, rule.id);
      }
    }
  }

  if (!resolvedTableDatasetsReadable) {
    pushUnique(violations, "data_source_drawer_datasets_unreadable");
  }

  return {
    pass: violations.length === 0,
    datasetsPresent,
    datasetsReadable,
    tableDatasetsReadable: resolvedTableDatasetsReadable,
    violations,
  };
}

export function checkNdcFreshness(
  drawer,
  { nowMs = Date.now(), toleranceSeconds = NDC_FRESHNESS_TOLERANCE_SECONDS } = {},
) {
  const violations = [];
  const lastRecordPresent = Boolean(drawer?.lastRecordPresent);
  if (!lastRecordPresent) {
    pushUnique(violations, "data_source_ndc_last_record_missing");
    return {
      pass: false,
      lastRecordPresent: false,
      lastRecordLabelOk: false,
      ageSeconds: null,
      expectedAgeSeconds: null,
      violations,
    };
  }

  const rawLabel = String(drawer?.lastRecordLabel ?? "").trim();
  const lastRecordLabelOk = LAST_RECORD_LABEL_PATTERN.test(rawLabel);
  if (!lastRecordLabelOk) {
    if (LAST_SUCCESS_FALLBACK_LABEL_PATTERN.test(rawLabel)) {
      pushUnique(violations, "data_source_ndc_last_record_label_fallback");
    } else {
      pushUnique(violations, "data_source_ndc_last_record_label_invalid");
    }
  }

  const lastRecordMs = parseLastRecordTimestampMs(drawer?.lastRecordValue);
  if (lastRecordMs === null) {
    pushUnique(violations, "data_source_ndc_last_record_unparseable");
  }

  const ageSeconds = parseAgeSeconds(drawer?.ageText);
  if (ageSeconds === null) {
    pushUnique(violations, "data_source_ndc_age_missing_or_unparseable");
  } else if (ageSeconds < 0) {
    pushUnique(violations, "data_source_ndc_age_invalid");
  }

  let expectedAgeSeconds = null;
  if (lastRecordMs !== null) {
    expectedAgeSeconds = (nowMs - lastRecordMs) / 1000;
    if (expectedAgeSeconds < -FUTURE_TIMESTAMP_TOLERANCE_SECONDS) {
      pushUnique(violations, "data_source_ndc_last_record_in_future");
    } else if (
      ageSeconds !== null &&
      ageSeconds >= 0 &&
      ageSeconds > Math.max(0, expectedAgeSeconds) + toleranceSeconds
    ) {
      pushUnique(violations, "data_source_ndc_freshness_contradicts_last_record");
    }
  }

  return {
    pass: violations.length === 0,
    lastRecordPresent,
    lastRecordLabelOk,
    ageSeconds: ageSeconds !== null ? Math.round(ageSeconds) : null,
    expectedAgeSeconds: expectedAgeSeconds !== null ? Math.round(expectedAgeSeconds) : null,
    violations,
  };
}

function normalizeRoles(item) {
  if (Array.isArray(item?.roles) && item.roles.length > 0) {
    return [...new Set(item.roles.map((r) => String(r || "").trim()).filter(Boolean))];
  }
  const parts = String(item?.role || "datasets_sample")
    .split("+")
    .map((r) => r.trim())
    .filter(Boolean);
  return parts.length > 0 ? [...new Set(parts)] : ["datasets_sample"];
}

export function evaluateDataSourceDetailChecks({
  rows = [],
  openedDrawers = [],
  nowMs = Date.now(),
  nonGetRequestCount = 0,
  tableExtractError = false,
} = {}) {
  const safeNonGetCount = Math.max(0, Number(nonGetRequestCount) || 0);
  if (tableExtractError) {
    const errorViolations = ["data_source_drawer_check_error"];
    if (safeNonGetCount > 0) pushUnique(errorViolations, "data_source_drawer_non_get_request");
    return {
      checked: false,
      reason: "drawer_check_error",
      maxDrawers: MAX_DATA_SOURCE_DRAWERS,
      drawersOpened: 0,
      nonGetRequestCount: safeNonGetCount,
      pass: false,
      checks: [],
      violations: errorViolations,
    };
  }

  const safeRows = Array.isArray(rows) ? rows : [];
  const bounded = (Array.isArray(openedDrawers) ? openedDrawers : []).slice(0, MAX_DATA_SOURCE_DRAWERS);
  const violations = [];
  const checks = [];

  for (const item of bounded) {
    const itemRoles = normalizeRoles(item);
    const role = itemRoles.length === 1 ? itemRoles[0] : itemRoles.join("+");
    const row = item?.row || null;
    const drawer = item?.drawer || null;
    const expectedSourceId = sanitizeSourceId(item?.sourceId || row?.sourceId);
    const actualDrawerSourceId = sanitizeSourceId(drawer?.sourceId);
    const sourceId = expectedSourceId || actualDrawerSourceId;
    const itemViolations = [];

    if (!drawer || !drawer.open) {
      if (drawer?.missingViewButton || row?.hasViewButton === false) {
        pushUnique(itemViolations, "data_source_view_button_missing");
      } else {
        pushUnique(itemViolations, "data_source_drawer_failed_to_open");
      }
      checks.push({
        role,
        roles: itemRoles,
        sourceId,
        opened: false,
        pass: false,
        violations: itemViolations.slice(0, 12),
      });
      for (const code of itemViolations) pushUnique(violations, code);
      continue;
    }

    const loaded = !drawer.loading && !drawer.loadTimedOut;
    if (!loaded) {
      pushUnique(itemViolations, "data_source_drawer_load_timeout");
    }

    let identityMatched = Boolean(actualDrawerSourceId);
    if (identityMatched && expectedSourceId && actualDrawerSourceId.toLowerCase() !== expectedSourceId.toLowerCase()) {
      identityMatched = false;
    }
    if (identityMatched && !expectedSourceId) {
      if (itemRoles.includes("ndc_freshness") && !NDC_PATTERN.test(actualDrawerSourceId)) {
        identityMatched = false;
      }
      if (itemRoles.includes("dgbas_not_offered") && isDgbasSource(row) && !DGBAS_PATTERN.test(actualDrawerSourceId)) {
        identityMatched = false;
      }
    }
    if (!identityMatched) {
      pushUnique(itemViolations, "data_source_drawer_identity_mismatch");
    }

    const honesty = checkDrawerDatasetsAndHonesty(drawer, {
      tableDatasetsText: row?.tableDatasetsText || "",
      tableHasDatasets: row?.tableHasDatasets,
      tableDatasetsReadable: row?.tableDatasetsReadable,
      tableHonestyViolationCodes: row?.tableHonestyViolationCodes,
      tableDatasetsScannedInPage: Boolean(row?.tableDatasetsScannedInPage),
    });
    for (const code of honesty.violations) pushUnique(itemViolations, code);

    let notOfferedResult = null;
    if (itemRoles.includes("dgbas_not_offered")) {
      notOfferedResult = checkNotOfferedSource({ row, drawer });
      for (const code of notOfferedResult.violations) pushUnique(itemViolations, code);
    }

    let freshnessResult = null;
    if (itemRoles.includes("ndc_freshness")) {
      freshnessResult = checkNdcFreshness(drawer, { nowMs });
      for (const code of freshnessResult.violations) pushUnique(itemViolations, code);
    }

    checks.push({
      role,
      roles: itemRoles,
      sourceId,
      drawerSourceId: actualDrawerSourceId,
      opened: true,
      loaded,
      identityMatched,
      pass: itemViolations.length === 0,
      datasetsPresent: honesty.datasetsPresent,
      datasetsReadable: honesty.datasetsReadable,
      ...(notOfferedResult
        ? {
            tableNotOffered: notOfferedResult.tableNotOffered,
            tableReasonOk: notOfferedResult.tableReasonOk,
            drawerNotOffered: notOfferedResult.drawerBannerPresent,
            drawerNotOfferedStatusOk: notOfferedResult.drawerNotOfferedStatusOk,
            drawerReasonOk: notOfferedResult.drawerReasonOk,
          }
        : {}),
      ...(freshnessResult
        ? {
            lastRecordPresent: freshnessResult.lastRecordPresent,
            lastRecordLabelOk: freshnessResult.lastRecordLabelOk,
            ageSeconds: freshnessResult.ageSeconds,
            expectedAgeSeconds: freshnessResult.expectedAgeSeconds,
          }
        : {}),
      violations: itemViolations.slice(0, 12),
    });
    for (const code of itemViolations) pushUnique(violations, code);
  }

  // Ensure every expected target and role from safeRows was checked (catches omitted missing-View rows and dropped overlap roles).
  const expectedTargets = selectDataSourceDrawerTargets(safeRows, MAX_DATA_SOURCE_DRAWERS);
  for (const target of expectedTargets) {
    const targetRoles = normalizeRoles(target);
    const missingRoles = targetRoles.filter(
      (requiredRole) =>
        !checks.some((check) => {
          if (!normalizeRoles(check).includes(requiredRole)) return false;
          if (check.sourceId && target.sourceId) {
            return check.sourceId.toLowerCase() === target.sourceId.toLowerCase();
          }
          return true;
        }),
    );
    if (missingRoles.length > 0) {
      const code = target.hasViewButton === false ? "data_source_view_button_missing" : "data_source_target_not_checked";
      pushUnique(violations, code);
      if (checks.length < MAX_DATA_SOURCE_DRAWERS) {
        checks.push({
          role: missingRoles.join("+"),
          roles: missingRoles,
          sourceId: target.sourceId,
          opened: false,
          pass: false,
          violations: [code],
        });
      }
    }
  }

  if (safeNonGetCount > 0) {
    pushUnique(violations, "data_source_drawer_non_get_request");
  }

  const drawersOpened = checks.filter((c) => c.opened).length;
  let reason = "ok";
  if (violations.length > 0) {
    reason = "violations_found";
  } else if (safeRows.length === 0) {
    reason = "no_table_rows";
  } else if (checks.length === 0) {
    reason = "no_eligible_rows";
  }

  return {
    checked: checks.length > 0,
    reason,
    maxDrawers: MAX_DATA_SOURCE_DRAWERS,
    drawersOpened,
    nonGetRequestCount: safeNonGetCount,
    pass: violations.length === 0,
    checks,
    violations: violations.slice(0, 20),
  };
}

export function dataSourceDetailMarkdown(summary) {
  if (!summary || typeof summary !== "object") return "Not run.";
  const lines = [
    `Checked: ${summary.checked ? "yes" : "no"} (${summary.reason || "unknown"}) · Drawers opened: ${summary.drawersOpened ?? 0}/${summary.maxDrawers ?? MAX_DATA_SOURCE_DRAWERS} · Non-GET requests: ${summary.nonGetRequestCount ?? 0} · Pass: **${summary.pass ? "yes" : "no"}**`,
  ];
  const checks = Array.isArray(summary.checks) ? summary.checks : [];
  if (checks.length) {
    lines.push(
      ``,
      `| Role | Source ID | Opened | Pass | Violations |`,
      `|---|---|---|---|---|`,
      ...checks.map(
        (c) =>
          `| ${c.role} | \`${c.sourceId || "(unknown)"}\` | ${c.opened ? "yes" : "no"} | ${c.pass ? "yes" : "no"} | ${(c.violations || []).join(", ") || "none"} |`,
      ),
    );
  }
  const violations = Array.isArray(summary.violations) ? summary.violations : [];
  if (violations.length) {
    lines.push(``, `Violations: ${violations.map((v) => `\`${v}\``).join(", ")}`);
  }
  return lines.join("\n");
}

// --- Self-contained browser DOM extractors (no module-scope closures) --------

export function extractDataSourceTableRowsFromDocument() {
  const NOT_OFFERED_RE = /\bnot offered\b|未提供/i;
  const HEALTHY_BADGE_RE = /^(?:healthy|fresh|ok|running|enabled|正常|健康|運作中|執行中|已啟用)$/i;
  const VIEW_BTN_RE = /^(?:view|檢視)$/i;
  const DATASETS_PREFIX_RE = /^(?:datasets|資料集)[ \t\u00a0\u3000]*[:：]/i;
  const DATASETS_LINE_RE = /(?:^|[\r\n])[ \t]*(?:datasets|資料集)[ \t\u00a0\u3000]*[:：][ \t\u00a0\u3000]*([^\r\n]*)/i;
  const HOST_REASON_ELEM_RE = /(?:host reason[ \t\u00a0\u3000]*[:：]|主機回報原因[ \t\u00a0\u3000]*[:：]|did not report a reason|未回報原因)/i;
  const READABLE_TOKEN_RE = /[A-Za-z0-9\u4e00-\u9fff]/;
  const DATASET_BAD_RE = /\[object Object\]|\{[^}]*\}|\bundefined\b|\bNaN\b|Invalid Date/;
  const HONESTY_RULES = [
    { id: "data_source_drawer_raw_object", re: /\[object Object\]/ },
    { id: "data_source_drawer_raw_undefined", re: /\bundefined\b/ },
    { id: "data_source_drawer_raw_nan", re: /\bNaN\b/ },
    { id: "data_source_drawer_invalid_date", re: /Invalid Date/ },
  ];

  const isVisible = (el) => {
    if (!el) return false;
    const rects = el.getClientRects ? el.getClientRects() : [];
    if (rects.length === 0) return false;
    if (typeof window !== "undefined" && typeof window.getComputedStyle === "function") {
      const style = window.getComputedStyle(el);
      if (style.display === "none" || style.visibility === "hidden" || style.opacity === "0") return false;
    }
    return true;
  };
  const visibleText = (el) => {
    if (!isVisible(el)) return "";
    const raw = typeof el.innerText === "string" ? el.innerText : el.textContent || "";
    return raw.trim();
  };

  const trs = Array.from(document.querySelectorAll("table tbody tr"));
  const results = [];
  for (let rowIndex = 0; rowIndex < trs.length; rowIndex += 1) {
    const tr = trs[rowIndex];
    const cells = Array.from(tr.querySelectorAll("td"));
    if (cells.length < 2 || tr.querySelector('[data-testid="instances-table-empty-row"]')) continue;

    const firstCell = cells[0];
    const supportCell = cells[1];
    const healthCell = cells[3];
    const firstCellChildren = firstCell ? Array.from(firstCell.children) : [];
    const sourceIdEl =
      firstCellChildren.find(
        (el) =>
          isVisible(el) &&
          el.classList?.contains("font-mono") &&
          !DATASETS_PREFIX_RE.test(visibleText(el)),
      ) ||
      (firstCell
        ? Array.from(firstCell.querySelectorAll(".font-mono")).find(
            (el) =>
              isVisible(el) &&
              !el.classList?.contains("inline-flex") &&
              !DATASETS_PREFIX_RE.test(visibleText(el.parentElement)),
          )
        : null);
    const sourceId = sourceIdEl ? visibleText(sourceIdEl).slice(0, 120) : "";
    const providerEl =
      (firstCell
        ? Array.from(firstCell.querySelectorAll(".font-semibold")).find((el) => isVisible(el))
        : null) ||
      firstCellChildren.find(
        (el) =>
          isVisible(el) &&
          el !== sourceIdEl &&
          !el.classList?.contains("font-mono") &&
          !DATASETS_PREFIX_RE.test(visibleText(el)),
      );
    const providerLabel = providerEl ? visibleText(providerEl).slice(0, 120) : "";
    const definitionEl = supportCell
      ? Array.from(supportCell.children).find((el) => {
          if (!isVisible(el) || !el.classList?.contains("font-mono") || el.classList?.contains("inline-flex")) {
            return false;
          }
          const txt = visibleText(el);
          return Boolean(txt) && txt !== "—" && txt !== "-" && !/^sha\s*:/i.test(txt);
        })
      : null;
    const definitionId = definitionEl ? visibleText(definitionEl).slice(0, 120) : "";
    const firstCellText = firstCell ? visibleText(firstCell) : "";
    const datasetsMatch = firstCellText.match(DATASETS_LINE_RE);
    const rawTableDatasets = datasetsMatch ? datasetsMatch[1].trim() : "";
    const tableHasDatasets = Boolean(rawTableDatasets) && rawTableDatasets !== "—" && rawTableDatasets !== "-";
    const tableHonestyViolationCodes = [];
    if (rawTableDatasets) {
      for (const rule of HONESTY_RULES) {
        if (rule.re.test(rawTableDatasets) && !tableHonestyViolationCodes.includes(rule.id)) {
          tableHonestyViolationCodes.push(rule.id);
        }
      }
    }
    const tableDatasetsReadable =
      !tableHasDatasets ||
      (!DATASET_BAD_RE.test(rawTableDatasets) &&
        rawTableDatasets
          .split(" / ")
          .map((part) => part.trim())
          .every((part) => Boolean(part) && READABLE_TOKEN_RE.test(part)));

    const healthCellText = healthCell ? visibleText(healthCell).slice(0, 400) : "";
    const reasonEl = healthCell
      ? Array.from(healthCell.children).find((el) => isVisible(el) && HOST_REASON_ELEM_RE.test(visibleText(el)))
      : null;
    const healthReasonText = reasonEl ? visibleText(reasonEl).slice(0, 400) : "";
    const badgeContainer = healthCell ? healthCell.querySelector("div") : null;
    const healthBadges = badgeContainer
      ? Array.from(badgeContainer.children)
          .map((el) => visibleText(el))
          .filter(Boolean)
          .slice(0, 6)
      : [];
    const hasNotOfferedBadge = healthBadges.some((b) => NOT_OFFERED_RE.test(b));
    const hasRunningOrHealthyBadge = healthBadges.some((b) => HEALTHY_BADGE_RE.test(b));
    const hasViewButton = Array.from(tr.querySelectorAll("button")).some(
      (btn) => isVisible(btn) && !btn.disabled && VIEW_BTN_RE.test(visibleText(btn)),
    );

    results.push({
      rowIndex,
      sourceId,
      providerLabel,
      definitionId,
      healthCellText,
      healthReasonText,
      healthBadges,
      hasNotOfferedBadge,
      hasRunningOrHealthyBadge,
      tableHasDatasets,
      tableDatasetsReadable,
      tableHonestyViolationCodes,
      tableDatasetsScannedInPage: true,
      hasViewButton,
    });
  }
  return results;
}

export function extractDataSourceDrawerFromDocument() {
  const AGE_LABEL_RE = /^(?:data age|資料延遲)\s*[:：]?$/i;
  const DATASETS_LABEL_RE = /^(?:datasets|資料集)\s*[:：]?$/i;
  const READABLE_TOKEN_RE = /[A-Za-z0-9\u4e00-\u9fff]/;
  const DATASET_BAD_RE = /\[object Object\]|\{[^}]*\}|\bundefined\b|\bNaN\b|Invalid Date/;
  const HONESTY_RULES = [
    { id: "data_source_drawer_raw_object", re: /\[object Object\]/ },
    { id: "data_source_drawer_raw_undefined", re: /\bundefined\b/ },
    { id: "data_source_drawer_raw_nan", re: /\bNaN\b/ },
    { id: "data_source_drawer_invalid_date", re: /Invalid Date/ },
  ];

  const isVisible = (el) => {
    if (!el) return false;
    const rects = el.getClientRects ? el.getClientRects() : [];
    if (rects.length === 0) return false;
    if (typeof window !== "undefined" && typeof window.getComputedStyle === "function") {
      const style = window.getComputedStyle(el);
      if (style.display === "none" || style.visibility === "hidden" || style.opacity === "0") return false;
    }
    return true;
  };
  const visibleText = (el) => {
    if (!isVisible(el)) return "";
    const raw = typeof el.innerText === "string" ? el.innerText : el.textContent || "";
    return raw.trim();
  };

  const dialogs = Array.from(document.querySelectorAll('[role="dialog"]')).filter((el) => isVisible(el));
  const dialog = dialogs[dialogs.length - 1];
  if (!dialog) return { open: false };

  const loading =
    Array.from(dialog.querySelectorAll(".animate-spin, [aria-busy='true'], [role='progressbar']")).some((el) =>
      isVisible(el),
    ) || dialog.getAttribute("aria-busy") === "true";
  const titleEl = dialog.querySelector("h2");
  const sourceId = visibleText(titleEl).slice(0, 120);
  const fullText = visibleText(dialog);
  const honestyViolationCodes = [];
  const recordHonesty = (sample) => {
    for (const rule of HONESTY_RULES) {
      if (rule.re.test(sample) && !honestyViolationCodes.includes(rule.id)) {
        honestyViolationCodes.push(rule.id);
      }
    }
  };
  recordHonesty(fullText);

  const notOfferedEl = dialog.querySelector('[data-testid="data-source-not-offered"]');
  const notOfferedBannerVisible = isVisible(notOfferedEl);
  const notOfferedBannerPresent = notOfferedBannerVisible;
  const notOfferedBannerText = notOfferedBannerVisible ? visibleText(notOfferedEl).slice(0, 600) : "";

  const lastRecordEl = dialog.querySelector('[data-testid="data-source-last-record"]');
  const lastRecordVisible = isVisible(lastRecordEl);
  const lastRecordPresent = lastRecordVisible;
  const lastRecordLabel = lastRecordVisible ? visibleText(lastRecordEl.querySelector("span")).slice(0, 120) : "";
  const lastRecordValue = lastRecordVisible ? visibleText(lastRecordEl.querySelector("p")).slice(0, 120) : "";

  let ageText = "";
  let datasetsPresent = false;
  let datasetsEmpty = false;
  let datasetsIsDash = false;
  let datasetsReadable = false;
  const spans = Array.from(dialog.querySelectorAll("span"));
  for (const span of spans) {
    if (!isVisible(span)) continue;
    const label = visibleText(span);
    const siblingP = span.parentElement ? span.parentElement.querySelector("p") : null;
    if (!siblingP || !isVisible(siblingP)) continue;
    if (!ageText && AGE_LABEL_RE.test(label)) {
      ageText = visibleText(siblingP).slice(0, 120);
    }
    if (!datasetsPresent && DATASETS_LABEL_RE.test(label)) {
      const fullDatasetsText = visibleText(siblingP);
      recordHonesty(fullDatasetsText);
      datasetsPresent = true;
      datasetsEmpty = fullDatasetsText.length === 0;
      datasetsIsDash = fullDatasetsText === "—" || fullDatasetsText === "-";
      if (datasetsEmpty) {
        datasetsReadable = false;
      } else if (datasetsIsDash) {
        datasetsReadable = true;
      } else if (DATASET_BAD_RE.test(fullDatasetsText)) {
        datasetsReadable = false;
      } else {
        datasetsReadable = fullDatasetsText
          .split(" / ")
          .map((part) => part.trim())
          .every((part) => Boolean(part) && READABLE_TOKEN_RE.test(part));
      }
    }
  }

  return {
    open: true,
    loading,
    sourceId,
    notOfferedBannerPresent,
    notOfferedBannerVisible,
    notOfferedBannerText,
    lastRecordPresent,
    lastRecordLabel,
    lastRecordValue,
    ageText,
    datasetsPresent,
    datasetsEmpty,
    datasetsIsDash,
    datasetsReadable,
    datasetsScannedInPage: true,
    honestyViolationCodes,
  };
}

// --- Read-only Playwright driver ---------------------------------------------

export async function runDataSourceDetailChecks(page, { settleTimeoutMs = 5_000, nowMs = Date.now() } = {}) {
  if (!page || typeof page.evaluate !== "function" || typeof page.locator !== "function") {
    return evaluateDataSourceDetailChecks({ rows: [], openedDrawers: [], nowMs, nonGetRequestCount: 0 });
  }

  let nonGetRequestCount = 0;
  const onRequest = (req) => {
    try {
      const method = String(req?.method?.() || "GET").toUpperCase();
      if (!SAFE_METHODS.has(method)) nonGetRequestCount += 1;
    } catch {
      // Ignore uninspectable request objects.
    }
  };
  const hasEvents = typeof page.on === "function" && typeof page.off === "function";
  if (hasEvents) page.on("request", onRequest);

  let rows = [];
  let tableExtractError = false;
  const openedDrawers = [];

  try {
    try {
      const extractedRows = await page.evaluate(extractDataSourceTableRowsFromDocument);
      if (Array.isArray(extractedRows)) {
        rows = extractedRows;
      } else {
        tableExtractError = true;
      }
    } catch {
      tableExtractError = true;
    }
    const targets = tableExtractError ? [] : selectDataSourceDrawerTargets(rows, MAX_DATA_SOURCE_DRAWERS);

    for (const target of targets) {
      if (target.hasViewButton === false) {
        openedDrawers.push({
          role: target.role,
          roles: target.roles,
          sourceId: target.sourceId,
          row: target.row,
          drawer: { open: false, missingViewButton: true },
        });
        continue;
      }

      const viewButton = page
        .locator("table tbody tr")
        .nth(target.rowIndex)
        .locator("button")
        .filter({ hasText: /^(?:view|檢視)$/i })
        .first();

      try {
        await viewButton.click({ timeout: 3_000 });
      } catch {
        openedDrawers.push({
          role: target.role,
          roles: target.roles,
          sourceId: target.sourceId,
          row: target.row,
          drawer: { open: false },
        });
        continue;
      }

      if (typeof page.waitForTimeout === "function") {
        await page.waitForTimeout(150).catch(() => {});
      }

      const deadline = Date.now() + Math.max(250, Number(settleTimeoutMs) || 5_000);
      let drawer = { open: false };
      do {
        drawer = await page.evaluate(extractDataSourceDrawerFromDocument).catch(() => ({ open: false }));
        const identityMatches =
          !target.sourceId || sanitizeSourceId(drawer?.sourceId).toLowerCase() === target.sourceId.toLowerCase();
        if (drawer?.open && !drawer.loading && identityMatches) break;
        if (Date.now() >= deadline) {
          if (drawer?.open && drawer.loading) drawer = { ...drawer, loadTimedOut: true };
          break;
        }
        if (typeof page.waitForTimeout === "function") {
          await page.waitForTimeout(Math.min(100, Math.max(1, deadline - Date.now()))).catch(() => {});
        } else {
          break;
        }
      } while (true);

      openedDrawers.push({
        role: target.role,
        roles: target.roles,
        sourceId: target.sourceId,
        row: target.row,
        drawer,
      });

      // Close drawer read-only via Escape, falling back to the explicit Close button.
      if (drawer?.open) {
        await page.keyboard?.press?.("Escape").catch(() => {});
        const closeDeadline = Date.now() + 1_500;
        let stillOpen = true;
        do {
          if (typeof page.waitForTimeout === "function") {
            await page.waitForTimeout(50).catch(() => {});
          }
          const state = await page.evaluate(extractDataSourceDrawerFromDocument).catch(() => ({ open: false }));
          stillOpen = Boolean(state?.open);
          if (!stillOpen) break;
          if (Date.now() >= closeDeadline) {
            await page
              .locator('[role="dialog"] button[aria-label="Close"], [role="dialog"] button[aria-label="關閉"]')
              .first()
              .click({ timeout: 1_000 })
              .catch(() => {});
            if (typeof page.waitForTimeout === "function") {
              await page.waitForTimeout(100).catch(() => {});
            }
            break;
          }
        } while (true);
      }
    }
  } finally {
    if (hasEvents) page.off("request", onRequest);
  }

  return evaluateDataSourceDetailChecks({ rows, openedDrawers, nowMs, nonGetRequestCount, tableExtractError });
}
