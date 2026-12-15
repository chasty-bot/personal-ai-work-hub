// Test-only guard for the isolated test backend (D2-2-A). No app code imports this file: it is
// called only by the preflight command (scripts/test-backend-preflight.ts), which a person runs
// by hand. It reads the environment it is given, opens no connection, and never prints a value:
// every finding names a code and a variable only.
//
// What it can and cannot prove:
// - "server" findings describe the environment of the process that runs the check.
// - "client_build" findings describe the VITE_ settings visible to that same process, which a
//   build started from it would bake into the browser bundle. They say nothing about a bundle
//   that was already built or deployed; that needs a look at the deployed app's real requests.

/** The live backend. A test run must never reach it. */
export const PRODUCTION_PROJECT_REF = "yhscqlflqsshieosknbq";

/** The variable in which the tester states the project ref of the test backend. */
export const TEST_PROJECT_REF_VARIABLE = "D2_TEST_PROJECT_REF";

/**
 * The live sign-in identifiers, supplied by the tester's secure environment for comparison only.
 * They are never stored in this repository and never printed.
 */
export const PRODUCTION_AUTH_TENANT_VARIABLE = "D2_PRODUCTION_AUTH_TENANT_ID";
export const PRODUCTION_AUTH_CLIENT_VARIABLE = "D2_PRODUCTION_AUTH_CLIENT_ID";

const REF_PATTERN = /^[a-z0-9]{20}$/;
const DB_URL_VARIABLES = ["SUPABASE_DB_URL", "LOVABLE_DB_MIGRATION_URL"] as const;
/** Every variable that can name a backend. The live ref in any of them refuses the run. */
const REF_SCANNED_VARIABLES = [
  TEST_PROJECT_REF_VARIABLE,
  "SUPABASE_URL",
  "SUPABASE_PROJECT_ID",
  "VITE_SUPABASE_URL",
  "VITE_SUPABASE_PROJECT_ID",
  ...DB_URL_VARIABLES,
] as const;
const CLIENT_BUILD_PREFIX = "VITE_";
/** Its presence is reported, not refused: D2-2 must not call AI, and the gates stay closed. */
const AI_KEY_VARIABLE = "LOVABLE_API_KEY";

export type TestBackendScope = "target" | "server" | "database" | "auth" | "client_build";

export type TestBackendRefusal =
  | "test_ref_missing"
  | "test_ref_malformed"
  | "test_ref_is_production"
  | "production_ref_found"
  | "url_missing"
  | "url_invalid"
  | "url_host_unproven"
  | "url_not_test_project"
  | "project_id_missing"
  | "project_id_mismatch"
  | "db_url_invalid"
  | "db_url_ref_unproven"
  | "db_url_not_test_project"
  | "production_identity_missing"
  | "identity_missing"
  | "tenant_is_production"
  | "client_id_is_production"
  | "client_server_mismatch";

export type TestBackendFinding = {
  scope: TestBackendScope;
  code: TestBackendRefusal;
  variable: string;
};

export type TestBackendNotice = { code: "ai_key_present"; variable: string };

export type TestBackendPreflight = {
  ok: boolean;
  /** The stated test ref, only when it is usable. A project ref is not a secret. */
  projectRef: string | null;
  findings: readonly TestBackendFinding[];
  notices: readonly TestBackendNotice[];
  /** Database URL variables that were absent, so nothing could be checked for them. */
  databaseUrlsAbsent: readonly string[];
};

export type TestBackendCheck =
  { ok: true; projectRef: string } | { ok: false; code: TestBackendRefusal; variable: string };

export type TestBackendEnv = Readonly<Record<string, string | undefined>>;

function read(env: TestBackendEnv, name: string): string | undefined {
  const value = env[name]?.trim();
  return value ? value : undefined;
}

function scopeOf(name: string): TestBackendScope {
  if (name === TEST_PROJECT_REF_VARIABLE) return "target";
  if (name.startsWith(CLIENT_BUILD_PREFIX)) return "client_build";
  if ((DB_URL_VARIABLES as readonly string[]).includes(name)) return "database";
  return "server";
}

// Supported address formats. Anything else is refused, even when it contains the test ref: a
// host such as "<ref>.attacker.example" proves nothing about which backend it reaches.
const API_HOST = /^([a-z0-9]{20})\.supabase\.co$/;
const DIRECT_DB_HOST = /^db\.([a-z0-9]{20})\.supabase\.co$/;
const POOLER_DB_HOST = /^aws-\d+-[a-z]{2}(-[a-z]+)+-\d+\.pooler\.supabase\.com$/;
const DIRECT_DB_USER = /^[a-z_][a-z0-9_]*$/;
const POOLER_DB_USER = /^postgres\.([a-z0-9]{20})$/;

type ParsedAddress = { kind: "invalid" } | { kind: "unproven" } | { kind: "ref"; ref: string };

/** The project a backend address names: https, exactly "<ref>.supabase.co", no credentials or port. */
function refOfBackendUrl(value: string): ParsedAddress {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return { kind: "invalid" };
  }
  if (url.protocol !== "https:") return { kind: "invalid" };
  if (url.username || url.password || url.port) return { kind: "unproven" };
  const ref = API_HOST.exec(url.hostname)?.[1];
  return ref ? { kind: "ref", ref } : { kind: "unproven" };
}

/**
 * The project a database URL names. Two formats only:
 * direct, host "db.<ref>.supabase.co" with a plain role name;
 * pooler, host "aws-<n>-<region>.pooler.supabase.com" with the user "postgres.<ref>".
 */
function refOfDatabaseUrl(value: string): ParsedAddress {
  let url: URL;
  let user: string;
  try {
    url = new URL(value);
    user = decodeURIComponent(url.username);
  } catch {
    return { kind: "invalid" };
  }
  if (!/^postgres(ql)?:$/.test(url.protocol) || !url.hostname) return { kind: "invalid" };
  const host = url.hostname.toLowerCase();
  const direct = DIRECT_DB_HOST.exec(host)?.[1];
  if (direct)
    return DIRECT_DB_USER.test(user) ? { kind: "ref", ref: direct } : { kind: "unproven" };
  if (POOLER_DB_HOST.test(host)) {
    const pooled = POOLER_DB_USER.exec(user)?.[1];
    return pooled ? { kind: "ref", ref: pooled } : { kind: "unproven" };
  }
  return { kind: "unproven" };
}

/**
 * Checks every setting and reports all refusals. Passes only when each backend variable names the
 * stated test project exactly and the sign-in identifiers differ from the live ones. Anything it
 * cannot prove is refused; nothing has a default.
 */
export function runTestBackendPreflight(env: TestBackendEnv): TestBackendPreflight {
  const findings: TestBackendFinding[] = [];
  const add = (code: TestBackendRefusal, variable: string, scope = scopeOf(variable)) => {
    findings.push({ scope, code, variable });
  };

  // Target: the tester must state the test project; there is no fallback.
  let projectRef: string | null = null;
  const stated = read(env, TEST_PROJECT_REF_VARIABLE);
  if (!stated) add("test_ref_missing", TEST_PROJECT_REF_VARIABLE);
  else if (stated.toLowerCase() === PRODUCTION_PROJECT_REF) {
    add("test_ref_is_production", TEST_PROJECT_REF_VARIABLE);
  } else if (!REF_PATTERN.test(stated)) add("test_ref_malformed", TEST_PROJECT_REF_VARIABLE);
  else projectRef = stated;

  // The live ref anywhere refuses, whatever else is set.
  const liveRefIn = new Set<string>();
  for (const name of REF_SCANNED_VARIABLES) {
    if (name === TEST_PROJECT_REF_VARIABLE) continue;
    if (env[name]?.toLowerCase().includes(PRODUCTION_PROJECT_REF)) {
      liveRefIn.add(name);
      add("production_ref_found", name);
    }
  }

  // Backend address and project id, once for the server and once for the client build.
  for (const prefix of ["", CLIENT_BUILD_PREFIX]) {
    const urlName = `${prefix}SUPABASE_URL`;
    const idName = `${prefix}SUPABASE_PROJECT_ID`;
    const urlValue = read(env, urlName);
    if (!urlValue) add("url_missing", urlName);
    else if (!liveRefIn.has(urlName)) {
      const parsed = refOfBackendUrl(urlValue);
      if (parsed.kind === "invalid") add("url_invalid", urlName);
      else if (parsed.kind === "unproven") add("url_host_unproven", urlName);
      else if (projectRef && parsed.ref !== projectRef) add("url_not_test_project", urlName);
    }
    const idValue = read(env, idName);
    if (!idValue) add("project_id_missing", idName);
    else if (!liveRefIn.has(idName) && projectRef && idValue !== projectRef) {
      add("project_id_mismatch", idName);
    }
  }

  // Database URLs: when present they must have a supported structure and name the test project.
  // "Not the live one" is not enough, and neither is a test ref inside an unknown host.
  const databaseUrlsAbsent: string[] = [];
  for (const name of DB_URL_VARIABLES) {
    const value = read(env, name);
    if (!value) {
      databaseUrlsAbsent.push(name);
      continue;
    }
    if (liveRefIn.has(name)) continue;
    const parsed = refOfDatabaseUrl(value);
    if (parsed.kind === "invalid") add("db_url_invalid", name);
    else if (parsed.kind === "unproven") add("db_url_ref_unproven", name);
    else if (projectRef && parsed.ref !== projectRef) add("db_url_not_test_project", name);
  }

  // Sign-in identity: both live identifiers must be supplied for comparison, and the values in
  // use must differ from them.
  const identities = [
    {
      suffix: "LOVABLE_AUTH_TENANT_ID",
      live: PRODUCTION_AUTH_TENANT_VARIABLE,
      code: "tenant_is_production",
    },
    {
      suffix: "LOVABLE_AUTH_CLIENT_ID",
      live: PRODUCTION_AUTH_CLIENT_VARIABLE,
      code: "client_id_is_production",
    },
  ] as const;
  for (const identity of identities) {
    const live = read(env, identity.live)?.toLowerCase();
    if (!live) add("production_identity_missing", identity.live, "auth");
    const server = read(env, identity.suffix)?.toLowerCase();
    const client = read(env, `${CLIENT_BUILD_PREFIX}${identity.suffix}`)?.toLowerCase();
    if (!server) add("identity_missing", identity.suffix, "auth");
    else if (live && server === live) add(identity.code, identity.suffix, "auth");
    const clientName = `${CLIENT_BUILD_PREFIX}${identity.suffix}`;
    if (!client) add("identity_missing", clientName);
    else if (live && client === live) add(identity.code, clientName);
    else if (server && client !== server) add("client_server_mismatch", clientName);
  }

  const notices: TestBackendNotice[] = [];
  if (read(env, AI_KEY_VARIABLE))
    notices.push({ code: "ai_key_present", variable: AI_KEY_VARIABLE });

  return {
    ok: findings.length === 0 && projectRef !== null,
    projectRef,
    findings,
    notices,
    databaseUrlsAbsent,
  };
}

/** The first refusal, or the test project ref when every check passes. */
export function checkTestBackendEnv(env: TestBackendEnv): TestBackendCheck {
  const result = runTestBackendPreflight(env);
  const first = result.findings[0];
  if (first) return { ok: false, code: first.code, variable: first.variable };
  if (!result.projectRef) {
    return { ok: false, code: "test_ref_missing", variable: TEST_PROJECT_REF_VARIABLE };
  }
  return { ok: true, projectRef: result.projectRef };
}

/** Throws with the refusal code and the variable name, never a value. */
export function assertTestBackendEnv(env: TestBackendEnv): string {
  const result = checkTestBackendEnv(env);
  if (!result.ok) {
    throw new Error(`Test backend refused: ${result.code} (${result.variable})`);
  }
  return result.projectRef;
}

const SCOPES: readonly TestBackendScope[] = [
  "target",
  "server",
  "database",
  "auth",
  "client_build",
];

/** The report the preflight command prints: codes and variable names only. */
export function formatTestBackendPreflight(result: TestBackendPreflight): string {
  const lines = [`Test backend preflight: ${result.ok ? "PASS" : "REFUSED"}`];
  for (const scope of SCOPES) {
    const found = result.findings.filter((f) => f.scope === scope);
    lines.push(`[${scope}] ${found.length === 0 ? "ok" : "refused"}`);
    for (const finding of found) lines.push(`  - ${finding.code} (${finding.variable})`);
  }
  for (const name of result.databaseUrlsAbsent) lines.push(`not checked: ${name} is not set`);
  for (const notice of result.notices) lines.push(`notice: ${notice.code} (${notice.variable})`);
  lines.push(
    "Settings only: no connection was opened. [client_build] covers the VITE_ settings of this",
    "process, not a bundle that is already built or deployed; check the deployed app's requests.",
  );
  return lines.join("\n");
}
