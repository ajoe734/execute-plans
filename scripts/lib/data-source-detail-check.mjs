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
export const NDC_FRESHNESS_TOLERANCE_SECONDS = 86_400; // 24h tolerance; catches 31.9d vs ~10d regressions.
export const FUTURE_TIMESTAMP_TOLERANCE_SECONDS = 86_400;

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

export const DRAWER_HONESTY_PATTERNS = Object.freeze([
  Object.freeze({ id: "data_source_drawer_raw_object", pattern: /\[object Object\]/ }),
  Object.freeze({ id: "data_source_drawer_raw_undefined", pattern: /\bundefined\b/ }),
  Object.freeze({ id: "data_source_drawer_raw_nan", pattern: /\bNaN\b/ }),
  Object.freeze({ id: "data_source_drawer_invalid_date", pattern: /Invalid Date/ }),
]);

const DGBAS_PATTERN = /collector-tw-macro-dgbas|\bdgbas\b/i;
const NDC_PATTERN = /collector-tw-macro-ndc|\bndc\b/i;
const NOT_OFFERED_PATTERN = /\bnot offered\b|未提供/i;
const RUNNING_OR_HEALTHY_BADGE_PATTERN = /^(?:healthy|fresh|ok|running|enabled|正常|健康|運作中|執行中|已啟用)$/i;
const NO_REASON_PATTERN = /did not report a reason|未回報原因/i;
const HOST_REASON_PATTERN = /(?:host reason\s*[:：]|主機回報原因\s*[:：])\s*([^\r\n]+)/i;
const PLACEHOLDER_REASONS = new Set(["", "—", "-", "null", "undefined", "none", "n/a"]);
const READABLE_TOKEN_PATTERN = /[A-Za-z0-9\u4e00-\u9fff]/;

// --- Pure matchers & parsers -------------------------------------------------

function sanitizeSourceId(value) {
  const cleaned = String(value ?? "").replace(/\s+/g, " ").trim().slice(0, 120);
  return cleaned || "";
}

export function isDgbasSource(row) {
  if (!row || typeof row !== "object") return false;
  return DGBAS_PATTERN.test(String(row.sourceId || "")) || DGBAS_PATTERN.test(String(row.text || ""));
}

export function isNotOfferedTableRow(row) {
  if (!row || typeof row !== "object") return false;
  return Boolean(row.hasNotOfferedBadge) || NOT_OFFERED_PATTERN.test(String(row.healthCellText || ""));
}

export function isNdcSource(row) {
  if (!row || typeof row !== "object") return false;
  return NDC_PATTERN.test(String(row.sourceId || "")) || NDC_PATTERN.test(String(row.text || ""));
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

  const eligible = rows
    .map((row, fallbackIndex) => ({
      row,
      rowIndex: typeof row?.rowIndex === "number" ? row.rowIndex : fallbackIndex,
    }))
    .filter(({ row }) => row && row.hasViewButton !== false);

  if (eligible.length === 0) return [];

  const selected = [];
  const usedIndices = new Set();

  const pushTarget = (entry, role) => {
    if (!entry || usedIndices.has(entry.rowIndex) || selected.length >= limit) return;
    usedIndices.add(entry.rowIndex);
    selected.push({
      role,
      rowIndex: entry.rowIndex,
      sourceId: sanitizeSourceId(entry.row.sourceId),
      row: entry.row,
    });
  };

  // Slot 1: prefer DGBAS even if regressed to not showing not-offered, else any not-offered source.
  const dgbasTarget = eligible.find(({ row }) => isDgbasSource(row));
  const notOfferedFallback = eligible.find(({ row }) => isNotOfferedTableRow(row));
  pushTarget(dgbasTarget || notOfferedFallback, "dgbas_not_offered");

  // Slot 2: NDC source for freshness consistency check.
  const ndcTarget = eligible.find(({ rowIndex, row }) => !usedIndices.has(rowIndex) && isNdcSource(row));
  pushTarget(ndcTarget, "ndc_freshness");

  // Fallback: if neither matched, open 1 sample drawer for dataset/honesty verification.
  if (selected.length === 0) {
    pushTarget(eligible[0], "datasets_sample");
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
  const tableHasRunningOrHealthy =
    typeof row?.hasRunningOrHealthyBadge === "boolean"
      ? row.hasRunningOrHealthyBadge
      : Array.isArray(row?.healthBadges) &&
        row.healthBadges.some((badge) => RUNNING_OR_HEALTHY_BADGE_PATTERN.test(String(badge || "").trim()));

  if (!tableNotOffered || tableHasRunningOrHealthy) {
    pushUnique(violations, "data_source_dgbas_table_not_offered_missing");
  }

  const tableReasonOk = hasNonEmptyHostReason(row?.healthCellText || row?.text || "");
  if (!tableReasonOk) {
    pushUnique(violations, "data_source_dgbas_table_reason_missing");
  }

  const drawerBannerPresent = Boolean(drawer?.notOfferedBannerPresent);
  if (!drawerBannerPresent) {
    pushUnique(violations, "data_source_drawer_not_offered_missing");
  } else if (!hasNonEmptyHostReason(drawer?.notOfferedBannerText || "")) {
    pushUnique(violations, "data_source_drawer_not_offered_reason_empty");
  }

  return {
    pass: violations.length === 0,
    tableNotOffered,
    tableHasRunningOrHealthy,
    tableReasonOk,
    drawerBannerPresent,
    drawerReasonOk: drawerBannerPresent && hasNonEmptyHostReason(drawer?.notOfferedBannerText || ""),
    violations,
  };
}

function areDatasetsReadable(datasetsText) {
  const raw = String(datasetsText ?? "").trim();
  if (!raw || raw === "—" || raw === "-") return true;
  if (/\[object Object\]|\{.*\}|\bundefined\b|\bNaN\b|Invalid Date/.test(raw)) return false;
  const parts = raw.split(" / ").map((part) => part.trim());
  if (parts.some((part) => !part || !READABLE_TOKEN_PATTERN.test(part))) return false;
  return true;
}

export function checkDrawerDatasetsAndHonesty(drawer, { tableDatasetsText = "" } = {}) {
  const violations = [];
  const text = String(drawer?.text ?? "");

  for (const rule of DRAWER_HONESTY_PATTERNS) {
    if (rule.pattern.test(text)) pushUnique(violations, rule.id);
  }

  const datasetsReadable = areDatasetsReadable(drawer?.datasetsText);
  const tableDatasetsReadable = areDatasetsReadable(tableDatasetsText || drawer?.tableDatasetsText);
  if (!datasetsReadable || !tableDatasetsReadable) {
    pushUnique(violations, "data_source_drawer_datasets_unreadable");
  }

  if (/\[object Object\]/.test(String(tableDatasetsText || drawer?.tableDatasetsText || ""))) {
    pushUnique(violations, "data_source_drawer_raw_object");
  }

  return {
    pass: violations.length === 0,
    datasetsReadable,
    tableDatasetsReadable,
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
    return { pass: false, lastRecordPresent: false, ageSeconds: null, expectedAgeSeconds: null, violations };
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
    ageSeconds: ageSeconds !== null ? Math.round(ageSeconds) : null,
    expectedAgeSeconds: expectedAgeSeconds !== null ? Math.round(expectedAgeSeconds) : null,
    violations,
  };
}

export function evaluateDataSourceDetailChecks({
  rows = [],
  openedDrawers = [],
  nowMs = Date.now(),
  nonGetRequestCount = 0,
} = {}) {
  const safeRows = Array.isArray(rows) ? rows : [];
  const bounded = (Array.isArray(openedDrawers) ? openedDrawers : []).slice(0, MAX_DATA_SOURCE_DRAWERS);
  const violations = [];
  const checks = [];

  for (const item of bounded) {
    const role = String(item?.role || "datasets_sample");
    const sourceId = sanitizeSourceId(item?.sourceId || item?.drawer?.sourceId || item?.row?.sourceId);
    const drawer = item?.drawer || null;
    const row = item?.row || null;
    const itemViolations = [];

    if (!drawer || !drawer.open) {
      pushUnique(itemViolations, "data_source_drawer_failed_to_open");
    } else {
      const honesty = checkDrawerDatasetsAndHonesty(drawer, {
        tableDatasetsText: row?.tableDatasetsText || "",
      });
      for (const code of honesty.violations) pushUnique(itemViolations, code);

      let notOfferedResult = null;
      if (role === "dgbas_not_offered") {
        notOfferedResult = checkNotOfferedSource({ row, drawer });
        for (const code of notOfferedResult.violations) pushUnique(itemViolations, code);
      }

      let freshnessResult = null;
      if (role === "ndc_freshness") {
        freshnessResult = checkNdcFreshness(drawer, { nowMs });
        for (const code of freshnessResult.violations) pushUnique(itemViolations, code);
      }

      checks.push({
        role,
        sourceId,
        opened: true,
        pass: itemViolations.length === 0,
        datasetsReadable: honesty.datasetsReadable,
        ...(notOfferedResult
          ? {
              tableNotOffered: notOfferedResult.tableNotOffered,
              tableReasonOk: notOfferedResult.tableReasonOk,
              drawerNotOffered: notOfferedResult.drawerBannerPresent,
              drawerReasonOk: notOfferedResult.drawerReasonOk,
            }
          : {}),
        ...(freshnessResult
          ? {
              lastRecordPresent: freshnessResult.lastRecordPresent,
              ageSeconds: freshnessResult.ageSeconds,
              expectedAgeSeconds: freshnessResult.expectedAgeSeconds,
            }
          : {}),
        violations: itemViolations.slice(0, 12),
      });
      for (const code of itemViolations) pushUnique(violations, code);
      continue;
    }

    checks.push({
      role,
      sourceId,
      opened: false,
      pass: false,
      violations: itemViolations.slice(0, 12),
    });
    for (const code of itemViolations) pushUnique(violations, code);
  }

  const safeNonGetCount = Math.max(0, Number(nonGetRequestCount) || 0);
  if (safeNonGetCount > 0) {
    pushUnique(violations, "data_source_drawer_non_get_request");
  }

  let reason = "ok";
  if (violations.length > 0) {
    reason = "violations_found";
  } else if (safeRows.length === 0) {
    reason = "no_table_rows";
  } else if (bounded.length === 0) {
    reason = "no_eligible_rows";
  }

  return {
    checked: bounded.length > 0,
    reason,
    maxDrawers: MAX_DATA_SOURCE_DRAWERS,
    drawersOpened: bounded.length,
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
  const DATASETS_LINE_RE = /(?:^|\n)\s*(?:datasets|資料集)\s*[:：]\s*([^\r\n]+)/i;

  const rows = Array.from(document.querySelectorAll("table tbody tr"));
  return rows.map((tr, rowIndex) => {
    const cells = Array.from(tr.querySelectorAll("td"));
    const firstCell = cells[0];
    const healthCell = cells[3];
    const sourceIdEl = firstCell ? firstCell.querySelector(".font-mono") : null;
    const sourceId = sourceIdEl ? (sourceIdEl.textContent || "").trim().slice(0, 120) : "";
    const firstCellText = firstCell ? (firstCell.innerText || firstCell.textContent || "") : "";
    const datasetsMatch = firstCellText.match(DATASETS_LINE_RE);
    const tableDatasetsText = datasetsMatch ? datasetsMatch[1].trim().slice(0, 400) : "";

    const healthCellText = healthCell ? (healthCell.innerText || healthCell.textContent || "").trim().slice(0, 400) : "";
    const badgeContainer = healthCell ? healthCell.querySelector("div") : null;
    const healthBadges = badgeContainer
      ? Array.from(badgeContainer.children)
          .map((el) => (el.textContent || "").trim())
          .filter(Boolean)
          .slice(0, 6)
      : [];
    const hasNotOfferedBadge = healthBadges.some((b) => NOT_OFFERED_RE.test(b));
    const hasRunningOrHealthyBadge = healthBadges.some((b) => HEALTHY_BADGE_RE.test(b));
    const hasViewButton = Array.from(tr.querySelectorAll("button")).some((btn) =>
      VIEW_BTN_RE.test((btn.innerText || btn.textContent || "").trim()),
    );

    return {
      rowIndex,
      sourceId,
      text: (tr.innerText || tr.textContent || "").trim().slice(0, 600),
      healthCellText,
      healthBadges,
      hasNotOfferedBadge,
      hasRunningOrHealthyBadge,
      tableDatasetsText,
      hasViewButton,
    };
  });
}

export function extractDataSourceDrawerFromDocument() {
  const AGE_LABEL_RE = /^(?:data age|資料延遲)\s*[:：]?$/i;
  const DATASETS_LABEL_RE = /^(?:datasets|資料集)\s*[:：]?$/i;

  const dialogs = Array.from(document.querySelectorAll('[role="dialog"]')).filter((el) => {
    const rects = el.getClientRects ? el.getClientRects() : [];
    return rects.length > 0;
  });
  const dialog = dialogs[dialogs.length - 1];
  if (!dialog) return { open: false };

  const headerSpin = dialog.querySelector("button .animate-spin, .animate-spin");
  const titleEl = dialog.querySelector("h2");
  const sourceId = titleEl ? (titleEl.textContent || "").trim().slice(0, 120) : "";
  const text = (dialog.innerText || dialog.textContent || "").trim().slice(0, 6000);

  const notOfferedEl = dialog.querySelector('[data-testid="data-source-not-offered"]');
  const notOfferedBannerPresent = Boolean(notOfferedEl);
  const notOfferedBannerText = notOfferedEl
    ? (notOfferedEl.innerText || notOfferedEl.textContent || "").trim().slice(0, 600)
    : "";

  const lastRecordEl = dialog.querySelector('[data-testid="data-source-last-record"]');
  const lastRecordPresent = Boolean(lastRecordEl);
  const lastRecordLabelEl = lastRecordEl ? lastRecordEl.querySelector("span") : null;
  const lastRecordValueEl = lastRecordEl ? lastRecordEl.querySelector("p") : null;
  const lastRecordLabel = lastRecordLabelEl ? (lastRecordLabelEl.textContent || "").trim().slice(0, 120) : "";
  const lastRecordValue = lastRecordValueEl ? (lastRecordValueEl.textContent || "").trim().slice(0, 120) : "";

  let ageText = "";
  let datasetsText = "";
  const spans = Array.from(dialog.querySelectorAll("span"));
  for (const span of spans) {
    const label = (span.textContent || "").trim();
    const siblingP = span.parentElement ? span.parentElement.querySelector("p") : null;
    if (!siblingP) continue;
    const value = (siblingP.textContent || "").trim().slice(0, 400);
    if (!ageText && AGE_LABEL_RE.test(label)) ageText = value;
    if (!datasetsText && DATASETS_LABEL_RE.test(label)) datasetsText = value;
  }

  return {
    open: true,
    loading: Boolean(headerSpin),
    sourceId,
    text,
    notOfferedBannerPresent,
    notOfferedBannerText,
    lastRecordPresent,
    lastRecordLabel,
    lastRecordValue,
    ageText,
    datasetsText,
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
  const openedDrawers = [];

  try {
    rows = await page.evaluate(extractDataSourceTableRowsFromDocument).catch(() => []);
    const targets = selectDataSourceDrawerTargets(rows, MAX_DATA_SOURCE_DRAWERS);

    for (const target of targets) {
      const viewButton = page
        .locator("table tbody tr")
        .nth(target.rowIndex)
        .locator("button")
        .filter({ hasText: /^(?:view|檢視)$/i })
        .first();

      try {
        await viewButton.click({ timeout: 3_000 });
      } catch {
        openedDrawers.push({ role: target.role, sourceId: target.sourceId, row: target.row, drawer: { open: false } });
        continue;
      }

      if (typeof page.waitForTimeout === "function") {
        await page.waitForTimeout(150).catch(() => {});
      }

      const deadline = Date.now() + Math.max(250, Number(settleTimeoutMs) || 5_000);
      let drawer = { open: false };
      do {
        drawer = await page.evaluate(extractDataSourceDrawerFromDocument).catch(() => ({ open: false }));
        if (drawer?.open && !drawer.loading) break;
        if (Date.now() >= deadline) break;
        if (typeof page.waitForTimeout === "function") {
          await page.waitForTimeout(Math.min(100, Math.max(1, deadline - Date.now()))).catch(() => {});
        } else {
          break;
        }
      } while (true);

      openedDrawers.push({ role: target.role, sourceId: target.sourceId, row: target.row, drawer });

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
            break;
          }
        } while (true);
      }
    }
  } finally {
    if (hasEvents) page.off("request", onRequest);
  }

  return evaluateDataSourceDetailChecks({ rows, openedDrawers, nowMs, nonGetRequestCount });
}
