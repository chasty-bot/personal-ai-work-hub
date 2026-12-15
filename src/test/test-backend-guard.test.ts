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

function testEnv(overrides: TestBackendEnv = {}): TestBackendEnv {
  return {
    D2_TEST_PROJECT_REF: TEST_REF,
    D2_PRODUCTION_AUTH_TENANT_ID: LIVE_TENANT,
    D2_PRODUCTION_AUTH_CLIENT_ID: LIVE_CLIENT,
    SUPABASE_URL: TEST_URL,
    SUPABASE_PROJECT_ID: TEST_REF,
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
    expect(result).toMatchObject({ ok: true, projectRef: TEST_REF, findings: [], notices: [] });
    expect(result.databaseUrlsAbsent).toEqual(["SUPABASE_DB_URL", "LOVABLE_DB_MIGRATION_URL"]);
  });

  it("passes with database URLs that name only the test project", () => {
    const result = runTestBackendPreflight(
      testEnv({
        SUPABASE_DB_URL: `postgresql://postgres:${DB_PASSWORD}@db.${TEST_REF}.supabase.co:5432/postgres`,
        LOVABLE_DB_MIGRATION_URL: `postgres://postgres.${TEST_REF}:${DB_PASSWORD}@aws-0-eu-west-1.pooler.supabase.com:6543/postgres`,
      }),
    );
    expect(result).toMatchObject({ ok: true, findings: [], databaseUrlsAbsent: [] });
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
    expect(refusal({ VITE_SUPABASE_URL: `https://proxy.example.com/${TEST_REF}` })).toEqual({
      ok: false,
      code: "url_not_test_project",
      variable: "VITE_SUPABASE_URL",
    });
    expect(refusal({ SUPABASE_PROJECT_ID: OTHER_REF })).toEqual({
      ok: false,
      code: "project_id_mismatch",
      variable: "SUPABASE_PROJECT_ID",
    });
  });

  it("refuses a database URL unless it names the test project exactly", () => {
    const db = (host: string, user = "postgres") =>
      `postgresql://${user}:${DB_PASSWORD}@${host}:5432/postgres`;
    // Some other project: "not the live one" is not enough.
    expect(refusal({ SUPABASE_DB_URL: db(`db.${OTHER_REF}.supabase.co`) })).toEqual({
      ok: false,
      code: "db_url_not_test_project",
      variable: "SUPABASE_DB_URL",
    });
    // The test project in the host but another project in the user name.
    expect(
      refusal({ SUPABASE_DB_URL: db(`db.${TEST_REF}.supabase.co`, `postgres.${OTHER_REF}`) }),
    ).toMatchObject({ ok: false, code: "db_url_not_test_project" });
    // No project ref to be found: cannot be proven, so refused.
    expect(refusal({ LOVABLE_DB_MIGRATION_URL: db("database.internal") })).toEqual({
      ok: false,
      code: "db_url_ref_unproven",
      variable: "LOVABLE_DB_MIGRATION_URL",
    });
    expect(refusal({ SUPABASE_DB_URL: `https://${TEST_REF}.supabase.co` })).toMatchObject({
      ok: false,
      code: "db_url_invalid",
    });
    expect(refusal({ SUPABASE_DB_URL: "not a url" })).toMatchObject({
      ok: false,
      code: "db_url_invalid",
    });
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
        SUPABASE_DB_URL: `postgresql://postgres:${DB_PASSWORD}@db.${OTHER_REF}.supabase.co/postgres`,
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
    expect(report).toContain("Test backend preflight: PASS");
    expect(report).toContain("[client_build] ok");
    expect(report).toContain("not a bundle that is already built or deployed");
    expect(report).toContain("no connection was opened");
  });

  it("never puts a value into a result, an error or the report", () => {
    const secrets = [
      LIVE_TENANT,
      LIVE_CLIENT,
      TEST_TENANT,
      TEST_CLIENT,
      DB_PASSWORD,
      "key=do-not-print",
      "ai-key-do-not-print",
      OTHER_REF,
    ];
    const cases: TestBackendEnv[] = [
      {},
      { SUPABASE_URL: `${PRODUCTION_URL}/?key=do-not-print` },
      { SUPABASE_URL: `https://${OTHER_REF}.supabase.co/?key=do-not-print` },
      { SUPABASE_PROJECT_ID: OTHER_REF },
      {
        SUPABASE_DB_URL: `postgresql://postgres:${DB_PASSWORD}@db.${OTHER_REF}.supabase.co/postgres`,
      },
      {
        LOVABLE_DB_MIGRATION_URL: `postgresql://postgres:${DB_PASSWORD}@database.internal/postgres`,
      },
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
        JSON.stringify({ ...result, projectRef: null }),
        formatTestBackendPreflight(result),
        thrown.split("\n")[0],
        JSON.stringify(checkTestBackendEnv(env)).replace(TEST_REF, ""),
      ].join("\n");
      for (const secret of secrets) expect(output).not.toContain(secret);
      expect(output.toLowerCase()).not.toContain(PRODUCTION_PROJECT_REF);
    }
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
    expect(command.match(/process\.env/g)).toHaveLength(1);
    const scripts = JSON.parse(readFileSync(path.join(repo, "package.json"), "utf8"))
      .scripts as Record<string, string>;
    for (const [name, value] of Object.entries(scripts)) {
      if (name !== "test:backend-preflight") expect(value).not.toContain("test-backend-preflight");
    }
  });
});
