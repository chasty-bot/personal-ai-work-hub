import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import {
  PRODUCTION_PROJECT_REF,
  assertTestBackendEnv,
  checkTestBackendEnv,
  formatTestBackendPreflight,
  runTestBackendPreflight,
  type TestBackendEnv,
} from "@/lib/test-backend-guard";

// Every value here is invented and lives only in memory; no real environment is read.
const TEST_REF = "abcdefghij0123456789";
const OTHER_REF = "zzzzzzzzzz9999999999";
const TEST_URL = `https://${TEST_REF}.supabase.co`;
const PRODUCTION_URL = `https://${PRODUCTION_PROJECT_REF}.supabase.co`;
const LIVE_TENANT = "live-tenant-do-not-print";
const LIVE_CLIENT = "live-client-do-not-print";
const TEST_TENANT = "test-tenant-do-not-print";
const TEST_CLIENT = "test-client-do-not-print";
const DB_PASSWORD = "db-password-do-not-print";
const DIRECT_HOST = `db.${TEST_REF}.supabase.co`;
const POOLER = "aws-0-eu-west-1.pooler.supabase.com";
const db = (host: string, user = "postgres", port = "5432", tail = "?sslmode=require") =>
  `postgresql://${user}:${DB_PASSWORD}@${host}${port && ":" + port}/postgres${tail}`;

function testEnv(overrides: TestBackendEnv = {}): TestBackendEnv {
  return {
    D2_TEST_PROJECT_REF: TEST_REF,
    D2_PRODUCTION_AUTH_TENANT_ID: LIVE_TENANT,
    D2_PRODUCTION_AUTH_CLIENT_ID: LIVE_CLIENT,
    SUPABASE_URL: TEST_URL,
    SUPABASE_PROJECT_ID: TEST_REF,
    SUPABASE_DB_URL: db(DIRECT_HOST),
    LOVABLE_AUTH_TENANT_ID: TEST_TENANT,
    LOVABLE_AUTH_CLIENT_ID: TEST_CLIENT,
    VITE_SUPABASE_URL: TEST_URL,
    VITE_SUPABASE_PROJECT_ID: TEST_REF,
    VITE_LOVABLE_AUTH_TENANT_ID: TEST_TENANT,
    VITE_LOVABLE_AUTH_CLIENT_ID: TEST_CLIENT,
    ...overrides,
  };
}

function refusal(overrides: TestBackendEnv) {
  return checkTestBackendEnv(testEnv(overrides));
}

describe("test backend guard", () => {
  it("passes when every setting names the stated test project and a separate sign-in identity", () => {
    expect(checkTestBackendEnv(testEnv())).toEqual({ ok: true, projectRef: TEST_REF });
    const result = runTestBackendPreflight(testEnv());
    expect(result).toMatchObject({
      ok: true,
      status: "pass",
      projectRef: TEST_REF,
      findings: [],
      notices: [],
    });
    expect(result.databaseUrlsAbsent).toEqual(["LOVABLE_DB_MIGRATION_URL"]);
  });

  it("does not pass when no database URL is supplied: the endpoint was not checked", () => {
    for (const value of [undefined, "", "  "]) {
      const env = testEnv({ SUPABASE_DB_URL: value });
      const result = runTestBackendPreflight(env);
      expect(result).toMatchObject({ ok: false, status: "incomplete", findings: [] });
      expect(result.databaseUrlsAbsent).toEqual(["SUPABASE_DB_URL", "LOVABLE_DB_MIGRATION_URL"]);
      expect(checkTestBackendEnv(env)).toEqual({
        ok: false,
        code: "db_url_not_checked",
        variable: "SUPABASE_DB_URL",
      });
      expect(() => assertTestBackendEnv(env)).toThrowError(
        "Test backend refused: db_url_not_checked (SUPABASE_DB_URL)",
      );
      const report = formatTestBackendPreflight(result);
      expect(report).toContain("Test backend preflight: INCOMPLETE");
      expect(report).toContain("database endpoint NOT checked");
      expect(report).toContain("[database] not checked");
      expect(report).toContain("[server] ok");
      expect(report).toContain("not checked: SUPABASE_DB_URL is not set");
      expect(report).not.toMatch(/preflight: PASS/);
    }
    // Either variable is enough to have checked an endpoint; the other is still listed.
    const pooled = runTestBackendPreflight(
      testEnv({
        SUPABASE_DB_URL: undefined,
        LOVABLE_DB_MIGRATION_URL: db(POOLER, `postgres.${TEST_REF}`, "6543"),
      }),
    );
    expect(pooled).toMatchObject({ ok: true, status: "pass" });
    expect(formatTestBackendPreflight(pooled)).toContain("not checked: SUPABASE_DB_URL is not set");
    // A refusal elsewhere is reported as refused, not as incomplete.
    expect(
      runTestBackendPreflight(
        testEnv({ SUPABASE_DB_URL: undefined, SUPABASE_PROJECT_ID: OTHER_REF }),
      ).status,
    ).toBe("refused");
  });

  it("the preflight command exits 0 only for a full pass", () => {
    const command = readFileSync(
      path.resolve(__dirname, "../../scripts/test-backend-preflight.ts"),
      "utf8",
    );
    expect(command).toContain("process.exit(result.ok ? 0 : 1);");
  });

  it("passes with database URLs that name only the test project", () => {
    const result = runTestBackendPreflight(
      testEnv({
        SUPABASE_DB_URL: `postgresql://postgres:${DB_PASSWORD}@db.${TEST_REF}.supabase.co:5432/postgres`,
        LOVABLE_DB_MIGRATION_URL: `postgres://postgres.${TEST_REF}:${DB_PASSWORD}@aws-0-eu-west-1.pooler.supabase.com:6543/postgres`,
      }),
    );
    expect(result).toMatchObject({
      ok: true,
      status: "pass",
      findings: [],
      databaseUrlsAbsent: [],
    });
  });

  it("refuses when the test project ref is not stated, with no default", () => {
    for (const value of [undefined, "", "   "]) {
      expect(refusal({ D2_TEST_PROJECT_REF: value })).toEqual({
        ok: false,
        code: "test_ref_missing",
        variable: "D2_TEST_PROJECT_REF",
      });
    }
  });

  it("refuses the live project ref as the stated test project", () => {
    for (const value of [PRODUCTION_PROJECT_REF, PRODUCTION_PROJECT_REF.toUpperCase()]) {
      expect(refusal({ D2_TEST_PROJECT_REF: value })).toMatchObject({
        ok: false,
        code: "test_ref_is_production",
      });
    }
  });

  it("refuses a stated ref that is not a project ref", () => {
    expect(refusal({ D2_TEST_PROJECT_REF: "not-a-ref" })).toMatchObject({
      ok: false,
      code: "test_ref_malformed",
    });
  });

  it.each([
    "SUPABASE_URL",
    "VITE_SUPABASE_URL",
    "SUPABASE_PROJECT_ID",
    "VITE_SUPABASE_PROJECT_ID",
    "SUPABASE_DB_URL",
    "LOVABLE_DB_MIGRATION_URL",
  ])("refuses the live project ref in %s", (name) => {
    const value = name.endsWith("_ID")
      ? PRODUCTION_PROJECT_REF
      : `https://${PRODUCTION_PROJECT_REF.toUpperCase()}.supabase.co`;
    expect(refusal({ [name]: value })).toEqual({
      ok: false,
      code: "production_ref_found",
      variable: name,
    });
  });

  it("refuses an unknown project ref in the address or the project id", () => {
    expect(refusal({ SUPABASE_URL: `https://${OTHER_REF}.supabase.co` })).toEqual({
      ok: false,
      code: "url_not_test_project",
      variable: "SUPABASE_URL",
    });
    expect(refusal({ SUPABASE_PROJECT_ID: OTHER_REF })).toEqual({
      ok: false,
      code: "project_id_mismatch",
      variable: "SUPABASE_PROJECT_ID",
    });
  });

  it.each([
    ["the test ref under an untrusted domain", `https://${TEST_REF}.attacker.example`],
    ["the test ref before a look-alike suffix", `https://${TEST_REF}.supabase.co.attacker.example`],
    ["the test ref as a deeper label", `https://api.${TEST_REF}.supabase.co`],
    ["a look-alike of the domain", `https://${TEST_REF}.supabase.com`],
    ["the test ref only in the path", `https://proxy.example.com/${TEST_REF}`],
    ["credentials in the address", `https://user:${DB_PASSWORD}@${TEST_REF}.supabase.co`],
    ["a port in the address", `https://${TEST_REF}.supabase.co:8443`],
    ["a trailing dot on the host", `https://${TEST_REF}.supabase.co.`],
  ])("refuses a backend address with %s", (_label, value) => {
    for (const name of ["SUPABASE_URL", "VITE_SUPABASE_URL"]) {
      expect(refusal({ [name]: value })).toEqual({
        ok: false,
        code: "url_host_unproven",
        variable: name,
      });
    }
  });

  it("accepts a backend address only as https://<test ref>.supabase.co, with or without a path", () => {
    for (const value of [TEST_URL, `${TEST_URL}/`, `${TEST_URL}/rest/v1`]) {
      expect(refusal({ SUPABASE_URL: value, VITE_SUPABASE_URL: value })).toEqual({
        ok: true,
        projectRef: TEST_REF,
      });
    }
  });

  it("accepts the direct and the pooler database URL of the test project, on whitelisted ports only", () => {
    const accepted = [
      db(DIRECT_HOST),
      db(DIRECT_HOST, "postgres", "5432", ""),
      db(DIRECT_HOST.toUpperCase()),
      `postgres://postgres:${DB_PASSWORD}@${DIRECT_HOST}:5432/postgres`,
      db(POOLER, `postgres.${TEST_REF}`),
      db(POOLER, `postgres.${TEST_REF}`, "6543"),
      db("aws-1-ap-southeast-2.pooler.supabase.com", `postgres.${TEST_REF}`, "6543"),
    ];
    for (const value of accepted) {
      for (const name of ["SUPABASE_DB_URL", "LOVABLE_DB_MIGRATION_URL"]) {
        expect(refusal({ [name]: value })).toEqual({ ok: true, projectRef: TEST_REF });
      }
    }
  });

  it.each([
    ["host", "?host=attacker.example"],
    ["hostaddr", "?hostaddr=203.0.113.9"],
    ["port", "?port=6543"],
    ["user", "?user=postgres.zzzzzzzzzz9999999999"],
    ["password", "?password=do-not-print"],
    ["dbname", "?dbname=attacker"],
    ["options", "?options=do-not-print"],
    ["service", "?service=attacker"],
    ["sslmode other than require", "?sslmode=disable"],
    ["a parameter after sslmode=require", "?sslmode=require&host=attacker.example"],
    ["sslmode given twice", "?sslmode=require&sslmode=require"],
    ["an encoded parameter name", "?%68ost=attacker.example"],
    ["an encoded sslmode", "?ssl%6Dode=require"],
    ["a trailing ampersand", "?sslmode=require&"],
    ["a fragment", "#attacker"],
    ["a fragment after the query", "?sslmode=require#attacker"],
    ["an empty fragment", "#"],
  ])("refuses a database URL with the option %s, direct or pooler", (_label, tail) => {
    for (const value of [
      db(DIRECT_HOST, "postgres", "5432", tail),
      db(POOLER, `postgres.${TEST_REF}`, "6543", tail),
    ]) {
      for (const name of ["SUPABASE_DB_URL", "LOVABLE_DB_MIGRATION_URL"]) {
        expect(refusal({ [name]: value })).toEqual({
          ok: false,
          code: "db_url_option_refused",
          variable: name,
        });
      }
    }
  });

  it.each([
    ["direct without a port", db(DIRECT_HOST, "postgres", "")],
    ["direct on the pooler port", db(DIRECT_HOST, "postgres", "6543")],
    ["direct on another port", db(DIRECT_HOST, "postgres", "15432")],
    ["direct on port 1", db(DIRECT_HOST, "postgres", "1")],
    ["pooler without a port", db(POOLER, `postgres.${TEST_REF}`, "")],
    ["pooler on another port", db(POOLER, `postgres.${TEST_REF}`, "5433")],
    ["pooler on port 443", db(POOLER, `postgres.${TEST_REF}`, "443")],
  ])("refuses a database URL of the test project %s", (_label, value) => {
    expect(refusal({ SUPABASE_DB_URL: value })).toEqual({
      ok: false,
      code: "db_url_port_refused",
      variable: "SUPABASE_DB_URL",
    });
  });

  it.each([
    ["another project, direct", db(`db.${OTHER_REF}.supabase.co`)],
    ["another project, pooler", db(POOLER, `postgres.${OTHER_REF}`)],
  ])("refuses a database URL of %s", (_label, value) => {
    expect(refusal({ SUPABASE_DB_URL: value })).toEqual({
      ok: false,
      code: "db_url_not_test_project",
      variable: "SUPABASE_DB_URL",
    });
  });

  it.each([
    ["the test ref under an untrusted domain", db(`${TEST_REF}.attacker.example`)],
    ["a direct host under an untrusted domain", db(`db.${TEST_REF}.attacker.example`)],
    ["a direct host before a look-alike suffix", db(`db.${TEST_REF}.supabase.co.attacker.example`)],
    ["a fake pooler domain", db("aws-0-eu-west-1.pooler.attacker.example", `postgres.${TEST_REF}`)],
    ["a pooler look-alike", db("pooler.supabase.com.attacker.example", `postgres.${TEST_REF}`)],
    ["a pooler host without a ref in the user name", db(POOLER)],
    ["a pooler user of another shape", db(POOLER, `${TEST_REF}.postgres`)],
    ["a pooler user naming two projects", db(POOLER, `postgres.${TEST_REF}.${OTHER_REF}`)],
    [
      "a direct host whose user names another project",
      db(`db.${TEST_REF}.supabase.co`, `postgres.${OTHER_REF}`),
    ],
    [
      "a direct host whose user names the same project",
      db(`db.${TEST_REF}.supabase.co`, `postgres.${TEST_REF}`),
    ],
    ["no project ref at all", db("database.internal")],
    [
      "a pooler host with a malformed region",
      db("aws-0-europe.pooler.supabase.com", `postgres.${TEST_REF}`),
    ],
    [
      "a pooler host without a region number",
      db("aws-0-eu-west.pooler.supabase.com", `postgres.${TEST_REF}`),
    ],
    [
      "a pooler host of another cloud",
      db("gcp-0-eu-west-1.pooler.supabase.com", `postgres.${TEST_REF}`),
    ],
    [
      "a pooler host with an extra label",
      db(`${TEST_REF}.aws-0-eu-west-1.pooler.supabase.com`, `postgres.${TEST_REF}`),
    ],
    ["a direct host with a trailing dot", db(`${DIRECT_HOST}.`)],
    ["an encoded user name", db(POOLER, `postgres%2E${TEST_REF}`)],
    ["an encoded direct user name", db(DIRECT_HOST, "%70ostgres")],
    ["an encoded host", db(`db.${TEST_REF}.supabase%2Eco`)],
    [
      "a second @ that hides another host",
      `postgresql://postgres:x@attacker.example@${DIRECT_HOST}:5432/postgres`,
    ],
    ["two hosts", `postgresql://postgres:x@${DIRECT_HOST},attacker.example/postgres`],
    ["no user name on a pooler host", `postgresql://${POOLER}:6543/postgres`],
    [
      "the test ref only in the database name",
      `postgresql://postgres:${DB_PASSWORD}@database.internal/${TEST_REF}`,
    ],
  ])("refuses a database URL with %s", (_label, value) => {
    for (const name of ["SUPABASE_DB_URL", "LOVABLE_DB_MIGRATION_URL"]) {
      expect(refusal({ [name]: value })).toEqual({
        ok: false,
        code: "db_url_ref_unproven",
        variable: name,
      });
    }
  });

  it("refuses a database URL that is not a postgres URL or cannot be read", () => {
    for (const value of [
      `https://${DIRECT_HOST}`,
      `mysql://postgres:x@${DIRECT_HOST}:5432/postgres`,
      `postgresql://postgres:x@${DIRECT_HOST}:5432,attacker.example:5432/postgres`,
      `postgresql://postgres:x@${DIRECT_HOST}:99999/postgres`,
      "not a url",
    ]) {
      expect(refusal({ SUPABASE_DB_URL: value })).toMatchObject({
        ok: false,
        code: "db_url_invalid",
      });
    }
  });

  it.each([
    ["SUPABASE_URL", "url_missing"],
    ["VITE_SUPABASE_URL", "url_missing"],
    ["SUPABASE_PROJECT_ID", "project_id_missing"],
    ["VITE_SUPABASE_PROJECT_ID", "project_id_missing"],
    ["LOVABLE_AUTH_TENANT_ID", "identity_missing"],
    ["LOVABLE_AUTH_CLIENT_ID", "identity_missing"],
    ["VITE_LOVABLE_AUTH_TENANT_ID", "identity_missing"],
    ["VITE_LOVABLE_AUTH_CLIENT_ID", "identity_missing"],
  ])("refuses when the required setting %s is missing", (name, code) => {
    expect(refusal({ [name]: undefined })).toEqual({ ok: false, code, variable: name });
  });

  it("refuses a backend address that is not https or cannot be read", () => {
    expect(refusal({ SUPABASE_URL: `http://${TEST_REF}.supabase.co` })).toMatchObject({
      ok: false,
      code: "url_invalid",
    });
    expect(refusal({ SUPABASE_URL: "not a url" })).toMatchObject({
      ok: false,
      code: "url_invalid",
    });
  });

  it.each(["D2_PRODUCTION_AUTH_TENANT_ID", "D2_PRODUCTION_AUTH_CLIENT_ID"])(
    "refuses when the live identifier %s is not supplied for comparison",
    (name) => {
      expect(refusal({ [name]: undefined })).toEqual({
        ok: false,
        code: "production_identity_missing",
        variable: name,
      });
    },
  );

  it("refuses a sign-in tenant that is the live one, on the server or in the client build", () => {
    expect(
      refusal({ LOVABLE_AUTH_TENANT_ID: LIVE_TENANT, VITE_LOVABLE_AUTH_TENANT_ID: LIVE_TENANT }),
    ).toEqual({ ok: false, code: "tenant_is_production", variable: "LOVABLE_AUTH_TENANT_ID" });
    expect(refusal({ VITE_LOVABLE_AUTH_TENANT_ID: ` ${LIVE_TENANT.toUpperCase()} ` })).toEqual({
      ok: false,
      code: "tenant_is_production",
      variable: "VITE_LOVABLE_AUTH_TENANT_ID",
    });
  });

  it("refuses a sign-in client id that is the live one, on the server or in the client build", () => {
    expect(
      refusal({ LOVABLE_AUTH_CLIENT_ID: LIVE_CLIENT, VITE_LOVABLE_AUTH_CLIENT_ID: LIVE_CLIENT }),
    ).toEqual({ ok: false, code: "client_id_is_production", variable: "LOVABLE_AUTH_CLIENT_ID" });
    expect(refusal({ VITE_LOVABLE_AUTH_CLIENT_ID: LIVE_CLIENT })).toEqual({
      ok: false,
      code: "client_id_is_production",
      variable: "VITE_LOVABLE_AUTH_CLIENT_ID",
    });
  });

  it("refuses a client build whose sign-in identity differs from the server's", () => {
    expect(refusal({ VITE_LOVABLE_AUTH_TENANT_ID: "another-tenant" })).toEqual({
      ok: false,
      code: "client_server_mismatch",
      variable: "VITE_LOVABLE_AUTH_TENANT_ID",
    });
  });

  it("reports server and client build settings under separate scopes, with every refusal", () => {
    const result = runTestBackendPreflight(
      testEnv({
        SUPABASE_URL: `https://${OTHER_REF}.supabase.co`,
        VITE_SUPABASE_URL: PRODUCTION_URL,
        LOVABLE_AUTH_TENANT_ID: LIVE_TENANT,
        SUPABASE_DB_URL: db(`db.${OTHER_REF}.supabase.co`),
        LOVABLE_API_KEY: "ai-key-do-not-print",
      }),
    );
    expect(result.ok).toBe(false);
    expect(result.findings).toEqual(
      expect.arrayContaining([
        { scope: "server", code: "url_not_test_project", variable: "SUPABASE_URL" },
        { scope: "client_build", code: "production_ref_found", variable: "VITE_SUPABASE_URL" },
        { scope: "auth", code: "tenant_is_production", variable: "LOVABLE_AUTH_TENANT_ID" },
        { scope: "database", code: "db_url_not_test_project", variable: "SUPABASE_DB_URL" },
        {
          scope: "client_build",
          code: "client_server_mismatch",
          variable: "VITE_LOVABLE_AUTH_TENANT_ID",
        },
      ]),
    );
    expect(result.notices).toEqual([{ code: "ai_key_present", variable: "LOVABLE_API_KEY" }]);
  });

  it("says in its report that client build settings do not prove a deployed bundle", () => {
    const report = formatTestBackendPreflight(runTestBackendPreflight(testEnv()));
    expect(report).toContain("Test backend preflight: PASS (settings only)");
    expect(report).toContain("[database] ok");
    expect(report).toContain("not an isolation acceptance");
    expect(report).toContain("not the deployed one");
    expect(report).toContain("Exit code: 0 for PASS, 1 for INCOMPLETE and for REFUSED.");
    expect(report).toContain("[client_build] ok");
    expect(report).toContain("not a bundle that is already built or deployed");
    expect(report).toContain("no connection was opened");
  });

  it("never puts a value into a result, an error, a stack or the report", () => {
    const secrets = [
      LIVE_TENANT,
      LIVE_CLIENT,
      TEST_TENANT,
      TEST_CLIENT,
      DB_PASSWORD,
      "do-not-print",
      "sslmode",
      "attacker",
      "203.0.113.9",
      "hostaddr",
      OTHER_REF,
    ];
    const cases: TestBackendEnv[] = [
      {},
      { SUPABASE_URL: `${PRODUCTION_URL}/?key=do-not-print` },
      { SUPABASE_URL: `https://${OTHER_REF}.supabase.co/?key=do-not-print` },
      { SUPABASE_URL: `https://${TEST_REF}.attacker.example/?key=do-not-print` },
      { VITE_SUPABASE_URL: `https://user:${DB_PASSWORD}@${TEST_REF}.supabase.co` },
      { SUPABASE_PROJECT_ID: OTHER_REF },
      { SUPABASE_DB_URL: db(`db.${OTHER_REF}.supabase.co`) },
      { SUPABASE_DB_URL: db(`db.${TEST_REF}.attacker.example`) },
      { SUPABASE_DB_URL: db(`db.${PRODUCTION_PROJECT_REF}.supabase.co`) },
      { LOVABLE_DB_MIGRATION_URL: db(POOLER, `postgres.${OTHER_REF}`) },
      { LOVABLE_DB_MIGRATION_URL: db("database.internal") },
      { SUPABASE_DB_URL: undefined },
      { SUPABASE_DB_URL: db(DIRECT_HOST, "postgres", "5432", "?host=attacker.example") },
      { SUPABASE_DB_URL: db(DIRECT_HOST, "postgres", "5432", "?hostaddr=203.0.113.9") },
      { SUPABASE_DB_URL: db(DIRECT_HOST, "postgres", "5432", "?password=do-not-print") },
      { SUPABASE_DB_URL: db(DIRECT_HOST, "postgres", "5432", "#attacker") },
      { SUPABASE_DB_URL: db(DIRECT_HOST, "postgres", "15432") },
      { LOVABLE_DB_MIGRATION_URL: db(POOLER, `postgres.${TEST_REF}`, "443") },
      { SUPABASE_DB_URL: `postgresql://postgres:x@attacker.example@${DIRECT_HOST}:5432/postgres` },
      { LOVABLE_AUTH_TENANT_ID: LIVE_TENANT },
      { VITE_LOVABLE_AUTH_CLIENT_ID: LIVE_CLIENT },
      { D2_PRODUCTION_AUTH_TENANT_ID: undefined },
      { D2_TEST_PROJECT_REF: undefined, LOVABLE_API_KEY: "ai-key-do-not-print" },
      { D2_TEST_PROJECT_REF: "key=do-not-print" },
    ];
    for (const overrides of cases) {
      const env = testEnv(overrides);
      const result = runTestBackendPreflight(env);
      let thrown = "";
      try {
        assertTestBackendEnv(env);
      } catch (error) {
        thrown = error instanceof Error ? `${error.message}\n${error.stack ?? ""}` : String(error);
      }
      const output = [
        JSON.stringify(result),
        formatTestBackendPreflight(result),
        thrown,
        JSON.stringify(checkTestBackendEnv(env)),
      ].join("\n");
      for (const secret of secrets) expect(output).not.toContain(secret);
      expect(output.toLowerCase()).not.toContain(PRODUCTION_PROJECT_REF);
    }
  });

  describe("PostgreSQL client environment variables (A-04)", () => {
    const PG_VALUE = "pg-value-do-not-print";
    const refusedNames = (overrides: TestBackendEnv) =>
      runTestBackendPreflight(testEnv(overrides))
        .findings.filter((f) => f.code === "pg_client_env_refused")
        .map((f) => f.variable);

    it("passes when none is defined, and an explicitly undefined one is not a setting", () => {
      expect(runTestBackendPreflight(testEnv({ PGHOST: undefined })).status).toBe("pass");
    });

    it.each([
      "PGHOST",
      "PGHOSTADDR",
      "PGPORT",
      "PGUSER",
      "PGPASSWORD",
      "PGDATABASE",
      "PGSERVICE",
      "PGSERVICEFILE",
      "PGPASSFILE",
      "PGOPTIONS",
      "PGSYSCONFDIR",
      "PGTARGETSESSIONATTRS",
      "PGSSLROOTCERT",
      "PGREQUIREAUTH",
      "PGAPPNAME",
      "PGCONNECT_TIMEOUT",
      "PGSOMETHINGNEW",
    ])("refuses %s when it is set", (name) => {
      const env = testEnv({ [name]: PG_VALUE });
      const result = runTestBackendPreflight(env);
      expect(result).toMatchObject({ ok: false, status: "refused" });
      expect(result.findings).toEqual([
        { scope: "database", code: "pg_client_env_refused", variable: name },
      ]);
      expect(checkTestBackendEnv(env)).toEqual({
        ok: false,
        code: "pg_client_env_refused",
        variable: name,
      });
    });

    it("refuses an empty or blank value: defined is enough, nothing is silently ignored", () => {
      for (const value of ["", " ", "\t", "  \n"]) {
        expect(refusedNames({ PGHOST: value })).toEqual(["PGHOST"]);
        expect(refusedNames({ PGSERVICE: value })).toEqual(["PGSERVICE"]);
        expect(refusedNames({ PGSSLMODE: value })).toEqual(["PGSSLMODE"]);
      }
    });

    it("refuses the name in any letter case", () => {
      for (const name of ["pghost", "PgHost", "pgPORT", "Pgservicefile", "pgsslmode"]) {
        expect(refusedNames({ [name]: "require" })).toEqual([name]);
      }
    });

    it("allows only PGSSLMODE, written exactly, with a value that only requires encryption", () => {
      for (const value of ["require", "verify-ca", "verify-full"]) {
        expect(runTestBackendPreflight(testEnv({ PGSSLMODE: value })).status).toBe("pass");
      }
      for (const value of [
        "disable",
        "allow",
        "prefer",
        "REQUIRE",
        "Require",
        " require",
        "require ",
        "require;host=attacker.example",
        "verify_full",
      ]) {
        expect(refusedNames({ PGSSLMODE: value })).toEqual(["PGSSLMODE"]);
      }
    });

    it("reports every one of several variables, in a fixed order, next to other refusals", () => {
      expect(
        refusedNames({
          PGUSER: "a",
          PGHOST: "b",
          PGSSLMODE: "require",
          PGPORT: "",
          pgoptions: "c",
        }),
      ).toEqual(["PGHOST", "PGPORT", "PGUSER", "pgoptions"]);
      const mixed = runTestBackendPreflight(
        testEnv({ PGHOST: DIRECT_HOST, SUPABASE_PROJECT_ID: OTHER_REF }),
      );
      expect(mixed.findings.map((f) => f.code).sort()).toEqual([
        "pg_client_env_refused",
        "project_id_mismatch",
      ]);
    });

    it("refuses even a value that names the test database: it is not proven to be unused", () => {
      expect(refusedNames({ PGHOST: DIRECT_HOST, PGPORT: "5432", PGUSER: "postgres" })).toEqual([
        "PGHOST",
        "PGPORT",
        "PGUSER",
      ]);
    });

    it("turns an otherwise incomplete run into a refusal, and leaves other names alone", () => {
      expect(
        runTestBackendPreflight(testEnv({ SUPABASE_DB_URL: undefined, PGHOST: "x" })).status,
      ).toBe("refused");
      expect(
        runTestBackendPreflight(testEnv({ PAGER: "x", XPGHOST: "x", P: "x", PG: "x", PG_1: "x" }))
          .status,
      ).toBe("pass");
    });

    it("shows the refusal under [database] and never prints the value", () => {
      const env = testEnv({ PGPASSWORD: PG_VALUE, PGHOST: `${PG_VALUE}.example` });
      const result = runTestBackendPreflight(env);
      const report = formatTestBackendPreflight(result);
      expect(report).toContain("Test backend preflight: REFUSED");
      expect(report).toContain("[database] refused");
      expect(report).toContain("  - pg_client_env_refused (PGPASSWORD)");
      let thrown = "";
      try {
        assertTestBackendEnv(env);
      } catch (error) {
        thrown = error instanceof Error ? `${error.message}\n${error.stack ?? ""}` : String(error);
      }
      expect(thrown).toContain("pg_client_env_refused (PGHOST)");
      expect([report, thrown, JSON.stringify(result)].join("\n")).not.toContain("do-not-print");
    });
  });

  it("throws with the code and variable name only", () => {
    expect(() =>
      assertTestBackendEnv(testEnv({ SUPABASE_URL: `${PRODUCTION_URL}/?key=do-not-print` })),
    ).toThrowError("Test backend refused: production_ref_found (SUPABASE_URL)");
    expect(assertTestBackendEnv(testEnv())).toBe(TEST_REF);
  });

  it("is not imported by any app code", () => {
    const root = path.resolve(__dirname, "..");
    const importers: string[] = [];
    const walk = (dir: string) => {
      for (const entry of readdirSync(dir)) {
        const full = path.join(dir, entry);
        if (statSync(full).isDirectory()) {
          if (full !== __dirname) walk(full);
        } else if (/\.(ts|tsx)$/.test(entry) && !full.endsWith("test-backend-guard.ts")) {
          if (readFileSync(full, "utf8").includes("test-backend-guard")) importers.push(full);
        }
      }
    };
    walk(root);
    expect(importers).toEqual([]);
  });

  it("opens no connection: the guard and the preflight command import nothing else", () => {
    const repo = path.resolve(__dirname, "../..");
    const guard = readFileSync(path.join(repo, "src/lib/test-backend-guard.ts"), "utf8");
    const command = readFileSync(path.join(repo, "scripts/test-backend-preflight.ts"), "utf8");
    expect(guard).not.toMatch(/^\s*import\s/m);
    const imports = [...command.matchAll(/from\s+"([^"]+)"/g)].map((m) => m[1]);
    expect(imports).toEqual(["../src/lib/test-backend-guard"]);
    for (const source of [guard, command]) {
      expect(source).not.toMatch(
        /\bfetch\s*\(|require\s*\(|import\s*\(|createClient|\.rpc\s*\(|WebSocket/,
      );
    }
    // Only the command reads the real environment, and only when a person runs it.
    expect(guard).not.toContain("process.env");
    expect(guard).not.toMatch(/\bconsole\./);
    expect(command.match(/process\.env/g)).toHaveLength(1);
    const scripts = JSON.parse(readFileSync(path.join(repo, "package.json"), "utf8"))
      .scripts as Record<string, string>;
    for (const [name, value] of Object.entries(scripts)) {
      if (name !== "test:backend-preflight") expect(value).not.toContain("test-backend-preflight");
    }
  });
});
