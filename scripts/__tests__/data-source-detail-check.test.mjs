import assert from "node:assert/strict";
import { test } from "node:test";
import {
  MAX_DATA_SOURCE_DRAWERS,
  checkDrawerDatasetsAndHonesty,
  checkNdcFreshness,
  checkNotOfferedSource,
  dataSourceDetailMarkdown,
  evaluateDataSourceDetailChecks,
  extractHostReason,
  hasNonEmptyHostReason,
  isDgbasSource,
  isNdcSource,
  isNotOfferedTableRow,
  parseAgeSeconds,
  parseLastRecordTimestampMs,
  runDataSourceDetailChecks,
  selectDataSourceDrawerTargets,
} from "../lib/data-source-detail-check.mjs";

const NOW_ISO = "2026-12-24T01:33:00Z";
const NOW_MS = Date.parse(NOW_ISO);

function makeDgbasRow(overrides = {}) {
  return {
    rowIndex: 4,
    sourceId: "collector-tw-macro-dgbas",
    text: "DGBAS\ncollector-tw-macro-dgbas\nNot offered\nHost reason: disabled_by_fetch_policy",
    healthCellText: "Not offered\nconverged\nHost reason: disabled_by_fetch_policy\nAge: —",
    healthBadges: ["Not offered", "converged"],
    hasNotOfferedBadge: true,
    hasRunningOrHealthyBadge: false,
    tableDatasetsText: "tw_cpi / tw_gdp",
    hasViewButton: true,
    ...overrides,
  };
}

function makeDgbasDrawer(overrides = {}) {
  return {
    open: true,
    loading: false,
    sourceId: "collector-tw-macro-dgbas",
    text: "collector-tw-macro-dgbas\nSource is not offered by the collector host\nHost reason: disabled_by_fetch_policy\nDatasets:\ntw_cpi / tw_gdp",
    notOfferedBannerPresent: true,
    notOfferedBannerVisible: true,
    notOfferedBannerText: "Source is not offered by the collector host\nHost reason: disabled_by_fetch_policy",
    lastRecordPresent: true,
    lastRecordLabel: "Last Records Received:",
    lastRecordValue: "—",
    ageText: "—",
    datasetsPresent: true,
    datasetsText: "tw_cpi / tw_gdp",
    ...overrides,
  };
}

function makeNdcRow(overrides = {}) {
  return {
    rowIndex: 11,
    sourceId: "collector-tw-macro-ndc",
    text: "NDC\ncollector-tw-macro-ndc\nhealthy\nconverged\nAge: 9.9d ago",
    healthCellText: "healthy\nconverged\nAge: 9.9d ago",
    healthBadges: ["healthy", "converged"],
    hasNotOfferedBadge: false,
    hasRunningOrHealthyBadge: true,
    tableDatasetsText: "tw_business_indicator",
    hasViewButton: true,
    ...overrides,
  };
}

function makeNdcDrawer(overrides = {}) {
  return {
    open: true,
    loading: false,
    sourceId: "collector-tw-macro-ndc",
    text: "collector-tw-macro-ndc\nData Age:\n9.9d ago\nLast Records Received:\n2026-12-14 03:00:00\nDatasets:\ntw_business_indicator",
    notOfferedBannerPresent: false,
    notOfferedBannerText: "",
    lastRecordPresent: true,
    lastRecordLabel: "Last Records Received:",
    lastRecordValue: "2026-12-14 03:00:00",
    ageText: "9.9d ago",
    datasetsPresent: true,
    datasetsText: "tw_business_indicator",
    ...overrides,
  };
}

// --- Target selection --------------------------------------------------------

test("selectDataSourceDrawerTargets selects DGBAS and NDC capped at 2 from 20+ rows", () => {
  const rows = Array.from({ length: 24 }, (_, i) => ({
    rowIndex: i,
    sourceId: `collector-generic-${i}`,
    text: `Generic source ${i}`,
    healthCellText: "healthy\nconverged",
    healthBadges: ["healthy", "converged"],
    hasNotOfferedBadge: false,
    hasRunningOrHealthyBadge: true,
    hasViewButton: true,
  }));
  rows[5] = makeDgbasRow({ rowIndex: 5 });
  rows[17] = makeNdcRow({ rowIndex: 17 });
  rows[20] = {
    rowIndex: 20,
    sourceId: "collector-other-not-offered",
    text: "Other not offered",
    healthCellText: "Not offered\nHost reason: paused_on_host",
    healthBadges: ["Not offered"],
    hasNotOfferedBadge: true,
    hasRunningOrHealthyBadge: false,
    hasViewButton: true,
  };

  const targets = selectDataSourceDrawerTargets(rows);
  assert.equal(MAX_DATA_SOURCE_DRAWERS, 2);
  assert.equal(targets.length, 2);
  assert.equal(targets[0].role, "dgbas_not_offered");
  assert.equal(targets[0].sourceId, "collector-tw-macro-dgbas");
  assert.equal(targets[1].role, "ndc_freshness");
  assert.equal(targets[1].sourceId, "collector-tw-macro-ndc");

  // Hard cap even when caller requests more than 2 drawers.
  assert.equal(selectDataSourceDrawerTargets(rows, 10).length, 2);
});

test("selectDataSourceDrawerTargets still selects regressed DGBAS showing healthy/running", () => {
  const regressedDgbas = makeDgbasRow({
    rowIndex: 3,
    healthCellText: "healthy\nconverged",
    healthBadges: ["healthy", "converged"],
    hasNotOfferedBadge: false,
    hasRunningOrHealthyBadge: true,
  });
  const targets = selectDataSourceDrawerTargets([regressedDgbas, makeNdcRow({ rowIndex: 8 })]);
  assert.equal(targets[0].role, "dgbas_not_offered");
  assert.equal(targets[0].sourceId, "collector-tw-macro-dgbas");
  assert.equal(targets[1].role, "ndc_freshness");
});

test("selectDataSourceDrawerTargets falls back to any not-offered source when DGBAS is absent", () => {
  const otherNotOffered = {
    rowIndex: 1,
    sourceId: "collector-tw-twse-openapi",
    text: "TWSE OpenAPI",
    healthCellText: "Not offered\nHost reason: disabled_by_fetch_policy",
    healthBadges: ["Not offered"],
    hasNotOfferedBadge: true,
    hasRunningOrHealthyBadge: false,
    hasViewButton: true,
  };
  const targets = selectDataSourceDrawerTargets([otherNotOffered, makeNdcRow({ rowIndex: 2 })]);
  assert.equal(targets.length, 2);
  assert.equal(targets[0].role, "dgbas_not_offered");
  assert.equal(targets[0].sourceId, "collector-tw-twse-openapi");
  assert.equal(targets[1].role, "ndc_freshness");
});

test("selectDataSourceDrawerTargets retains target missing View button and returns empty only for empty table", () => {
  assert.deepEqual(selectDataSourceDrawerTargets([]), []);

  const missingView = selectDataSourceDrawerTargets([{ rowIndex: 0, sourceId: "x", hasViewButton: false }]);
  assert.equal(missingView.length, 1);
  assert.equal(missingView[0].hasViewButton, false);

  const ndcMissingView = selectDataSourceDrawerTargets([
    makeDgbasRow({ rowIndex: 0 }),
    makeNdcRow({ rowIndex: 1, hasViewButton: false }),
    { rowIndex: 2, sourceId: "collector-generic", text: "Generic", hasViewButton: true },
  ]);
  assert.equal(ndcMissingView.length, 2);
  assert.equal(ndcMissingView[1].role, "ndc_freshness");
  assert.equal(ndcMissingView[1].hasViewButton, false);

  const generic = [
    { rowIndex: 0, sourceId: "collector-news-rss", text: "News RSS", hasViewButton: true },
    { rowIndex: 1, sourceId: "collector-gdelt", text: "GDELT", hasViewButton: true },
  ];
  const targets = selectDataSourceDrawerTargets(generic);
  assert.equal(targets.length, 1);
  assert.equal(targets[0].role, "datasets_sample");
  assert.equal(targets[0].sourceId, "collector-news-rss");
});

// --- Matchers & parsers ------------------------------------------------------

test("host reason extraction handles en-US, zh-TW, and rejects empty/no-reason placeholders", () => {
  assert.equal(extractHostReason("Host reason: disabled_by_fetch_policy"), "disabled_by_fetch_policy");
  assert.equal(extractHostReason("主機回報原因：upstream returned 403"), "upstream returned 403");
  assert.equal(hasNonEmptyHostReason("Host reason: collector host paused"), true);
  assert.equal(hasNonEmptyHostReason("主機回報原因：採集主機已停用"), true);

  for (const bad of [
    "",
    "The host did not report a reason.",
    "主機未回報原因。",
    "Host reason: ",
    "Host reason: —",
    "Host reason: null",
    "Host reason: undefined",
    "Host reason: N/A",
    "Host reason: x",
    "主機回報原因：—",
  ]) {
    assert.equal(hasNonEmptyHostReason(bad), false, `expected false for ${JSON.stringify(bad)}`);
  }
});

test("age and timestamp parsers validate units and real calendar dates", () => {
  assert.equal(parseAgeSeconds("45s ago"), 45);
  assert.equal(parseAgeSeconds("12m ago"), 720);
  assert.equal(parseAgeSeconds("3.5h ago"), 12_600);
  assert.equal(parseAgeSeconds("9.9d ago"), 9.9 * 86_400);
  assert.equal(parseAgeSeconds("31.9d"), 31.9 * 86_400);
  assert.equal(parseAgeSeconds("—"), null);
  assert.equal(parseAgeSeconds(""), null);
  assert.equal(parseAgeSeconds("invalid"), null);

  assert.equal(parseLastRecordTimestampMs("2026-12-14 03:00:00"), Date.UTC(2026, 11, 14, 3, 0, 0));
  assert.equal(parseLastRecordTimestampMs("2026-12-14T03:00:00Z"), Date.UTC(2026, 11, 14, 3, 0, 0));
  assert.equal(parseLastRecordTimestampMs("2026-12-14"), Date.UTC(2026, 11, 14, 0, 0, 0));
  assert.equal(parseLastRecordTimestampMs("2026-02-31 00:00:00"), null);
  assert.equal(parseLastRecordTimestampMs("—"), null);
  assert.equal(parseLastRecordTimestampMs("Invalid Date"), null);

  assert.equal(isDgbasSource(makeDgbasRow()), true);
  assert.equal(isNotOfferedTableRow(makeDgbasRow()), true);
  assert.equal(isNdcSource(makeNdcRow()), true);
});

// --- Assertion (1): DGBAS / not-offered -------------------------------------

test("not-offered check passes in en-US and zh-TW with non-empty host reason", () => {
  const enResult = checkNotOfferedSource({ row: makeDgbasRow(), drawer: makeDgbasDrawer() });
  assert.equal(enResult.pass, true);
  assert.deepEqual(enResult.violations, []);

  const zhResult = checkNotOfferedSource({
    row: makeDgbasRow({
      healthCellText: "未提供\n已收斂\n主機回報原因：disabled_by_fetch_policy",
      healthBadges: ["未提供", "已收斂"],
      hasNotOfferedBadge: true,
      hasRunningOrHealthyBadge: false,
    }),
    drawer: makeDgbasDrawer({
      notOfferedBannerPresent: true,
      notOfferedBannerText: "採集主機目前未提供此資料來源\n主機回報原因：disabled_by_fetch_policy",
    }),
  });
  assert.equal(zhResult.pass, true);
  assert.deepEqual(zhResult.violations, []);
});

test("not-offered check catches L2075 regression: healthy/running row, missing banner, and missing host reason", () => {
  const runningRow = checkNotOfferedSource({
    row: makeDgbasRow({
      healthCellText: "healthy\nconverged",
      healthBadges: ["healthy", "converged"],
      hasNotOfferedBadge: false,
      hasRunningOrHealthyBadge: true,
    }),
    drawer: makeDgbasDrawer({ notOfferedBannerPresent: false, notOfferedBannerText: "" }),
  });
  assert.equal(runningRow.pass, false);
  assert.ok(runningRow.violations.includes("data_source_dgbas_table_not_offered_missing"));
  assert.ok(runningRow.violations.includes("data_source_dgbas_table_reason_missing"));
  assert.ok(runningRow.violations.includes("data_source_drawer_not_offered_missing"));

  const noReasonEn = checkNotOfferedSource({
    row: makeDgbasRow({ healthCellText: "Not offered\nThe host did not report a reason." }),
    drawer: makeDgbasDrawer({ notOfferedBannerText: "Source is not offered by the collector host\nThe host did not report a reason." }),
  });
  assert.equal(noReasonEn.pass, false);
  assert.ok(noReasonEn.violations.includes("data_source_dgbas_table_reason_missing"));
  assert.ok(noReasonEn.violations.includes("data_source_drawer_not_offered_reason_empty"));

  const noReasonZh = checkNotOfferedSource({
    row: makeDgbasRow({ healthCellText: "未提供\n主機未回報原因。" }),
    drawer: makeDgbasDrawer({ notOfferedBannerText: "採集主機目前未提供此資料來源\n主機未回報原因。" }),
  });
  assert.equal(noReasonZh.pass, false);
  assert.ok(noReasonZh.violations.includes("data_source_dgbas_table_reason_missing"));
  assert.ok(noReasonZh.violations.includes("data_source_drawer_not_offered_reason_empty"));
});

test("not-offered check rejects Running banner, spoofed Host reason, and hidden banner while allowing header badges", () => {
  const runningBanner = checkNotOfferedSource({
    row: makeDgbasRow(),
    drawer: makeDgbasDrawer({
      notOfferedBannerText: "Running\nHost reason: disabled_by_fetch_policy",
    }),
  });
  assert.equal(runningBanner.pass, false);
  assert.equal(runningBanner.drawerNotOfferedStatusOk, false);
  assert.ok(runningBanner.violations.includes("data_source_drawer_not_offered_status_invalid"));

  const spoofedHostReason = checkNotOfferedSource({
    row: makeDgbasRow({
      healthCellText: "Running\nHost reason: source not offered by host",
      healthBadges: [],
      hasNotOfferedBadge: false,
      hasRunningOrHealthyBadge: false,
    }),
    drawer: makeDgbasDrawer({
      notOfferedBannerText: "Running\nHost reason: source not offered by host",
    }),
  });
  assert.equal(spoofedHostReason.pass, false);
  assert.ok(spoofedHostReason.violations.includes("data_source_dgbas_table_not_offered_missing"));
  assert.ok(spoofedHostReason.violations.includes("data_source_drawer_not_offered_status_invalid"));

  const hiddenBanner = checkNotOfferedSource({
    row: makeDgbasRow(),
    drawer: makeDgbasDrawer({
      notOfferedBannerPresent: true,
      notOfferedBannerVisible: false,
    }),
  });
  assert.equal(hiddenBanner.pass, false);
  assert.ok(hiddenBanner.violations.includes("data_source_drawer_not_offered_missing"));

  // Real DataSourceDetailDrawer renders enabled/healthy badges in the header alongside the Not offered banner.
  const validWithHeaderBadges = checkNotOfferedSource({
    row: makeDgbasRow(),
    drawer: makeDgbasDrawer({
      text: "collector-tw-macro-dgbas\nenabled\nhealthy\nNot offered\nSource is not offered by the collector host\nHost reason: disabled_by_fetch_policy\nDatasets:\ntw_cpi / tw_gdp",
    }),
  });
  assert.equal(validWithHeaderBadges.pass, true);
  assert.deepEqual(validWithHeaderBadges.violations, []);
});

// --- Assertion (2): Drawer datasets & honesty -------------------------------

test("drawer datasets and honesty check passes clean names and catches raw artifacts", () => {
  assert.equal(checkDrawerDatasetsAndHonesty(makeDgbasDrawer({ datasetsText: "tw_price_daily / Monthly revenue / tw_cpi" })).pass, true);
  assert.equal(checkDrawerDatasetsAndHonesty(makeDgbasDrawer({ datasetsText: "—" })).pass, true);

  const objectDataset = checkDrawerDatasetsAndHonesty(
    makeDgbasDrawer({
      text: "Datasets:\ntw_price_daily / [object Object]",
      datasetsText: "tw_price_daily / [object Object]",
    }),
  );
  assert.equal(objectDataset.pass, false);
  assert.ok(objectDataset.violations.includes("data_source_drawer_raw_object"));
  assert.ok(objectDataset.violations.includes("data_source_drawer_datasets_unreadable"));

  const tableObjectDataset = checkDrawerDatasetsAndHonesty(makeDgbasDrawer(), {
    tableDatasetsText: "[object Object]",
  });
  assert.equal(tableObjectDataset.pass, false);
  assert.ok(tableObjectDataset.violations.includes("data_source_drawer_raw_object"));
  assert.ok(tableObjectDataset.violations.includes("data_source_drawer_datasets_unreadable"));

  const rawTokens = checkDrawerDatasetsAndHonesty(
    makeDgbasDrawer({ text: "Value: undefined\nMetric: NaN\nTime: Invalid Date", datasetsText: "tw_cpi" }),
  );
  assert.equal(rawTokens.pass, false);
  assert.ok(rawTokens.violations.includes("data_source_drawer_raw_undefined"));
  assert.ok(rawTokens.violations.includes("data_source_drawer_raw_nan"));
  assert.ok(rawTokens.violations.includes("data_source_drawer_invalid_date"));
});

test("drawer datasets check distinguishes missing field or dropped datasets from legitimate empty data", () => {
  const missingField = checkDrawerDatasetsAndHonesty(
    makeNdcDrawer({ datasetsPresent: false, datasetsText: "" }),
    { tableDatasetsText: "tw_business_indicator" },
  );
  assert.equal(missingField.pass, false);
  assert.equal(missingField.datasetsPresent, false);
  assert.equal(missingField.datasetsReadable, false);
  assert.ok(missingField.violations.includes("data_source_drawer_datasets_missing"));

  const droppedToDash = checkDrawerDatasetsAndHonesty(
    makeNdcDrawer({ datasetsPresent: true, datasetsText: "—" }),
    { tableDatasetsText: "tw_business_indicator" },
  );
  assert.equal(droppedToDash.pass, false);
  assert.ok(droppedToDash.violations.includes("data_source_drawer_datasets_missing"));

  const legitEmpty = checkDrawerDatasetsAndHonesty(
    makeNdcDrawer({ datasetsPresent: true, datasetsText: "—" }),
    { tableDatasetsText: "" },
  );
  assert.equal(legitEmpty.pass, true);
  assert.deepEqual(legitEmpty.violations, []);

  const missingFieldWithoutTable = checkDrawerDatasetsAndHonesty(
    makeNdcDrawer({ datasetsPresent: false, datasetsText: "" }),
    { tableDatasetsText: "" },
  );
  assert.equal(missingFieldWithoutTable.pass, false);
  assert.ok(missingFieldWithoutTable.violations.includes("data_source_drawer_datasets_missing"));
});

// --- Assertion (3): NDC freshness consistency -------------------------------

test("NDC freshness check passes consistent age and newer ingestion age", () => {
  // 2026-12-14 03:00:00 -> 2026-12-24 01:33:00 = ~9.94d.
  assert.equal(checkNdcFreshness(makeNdcDrawer({ ageText: "9.9d ago" }), { nowMs: NOW_MS }).pass, true);
  assert.equal(checkNdcFreshness(makeNdcDrawer({ ageText: "10.0d ago" }), { nowMs: NOW_MS }).pass, true);

  // Legitimate newer last_ingested_at makes age smaller than now - last_record_at.
  const newerIngest = makeNdcDrawer({
    lastRecordValue: "2026-11-30 00:00:00",
    ageText: "2.0d ago",
  });
  assert.equal(checkNdcFreshness(newerIngest, { nowMs: NOW_MS }).pass, true);
});

test("NDC freshness check catches the exact 31.9d regression and invalid timestamps/ages", () => {
  const regressed = checkNdcFreshness(
    makeNdcDrawer({
      lastRecordValue: "2026-12-14 03:00:00",
      ageText: "31.9d ago",
    }),
    { nowMs: NOW_MS },
  );
  assert.equal(regressed.pass, false);
  assert.deepEqual(regressed.violations, ["data_source_ndc_freshness_contradicts_last_record"]);

  assert.deepEqual(
    checkNdcFreshness(makeNdcDrawer({ lastRecordPresent: false }), { nowMs: NOW_MS }).violations,
    ["data_source_ndc_last_record_missing"],
  );
  assert.deepEqual(
    checkNdcFreshness(makeNdcDrawer({ lastRecordValue: "—" }), { nowMs: NOW_MS }).violations,
    ["data_source_ndc_last_record_unparseable"],
  );
  assert.deepEqual(
    checkNdcFreshness(makeNdcDrawer({ ageText: "—" }), { nowMs: NOW_MS }).violations,
    ["data_source_ndc_age_missing_or_unparseable"],
  );
  assert.deepEqual(
    checkNdcFreshness(makeNdcDrawer({ ageText: "-5h ago" }), { nowMs: NOW_MS }).violations,
    ["data_source_ndc_age_invalid"],
  );
  assert.deepEqual(
    checkNdcFreshness(makeNdcDrawer({ lastRecordValue: "2026-12-30 00:00:00", ageText: "0s ago" }), { nowMs: NOW_MS }).violations,
    ["data_source_ndc_last_record_in_future"],
  );
});

test("NDC freshness check validates en-US and zh-TW lastRecordLabel and rejects last_success_at fallback", () => {
  const enFallback = checkNdcFreshness(
    makeNdcDrawer({
      lastRecordLabel: "Last Ingest Success:",
      lastRecordValue: "2026-12-22 01:33:00",
      ageText: "2.0d ago",
    }),
    { nowMs: NOW_MS },
  );
  assert.equal(enFallback.pass, false);
  assert.equal(enFallback.lastRecordLabelOk, false);
  assert.deepEqual(enFallback.violations, ["data_source_ndc_last_record_label_fallback"]);

  const zhFallback = checkNdcFreshness(
    makeNdcDrawer({
      lastRecordLabel: "最後成功擷取時間:",
      lastRecordValue: "2026-12-22 01:33:00",
      ageText: "2.0d ago",
    }),
    { nowMs: NOW_MS },
  );
  assert.equal(zhFallback.pass, false);
  assert.deepEqual(zhFallback.violations, ["data_source_ndc_last_record_label_fallback"]);

  for (const label of ["最後收到資料時間:", "最後收到資料時間："]) {
    const zhValid = checkNdcFreshness(
      makeNdcDrawer({
        lastRecordLabel: label,
        lastRecordValue: "2026-12-22 01:33:00",
        ageText: "2.0d ago",
      }),
      { nowMs: NOW_MS },
    );
    assert.equal(zhValid.pass, true);
    assert.equal(zhValid.lastRecordLabelOk, true);
    assert.deepEqual(zhValid.violations, []);
  }

  const missingLabel = checkNdcFreshness(
    makeNdcDrawer({
      lastRecordLabel: "",
      lastRecordValue: "2026-12-22 01:33:00",
      ageText: "2.0d ago",
    }),
    { nowMs: NOW_MS },
  );
  assert.equal(missingLabel.pass, false);
  assert.deepEqual(missingLabel.violations, ["data_source_ndc_last_record_label_invalid"]);
});

test("evaluateDataSourceDetailChecks catches missing View button, wrong drawer identity, and load timeout", () => {
  const missingViewExplicit = evaluateDataSourceDetailChecks({
    rows: [makeDgbasRow(), makeNdcRow({ hasViewButton: false })],
    openedDrawers: [
      { role: "dgbas_not_offered", sourceId: "collector-tw-macro-dgbas", row: makeDgbasRow(), drawer: makeDgbasDrawer() },
      {
        role: "ndc_freshness",
        sourceId: "collector-tw-macro-ndc",
        row: makeNdcRow({ hasViewButton: false }),
        drawer: { open: false, missingViewButton: true },
      },
    ],
    nowMs: NOW_MS,
  });
  assert.equal(missingViewExplicit.pass, false);
  assert.equal(missingViewExplicit.drawersOpened, 1);
  assert.ok(missingViewExplicit.violations.includes("data_source_view_button_missing"));

  const missingViewOmitted = evaluateDataSourceDetailChecks({
    rows: [makeDgbasRow(), makeNdcRow({ hasViewButton: false })],
    openedDrawers: [
      { role: "dgbas_not_offered", sourceId: "collector-tw-macro-dgbas", row: makeDgbasRow(), drawer: makeDgbasDrawer() },
    ],
    nowMs: NOW_MS,
  });
  assert.equal(missingViewOmitted.pass, false);
  assert.equal(missingViewOmitted.drawersOpened, 1);
  assert.ok(missingViewOmitted.violations.includes("data_source_view_button_missing"));

  const wrongIdentity = evaluateDataSourceDetailChecks({
    rows: [makeDgbasRow(), makeNdcRow()],
    openedDrawers: [
      { role: "dgbas_not_offered", sourceId: "collector-tw-macro-dgbas", row: makeDgbasRow(), drawer: makeDgbasDrawer() },
      {
        role: "ndc_freshness",
        sourceId: "collector-tw-macro-ndc",
        row: makeNdcRow(),
        drawer: makeNdcDrawer({ sourceId: "collector-tw-macro-other" }),
      },
    ],
    nowMs: NOW_MS,
  });
  assert.equal(wrongIdentity.pass, false);
  assert.ok(wrongIdentity.violations.includes("data_source_drawer_identity_mismatch"));

  const loadTimeout = evaluateDataSourceDetailChecks({
    rows: [makeDgbasRow(), makeNdcRow()],
    openedDrawers: [
      { role: "dgbas_not_offered", sourceId: "collector-tw-macro-dgbas", row: makeDgbasRow(), drawer: makeDgbasDrawer() },
      {
        role: "ndc_freshness",
        sourceId: "collector-tw-macro-ndc",
        row: makeNdcRow(),
        drawer: makeNdcDrawer({ loading: true, loadTimedOut: true }),
      },
    ],
    nowMs: NOW_MS,
  });
  assert.equal(loadTimeout.pass, false);
  assert.ok(loadTimeout.violations.includes("data_source_drawer_load_timeout"));
});

// --- Aggregate evaluation, non-GET guard & sanitized summary ----------------

test("evaluateDataSourceDetailChecks flags non-GET requests and keeps output bounded and sanitized", () => {
  const secretReason = "upstream_secret_token_should_never_appear_in_manifest";
  const result = evaluateDataSourceDetailChecks({
    rows: [
      makeDgbasRow({ healthCellText: `Not offered\nHost reason: ${secretReason}` }),
      makeNdcRow(),
    ],
    openedDrawers: [
      {
        role: "dgbas_not_offered",
        sourceId: "collector-tw-macro-dgbas",
        row: makeDgbasRow({ healthCellText: `Not offered\nHost reason: ${secretReason}` }),
        drawer: makeDgbasDrawer({
          notOfferedBannerText: `Source is not offered\nHost reason: ${secretReason}`,
          text: `raw dom payload containing ${secretReason}`,
        }),
      },
      {
        role: "ndc_freshness",
        sourceId: "collector-tw-macro-ndc",
        row: makeNdcRow(),
        drawer: makeNdcDrawer(),
      },
    ],
    nowMs: NOW_MS,
    nonGetRequestCount: 1,
  });

  assert.equal(result.checked, true);
  assert.equal(result.drawersOpened, 2);
  assert.equal(result.maxDrawers, 2);
  assert.equal(result.nonGetRequestCount, 1);
  assert.equal(result.pass, false);
  assert.ok(result.violations.includes("data_source_drawer_non_get_request"));

  const serialized = JSON.stringify(result);
  assert.ok(!serialized.includes(secretReason));
  assert.ok(!serialized.includes("raw dom payload"));

  const md = dataSourceDetailMarkdown(result);
  assert.match(md, /Drawers opened: 2\/2/);
  assert.match(md, /data_source_drawer_non_get_request/);
});

test("runDataSourceDetailChecks degrades safely without Playwright page methods", async () => {
  const result = await runDataSourceDetailChecks(null, { nowMs: NOW_MS });
  assert.equal(result.checked, false);
  assert.equal(result.reason, "no_table_rows");
  assert.equal(result.drawersOpened, 0);
  assert.equal(result.pass, true);
});
