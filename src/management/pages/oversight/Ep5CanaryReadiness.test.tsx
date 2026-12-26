import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { I18nextProvider } from "react-i18next";
import { MemoryRouter } from "react-router-dom";
import i18n from "@/i18n";
import { mgmt } from "@/lib/bff-v1";
import type { ReadinessPageModel } from "@/lib/v5/management/readiness";
import { __resetV5LiveCacheForTests } from "@/management/pages/v5/useV5Live";
import { Ep5CanaryReadinessPage } from "./Ep5CanaryReadiness";

function buildReadinessModel(overrides?: Partial<ReadinessPageModel>): ReadinessPageModel {
  return {
    header: {
      title: "EP5 Canary Readiness",
      status: "pending",
      score: 50,
      lastUpdated: "2026-12-26T15:00:00Z",
      environment: "canary-dev",
      canProceed: false,
      ...overrides?.header,
    },
    checklist: overrides?.checklist ?? [
      {
        id: "chk-1",
        label: "EP4 governed paper proof",
        status: "pass",
        ownerRole: "risk",
        evidenceRequired: true,
        evidenceAttached: true,
        blocking: true,
      },
    ],
    packets: overrides?.packets ?? [
      {
        id: "pkt-1",
        packetType: "canary_readiness",
        status: "verified",
        hash: "sha256:abc123",
        createdAt: "2026-12-26T15:00:00Z",
      },
    ],
    blockers: overrides?.blockers ?? [],
  };
}

function renderEp5() {
  return render(
    <I18nextProvider i18n={i18n}>
      <MemoryRouter initialEntries={["/management/readiness/ep5"]}>
        <Ep5CanaryReadinessPage />
      </MemoryRouter>
    </I18nextProvider>,
  );
}

describe("Ep5CanaryReadinessPage action controls (FE-MGMT-BRAND-STRATEGIES-DEAD-BTNS-20261226)", () => {
  beforeEach(async () => {
    await i18n.changeLanguage("en-US");
    __resetV5LiveCacheForTests();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    __resetV5LiveCacheForTests();
  });

  it("loads live readiness data and reloads when Refresh Readiness is clicked", async () => {
    const first = buildReadinessModel({ header: { ...buildReadinessModel().header, score: 50 } });
    const second = buildReadinessModel({
      header: { ...buildReadinessModel().header, score: 100, status: "ready", canProceed: true },
    });
    const spy = vi
      .spyOn(mgmt.readiness, "ep5LiveOnly")
      .mockResolvedValueOnce(first)
      .mockResolvedValueOnce(second);

    renderEp5();

    expect(await screen.findByText("EP4 governed paper proof")).toBeInTheDocument();
    expect(screen.getByText("Score 50%")).toBeInTheDocument();
    expect(spy).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByTestId("ep5-refresh-readiness"));

    await waitFor(() => {
      expect(spy).toHaveBeenCalledTimes(2);
      expect(screen.getByText("Score 100%")).toBeInTheDocument();
    });
  });

  it("exports a JSON readiness packet blob and revokes the object URL when Export Packet is clicked", async () => {
    const model = buildReadinessModel();
    vi.spyOn(mgmt.readiness, "ep5LiveOnly").mockResolvedValue(model);

    let capturedBlob: Blob | null = null;
    const origCreateObjectURL = URL.createObjectURL;
    const origRevokeObjectURL = URL.revokeObjectURL;
    const createUrlMock = vi.fn((blob: Blob | MediaSource) => {
      capturedBlob = blob as Blob;
      return "blob:ep5-test-url";
    });
    const revokeUrlMock = vi.fn();
    Object.defineProperty(URL, "createObjectURL", { configurable: true, writable: true, value: createUrlMock });
    Object.defineProperty(URL, "revokeObjectURL", { configurable: true, writable: true, value: revokeUrlMock });

    const clickedDownloads: Array<{ href: string; download: string }> = [];
    const anchorClickSpy = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
      clickedDownloads.push({ href: this.href, download: this.download });
    });

    try {
      renderEp5();
      const exportBtn = await screen.findByTestId("ep5-export-packet");
      expect(exportBtn).toBeEnabled();

      fireEvent.click(exportBtn);

      expect(createUrlMock).toHaveBeenCalledTimes(1);
      expect(anchorClickSpy).toHaveBeenCalledTimes(1);
      expect(clickedDownloads).toEqual([
        {
          href: "blob:ep5-test-url",
          download: "ep5-canary-readiness-packet-canary-dev.json",
        },
      ]);
      expect(revokeUrlMock).toHaveBeenCalledWith("blob:ep5-test-url");
      expect(capturedBlob).not.toBeNull();
      const text = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(reader.error);
        reader.readAsText(capturedBlob!);
      });
      const parsed = JSON.parse(text);
      expect(parsed.schema).toBe("pantheon.ep5-canary-readiness-packet.v1");
      expect(typeof parsed.exportedAt).toBe("string");
      expect(parsed.header).toEqual(model.header);
      expect(parsed.checklist).toEqual(model.checklist);
      expect(parsed.packets).toEqual(model.packets);
      expect(parsed.blockers).toEqual(model.blockers);
    } finally {
      Object.defineProperty(URL, "createObjectURL", { configurable: true, writable: true, value: origCreateObjectURL });
      Object.defineProperty(URL, "revokeObjectURL", { configurable: true, writable: true, value: origRevokeObjectURL });
    }
  });

  it("disables Export Packet with an explanatory title when no exportable payload exists", async () => {
    const emptyModel = buildReadinessModel({ checklist: [], packets: [], blockers: [] });
    vi.spyOn(mgmt.readiness, "ep5LiveOnly").mockResolvedValue(emptyModel);

    const origCreateObjectURL = URL.createObjectURL;
    const createUrlMock = vi.fn(() => "blob:should-not-happen");
    Object.defineProperty(URL, "createObjectURL", { configurable: true, writable: true, value: createUrlMock });

    try {
      renderEp5();
      const exportBtn = await screen.findByTestId("ep5-export-packet");
      expect(exportBtn).toBeDisabled();
      expect(exportBtn).toHaveAttribute(
        "title",
        "No readiness packet payload is available to export yet.",
      );
      fireEvent.click(exportBtn);
      expect(createUrlMock).not.toHaveBeenCalled();
    } finally {
      Object.defineProperty(URL, "createObjectURL", { configurable: true, writable: true, value: origCreateObjectURL });
    }
  });

  it("shows live unavailable state when ep5LiveOnly returns undefined and recovers on Refresh Readiness", async () => {
    const spy = vi
      .spyOn(mgmt.readiness, "ep5LiveOnly")
      .mockResolvedValueOnce(undefined)
      .mockResolvedValueOnce(buildReadinessModel());

    renderEp5();

    expect(await screen.findByText("Live readiness data unavailable")).toBeInTheDocument();
    expect(spy).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByTestId("ep5-refresh-readiness"));

    expect(await screen.findByText("EP4 governed paper proof")).toBeInTheDocument();
    expect(spy).toHaveBeenCalledTimes(2);
  });
});
