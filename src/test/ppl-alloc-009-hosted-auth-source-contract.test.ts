import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const harness = readFileSync(
  resolve(
    process.cwd(),
    "e2e/ppl-alloc-009-cross-repo-hosted.spec.ts",
  ),
  "utf8",
);

describe("PPL-ALLOC-009 hosted browser identity contract", () => {
  it("uses governed dev-login client credentials without obsolete GCP Email login or synthetic storage", () => {
    expect(harness).toContain("installHostedDevLogin");
    expect(harness).toContain("OPERATOR_CLIENT_ID");
    expect(harness).toContain("OPERATOR_CLIENT_SECRET");
    expect(harness).toContain("TENANT_ID");
    expect(harness).toContain('provider: "pantheon_bff_dev_login"');
    expect(harness).toContain('sessionBootstrap: "governed_dev_login_client_credentials"');
    expect(harness).toContain("syntheticSession: false");
    expect(harness).toContain('"/bff/me"');
    expect(harness).toContain("expect(meTenantId, `${input.routeName} browser tenant id`).toBe(TENANT_ID)");
    expect(harness).toContain('expect(meRoles, `${input.routeName} browser roles`).toContain("operator")');
    expect(harness).not.toContain("PPL_ALLOC_009_GCP_IDENTITY_EMAIL");
    expect(harness).not.toContain("PPL_ALLOC_009_GCP_IDENTITY_PASSWORD");
    expect(harness).not.toContain('getByPlaceholder("Email")');
    expect(harness).not.toContain('provider: "gcp_identity_platform"');
    expect(harness).not.toContain("gcpIdentityStoredUser");
    expect(harness).not.toContain("gcpIdentityStorageKey");
    expect(harness).not.toContain("window.sessionStorage.setItem");
    expect(harness).not.toContain("page.route(");
  });

  it("persists completed B1 evidence before browser B3 begins", () => {
    const checkpoint = harness.indexOf(
      'B1: "passed_governed_paper_only_chain"',
    );
    const browserProof = harness.indexOf(
      "const desktop = await runBrowserProof",
    );

    expect(checkpoint).toBeGreaterThan(-1);
    expect(browserProof).toBeGreaterThan(checkpoint);
    expect(harness.slice(checkpoint, browserProof)).toContain(
      'B3: "in_progress_governed_dev_login_browser"',
    );
    expect(harness.slice(checkpoint, browserProof)).toContain(
      "requestResponseEvidence: calls",
    );
  });

  it("audits each route in its own authenticated page with completion barriers", () => {
    expect(harness).toContain("for (const route of routes)");
    expect(harness).toContain("const page = await context.newPage()");
    expect(harness).toContain("await establishHostedSession(page)");
    expect(harness).toContain("() => openHostedRoute(page, route.route)");
    expect(harness).toContain("expect(await response.finished()).toBeNull()");
    expect(harness).toContain('page.on("requestfailed"');
    expect(harness).toContain('page.on("pageerror"');
    expect(harness).toContain("new AxeBuilder({ page })");
    expect(harness).not.toContain("waitForTimeout");
  });
});
