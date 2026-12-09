import i18n from "@/i18n";
import type { TFunction } from "i18next";

/** Resolve additive BFF copy keys without ever exposing a raw key to operators. */
export function agoraCopy(t: TFunction, key: string | undefined, fallback: string): string {
  if (!key) return fallback;
  const translated = t(key, { defaultValue: fallback });
  return translated === key ? fallback : translated;
}

export type WidgetDataStateKey = "loading" | "empty" | "stale" | "denied" | "unavailable";

const WIDGET_DATA_STATE_COPY: Record<"en" | "zh", Record<WidgetDataStateKey, string>> = {
  en: {
    loading: "Loading data…",
    empty: "No data for this widget.",
    stale: "Showing stale data",
    denied: "Access to this data was denied.",
    unavailable: "Data is unavailable.",
  },
  zh: {
    loading: "資料載入中…",
    empty: "此元件目前沒有資料。",
    stale: "顯示過期資料",
    denied: "無權存取此資料。",
    unavailable: "資料無法取得。",
  },
};

/** Explicit widget data-state copy (WidgetDataResolver); never blank, never a raw key. */
export function widgetDataStateCopy(language: string | undefined, state: WidgetDataStateKey): string {
  return WIDGET_DATA_STATE_COPY[language?.toLowerCase().startsWith("zh") ? "zh" : "en"][state];
}

export type PluginBlockCopyKey =
  | "unpinned"
  | "missing"
  | "incompatible"
  | "digest_mismatch"
  | "disabled"
  | "revoked"
  | "denied"
  | "load_failed"
  | "runtime_error"
  | "status_unverified"
  | "status_stale";

const PLUGIN_BLOCK_COPY: Record<"en" | "zh", Record<PluginBlockCopyKey, string>> = {
  en: {
    unpinned: "This widget is not pinned to a reviewed version.",
    missing: "This widget extension is not installed.",
    incompatible: "This widget extension is not compatible with this app version.",
    digest_mismatch: "This widget extension failed its integrity check and was not loaded.",
    disabled: "This widget extension is turned off.",
    revoked: "This widget extension was withdrawn and can no longer be shown.",
    denied: "Access to this widget's data was denied.",
    load_failed: "This widget extension could not be loaded.",
    runtime_error: "This widget extension stopped because of an error.",
    status_unverified: "This widget extension has not been verified yet, so it is not shown.",
    status_stale: "This widget extension stopped because its status could not be re-verified in time.",
  },
  zh: {
    unpinned: "此元件尚未綁定已審核版本。",
    missing: "尚未安裝此元件擴充。",
    incompatible: "此元件擴充與目前應用版本不相容。",
    digest_mismatch: "此元件擴充未通過完整性檢查，未載入。",
    disabled: "此元件擴充已停用。",
    revoked: "此元件擴充已被撤回，無法顯示。",
    denied: "無權存取此元件的資料。",
    load_failed: "無法載入此元件擴充。",
    runtime_error: "此元件擴充因錯誤而停止。",
    status_unverified: "此元件擴充尚未通過驗證，暫不顯示。",
    status_stale: "此元件擴充的狀態未能及時重新驗證，已停止。",
  },
};

/** Product-safe plugin block copy; never a raw reason code or stack. */
export function pluginBlockCopy(language: string | undefined, reason: PluginBlockCopyKey): string {
  return PLUGIN_BLOCK_COPY[language?.toLowerCase().startsWith("zh") ? "zh" : "en"][reason];
}

export type WidgetDataReasonKey =
  | "UNAPPROVED_DATA_SOURCE"
  | "REGISTRY_VERSION_UNSUPPORTED"
  | "INACTIVE_WIDGET_TYPE"
  | "UNWIRED_WIDGET_TYPE"
  | "RULE_NOT_FOUND"
  | "RULE_DIGEST_MISMATCH"
  | "DATASET_NOT_ENTITLED"
  | "DATASET_UNAVAILABLE"
  | "WINDOW_TOO_LARGE"
  | "INVALID_RULE"
  | "INVALID_REQUEST"
  | "INSUFFICIENT_HISTORY";

const WIDGET_DATA_REASON_COPY: Record<"en" | "zh", Record<WidgetDataReasonKey, string>> = {
  en: {
    UNAPPROVED_DATA_SOURCE: "Data source is not permitted by the pinned widget registry.",
    REGISTRY_VERSION_UNSUPPORTED: "This widget's pinned registry version is not supported.",
    INACTIVE_WIDGET_TYPE: "This widget type is inactive and cannot load data.",
    UNWIRED_WIDGET_TYPE: "No live data adapter is connected for this widget yet.",
    RULE_NOT_FOUND: "The referenced factor rule could not be found.",
    RULE_DIGEST_MISMATCH: "Factor rule digest changed; refresh the widget pin before querying.",
    DATASET_NOT_ENTITLED: "Your account does not have entitlement for this dataset.",
    DATASET_UNAVAILABLE: "The governed dataset is currently unavailable.",
    WINDOW_TOO_LARGE: "Requested time window exceeds the allowed query limit.",
    INVALID_RULE: "Factor rule definition failed validation.",
    INVALID_REQUEST: "Widget query parameters are incomplete or invalid.",
    INSUFFICIENT_HISTORY: "Not enough historical bars to compute this series.",
  },
  zh: {
    UNAPPROVED_DATA_SOURCE: "此元件資料來源不在所鎖定註冊表的允許清單中。",
    REGISTRY_VERSION_UNSUPPORTED: "此元件鎖定的註冊表版本不受支援，無法載入資料。",
    INACTIVE_WIDGET_TYPE: "此元件類型目前已停用，無法載入資料。",
    UNWIRED_WIDGET_TYPE: "此元件尚未串接即時資料來源。",
    RULE_NOT_FOUND: "找不到指定的因子規則。",
    RULE_DIGEST_MISMATCH: "因子規則摘要已變更，請更新規則鎖定後再查詢。",
    DATASET_NOT_ENTITLED: "目前帳號無此資料集的存取權限。",
    DATASET_UNAVAILABLE: "受管資料集目前無法取得。",
    WINDOW_TOO_LARGE: "查詢時間區間超過系統上限，請縮小範圍。",
    INVALID_RULE: "因子規則驗證未通過。",
    INVALID_REQUEST: "元件查詢參數不完整或格式無效。",
    INSUFFICIENT_HISTORY: "歷史資料筆數不足，無法計算此序列。",
  },
};

/** Optional localized explanation for known widget unavailable reasons; returns null for unknown codes. */
export function widgetDataReasonCopy(
  language: string | undefined,
  reason: string | null | undefined,
): string | null {
  if (!reason) return null;
  const locale = language?.toLowerCase().startsWith("zh") ? "zh" : "en";
  return Object.prototype.hasOwnProperty.call(WIDGET_DATA_REASON_COPY[locale], reason)
    ? WIDGET_DATA_REASON_COPY[locale][reason as WidgetDataReasonKey]
    : null;
}

export type WorkspaceAcceptConflictKey =
  | "precondition_required"
  | "workspace_already_exists"
  | "workspace_etag_mismatch";

const WORKSPACE_ACCEPT_CONFLICT_COPY: Record<"en" | "zh", Record<WorkspaceAcceptConflictKey, string>> = {
  en: {
    precondition_required: "Workspace version check is required before applying. Reload the workspace and try again.",
    workspace_already_exists: "A workspace already exists for this strategy. Refresh to load the latest saved version.",
    workspace_etag_mismatch: "The workspace was updated elsewhere. Refresh to load the latest version before applying.",
  },
  zh: {
    precondition_required: "套用前需要操盤室版本驗證標頭，請重新載入後再試一次。",
    workspace_already_exists: "此策略已建立操盤室工作區，請重新整理以載入最新版本。",
    workspace_etag_mismatch: "操盤室工作區已於其他位置更新，請重新整理後再套用變更。",
  },
};

/** Localized zh-TW / en-US copy for atomic CAS If-Match / 412 / 428 workspace proposal acceptance conflicts. */
export function workspaceAcceptConflictCopy(
  language: string | undefined,
  kind: WorkspaceAcceptConflictKey,
): string {
  return WORKSPACE_ACCEPT_CONFLICT_COPY[language?.toLowerCase().startsWith("zh") ? "zh" : "en"][kind];
}

export type VegaWidgetCopyKey =
  | "unsupportedKind"
  | "invalidSpec"
  | "dataLimitExceeded"
  | "renderFailed"
  | "compatibilityUnavailable";

export const VEGA_WIDGET_I18N_KEYS: Record<VegaWidgetCopyKey, string> = {
  unsupportedKind: "agora.widgets.vega.unsupportedKind",
  invalidSpec: "agora.widgets.vega.invalidSpec",
  dataLimitExceeded: "agora.widgets.vega.dataLimitExceeded",
  renderFailed: "agora.widgets.vega.renderFailed",
  compatibilityUnavailable: "agora.widgets.vega.compatibilityUnavailable",
};

export const VEGA_WIDGET_COPY: Record<"en" | "zh", Record<VegaWidgetCopyKey, string>> = {
  en: {
    unsupportedKind: "This chart type is not supported by the advanced renderer.",
    invalidSpec: "Chart specification failed validation and cannot be rendered.",
    dataLimitExceeded: "Data exceeds the 10,000-row chart limit; please narrow the window.",
    renderFailed: "Chart rendering failed; please refresh or adjust the configuration.",
    compatibilityUnavailable: "This widget version requires an updated renderer and is currently unavailable.",
  },
  zh: {
    unsupportedKind: "此圖表類型暫不支援進階檢視。",
    invalidSpec: "圖表規格驗證未通過，無法顯示。",
    dataLimitExceeded: "資料筆數超過圖表顯示上限（10,000 筆），請縮小時間區間。",
    renderFailed: "圖表繪製發生錯誤，請重新整理或調整設定。",
    compatibilityUnavailable: "此元件版本需要新版檢視引擎，目前暫時無法顯示。",
  },
};

// Register canonical SD_FREEZE_VEGA_LITE §7 keys into i18next without exposing raw keys.
if (typeof i18n?.addResourceBundle === "function") {
  i18n.addResourceBundle(
    "en-US",
    "translation",
    { agora: { widgets: { vega: VEGA_WIDGET_COPY.en } } },
    true,
    true,
  );
  i18n.addResourceBundle(
    "zh-TW",
    "translation",
    { agora: { widgets: { vega: VEGA_WIDGET_COPY.zh } } },
    true,
    true,
  );
}

/** Localized zh-TW / en-US copy for Vega-Lite adapter user-visible states (SD_FREEZE_VEGA_LITE §7). */
export function vegaWidgetCopy(
  language: string | undefined,
  key: VegaWidgetCopyKey,
): string {
  return VEGA_WIDGET_COPY[language?.toLowerCase().startsWith("zh") ? "zh" : "en"][key];
}

/** Map typed Vega adapter / compatibility diagnostic codes to their canonical localized copy key. */
export function vegaWidgetErrorToCopyKey(code: string): VegaWidgetCopyKey {
  switch (code) {
    case "UNSUPPORTED_VEGA_KIND":
      return "unsupportedKind";
    case "VEGA_DATA_LIMIT_EXCEEDED":
      return "dataLimitExceeded";
    case "VEGA_RENDER_FAILED":
      return "renderFailed";
    case "RENDERER_ADAPTER_UNAVAILABLE":
    case "RENDERER_ADAPTER_RETIRED":
    case "ADAPTER_NOT_ALLOWED":
    case "REGISTRY_VERSION_UNSUPPORTED":
    case "SPEC_VERSION_UNSUPPORTED":
    case "VEGA_COMPATIBILITY_UNAVAILABLE":
      return "compatibilityUnavailable";
    default:
      return "invalidSpec";
  }
}

// ── Agora Widget & Workspace Template Library copy (Doc 06 §§5-11) ───────────

export const LIBRARY_COPY = {
  en: {
    toolbarLabel: "Library",
    openDrawerAria: "Open Widget & Workspace Template Library",
    closeDrawerAria: "Close Widget & Workspace Template Library",
    drawerTitle: "Widget & Template Library",
    drawerSubtitle: "Save, collect, share, import/export, and install pinned Widgets and Workspace Templates.",
    close: "Close",
    refresh: "Refresh",
    loading: "Loading library…",
    emptyResults: "No matching Widgets or Workspace Templates found.",
    scopeAll: "All Authorized",
    scopeMine: "My Widgets & Templates",
    scopeCollection: "My Collection",
    scopeShared: "Shared With Me",
    scopeTenant: "Team Published",
    scopeInstalled: "Installed",
    searchPlaceholder: "Search titles, descriptions, tags…",
    filterAllKinds: "All Kinds",
    filterWidget: "Widget",
    filterTemplate: "Workspace Template",
    filterAllRenderers: "All Renderers",
    filterDataSourcePlaceholder: "Data source filter…",
    filterCompatibilityAll: "All Compatibility",
    filterTagPlaceholder: "Tag filter…",
    loadMore: "Load More",
    totalCount: "{{count}} item(s)",
    openImport: "Import Package",
    saveCurrentWorkspace: "Save Workspace as Template",
    saveWidgetAction: "Save to My Widgets",
    openLibraryFromWorkspace: "Library",
    browseLibraryFromAddDialog: "Browse My Widgets & Templates Library",
    collectAction: "Collect",
    collectedBadge: "Collected",
    removeCollection: "Remove from Collection",
    folderLabel: "Folder",
    personalTagsLabel: "Personal Tags (comma-separated)",
    followUpdatesLabel: "Follow version updates",
    saveCollectionMeta: "Update Bookmark",
    accessUnavailable: "Access unavailable",
    updateAvailableBadge: "Update v{{version}} available",
    pinnedVersionLabel: "Pinned v{{version}}",
    statusActive: "Active",
    statusUpgraded: "Upgraded",
    statusRolledBack: "Rolled Back",
    statusUninstalled: "Uninstalled",
    statusRevokedBlocked: "Blocked (Revoked)",
    statusRetired: "Retired",
    visibilityPrivate: "Private",
    visibilityShared: "Shared",
    visibilityTenantPublished: "Team Published",
    pubStatePublished: "Published",
    pubStateDeprecated: "Deprecated",
    pubStateUnlisted: "Unlisted",
    pubStateRevoked: "Revoked",
    pubStateRetiredTombstone: "Retired",
    attributionVerified: "Publisher Verified",
    attributionUnverified: "Unverified Imported Attribution",
    detailTitle: "Asset Details",
    inspectAction: "Inspect",
    installAction: "Install / Reuse",
    publishAction: "Publish / Share",
    exportAction: "Export Package",
    deleteAssetAction: "Delete Private Asset",
    deleteAssetConfirm: "Delete this private asset? Referenced shared releases will be tombstoned safely.",
    unlistAction: "Unlist Release",
    deprecateAction: "Deprecate Release",
    revokeAction: "Revoke Unsafe Release",
    dependencyLockHeading: "Exact Dependency Pins",
    registryPinLabel: "Registry",
    contentDigestLabel: "Content Digest",
    pluginsPinLabel: "Reviewed Plugins",
    vegaPinLabel: "Vega-Lite Runtime",
    factorRulesPinLabel: "Factor Rules",
    dataSourcesPinLabel: "Required Data Sources",
    releasesHeading: "Immutable Releases",
    noReleases: "Private draft only — not yet published.",
    saveDialogTitleWidget: "Save Widget to My Widgets",
    saveDialogTitleTemplate: "Save Workspace as Template",
    publishDialogTitle: "Publish & Share Release",
    titleLabel: "Title",
    descriptionLabel: "Description",
    categoriesLabel: "Categories (comma-separated)",
    tagsLabel: "Tags (comma-separated)",
    canExportLabel: "Allow portable sanitized export",
    parameterSlotsHeading: "Reusable Parameter Slots",
    addParameterSlot: "Add Parameter Slot",
    slotNamePlaceholder: "Slot key (e.g. symbol)",
    slotLabelPlaceholder: "Display label",
    slotDefaultPlaceholder: "Default value",
    saveDraftSubmit: "Save Private Draft",
    saving: "Saving…",
    savedSuccess: "Saved privately to My Widgets & Templates.",
    targetVisibilityLabel: "Audience",
    releaseVersionLabel: "Exact Release Version (SemVer X.Y.Z)",
    compatibilityClassLabel: "Compatibility Class",
    previewPublishAction: "Preview Sanitized Publish",
    confirmPublishAction: "Confirm & Publish Immutable Release",
    sanitizationNotice: "Redacted private/sensitive fields before publication:",
    sanitizationClean: "No sensitive fields required redaction.",
    audienceSummaryLabel: "Target Audience",
    previewDigestLabel: "Preview Digest",
    grantsHeading: "Explicit Sharing Grants",
    principalTypeLabel: "Principal Type",
    principalIdPlaceholder: "User / Role / Group ID (same tenant)",
    permissionLabel: "Permission",
    addGrantAction: "Add / Update Grant",
    revokeGrantAction: "Revoke Grant",
    installDialogTitle: "Install Preview & Recipient Binding",
    upgradeDialogTitle: "Upgrade Pinned Installation",
    rollbackDialogTitle: "Rollback Pinned Installation",
    uninstallDialogTitle: "Uninstall from Workspace",
    noWorkspaceNotice: "Open a Trading Room strategy workspace first to install or apply Library items.",
    recipientBindingsHeading: "Recipient Parameter Bindings",
    recipientBindingsHint: "Values bind strictly to your own account context; author credentials and data scope are never copied.",
    optionalWidgetsHeading: "Optional Template Widgets",
    optionalWidgetsHint: "Deselecting optional widgets creates a private copied draft instead of pinning the original release.",
    acknowledgeDeprecationLabel: "I acknowledge this release is deprecated and want to proceed.",
    saveUnavailableDraftAction: "Save as Private Draft (Unavailable Sources Marked)",
    generatePreviewAction: "Generate Preview",
    applyAction: "Confirm & Apply to Workspace",
    retryApplyAction: "Retry Apply (Same Operation Key)",
    refreshAndRepreviewAction: "Refresh Workspace & Re-Preview",
    previewReadySummary: "Preview ready (exact workspace lock captured).",
    cannotActivateWarning: "Required dependencies or data entitlements are missing; activation is blocked.",
    copiedDraftAppliedNotice: "Saved partial selection as your private copied draft ({{draftId}}) and updated the workspace.",
    upgradeAction: "Upgrade",
    rollbackAction: "Rollback",
    uninstallAction: "Uninstall",
    chooseReplacementAction: "Choose Compatible Replacement",
    revokedBannerTitle: "Installed plugin or release was revoked for safety",
    revokedBannerBody: "Execution is blocked despite the pinned version. Your workspace layout and configuration are preserved; choose a reviewed compatible replacement or uninstall.",
    dataDeltaLabel: "Data changes",
    rendererDeltaLabel: "Renderer changes",
    factorRuleDeltaLabel: "Factor rule changes",
    removesWidgetsLabel: "Removes widgets",
    removesViewsLabel: "Removes views",
    exportDialogTitle: "Export Portable Package (agora.library.package.v1)",
    importDialogTitle: "Import Portable Package",
    exportRunAction: "Generate Sanitized Package",
    copyJsonAction: "Copy JSON",
    copiedJson: "Copied!",
    downloadJsonAction: "Download .json",
    packageSizeLabel: "Package Size",
    importPasteLabel: "Paste agora.library.package.v1 JSON or choose a .json file",
    importSubmitAction: "Validate & Import as Private Draft",
    importDraftCreated: "Imported as a private draft. Active workspaces were not modified.",
    importMissingNotice: "Imported draft reports missing dependencies or unavailable sources:",
    semverInvalidError: "Version must be an exact SemVer (e.g. 1.0.0); ranges and 'latest' are not allowed.",
    jsonInvalidError: "Input is not valid JSON.",
    packageTooLargeError: "Portable package exceeds the 256 KiB ceiling.",
    errNotFound: "Item not found or you do not have access. Return to your collection.",
    errForbiddenSensitivity: "Export is blocked by this widget's data sensitivity policy.",
    errForbiddenPermission: "Your account does not have permission for this Library action.",
    errSourceEntitlement: "Required data source entitlement is missing for your account. Rebind sources or save a private draft.",
    errSchemaOrRegistry: "Saved asset is incompatible with the pinned Widget Registry or schema version.",
    errUnpinnedDependency: "Exact immutable version pins are required ('latest' and ranges are rejected).",
    errReleaseRevoked: "This release or plugin has been revoked for safety. Configuration is preserved; choose a reviewed compatible replacement.",
    errReleaseUnlisted: "This release was unlisted and can no longer be newly installed. Refresh Library search.",
    errDeprecationAckRequired: "This release is deprecated. Review the replacement version or explicitly acknowledge before installing.",
    errImportDigestMismatch: "Package digest mismatch — import rejected with zero changes.",
    errImportForbiddenContent: "Package contains prohibited scripts, URLs, credentials, or disallowed interactions — import rejected.",
    errImportSchemaInvalid: "Package schema is invalid or unsupported — import rejected.",
    errPackageTooLarge: "Package exceeds the 256 KiB total or 128 KiB per-widget size limit.",
    errMissingIfMatch: "Workspace or asset version check is required. Refresh and retry.",
    errCasConflict: "Workspace or asset changed concurrently. Refresh to load the latest version and regenerate the preview.",
    errIdempotencyConflict: "Operation key conflict with a different payload. Start a new action.",
    errRetryablePersistence: "Temporary persistence error. Retry with the same operation key to recover safely without duplicates.",
    errQuotaReached: "Library daily operation or storage quota reached. Prune unreferenced drafts or reuse an existing revision.",
    errGeneric: "Library operation failed. Please review and try again.",
  },
  zh: {
    toolbarLabel: "元件與範本庫",
    openDrawerAria: "開啟元件與工作區範本庫",
    closeDrawerAria: "關閉元件與工作區範本庫",
    drawerTitle: "元件與工作區範本庫",
    drawerSubtitle: "管理我的元件與範本、收藏分類、團隊發佈、匯出匯入，並透過標準預覽與套用流程安裝鎖定版本。",
    close: "關閉",
    refresh: "重新整理",
    loading: "載入元件庫中…",
    emptyResults: "找不到符合條件的元件或工作區範本。",
    scopeAll: "全部可用",
    scopeMine: "我的元件與範本",
    scopeCollection: "我的收藏",
    scopeShared: "與我共享",
    scopeTenant: "團隊發佈",
    scopeInstalled: "已安裝",
    searchPlaceholder: "搜尋名稱、說明或標籤…",
    filterAllKinds: "全部類型",
    filterWidget: "單一元件",
    filterTemplate: "工作區範本",
    filterAllRenderers: "全部檢視引擎",
    filterDataSourcePlaceholder: "篩選資料來源…",
    filterCompatibilityAll: "全部相容狀態",
    filterTagPlaceholder: "篩選標籤…",
    loadMore: "載入更多",
    totalCount: "共 {{count}} 筆",
    openImport: "匯入封裝檔",
    saveCurrentWorkspace: "儲存為工作區範本",
    saveWidgetAction: "儲存至我的元件",
    openLibraryFromWorkspace: "元件與範本庫",
    browseLibraryFromAddDialog: "瀏覽我的元件與範本庫",
    collectAction: "加入收藏",
    collectedBadge: "已收藏",
    removeCollection: "移出收藏",
    folderLabel: "資料夾",
    personalTagsLabel: "個人標籤（以逗號分隔）",
    followUpdatesLabel: "追蹤版本更新通知",
    saveCollectionMeta: "更新收藏設定",
    accessUnavailable: "目前已無存取權限",
    updateAvailableBadge: "有新版 v{{version}} 可升級",
    pinnedVersionLabel: "已鎖定 v{{version}}",
    statusActive: "使用中",
    statusUpgraded: "已升級",
    statusRolledBack: "已回滾",
    statusUninstalled: "已移除",
    statusRevokedBlocked: "已停用（安全撤回）",
    statusRetired: "已退役",
    visibilityPrivate: "私人",
    visibilityShared: "指定共享",
    visibilityTenantPublished: "團隊公開",
    pubStatePublished: "已發佈",
    pubStateDeprecated: "已棄用",
    pubStateUnlisted: "已下架",
    pubStateRevoked: "已撤回",
    pubStateRetiredTombstone: "已退役保留",
    attributionVerified: "發佈來源已驗證",
    attributionUnverified: "匯入來源未驗證",
    detailTitle: "元件／範本詳情",
    inspectAction: "檢視",
    installAction: "安裝／套用",
    publishAction: "發佈／共享",
    exportAction: "匯出封裝檔",
    deleteAssetAction: "刪除私人項目",
    deleteAssetConfirm: "確定刪除此私人項目？已被引用的發佈版本將以安全墓碑保留。",
    unlistAction: "下架版本",
    deprecateAction: "標記棄用",
    revokeAction: "安全撤回版本",
    dependencyLockHeading: "精確版本鎖定（Dependency Lock）",
    registryPinLabel: "元件註冊表",
    contentDigestLabel: "內容摘要",
    pluginsPinLabel: "已審核擴充元件",
    vegaPinLabel: "Vega-Lite 執行合約",
    factorRulesPinLabel: "因子規則",
    dataSourcesPinLabel: "必要資料來源",
    releasesHeading: "不可變發佈版本",
    noReleases: "目前僅為私人草稿，尚未發佈。",
    saveDialogTitleWidget: "儲存元件至「我的元件」",
    saveDialogTitleTemplate: "儲存工作區為私人範本",
    publishDialogTitle: "發佈與共享不可變版本",
    titleLabel: "名稱",
    descriptionLabel: "說明",
    categoriesLabel: "分類（以逗號分隔）",
    tagsLabel: "標籤（以逗號分隔）",
    canExportLabel: "允許脫敏後匯出可攜封裝檔",
    parameterSlotsHeading: "可重用參數槽（Parameter Slots）",
    addParameterSlot: "新增參數槽",
    slotNamePlaceholder: "參數鍵名（如 symbol）",
    slotLabelPlaceholder: "顯示標籤",
    slotDefaultPlaceholder: "預設值",
    saveDraftSubmit: "儲存私人草稿",
    saving: "儲存中…",
    savedSuccess: "已以私人草稿儲存至「我的元件與範本」。",
    targetVisibilityLabel: "公開對象",
    releaseVersionLabel: "精確語意版本（SemVer X.Y.Z）",
    compatibilityClassLabel: "相容層級",
    previewPublishAction: "預覽脫敏與發佈內容",
    confirmPublishAction: "確認發佈不可變版本",
    sanitizationNotice: "發佈前已自動遮蔽／移除以下敏感欄位：",
    sanitizationClean: "未偵測到需遮蔽的敏感欄位。",
    audienceSummaryLabel: "目標對象",
    previewDigestLabel: "預覽摘要",
    grantsHeading: "指定共享授權",
    principalTypeLabel: "對象類型",
    principalIdPlaceholder: "同租戶的使用者／角色／群組代碼",
    permissionLabel: "授權範圍",
    addGrantAction: "新增／更新授權",
    revokeGrantAction: "撤銷授權",
    installDialogTitle: "安裝預覽與接收方綁定",
    upgradeDialogTitle: "升級鎖定版本",
    rollbackDialogTitle: "回滾至先前版本",
    uninstallDialogTitle: "從工作區移除安裝項目",
    noWorkspaceNotice: "請先於「交易操盤室」開啟策略工作區，再進行安裝或套用。",
    recipientBindingsHeading: "接收方參數綁定",
    recipientBindingsHint: "所有參數僅綁定至您自己的帳號權限與範圍，絕不會複製原作者憑證或資料權限。",
    optionalWidgetsHeading: "可選範本元件",
    optionalWidgetsHint: "取消勾選部分元件時，系統將建立您的私人複製草稿，不會標記為原版完整鎖定安裝。",
    acknowledgeDeprecationLabel: "我已知悉此版本已棄用，仍確認繼續安裝。",
    saveUnavailableDraftAction: "存為私人草稿（標記缺少資料來源的元件）",
    generatePreviewAction: "產生套用預覽",
    applyAction: "確認套用至工作區",
    retryApplyAction: "以相同作業鍵重試套用",
    refreshAndRepreviewAction: "重新整理工作區並重新預覽",
    previewReadySummary: "預覽已就緒（已鎖定目前工作區版本標頭）。",
    cannotActivateWarning: "缺少必要資料權限或相依套件，目前無法啟用。",
    copiedDraftAppliedNotice: "已將部分選取結果存為私人複製草稿（{{draftId}}）並套用至工作區。",
    upgradeAction: "檢視升級",
    rollbackAction: "回滾版本",
    uninstallAction: "移除安裝",
    chooseReplacementAction: "選擇已審核替代版本",
    revokedBannerTitle: "已安裝的擴充元件或版本已因安全原因撤回",
    revokedBannerBody: "即使已鎖定版本，系統仍已阻斷受影響元件執行；您的工作區版面與設定已完整保留，請透過預覽切換至相容替代版本或移除。",
    dataDeltaLabel: "資料來源變更",
    rendererDeltaLabel: "檢視引擎變更",
    factorRuleDeltaLabel: "因子規則變更",
    removesWidgetsLabel: "將移除的元件",
    removesViewsLabel: "將移除的檢視頁",
    exportDialogTitle: "匯出可攜封裝檔（agora.library.package.v1）",
    importDialogTitle: "匯入可攜封裝檔",
    exportRunAction: "產生脫敏封裝檔",
    copyJsonAction: "複製 JSON",
    copiedJson: "已複製！",
    downloadJsonAction: "下載 .json 檔",
    packageSizeLabel: "封裝大小",
    importPasteLabel: "貼上 agora.library.package.v1 JSON 或選擇 .json 檔案",
    importSubmitAction: "驗證並匯入為私人草稿",
    importDraftCreated: "已匯入為私人草稿，未更動目前使用中的工作區。",
    importMissingNotice: "匯入草稿偵測到缺少的相依項目或無權限資料來源：",
    semverInvalidError: "版本號必須為精確 SemVer（例如 1.0.0），不可使用 latest 或範圍符號。",
    jsonInvalidError: "輸入內容不是有效的 JSON 格式。",
    packageTooLargeError: "可攜封裝檔超過 256 KiB 上限。",
    errNotFound: "找不到該項目或目前帳號無權存取，請返回我的收藏。",
    errForbiddenSensitivity: "此元件的資料敏感等級禁止匯出。",
    errForbiddenPermission: "目前帳號無此元件庫操作的授權。",
    errSourceEntitlement: "目前帳號缺少必要資料來源權限，請重新綁定來源或另存私人草稿。",
    errSchemaOrRegistry: "此項目與鎖定的元件註冊表或結構版本不相容，原設定已保留不變。",
    errUnpinnedDependency: "必須使用精確不可變版本鎖定，不可使用 latest 或版本範圍。",
    errReleaseRevoked: "此版本或擴充元件已因安全原因撤回；原設定已保留，請改用已審核的相容替代版本。",
    errReleaseUnlisted: "此發佈版本已下架，無法再進行新安裝；請重新整理元件庫搜尋結果。",
    errDeprecationAckRequired: "此版本已標記棄用，請先檢視替代版本或勾選確認後再安裝。",
    errImportDigestMismatch: "封裝檔摘要驗證不符，已拒絕匯入且未建立任何草稿或工作區變更。",
    errImportForbiddenContent: "封裝檔包含受禁止的腳本、外部網址、憑證或危險互動動作，已拒絕匯入。",
    errImportSchemaInvalid: "封裝檔格式或結構不受支援，已拒絕匯入。",
    errPackageTooLarge: "封裝檔超過 256 KiB 總上限或 128 KiB 單一元件上限。",
    errMissingIfMatch: "套用前需要工作區或項目的版本標頭，請重新整理後再試。",
    errCasConflict: "工作區或項目已於他處更新，請重新載入最新版本並重新產生預覽。",
    errIdempotencyConflict: "相同作業鍵對應到不同的請求內容，請重新發起操作。",
    errRetryablePersistence: "暫時性儲存失敗，請使用相同作業鍵安全重試以避免重複安裝。",
    errQuotaReached: "已達元件庫每日異動或容量上限，請清理未引用草稿或重用既有版本（系統不會自動刪除已鎖定項目）。",
    errGeneric: "元件庫作業失敗，請檢查內容後重試。",
  },
} as const;

export type LibraryCopyKey = keyof typeof LIBRARY_COPY.en;

if (typeof i18n?.addResourceBundle === "function") {
  i18n.addResourceBundle(
    "en-US",
    "translation",
    { agora: { library: LIBRARY_COPY.en } },
    true,
    true,
  );
  i18n.addResourceBundle(
    "zh-TW",
    "translation",
    { agora: { library: LIBRARY_COPY.zh } },
    true,
    true,
  );
}

/** Localized zh-TW / en-US copy for Agora Library UI with simple `{{var}}` interpolation. */
export function libraryCopy(
  language: string | undefined,
  key: LibraryCopyKey,
  vars?: Record<string, string | number>,
): string {
  const locale = language?.toLowerCase().startsWith("zh") ? "zh" : "en";
  let text: string = LIBRARY_COPY[locale][key];
  if (vars) {
    for (const [k, v] of Object.entries(vars)) {
      text = text.replace(new RegExp(`\\{\\{${k}\\}\\}`, "g"), String(v));
    }
  }
  return text;
}

/** Map Doc 06 §9 / SD Freeze §3.6 Library errors to safe Agora-only localized recovery copy. */
export function libraryErrorCopy(
  language: string | undefined,
  error: unknown,
): string {
  const errObj = error as { status?: number; details?: Record<string, unknown> } | null | undefined;
  const detailType =
    typeof errObj?.details?.detail_type === "string"
      ? errObj.details.detail_type
      : typeof errObj?.details?.reason === "string"
        ? errObj.details.reason
        : "";
  switch (detailType) {
    case "library_resource_not_found":
      return libraryCopy(language, "errNotFound");
    case "library_export_forbidden_by_sensitivity":
    case "library_export_not_permitted":
      return libraryCopy(language, "errForbiddenSensitivity");
    case "library_export_permission_required":
    case "library_install_permission_required":
    case "library_admin_required":
    case "library_owner_required":
      return libraryCopy(language, "errForbiddenPermission");
    case "library_source_entitlement_missing":
      return libraryCopy(language, "errSourceEntitlement");
    case "library_schema_or_registry_incompatible":
      return libraryCopy(language, "errSchemaOrRegistry");
    case "library_unpinned_dependency_rejected":
      return libraryCopy(language, "errUnpinnedDependency");
    case "library_release_revoked":
    case "library_plugin_unavailable":
      return libraryCopy(language, "errReleaseRevoked");
    case "library_release_unlisted":
      return libraryCopy(language, "errReleaseUnlisted");
    case "library_release_deprecated_ack_required":
      return libraryCopy(language, "errDeprecationAckRequired");
    case "library_import_digest_mismatch":
      return libraryCopy(language, "errImportDigestMismatch");
    case "library_import_forbidden_content":
    case "library_publish_forbidden_metadata":
    case "library_export_forbidden_metadata":
      return libraryCopy(language, "errImportForbiddenContent");
    case "library_import_schema_invalid":
      return libraryCopy(language, "errImportSchemaInvalid");
    case "library_package_too_large":
      return libraryCopy(language, "errPackageTooLarge");
    case "missing_if_match":
      return libraryCopy(language, "errMissingIfMatch");
    case "workspace_etag_mismatch":
    case "workspace_already_exists":
    case "library_asset_etag_mismatch":
    case "library_publish_preview_stale":
      return libraryCopy(language, "errCasConflict");
    case "idempotency_payload_mismatch":
      return libraryCopy(language, "errIdempotencyConflict");
    case "library_persistence_retryable":
      return libraryCopy(language, "errRetryablePersistence");
    case "library_daily_quota_exceeded":
    case "library_quota_reached":
      return libraryCopy(language, "errQuotaReached");
    default:
      break;
  }
  switch (errObj?.status) {
    case 404:
      return libraryCopy(language, "errNotFound");
    case 403:
      return libraryCopy(language, "errForbiddenPermission");
    case 412:
      return libraryCopy(language, "errCasConflict");
    case 413:
      return libraryCopy(language, "errPackageTooLarge");
    case 428:
      return libraryCopy(language, "errMissingIfMatch");
    case 429:
      return libraryCopy(language, "errQuotaReached");
    case 503:
      return libraryCopy(language, "errRetryablePersistence");
    default:
      return libraryCopy(language, "errGeneric");
  }
}
