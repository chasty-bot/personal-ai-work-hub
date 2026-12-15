import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import {
  PRODUCTION_PROJECT_REF,
  assertTestBackendEnv,
  checkTestBackendEnv,
  type TestBackendEnv,
} from "@/lib/test-backend-guard";

const TEST_REF = "abcdefghij0123456789";
const TEST_URL = `https://${TEST_REF}.supabase.co`;
const PRODUCTION_URL = `https://${PRODUCTION_PROJECT_REF}.supabase.co`;

function testEnv(overrides: TestBackendEnv = {}): TestBackendEnv {
  return {
    D2_TEST_PROJECT_REF: TEST_REF,
    SUPABASE_URL: TEST_URL,
    VITE_SUPABASE_URL: TEST_URL,
    SUPABASE_PROJECT_ID: TEST_REF,
    VITE_SUPABASE_PROJECT_ID: TEST_REF,
    ...overrides,
  };
}

describe("test backend guard", () => {
  it("passes when every backend variable names the stated test project", () => {
    expect(checkTestBackendEnv(testEnv())).toEqual({ ok: true, projectRef: TEST_REF });
  });

  it("refuses when the test project ref is not stated", () => {
    expect(checkTestBackendEnv(testEnv({ D2_TEST_PROJECT_REF: undefined }))).toEqual({
      ok: false,
      code: "test_ref_missing",
      variable: "D2_TEST_PROJECT_REF",
    });
  });

  it("refuses the live project ref as the stated test project", () => {
    const result = checkTestBackendEnv(testEnv({ D2_TEST_PROJECT_REF: PRODUCTION_PROJECT_REF }));
    expect(result).toMatchObject({ ok: false, code: "test_ref_is_production" });
  });

  it("refuses a stated ref that is not a project ref", () => {
    const result = checkTestBackendEnv(testEnv({ D2_TEST_PROJECT_REF: "not-a-ref" }));
    expect(result).toMatchObject({ ok: false, code: "test_ref_malformed" });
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
    expect(checkTestBackendEnv(testEnv({ [name]: value }))).toEqual({
      ok: false,
      code: "production_ref_found",
      variable: name,
    });
  });

  it("refuses when only the browser URL still points at the live backend", () => {
    const result = checkTestBackendEnv(testEnv({ VITE_SUPABASE_URL: PRODUCTION_URL }));
    expect(result).toMatchObject({ ok: false, variable: "VITE_SUPABASE_URL" });
  });

  it("refuses a missing backend URL", () => {
    const result = checkTestBackendEnv(testEnv({ SUPABASE_URL: undefined }));
    expect(result).toEqual({ ok: false, code: "url_missing", variable: "SUPABASE_URL" });
  });

  it("refuses a URL that is not https or cannot be read", () => {
    expect(
      checkTestBackendEnv(testEnv({ SUPABASE_URL: `http://${TEST_REF}.supabase.co` })),
    ).toMatchObject({ ok: false, code: "url_invalid" });
    expect(checkTestBackendEnv(testEnv({ SUPABASE_URL: "not a url" }))).toMatchObject({
      ok: false,
      code: "url_invalid",
    });
  });

  it("refuses a URL of some other project, or one that hides the project ref", () => {
    const other = "zzzzzzzzzz9999999999";
    expect(checkTestBackendEnv(testEnv({ SUPABASE_URL: `https://${other}.supabase.co` }))).toEqual({
      ok: false,
      code: "url_not_test_project",
      variable: "SUPABASE_URL",
    });
    expect(
      checkTestBackendEnv(testEnv({ VITE_SUPABASE_URL: `https://proxy.example.com/${TEST_REF}` })),
    ).toEqual({ ok: false, code: "url_not_test_project", variable: "VITE_SUPABASE_URL" });
  });

  it("refuses a project id that differs from the stated test project", () => {
    const result = checkTestBackendEnv(testEnv({ SUPABASE_PROJECT_ID: "zzzzzzzzzz9999999999" }));
    expect(result).toEqual({
      ok: false,
      code: "project_id_mismatch",
      variable: "SUPABASE_PROJECT_ID",
    });
  });

  it("throws with the code and variable name, never a value", () => {
    const secretLooking = `https://${PRODUCTION_PROJECT_REF}.supabase.co/?key=do-not-print`;
    expect(() => assertTestBackendEnv(testEnv({ SUPABASE_URL: secretLooking }))).toThrowError(
      "Test backend refused: production_ref_found (SUPABASE_URL)",
    );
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
});
