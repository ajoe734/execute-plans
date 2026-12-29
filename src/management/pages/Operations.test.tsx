import { act, cleanup, within, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import React from "react";
import { Route, Routes } from "react-router-dom";
import i18n from "@/i18n";
import {
  JobsPage,
  AlertsPage,
  IncidentsPage,
  ApprovalsPage,
  AuditPage,
  loadCachedListItems,
  updateCachedListItems,
  useCachedOperationList,
  __resetOperationListCacheForTests,
} from "./Operations";
import { BffError } from "@/lib/bff-v1/errors";
import { normalizeApprovalFields, normalizeJobFields } from "@/lib/bff-v1/operations";
import { normalizeBaseObjectFields } from "@/lib/bff-v1/domainReads";
import { safeDateTime } from "@/lib/utils";
import { GovernanceReview } from "./GovernanceReview";
import { GovernanceQueuePage } from "./phase2/GovernanceQueue";
import { setAuthProvider, clearAuthProvider } from "@/lib/bff-v1/headers";
import { getSharedQueryClient, clearScopedQueries } from "@/lib/bff-v1/queryKeys";
import {
  lists,
  normalizeAlertListResponse,
  normalizeIncidentListResponse,
  normalizeLiveListResponse,
} from "@/lib/bff-v1";
import { liveStatus } from "@/lib/bff-v1/liveStatus";
import { LiveStatusBanner } from "@/components/layout/LiveStatusBanner";
import type { Job, Alert, Incident } from "@/lib/bff-v1";

const m = vi.hoisted(() => ({
  decide: vi.fn(),
  list: vi.fn(),
  listDecisions: vi.fn(),
  get: vi.fn(),
  runAction: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() },
  translate: null as ((key: string, params?: Record<string, unknown>) => string) | null,
}));

const { mockRealtime, mockJobs, mockAlerts, mockIncidents } = vi.hoisted(() => {
  const mockRealtime = {
    on: vi.fn(() => () => {}),
  };

  const mockJobs: Job[] = [
    {
      id: "job-101",
      kind: "backtest",
      status: "running",
      owner: "trader-alpha",
      startedAt: "2026-09-17T08:00:00Z",
    },
  ];

  const mockAlerts: Alert[] = [
    {
      id: "alt-201",
      title: "Margin threshold 80% reached",
      severity: "high",
      source: "risk-engine",
      openedAt: "2026-09-17T08:15:00Z",
      acknowledged: false,
    },
  ];

  const mockIncidents: Incident[] = [
    {
      id: "inc-301",
      title: "Market feed latency spike",
      severity: "high",
      status: "open",
      openedAt: "2026-09-17T08:30:00Z",
    },
  ];

  return { mockRealtime, mockJobs, mockAlerts, mockIncidents };
});

vi.mock("@/lib/bff-v1", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    lists: {
      jobs: vi.fn().mockResolvedValue({ items: mockJobs }),
      alerts: vi.fn().mockResolvedValue({ items: mockAlerts }),
      incidents: vi.fn().mockResolvedValue({ items: mockIncidents }),
      approvals: () => m.list().then((items: unknown[]) => ({ items })),
      audit: vi.fn().mockResolvedValue({ items: [] }),
    },
    realtime: mockRealtime,
    runActionSafe: (...args: unknown[]) => (m.runAction.getMockImplementation() ? m.runAction(...args) : (actual.runActionSafe as (...a: unknown[]) => unknown)(...args)),
    bffV1: { approvals: { get: m.get, list: m.list, listDecisions: m.listDecisions }, audit: { list: () => Promise.resolve([]) } },
  };
});

vi.mock("@/lib/bff-v1/writes", async (importOriginal) => {
  const actual = await importOriginal<{ bffWrites: object }>();
  return { ...actual, bffWrites: { ...actual.bffWrites, decideApproval: m.decide } };
});
vi.mock("sonner", () => ({ toast: m.toast }));
vi.mock("@/management/components/governance/PolicyValidatorPanel", () => ({ PolicyValidatorPanel: () => null }));

vi.mock("@/platform/hooks", () => ({
  useT: () => (key: string, params?: Record<string, unknown>) => {
    if (m.translate) return m.translate(key, params);
    if (key === "page.jobsSubtitle") return `Jobs count: ${params?.count ?? 0}`;
    return key;
  },
}));

import { MemoryRouter } from "react-router-dom";

describe("Operations caller migration and cache isolation (F12/S05)", () => {
  beforeEach(() => {
    __resetOperationListCacheForTests();
    clearAuthProvider();
    vi.clearAllMocks();
    m.list.mockResolvedValue([]);
  });

  afterEach(() => {
    cleanup();
    __resetOperationListCacheForTests();
    clearAuthProvider();
  });

  describe("Operations callers migrated to TanStack Query", () => {
    it("renders JobsPage with items loaded through TanStack Query", async () => {
      render(
        <MemoryRouter>
          <JobsPage />
        </MemoryRouter>
      );
      expect(await screen.findByText("job-101")).toBeInTheDocument();
      expect(screen.getByText("trader-alpha")).toBeInTheDocument();
    });

    it("renders AlertsPage with items loaded through TanStack Query", async () => {
      render(
        <MemoryRouter>
          <AlertsPage />
        </MemoryRouter>
      );
      expect(await screen.findByText("Margin threshold 80% reached")).toBeInTheDocument();
    });

    it("renders IncidentsPage with items loaded through TanStack Query", async () => {
      render(
        <MemoryRouter>
          <IncidentsPage />
        </MemoryRouter>
      );
      expect(await screen.findByText("Market feed latency spike")).toBeInTheDocument();
    });

    it("loadCachedListItems deduplicates subsequent requests and serves fresh cache", async () => {
      const loader = vi.fn().mockResolvedValue({ items: [{ id: "item-1" }] });
      const res1 = await loadCachedListItems("test.dedup", loader);
      expect(res1).toEqual([{ id: "item-1" }]);
      expect(loader).toHaveBeenCalledTimes(1);

      const res2 = await loadCachedListItems("test.dedup", loader);
      expect(res2).toEqual([{ id: "item-1" }]);
      expect(loader).toHaveBeenCalledTimes(1);
    });

    it("updateCachedListItems updates data in query cache directly", async () => {
      const loader = vi.fn().mockResolvedValue({ items: [{ id: "j1", name: "Initial" }] });
      await loadCachedListItems("test.update", loader);

      updateCachedListItems<{ id: string; name: string }>("test.update", (old) => [
        ...old,
        { id: "j2", name: "Added" },
      ]);

      const updated = await loadCachedListItems<{ id: string; name: string }>("test.update", loader);
      expect(updated).toHaveLength(2);
      expect(updated[1].name).toEqual("Added");
      expect(loader).toHaveBeenCalledTimes(1);
    });
  });

  describe("Identity switch cache isolation", () => {
    it("ensures different operators do not share or reuse cached operation queries", async () => {
      // 1. Operator 1 queries jobs
      setAuthProvider({
        getTenantId: () => "tenant-alpha",
        getUserId: () => "operator-1",
        getToken: () => "token-op1",
      });

      const op1Loader = vi.fn().mockResolvedValue({
        items: [{ id: "op1-job", kind: "etl", status: "ok", owner: "op1", startedAt: "2026-09-17" }],
      });

      const op1Data = await loadCachedListItems<Job>("operations.jobs", op1Loader);
      expect(op1Data[0].id).toBe("op1-job");
      expect(op1Loader).toHaveBeenCalledTimes(1);

      // 2. Identity switches to Operator 2
      setAuthProvider({
        getTenantId: () => "tenant-alpha",
        getUserId: () => "operator-2",
        getToken: () => "token-op2",
      });

      const op2Loader = vi.fn().mockResolvedValue({
        items: [{ id: "op2-job", kind: "backtest", status: "ok", owner: "op2", startedAt: "2026-09-17" }],
      });

      // Operator 2 must NOT receive operator-1's cached data
      const op2Data = await loadCachedListItems<Job>("operations.jobs", op2Loader);
      expect(op2Data[0].id).toBe("op2-job");
      expect(op2Loader).toHaveBeenCalledTimes(1);

      // Returning to Operator 1 serves Operator 1's cache without re-querying
      setAuthProvider({
        getTenantId: () => "tenant-alpha",
        getUserId: () => "operator-1",
        getToken: () => "token-op1",
      });

      const op1Cached = await loadCachedListItems<Job>("operations.jobs", op1Loader);
      expect(op1Cached[0].id).toBe("op1-job");
      expect(op1Loader).toHaveBeenCalledTimes(1);
    });
  });

  describe("Environment switch cache isolation", () => {
    it("ensures different tenant or environment scopes isolate cached reads", async () => {
      // Tenant A
      setAuthProvider({
        getTenantId: () => "tenant-A",
        getUserId: () => "common-user",
        getToken: () => "token-A",
      });

      const loaderA = vi.fn().mockResolvedValue({
        items: [{ id: "alert-A", severity: "low", message: "Env A message", source: "A", occurredAt: "2026-09-17" }],
      });
      const dataA = await loadCachedListItems<Alert>("operations.alerts", loaderA);
      expect(dataA[0].id).toBe("alert-A");

      // Switch to Tenant B
      setAuthProvider({
        getTenantId: () => "tenant-B",
        getUserId: () => "common-user",
        getToken: () => "token-B",
      });

      const loaderB = vi.fn().mockResolvedValue({
        items: [{ id: "alert-B", severity: "high", message: "Env B message", source: "B", occurredAt: "2026-09-17" }],
      });
      const dataB = await loadCachedListItems<Alert>("operations.alerts", loaderB);
      expect(dataB[0].id).toBe("alert-B");
      expect(loaderB).toHaveBeenCalledTimes(1);
    });
  });

  describe("Stale in-flight response cannot overwrite new scope", () => {
    it("discards late in-flight response when scope changes before response resolves", async () => {
      let resolveOp1!: (value: { items: Job[] }) => void;
      const slowOp1Loader = vi.fn().mockImplementation(
        () => new Promise<{ items: Job[] }>((resolve) => { resolveOp1 = resolve; })
      );

      function TestHookComponent({ cacheKey }: { cacheKey: string }) {
        const [rows] = useCachedOperationList<Job>(cacheKey, slowOp1Loader);
        return <div data-testid="job-count">{rows.length}</div>;
      }

      // 1. User 1 starts in-flight fetch
      setAuthProvider({
        getTenantId: () => "tenant-1",
        getUserId: () => "user-1",
        getToken: () => "tok-1",
      });

      const qc = getSharedQueryClient();
      const inFlightPromise = loadCachedListItems<Job>("operations.jobs", slowOp1Loader);

      // 2. Identity switches to User 2 before User 1's fetch completes
      setAuthProvider({
        getTenantId: () => "tenant-1",
        getUserId: () => "user-2",
        getToken: () => "tok-2",
      });

      const op2Loader = vi.fn().mockResolvedValue({
        items: [
          { id: "op2-fast", kind: "execution", status: "running", owner: "user-2", startedAt: "2026-09-17" },
        ],
      });

      const op2Data = await loadCachedListItems<Job>("operations.jobs", op2Loader);
      expect(op2Data[0].id).toBe("op2-fast");

      // 3. User 1's slow response finally resolves
      resolveOp1({
        items: [
          { id: "op1-stale", kind: "backtest", status: "done", owner: "user-1", startedAt: "2026-09-17" },
        ],
      });
      await inFlightPromise;

      // 4. Verify User 2's cache was NOT overwritten by User 1's late response
      const op2Current = await loadCachedListItems<Job>("operations.jobs", op2Loader);
      expect(op2Current[0].id).toBe("op2-fast");
      expect(op2Current[0].id).not.toBe("op1-stale");
    });

    it("discards same-key stale response when a forced reload supersedes an in-flight request", async () => {
      setAuthProvider({
        getTenantId: () => "tenant-1",
        getUserId: () => "user-1",
        getToken: () => "tok-1",
      });

      let resolveSlow!: (value: { items: Job[] }) => void;
      const slowLoader = vi.fn().mockImplementation(
        () => new Promise<{ items: Job[] }>((resolve) => { resolveSlow = resolve; })
      );

      // 1. Initial slow query starts
      const slowPromise = loadCachedListItems<Job>("operations.jobs", slowLoader).catch(() => []);

      // 2. Forced reload supersedes slow query
      const freshLoader = vi.fn().mockResolvedValue({
        items: [
          { id: "op-fresh", kind: "execution", status: "running", owner: "user-1", startedAt: "2026-09-17" },
        ],
      });
      const freshData = await loadCachedListItems<Job>("operations.jobs", freshLoader, { force: true });
      expect(freshData[0].id).toBe("op-fresh");

      // 3. Stale query resolves later
      resolveSlow({
        items: [
          { id: "op-stale", kind: "backtest", status: "done", owner: "user-1", startedAt: "2026-09-17" },
        ],
      });
      await slowPromise;

      // 4. Cache must retain fresh data
      const currentData = await loadCachedListItems<Job>("operations.jobs", freshLoader);
      expect(currentData[0].id).toBe("op-fresh");
      expect(currentData[0].id).not.toBe("op-stale");
    });
  });

  describe("Logout cache isolation", () => {
    it("cancels in-flight queries and clears cached operations data on logout", async () => {
      // 1. Log in and load data
      setAuthProvider({
        getTenantId: () => "tenant-prod",
        getUserId: () => "operator-prod",
        getToken: () => "auth-bearer",
      });

      const loader = vi.fn().mockResolvedValue({
        items: [{ id: "confidential-job", kind: "live", status: "running", owner: "prod", startedAt: "2026-09-17" }],
      });

      const data = await loadCachedListItems<Job>("operations.jobs", loader);
      expect(data[0].id).toBe("confidential-job");
      expect(loader).toHaveBeenCalledTimes(1);

      // 2. Logout occurs
      clearAuthProvider();
      await clearScopedQueries();

      // 3. Subsequent query as unauthenticated/anonymous must re-query and not see cached data
      const anonLoader = vi.fn().mockResolvedValue({
        items: [],
      });

      const anonData = await loadCachedListItems<Job>("operations.jobs", anonLoader);
      expect(anonData).toEqual([]);
      expect(anonLoader).toHaveBeenCalledTimes(1);
    });
  });

  describe("AbortSignal cancellation", () => {
    it("threads AbortSignal through to loader and aborts on force cancellation", async () => {
      let receivedSignal: AbortSignal | undefined;
      const slowLoader = vi.fn().mockImplementation((signal?: AbortSignal) => {
        receivedSignal = signal;
        return new Promise<{ items: Job[] }>(() => {});
      });

      const slowPromise = loadCachedListItems<Job>("operations.jobs", slowLoader).catch(() => []);
      expect(slowLoader).toHaveBeenCalledTimes(1);
      expect(receivedSignal).toBeDefined();
      expect(receivedSignal?.aborted).toBe(false);

      // Force reload cancels prior query
      const freshLoader = vi.fn().mockResolvedValue({ items: [] });
      await loadCachedListItems<Job>("operations.jobs", freshLoader, { force: true });
      expect(receivedSignal?.aborted).toBe(true);
      await slowPromise;
    });

    it("passes explicit opts.signal to loader and respects manual abort", async () => {
      const controller = new AbortController();
      let receivedSignal: AbortSignal | undefined;
      const loader = vi.fn().mockImplementation((signal?: AbortSignal) => {
        receivedSignal = signal;
        return new Promise<{ items: Job[] }>((resolve, reject) => {
          signal?.addEventListener("abort", () => {
            const err = new Error("Aborted");
            err.name = "AbortError";
            reject(err);
          });
        });
      });

      const promise = loadCachedListItems<Job>("operations.jobs", loader, { signal: controller.signal });
      expect(receivedSignal).toBe(controller.signal);
      expect(receivedSignal?.aborted).toBe(false);

      controller.abort();
      expect(receivedSignal?.aborted).toBe(true);
      await expect(promise).rejects.toThrow("Aborted");
    });
  });
});

const MEMO = "Reviewed the diff and the validator output in full.";
const row = (id: string, version: number, state = "pending") => ({
  id, kind: "Strategy", subject: `subj-${id}`, requester: "u1", riskLevel: "medium",
  createdAt: "2026-10-01T00:00:00Z", state, version,
});
const conflict = () => new BffError(409, {
  error: { code: "CONFLICT", message: "stale", i18nKey: "x", retryable: false, userActionable: true, correlationId: "c" },
} as never);
const unavailable = () => new BffError(503, {
  error: { code: "UNAVAILABLE", message: "owner down", i18nKey: "x", retryable: true, userActionable: false, correlationId: "c" },
} as never);

const confirm = (name: string) => {
  fireEvent.change(screen.getByPlaceholderText(/^confirm.memoPlaceholder/), { target: { value: MEMO } });
  const boxes = screen.getAllByRole("textbox");
  if (boxes.length > 1) fireEvent.change(boxes[boxes.length - 1], { target: { value: name } });
  fireEvent.click(screen.getByRole("button", { name: "actions.confirm" }));
};

beforeEach(() => {
  vi.clearAllMocks();
  m.list.mockReset();
  m.listDecisions.mockReset();
  m.get.mockReset();
  m.decide.mockReset();
  m.translate = null;
  __resetOperationListCacheForTests();
  m.decide.mockResolvedValue({ ok: true, data: { approvalId: "a1", decision: "approve" }, correlationId: "c", idempotencyKey: "k" });
  m.listDecisions.mockResolvedValue([]);
});

describe("Approval callers: Operations ApprovalsPage", () => {
  const open = async () => {
    render(<MemoryRouter><ApprovalsPage /></MemoryRouter>);
    fireEvent.click(await screen.findByText("subj-a1"));
  };

  it("sends the exact memo and displayed owner version, then reads back without claiming final state", async () => {
    m.list.mockResolvedValue([row("a1", 7)]);
    await open();
    fireEvent.click(screen.getByRole("button", { name: "actions.approve" }));
    confirm("APPROVE");
    await waitFor(() => expect(m.decide).toHaveBeenCalledWith("a1", "approve", MEMO, { expectedVersion: 7 }));
    await waitFor(() => expect(m.toast.success).toHaveBeenCalled());
    expect(m.list).toHaveBeenCalledTimes(2);
  });

  it("lists a new owner-shaped proposed proposal as pending and votes with its version", async () => {
    m.list.mockResolvedValue([{
      decision_id: "dec_p1", target_type: "persona_lifecycle_transition", target_id: "subj-p1", owner_user_id: "u1",
      risk_level: "medium", created_at: "2026-10-01T00:00:00Z", decision_state: "proposed", state: "pending", version: 2,
    }]);
    render(<MemoryRouter><ApprovalsPage /></MemoryRouter>);
    fireEvent.click(await screen.findByText("subj-p1"));
    fireEvent.click(screen.getByRole("button", { name: "actions.approve" }));
    confirm("APPROVE");
    await waitFor(() => expect(m.decide).toHaveBeenCalledWith("dec_p1", "approve", MEMO, { expectedVersion: 2 }));
  });

  it("passes the reject memo and version", async () => {
    m.list.mockResolvedValue([row("a1", 3)]);
    await open();
    fireEvent.click(screen.getByRole("button", { name: "actions.reject" }));
    confirm("REJECT");
    await waitFor(() => expect(m.decide).toHaveBeenCalledWith("a1", "reject", MEMO, { expectedVersion: 3 }));
  });

  it("warns instead of reporting success when the owner readback fails", async () => {
    m.list.mockResolvedValueOnce([row("a1", 7)]).mockRejectedValue(new Error("readback down"));
    await open();
    fireEvent.click(screen.getByRole("button", { name: "actions.approve" }));
    confirm("APPROVE");
    await waitFor(() => expect(m.toast.warning).toHaveBeenCalled());
    expect(m.toast.success).not.toHaveBeenCalled();
  });

  it("explains the decision risk vs high-risk confirm and lists unmet requirements while disabled", async () => {
    m.list.mockResolvedValue([row("a1", 7)]);
    await open();
    fireEvent.click(screen.getByRole("button", { name: "actions.approve" }));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText("confirm.governanceRiskNote")).toBeInTheDocument();
    expect(within(dialog).getByTestId("confirm-unmet")).toBeInTheDocument();
    expect(within(dialog).getByText("confirm.unmet.memo")).toBeInTheDocument();
    expect(within(dialog).getByText("confirm.unmet.token")).toBeInTheDocument();
  });

  it("refreshes on 409 without re-voting", async () => {
    m.decide.mockRejectedValue(conflict());
    m.list.mockResolvedValueOnce([row("a1", 7)]).mockResolvedValue([row("a1", 8)]);
    await open();
    fireEvent.click(screen.getByRole("button", { name: "actions.approve" }));
    confirm("APPROVE");
    await waitFor(() => expect(m.toast.error).toHaveBeenCalled());
    expect(m.decide).toHaveBeenCalledTimes(1);
    expect(m.list).toHaveBeenCalledTimes(2);
  });

  it("does not claim a refreshed state on 409 when the refresh fails", async () => {
    m.decide.mockRejectedValue(conflict());
    m.list.mockResolvedValueOnce([row("a1", 7)]).mockRejectedValue(new Error("down"));
    await open();
    fireEvent.click(screen.getByRole("button", { name: "actions.approve" }));
    confirm("APPROVE");
    await waitFor(() => expect(m.toast.error).toHaveBeenCalledWith("governance.conflictReadbackFailed"));
  });

  it("Retry after an owner error re-sends the same memo and version", async () => {
    m.decide.mockRejectedValueOnce(unavailable());
    m.list.mockResolvedValue([row("a1", 7)]);
    await open();
    fireEvent.click(screen.getByRole("button", { name: "actions.approve" }));
    confirm("APPROVE");
    await waitFor(() => expect(m.toast.error).toHaveBeenCalledWith("owner down", expect.anything()));
    m.toast.error.mock.calls[0][1].action.onClick();
    await waitFor(() => expect(m.decide).toHaveBeenCalledTimes(2));
    expect(m.decide.mock.calls[1]).toEqual(m.decide.mock.calls[0]);
  });

  const realDecidedBase = {
    version: 2,
    actor_id: "pantheon-dev-admin-test",
    decision: "approved",
    rationale: "approval",
    target_id: "hosted-all12-h12-claude-20261027-4923-execution-artifact",
    tenant_id: "tenant-dev",
    actor_role: "governance_reviewer",
    conditions: [],
    created_at: "2026-11-01T14:50:02Z",
    decided_at: "2026-11-01T14:50:02Z",
    expires_at: "2026-11-08T14:50:02Z",
    persona_id: "persona-strat-hosted-all12-h12-claude-20261027-4923-src-106b4057d07a",
    revoked_at: null,
    risk_level: "low",
    decision_id: "apv-07db6c62179bfb41bcb790001c955022535fe863aa003a8458e1eea8d62c7574",
    target_type: "registry_entry",
    evidence_refs: [],
    owner_user_id: "pantheon-dev-admin-test",
    decision_state: "decided",
    target_version: "1.0.0",
    capital_pool_id: "hosted-all12-h12-claude-20261027-4923-pool",
    authority_status: "authoritative",
  };

  it("fetches GET /api/v1/approval-decisions only when the all filter is selected and lists decided and revoked records sorted newest first by decided_at then created_at", async () => {
    m.list.mockResolvedValue([row("pending-1", 1)]);
    m.listDecisions.mockResolvedValue([
      {
        ...realDecidedBase,
        decision_id: "apv-older-decided",
        target_id: "target-older-decided",
        created_at: "2026-11-01T10:00:00Z",
        decided_at: "2026-11-01T12:00:00Z",
      },
      {
        ...realDecidedBase,
        decision_id: "apv-newest-decided",
        target_id: "target-newest-decided",
        decision: "rejected",
        created_at: "2026-11-01T09:00:00Z",
        decided_at: "2026-11-02T15:00:00Z",
      },
      {
        ...realDecidedBase,
        decision_id: "apv-same-decided-newer-created",
        target_id: "target-same-decided-newer-created",
        decision_state: "revoked",
        decision: "approved",
        created_at: "2026-11-01T11:30:00Z",
        decided_at: "2026-11-01T12:00:00Z",
      },
    ].map((r) => normalizeApprovalFields(r)));

    render(<MemoryRouter><ApprovalsPage /></MemoryRouter>);
    expect(await screen.findByText("subj-pending-1")).toBeInTheDocument();
    expect(m.list).toHaveBeenCalledTimes(1);
    expect(m.listDecisions).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "filter.all" }));
    expect(await screen.findByText("target-newest-decided")).toBeInTheDocument();
    expect(m.listDecisions).toHaveBeenCalledTimes(1);

    const cells = screen.getAllByRole("row").slice(1).map((r) => r.textContent ?? "");
    expect(cells).toHaveLength(3);
    expect(cells[0]).toContain("target-newest-decided");
    expect(cells[0]).toContain("status.rejected");
    expect(cells[1]).toContain("target-same-decided-newer-created");
    expect(cells[1]).toContain("status.revoked");
    expect(cells[2]).toContain("target-older-decided");
    expect(cells[2]).toContain("status.approved");
  });

  it("sorts a proposed row created after the newest decision first when decided_at is null", async () => {
    m.list.mockResolvedValue([]);
    m.listDecisions.mockResolvedValue([
      {
        ...realDecidedBase,
        decision_id: "apv-newest-decided",
        target_id: "target-newest-decided",
        decision: "approved",
        created_at: "2026-11-01T09:00:00Z",
        decided_at: "2026-11-02T15:00:00Z",
      },
      {
        ...realDecidedBase,
        decision_id: "apv-newer-proposed",
        target_id: "target-newer-proposed",
        decision_state: "proposed",
        decision: null,
        actor_id: null,
        created_at: "2026-11-03T10:00:00Z",
        decided_at: null,
      },
    ].map((r) => normalizeApprovalFields(r)));

    render(<MemoryRouter><ApprovalsPage /></MemoryRouter>);
    fireEvent.click(screen.getByRole("button", { name: "filter.all" }));
    expect(await screen.findByText("target-newer-proposed")).toBeInTheDocument();

    const cells = screen.getAllByRole("row").slice(1).map((r) => r.textContent ?? "");
    expect(cells).toHaveLength(2);
    expect(cells[0]).toContain("target-newer-proposed");
    expect(cells[0]).toContain("status.pending");
    expect(cells[1]).toContain("target-newest-decided");
    expect(cells[1]).toContain("status.approved");
  });

  it("renders localized zh-TW status labels 已駁回 and 已撤銷 for rejected and revoked rows", async () => {
    const zhTW = (await import("@/i18n/locales/zh-TW")).default;
    const enUS = (await import("@/i18n/locales/en-US")).default;
    expect(zhTW.status.rejected).toBe("已駁回");
    expect(zhTW.status.revoked).toBe("已撤銷");
    expect(zhTW.status.superseded).toBe("已取代");
    expect(enUS.status.rejected).toBe("Rejected");
    expect(enUS.status.revoked).toBe("Revoked");
    expect(enUS.status.superseded).toBe("Superseded");

    m.translate = (key: string, params?: Record<string, unknown>) => {
      const [ns, field] = key.split(".");
      const dict = zhTW as unknown as Record<string, Record<string, string>>;
      return dict[ns]?.[field] ?? (params?.defaultValue as string | undefined) ?? key;
    };
    m.list.mockResolvedValue([]);
    m.listDecisions.mockResolvedValue([
      {
        ...realDecidedBase,
        decision_id: "apv-zh-rejected",
        target_id: "target-zh-rejected",
        decision_state: "decided",
        decision: "rejected",
        decided_at: "2026-11-02T15:00:00Z",
      },
      {
        ...realDecidedBase,
        decision_id: "apv-zh-revoked",
        target_id: "target-zh-revoked",
        decision_state: "revoked",
        decision: "approved",
        decided_at: "2026-11-01T12:00:00Z",
      },
    ].map((r) => normalizeApprovalFields(r)));

    render(<MemoryRouter><ApprovalsPage /></MemoryRouter>);
    fireEvent.click(screen.getByRole("button", { name: zhTW.filter.all }));
    expect(await screen.findByText("target-zh-rejected")).toBeInTheDocument();

    const cells = screen.getAllByRole("row").slice(1).map((r) => r.textContent ?? "");
    expect(cells).toHaveLength(2);
    expect(cells[0]).toContain("target-zh-rejected");
    expect(cells[0]).toContain("已駁回");
    expect(cells[1]).toContain("target-zh-revoked");
    expect(cells[1]).toContain("已撤銷");
  });

  it("filters rows by decision id, target id, persona id, and capital pool id via the search box", async () => {
    m.list.mockResolvedValue([]);
    m.listDecisions.mockResolvedValue([
      realDecidedBase,
      {
        ...realDecidedBase,
        decision_id: "apv-other-999",
        target_id: "other-strategy-target-beta",
        persona_id: "persona-beta-777",
        capital_pool_id: "pool-beta-888",
      },
    ].map((r) => normalizeApprovalFields(r)));

    render(<MemoryRouter><ApprovalsPage /></MemoryRouter>);
    fireEvent.click(screen.getByRole("button", { name: "filter.all" }));
    expect(await screen.findByText(realDecidedBase.target_id)).toBeInTheDocument();
    expect(screen.getByText("other-strategy-target-beta")).toBeInTheDocument();

    const searchbox = screen.getByRole("searchbox");

    // Target ID fragment
    fireEvent.change(searchbox, { target: { value: "4923-execution-artifact" } });
    expect(screen.getByText(realDecidedBase.target_id)).toBeInTheDocument();
    expect(screen.queryByText("other-strategy-target-beta")).toBeNull();

    // Decision ID fragment
    fireEvent.change(searchbox, { target: { value: "apv-other-999" } });
    expect(screen.getByText("other-strategy-target-beta")).toBeInTheDocument();
    expect(screen.queryByText(realDecidedBase.target_id)).toBeNull();

    // Persona ID fragment
    fireEvent.change(searchbox, { target: { value: "106b4057d07a" } });
    expect(screen.getByText(realDecidedBase.target_id)).toBeInTheDocument();
    expect(screen.queryByText("other-strategy-target-beta")).toBeNull();

    // Capital pool ID fragment
    fireEvent.change(searchbox, { target: { value: "pool-beta-888" } });
    expect(screen.getByText("other-strategy-target-beta")).toBeInTheDocument();
    expect(screen.queryByText(realDecidedBase.target_id)).toBeNull();
  });

  it("shows decider, decided time, expiry, persona, and capital pool in the detail sheet (or dash when absent) and hides approve/reject controls on non-pending rows", async () => {
    m.list.mockResolvedValue([]);
    m.listDecisions.mockResolvedValue([
      realDecidedBase,
      {
        decision_id: "apv-minimal-rejected",
        target_type: "Strategy",
        target_id: "target-minimal-rejected",
        owner_user_id: "u-req",
        risk_level: "high",
        created_at: "2026-11-01T10:00:00Z",
        decision_state: "decided",
        decision: "rejected",
        actor_id: null,
        decided_at: null,
        expires_at: null,
        persona_id: null,
        capital_pool_id: null,
      },
    ].map((r) => normalizeApprovalFields(r)));

    render(<MemoryRouter><ApprovalsPage /></MemoryRouter>);
    fireEvent.click(screen.getByRole("button", { name: "filter.all" }));
    fireEvent.click(await screen.findByText(realDecidedBase.target_id));

    expect(await screen.findByText(realDecidedBase.persona_id)).toBeInTheDocument();
    expect(screen.getByText(realDecidedBase.capital_pool_id)).toBeInTheDocument();
    expect(screen.getAllByText("pantheon-dev-admin-test").length).toBeGreaterThanOrEqual(2);
    expect(screen.queryByRole("button", { name: "actions.approve" })).toBeNull();
    expect(screen.queryByRole("button", { name: "actions.reject" })).toBeNull();

    fireEvent.click(screen.getByText("target-minimal-rejected"));
    await waitFor(() => expect(screen.getByText("apv-minimal-rejected")).toBeInTheDocument());
    expect(screen.getAllByText("—").length).toBeGreaterThanOrEqual(5);
    expect(screen.queryByRole("button", { name: "actions.approve" })).toBeNull();
    expect(screen.queryByRole("button", { name: "actions.reject" })).toBeNull();
  });

  it("shows an error state and never an empty table when reading the decisions route fails", async () => {
    m.list.mockResolvedValue([row("a1", 1)]);
    m.listDecisions.mockRejectedValue(new Error("decisions endpoint 503"));

    render(<MemoryRouter><ApprovalsPage /></MemoryRouter>);
    expect(await screen.findByText("subj-a1")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "filter.all" }));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("page.approvalsDecisionsError");
    expect(alert).toHaveTextContent("decisions endpoint 503");
    expect(screen.queryByRole("table")).toBeNull();
  });

  it("states that decided records are under the all filter when pending view is empty and carries every new label in both locales", async () => {
    const enUS = (await import("@/i18n/locales/en-US")).default;
    const zhTW = (await import("@/i18n/locales/zh-TW")).default;

    const newPageKeys = [
      "approvalsPendingEmpty",
      "approvalsDecisionsError",
      "approvalsDecider",
      "approvalsDecidedAt",
      "approvalsExpiresAt",
      "approvalsPersona",
      "approvalsCapitalPool",
    ] as const;
    for (const k of newPageKeys) {
      expect(typeof enUS.page[k]).toBe("string");
      expect(enUS.page[k].length).toBeGreaterThan(0);
      expect(typeof zhTW.page[k]).toBe("string");
      expect(zhTW.page[k].length).toBeGreaterThan(0);
    }
    expect(enUS.filter.approvalsSearch.length).toBeGreaterThan(0);
    expect(zhTW.filter.approvalsSearch.length).toBeGreaterThan(0);

    m.list.mockResolvedValue([]);
    m.translate = (key: string) => {
      const [ns, field] = key.split(".");
      const dict = enUS as unknown as Record<string, Record<string, string>>;
      return dict[ns]?.[field] ?? key;
    };

    const { unmount } = render(<MemoryRouter><ApprovalsPage /></MemoryRouter>);
    expect(await screen.findByText(enUS.page.approvalsPendingEmpty)).toBeInTheDocument();
    expect(enUS.page.approvalsPendingEmpty).toMatch(/decided.*all/i);
    unmount();

    __resetOperationListCacheForTests();
    m.translate = (key: string) => {
      const [ns, field] = key.split(".");
      const dict = zhTW as unknown as Record<string, Record<string, string>>;
      return dict[ns]?.[field] ?? key;
    };
    render(<MemoryRouter><ApprovalsPage /></MemoryRouter>);
    expect(await screen.findByText(zhTW.page.approvalsPendingEmpty)).toBeInTheDocument();
    expect(zhTW.page.approvalsPendingEmpty).toMatch(/已決策.*全部/);
  });

  it("wraps the full 68-character id with min-w-0 and break-all in the approval drawer and all Operations sheet headers without truncation while keeping StatusBadge and RiskBadge whitespace-nowrap", async () => {
    m.list.mockResolvedValue([]);
    m.listDecisions.mockResolvedValue([normalizeApprovalFields(realDecidedBase)]);

    const { unmount } = render(<MemoryRouter><ApprovalsPage /></MemoryRouter>);
    fireEvent.click(screen.getByRole("button", { name: "filter.all" }));
    const targetCell = await screen.findByText(realDecidedBase.target_id);

    const tableStatusBadge = screen.getByText("status.approved");
    const tableRiskBadge = screen.getByText("risk.low");
    expect(tableStatusBadge).toHaveClass("whitespace-nowrap");
    expect(tableRiskBadge).toHaveClass("whitespace-nowrap");

    fireEvent.click(targetCell);

    const approvalIdSpan = await screen.findByText(realDecidedBase.decision_id);
    expect(realDecidedBase.decision_id).toHaveLength(68);
    expect(approvalIdSpan.tagName).toBe("SPAN");
    expect(approvalIdSpan).toHaveTextContent(realDecidedBase.decision_id);
    expect(approvalIdSpan.textContent).not.toContain("...");
    expect(approvalIdSpan.textContent).not.toContain("…");
    expect(approvalIdSpan).toHaveClass("min-w-0", "break-all", "text-mono", "text-xs", "text-muted-foreground");
    expect(approvalIdSpan).not.toHaveClass("truncate", "text-ellipsis");

    const statusBadges = screen.getAllByText("status.approved");
    const riskBadges = screen.getAllByText("risk.low");
    expect(statusBadges).toHaveLength(2);
    expect(riskBadges).toHaveLength(2);
    for (const badge of [...statusBadges, ...riskBadges]) {
      expect(badge).toHaveClass("whitespace-nowrap");
    }
    unmount();

    const alertRender = render(<MemoryRouter><AlertsPage /></MemoryRouter>);
    fireEvent.click(await screen.findByText("Margin threshold 80% reached"));
    const alertIdSpan = await screen.findByText("alt-201");
    expect(alertIdSpan).toHaveClass("min-w-0", "break-all", "text-mono", "text-xs", "text-muted-foreground");
    expect(alertIdSpan).not.toHaveClass("truncate", "text-ellipsis");
    alertRender.unmount();

    const incidentRender = render(<MemoryRouter><IncidentsPage /></MemoryRouter>);
    fireEvent.click(await screen.findByText("Market feed latency spike"));
    const incidentIdSpan = await screen.findByText("inc-301");
    expect(incidentIdSpan).toHaveClass("min-w-0", "break-all", "text-mono", "text-xs", "text-muted-foreground");
    expect(incidentIdSpan).not.toHaveClass("truncate", "text-ellipsis");
    incidentRender.unmount();
  });

  it("reserves right padding (pr-6) for the sheet close button on the header row in the approval drawer and all three Operations sheet headers while keeping the full 68-character id without truncation", async () => {
    m.list.mockResolvedValue([]);
    m.listDecisions.mockResolvedValue([normalizeApprovalFields(realDecidedBase)]);

    const approvalRender = render(<MemoryRouter><ApprovalsPage /></MemoryRouter>);
    fireEvent.click(screen.getByRole("button", { name: "filter.all" }));
    fireEvent.click(await screen.findByText(realDecidedBase.target_id));

    const approvalDialog = await screen.findByRole("dialog");
    const approvalIdSpan = await screen.findByText(realDecidedBase.decision_id);
    expect(approvalIdSpan.textContent).toBe(realDecidedBase.decision_id);
    expect(approvalIdSpan.textContent).toHaveLength(68);
    expect(approvalIdSpan.textContent).not.toContain("...");
    expect(approvalIdSpan.textContent).not.toContain("…");
    expect(approvalIdSpan).toHaveClass("min-w-0", "break-all", "text-mono", "text-xs", "text-muted-foreground");
    expect(approvalIdSpan).not.toHaveClass("truncate", "text-ellipsis");
    expect(approvalIdSpan.parentElement).not.toBeNull();
    expect(approvalIdSpan.parentElement).toHaveClass("flex", "items-center", "gap-2", "mb-2", "pr-6");

    const sheetCloseBtn = Array.from(approvalDialog.children).find((el) => el.tagName === "BUTTON");
    expect(sheetCloseBtn).toBeDefined();
    expect(sheetCloseBtn).toHaveClass("absolute", "right-4", "top-4");
    approvalRender.unmount();

    const alertRender = render(<MemoryRouter><AlertsPage /></MemoryRouter>);
    fireEvent.click(await screen.findByText("Margin threshold 80% reached"));
    const alertIdSpan = await screen.findByText("alt-201");
    expect(alertIdSpan.textContent).toBe("alt-201");
    expect(alertIdSpan).toHaveClass("min-w-0", "break-all");
    expect(alertIdSpan).not.toHaveClass("truncate", "text-ellipsis");
    expect(alertIdSpan.parentElement).toHaveClass("flex", "items-center", "gap-2", "mb-2", "pr-6");
    alertRender.unmount();

    const incidentRender = render(<MemoryRouter><IncidentsPage /></MemoryRouter>);
    fireEvent.click(await screen.findByText("Market feed latency spike"));
    const incidentIdSpan = await screen.findByText("inc-301");
    expect(incidentIdSpan.textContent).toBe("inc-301");
    expect(incidentIdSpan).toHaveClass("min-w-0", "break-all");
    expect(incidentIdSpan).not.toHaveClass("truncate", "text-ellipsis");
    expect(incidentIdSpan.parentElement).toHaveClass("flex", "items-center", "gap-2", "mb-2", "pr-6");
    incidentRender.unmount();
  });
});

describe("GovernanceReview", () => {
  const open = async () => {
    render(
      <MemoryRouter initialEntries={["/g/a1"]}>
        <Routes><Route path="/g/:id" element={<GovernanceReview />} /></Routes>
      </MemoryRouter>,
    );
    fireEvent.click(await screen.findByRole("button", { name: "governance.decision.approve" }));
  };

  it("submits the displayed version and shows the owner's still-pending state after a first vote", async () => {
    m.get.mockResolvedValueOnce(row("a1", 5)).mockResolvedValue(row("a1", 6));
    await open();
    confirm("APPROVE");
    await waitFor(() => expect(m.decide).toHaveBeenCalledWith("a1", "approve", MEMO, { expectedVersion: 5 }));
    await waitFor(() => expect(m.toast.success).toHaveBeenCalled());
    expect(m.toast.success.mock.calls[0][0]).toContain("governance.voteSubmitted");
    expect(m.get).toHaveBeenCalledTimes(2);
    expect(screen.queryByText(/already decided/i)).toBeNull();
  });

  it("Retry after an owner failure re-sends the same attempt without reloading", async () => {
    m.get.mockResolvedValue(row("a1", 5));
    m.decide.mockRejectedValueOnce(unavailable());
    await open();
    confirm("APPROVE");
    await waitFor(() => expect(m.toast.error).toHaveBeenCalledWith("owner down", expect.anything()));
    expect(m.get).toHaveBeenCalledTimes(1);
    m.toast.error.mock.calls[0][1].action.onClick();
    await waitFor(() => expect(m.decide).toHaveBeenCalledTimes(2));
    expect(m.decide.mock.calls[1]).toEqual(m.decide.mock.calls[0]);
  });

  it("warns when readback fails after an accepted vote", async () => {
    m.get.mockResolvedValueOnce(row("a1", 5)).mockRejectedValue(new Error("down"));
    await open();
    confirm("APPROVE");
    await waitFor(() => expect(m.toast.warning).toHaveBeenCalled());
    expect(m.toast.success).not.toHaveBeenCalled();
  });

  it("refreshes on 409 and does not re-vote", async () => {
    m.get.mockResolvedValueOnce(row("a1", 5)).mockResolvedValue(row("a1", 6));
    m.decide.mockRejectedValue(conflict());
    await open();
    confirm("APPROVE");
    await waitFor(() => expect(m.toast.error).toHaveBeenCalled());
    expect(m.decide).toHaveBeenCalledTimes(1);
    expect(m.get).toHaveBeenCalledTimes(2);
  });
});

describe("GovernanceQueuePage batch", () => {
  const select = async () => {
    render(<MemoryRouter><GovernanceQueuePage /></MemoryRouter>);
    fireEvent.click(await screen.findByLabelText("select a1"));
    fireEvent.click(screen.getByLabelText("select a2"));
    fireEvent.click(screen.getByRole("button", { name: "governance.batch.approve" }));
  };

  it("votes each item with its own displayed version and reloads", async () => {
    m.list.mockResolvedValue([row("a1", 2), row("a2", 9)]);
    await select();
    confirm("BATCH.APPROVE");
    await waitFor(() => expect(m.decide).toHaveBeenCalledTimes(2));
    expect(m.decide).toHaveBeenCalledWith("a1", "approve", MEMO, { expectedVersion: 2 });
    expect(m.decide).toHaveBeenCalledWith("a2", "approve", MEMO, { expectedVersion: 9 });
    await waitFor(() => expect(m.list).toHaveBeenCalledTimes(2));
  });

  it("does not re-vote a 409 item and retries an ambiguous failure with its original version and memo", async () => {
    m.list.mockResolvedValueOnce([row("a1", 2), row("a2", 9)]).mockResolvedValue([row("a1", 3), row("a2", 10)]);
    m.decide.mockRejectedValueOnce(conflict()).mockRejectedValueOnce(unavailable());
    await select();
    confirm("BATCH.APPROVE");
    await waitFor(() => expect(m.toast.error).toHaveBeenCalledTimes(2));
    m.toast.error.mock.calls.find((c) => c[1]?.action)![1].action.onClick();
    await waitFor(() => expect(m.decide).toHaveBeenCalledTimes(3));
    expect(m.decide.mock.calls[2]).toEqual(["a2", "approve", MEMO, { expectedVersion: 9 }]);
  });

  it("submits only the current selection after a failed item is deselected", async () => {
    m.list.mockResolvedValue([row("a1", 2), row("a2", 9)]);
    m.decide.mockRejectedValueOnce(unavailable());
    await select();
    confirm("BATCH.APPROVE");
    await waitFor(() => expect(m.toast.error).toHaveBeenCalled());
    fireEvent.click(await screen.findByLabelText("select a1"));
    fireEvent.click(screen.getByLabelText("select a2"));
    fireEvent.click(screen.getByRole("button", { name: "governance.batch.reject" }));
    confirm("BATCH.REJECT");
    await waitFor(() => expect(m.decide).toHaveBeenCalledTimes(3));
    expect(m.decide.mock.calls.slice(2).map((c) => c[0])).toEqual(["a2"]);
    expect(m.decide.mock.calls[2]).toEqual(["a2", "reject", MEMO, { expectedVersion: 9 }]);
  });

  it("keeps each retry bound to its own attempt when attempts interleave", async () => {
    m.list.mockResolvedValue([row("a1", 2), row("a2", 9)]);
    m.decide.mockRejectedValueOnce(unavailable()).mockResolvedValueOnce({} as never).mockRejectedValueOnce(unavailable());
    await select(); // attempt 1: a1 fails, a2 ok
    confirm("BATCH.APPROVE");
    await waitFor(() => expect(m.toast.error).toHaveBeenCalledTimes(1));
    const firstRetry = m.toast.error.mock.calls[0][1].action.onClick;
    fireEvent.click(await screen.findByLabelText("select a2")); // attempt 2: reject a2 only, fails
    fireEvent.click(screen.getByRole("button", { name: "governance.batch.reject" }));
    confirm("BATCH.REJECT");
    await waitFor(() => expect(m.toast.error).toHaveBeenCalledTimes(2));
    m.decide.mockClear();
    firstRetry(); // must resend attempt 1's item only
    await waitFor(() => expect(m.decide).toHaveBeenCalledTimes(1));
    expect(m.decide.mock.calls[0]).toEqual(["a1", "approve", MEMO, { expectedVersion: 2 }]);
  });

  it("warns when the post-batch readback fails", async () => {
    m.list.mockResolvedValueOnce([row("a1", 2), row("a2", 9)]).mockRejectedValue(new Error("down"));
    await select();
    confirm("BATCH.APPROVE");
    await waitFor(() => expect(m.toast.warning).toHaveBeenCalled());
  });
});

describe("GovernanceQueuePage approvals notice", () => {
  it("renders the zh-TW and en-US shared /bff/approvals notice with the /management/approvals link", async () => {
    const prevLanguage = i18n.language;
    m.list.mockResolvedValue([]);
    try {
      await i18n.changeLanguage("zh-TW");
      const zhRender = render(<MemoryRouter><GovernanceQueuePage /></MemoryRouter>);
      await waitFor(() => expect(m.list).toHaveBeenCalled());
      const zhLink = screen.getByRole("link", { name: "主要審批收件匣" });
      expect(zhLink).toHaveAttribute("href", "/management/approvals");
      expect(zhLink.closest("p")?.textContent).toBe("此佇列與主要審批收件匣都從 /bff/approvals 讀取。");
      zhRender.unmount();

      await i18n.changeLanguage("en-US");
      render(<MemoryRouter><GovernanceQueuePage /></MemoryRouter>);
      await waitFor(() => expect(m.list).toHaveBeenCalledTimes(2));
      const enLink = screen.getByRole("link", { name: "primary approval inbox" });
      expect(enLink).toHaveAttribute("href", "/management/approvals");
      expect(enLink.closest("p")?.textContent).toBe("This queue and the primary approval inbox both read from /bff/approvals.");
    } finally {
      await act(async () => {
        await i18n.changeLanguage(prevLanguage);
      });
    }
  });
});


describe("Jobs and incidents server paging (FE-OPS-JOBS-INCIDENTS-PAGING-20261106)", () => {
  type Listed = { items: unknown[]; cursor: { next?: string }; estimatedTotal: number };
  const jobRow = (id: string) => ({ id, kind: "backtest", status: "running", owner: "o", startedAt: "2026-09-17T08:00:00Z" });
  const incRow = (id: string, title: string) => ({ id, title, severity: "high", status: "open", openedAt: "2026-09-17T08:30:00Z" });

  beforeEach(() => {
    __resetOperationListCacheForTests();
    vi.clearAllMocks();
    m.list.mockResolvedValue([]);
  });
  afterEach(() => {
    cleanup();
    __resetOperationListCacheForTests();
    m.runAction.mockReset();
  });

  it("pages jobs through the server with page_size/page_token and shows page_info.total", async () => {
    const jobs = lists.jobs as unknown as ReturnType<typeof vi.fn>;
    jobs.mockImplementation(async (q?: { page_token?: string }): Promise<Listed> =>
      q?.page_token === "20"
        ? { items: [jobRow("job-page2")], cursor: {}, estimatedTotal: 1521 }
        : { items: [jobRow("job-page1")], cursor: { next: "20" }, estimatedTotal: 1521 });
    render(<MemoryRouter><JobsPage /></MemoryRouter>);
    expect(await screen.findByText("job-page1")).toBeInTheDocument();
    expect(jobs).toHaveBeenCalledTimes(1);
    expect(jobs).toHaveBeenLastCalledWith({ page_size: 20 });
    expect(screen.getByTestId("jobs-list-pagination")).toHaveAttribute("data-total", "1521");

    fireEvent.click(screen.getByTestId("jobs-page-next"));
    expect(await screen.findByText("job-page2")).toBeInTheDocument();
    expect(screen.queryByText("job-page1")).toBeNull();
    expect(jobs).toHaveBeenCalledTimes(2);
    expect(jobs).toHaveBeenLastCalledWith({ page_size: 20, page_token: "20" });
    expect(screen.getByTestId("jobs-page-next")).toBeDisabled();

    fireEvent.click(screen.getByTestId("jobs-page-prev"));
    expect(await screen.findByText("job-page1")).toBeInTheDocument();
  });

  it("merges realtime job events only on the first page and keeps later pages intact", async () => {
    const jobs = lists.jobs as unknown as ReturnType<typeof vi.fn>;
    jobs.mockImplementation(async (q?: { page_token?: string }): Promise<Listed> =>
      q?.page_token === "20"
        ? { items: [jobRow("job-page2")], cursor: {}, estimatedTotal: 40 }
        : { items: [jobRow("job-page1")], cursor: { next: "20" }, estimatedTotal: 40 });
    render(<MemoryRouter><JobsPage /></MemoryRouter>);
    await screen.findByText("job-page1");
    await waitFor(() => expect(mockRealtime.on).toHaveBeenCalled());
    const handler = (mockRealtime.on.mock.calls as unknown as Array<[string, (p: unknown) => void]>).find(([k]) => k === "job")![1];
    const emit = (id: string) => act(() => handler({ jobId: id, kind: "k", status: "running", owner: "o", ts: "2026-09-17T09:00:00Z" }));

    emit("job-live-1");
    expect(await screen.findByText("job-live-1")).toBeInTheDocument();
    expect(screen.getByText("job-page1")).toBeInTheDocument();

    fireEvent.click(screen.getByTestId("jobs-page-next"));
    await screen.findByText("job-page2");
    emit("job-live-2");
    expect(screen.queryByText("job-live-2")).toBeNull();
    expect(screen.queryByText("job-live-1")).toBeNull();
    expect(screen.getByText("job-page2")).toBeInTheDocument();
    expect(screen.getByTestId("jobs-list-pagination")).toHaveAttribute("data-total", "40");
  });

  it("pages incidents and an advanced incident updates its row on the current page", async () => {
    const incidents = lists.incidents as unknown as ReturnType<typeof vi.fn>;
    incidents.mockImplementation(async (q?: { page_token?: string }): Promise<Listed> =>
      q?.page_token === "20"
        ? { items: [incRow("inc-p2", "Second page incident")], cursor: {}, estimatedTotal: 2644 }
        : { items: [incRow("inc-p1", "First page incident")], cursor: { next: "20" }, estimatedTotal: 2644 });
    m.runAction.mockResolvedValue({ ok: true });
    render(<MemoryRouter><IncidentsPage /></MemoryRouter>);
    await screen.findByText("First page incident");
    expect(screen.getByTestId("incidents-list-pagination")).toHaveAttribute("data-total", "2644");

    fireEvent.click(screen.getByTestId("incidents-page-next"));
    fireEvent.click(await screen.findByText("Second page incident"));
    expect(incidents).toHaveBeenLastCalledWith({ page_size: 20, page_token: "20" });
    fireEvent.click(await screen.findByText("table_actions.startMitigation"));
    await waitFor(() => expect(m.runAction).toHaveBeenCalled());
    await waitFor(() => expect(m.toast.success).toHaveBeenCalled());
    // mitigating renders as the "mitigating" status badge; the open row showed the open badge.
    expect(screen.getAllByText("status.mitigating").length).toBeGreaterThan(0);
  });
});

describe("AlertsPage timeout_fallback vs healthy/degraded-composed payloads (FE-ALERTS-NOT-EMPTY-20261107)", () => {
  const buildTimeoutFallbackPayload = (reason: string = "read_timeout") => ({
    alerts: [],
    summary: {
      total_active: 0,
      highest_severity: null,
      by_severity: { critical: 0, high: 0, medium: 0, low: 0, info: 0 },
      by_category: { incident: 0, runtime: 0, risk: 0, governance: 0 },
    },
    meta: {
      snapshot_at: "2026-11-07T00:00:00Z",
      acknowledgement_supported: true,
      surfaces: {
        alerts: {
          status: "degraded",
          source: "timeout_fallback",
          message: "Alert aggregation timed out under concurrent read fanout; degraded empty response returned.",
          reason,
        },
      },
    },
  });

  const realAlertRow = {
    alert_id: "alert-incident-inc-001",
    severity: "critical",
    category: "incident",
    raised_at: "2026-04-18T06:05:00Z",
    summary: "Active incident: Unexpected drawdown in persona-alpha.",
    target_ref: {
      surface_id: "PKT-002",
      label: "Open incident response",
      href: "/management/incidents/inc-001",
      target_id: "inc-001",
    },
  };

  beforeEach(() => {
    __resetOperationListCacheForTests();
    clearAuthProvider();
    vi.clearAllMocks();
    m.translate = null;
    vi.stubEnv("MODE", "development");
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("VITE_BFF_MODE", "live");
    vi.stubEnv("VITE_BFF_FALLBACK", "strict");
    liveStatus._reset({ mode: "live", effective: "live", baseUrl: "" });
  });

  afterEach(() => {
    cleanup();
    __resetOperationListCacheForTests();
    clearAuthProvider();
    m.translate = null;
    vi.unstubAllEnvs();
    liveStatus._reset();
    (lists.alerts as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({ items: mockAlerts });
  });

  it("shows an unavailable state and not the empty no-alerts state on /management/alerts for timeout_fallback across read_timeout, read_saturated, and read_error without opening the site-wide banner", async () => {
    const enUS = (await import("@/i18n/locales/en-US")).default;
    const zhTW = (await import("@/i18n/locales/zh-TW")).default;
    const alertsMock = lists.alerts as unknown as ReturnType<typeof vi.fn>;

    for (const [localeDict, reason] of [
      [enUS, "read_timeout"],
      [zhTW, "read_saturated"],
      [enUS, "read_error"],
    ] as const) {
      __resetOperationListCacheForTests();
      m.translate = (key: string) => {
        const [ns, field] = key.split(".");
        const dict = localeDict as unknown as Record<string, Record<string, string>>;
        return dict[ns]?.[field] ?? key;
      };
      alertsMock.mockResolvedValueOnce(normalizeAlertListResponse(buildTimeoutFallbackPayload(reason)));

      const { container, unmount } = render(
        <MemoryRouter initialEntries={["/management/alerts"]}>
          <LiveStatusBanner />
          <AlertsPage />
        </MemoryRouter>,
      );

      const alertBanner = await screen.findByRole("alert");
      expect(alertBanner).toHaveTextContent(localeDict.page.alertsUnavailable);
      expect(alertBanner).toHaveTextContent(
        "Alert aggregation timed out under concurrent read fanout; degraded empty response returned.",
      );
      expect(screen.queryByText(localeDict.page.alertsEmpty)).toBeNull();
      expect(screen.queryByText(localeDict.empty.noResults)).toBeNull();
      expect(screen.queryByTestId("data-table-empty")).toBeNull();
      expect(liveStatus.get().effective).toBe("live");
      expect(liveStatus.get().lastError).toBeUndefined();
      expect(container.textContent).not.toMatch(/strict typed error|seed fallback|資料來源：seed/i);
      unmount();
    }
  });

  it("does not replace rows cached from an earlier success with the empty list when a subsequent read returns timeout_fallback", async () => {
    const enUS = (await import("@/i18n/locales/en-US")).default;
    m.translate = (key: string) => {
      const [ns, field] = key.split(".");
      const dict = enUS as unknown as Record<string, Record<string, string>>;
      return dict[ns]?.[field] ?? key;
    };

    const alertsMock = lists.alerts as unknown as ReturnType<typeof vi.fn>;
    alertsMock
      .mockResolvedValueOnce(
        normalizeAlertListResponse({
          alerts: [realAlertRow],
          summary: {
            total_active: 1,
            highest_severity: "critical",
            by_severity: { critical: 1, high: 0, medium: 0, low: 0, info: 0 },
            by_category: { incident: 1, runtime: 0, risk: 0, governance: 0 },
          },
          meta: {
            snapshot_at: "2026-11-07T00:00:00Z",
            acknowledgement_supported: true,
            surfaces: {
              alerts: { status: "ok", source: "bff_composed" },
            },
          },
        }),
      )
      .mockResolvedValueOnce(normalizeAlertListResponse(buildTimeoutFallbackPayload("read_timeout")));

    render(
      <MemoryRouter initialEntries={["/management/alerts"]}>
        <AlertsPage />
      </MemoryRouter>,
    );

    expect(
      await screen.findByText("Active incident: Unexpected drawdown in persona-alpha."),
    ).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();

    await act(async () => {
      await getSharedQueryClient().invalidateQueries();
    });

    const alertBanner = await screen.findByRole("alert");
    expect(alertBanner).toHaveTextContent(enUS.page.alertsUnavailable);
    expect(
      screen.getByText("Active incident: Unexpected drawdown in persona-alpha."),
    ).toBeInTheDocument();
    expect(screen.queryByText(enUS.page.alertsEmpty)).toBeNull();
  });

  it("shows the empty state for a healthy zero-alert response and renders real rows when a contributing surface is degraded", async () => {
    const enUS = (await import("@/i18n/locales/en-US")).default;
    m.translate = (key: string) => {
      const [ns, field] = key.split(".");
      const dict = enUS as unknown as Record<string, Record<string, string>>;
      return dict[ns]?.[field] ?? key;
    };

    const alertsMock = lists.alerts as unknown as ReturnType<typeof vi.fn>;
    alertsMock.mockResolvedValueOnce(
      normalizeAlertListResponse({
        alerts: [],
        summary: {
          total_active: 0,
          highest_severity: null,
          by_severity: { critical: 0, high: 0, medium: 0, low: 0, info: 0 },
          by_category: { incident: 0, runtime: 0, risk: 0, governance: 0 },
        },
        meta: {
          snapshot_at: "2026-11-07T00:00:00Z",
          acknowledgement_supported: true,
          surfaces: {
            alerts: { status: "ok", source: "bff_composed" },
          },
        },
      }),
    );

    const healthyEmptyRender = render(
      <MemoryRouter initialEntries={["/management/alerts"]}>
        <AlertsPage />
      </MemoryRouter>,
    );

    expect(await screen.findByText(enUS.page.alertsEmpty)).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();
    healthyEmptyRender.unmount();

    __resetOperationListCacheForTests();
    alertsMock.mockResolvedValueOnce(
      normalizeAlertListResponse({
        alerts: [realAlertRow],
        summary: {
          total_active: 1,
          highest_severity: "critical",
          by_severity: { critical: 1, high: 0, medium: 0, low: 0, info: 0 },
          by_category: { incident: 1, runtime: 0, risk: 0, governance: 0 },
        },
        meta: {
          snapshot_at: "2026-11-07T00:00:00Z",
          acknowledgement_supported: true,
          surfaces: {
            alerts: {
              status: "degraded",
              source: "bff_composed",
              message: "Operator alert feed is available, but one or more contributing surfaces are degraded.",
            },
            telemetry_summary: {
              status: "degraded",
              source: "service_store",
              message: "Telemetry summary missing for one or more runtimes.",
            },
          },
        },
      }),
    );

    render(
      <MemoryRouter initialEntries={["/management/alerts"]}>
        <AlertsPage />
      </MemoryRouter>,
    );

    const rowTitle = await screen.findByText("Active incident: Unexpected drawdown in persona-alpha.");
    expect(rowTitle).toBeInTheDocument();
    expect(screen.getByText("incident")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();

    fireEvent.click(rowTitle);
    expect(await screen.findByText("alert-incident-inc-001")).toBeInTheDocument();
    expect(screen.getByText("inc-001")).toBeInTheDocument();
  });
});

describe("Jobs and incidents degraded notice and unavailable state (FE-OPS-LIST-DEGRADED-NOTICE-20261107)", () => {
  const realJobRow = (nativeId: string = "run-001", source: string = "research_orchestrator") => ({
    job_id: `job-orchestrator-${nativeId}`,
    id: `job-orchestrator-${nativeId}`,
    native_id: nativeId,
    source,
    job_type: source,
    status: "running",
    attempt_number: 1,
    parent_run_id: null,
    root_run_id: null,
    cancellation_fence: null,
    created_at: "2026-11-07T00:00:00Z",
    updated_at: "2026-11-07T00:01:00Z",
    started_at: "2026-11-07T00:00:05Z",
    completed_at: null,
    progress: null,
    logs: null,
    allowedActions: {
      canCancel: true,
      canRetry: false,
      canArchive: false,
      canPromote: false,
    },
  });

  const realIncidentRow = (id: string = "inc-real-001", title: string = "Production latency spike") => ({
    id,
    incident_id: id,
    title,
    severity: "critical",
    status: "open",
    created_at: "2026-09-30T00:00:00Z",
    opened_at: "2026-09-30T00:00:00Z",
  });

  const normalizeRealJobsEnvelope = (payload: unknown) => {
    const env = normalizeLiveListResponse<unknown>(payload, "loopRun");
    const items = env.items.map((item) => normalizeJobFields(item) as Job);
    return { ...env, items, pageSize: items.length };
  };

  const buildDegradedJobsPayload = ({
    items = [realJobRow("run-001")],
    nextPageToken = "20" as string | null,
    total = 44,
    degradedSources = { source_ingestion: "unreachable" } as Record<string, string>,
  } = {}) => {
    const diagText = Object.entries(degradedSources)
      .map(([k, v]) => `${k}=${v}`)
      .join(", ");
    const message = `Partial job source degradation (${diagText}).`;
    return {
      items,
      data: items,
      page_info: { next_page_token: nextPageToken, total },
      meta: {
        snapshot_at: "2026-11-07T00:00:00Z",
        version: "v1",
        surfaces: {
          job_list: {
            status: "degraded",
            source: "bff_composed",
            degraded_sources: degradedSources,
            message,
          },
        },
        total,
        degradation: {
          reason: message,
        },
      },
    };
  };

  const buildHealthyJobsPayload = ({
    items = [realJobRow("run-001")],
    nextPageToken = "20" as string | null,
    total = 1524,
  } = {}) => ({
    items,
    data: items,
    page_info: { next_page_token: nextPageToken, total },
    meta: {
      snapshot_at: "2026-11-07T00:00:00Z",
      version: "v1",
      surfaces: {
        job_list: {
          status: "ok",
          source: "bff_composed",
        },
      },
      total,
    },
  });

  const buildDegradedIncidentsPayload = ({
    items = [realIncidentRow("inc-real-001", "Production latency spike")],
    nextPageToken = "20" as string | null,
    total = 12,
  } = {}) => ({
    data: items,
    items,
    page_info: { next_page_token: nextPageToken, total },
    meta: {
      snapshot_at: "2026-11-07T00:00:00Z",
      version: "v1",
      surfaces: {
        incidents: {
          status: "degraded",
          source: "service_store",
          message: "Incident list is degraded and may be stale.",
        },
      },
      total,
      degradation: {
        reason: "Incident list is degraded and may be stale.",
      },
    },
  });

  const bindLocale = (localeDict: Record<string, unknown>) => {
    m.translate = (key: string, params?: Record<string, unknown>) => {
      const parts = key.split(".");
      let cur: unknown = localeDict;
      for (const p of parts) {
        if (cur && typeof cur === "object" && p in (cur as Record<string, unknown>)) {
          cur = (cur as Record<string, unknown>)[p];
        } else {
          cur = undefined;
          break;
        }
      }
      let str = typeof cur === "string" ? cur : (typeof params?.defaultValue === "string" ? params.defaultValue : key);
      if (params) {
        for (const [k, v] of Object.entries(params)) {
          if (k === "defaultValue") continue;
          str = str.replace(new RegExp(`\\{\\{\\s*${k}\\s*\\}\\}`, "g"), String(v ?? ""));
        }
      }
      return str;
    };
  };

  beforeEach(() => {
    __resetOperationListCacheForTests();
    clearAuthProvider();
    vi.clearAllMocks();
    m.translate = null;
  });

  afterEach(() => {
    cleanup();
    __resetOperationListCacheForTests();
    clearAuthProvider();
    m.translate = null;
    (lists.jobs as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({ items: mockJobs });
    (lists.incidents as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({ items: mockIncidents });
  });

  it("shows a visible notice that the list and total are incomplete and names the unavailable source in plain language without engineering terms", async () => {
    const enUS = (await import("@/i18n/locales/en-US")).default as unknown as Record<string, unknown>;
    const zhTW = (await import("@/i18n/locales/zh-TW")).default as unknown as Record<string, unknown>;
    const jobsMock = lists.jobs as unknown as ReturnType<typeof vi.fn>;

    const sourceExpectations = [
      ["source_ingestion", "data collection", "資料收集"],
      ["research_orchestrator", "research scheduling", "研究排程"],
      ["research_worker_gateway", "research execution", "研究執行"],
      ["training_session", "model training", "模型訓練"],
      ["policy_learning", "strategy learning", "策略學習"],
    ] as const;

    for (const [sourceKey, enPhrase, zhPhrase] of sourceExpectations) {
      for (const [localeDict, expectedPhrase] of [
        [enUS, enPhrase],
        [zhTW, zhPhrase],
      ] as const) {
        __resetOperationListCacheForTests();
        bindLocale(localeDict);
        jobsMock.mockResolvedValueOnce(
          normalizeRealJobsEnvelope(
            buildDegradedJobsPayload({
              items: [realJobRow("run-001", "research_orchestrator")],
              nextPageToken: "20",
              total: 44,
              degradedSources: { [sourceKey]: "unreachable" },
            }),
          ),
        );

        const { unmount } = render(
          <MemoryRouter initialEntries={["/management/jobs"]}>
            <JobsPage />
          </MemoryRouter>,
        );

        expect(await screen.findByText("job-orchestrator-run-001")).toBeInTheDocument();
        const notice = screen.getByTestId("ops-list-degraded-notice");
        expect(notice).toBeVisible();
        expect(notice).toHaveTextContent(expectedPhrase);
        expect(notice.textContent).toMatch(/incomplete|不完整/i);
        expect(notice.textContent).toMatch(/total|總筆數/i);
        // Must not leak engineering terms in the notice
        expect(notice.textContent).not.toMatch(
          /source_ingestion|research_orchestrator|research_worker_gateway|training_session|policy_learning|bff_composed|unreachable|ingestion|orchestrator|gateway/i,
        );
        expect(screen.getByTestId("jobs-list-pagination")).toHaveAttribute("data-total", "44");
        unmount();
      }
    }

    // Unknown source falls back to generic sentence without engineering terms
    __resetOperationListCacheForTests();
    bindLocale(enUS);
    jobsMock.mockResolvedValueOnce(
      normalizeRealJobsEnvelope(
        buildDegradedJobsPayload({
          items: [realJobRow("run-002")],
          nextPageToken: null,
          total: 44,
          degradedSources: { unknown_internal_pipe: "unreachable" },
        }),
      ),
    );
    render(
      <MemoryRouter initialEntries={["/management/jobs"]}>
        <JobsPage />
      </MemoryRouter>,
    );
    expect(await screen.findByText("job-orchestrator-run-002")).toBeInTheDocument();
    const genericNotice = screen.getByTestId("ops-list-degraded-notice");
    expect(genericNotice).toHaveTextContent(
      "This list and its total count are incomplete because some records could not be loaded.",
    );
    expect(genericNotice.textContent).not.toMatch(/unknown_internal_pipe|unreachable/i);
  });

  it("shows no notice and leaves layout unchanged when every source is healthy", async () => {
    const enUS = (await import("@/i18n/locales/en-US")).default as unknown as Record<string, unknown>;
    bindLocale(enUS);
    const jobsMock = lists.jobs as unknown as ReturnType<typeof vi.fn>;
    jobsMock.mockResolvedValueOnce(
      normalizeRealJobsEnvelope(
        buildHealthyJobsPayload({
          items: [realJobRow("run-100")],
          nextPageToken: "20",
          total: 1524,
        }),
      ),
    );

    render(
      <MemoryRouter initialEntries={["/management/jobs"]}>
        <JobsPage />
      </MemoryRouter>,
    );

    expect(await screen.findByText("job-orchestrator-run-100")).toBeInTheDocument();
    expect(screen.queryByTestId("ops-list-degraded-notice")).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByTestId("jobs-list-pagination")).toHaveAttribute("data-total", "1524");
  });

  it("shows the same notice on the incidents page for a degraded incidents envelope", async () => {
    const enUS = (await import("@/i18n/locales/en-US")).default as unknown as Record<string, unknown>;
    const zhTW = (await import("@/i18n/locales/zh-TW")).default as unknown as Record<string, unknown>;
    const incidentsMock = lists.incidents as unknown as ReturnType<typeof vi.fn>;

    for (const [localeDict, expectedNotice] of [
      [enUS, "This list and its total count are incomplete because some records could not be loaded."],
      [zhTW, "由於部分來源紀錄暫時無法讀取，此清單與總筆數不完整。"],
    ] as const) {
      __resetOperationListCacheForTests();
      bindLocale(localeDict);
      incidentsMock.mockResolvedValueOnce(
        normalizeIncidentListResponse(
          buildDegradedIncidentsPayload({
            items: [realIncidentRow("inc-real-001", "Production latency spike")],
            nextPageToken: "20",
            total: 12,
          }),
        ),
      );

      const { unmount } = render(
        <MemoryRouter initialEntries={["/management/incidents"]}>
          <IncidentsPage />
        </MemoryRouter>,
      );

      expect(await screen.findByText("Production latency spike")).toBeInTheDocument();
      const notice = screen.getByTestId("ops-list-degraded-notice");
      expect(notice).toBeVisible();
      expect(notice).toHaveTextContent(expectedNotice);
      expect(screen.getByTestId("incidents-list-pagination")).toHaveAttribute("data-total", "12");
      unmount();
    }
  });

  it("with a degraded envelope and a page token past the reduced total, shows the notice and not an empty list message and keeps the previous page control enabled", async () => {
    const enUS = (await import("@/i18n/locales/en-US")).default as unknown as Record<string, unknown>;
    bindLocale(enUS);
    const jobsMock = lists.jobs as unknown as ReturnType<typeof vi.fn>;

    jobsMock.mockImplementation(async (q?: { page_token?: string }) => {
      if (q?.page_token === "60") {
        return normalizeRealJobsEnvelope(
          buildDegradedJobsPayload({
            items: [],
            nextPageToken: null,
            total: 44,
            degradedSources: { source_ingestion: "unreachable" },
          }),
        );
      }
      return normalizeRealJobsEnvelope(
        buildHealthyJobsPayload({
          items: [realJobRow("run-page-1")],
          nextPageToken: "60",
          total: 1524,
        }),
      );
    });

    render(
      <MemoryRouter initialEntries={["/management/jobs"]}>
        <JobsPage />
      </MemoryRouter>,
    );

    expect(await screen.findByText("job-orchestrator-run-page-1")).toBeInTheDocument();
    expect(screen.queryByTestId("ops-list-degraded-notice")).toBeNull();

    fireEvent.click(screen.getByTestId("jobs-page-next"));

    const notice = await screen.findByTestId("ops-list-degraded-notice");
    expect(notice).toBeVisible();
    expect(notice).toHaveTextContent(
      "This list and its total count are incomplete because data collection records could not be loaded.",
    );
    expect(screen.queryByTestId("data-table-empty")).toBeNull();
    expect(screen.queryByText("No results found.")).toBeNull();
    expect(screen.queryByText("—")).toBeNull();

    const prevBtn = screen.getByTestId("jobs-page-prev");
    expect(prevBtn).not.toBeDisabled();
    fireEvent.click(prevBtn);
    expect(await screen.findByText("job-orchestrator-run-page-1")).toBeInTheDocument();
  });

  it("shows an unavailable state with a retry and never an empty table when a read fails on JobsPage or IncidentsPage", async () => {
    const enUS = (await import("@/i18n/locales/en-US")).default as unknown as Record<string, unknown>;
    bindLocale(enUS);
    const jobsMock = lists.jobs as unknown as ReturnType<typeof vi.fn>;
    const incidentsMock = lists.incidents as unknown as ReturnType<typeof vi.fn>;

    jobsMock
      .mockRejectedValueOnce(
        new BffError(503, {
          error: {
            code: "BACKEND_UNAVAILABLE",
            message: "Job source read failed",
            i18nKey: "errors.BACKEND_UNAVAILABLE",
            retryable: true,
            userActionable: false,
            correlationId: "abc",
          },
        }),
      )
      .mockResolvedValueOnce(
        normalizeRealJobsEnvelope(
          buildHealthyJobsPayload({
            items: [realJobRow("run-recovered")],
            nextPageToken: null,
            total: 1,
          }),
        ),
      );

    const jobsRender = render(
      <MemoryRouter initialEntries={["/management/jobs"]}>
        <JobsPage />
      </MemoryRouter>,
    );

    const jobsAlert = await screen.findByRole("alert");
    expect(jobsAlert).toHaveTextContent("Jobs are temporarily unavailable.");
    expect(jobsAlert).toHaveTextContent("Job source read failed");
    expect(screen.queryByTestId("data-table-empty")).toBeNull();
    expect(screen.queryByRole("table")).toBeNull();

    const jobsRetryBtn = screen.getByRole("button", { name: "Retry" });
    fireEvent.click(jobsRetryBtn);

    expect(await screen.findByText("job-orchestrator-run-recovered")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();
    jobsRender.unmount();

    // Incidents failed read + retry recovery
    __resetOperationListCacheForTests();
    incidentsMock
      .mockRejectedValueOnce(new Error("Incidents upstream timeout"))
      .mockResolvedValueOnce(
        normalizeIncidentListResponse({
          data: [realIncidentRow("inc-real-009", "Recovered incident row")],
          items: [realIncidentRow("inc-real-009", "Recovered incident row")],
          page_info: { next_page_token: null, total: 1 },
          meta: {
            snapshot_at: "2026-11-07T00:00:00Z",
            version: "v1",
            surfaces: { incidents: { status: "ok", source: "service_store" } },
            total: 1,
          },
        }),
      );

    render(
      <MemoryRouter initialEntries={["/management/incidents"]}>
        <IncidentsPage />
      </MemoryRouter>,
    );

    const incAlert = await screen.findByRole("alert");
    expect(incAlert).toHaveTextContent("Incidents are temporarily unavailable.");
    expect(incAlert).toHaveTextContent("Incidents upstream timeout");
    expect(screen.queryByTestId("data-table-empty")).toBeNull();
    expect(screen.queryByRole("table")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByText("Recovered incident row")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("renders resolved incidents as 已解決 (status.resolved) and never 成功 (status.success)", async () => {
    const zhTW = (await import("@/i18n/locales/zh-TW")).default as unknown as Record<string, unknown>;
    bindLocale(zhTW);
    __resetOperationListCacheForTests();
    const incidentsMock = lists.incidents as unknown as ReturnType<typeof vi.fn>;
    const resolvedRow = {
      ...realIncidentRow("inc-resolved-001", "BFF downstream degradation: paper-fleet-reconciler"),
      status: "resolved",
    };
    const openRow = {
      ...realIncidentRow("inc-open-002", "Active drift incident"),
      status: "open",
    };
    const mitigatingRow = {
      ...realIncidentRow("inc-mitigating-003", "Mitigating exchange timeout"),
      status: "mitigating",
    };
    incidentsMock.mockResolvedValue(
      normalizeIncidentListResponse({
        data: [resolvedRow, openRow, mitigatingRow],
        items: [resolvedRow, openRow, mitigatingRow],
        page_info: { next_page_token: null, total: 3 },
        meta: {
          snapshot_at: "2026-11-20T00:00:00Z",
          version: "v1",
          surfaces: { incidents: { status: "ok", source: "service_store" } },
          total: 3,
        },
      }),
    );

    render(
      <MemoryRouter initialEntries={["/management/incidents"]}>
        <IncidentsPage />
      </MemoryRouter>,
    );

    expect(await screen.findByText("BFF downstream degradation: paper-fleet-reconciler")).toBeInTheDocument();
    expect(screen.getByText("已解決")).toBeInTheDocument();
    expect(screen.getByText("未結案")).toBeInTheDocument();
    expect(screen.getByText("緩解中")).toBeInTheDocument();
    expect(screen.queryByText("成功")).not.toBeInTheDocument();
  });

  it("renders BFF persona and strategy display names, name_missing flags, localized incident summary, and evidence timeline in IncidentsPage list and detail sheet (AC1/AC2/AC4)", async () => {
    const enUS = (await import("@/i18n/locales/en-US")).default as unknown as Record<string, unknown>;
    bindLocale(enUS);
    __resetOperationListCacheForTests();
    const incidentsMock = lists.incidents as unknown as ReturnType<typeof vi.fn>;

    const detailedIncident = {
      ...realIncidentRow("inc-drift-2330", "inc-drift-2330"),
      title_display: "青禾｜2330 台股 Paper 學習 R2 · Drift threshold breach",
      persona_id: "persona-be19a1fac471247f2b2a",
      persona_display_name: "青禾｜2330 台股 Paper 學習 R2",
      persona_name_missing: false,
      strategy_id: "strategy-persona-2330",
      strategy_display_name: "青禾 2330 動能策略",
      strategy_name_missing: false,
      binding_id: "bind-2330-paper",
      evidence_summary: "alerts=alert-drift-001,alert-drift-002",
      summary_key: "incident.summary.drift_threshold_breach",
      summary_params: {
        metric: "rolling_drawdown_multiple",
        observed: 9.6093,
        threshold: 1.25,
        comparator: "gt",
        occurrence_count: 3,
        first_seen_at: "2026-11-19T08:00:00Z",
        last_seen_at: "2026-11-20T09:00:00Z",
      },
      occurrence_count: 3,
      first_seen_at: "2026-11-19T08:00:00Z",
      last_seen_at: "2026-11-20T09:00:00Z",
      evidence_timeline: [
        {
          timestamp: "2026-11-19T08:00:00Z",
          actor: "paper-drift-detector",
          entry_type: "occurrence",
          source_ref: "alert-drift-001",
          summary_key: "incident.timeline.drift_occurrence",
          summary_params: {
            metric: "rolling_drawdown_multiple",
            observed: 4.5,
            threshold: 1.25,
            comparator: "gt",
          },
        },
        {
          timestamp: "2026-11-20T09:00:00Z",
          actor: "paper-drift-detector",
          entry_type: "occurrence",
          source_ref: "alert-drift-002",
          summary_key: "incident.timeline.drift_occurrence",
          summary_params: {
            metric: "rolling_drawdown_multiple",
            observed: 9.6093,
            threshold: 1.25,
            comparator: "gt",
          },
        },
      ],
      timeline: [
        {
          timestamp: "2026-11-19T08:00:00Z",
          actor: "paper-drift-detector",
          entry_type: "occurrence",
          source_ref: "alert-drift-001",
          summary_key: "incident.timeline.drift_occurrence",
          summary_params: {
            metric: "rolling_drawdown_multiple",
            observed: 4.5,
            threshold: 1.25,
            comparator: "gt",
          },
        },
        {
          timestamp: "2026-11-20T09:00:00Z",
          actor: "paper-drift-detector",
          entry_type: "occurrence",
          source_ref: "alert-drift-002",
          summary_key: "incident.timeline.drift_occurrence",
          summary_params: {
            metric: "rolling_drawdown_multiple",
            observed: 9.6093,
            threshold: 1.25,
            comparator: "gt",
          },
        },
      ],
    };

    const missingNameIncident = {
      ...realIncidentRow("inc-orphan-77", "inc-orphan-77"),
      persona_id: "persona-orphan-77",
      persona_display_name: null,
      persona_name_missing: true,
      strategy_id: "strategy-orphan-77",
      strategy_display_name: null,
      strategy_name_missing: true,
    };

    incidentsMock.mockResolvedValue(
      normalizeIncidentListResponse({
        data: [detailedIncident, missingNameIncident],
        items: [detailedIncident, missingNameIncident],
        page_info: { next_page_token: null, total: 2 },
        meta: {
          snapshot_at: "2026-11-20T10:00:00Z",
          version: "v1",
          surfaces: { incidents: { status: "ok", source: "service_store" } },
          total: 2,
        },
      }),
    );

    render(
      <MemoryRouter initialEntries={["/management/incidents"]}>
        <IncidentsPage />
      </MemoryRouter>,
    );

    expect(
      await screen.findByText("青禾｜2330 台股 Paper 學習 R2 · Drift threshold breach"),
    ).toBeInTheDocument();
    expect(screen.getByTestId("incident-row-persona-inc-drift-2330")).toHaveTextContent(
      "青禾｜2330 台股 Paper 學習 R2",
    );
    expect(screen.getByTestId("incident-row-persona-inc-drift-2330")).toHaveTextContent(
      "(persona-be19a1fac471247f2b2a)",
    );
    expect(screen.getByTestId("incident-row-strategy-inc-drift-2330")).toHaveTextContent(
      "青禾 2330 動能策略",
    );
    expect(screen.getByTestId("incident-row-strategy-inc-drift-2330")).toHaveTextContent(
      "(strategy-persona-2330)",
    );
    expect(screen.getByTestId("incident-persona-name-missing-inc-orphan-77")).toHaveTextContent(
      "Name missing",
    );
    expect(screen.getByTestId("incident-strategy-name-missing-inc-orphan-77")).toHaveTextContent(
      "Name missing",
    );

    const rowSummary = screen.getByTestId("incident-row-summary-inc-drift-2330");
    expect(rowSummary.textContent).toContain("rolling_drawdown_multiple");
    expect(rowSummary.textContent).toContain("9.6093");
    expect(rowSummary.textContent).toContain("+8.3593");
    expect(rowSummary.textContent).toContain("3 times since 2026-11-19T08:00:00Z");
    expect(rowSummary.textContent).not.toContain("alerts=alert-drift-001");

    // Click row to open detail sheet
    fireEvent.click(screen.getByText("青禾｜2330 台股 Paper 學習 R2 · Drift threshold breach"));

    const detailSummary = await screen.findByTestId("incident-detail-summary");
    expect(detailSummary.textContent).toContain("rolling_drawdown_multiple");
    expect(detailSummary.textContent).toContain("+8.3593");
    expect(detailSummary.textContent).toContain("3 times since 2026-11-19T08:00:00Z");
    expect(detailSummary.textContent).not.toContain("alerts=alert-drift-001");

    expect(screen.getByTestId("incident-detail-persona")).toHaveTextContent(
      "青禾｜2330 台股 Paper 學習 R2",
    );
    expect(screen.getByTestId("incident-detail-strategy")).toHaveTextContent(
      "青禾 2330 動能策略",
    );

    const timeline = screen.getByTestId("incident-evidence-timeline");
    expect(timeline).toHaveTextContent("Evidence timeline");
    expect(screen.getByTestId("incident-timeline-entry-0")).toHaveTextContent(
      "rolling_drawdown_multiple drift occurrence: observed 4.5 > threshold 1.25 (+3.25 past threshold)",
    );
    expect(screen.getByTestId("incident-timeline-entry-0")).toHaveTextContent("alert-drift-001");
    expect(screen.getByTestId("incident-timeline-entry-1")).toHaveTextContent(
      "rolling_drawdown_multiple drift occurrence: observed 9.6093 > threshold 1.25 (+8.3593 past threshold)",
    );
    expect(screen.getByTestId("incident-timeline-entry-1")).toHaveTextContent("alert-drift-002");
  });
});

describe("AuditPage timestamp normalization and fallback rendering (FE-STRATEGY-METRICS-AND-AUDIT-TIME-20261125)", () => {
  beforeEach(() => {
    __resetOperationListCacheForTests();
    clearAuthProvider();
    vi.clearAllMocks();
    m.translate = null;
  });

  afterEach(() => {
    cleanup();
    __resetOperationListCacheForTests();
    clearAuthProvider();
    m.translate = null;
    (lists.audit as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({ items: [] });
  });

  it("normalizes occurred_at, created_at, timestamp, missing timestamp, unparseable timestamp, and conflicting timestamp rows on /management/audit and never renders Invalid Date", async () => {
    const occurredAtIso = "2026-11-25T07:10:00Z";
    const createdAtIso = "2026-11-25T07:20:00Z";
    const timestampIso = "2026-11-25T07:30:00Z";

    const rawAuditRows = [
      {
        entry_id: "aud-occurred-at",
        actor: "actor-occurred",
        action_type: "strategy.promoted",
        target_id: "strat-occurred",
        occurred_at: occurredAtIso,
      },
      {
        entry_id: "aud-created-at",
        actor: "actor-created",
        action_type: "route_policy_published",
        target_id: "strat-created",
        created_at: createdAtIso,
      },
      {
        entry_id: "aud-timestamp",
        actor: "actor-timestamp",
        action_type: "approval.decided",
        target_id: "apv-timestamp",
        timestamp: timestampIso,
      },
      {
        entry_id: "aud-missing-ts",
        actor: "actor-missing",
        action_type: "audit.missing_time",
        target_id: "target-missing",
      },
      {
        entry_id: "aud-unparseable-ts",
        actor: "actor-unparseable",
        action_type: "audit.unparseable_time",
        target_id: "target-unparseable",
        occurred_at: "not-a-valid-date",
      },
      {
        entry_id: "aud-conflicting-ts",
        actor: "actor-conflicting",
        action_type: "audit.conflicting_time",
        target_id: "target-conflicting",
        occurred_at: "2026-11-25T07:00:00Z",
        created_at: "2026-11-25T07:05:00Z",
      },
    ];

    const auditMock = lists.audit as unknown as ReturnType<typeof vi.fn>;
    auditMock.mockResolvedValue({
      items: rawAuditRows.map((r) => normalizeBaseObjectFields(r)),
    });

    const { container } = render(
      <MemoryRouter initialEntries={["/management/audit"]}>
        <AuditPage />
      </MemoryRouter>,
    );

    expect(await screen.findByText("strat-occurred")).toBeInTheDocument();
    const table = screen.getByRole("table");
    expect(within(table).getByText("strategy.promoted")).toBeInTheDocument();
    expect(within(table).getByText("route_policy_published")).toBeInTheDocument();
    expect(within(table).getByText("approval.decided")).toBeInTheDocument();
    expect(within(table).getByText("audit.missing_time")).toBeInTheDocument();
    expect(within(table).getByText("audit.unparseable_time")).toBeInTheDocument();
    expect(within(table).getByText("audit.conflicting_time")).toBeInTheDocument();

    expect(within(table).getByText(safeDateTime(occurredAtIso))).toBeInTheDocument();
    expect(within(table).getByText(safeDateTime(createdAtIso))).toBeInTheDocument();
    expect(within(table).getByText(safeDateTime(timestampIso))).toBeInTheDocument();

    const rows = within(table).getAllByRole("row").slice(1);
    expect(rows).toHaveLength(6);
    expect(rows[0]).toHaveTextContent(safeDateTime(occurredAtIso));
    expect(rows[1]).toHaveTextContent(safeDateTime(createdAtIso));
    expect(rows[2]).toHaveTextContent(safeDateTime(timestampIso));
    expect(within(rows[3]).getByText("—")).toBeInTheDocument();
    expect(within(rows[4]).getByText("—")).toBeInTheDocument();
    expect(within(rows[5]).getByText("—")).toBeInTheDocument();

    expect(container.textContent).not.toContain("Invalid Date");
  });

  it("normalizes realtime audit prepends and target-filtered AuditTimeline entries across occurred_at, created_at, timestamp, missing, and conflicting timestamps without rendering Invalid Date", async () => {
    const initialIso = "2026-11-25T08:00:00Z";
    const liveOccurredIso = "2026-11-25T08:05:00Z";
    const liveCreatedIso = "2026-11-25T08:10:00Z";

    const auditMock = lists.audit as unknown as ReturnType<typeof vi.fn>;
    auditMock.mockResolvedValue({
      items: [
        normalizeBaseObjectFields({
          entry_id: "aud-target-init",
          actor: "op-init",
          action_type: "target.initial",
          target_id: "strat-target-1",
          occurred_at: initialIso,
        }),
      ],
    });

    const { container } = render(
      <MemoryRouter initialEntries={["/management/audit?target=strat-target-1"]}>
        <AuditPage />
      </MemoryRouter>,
    );

    expect(await screen.findByText(safeDateTime(initialIso))).toBeInTheDocument();
    const listElements = screen.getAllByRole("list");
    const timelineList = listElements[listElements.length - 1];
    expect(within(timelineList).getByText("target.initial")).toBeInTheDocument();

    await waitFor(() => {
      const auditCall = (mockRealtime.on.mock.calls as unknown as Array<[string, (p: unknown) => void]>).find(
        ([event]) => event === "audit",
      );
      expect(auditCall).toBeDefined();
    });

    const auditHandler = (mockRealtime.on.mock.calls as unknown as Array<[string, (p: unknown) => void]>).find(
      ([event]) => event === "audit",
    )![1];

    act(() => {
      auditHandler({
        entry_id: "aud-live-occurred",
        actor: "op-live-1",
        action_type: "target.live_occurred",
        target_id: "strat-target-1",
        occurred_at: liveOccurredIso,
      });
      auditHandler({
        entry_id: "aud-live-created",
        actor: "op-live-2",
        action_type: "target.live_created",
        target_id: "strat-target-1",
        created_at: liveCreatedIso,
      });
      auditHandler({
        entry_id: "aud-live-missing",
        actor: "op-live-3",
        action_type: "target.live_missing",
        target_id: "strat-target-1",
      });
      auditHandler({
        entry_id: "aud-live-conflict",
        actor: "op-live-4",
        action_type: "target.live_conflict",
        target_id: "strat-target-1",
        timestamp: "2026-11-25T08:11:00Z",
        occurred_at: "2026-11-25T08:12:00Z",
      });
    });

    expect(await within(timelineList).findByText("target.live_occurred")).toBeInTheDocument();
    expect(within(timelineList).getByText("target.live_created")).toBeInTheDocument();
    expect(within(timelineList).getByText("target.live_missing")).toBeInTheDocument();
    expect(within(timelineList).getByText("target.live_conflict")).toBeInTheDocument();

    expect(within(timelineList).getByText(safeDateTime(liveOccurredIso))).toBeInTheDocument();
    expect(within(timelineList).getByText(safeDateTime(liveCreatedIso))).toBeInTheDocument();
    expect(within(timelineList).getAllByText("—").length).toBeGreaterThanOrEqual(2);
    expect(container.textContent).not.toContain("Invalid Date");
  });
});
