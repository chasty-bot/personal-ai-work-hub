// Test-only guard for the isolated test backend (D2-2-A). No app code imports this file: it is
// called only by the launcher of a test run, before anything connects to a backend. It reads the
// environment it is given and never prints a value; a refusal names the variable only.

/** The live backend. A test run must never reach it. */
export const PRODUCTION_PROJECT_REF = "yhscqlflqsshieosknbq";

/** The variable in which the tester states the project ref of the test backend. */
export const TEST_PROJECT_REF_VARIABLE = "D2_TEST_PROJECT_REF";

const REF_PATTERN = /^[a-z0-9]{20}$/;
const URL_VARIABLES = ["SUPABASE_URL", "VITE_SUPABASE_URL"] as const;
const ID_VARIABLES = ["SUPABASE_PROJECT_ID", "VITE_SUPABASE_PROJECT_ID"] as const;
/** Every variable that can name a backend. The live ref in any of them refuses the run. */
const SCANNED_VARIABLES = [
  TEST_PROJECT_REF_VARIABLE,
  ...URL_VARIABLES,
  ...ID_VARIABLES,
  "SUPABASE_DB_URL",
  "LOVABLE_DB_MIGRATION_URL",
] as const;

export type TestBackendRefusal =
  | "test_ref_missing"
  | "test_ref_malformed"
  | "test_ref_is_production"
  | "production_ref_found"
  | "url_missing"
  | "url_invalid"
  | "url_not_test_project"
  | "project_id_mismatch";

export type TestBackendCheck =
  { ok: true; projectRef: string } | { ok: false; code: TestBackendRefusal; variable: string };

export type TestBackendEnv = Readonly<Record<string, string | undefined>>;

function refuse(code: TestBackendRefusal, variable: string): TestBackendCheck {
  return { ok: false, code, variable };
}

/**
 * Passes only when every backend variable points at the stated test project. Anything it cannot
 * prove is refused: a URL whose host does not start with the test ref counts as a refusal.
 */
export function checkTestBackendEnv(env: TestBackendEnv): TestBackendCheck {
  const stated = env[TEST_PROJECT_REF_VARIABLE]?.trim();
  if (!stated) return refuse("test_ref_missing", TEST_PROJECT_REF_VARIABLE);
  if (stated === PRODUCTION_PROJECT_REF) {
    return refuse("test_ref_is_production", TEST_PROJECT_REF_VARIABLE);
  }
  if (!REF_PATTERN.test(stated)) return refuse("test_ref_malformed", TEST_PROJECT_REF_VARIABLE);

  for (const name of SCANNED_VARIABLES) {
    if (env[name]?.toLowerCase().includes(PRODUCTION_PROJECT_REF)) {
      return refuse("production_ref_found", name);
    }
  }

  for (const name of URL_VARIABLES) {
    const value = env[name]?.trim();
    if (!value) return refuse("url_missing", name);
    let url: URL;
    try {
      url = new URL(value);
    } catch {
      return refuse("url_invalid", name);
    }
    if (url.protocol !== "https:") return refuse("url_invalid", name);
    if (url.hostname.split(".")[0] !== stated) return refuse("url_not_test_project", name);
  }

  for (const name of ID_VARIABLES) {
    const value = env[name]?.trim();
    if (value && value !== stated) return refuse("project_id_mismatch", name);
  }

  return { ok: true, projectRef: stated };
}

/** Throws with the refusal code and the variable name, never a value. */
export function assertTestBackendEnv(env: TestBackendEnv): string {
  const result = checkTestBackendEnv(env);
  if (!result.ok) {
    throw new Error(`Test backend refused: ${result.code} (${result.variable})`);
  }
  return result.projectRef;
}
