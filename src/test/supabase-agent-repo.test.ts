// Stage E4-3-B. Everything here runs against an in-memory stand-in for the database client.
// It proves how the adapters build their calls and read the answers. It does NOT prove real
// database permissions, row-level security, transactions or row locks, and it does NOT prove
// sign-in session checking: those belong to later stages.
import { describe, expect, it } from "vitest";

import {
  REPO_ERROR_REFUSED,
  REPO_ERROR_RESULT_UNKNOWN,
  REPO_ERROR_TASK_CHANGED,
  REPO_ERROR_UNCLASSIFIED,
  TASK_CHANGED_DB_MESSAGE,
} from "@/lib/agent-repo-error";
import type { AdminAgentRunRepository } from "@/lib/admin-agent-repo";
import { RepoDatabaseError, RepoNotSentError, type AgentRunRepository } from "@/lib/ai-agent-repo";
import type { AnalysisSnapshot } from "@/lib/ai-snapshot";
import { SupabaseAdminAgentRunRepository } from "@/lib/supabase-admin-agent-repo.server";
import {
  AGENT_RUN_COLUMNS,
  REPO_ERROR_INVALID_ID,
  SupabaseAgentRunRepository,
  type AgentRepoDbAnswer,
  type AgentRepoDbClient,
  type AgentRepoDbQuery,
} from "@/lib/supabase-agent-repo.server";

const USER = "11111111-1111-4111-8111-111111111111";
const OTHER_USER = "22222222-2222-4222-8222-222222222222";
const INTERNAL = "77777777-7777-4777-8777-777777777777";
const OTHER_INTERNAL = "88888888-8888-4888-8888-888888888888";
const COMPANY = "33333333-3333-4333-8333-333333333333";
const TASK = "44444444-4444-4444-8444-444444444444";
const RUN = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

/** Text a database answer might carry that must never appear in what the adapters throw. */
const SENSITIVE = "林雅婷 a.lin@example.com 99999999-9999-4999-8999-999999999999";

type Row = Record<string, unknown>;

/** In-memory database client: records every call, filters rows by the `eq` calls it received. */
class FakeDb implements AgentRepoDbClient {
  rpcCalls: { fn: string; args: Record<string, unknown> }[] = [];
  queries: { table: string; columns: string; filters: [string, unknown][] }[] = [];
  tables: Record<string, Row[]> = { users: [], agent_runs: [] };
  onRpc: (fn: string, args: Record<string, unknown>) => unknown = () => ({
    data: null,
    error: null,
  });
  onQuery: Record<string, () => unknown> = {};

  rpc(fn: string, args: Record<string, unknown>): PromiseLike<AgentRepoDbAnswer> {
    this.rpcCalls.push({ fn, args });
    return Promise.resolve().then(() => this.onRpc(fn, args) as AgentRepoDbAnswer);
  }

  from(table: string) {
    return {
      select: (columns: string): AgentRepoDbQuery => {
        const entry = { table, columns, filters: [] as [string, unknown][] };
        this.queries.push(entry);
        const query: AgentRepoDbQuery = {
          eq: (column, value) => {
            entry.filters.push([column, value]);
            return query;
          },
          maybeSingle: () =>
            Promise.resolve().then(() => {
              const override = this.onQuery[table];
              if (override) return override() as AgentRepoDbAnswer;
              const rows = (this.tables[table] ?? []).filter((row) =>
                entry.filters.every(([column, value]) => row[column] === value),
              );
              if (rows.length > 1) {
                return { data: null, error: { code: "PGRST116", message: "multiple rows" } };
              }
              const row = rows[0];
              if (!row) return { data: null, error: null };
              const picked: Row = {};
              for (const column of columns.split(",").map((c) => c.trim())) {
                picked[column] = row[column];
              }
              return { data: picked, error: null };
            }),
        };
        return query;
      },
    };
  }

  queriesOn(table: string) {
    return this.queries.filter((q) => q.table === table);
  }
}

const pg = (code: string, message: string) => ({ code, message, details: null, hint: null });
const gives = (data: unknown) => () => ({ data, error: null });
const refuses =
  (code: string, message = SENSITIVE) =>
  () => ({
    data: null,
    error: pg(code, message),
  });
const throws = (error: unknown) => () => {
  throw error;
};
const abortError = () => Object.assign(new Error(`aborted ${SENSITIVE}`), { name: "AbortError" });

async function caught(promise: Promise<unknown>): Promise<Error> {
  try {
    await promise;
  } catch (error) {
    return error as Error;
  }
  throw new Error("expected the call to be rejected");
}

function expectSafe(error: Error) {
  expect(error.message).not.toContain("林雅婷");
  expect(error.message).not.toContain("example.com");
  expect(error.message).not.toContain("9999");
  expect((error as { cause?: unknown }).cause).toBeUndefined();
}
function expectRefused(error: Error, sqlstate: string, message = REPO_ERROR_REFUSED) {
  expect(error).toBeInstanceOf(RepoDatabaseError);
  expect((error as RepoDatabaseError).sqlstate).toBe(sqlstate);
  expect(error.message).toBe(message);
  expectSafe(error);
}
function expectPlain(error: Error, message: string) {
  expect(error).toBeInstanceOf(Error);
  expect(error).not.toBeInstanceOf(RepoDatabaseError);
  expect(error).not.toBeInstanceOf(RepoNotSentError);
  expect(error.message).toBe(message);
  expectSafe(error);
}

const snapshot = {
  generatedOn: "2026-12-11",
  doneIncludedIfChangedWithinDays: 14,
  tasks: [],
} as unknown as AnalysisSnapshot;

const startParams = (): Parameters<AgentRunRepository["startAgentRun"]>[0] => ({
  authUserId: USER,
  companyIds: [COMPANY],
  model: "test-model",
  promptVersion: "v-test",
  inputSnapshot: snapshot,
  taskMappings: [
    { task_code: "T01", task_id: TASK, task_updated_at: "2026-12-10T02:00:00.123456+00:00" },
  ],
});
const completeParams = (): Parameters<AgentRunRepository["completeAgentRun"]>[0] => ({
  runId: RUN,
  authUserId: USER,
  rawResponse: '{"summary":"s","suggestions":[]}',
  summary: "有一項高優先任務接近期限。",
  inputTokens: 120,
  outputTokens: null,
  requestId: null,
  suggestions: [
    { task_code: "T01", type: "priority", reason: "期限接近。", change: { priority: "medium" } },
  ],
});
const failParams = (): Parameters<AgentRunRepository["failAgentRun"]>[0] => ({
  runId: RUN,
  authUserId: USER,
  status: "failed",
  errorCode: "sensitive_data",
  errorMessage: "AI 回傳內容包含敏感資訊，已取消並記錄",
  rawResponse: null,
  inputTokens: 120,
  outputTokens: 45,
  requestId: "req_http_1",
});
const resolveParams = (): Parameters<AdminAgentRunRepository["resolveUnknownAgentRun"]>[0] => ({
  runId: RUN,
  adminAuthUserId: USER,
  resolutionStatus: "no_charge_confirmed",
  resolutionReason: "已向供應商確認本次未產生費用。",
});

const runRow = (over: Row = {}): Row => ({
  id: RUN,
  created_by: INTERNAL,
  status: "success",
  error_code: null,
  error_message: null,
  finished_at: "2026-12-11T03:00:00.000000+00:00",
  suggestions_created: 2,
  suggestions_discarded: 1,
  discard_reasons: { task_changed: 1 },
  raw_response: `raw ${SENSITIVE}`,
  input_snapshot: { secret: SENSITIVE },
  summary: `summary ${SENSITIVE}`,
  ...over,
});

function setup() {
  const db = new FakeDb();
  db.tables["users"] = [
    { id: INTERNAL, auth_user_id: USER, active: true },
    { id: OTHER_INTERNAL, auth_user_id: OTHER_USER, active: true },
  ];
  return {
    db,
    repo: new SupabaseAgentRunRepository(db),
    admin: new SupabaseAdminAgentRunRepository(db),
  };
}
const only = <T>(items: T[]): T => {
  expect(items).toHaveLength(1);
  return items[0] as T;
};

describe("SupabaseAgentRunRepository.startAgentRun", () => {
  it("B01 maps the parameters and returns the new run id", async () => {
    const { db, repo } = setup();
    db.onRpc = gives({ ok: true, run_id: RUN });
    expect(await repo.startAgentRun(startParams())).toEqual({ ok: true, runId: RUN });
    expect(only(db.rpcCalls)).toEqual({
      fn: "start_agent_run",
      args: {
        _auth_user_id: USER,
        _company_ids: [COMPANY],
        _model: "test-model",
        _prompt_version: "v-test",
        _input_snapshot: snapshot,
        _task_mappings: [
          { task_code: "T01", task_id: TASK, task_updated_at: "2026-12-10T02:00:00.123456+00:00" },
        ],
      },
    });
  });

  it("B02 returns a blocking state as a result, without throwing", async () => {
    for (const code of ["timeout_marked_unknown", "already_running", "unresolved_unknown"]) {
      const { db, repo } = setup();
      db.onRpc = gives({ ok: false, code, message: "請稍後再試" });
      expect(await repo.startAgentRun(startParams())).toEqual({
        ok: false,
        code,
        message: "請稍後再試",
      });
    }
  });

  it("B03 maps P0001 with the exact task-changed message to 22023, and no other P0001", async () => {
    const { db, repo } = setup();
    db.onRpc = refuses("P0001", TASK_CHANGED_DB_MESSAGE);
    expectRefused(
      await caught(repo.startAgentRun(startParams())),
      "22023",
      REPO_ERROR_TASK_CHANGED,
    );

    db.onRpc = refuses("P0001", `${TASK_CHANGED_DB_MESSAGE} `);
    expectPlain(await caught(repo.startAgentRun(startParams())), REPO_ERROR_UNCLASSIFIED);
    db.onRpc = throws(pg("P0001", TASK_CHANGED_DB_MESSAGE));
    expectRefused(
      await caught(repo.startAgentRun(startParams())),
      "22023",
      REPO_ERROR_TASK_CHANGED,
    );
  });

  it("B04 maps 42501 to a database refusal with a fixed message", async () => {
    const { db, repo } = setup();
    db.onRpc = refuses("42501");
    expectRefused(await caught(repo.startAgentRun(startParams())), "42501");
  });

  it("B05 treats a timeout, an abort and a dropped connection as result not known", async () => {
    const { db, repo } = setup();
    db.onRpc = throws(new Error(`timeout ${SENSITIVE}`));
    expectPlain(await caught(repo.startAgentRun(startParams())), REPO_ERROR_RESULT_UNKNOWN);
    db.onRpc = throws(abortError());
    expectPlain(await caught(repo.startAgentRun(startParams())), REPO_ERROR_RESULT_UNKNOWN);
    // How the database client itself reports a failed request: an `error` with an empty code.
    db.onRpc = () => ({
      data: null,
      error: { code: "", message: `TypeError: fetch failed ${SENSITIVE}`, details: "", hint: "" },
    });
    expectPlain(await caught(repo.startAgentRun(startParams())), REPO_ERROR_UNCLASSIFIED);
    expect(db.rpcCalls).toHaveLength(3); // one call each, nothing repeated
  });
});

describe("SupabaseAgentRunRepository.completeAgentRun", () => {
  it("B06 maps the parameters and returns the counts in the workflow's form", async () => {
    const { db, repo } = setup();
    db.onRpc = gives({
      ok: true,
      suggestions_created: 2,
      suggestions_discarded: 1,
      discard_reasons: { task_changed: 1 },
    });
    const params = completeParams();
    expect(await repo.completeAgentRun(params)).toEqual({
      ok: true,
      suggestionsCreated: 2,
      suggestionsDiscarded: 1,
      discardReasons: { task_changed: 1 },
    });
    expect(only(db.rpcCalls)).toEqual({
      fn: "complete_agent_run",
      args: {
        _run_id: RUN,
        _auth_user_id: USER,
        _raw_response: params.rawResponse,
        _summary: params.summary,
        _input_tokens: 120,
        _output_tokens: null, // an unknown count stays null, never 0
        _request_id: null,
        _suggestions: params.suggestions,
      },
    });
  });

  it("B07 maps 22023 to a database refusal", async () => {
    const { db, repo } = setup();
    db.onRpc = refuses("22023");
    expectRefused(await caught(repo.completeAgentRun(completeParams())), "22023");
  });

  it("B08 maps 42501 to a database refusal", async () => {
    const { db, repo } = setup();
    db.onRpc = refuses("42501");
    expectRefused(await caught(repo.completeAgentRun(completeParams())), "42501");
  });

  it("B09 treats a dropped connection as result not known, with a fixed message", async () => {
    const { db, repo } = setup();
    db.onRpc = throws(new Error(`socket hang up ${SENSITIVE}`));
    expectPlain(await caught(repo.completeAgentRun(completeParams())), REPO_ERROR_RESULT_UNKNOWN);
    db.onRpc = refuses("40001");
    expectPlain(await caught(repo.completeAgentRun(completeParams())), REPO_ERROR_UNCLASSIFIED);
    expect(db.rpcCalls).toHaveLength(2);
  });
});

describe("SupabaseAgentRunRepository.failAgentRun", () => {
  it("B10 maps the parameters and returns true when the database confirmed", async () => {
    const { db, repo } = setup();
    db.onRpc = gives(true);
    expect(await repo.failAgentRun(failParams())).toBe(true);
    expect(only(db.rpcCalls)).toEqual({
      fn: "fail_agent_run",
      args: {
        _run_id: RUN,
        _auth_user_id: USER,
        _status: "failed",
        _error_code: "sensitive_data",
        _error_message: "AI 回傳內容包含敏感資訊，已取消並記錄",
        _raw_response: null,
        _input_tokens: 120,
        _output_tokens: 45,
        _request_id: "req_http_1",
      },
    });
  });

  it("B11 returns false, not an error, when the database answered false", async () => {
    const { db, repo } = setup();
    db.onRpc = gives(false);
    expect(await repo.failAgentRun(failParams())).toBe(false);
    expect(db.rpcCalls).toHaveLength(1);
  });

  it("B12 maps 42501, 22023 and a dropped connection", async () => {
    const { db, repo } = setup();
    db.onRpc = refuses("42501");
    expectRefused(await caught(repo.failAgentRun(failParams())), "42501");
    db.onRpc = refuses("22023");
    expectRefused(await caught(repo.failAgentRun(failParams())), "22023");
    db.onRpc = throws(new Error(`ECONNRESET ${SENSITIVE}`));
    expectPlain(await caught(repo.failAgentRun(failParams())), REPO_ERROR_RESULT_UNKNOWN);
    expect(db.rpcCalls).toHaveLength(3);
  });
});

describe("SupabaseAgentRunRepository.getAgentRun", () => {
  it("B13 returns the person's own successful run with its counts", async () => {
    const { db, repo } = setup();
    db.tables["agent_runs"] = [runRow()];
    expect(await repo.getAgentRun({ runId: RUN, authUserId: USER })).toEqual({
      id: RUN,
      status: "success",
      stats: {
        suggestionsCreated: 2,
        suggestionsDiscarded: 1,
        discardReasons: { task_changed: 1 },
      },
      finishedAt: "2026-12-11T03:00:00.000000+00:00",
    });
    db.tables["agent_runs"] = [runRow({ status: "running", finished_at: null })];
    expect(await repo.getAgentRun({ runId: RUN, authUserId: USER })).toEqual({
      id: RUN,
      status: "running",
    });
    expect(db.rpcCalls).toHaveLength(0);
  });

  it("B14 returns a failed or unknown run with its error fields", async () => {
    const { db, repo } = setup();
    for (const status of ["failed", "unknown"]) {
      db.tables["agent_runs"] = [
        runRow({ status, error_code: "ai_timeout", error_message: "AI 沒有在時限內回應" }),
      ];
      expect(await repo.getAgentRun({ runId: RUN, authUserId: USER })).toEqual({
        id: RUN,
        status,
        errorCode: "ai_timeout",
        errorMessage: "AI 沒有在時限內回應",
        finishedAt: "2026-12-11T03:00:00.000000+00:00",
      });
    }
  });

  it("B15 returns null when there is no such run, but never for a failed read", async () => {
    const { db, repo } = setup();
    expect(await repo.getAgentRun({ runId: RUN, authUserId: USER })).toBeNull();

    db.onQuery["agent_runs"] = refuses("42501");
    expectRefused(await caught(repo.getAgentRun({ runId: RUN, authUserId: USER })), "42501");
    db.onQuery["agent_runs"] = throws(new Error(`fetch failed ${SENSITIVE}`));
    expectPlain(
      await caught(repo.getAgentRun({ runId: RUN, authUserId: USER })),
      REPO_ERROR_RESULT_UNKNOWN,
    );
    db.onQuery["agent_runs"] = gives({ ...runRow(), status: "archived" });
    expectPlain(
      await caught(repo.getAgentRun({ runId: RUN, authUserId: USER })),
      REPO_ERROR_UNCLASSIFIED,
    );
    db.onQuery["agent_runs"] = gives({ ...runRow(), suggestions_created: "2" });
    expectPlain(
      await caught(repo.getAgentRun({ runId: RUN, authUserId: USER })),
      REPO_ERROR_UNCLASSIFIED,
    );
    db.onQuery["agent_runs"] = gives({ ...runRow(), id: TASK }); // a different run than asked for
    expectPlain(
      await caught(repo.getAgentRun({ runId: RUN, authUserId: USER })),
      REPO_ERROR_UNCLASSIFIED,
    );
  });

  it("B16 returns null for a run another person started", async () => {
    const { db, repo } = setup();
    db.tables["agent_runs"] = [runRow({ created_by: OTHER_INTERNAL })];
    expect(await repo.getAgentRun({ runId: RUN, authUserId: USER })).toBeNull();
    // The same run is found for the person who did start it.
    expect(await repo.getAgentRun({ runId: RUN, authUserId: OTHER_USER })).toMatchObject({
      id: RUN,
      status: "success",
    });
  });

  it("B17 asks only for the allowed columns", async () => {
    const { db, repo } = setup();
    db.tables["agent_runs"] = [runRow()];
    const record = await repo.getAgentRun({ runId: RUN, authUserId: USER });
    expect(AGENT_RUN_COLUMNS).toBe(
      "id, status, error_code, error_message, finished_at, suggestions_created, suggestions_discarded, discard_reasons",
    );
    expect(only(db.queriesOn("agent_runs")).columns).toBe(AGENT_RUN_COLUMNS);
    expect(only(db.queriesOn("users")).columns).toBe("id");
    for (const q of db.queries) {
      expect(q.columns).not.toMatch(/raw_response|input_snapshot|summary|\*/);
    }
    expect(JSON.stringify(record)).not.toContain("林雅婷");
    expect(JSON.stringify(record)).not.toContain("example.com");
  });
});

describe("SupabaseAdminAgentRunRepository.resolveUnknownAgentRun", () => {
  it("B18 maps the parameters and returns true", async () => {
    const { db, admin } = setup();
    db.onRpc = gives(true);
    expect(await admin.resolveUnknownAgentRun(resolveParams())).toBe(true);
    expect(only(db.rpcCalls)).toEqual({
      fn: "resolve_unknown_agent_run",
      args: {
        _run_id: RUN,
        _auth_user_id: USER,
        _resolution_status: "no_charge_confirmed",
        _resolution_reason: "已向供應商確認本次未產生費用。",
      },
    });
  });

  it("B19 maps 42501 and 22023 to database refusals", async () => {
    const { db, admin } = setup();
    db.onRpc = refuses("42501");
    expectRefused(await caught(admin.resolveUnknownAgentRun(resolveParams())), "42501");
    db.onRpc = refuses("22023");
    expectRefused(await caught(admin.resolveUnknownAgentRun(resolveParams())), "22023");
    db.onRpc = throws(new Error(`timeout ${SENSITIVE}`));
    expectPlain(
      await caught(admin.resolveUnknownAgentRun(resolveParams())),
      REPO_ERROR_RESULT_UNKNOWN,
    );
  });
});

describe("answers that cannot be read", () => {
  it("B20 reports result not known instead of crashing or guessing", async () => {
    const odd: (() => unknown)[] = [
      gives(null),
      gives(undefined),
      gives("ok"),
      gives([]),
      gives({ ok: true }),
      gives({ ok: true, run_id: "not-an-id" }),
      gives({ ok: false, code: "something_else", message: "x" }),
      gives({ ok: "true", run_id: RUN }),
      () => undefined,
      () => null,
      () => "text",
    ];
    for (const answer of odd) {
      const { db, repo, admin } = setup();
      db.onRpc = answer;
      expectPlain(await caught(repo.startAgentRun(startParams())), REPO_ERROR_RESULT_UNKNOWN);
      expectPlain(await caught(repo.completeAgentRun(completeParams())), REPO_ERROR_RESULT_UNKNOWN);
      expectPlain(await caught(repo.failAgentRun(failParams())), REPO_ERROR_RESULT_UNKNOWN);
      expectPlain(
        await caught(admin.resolveUnknownAgentRun(resolveParams())),
        REPO_ERROR_RESULT_UNKNOWN,
      );
      expect(db.rpcCalls).toHaveLength(4);
    }
    const { db, repo } = setup();
    for (const counts of [
      { suggestions_created: -1, suggestions_discarded: 0, discard_reasons: {} },
      { suggestions_created: 1.5, suggestions_discarded: 0, discard_reasons: {} },
      { suggestions_created: 1, suggestions_discarded: 0, discard_reasons: null },
      { suggestions_created: 1, suggestions_discarded: 0, discard_reasons: { a: "1" } },
    ]) {
      db.onRpc = gives({ ok: true, ...counts });
      expectPlain(await caught(repo.completeAgentRun(completeParams())), REPO_ERROR_RESULT_UNKNOWN);
    }
  });
});

describe("identity and ownership boundaries of the adapters", () => {
  it("B21 keeps the admin action out of the analysis repository", async () => {
    const { db, repo, admin } = setup();
    expect("resolveUnknownAgentRun" in repo).toBe(false);
    // @ts-expect-error the analysis repository has no admin method
    expect(repo.resolveUnknownAgentRun).toBeUndefined();
    for (const name of ["startAgentRun", "completeAgentRun", "failAgentRun", "getAgentRun"]) {
      expect(name in admin).toBe(false);
    }
    // A person who is not an admin: the database refuses, and the adapter passes that on.
    db.onRpc = refuses("42501");
    expectRefused(
      await caught(
        admin.resolveUnknownAgentRun({ ...resolveParams(), adminAuthUserId: OTHER_USER }),
      ),
      "42501",
    );
    expect(only(db.rpcCalls).args["_auth_user_id"]).toBe(OTHER_USER);
  });

  // Not a session check: the adapters cannot see a session. This only proves that a missing or
  // malformed id never reaches the database. Session checking is tested with the entry point.
  it("B22 sends nothing when the identity or run id is missing or malformed", async () => {
    const bad: unknown[] = [
      "",
      " ",
      "not-a-uuid",
      `${USER} `,
      ` ${USER}`,
      null,
      undefined,
      123,
      {},
    ];
    for (const value of bad) {
      const id = value as string;
      const { db, repo, admin } = setup();
      db.onRpc = gives(true);
      db.tables["agent_runs"] = [runRow()];
      const attempts = [
        repo.startAgentRun({ ...startParams(), authUserId: id }),
        repo.completeAgentRun({ ...completeParams(), authUserId: id }),
        repo.completeAgentRun({ ...completeParams(), runId: id }),
        repo.failAgentRun({ ...failParams(), authUserId: id }),
        repo.failAgentRun({ ...failParams(), runId: id }),
        repo.getAgentRun({ runId: RUN, authUserId: id }),
        repo.getAgentRun({ runId: id, authUserId: USER }),
        admin.resolveUnknownAgentRun({ ...resolveParams(), adminAuthUserId: id }),
        admin.resolveUnknownAgentRun({ ...resolveParams(), runId: id }),
      ];
      for (const attempt of attempts) {
        const error = await caught(attempt);
        expect(error).toBeInstanceOf(RepoNotSentError);
        expect(error.message).toBe(REPO_ERROR_INVALID_ID);
      }
      expect(db.rpcCalls).toHaveLength(0);
      expect(db.queries).toHaveLength(0);
    }
  });

  it("B23 never looks at runs when there is no active member for the sign-in", async () => {
    const { db, repo } = setup();
    db.tables["agent_runs"] = [runRow()];

    db.tables["users"] = [];
    expect(await repo.getAgentRun({ runId: RUN, authUserId: USER })).toBeNull();
    db.tables["users"] = [{ id: INTERNAL, auth_user_id: USER, active: false }];
    expect(await repo.getAgentRun({ runId: RUN, authUserId: USER })).toBeNull();
    expect(db.queriesOn("users")).toHaveLength(2);
    expect(db.queriesOn("agent_runs")).toHaveLength(0);

    // A failed lookup of the member is an error, not "no member", and also stops there.
    db.onQuery["users"] = refuses("42501");
    expectRefused(await caught(repo.getAgentRun({ runId: RUN, authUserId: USER })), "42501");
    db.onQuery["users"] = throws(new Error(`timeout ${SENSITIVE}`));
    expectPlain(
      await caught(repo.getAgentRun({ runId: RUN, authUserId: USER })),
      REPO_ERROR_RESULT_UNKNOWN,
    );
    db.onQuery["users"] = gives({ id: 42 });
    expectPlain(
      await caught(repo.getAgentRun({ runId: RUN, authUserId: USER })),
      REPO_ERROR_UNCLASSIFIED,
    );
    expect(db.queriesOn("agent_runs")).toHaveLength(0);
    expect(db.rpcCalls).toHaveLength(0);
  });

  it("B24 limits the run query to this run and this person", async () => {
    const { db, repo } = setup();
    db.tables["agent_runs"] = [runRow()];
    await repo.getAgentRun({ runId: RUN, authUserId: USER });
    expect(only(db.queriesOn("users")).filters).toEqual([
      ["auth_user_id", USER],
      ["active", true],
    ]);
    expect(only(db.queriesOn("agent_runs")).filters).toEqual([
      ["id", RUN],
      ["created_by", INTERNAL],
    ]);
  });

  it("B25 turns the admin refusal into a safe error without the database's own text", async () => {
    const { db, admin } = setup();
    db.onRpc = refuses("42501", "只有管理者可以處理結果不明的分析");
    const error = await caught(admin.resolveUnknownAgentRun(resolveParams()));
    expectRefused(error, "42501");
    expect(error.message).not.toContain("管理者");
    expect(Object.keys(error)).not.toContain("details");
    expect(db.rpcCalls).toHaveLength(1); // not retried
  });
});
