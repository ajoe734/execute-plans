import { normalizeBearerToken as normalizeStrictBearerToken } from "../../scripts/lib/bearer-token.mjs";
import type { Page, Response as PageResponse, Route } from "@playwright/test";

export const DEFAULT_FE_OPERATOR_ID = "op-fe-gate";
export const DEFAULT_FE_TENANT_ID = "tenant-dev";
export const DEFAULT_FE_AUTH_ROLES = ["operator", "reviewer", "approver"] as const;
export const LOCAL_FIXTURE_AUTH_TOKEN = `${DEFAULT_FE_OPERATOR_ID}:${DEFAULT_FE_AUTH_ROLES.join(
  ",",
)}:mfa`;

export type HeaderMap = Record<string, string>;

export type E2ePage = Pick<Page, "addInitScript" | "evaluate" | "goto" | "route">;

export type DevLoginSession = {
  authorization: string;
  operatorId: string;
  roles: string[];
  tenantId: string;
  token: string;
};

export type AuthHeaderOptions = {
  accept?: string;
  contentType?: string;
  env?: Record<string, string | undefined>;
  extra?: HeaderMap;
  includeContentType?: boolean;
  tenantId?: string;
  token?: string;
};

export type DevLoginOptions = {
  env?: Record<string, string | undefined>;
  goto?: string | false;
  operatorId?: string;
  pageBaseUrl?: string;
  roles?: string[];
  /** Loopback fixtures support same-tab GCP Identity storage only. */
  storage?: "session" | "local" | "both";
  tenantId?: string;
  token?: string;
};

function envValue(env: Record<string, string | undefined>, keys: string[]): string | undefined {
  for (const key of keys) {
    const value = env[key]?.trim();
    if (value) return value;
  }
  return undefined;
}

function credentialEnvValue(
  env: Record<string, string | undefined>,
  keys: string[],
): string | undefined {
  for (const key of keys) {
    const value = env[key];
    if (value !== undefined && value !== "") return value;
  }
  return undefined;
}

function defaultEnv(): Record<string, string | undefined> {
  return typeof process === "undefined" ? {} : process.env;
}

function explicitAuthToken(
  env: Record<string, string | undefined>,
  token?: string,
): string | undefined {
  if (token !== undefined) return token;
  for (const key of [
    "BFF_AUTH_TOKEN",
    "PANTHEON_BFF_SMOKE_BEARER_TOKEN",
    "PANTHEON_BFF_SMOKE_TOKEN",
  ]) {
    if (env[key] !== undefined) return env[key];
  }
  return undefined;
}

function isLoopbackTarget(value: string): boolean {
  try {
    const target = new URL(value);
    if (target.protocol !== "http:" && target.protocol !== "https:") return false;

    const hostname = target.hostname.toLowerCase().replace(/\.$/u, "");
    if (hostname === "localhost" || hostname === "0.0.0.0") return true;
    if (hostname === "::1" || hostname === "[::1]") return true;

    const ipv4 = hostname.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/u);
    if (!ipv4) return false;
    const octets = ipv4.slice(1).map(Number);
    return octets.every((octet) => octet >= 0 && octet <= 255) && octets[0] === 127;
  } catch {
    return false;
  }
}

function effectiveFrontendTarget(
  options: Pick<DevLoginOptions, "goto" | "pageBaseUrl">,
  env: Record<string, string | undefined>,
): string {
  let configuredTarget = options.pageBaseUrl;
  if (!configuredTarget) {
    for (const key of [
      "PANTHEON_FE_BASE_URL",
      "FRONTEND_BASE_URL",
      "PLAYWRIGHT_BASE_URL",
    ]) {
      if (env[key] !== undefined && env[key] !== "") {
        configuredTarget = env[key];
        break;
      }
    }
  }
  if (!configuredTarget && env.PANTHEON_FE_PORT) {
    configuredTarget = `http://127.0.0.1:${env.PANTHEON_FE_PORT}`;
  }
  configuredTarget ??= "http://127.0.0.1:5173";

  if (typeof options.goto === "string") {
    try {
      return new URL(options.goto, configuredTarget).origin;
    } catch {
      return "";
    }
  }
  return configuredTarget;
}

export function localFixtureFrontendIsLoopback(
  options: Pick<DevLoginOptions, "goto" | "pageBaseUrl"> = {},
  env: Record<string, string | undefined> = defaultEnv(),
): boolean {
  return isLoopbackTarget(effectiveFrontendTarget(options, env));
}

export function targetsExternalE2eEnvironment(
  env: Record<string, string | undefined> = defaultEnv(),
): boolean {
  if (
    env.PANTHEON_HOSTED_E2E === "1"
    || env.FE_INT_GATE_LIVE_BFF === "1"
    || env.F08_CREATE_INTENT_LIVE_BFF === "1"
    || env.RUN_LIVE_BFF_CONTRACTS === "1"
  ) {
    return true;
  }

  // The upstream BFF can be external while a loopback Vite server remains the
  // browser-visible E2E boundary and proxies same-origin /bff requests. Raw
  // upstream/proxy variables therefore cannot classify the browser session.
  if (!isLoopbackTarget(effectiveFrontendTarget({}, env))) return true;

  const browserBffTarget = env.PANTHEON_BROWSER_BFF_BASE_URL?.trim();
  return Boolean(browserBffTarget && !isLoopbackTarget(browserBffTarget));
}

function missingExternalCredential(): Error {
  return new Error(
    "A short-lived BFF_AUTH_TOKEN is required for hosted or external E2E; tracked fixture credentials are local-only",
  );
}

function localFixtureExternalFrontend(): Error {
  return new Error(
    "LOCAL_FIXTURE_AUTH_TOKEN may be installed only for a proven loopback-only E2E target",
  );
}

export function normalizeBearerToken(token: string): string {
  return normalizeStrictBearerToken(token, "Explicit BFF credential");
}

export function roleTokenFromEnv(
  role: string,
  explicitKeys: string[] = [],
  env: Record<string, string | undefined> = defaultEnv(),
): string {
  const normalizedRole = role.trim().toLowerCase().replaceAll("-", "_");
  const explicit = credentialEnvValue(env, [
    ...explicitKeys,
    `PANTHEON_BFF_${normalizedRole.toUpperCase()}_TOKEN`,
  ]);
  if (explicit) return normalizeBearerToken(explicit);

  const encoded = env.PANTHEON_BFF_RBAC_TOKENS_JSON?.trim();
  if (!encoded) return "";
  let tokens: Record<string, unknown>;
  try {
    tokens = JSON.parse(encoded) as Record<string, unknown>;
  } catch {
    return "";
  }
  for (const [candidateRole, token] of Object.entries(tokens)) {
    if (candidateRole.trim().toLowerCase().replaceAll("-", "_") !== normalizedRole) continue;
    return typeof token === "string" ? normalizeBearerToken(token) : "";
  }
  return "";
}

export function makeDevAuthToken(options: {
  operatorId?: string;
  roles?: readonly string[];
  mfa?: boolean;
} = {}): string {
  const operatorId = options.operatorId ?? DEFAULT_FE_OPERATOR_ID;
  const roles = options.roles ?? DEFAULT_FE_AUTH_ROLES;
  const suffix = options.mfa === false ? "" : ":mfa";
  return `${operatorId}:${roles.join(",")}${suffix}`;
}

export function authToken(options: AuthHeaderOptions = {}): string {
  const env = options.env ?? defaultEnv();
  const explicit = explicitAuthToken(env, options.token);
  if (explicit !== undefined) {
    const normalized = normalizeBearerToken(explicit);
    if (
      normalized === LOCAL_FIXTURE_AUTH_TOKEN
      && targetsExternalE2eEnvironment(env)
    ) {
      throw missingExternalCredential();
    }
    return normalized;
  }
  if (targetsExternalE2eEnvironment(env)) throw missingExternalCredential();
  return LOCAL_FIXTURE_AUTH_TOKEN;
}

export function bearerHeader(token?: string): string {
  return `Bearer ${normalizeBearerToken(token ?? authToken())}`;
}

export function withBearer<T extends HeaderMap>(
  headers: T,
  token?: string,
): T & { Authorization: string } {
  return {
    ...headers,
    Authorization: bearerHeader(token),
  };
}

export function authHeaders(options: AuthHeaderOptions = {}): HeaderMap {
  const headers: HeaderMap = {
    Accept: options.accept ?? "application/json",
    Authorization: bearerHeader(authToken(options)),
    ...(options.extra ?? {}),
  };
  const tenantId = options.tenantId ?? envValue(options.env ?? defaultEnv(), [
    "BFF_TENANT_ID",
    "PANTHEON_TENANT_ID",
  ]);
  if (tenantId) headers["X-Tenant-Id"] = tenantId;
  if (options.includeContentType || options.contentType) {
    headers["Content-Type"] = options.contentType ?? "application/json";
  }
  return headers;
}

export function mutationAuthHeaders(options: AuthHeaderOptions = {}): HeaderMap {
  return authHeaders({ ...options, includeContentType: true });
}

export function actorFromAuthorization(value: string | undefined): string {
  if (!value) return "";
  const token = normalizeBearerToken(value);
  return token.split(":")[0] ?? "";
}

export function gcpIdentityStorageKey(apiKey: string): string {
  return `firebase:authUser:${apiKey}:[DEFAULT]`;
}

export function gcpIdentityStoredUser(input: {
  apiKey: string;
  email: string;
  emailVerified?: boolean;
  tenantId?: string | null;
  token: string;
  uid: string;
}): Record<string, unknown> {
  const claims = (() => {
    const parts = input.token.split(".");
    if (parts.length !== 3) return {};
    try {
      return JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8")) as Record<string, unknown>;
    } catch {
      return {};
    }
  })();
  const expirationTime = Number(claims.exp ?? 0) * 1000;
  return {
    apiKey: input.apiKey,
    appName: "[DEFAULT]",
    createdAt: String(Date.now()),
    displayName: null,
    email: input.email,
    emailVerified: input.emailVerified ?? true,
    isAnonymous: false,
    lastLoginAt: String(Date.now()),
    phoneNumber: null,
    photoURL: null,
    providerData: [],
    stsTokenManager: {
      accessToken: input.token,
      expirationTime,
      refreshToken: "",
    },
    tenantId: input.tenantId ?? null,
    uid: input.uid,
  };
}

export type HostedDevLoginPage = Pick<
  Page,
  "context" | "getByRole" | "goto" | "locator" | "waitForResponse" | "waitForURL"
>;

export type HostedDevLoginOptions = {
  authPath?: "/auth" | "/agora/auth";
  clientId: string;
  clientSecret: string;
  env?: Record<string, string | undefined>;
  feBaseUrl?: string;
  from?: string;
  tenantId?: string;
  timeoutMs?: number;
};

/**
 * Establish a real hosted dev browser session through the app's Account /
 * Password form (`src/pages/Auth.tsx` -> `POST /bff/auth/dev-login` with
 * `browser_session: true` -> HttpOnly cookie), verifying `/bff/me` and
 * `/bff/auth/readiness` before navigating to `about:blank` so post-login
 * background fetches do not leak into subsequent observers.
 *
 * Public runtime config globals are never mutated because
 * `src/config/deploymentRuntime.ts` rejects credential fields there.
 */
export async function installHostedDevLogin(
  page: HostedDevLoginPage,
  options: HostedDevLoginOptions,
): Promise<void> {
  const clientId = options.clientId.trim();
  const clientSecret = options.clientSecret.trim();
  if (!clientId || !clientSecret) {
    throw new Error("hosted dev-login requires a client id and client secret");
  }

  const env = options.env ?? defaultEnv();
  const rawFeBaseUrl = (
    options.feBaseUrl
    ?? envValue(env, [
      "PANTHEON_FE_BASE_URL",
      "FRONTEND_BASE_URL",
      "PLAYWRIGHT_BASE_URL",
    ])
    ?? ""
  ).trim();
  if (!rawFeBaseUrl) {
    throw new Error("hosted dev-login requires a frontend base URL");
  }

  let parsedFe: URL;
  try {
    parsedFe = new URL(rawFeBaseUrl);
  } catch {
    throw new Error(`hosted dev-login received an invalid frontend base URL: ${rawFeBaseUrl}`);
  }
  if (!isLoopbackTarget(parsedFe.origin) && parsedFe.protocol !== "https:") {
    throw new Error(`hosted dev-login requires https: for non-loopback origin: ${parsedFe.origin}`);
  }

  const authPath = options.authPath ?? "/auth";
  const timeoutMs = options.timeoutMs ?? 30_000;
  const targetUrl = options.from
    ? `${parsedFe.origin}${authPath}?from=${encodeURIComponent(options.from)}`
    : `${parsedFe.origin}${authPath}`;

  await page.context().clearCookies();
  await page.goto(targetUrl, { waitUntil: "domcontentloaded", timeout: timeoutMs });

  const accountInput = page.locator("#dev-account");
  await accountInput.waitFor({ state: "visible", timeout: timeoutMs });
  await accountInput.fill(clientId);
  await page.locator("#dev-password").fill(clientSecret);

  const loginResponsePromise = page.waitForResponse(
    (response) => {
      try {
        return (
          response.request().method() === "POST"
          && new URL(response.url()).pathname === "/bff/auth/dev-login"
        );
      } catch {
        return false;
      }
    },
    { timeout: timeoutMs },
  );
  const meResponsePromise = page.waitForResponse(
    (response) => {
      try {
        return (
          response.request().method() === "GET"
          && new URL(response.url()).pathname === "/bff/me"
        );
      } catch {
        return false;
      }
    },
    { timeout: timeoutMs },
  );
  const readinessResponsePromise = page.waitForResponse(
    (response) => {
      try {
        return (
          response.request().method() === "GET"
          && new URL(response.url()).pathname === "/bff/auth/readiness"
        );
      } catch {
        return false;
      }
    },
    { timeout: timeoutMs },
  );

  // Guard against unhandled rejections if an earlier assertion throws first.
  loginResponsePromise.catch(() => undefined);
  meResponsePromise.catch(() => undefined);
  readinessResponsePromise.catch(() => undefined);

  await page.getByRole("button", { name: "Sign in", exact: true }).click();

  const loginResponse = await loginResponsePromise;
  if (!loginResponse.ok()) {
    throw new Error(`hosted dev-login failed with HTTP ${loginResponse.status()}`);
  }

  const [meResponse, readinessResponse] = await Promise.all([
    meResponsePromise,
    readinessResponsePromise,
  ]);
  if (!meResponse.ok()) {
    throw new Error(`hosted dev-login /bff/me verification failed with HTTP ${meResponse.status()}`);
  }
  if (!readinessResponse.ok()) {
    throw new Error(
      `hosted dev-login /bff/auth/readiness verification failed with HTTP ${readinessResponse.status()}`,
    );
  }

  const expectedTenantId = options.tenantId?.trim();
  if (expectedTenantId) {
    const meJson = (await meResponse.json()) as Record<string, unknown>;
    const envelope = meJson.data && typeof meJson.data === "object" && !Array.isArray(meJson.data)
      ? meJson.data as Record<string, unknown>
      : meJson;
    const tenantRecord = envelope.tenant && typeof envelope.tenant === "object" && !Array.isArray(envelope.tenant)
      ? envelope.tenant as Record<string, unknown>
      : {};
    const observedTenant = String(
      tenantRecord.id ?? envelope.tenant_id ?? envelope.tenantId ?? "",
    ).trim();
    if (observedTenant && observedTenant !== expectedTenantId) {
      throw new Error(
        `hosted dev-login tenant mismatch: expected ${expectedTenantId}, got ${observedTenant}`,
      );
    }
  }

  await page.waitForURL(
    (url) => url.pathname !== "/auth" && url.pathname !== "/agora/auth",
    { timeout: timeoutMs },
  );
  await page.goto("about:blank", { waitUntil: "domcontentloaded", timeout: timeoutMs });
}

function loopbackFirebaseToken(session: DevLoginSession): string {
  if (session.token.split(".").length === 3) return session.token;
  const now = Math.floor(Date.now() / 1000);
  const encode = (value: Record<string, unknown>) =>
    Buffer.from(JSON.stringify(value)).toString("base64url");
  return [
    encode({ alg: "HS256", typ: "JWT" }),
    encode({
      aud: "pantheon-loopback",
      auth_time: now,
      email: `${session.operatorId}@loopback.invalid`,
      email_verified: true,
      exp: now + 3600,
      firebase: {
        sign_in_provider: "password",
        sign_in_second_factor: "totp",
      },
      iat: now,
      roles: session.roles,
      sub: session.operatorId,
      tenant_id: session.tenantId,
    }),
    "loopback-fixture-signature",
  ].join(".");
}

export function devLoginSession(options: DevLoginOptions = {}): DevLoginSession {
  const roles = options.roles ?? [...DEFAULT_FE_AUTH_ROLES];
  const env = options.env ?? defaultEnv();
  const explicit = explicitAuthToken(env, options.token);
  if (explicit === undefined && targetsExternalE2eEnvironment(env)) {
    throw missingExternalCredential();
  }
  const token = normalizeBearerToken(
    explicit ?? makeDevAuthToken({ operatorId: options.operatorId, roles }),
  );
  if (
    (explicit === undefined || token === LOCAL_FIXTURE_AUTH_TOKEN)
    && (
      !localFixtureFrontendIsLoopback(options, env)
      || targetsExternalE2eEnvironment(env)
    )
  ) {
    throw localFixtureExternalFrontend();
  }
  return {
    authorization: bearerHeader(token),
    operatorId: (options.operatorId ?? actorFromAuthorization(token)) || DEFAULT_FE_OPERATOR_ID,
    roles,
    tenantId: options.tenantId ?? DEFAULT_FE_TENANT_ID,
    token,
  };
}

export async function installOidcDevLogin(
  page: E2ePage,
  options: DevLoginOptions = {},
): Promise<DevLoginSession> {
  const env = options.env ?? defaultEnv();
  const session = devLoginSession({ ...options, env });
  if (
    !localFixtureFrontendIsLoopback(options, env)
    || targetsExternalE2eEnvironment(env)
  ) {
    throw new Error(
      "installOidcDevLogin cannot synthesize hosted auth; establish a real GCP Identity/BFF strict browser session instead",
    );
  }
  if (options.storage === "local" || options.storage === "both") {
    throw new Error("Loopback auth fixtures may use same-tab sessionStorage only");
  }

  const apiKey = envValue(env, [
    "VITE_GCP_IDENTITY_API_KEY",
    "PANTHEON_PUBLIC_GCP_IDENTITY_API_KEY",
  ]) ?? "AIza00000000000000000000000000000000000";
  const storageKey = gcpIdentityStorageKey(apiKey);
  const operatorReady = session.roles.some((role) =>
    ["admin", "platform_admin", "operator", "ops", "reviewer", "approver", "research_lead"]
      .includes(role.toLowerCase()),
  );
  const capabilities = operatorReady
    ? ["agora.workshop.v1", "agora.persona.interaction.v1"]
    : [];
  const storedUser = gcpIdentityStoredUser({
    apiKey,
    email: `${session.operatorId}@loopback.invalid`,
    token: loopbackFirebaseToken(session),
    uid: session.operatorId,
  });

  const fulfillJson = async (route: Route, body: unknown) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(body),
    });
  };
  // Firebase reloads a persisted browser user through accounts:lookup during
  // SDK initialization. Keep the synthetic fixture completely loopback-bound:
  // provide that one read locally and deny every other Identity/STSToken call.
  await page.route("https://identitytoolkit.googleapis.com/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith("/accounts:lookup")) {
      await fulfillJson(route, {
        users: [{
          createdAt: String(Date.now()),
          email: `${session.operatorId}@loopback.invalid`,
          emailVerified: true,
          lastLoginAt: String(Date.now()),
          localId: session.operatorId,
          passwordHash: "loopback-fixture",
        }],
      });
      return;
    }
    await route.abort("blockedbyclient");
  });
  await page.route("https://securetoken.googleapis.com/**", async (route) => {
    await route.abort("blockedbyclient");
  });
  await page.route("**/bff/me", async (route) => {
    await fulfillJson(route, {
      data: {
        user: { id: session.operatorId, display_name: session.operatorId },
        tenant: { id: session.tenantId },
        roles: session.roles,
        capabilities,
        environment: { name: "dev", strict_auth: true },
        session: { authenticated: true, session_kind: "bearer" },
      },
      meta: { route: "GET /bff/me", contract: "PINT-016-LOOPBACK-FIXTURE" },
    });
  });
  await page.route("**/bff/auth/readiness", async (route) => {
    await fulfillJson(route, {
      data: {
        ready: operatorReady,
        authReady: operatorReady,
        providerReady: true,
        sourceCommitSha: "0".repeat(40),
        auth: {
          mode: "strict",
          strict: true,
          stub: false,
          sessionKind: "bearer",
          operatorRoleReady: operatorReady,
          interactionCapabilityReady: operatorReady,
        },
        identity: {
          operatorId: session.operatorId,
          roles: session.roles,
          tenantId: session.tenantId,
          capabilities,
        },
        provider: { provider: "loopback-fixture", ready: true, status: "ready" },
        authority: { interaction: "advisory", execution: "none", broker: "none", capital: "none" },
      },
      meta: { route: "GET /bff/auth/readiness", contract: "PINT-016-LOOPBACK-FIXTURE" },
    });
  });

  await page.addInitScript(
    ({ key, storedSession }) => {
      try {
        window.sessionStorage.setItem(key, JSON.stringify(storedSession));
      } catch {
        // Init scripts can run before the page has a durable origin.
      }
    },
    { key: storageKey, storedSession: storedUser },
  );

  await page
    .evaluate(
      ({ key, storedSession }) => {
        window.sessionStorage.setItem(key, JSON.stringify(storedSession));
      },
      { key: storageKey, storedSession: storedUser },
    )
    .catch(() => undefined);

  if (options.goto !== false && options.goto) {
    const base = options.pageBaseUrl?.replace(/\/$/, "");
    await page.goto(base ? `${base}${options.goto}` : options.goto);
  }

  return session;
}

/**
 * Installs the synthetic same-tab session used by fully intercepted loopback
 * browser fixtures. The deny route is registered first so later fixture routes
 * can handle declared BFF calls while every undeclared BFF request is blocked
 * from reaching an external runtime with the synthetic credential.
 */
export async function installContainedLoopbackAuth(
  page: E2ePage,
  options: DevLoginOptions = {},
): Promise<DevLoginSession> {
  const env = options.env ?? defaultEnv();
  if (!localFixtureFrontendIsLoopback(options, env)) {
    throw localFixtureExternalFrontend();
  }

  await page.route("**/bff/**", async (route) => {
    await route.abort("blockedbyclient");
  });

  return installContainedLoopbackAuthAuthority(page, options);
}

/**
 * Re-registers the strict identity/readiness fixtures after a test's broader
 * BFF catch-all routes, giving the auth authority endpoints exact priority
 * without moving the deny-by-default route ahead of declared fixture routes.
 */
export async function installContainedLoopbackAuthAuthority(
  page: E2ePage,
  options: DevLoginOptions = {},
): Promise<DevLoginSession> {
  const env = options.env ?? defaultEnv();
  if (!localFixtureFrontendIsLoopback(options, env)) {
    throw localFixtureExternalFrontend();
  }

  return installOidcDevLogin(page, {
    ...options,
    env: {
      ...env,
      F08_CREATE_INTENT_LIVE_BFF: "",
      FE_INT_GATE_LIVE_BFF: "",
      PANTHEON_BROWSER_BFF_BASE_URL: "",
      PANTHEON_HOSTED_E2E: "",
      RUN_LIVE_BFF_CONTRACTS: "",
    },
    goto: options.goto ?? false,
  });
}

export const installDevOidcLogin = installOidcDevLogin;
export const devLogin = installOidcDevLogin;

const CANONICAL_DEV_FE_HOST = "app.dev.mvl-cap.tw";
const CANONICAL_DEV_BFF_HOST = "api.dev.mvl-cap.tw";
const CANONICAL_DEV_TENANT_ID = "tenant-dev";
const FULL_HEX_SHA_RE = /^(?!0{40}$)[0-9a-f]{40}$/u;
const WRITE_CAPABLE_PROFILES = new Set(["operator-live", "write-proof"]);

export type PreflightHttpResponse = {
  ok: () => boolean;
  status: () => number;
  json: () => Promise<unknown>;
};

export type PreflightHttpClient = {
  get: (url: string) => Promise<PreflightHttpResponse>;
};

export type HostedWriteCandidatePreflightOptions = {
  feBaseUrl: string;
  bffBaseUrl: string;
  expectedFeSha: string;
  expectedBffSha: string;
  tenantId: string;
  taskId: string;
  request: PreflightHttpClient;
};

export type HostedWriteCandidatePreflightResult = {
  profile: "operator-live" | "write-proof";
  servedFeSha: string;
  servedBffSha: string;
  liveBffSha: string;
};

function plainRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

export async function assertHostedWriteCandidatePreflight(
  options: HostedWriteCandidatePreflightOptions,
): Promise<HostedWriteCandidatePreflightResult> {
  const feBaseUrl = options.feBaseUrl.replace(/\/+$/, "");
  const bffBaseUrl = options.bffBaseUrl.replace(/\/+$/, "");
  const feUrl = new URL(feBaseUrl);
  const bffUrl = new URL(bffBaseUrl);
  if (feUrl.protocol !== "https:" || feUrl.hostname !== CANONICAL_DEV_FE_HOST) {
    throw new Error(
      `Refusing hosted write preflight for non-canonical FE origin: ${options.feBaseUrl}`,
    );
  }
  if (bffUrl.protocol !== "https:" || bffUrl.hostname !== CANONICAL_DEV_BFF_HOST) {
    throw new Error(
      `Refusing hosted write preflight for non-canonical BFF origin: ${options.bffBaseUrl}`,
    );
  }
  if (options.tenantId !== CANONICAL_DEV_TENANT_ID) {
    throw new Error(
      `Refusing hosted write preflight outside ${CANONICAL_DEV_TENANT_ID}: ${options.tenantId}`,
    );
  }

  const expectedFeSha = options.expectedFeSha.trim().toLowerCase();
  const expectedBffSha = options.expectedBffSha.trim().toLowerCase();
  if (!FULL_HEX_SHA_RE.test(expectedFeSha)) {
    throw new Error(
      `Hosted write preflight requires a non-zero 40-hex expected FE SHA; got "${expectedFeSha}"`,
    );
  }
  if (!FULL_HEX_SHA_RE.test(expectedBffSha)) {
    throw new Error(
      `Hosted write preflight requires a non-zero 40-hex expected BFF SHA; got "${expectedBffSha}"`,
    );
  }

  const ts = Date.now();
  const taskParam = encodeURIComponent(options.taskId);
  const deploymentRes = await options.request.get(
    `${feBaseUrl}/deployment.json?task=${taskParam}&preflight=${ts}`,
  );
  if (!deploymentRes.ok()) {
    throw new Error(
      `deployment.json must be readable before auth or writes (HTTP ${deploymentRes.status()})`,
    );
  }
  const deployment = plainRecord(await deploymentRes.json());
  const buildMode = plainRecord(deployment.buildMode);

  if (
    deployment.deploymentProfile !== undefined
    && deployment.profile !== undefined
    && String(deployment.deploymentProfile) !== String(deployment.profile)
  ) {
    throw new Error(
      `deployment.json profile mismatch: deploymentProfile=${String(deployment.deploymentProfile)} profile=${String(deployment.profile)}`,
    );
  }
  const profile = String(deployment.deploymentProfile ?? deployment.profile ?? "").trim();
  if (!WRITE_CAPABLE_PROFILES.has(profile)) {
    throw new Error(
      `Hosted write journey refuses incompatible deployment profile "${profile || "missing"}"; expected operator-live or write-proof`,
    );
  }
  if (buildMode.VITE_BFF_MODE !== "live") {
    throw new Error(`deployment.json VITE_BFF_MODE must be "live", got ${JSON.stringify(buildMode.VITE_BFF_MODE)}`);
  }
  if (buildMode.VITE_BFF_FALLBACK !== "strict") {
    throw new Error(`deployment.json VITE_BFF_FALLBACK must be "strict", got ${JSON.stringify(buildMode.VITE_BFF_FALLBACK)}`);
  }
  if (buildMode.VITE_BFF_EMBEDDED_BEARER_TOKEN !== "false") {
    throw new Error(
      `deployment.json VITE_BFF_EMBEDDED_BEARER_TOKEN must be "false", got ${JSON.stringify(buildMode.VITE_BFF_EMBEDDED_BEARER_TOKEN)}`,
    );
  }
  if (buildMode.VITE_BFF_REAL_WRITES !== "true") {
    throw new Error(
      `deployment.json VITE_BFF_REAL_WRITES must be "true" for ${profile}, got ${JSON.stringify(buildMode.VITE_BFF_REAL_WRITES)}`,
    );
  }

  const servedFeSha = String(
    deployment.commit
    ?? deployment.frontendSha
    ?? plainRecord(deployment.frontend).commitSha
    ?? "",
  ).trim().toLowerCase();
  const servedBffSha = String(
    deployment.bffCommit
    ?? deployment.bffSourceCommitSha
    ?? plainRecord(deployment.bff).sourceCommitSha
    ?? "",
  ).trim().toLowerCase();
  if (servedFeSha !== expectedFeSha) {
    throw new Error(
      `deployment.json FE commit mismatch: served=${servedFeSha || "missing"} expected=${expectedFeSha}`,
    );
  }
  if (servedBffSha !== expectedBffSha) {
    throw new Error(
      `deployment.json BFF commit mismatch: served=${servedBffSha || "missing"} expected=${expectedBffSha}`,
    );
  }

  const versionRes = await options.request.get(
    `${bffBaseUrl}/bff/version?task=${taskParam}&preflight=${ts}`,
  );
  if (!versionRes.ok()) {
    throw new Error(
      `/bff/version must be readable before auth or writes (HTTP ${versionRes.status()})`,
    );
  }
  const versionRaw = await versionRes.json();
  const versionRoot = plainRecord(versionRaw);
  const versionData =
    versionRoot.data && typeof versionRoot.data === "object" && !Array.isArray(versionRoot.data)
      ? (versionRoot.data as Record<string, unknown>)
      : versionRoot;
  if (versionData.source_commit_known !== true) {
    throw new Error(
      `live BFF /bff/version source_commit_known must be boolean true, got ${JSON.stringify(versionData.source_commit_known)}`,
    );
  }
  const rawLiveBffSha =
    typeof versionData.source_commit_sha === "string"
      ? versionData.source_commit_sha
      : typeof versionData.commit === "string"
        ? versionData.commit
        : "";
  const liveBffSha = rawLiveBffSha.trim().toLowerCase();
  if (liveBffSha !== expectedBffSha) {
    throw new Error(
      `live BFF /bff/version source_commit_sha mismatch: live=${liveBffSha || "missing"} expected=${expectedBffSha}`,
    );
  }

  return {
    profile: profile as "operator-live" | "write-proof",
    servedFeSha,
    servedBffSha,
    liveBffSha,
  };
}

const STRATEGY_WORKSPACE_LOOKUP_PATH_RE =
  /^\/bff\/agora\/strategies\/([^/]+)\/trading-room\/workspace$/u;

export type AgoraTrafficEvent = {
  method: string;
  path: string;
  status?: number;
  authorization?: boolean;
  auth?: "absent" | "present";
};

export type StrictLiveObservedRequest = {
  authorization: boolean;
  method: string;
  origin: string;
  path: string;
  status?: number;
};

export type WinnerNetworkEvent = {
  auth: "absent" | "present";
  method: string;
  path: string;
  status?: number;
  url: string;
};

function hasEventAuth(event: AgoraTrafficEvent): boolean {
  return event.authorization === true || event.auth === "present";
}

export function isExpectedTradingRoomWorkspaceLookupMiss(
  events: readonly AgoraTrafficEvent[],
  index: number,
): boolean {
  const event = events[index];
  if (!event) return false;
  if (event.method !== "GET" || event.status !== 404 || !hasEventAuth(event)) {
    return false;
  }
  const match = STRATEGY_WORKSPACE_LOOKUP_PATH_RE.exec(event.path);
  if (!match) return false;
  const proposalPath = `/bff/agora/strategies/${match[1]}/trading-room/proposals`;
  for (let i = index + 1; i < events.length; i += 1) {
    const later = events[i];
    if (
      later.method === "POST"
      && later.path === proposalPath
      && hasEventAuth(later)
      && later.status !== undefined
      && later.status >= 200
      && later.status < 300
    ) {
      return true;
    }
  }
  return false;
}

export function assertAgoraStrictLiveTraffic(
  requests: readonly StrictLiveObservedRequest[],
  options: { feBaseUrl: string; bffBaseUrl: string },
): void {
  const permittedOrigins = new Set([
    new URL(options.feBaseUrl).origin,
    new URL(options.bffBaseUrl).origin,
  ]);
  const bffRequests = requests.filter((request) =>
    request.path.startsWith("/bff/agora/"),
  );
  if (bffRequests.length === 0) {
    throw new Error("journey must issue browser-owned Agora BFF traffic");
  }
  for (let index = 0; index < bffRequests.length; index += 1) {
    const request = bffRequests[index];
    if (!permittedOrigins.has(request.origin)) {
      throw new Error(`unexpected BFF origin for ${request.path}`);
    }
    if (!request.path.endsWith("/stream")) {
      if (request.authorization !== true) {
        throw new Error(
          `Agora request must carry the governed browser Authorization header: ${request.path}`,
        );
      }
    }
    if (request.status !== undefined && !request.path.endsWith("/stream")) {
      const okStatus = request.status >= 200 && request.status < 300;
      if (!okStatus && !isExpectedTradingRoomWorkspaceLookupMiss(bffRequests, index)) {
        throw new Error(
          `Agora response failed: ${request.method} ${request.path} (status ${request.status})`,
        );
      }
    }
    if (/fixture|mock|seed/i.test(request.path)) {
      throw new Error(
        `fixture/seed path is forbidden in the strict-live journey: ${request.path}`,
      );
    }
  }
}

export function assertAgoraWinnerRequiredNetwork(
  events: readonly WinnerNetworkEvent[],
  options: {
    feBaseUrl: string;
    requiredPaths: readonly string[];
    allowExpectedWorkspaceMiss?: boolean;
  },
): void {
  const feOrigin = new URL(options.feBaseUrl).origin;
  const isSameOriginEventStream = (event: WinnerNetworkEvent): boolean => {
    try {
      const parsed = new URL(event.url);
      return event.method === "GET" && event.path.endsWith("/stream") && parsed.origin === feOrigin;
    } catch {
      return false;
    }
  };

  const successfulPaths = events
    .filter((event) => event.status === undefined || (event.status >= 200 && event.status < 300))
    .map((event) => event.path);
  for (const required of options.requiredPaths) {
    if (!successfulPaths.some((path) => path.includes(required))) {
      throw new Error(`required live BFF path was not observed: ${required}`);
    }
  }

  const agoraRequests = events.filter((event) => event.path.includes("/bff/agora/"));
  if (agoraRequests.length === 0) {
    throw new Error("Agora BFF requests observed must be > 0");
  }
  const allowMiss = options.allowExpectedWorkspaceMiss ?? true;
  for (let index = 0; index < agoraRequests.length; index += 1) {
    const event = agoraRequests[index];
    if (isSameOriginEventStream(event)) continue;
    if (event.auth !== "present") {
      throw new Error(`Agora BFF request must carry Authorization: ${event.url}`);
    }
    if (event.status !== undefined) {
      const okStatus = event.status >= 200 && event.status < 300;
      if (
        !okStatus
        && !(allowMiss && isExpectedTradingRoomWorkspaceLookupMiss(agoraRequests, index))
      ) {
        throw new Error(`Agora BFF request failed: ${event.url} (status ${event.status})`);
      }
    }
  }
}

function pathnameOf(url: string): string {
  return new URL(url).pathname;
}

/**
 * Abort every mutating BFF request (dev-login excepted) before it leaves the
 * browser. Requests are aborted, never fulfilled, so no response is synthesized.
 * Returns the live list of blocked "METHOD /path" entries.
 */
export async function blockHostedBffWrites(page: Pick<Page, "route">): Promise<string[]> {
  const blocked: string[] = [];
  await page.route(
    (url) => url.pathname.startsWith("/bff/"),
    async (route) => {
      const request = route.request();
      const method = request.method();
      const path = pathnameOf(request.url());
      if (
        ["GET", "HEAD", "OPTIONS"].includes(method)
        || (method === "POST" && path === "/bff/auth/dev-login")
      ) {
        await route.fallback();
        return;
      }
      blocked.push(`${method} ${path}`);
      await route.abort("blockedbyclient");
    },
  );
  return blocked;
}

/**
 * Consult on a decision event, then decide the same event. A recorded decision
 * removes the consult button from TradeDecisionCard, so consultation goes first.
 */
export async function consultThenDecide(
  page: Page,
  options: {
    feBaseUrl: string;
    strategyId: string;
    eventId: string;
    question: string;
    /** Read the response body here: the reload below discards it. */
    onConsultation: (consultation: PageResponse) => Promise<void>;
  },
) {
  const { eventId, strategyId } = options;
  const openEvent = async () => {
    await page.getByTestId(`event-row-${eventId}`).click();
    await page.getByTestId(`trade-decision-card-${eventId}`).waitFor({ timeout: 30_000 });
  };
  const post = (path: string) =>
    page.waitForResponse(
      (response) => response.request().method() === "POST" && pathnameOf(response.url()) === path,
      { timeout: 60_000 },
    );

  await openEvent();
  await page.getByTestId(`ask-personas-${eventId}`).click();
  await page.getByTestId(`consult-panel-${eventId}`).locator("textarea").fill(options.question);
  const consultationResponse = post("/bff/agora/interactions");
  await page.getByTestId(`consult-panel-submit-${eventId}`).click();
  const consultation = await consultationResponse;
  await page.waitForURL(/\/agora\/strategy-workshop\/[^/]+\?mode=consult/, { timeout: 60_000 });
  await page
    .getByTestId("consultation-context-banner")
    .filter({ hasText: eventId })
    .waitFor({ timeout: 60_000 });
  await options.onConsultation(consultation);

  await page.goto(`${options.feBaseUrl}/agora/trading-room/${encodeURIComponent(strategyId)}`);
  await openEvent();
  const decisionResponse = post(
    `/bff/agora/trading-room/decision-events/${encodeURIComponent(eventId)}/decisions`,
  );
  await page.getByTestId(`decide-approve-${eventId}`).click();
  const decision = await decisionResponse;
  await page.getByTestId("detail-decision-confirmed").waitFor({ timeout: 30_000 });
  return { decision };
}

type LooseRecord = Record<string, unknown>;

function looseRecord(value: unknown): LooseRecord {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as LooseRecord) : {};
}

function looseList(value: unknown): LooseRecord[] {
  return Array.isArray(value) ? value.map(looseRecord) : [];
}

/**
 * Return one fresh strategy's suggestion to the workshop on Strategy
 * Performance, reload, and read back the same strategy, suggestion and receipt.
 */
export async function completePerformanceReceiptFlow(
  page: Page,
  options: {
    feBaseUrl: string;
    bffBaseUrl: string;
    strategyId: string;
    headers: Record<string, string>;
    /** Read the response body here: the reload below discards it. */
    onAction: (action: PageResponse) => Promise<void>;
  },
) {
  const { strategyId } = options;
  const performancePath = `/bff/agora/trading-room/strategies/${encodeURIComponent(strategyId)}/performance`;
  const get = (matches: (path: string) => boolean) =>
    page.waitForResponse(
      (response) => response.request().method() === "GET" && matches(pathnameOf(response.url())),
      { timeout: 60_000 },
    );

  // The pane and table both list titles that need not be unique; the table row's
  // formal-attribution link is the only place the strategy id is rendered.
  const selectStrategy = async (title: string) => {
    const param = new URLSearchParams({ strategy: strategyId }).toString();
    const link = `a[href*="${param}&"], a[href$="${param}"]`;
    await page
      .locator("tr")
      .filter({ has: page.locator(link) })
      .getByRole("button", { name: title, exact: true })
      .click();
  };

  // Registered before navigation: a preselected strategy is fetched on load,
  // any other strategy only after it is clicked.
  const aggregateResponse = get((path) => path === "/bff/agora/trading-room");
  const attributionResponse = get(
    (path) => path === "/bff/agora/trading-room/performance-attribution/by-strategy",
  );
  const detailResponse = get((path) => path === performancePath);
  await page.goto(`${options.feBaseUrl}/agora/strategy-performance`);

  const aggregateBody = looseRecord(await (await aggregateResponse).json());
  const attributionBody = looseRecord(await (await attributionResponse).json());
  const attribution = looseList(looseRecord(attributionBody.data).items).find((row) => {
    const linked = looseRecord(row.source_refs).strategy_ids;
    return row.dimension_key === strategyId || (Array.isArray(linked) && linked.includes(strategyId));
  });
  if (!attribution) {
    throw new Error("the fresh strategy must appear in its authenticated performance attribution");
  }
  const aggregate = looseRecord(aggregateBody.data ?? aggregateBody);
  const strategy = looseList(aggregate.strategies).find((item) => item.strategy_id === strategyId);
  const title = String(
    strategy
      ? strategy.title || strategyId
      : attribution.label || attribution.dimension_key,
  ).trim();

  await selectStrategy(title);
  if (!(await detailResponse).ok()) throw new Error("strategy performance detail request failed");

  const returnName = /^(Return to workshop|送回策略工坊)$/;
  const returnButton = page.getByRole("button", { name: returnName });
  const proposed = page
    .locator('[data-testid^="performance-suggestion-"]')
    .filter({ has: returnButton })
    .first();
  await proposed.waitFor({ timeout: 60_000 });
  const suggestionTestId = String(await proposed.getAttribute("data-testid"));
  const suggestionId = suggestionTestId.slice("performance-suggestion-".length);

  const actionResponse = page.waitForResponse(
    (response) =>
      response.request().method() === "POST"
      && pathnameOf(response.url())
        === `${performancePath}/suggestions/${encodeURIComponent(suggestionId)}/actions`,
    { timeout: 60_000 },
  );
  const readbackResponse = get((path) => path.startsWith("/bff/agora/performance/action-receipts/"));
  await proposed.getByRole("button", { name: returnName }).click();
  const action = await actionResponse;
  const receiptId = String(looseRecord(looseRecord(await action.json()).data).receipt_id ?? "");
  const readback = looseRecord(looseRecord(await (await readbackResponse).json()).data);
  if (!receiptId || readback.receipt_id !== receiptId) {
    throw new Error("performance POST and receipt GET must bind the same canonical receipt");
  }
  await page.getByTestId(`performance-receipt-${receiptId}`).waitFor({ timeout: 30_000 });
  await options.onAction(action);

  const reloadedDetail = get((path) => path === performancePath);
  await page.reload();
  await selectStrategy(title);
  if (!(await reloadedDetail).ok()) throw new Error("reloaded strategy performance detail failed");
  await page
    .getByTestId(suggestionTestId)
    .filter({ hasText: /Returned to workshop|已送回策略工坊/ })
    .waitFor({ timeout: 60_000 });

  const reread = await page.request.get(
    `${options.bffBaseUrl}/bff/agora/performance/action-receipts/${encodeURIComponent(receiptId)}`,
    { headers: options.headers },
  );
  const stored = looseRecord(looseRecord(reread.ok() ? await reread.json() : {}).data);
  if (
    stored.receipt_id !== receiptId
    || stored.strategy_id !== strategyId
    || stored.suggestion_id !== suggestionId
    || stored.status !== "returned_to_workshop"
  ) {
    throw new Error("reloaded receipt readback must bind the same strategy, suggestion and receipt");
  }
  return { receiptId, suggestionId };
}

/** Wait for Strategy Performance to finish loading, then walk its narrow panes. */
export async function verifyPerformancePanes(page: Page, options: { narrow: boolean }) {
  const empty = page.getByTestId("strategy-performance-workshop-empty");
  const selector = page.getByTestId("performance-mobile-pane-selector");
  // The page test id is also on the loading state, and the selector is
  // CSS-hidden from 900px up, so wait for either to be attached.
  await empty.or(selector).waitFor({ state: "attached", timeout: 60_000 });
  if (await empty.isVisible()) {
    await page.getByTestId("strategy-performance-open-workshop").waitFor();
    return "empty";
  }
  if (!options.narrow) return "loaded";
  // Scoped to the selector: the shell tab bar also has strategy-named buttons.
  const show = (name: RegExp) => selector.getByRole("button", { name }).click();
  await page.getByTestId("performance-mobile-priority").waitFor();
  await page.getByTestId("performance-decision-pane").waitFor();
  await show(/^(Selected outcome|所選結果)$/);
  await page.getByTestId("performance-outcome-pane").waitFor();
  await show(/^(Strategies|策略)$/);
  await page.getByTestId("performance-strategy-pane").waitFor();
  await show(/^(Decisions|決策)$/);
  return "loaded";
}
