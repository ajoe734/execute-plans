import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { useV5Live, __resetV5LiveCacheForTests } from "@/management/pages/v5/useV5Live";
import { managementConsoleReads } from "./managementConsoleReads";
import { liveStatus } from "./liveStatus";
import {
  assertNoRawSecrets,
  extractDataSourceEnvelopeItems,
  readCockpitDataSources,
  isValidSecretRefId,
  managementDataSourceReads,
  managementDataSourceWrites,
  normalizeDataSourceReasonCode,
  normalizeManagementDataSourceDetail,
  resolveDataSourceSurfaceState,
} from "./managementDataSources";

describe("managementDataSources client", () => {
  describe("assertNoRawSecrets and isValidSecretRefId", () => {
    it("allows vault://, env://, and ref:// secret references", () => {
      expect(isValidSecretRefId("vault://secret/market-data-key")).toBe(true);
      expect(isValidSecretRefId("env://MARKET_DATA_API_KEY")).toBe(true);
      expect(isValidSecretRefId("ref://secrets/provider/shioaji")).toBe(true);
      expect(isValidSecretRefId("")).toBe(true);
      expect(isValidSecretRefId(undefined)).toBe(true);

      expect(() =>
        assertNoRawSecrets({
          secret_ref_id: "vault://secret/market-data-key",
          apiKey: "env://MARKET_DATA_API_KEY",
          custom_secret_ref_id: "ref://secrets/custom",
        }),
      ).not.toThrow();
    });

    it("rejects short or raw plain text secret_ref_id values", () => {
      expect(isValidSecretRefId("raw123")).toBe(false);
      expect(isValidSecretRefId("my-api-key")).toBe(false);
      expect(isValidSecretRefId("sk_live_93847291847192847192")).toBe(false);
      expect(isValidSecretRefId("12345")).toBe(false);
      expect(isValidSecretRefId("plain_token")).toBe(false);

      expect(() =>
        assertNoRawSecrets({
          secret_ref_id: "raw-token-12345",
        }),
      ).toThrow(/Invalid secret_ref_id/);

      expect(() =>
        assertNoRawSecrets({
          secret_ref_id: "short",
        }),
      ).toThrow(/Invalid secret_ref_id/);

      expect(() =>
        assertNoRawSecrets({
          connector_config: {
            secret_ref_id: "12345",
          },
        }),
      ).toThrow(/Invalid secret_ref_id/);

      expect(() =>
        assertNoRawSecrets({
          provider_secret_ref_id: "plain-secret-ref",
        }),
      ).toThrow(/Invalid secret_ref_id/);
    });

    it("throws when raw inline secret keys contain plain strings", () => {
      expect(() =>
        assertNoRawSecrets({
          secret: "plain-secret-password-12345",
        }),
      ).toThrow(/Raw secret material detected/);

      expect(() =>
        assertNoRawSecrets({
          config: {
            api_key: "ak_live_93847291847192847192",
          },
        }),
      ).toThrow(/Raw secret material detected/);

      expect(() =>
        assertNoRawSecrets({
          password: "super_secret_value",
        }),
      ).toThrow(/Raw secret material detected/);
    });

    it("allows empty secret strings and normal configuration parameters", () => {
      expect(() =>
        assertNoRawSecrets({
          endpoint_url: "https://openapi.twse.com.tw",
          timeout_seconds: 15,
          secret: "",
          secret_ref_id: "",
        }),
      ).not.toThrow();
    });
  });

  describe("managementDataSourceReads", () => {
    it("reads catalog successfully in mock fallback", async () => {
      const catalog = await managementDataSourceReads.catalog();
      expect(catalog).toBeDefined();
      expect(Array.isArray(catalog.definitions)).toBe(true);
    });

    it("reads detail successfully in mock fallback", async () => {
      const detail = await managementDataSourceReads.detail("ds-mock-01");
      expect(detail).toBeDefined();
      expect(detail.data.source_instance_id).toBe("ds-mock-01");
      expect(detail.data.schema_version).toBe("management_data_source.v2");
      expect(detail.data.allowed_actions.canValidate).toBe(true);
    });

    it("reads runs successfully in mock fallback", async () => {
      const runs = await managementDataSourceReads.runs("ds-mock-01");
      expect(runs).toBeDefined();
      expect(Array.isArray(runs.observations)).toBe(true);
      expect(Array.isArray(runs.canaries)).toBe(true);
    });

    it("reads receipts successfully in mock fallback", async () => {
      const receipts = await managementDataSourceReads.receipts("ds-mock-01");
      expect(receipts).toBeDefined();
      expect(Array.isArray(receipts.receipts)).toBe(true);
    });
  });

  describe("managementDataSourceWrites fail-closed posture", () => {
    it("fails closed when real writes are off for createDataSource", async () => {
      await expect(
        managementDataSourceWrites.createDataSource({
          source_instance_id: "ds-test-create",
          definition_id: "twse-openapi-daily",
          provider: "TWSE",
          source_class: "market_daily",
          connector_config: {
            public: { endpoint: "https://openapi.twse.com.tw" },
            secret_ref_id: "vault://secret/twse",
          },
        }),
      ).rejects.toThrow(/Live writes are unavailable|FEATURE_DISABLED/);
    });

    it("fails closed when real writes are off for validateDataSource", async () => {
      await expect(
        managementDataSourceWrites.validateDataSource({
          sourceInstanceId: "ds-test-create",
          expectedRevision: 1,
          reason: "Validating test source",
        }),
      ).rejects.toThrow(/Live writes are unavailable|FEATURE_DISABLED/);
    });

    it("fails closed when real writes are off for canaryDataSource", async () => {
      await expect(
        managementDataSourceWrites.canaryDataSource({
          sourceInstanceId: "ds-test-create",
          expectedRevision: 1,
          reason: "Canary pull test",
        }),
      ).rejects.toThrow(/Live writes are unavailable|FEATURE_DISABLED/);
    });

    it("fails closed when real writes are off for enableDataSource", async () => {
      await expect(
        managementDataSourceWrites.enableDataSource({
          sourceInstanceId: "ds-test-create",
          expectedRevision: 1,
          reason: "Operator enabling tested source",
          confirmation: true,
        }),
      ).rejects.toThrow(/Live writes are unavailable|FEATURE_DISABLED/);
    });

    it("fails closed when real writes are off for disableDataSource", async () => {
      await expect(
        managementDataSourceWrites.disableDataSource({
          sourceInstanceId: "ds-test-create",
          expectedRevision: 2,
          reason: "Operator disabling source for maintenance",
        }),
      ).rejects.toThrow(/Live writes are unavailable|FEATURE_DISABLED/);
    });

    it("fails closed when real writes are off for degradeDataSource", async () => {
      await expect(
        managementDataSourceWrites.degradeDataSource({
          sourceInstanceId: "ds-test-create",
          expectedRevision: 3,
          reason: "Degrading due to latency",
        }),
      ).rejects.toThrow(/Live writes are unavailable|FEATURE_DISABLED/);
    });

    it("fails closed when real writes are off for resumeDataSource", async () => {
      await expect(
        managementDataSourceWrites.resumeDataSource({
          sourceInstanceId: "ds-test-create",
          expectedRevision: 4,
          reason: "Resuming source",
        }),
      ).rejects.toThrow(/Live writes are unavailable|FEATURE_DISABLED/);
    });

    it("fails closed when real writes are off for changeSchedule", async () => {
      await expect(
        managementDataSourceWrites.changeSchedule({
          sourceInstanceId: "ds-test-create",
          expectedRevision: 5,
          reason: "Changing cadence to hourly",
          schedule: {
            enabled: true,
            cadence: "0 * * * *",
            timezone: "Asia/Taipei",
          },
        }),
      ).rejects.toThrow(/Live writes are unavailable|FEATURE_DISABLED/);
    });

    it("fails closed when real writes are off for replaceDataSource", async () => {
      await expect(
        managementDataSourceWrites.replaceDataSource({
          sourceInstanceId: "ds-test-create",
          expectedRevision: 6,
          reason: "Replacing with v2",
          confirmation: true,
          replacementSourceId: "ds-twse-v2",
        }),
      ).rejects.toThrow(/Live writes are unavailable|FEATURE_DISABLED/);
    });

    it("fails closed when real writes are off for retireDataSource", async () => {
      await expect(
        managementDataSourceWrites.retireDataSource({
          sourceInstanceId: "ds-test-create",
          expectedRevision: 7,
          reason: "Decommissioning",
          confirmation: true,
        }),
      ).rejects.toThrow(/Live writes are unavailable|FEATURE_DISABLED/);
    });
  });

  describe("managementDataSourceWrites client transport assertions", () => {
    it("transports secret_scope and all fields in createDataSource payload", async () => {
      const writeGateModule = await import("./writeGate");
      const clientModule = await import("./client");
      const liveStatusModule = await import("./liveStatus");
      liveStatusModule.liveStatus._reset({ mode: "live", effective: "live" });
      const liveGateSpy = vi.spyOn(writeGateModule, "liveWriteGated").mockResolvedValue(true);
      const bffFetchSpy = vi.spyOn(clientModule, "bffFetch").mockResolvedValue({
        data: {
          receipt: {
            receipt_id: "rcp-test-create-001",
            command_id: "cmd-test-create-001",
            source_instance_id: "ds-test-create",
            command_type: "create",
            status: "succeeded",
          },
        },
      } as unknown as Awaited<ReturnType<typeof clientModule.bffFetch>>);

      try {
        const receipt = await managementDataSourceWrites.createDataSource({
          source_instance_id: "ds-test-create",
          definition_id: "twse-openapi-daily",
          provider: "TWSE",
          source_class: "market_daily",
          secret_scope: "env_isolated",
          license_scope: "official_reference",
          connector_config: {
            public: { endpoint: "https://openapi.twse.com.tw" },
            secret_ref_id: "vault://secret/twse",
          },
        });

        expect(receipt.receipt_id).toBe("rcp-test-create-001");
        expect(bffFetchSpy).toHaveBeenCalled();
        const calledReq = bffFetchSpy.mock.calls[0][0];
        expect(calledReq.method).toBe("POST");
        expect(calledReq.path).toBe("/bff/management/data-sources");
        expect(calledReq.headers?.["Idempotency-Key"]).toBe(calledReq.idempotencyKey);
        expect(calledReq.headers?.["X-Idempotency-Key"]).toBeUndefined();
        const body = (calledReq.body ?? {}) as Record<string, unknown>;
        expect(body.secret_scope).toBe("env_isolated");
        expect(body.source_instance_id).toBe("ds-test-create");
        expect(body.license_scope).toBe("official_reference");
      } finally {
        liveGateSpy.mockRestore();
        bffFetchSpy.mockRestore();
        liveStatusModule.liveStatus._reset();
      }
    });

    it("retains the same Idempotency-Key header across retries without sending X-Idempotency-Key", async () => {
      const writeGateModule = await import("./writeGate");
      const clientModule = await import("./client");
      const liveStatusModule = await import("./liveStatus");
      liveStatusModule.liveStatus._reset({ mode: "live", effective: "live" });
      const liveGateSpy = vi.spyOn(writeGateModule, "liveWriteGated").mockResolvedValue(true);
      const bffFetchSpy = vi.spyOn(clientModule, "bffFetch")
        .mockRejectedValueOnce(new Error("transient network failure"))
        .mockResolvedValueOnce({
          data: {
            receipt: {
              receipt_id: "rcp-test-retry-001",
              command_id: "cmd-test-retry-001",
              source_instance_id: "ds-test-retry",
              command_type: "create",
              status: "succeeded",
            },
          },
        } as unknown as Awaited<ReturnType<typeof clientModule.bffFetch>>);

      try {
        const retryKey = "idem-ds-retry-fixed-key";
        const payload = {
          source_instance_id: "ds-test-retry",
          definition_id: "twse-openapi-daily",
          provider: "TWSE",
          source_class: "market_daily",
          secret_scope: "env_isolated" as const,
          license_scope: "official_reference" as const,
          idempotencyKey: retryKey,
        };
        await expect(managementDataSourceWrites.createDataSource(payload)).rejects.toThrow(/transient network failure/);
        const receipt = await managementDataSourceWrites.createDataSource(payload);
        expect(receipt.receipt_id).toBe("rcp-test-retry-001");
        expect(bffFetchSpy).toHaveBeenCalledTimes(2);
        const firstReq = bffFetchSpy.mock.calls[0][0];
        const secondReq = bffFetchSpy.mock.calls[1][0];
        expect(firstReq.idempotencyKey).toBe(retryKey);
        expect(secondReq.idempotencyKey).toBe(retryKey);
        expect(firstReq.headers?.["Idempotency-Key"]).toBe(retryKey);
        expect(secondReq.headers?.["Idempotency-Key"]).toBe(retryKey);
        expect(firstReq.headers?.["X-Idempotency-Key"]).toBeUndefined();
        expect(secondReq.headers?.["X-Idempotency-Key"]).toBeUndefined();
      } finally {
        liveGateSpy.mockRestore();
        bffFetchSpy.mockRestore();
        liveStatusModule.liveStatus._reset();
      }
    });

    it("transports replaceDataSource payload without migrate_dependents", async () => {
      const writeGateModule = await import("./writeGate");
      const clientModule = await import("./client");
      const liveStatusModule = await import("./liveStatus");
      liveStatusModule.liveStatus._reset({ mode: "live", effective: "live" });
      const liveGateSpy = vi.spyOn(writeGateModule, "liveWriteGated").mockResolvedValue(true);
      const bffFetchSpy = vi.spyOn(clientModule, "bffFetch").mockResolvedValue({
        data: {
          receipt: {
            receipt_id: "rcp-test-replace-001",
            command_id: "cmd-test-replace-001",
            source_instance_id: "ds-test-old",
            command_type: "replace",
            status: "succeeded",
          },
        },
      } as unknown as Awaited<ReturnType<typeof clientModule.bffFetch>>);

      try {
        const receipt = await managementDataSourceWrites.replaceDataSource({
          sourceInstanceId: "ds-test-old",
          expectedRevision: 2,
          reason: "Upgrading to v2",
          confirmation: true,
          replacementSourceId: "ds-test-new",
        });

        expect(receipt.receipt_id).toBe("rcp-test-replace-001");
        expect(bffFetchSpy).toHaveBeenCalled();
        const calledReq = bffFetchSpy.mock.calls[0][0];
        expect(calledReq.method).toBe("POST");
        expect(calledReq.path).toBe("/bff/management/data-sources/ds-test-old/actions/replace");
        const body = (calledReq.body ?? {}) as Record<string, unknown>;
        expect(body.replacement_source_id).toBe("ds-test-new");
        expect(body.expected_revision).toBe(2);
        expect(body.confirmation).toBe(true);
        expect(body.reason).toBe("Upgrading to v2");
        expect(body.migrate_dependents).toBeUndefined();
      } finally {
        liveGateSpy.mockRestore();
        bffFetchSpy.mockRestore();
        liveStatusModule.liveStatus._reset();
      }
    });
  });

  describe("direct V2-preserving and legacy projection adapters", () => {
    it("preserves full V2 structures and allowedActions through adaptDataSourceV2OrLegacy", async () => {
      const { adaptDataSourceV2OrLegacy } = await import("./managementConsoleReads");

      const rawV2 = {
        schema_version: "management_data_source.v2",
        source_instance_id: "ds-preserve-v2",
        connector_id: "conn-twse-market",
        provider: "TWSE",
        source_class: "market_daily",
        definition: {
          definition_id: "conn-twse-market",
          adapter_token: "TwseAdapter.records_from_payload",
          adapter_version: "1.2.0",
          provider: "TWSE",
          definition_state: "supported",
          datasets: ["tw_price_daily"],
          markets: ["TW"],
        },
        instance: {
          data_source_id: "ds-preserve-v2",
          source_kind: "data_source",
          definition_id: "conn-twse-market",
          connector_id: "conn-twse-market",
          provider: "TWSE",
          source_class: "market_daily",
          lifecycle_state: "enabled",
          revision: 3,
        },
        desired: {
          source_instance_id: "ds-preserve-v2",
          revision: 3,
          desired_lifecycle: "enabled",
          connector_config: {
            public: { endpoint: "https://openapi.twse.com.tw" },
            secret_ref_id: "vault://secret/twse-api-key",
          },
          schedule: {
            enabled: true,
            cadence: "0 19 * * 1-5",
            timezone: "Asia/Taipei",
          },
        },
        observed: {
          source_instance_id: "ds-preserve-v2",
          desired_revision: 3,
          observed_revision: 3,
          reconciliation_status: "converged",
          effective_lifecycle: "enabled",
          health_state: "healthy",
          credential_state: "configured",
          validation_state: "passed",
          canary_state: "passed",
        },
        allowed_actions: {
          canValidate: true,
          canCanary: true,
          canEnable: false,
          canDisable: true,
          canDegrade: true,
          canResume: false,
          canChangeSchedule: true,
          canReplace: true,
          canRetire: false,
          blockedReasons: ["already_enabled"],
        },
      };

      const adapted = adaptDataSourceV2OrLegacy(rawV2, 0);
      expect(adapted).toBeDefined();
      expect("schema_version" in adapted && adapted.schema_version).toBe("management_data_source.v2");

      const v2 = adapted as typeof rawV2 & { allowedActions: typeof rawV2.allowed_actions };
      expect(v2.source_instance_id).toBe("ds-preserve-v2");
      expect(v2.provider).toBe("TWSE");
      expect(v2.definition.adapter_token).toBe("TwseAdapter.records_from_payload");
      expect(v2.instance.revision).toBe(3);
      expect(v2.desired.schedule?.cadence).toBe("0 19 * * 1-5");
      expect(v2.observed.reconciliation_status).toBe("converged");
      expect(v2.allowed_actions.canDisable).toBe(true);
      expect(v2.allowed_actions.canEnable).toBe(false);
      expect(v2.allowedActions.canChangeSchedule).toBe(true);
    });

    it("projects V2 DTO to legacy SystemDataSourceRecord accurately", async () => {
      const { v2ToLegacyRecord } = await import(
        "@/management/pages/oversight/dataSources/dataSourceModels"
      );

      const v2Dto = {
        schema_version: "management_data_source.v2" as const,
        source_instance_id: "ds-proj-test",
        connector_id: "conn-shioaji",
        provider: "Shioaji",
        source_class: "broker_realtime",
        definition: {
          definition_id: "conn-shioaji",
          adapter_token: "ShioajiAdapter.stream",
          provider: "Shioaji",
          definition_state: "supported",
        },
        instance: {
          data_source_id: "ds-proj-test",
          source_kind: "data_source",
          definition_id: "conn-shioaji",
          connector_id: "conn-shioaji",
          provider: "Shioaji",
          source_class: "broker_realtime",
          lifecycle_state: "enabled",
          revision: 2,
          markets: ["TW"],
          datasets: ["tw_orderbook"],
        },
        desired: {
          source_instance_id: "ds-proj-test",
          revision: 2,
          desired_lifecycle: "enabled",
          schedule: { enabled: true },
        },
        observed: {
          source_instance_id: "ds-proj-test",
          desired_revision: 2,
          observed_revision: 2,
          effective_lifecycle: "enabled",
          health_state: "healthy",
          credential_state: "configured",
          dependent_refs: ["persona-alpha-arb"],
          freshness: {
            last_success_at: "2026-08-25T05:00:00Z",
          },
          last_run: {
            evidence_bundle_id: "ev-shioaji-001",
          },
        },
        allowed_actions: {
          canValidate: true,
          canCanary: false,
          canEnable: false,
          canDisable: true,
          canDegrade: true,
          canResume: false,
          canChangeSchedule: true,
          canReplace: true,
          canRetire: false,
          blockedReasons: [],
        },
        allowedActions: {
          canValidate: true,
          canCanary: false,
          canEnable: false,
          canDisable: true,
          canDegrade: true,
          canResume: false,
          canChangeSchedule: true,
          canReplace: true,
          canRetire: false,
          blockedReasons: [],
        },
      };

      const projected = v2ToLegacyRecord(v2Dto);
      expect(projected.providerKey).toBe("conn-shioaji");
      expect(projected.provider).toBe("Shioaji");
      expect(projected.status).toBe("enabled");
      expect(projected.tone).toBe("ok");
      expect(projected.credentialState).toBe("configured");
      expect(projected.liveIngestionEnabled).toBe(true);
      expect(projected.readOnly).toBe(true);
      expect(projected.consumerPersonaIds).toEqual(["persona-alpha-arb"]);
      expect(projected.evidenceRefs).toEqual(["ev-shioaji-001"]);
    });

    it("adapts minimal/partial V2 payloads without synthetic positive truth fallbacks", async () => {
      const { adaptDataSourceV2OrLegacy } = await import("./managementConsoleReads");

      const partialV2 = {
        schema_version: "management_data_source.v2",
        source_instance_id: "ds-partial-01",
      };

      const adapted = adaptDataSourceV2OrLegacy(partialV2, 0);
      expect(adapted).toBeDefined();
      expect("schema_version" in adapted && adapted.schema_version).toBe("management_data_source.v2");

      const v2 = adapted as import("./managementDataSources").ManagementDataSourceV2DTO;
      expect(v2.source_instance_id).toBe("ds-partial-01");
      expect(v2.provider).toBe("unknown");
      expect(v2.definition.definition_state).toBe("unknown");
      expect(v2.definition.adapter_token).toBe("unknown");
      expect(v2.instance.lifecycle_state).toBe("unknown");
      expect(v2.instance.revision).toBeUndefined();
      expect(v2.desired.desired_lifecycle).toBe("unknown");
      expect(v2.desired.revision).toBeUndefined();
      expect(v2.observed.effective_lifecycle).toBe("unknown");
      expect(v2.observed.health_state).toBe("unknown");
      expect(v2.observed.reconciliation_status).toBe("unknown");
      expect(v2.observed.credential_state).toBe("unknown");
    });

    it("projects partial V2 record to legacy record without positive defaults", async () => {
      const { v2ToLegacyRecord } = await import(
        "@/management/pages/oversight/dataSources/dataSourceModels"
      );

      const partialV2Dto = {
        schema_version: "management_data_source.v2" as const,
        source_instance_id: "ds-partial-02",
        connector_id: "conn-partial",
        provider: "PartialProvider",
        source_class: "market",
        definition: {
          definition_id: "conn-partial",
          adapter_token: "unknown",
          provider: "PartialProvider",
          definition_state: "unknown" as const,
        },
        instance: {
          data_source_id: "ds-partial-02",
          source_kind: "data_source",
          definition_id: "conn-partial",
          connector_id: "conn-partial",
          provider: "PartialProvider",
          source_class: "market",
          lifecycle_state: "unknown" as const,
          revision: 0,
        },
        desired: {
          source_instance_id: "ds-partial-02",
          revision: 0,
          desired_lifecycle: "unknown" as const,
        },
        observed: {
          source_instance_id: "ds-partial-02",
          effective_lifecycle: "unknown" as const,
          health_state: "unknown" as const,
          reconciliation_status: "unknown" as const,
        },
        allowed_actions: {
          canValidate: false,
          canCanary: false,
          canEnable: false,
          canDisable: false,
          canDegrade: false,
          canResume: false,
          canChangeSchedule: false,
          canReplace: false,
          canRetire: false,
          blockedReasons: [],
        },
        allowedActions: {
          canValidate: false,
          canCanary: false,
          canEnable: false,
          canDisable: false,
          canDegrade: false,
          canResume: false,
          canChangeSchedule: false,
          canReplace: false,
          canRetire: false,
          blockedReasons: [],
        },
      };

      const projected = v2ToLegacyRecord(partialV2Dto);
      expect(projected.providerKey).toBe("conn-partial");
      expect(projected.provider).toBe("PartialProvider");
      expect(projected.status).toBe("未回報");
      expect(projected.tone).toBe("muted");
      expect(projected.credentialState).toBe("unknown");
      expect(projected.liveIngestionEnabled).toBe(false);
    });

    it("preserves explicit provider provenance in adaptDataSource without copying connector_id into missing provider", async () => {
      const { adaptDataSource } = await import("./managementConsoleReads");
      const {
        resolveLegacyProviderKeyLabel,
        resolveLegacyProviderLabel,
      } = await import(
        "@/management/pages/oversight/dataSources/dataSourceModels"
      );

      const connectorOnly = adaptDataSource(
        { connector_id: "twse", status: "enabled" },
        0,
      );
      expect(connectorOnly.providerKey).toBe("twse");
      expect(connectorOnly.provider).toBe("unknown");
      expect(resolveLegacyProviderKeyLabel(connectorOnly)).toBe("twse");
      expect(resolveLegacyProviderLabel(connectorOnly)).toBe("未回報");

      const matchingProviderAndConnector = adaptDataSource(
        { connector_id: "twse", provider: "twse", status: "enabled" },
        0,
      );
      expect(matchingProviderAndConnector.providerKey).toBe("twse");
      expect(matchingProviderAndConnector.provider).toBe("twse");
      expect(resolveLegacyProviderKeyLabel(matchingProviderAndConnector)).toBe("twse");
      expect(resolveLegacyProviderLabel(matchingProviderAndConnector)).toBe("twse");

      const providerOnly = adaptDataSource(
        { provider: "TWSE", status: "enabled" },
        0,
      );
      expect(providerOnly.providerKey).toBe("TWSE");
      expect(providerOnly.provider).toBe("TWSE");
      expect(resolveLegacyProviderKeyLabel(providerOnly)).toBe("TWSE");
      expect(resolveLegacyProviderLabel(providerOnly)).toBe("TWSE");
    });
  });

  describe("normalizeManagementDataSourceDetail", () => {
    it("normalizes accepted BFF detail envelope lacking top-level list DTO fields", () => {
      const bffDetailPayload = {
        data: {
          definition: {
            definition_id: "twse-openapi-daily",
            adapter_token: "TwseAdapter.records_from_payload",
            provider: "TWSE",
            definition_state: "supported",
          },
          instance: {
            data_source_id: "ds-twse-market-v1",
            source_kind: "data_source",
            definition_id: "twse-openapi-daily",
            connector_id: "ds-twse-market-v1",
            provider: "TWSE",
            source_class: "market_daily",
            lifecycle_state: "enabled",
            revision: 3,
          },
          desired: {
            source_instance_id: "ds-twse-market-v1",
            revision: 3,
            desired_lifecycle: "enabled",
          },
          observed: {
            source_instance_id: "ds-twse-market-v1",
            effective_lifecycle: "enabled",
            health_state: "healthy",
            reconciliation_status: "converged",
            observed_revision: 3,
            desired_revision: 3,
          },
          allowed_actions: {
            canValidate: true,
            canCanary: true,
            canEnable: false,
            canDisable: true,
            canDegrade: true,
            canResume: false,
            canChangeSchedule: true,
            canReplace: false,
            canRetire: false,
            blockedReasons: [],
          },
        },
        meta: { status: "ok", source: "service_client" },
      };

      const normalized = normalizeManagementDataSourceDetail(bffDetailPayload, "ds-twse-market-v1");
      expect(normalized.schema_version).toBe("management_data_source.v2");
      expect(normalized.source_instance_id).toBe("ds-twse-market-v1");
      expect(normalized.connector_id).toBe("ds-twse-market-v1");
      expect(normalized.provider).toBe("TWSE");
      expect(normalized.source_class).toBe("market_daily");
      expect(normalized.definition.definition_id).toBe("twse-openapi-daily");
      expect(normalized.instance.revision).toBe(3);
      expect(normalized.desired.revision).toBe(3);
      expect(normalized.observed.observed_revision).toBe(3);
      expect(normalized.allowed_actions.canDisable).toBe(true);
      expect(normalized.allowedActions.canDisable).toBe(true);
    });

    it("preserves missing or invalid revision as undefined instead of synthesizing 0", () => {
      const bffDetailWithoutRevision = {
        data: {
          definition: {
            definition_id: "conn-partial",
            adapter_token: "MockAdapter",
            provider: "MockProvider",
            definition_state: "supported",
          },
          instance: {
            data_source_id: "ds-partial-norev",
            source_kind: "data_source",
            definition_id: "conn-partial",
            connector_id: "conn-partial",
            provider: "MockProvider",
            source_class: "market",
            lifecycle_state: "configured_disabled",
          },
          desired: {
            source_instance_id: "ds-partial-norev",
            desired_lifecycle: "configured_disabled",
          },
          observed: {
            source_instance_id: "ds-partial-norev",
            effective_lifecycle: "configured_disabled",
          },
          allowed_actions: {
            canValidate: true,
            canCanary: false,
            canEnable: false,
            canDisable: false,
            canDegrade: false,
            canResume: false,
            canChangeSchedule: false,
            canReplace: false,
            canRetire: true,
            blockedReasons: [],
          },
        },
      };

      const normalized = normalizeManagementDataSourceDetail(bffDetailWithoutRevision, "ds-partial-norev");
      expect(normalized.instance.revision).toBeUndefined();
      expect(normalized.desired.revision).toBeUndefined();
      expect(normalized.observed.observed_revision).toBeUndefined();
      expect(normalized.instance.data_source_id).toBe("ds-partial-norev");
      expect(normalized.source_instance_id).toBe("ds-partial-norev");
    });

    it("strips nan strings instead of treating them as authoritative values", () => {
      const normalized = normalizeManagementDataSourceDetail(
        {
          data: {
            source_instance_id: "nan",
            provider: "nan",
            instance: {
              lifecycle_state: "nan",
            },
            desired: {
              desired_lifecycle: "nan",
            },
            observed: {
              effective_lifecycle: "nan",
              health_state: "nan",
            },
          },
        },
        "ds-fallback-id",
      );
      expect(normalized.source_instance_id).toBe("ds-fallback-id");
      expect(normalized.provider).not.toBe("nan");
      expect(normalized.instance.lifecycle_state).not.toBe("nan");
      expect(normalized.desired.desired_lifecycle).not.toBe("nan");
      expect(normalized.observed.effective_lifecycle).not.toBe("nan");
      expect(normalized.observed.health_state).not.toBe("nan");
    });
  });

  describe("resolveDataSourceSurfaceState and normalizeDataSourceReasonCode", () => {
    it("resolves unavailable state and read_timeout reason from hosted BFF data-sources payload", () => {
      const payload = {
        data: {
          id: "management-data-sources",
          items: [],
          summary: {
            total_items: 0,
            returned_items: 0,
            status: "unavailable",
            source: "unavailable",
          },
          status: "unavailable",
          source: "unavailable",
        },
        meta: {
          status: "unavailable",
          source: "unavailable",
          surfaces: {
            data_sources: {
              status: "unavailable",
              source: "unavailable",
              reason: "read_timeout",
              message: "Source-ingest registry is unavailable or unconfigured.",
            },
          },
          degradation: {
            reason: "read_timeout",
          },
        },
      };

      const resolved = resolveDataSourceSurfaceState(payload);
      expect(resolved.status).toBe("unavailable");
      expect(resolved.isUnavailable).toBe(true);
      expect(resolved.isDegraded).toBe(false);
      expect(resolved.isAuthoritativeEmpty).toBe(false);
      expect(resolved.reasonCode).toBe("read_timeout");
      expect(extractDataSourceEnvelopeItems(payload)).toEqual([]);
    });

    it("resolves degraded legacy_projection state and normalizes empty V2 store fallback sentence", () => {
      const payload = {
        items: [{ providerKey: "tw-twse-tpex-official-market", provider: "TWSE" }],
        meta: {
          status: "degraded",
          source: "legacy_projection",
          reason:
            "v2 source management store is empty (zero instances); serving source-ingest connector registry as degraded legacy_projection.",
          surfaces: {
            data_sources: {
              status: "degraded",
              source: "legacy_projection",
              reason:
                "v2 source management store is empty (zero instances); serving source-ingest connector registry as degraded legacy_projection.",
            },
          },
        },
      };

      const resolved = resolveDataSourceSurfaceState(payload);
      expect(resolved.status).toBe("degraded");
      expect(resolved.isDegraded).toBe(true);
      expect(resolved.isLegacyProjection).toBe(true);
      expect(resolved.isUnavailable).toBe(false);
      expect(resolved.isAuthoritativeEmpty).toBe(false);
      expect(resolved.source).toBe("legacy_projection");
      expect(resolved.reasonCode).toBe("empty_v2_store_legacy_projection");
      expect(
        normalizeDataSourceReasonCode(
          "v2 source management store is empty (zero instances); serving source-ingest connector registry as degraded legacy_projection.",
        ),
      ).toBe("empty_v2_store_legacy_projection");
    });

    it("resolves authoritative empty state only when BFF returns a successful empty items array", () => {
      const payload = {
        items: [],
        meta: {
          status: "ok",
          source: "service_client",
        },
      };

      const resolved = resolveDataSourceSurfaceState(payload);
      expect(resolved.status).toBe("ok");
      expect(resolved.isAuthoritativeEmpty).toBe(true);
      expect(resolved.isUnavailable).toBe(false);
      expect(resolved.isDegraded).toBe(false);
    });
  });
});

describe("readCockpitDataSources (FE-COCKPIT-DATA-SOURCE-SUMMARY-20261201)", () => {
  const summaryBody = {
    data: {
      id: "management-data-sources-summary",
      items: [
        { id: "src-a", name: "TWSE quotes", status: "healthy", observed_at: "2026-12-01T07:50:00Z", freshness: "fresh", reason: null },
        { id: "src-b", name: "News feed", status: "degraded", observed_at: "2026-11-30T01:00:00Z", freshness: "stale", reason: "upstream_timeout" },
      ],
      summary: { total_items: 39, returned_items: 2, degraded_items: 22, observed_at: "2026-12-01T07:50:00Z", status: "ok", source: "v2" },
      status: "ok",
      source: "v2",
    },
    page_info: { next_page_token: null, total: 39, page_size: 200, returned: 2, has_more: false },
    meta: { view: "summary" },
  };
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

  beforeEach(() => liveStatus._reset({ mode: "live", effective: "live", baseUrl: "" }));
  afterEach(() => vi.restoreAllMocks());

  it("reads GET /bff/management/data-sources/summary and maps the per-source facts", async () => {
    const spy = vi.spyOn(globalThis, "fetch").mockImplementation(async () => json(summaryBody));
    const card = await readCockpitDataSources();
    const urls = spy.mock.calls.map((c) => String(c[0]));
    expect(urls).toHaveLength(1);
    expect(urls[0]).toMatch(/\/management\/data-sources\/summary\?page_size=200$/);
    expect(card).toMatchObject({ total: 39, degraded: 22, observedAt: "2026-12-01T07:50:00Z", via: "summary" });
    expect(card.items[1]).toEqual({
      id: "src-b", name: "News feed", status: "degraded", observedAt: "2026-11-30T01:00:00Z", freshness: "stale", reason: "upstream_timeout",
    });
  });

  it("falls back to the full list exactly once when the summary route answers 404", async () => {
    const spy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (/data-sources\/summary/.test(url)) return json({ error: { code: "NOT_FOUND", message: "no route" } }, 404);
      return json({ items: [{ instance: { data_source_id: "s1", display_name: "Old BFF source" }, observed: { health_state: "degraded", observed_at: "2026-12-01T01:00:00Z", freshness: { label: "stale" }, reason: "x" } }] });
    });
    const card = await readCockpitDataSources();
    const urls = spy.mock.calls.map((c) => String(c[0]));
    expect(urls).toHaveLength(2);
    expect(urls[1]).toMatch(/\/management\/data-sources$/);
    expect(card).toMatchObject({ total: 1, degraded: 1, via: "full" });
    expect(card.items[0]).toMatchObject({ name: "Old BFF source", status: "degraded", freshness: "stale", reason: "x" });
  });

  it("does not fall back for a non-404 failure", async () => {
    const spy = vi.spyOn(globalThis, "fetch").mockImplementation(async () => json({ error: { code: "UNAVAILABLE", message: "down" } }, 503));
    await expect(readCockpitDataSources()).rejects.toBeTruthy();
    expect(spy.mock.calls.every((c) => /data-sources\/summary/.test(String(c[0])))).toBe(true);
  });

  it("surfaces a 200 whose registry surface is unavailable as a named reason", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async () =>
      json({ data: { items: [], summary: { total_items: 0, status: "unavailable", reason: "owner_unreachable" }, status: "unavailable" } }));
    const card = await readCockpitDataSources();
    expect(card.unavailableReason).toBe("owner_unreachable");
  });

  it("reads the owner reason from meta.surfaces.data_sources.reason on the summary envelope", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async () =>
      json({ data: { items: [], summary: { status: "unavailable" }, status: "unavailable" }, meta: { surfaces: { data_sources: { status: "unavailable", reason: "owner_unreachable" } }, degradation: { reason: "owner_unreachable" } } }));
    const card = await readCockpitDataSources();
    expect(card.unavailableReason).toBe("owner_unreachable");
  });

  it("falls back exactly once on a plain HTTP 404 {detail:Not Found} from an older BFF", async () => {
    const spy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input) =>
      /data-sources\/summary/.test(String(input)) ? json({ detail: "Not Found" }, 404) : json({ items: [{ instance: { data_source_id: "s1", display_name: "S1" }, observed: { health_state: "healthy" } }] }));
    const card = await readCockpitDataSources();
    expect(spy.mock.calls).toHaveLength(2);
    expect(card.via).toBe("full");
  });

  it("keeps the named unavailable reason when the full-list fallback answers 200 unavailable", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) =>
      /data-sources\/summary/.test(String(input))
        ? json({ detail: "Not Found" }, 404)
        : json({ data: { items: [], status: "unavailable", summary: { status: "unavailable" } }, meta: { surfaces: { data_sources: { status: "unavailable", reason: "owner_unreachable" } } } }));
    const card = await readCockpitDataSources();
    expect(card).toMatchObject({ via: "full", unavailableReason: "owner_unreachable" });
  });

  it("keeps per-source reason from observed.reasons arrays in the full fallback", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) =>
      /data-sources\/summary/.test(String(input))
        ? json({ detail: "Not Found" }, 404)
        : json({ items: [{ instance: { data_source_id: "s1", display_name: "S1" }, observed: { health_state: "degraded", reasons: ["upstream_timeout", "x"] } }] }));
    const card = await readCockpitDataSources();
    expect(card.items[0].reason).toBe("upstream_timeout");
  });

  it("keeps legacy raw.state as status and counts it degraded in the full fallback", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) =>
      /data-sources\/summary/.test(String(input))
        ? json({ detail: "Not Found" }, 404)
        : json({ items: [{ connector_id: "legacy-a", name: "Legacy source", state: "down", observed_at: "2026-12-01T07:50:00Z", freshness: "stale", reason: "upstream_timeout" }] }));
    const card = await readCockpitDataSources();
    expect(card.via).toBe("full");
    expect(card.degraded).toBe(1);
    expect(card.items[0]).toMatchObject({ status: "down", observedAt: "2026-12-01T07:50:00Z", reason: "upstream_timeout" });
  });

  it("keeps instance.observed_at in the full fallback", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) =>
      /data-sources\/summary/.test(String(input))
        ? json({ detail: "Not Found" }, 404)
        : json({ items: [{ instance: { data_source_id: "s1", display_name: "S1", observed_at: "2026-12-01T07:51:00Z" }, observed: { health_state: "healthy" } }] }));
    const card = await readCockpitDataSources();
    expect(card.items[0].observedAt).toBe("2026-12-01T07:51:00Z");
  });
});

describe("cockpit summary vs full-list shared v5 cache", () => {
  const cockpitKey = readFileSync("src/management/pages/oversight/_core.tsx", "utf8").match(/readCockpitDataSources\(\{ signal \}\).*cacheKey: "([^"]+)"/)![1];
  const fullKey = readFileSync("src/management/pages/oversight/dataSources/DataSourceControlCenter.tsx", "utf8").match(/managementConsoleReads.dataSources\(\{ signal \}\).*cacheKey: "([^"]+)"/)![1];
  const source = { schema_version: "management_data_source.v2", source_instance_id: "s1", instance: { data_source_id: "s1", display_name: "S1" }, definition: {}, observed: { health_state: "healthy" } };
  const useProbe = (summary: boolean) => useV5Live<unknown>(
    (signal) => (summary ? readCockpitDataSources({ signal }) : managementConsoleReads.dataSources({ signal })),
    [],
    { cacheKey: summary ? cockpitKey : fullKey },
  );
  beforeEach(() => __resetV5LiveCacheForTests());
  afterEach(() => __resetV5LiveCacheForTests());
  function mockFetch() {
    return vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => new Response(JSON.stringify(
      String(input).includes("/data-sources/summary")
        ? { data: { items: [{ id: "s1", name: "S1", status: "healthy", observed_at: null, freshness: null, reason: null }], summary: { total_items: 1, degraded_items: 0, status: "ok" }, status: "ok" } }
        : { data: { items: [source], status: "ok" } },
    ), { status: 200, headers: { "content-type": "application/json" } }));
  }
  it("navigating from the cockpit to the source page issues the full read and keeps v2 DTOs", async () => {
    const fetchSpy = mockFetch();
    const first = renderHook(() => useProbe(true));
    await waitFor(() => expect(JSON.stringify(first.result.current.data)).toContain('"via":"summary"'));
    first.unmount();
    const second = renderHook(() => useProbe(false));
    await waitFor(() => expect(fetchSpy.mock.calls.some((c) => /\/data-sources$/.test(String(c[0])))).toBe(true));
    await waitFor(() => expect(JSON.stringify(second.result.current.data)).toContain("management_data_source.v2"));
  });
  it("navigating from the source page to the cockpit yields summary totals", async () => {
    const fetchSpy = mockFetch();
    const first = renderHook(() => useProbe(false));
    await waitFor(() => expect(JSON.stringify(first.result.current.data)).toContain("management_data_source.v2"));
    first.unmount();
    const second = renderHook(() => useProbe(true));
    await waitFor(() => expect(fetchSpy.mock.calls.some((c) => String(c[0]).includes("/data-sources/summary"))).toBe(true));
    await waitFor(() => expect(JSON.stringify(second.result.current.data)).toContain('"total":1'));
  });
});
