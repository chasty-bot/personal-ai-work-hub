// Stage E4-3-C2. Everything here runs against an in-memory stand-in for the database client.
// It proves how the clean-up adapter builds its call and reads the answer. It does NOT prove the
// real procedure, database permissions, transactions, row locks, the database API or sign-in
// session checking: the procedure does not exist in any database these tests can reach.
import { describe, expect, it } from "vitest";

import {
  CLEANUP_DEFAULT_STALE_MINUTES,
  CLEANUP_MAX_BATCH,
  REPO_ERROR_INVALID_STALE_MINUTES,
  type StaleAgentRunCleanupParams,
} from "@/lib/admin-agent-cleanup-repo";
import {
  REPO_ERROR_REFUSED,
  REPO_ERROR_RESULT_UNKNOWN,
  REPO_ERROR_UNCLASSIFIED,
} from "@/lib/agent-repo-error";
import { RepoDatabaseError, RepoNotSentError } from "@/lib/ai-agent-repo";
import { SupabaseAdminAgentRunRepository } from "@/lib/supabase-admin-agent-repo.server";
import {
  CLEANUP_RPC_NAME,
  SupabaseStaleAgentRunCleanupRepository,
} from "@/lib/supabase-admin-agent-cleanup-repo.server";
import adapterSource from "@/lib/supabase-admin-agent-cleanup-repo.server.ts?raw";
import {
  REPO_ERROR_INVALID_ID,
  SupabaseAgentRunRepository,
  type AgentRepoDbAnswer,
  type AgentRepoDbClient,
} from "@/lib/supabase-agent-repo.server";

const ADMIN = "11111111-1111-4111-8111-111111111111";
const RUN = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const RUN_2 = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
/** A valid id that is not version 4: any version is accepted. */
const RUN_V1 = "c232ab00-9414-11ec-b3c8-9e6bdeced846";
const NIL = "00000000-0000-0000-0000-000000000000";

/** Text a database answer might carry that must never appear in what the adapter throws. */
const SENSITIVE = "林雅婷 a.lin@example.com 99999999-9999-4999-8999-999999999999";

/** In-memory database client: records every call. The adapter must never read a table. */
class FakeDb implements AgentRepoDbClient {
  rpcCalls: { fn: string; args: Record<string, unknown> }[] = [];
  tableReads = 0;
  onRpc: (fn: string, args: Record<string, unknown>) => unknown = () => ({
    data: null,
    error: null,
  });

  rpc(fn: string, args: Record<string, unknown>): PromiseLike<AgentRepoDbAnswer> {
    this.rpcCalls.push({ fn, args });
    return Promise.resolve().then(() => this.onRpc(fn, args) as AgentRepoDbAnswer);
  }

  from(): never {
    this.tableReads += 1;
    throw new Error("the clean-up adapter must not read tables");
  }
}

const pg = (code: string, message = SENSITIVE) => ({
  code,
  message,
  details: SENSITIVE,
  hint: SENSITIVE,
});
const gives = (data: unknown) => () => ({ data, error: null });
const refuses = (code: string) => () => ({ data: null, error: pg(code) });
const throws = (error: unknown) => () => {
  throw error;
};
const cleaned = (ids: unknown[], count: unknown = ids.length) => ({
  ok: true,
  cleaned_count: count,
  cleaned_run_ids: ids,
});
const idNumber = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
const manyIds = (n: number) => Array.from({ length: n }, (_, i) => idNumber(i + 1));

function setup() {
  const db = new FakeDb();
  return { db, cleanup: new SupabaseStaleAgentRunCleanupRepository(db) };
}

/** For values the type does not allow, as a careless or hostile caller could pass them. */
const unchecked = (params: Record<string, unknown>) =>
  params as unknown as StaleAgentRunCleanupParams;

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
  expect(error.message).not.toContain("cleaned_");
  expect((error as { cause?: unknown }).cause).toBeUndefined();
}
function expectRefused(error: Error, sqlstate: string) {
  expect(error).toBeInstanceOf(RepoDatabaseError);
  expect((error as RepoDatabaseError).sqlstate).toBe(sqlstate);
  expect(error.message).toBe(REPO_ERROR_REFUSED);
  expectSafe(error);
}
function expectPlain(error: Error, message: string) {
  expect(error).toBeInstanceOf(Error);
  expect(error).not.toBeInstanceOf(RepoDatabaseError);
  expect(error).not.toBeInstanceOf(RepoNotSentError);
  expect(error.message).toBe(message);
  expectSafe(error);
}
function expectNotSent(error: Error, message: string) {
  expect(error).toBeInstanceOf(RepoNotSentError);
  expect(error.message).toBe(message);
  expectSafe(error);
}
const only = <T>(items: T[]): T => {
  expect(items).toHaveLength(1);
  return items[0] as T;
};

describe("cleanStaleDeactivatedAgentRuns: the call and its answer", () => {
  it("D01 maps the three parameters and returns the count and the ids", async () => {
    const { db, cleanup } = setup();
    db.onRpc = gives(cleaned([RUN, RUN_2]));
    const result = await cleanup.cleanStaleDeactivatedAgentRuns({
      adminAuthUserId: ADMIN,
      targetRunId: null,
      staleMinutes: 30,
    });
    expect(result).toEqual({ cleanedCount: 2, cleanedRunIds: [RUN, RUN_2] });
    expect(CLEANUP_RPC_NAME).toBe("clean_stale_deactivated_agent_runs");
    expect(only(db.rpcCalls)).toEqual({
      fn: "clean_stale_deactivated_agent_runs",
      args: { _auth_user_id: ADMIN, _target_run_id: null, _stale_minutes: 30 },
    });
    expect(db.tableReads).toBe(0);
  });

  it("D02 sends the default 5 minutes and an explicit null target when both are left out", async () => {
    const { db, cleanup } = setup();
    db.onRpc = gives(cleaned([]));
    await cleanup.cleanStaleDeactivatedAgentRuns({ adminAuthUserId: ADMIN });
    await cleanup.cleanStaleDeactivatedAgentRuns(
      unchecked({ adminAuthUserId: ADMIN, targetRunId: undefined, staleMinutes: undefined }),
    );
    expect(CLEANUP_DEFAULT_STALE_MINUTES).toBe(5);
    expect(db.rpcCalls).toHaveLength(2);
    for (const call of db.rpcCalls) {
      expect(Object.keys(call.args).sort()).toEqual([
        "_auth_user_id",
        "_stale_minutes",
        "_target_run_id",
      ]);
      expect(call.args).toEqual({ _auth_user_id: ADMIN, _target_run_id: null, _stale_minutes: 5 });
    }
  });

  it("D03 returns zero and an empty list without an error", async () => {
    const { db, cleanup } = setup();
    db.onRpc = gives(cleaned([]));
    expect(await cleanup.cleanStaleDeactivatedAgentRuns({ adminAuthUserId: ADMIN })).toEqual({
      cleanedCount: 0,
      cleanedRunIds: [],
    });
    expect(db.rpcCalls).toHaveLength(1);
  });

  it("D04 cleans one named run, comparing the id without regard to letter case", async () => {
    const { db, cleanup } = setup();
    db.onRpc = gives(cleaned([RUN]));
    expect(
      await cleanup.cleanStaleDeactivatedAgentRuns({ adminAuthUserId: ADMIN, targetRunId: RUN }),
    ).toEqual({ cleanedCount: 1, cleanedRunIds: [RUN] });
    expect(only(db.rpcCalls).args).toEqual({
      _auth_user_id: ADMIN,
      _target_run_id: RUN,
      _stale_minutes: 5,
    });
    expect(
      await cleanup.cleanStaleDeactivatedAgentRuns({
        adminAuthUserId: ADMIN,
        targetRunId: RUN.toUpperCase(),
      }),
    ).toEqual({ cleanedCount: 1, cleanedRunIds: [RUN] });
  });

  it("D05 gives the same answer for a named run that was not cleaned as for no candidates", async () => {
    const { db, cleanup } = setup();
    db.onRpc = gives(cleaned([]));
    const batch = await cleanup.cleanStaleDeactivatedAgentRuns({ adminAuthUserId: ADMIN });
    const named = await cleanup.cleanStaleDeactivatedAgentRuns({
      adminAuthUserId: ADMIN,
      targetRunId: RUN,
    });
    expect(named).toEqual(batch);
    expect(Object.keys(named).sort()).toEqual(["cleanedCount", "cleanedRunIds"]);
  });
});

describe("cleanStaleDeactivatedAgentRuns: values refused before any call", () => {
  it("D06 accepts the two ends of the range, 5 and 1440", async () => {
    const { db, cleanup } = setup();
    db.onRpc = gives(cleaned([]));
    await cleanup.cleanStaleDeactivatedAgentRuns({ adminAuthUserId: ADMIN, staleMinutes: 5 });
    await cleanup.cleanStaleDeactivatedAgentRuns({ adminAuthUserId: ADMIN, staleMinutes: 1440 });
    expect(db.rpcCalls.map((c) => c.args["_stale_minutes"])).toEqual([5, 1440]);
  });

  const badMinutes: unknown[] = [
    4,
    1441,
    0,
    -5,
    5.5,
    Number.NaN,
    Number.POSITIVE_INFINITY,
    Number.NEGATIVE_INFINITY,
    "5",
    "30",
    null,
    true,
    [5],
    { minutes: 5 },
    5n,
  ];

  it("D07 refuses minutes outside 5..1440 or not a whole number, sending nothing", async () => {
    for (const staleMinutes of badMinutes) {
      const { db, cleanup } = setup();
      db.onRpc = gives(cleaned([]));
      const error = await caught(
        cleanup.cleanStaleDeactivatedAgentRuns(unchecked({ adminAuthUserId: ADMIN, staleMinutes })),
      );
      expectNotSent(error, REPO_ERROR_INVALID_STALE_MINUTES);
      expect(db.rpcCalls).toHaveLength(0);
    }
  });

  it("D08 never adjusts a refused value into the range", async () => {
    const { db, cleanup } = setup();
    db.onRpc = gives(cleaned([]));
    for (const staleMinutes of badMinutes) {
      await caught(
        cleanup.cleanStaleDeactivatedAgentRuns(unchecked({ adminAuthUserId: ADMIN, staleMinutes })),
      );
    }
    // Not one call left the adapter, so no call carried 5, 1440 or any other corrected value.
    expect(db.rpcCalls).toEqual([]);
  });

  const notIds: unknown[] = [
    "",
    " ",
    "not-an-id",
    `${RUN} `,
    ` ${RUN}`,
    `${RUN}\n`,
    RUN.replace(/-/g, ""),
    `{${RUN}}`,
    42,
    true,
    {},
    [RUN],
  ];

  it("D09 sends nothing when the identity is missing or malformed", async () => {
    for (const adminAuthUserId of [...notIds, null, undefined]) {
      const { db, cleanup } = setup();
      const error = await caught(
        cleanup.cleanStaleDeactivatedAgentRuns(unchecked({ adminAuthUserId })),
      );
      expectNotSent(error, REPO_ERROR_INVALID_ID);
      expect(db.rpcCalls).toHaveLength(0);
    }
  });

  it("D10 sends nothing when a named run is not an id", async () => {
    for (const targetRunId of notIds) {
      const { db, cleanup } = setup();
      const error = await caught(
        cleanup.cleanStaleDeactivatedAgentRuns(unchecked({ adminAuthUserId: ADMIN, targetRunId })),
      );
      expectNotSent(error, REPO_ERROR_INVALID_ID);
      expect(db.rpcCalls).toHaveLength(0);
    }
  });

  it("D11 accepts ids of any version, in the identity, the target and the answer", async () => {
    for (const id of [RUN_V1, NIL, RUN_V1.toUpperCase()]) {
      const { db, cleanup } = setup();
      db.onRpc = gives(cleaned([id]));
      expect(
        await cleanup.cleanStaleDeactivatedAgentRuns({ adminAuthUserId: id, targetRunId: id }),
      ).toEqual({ cleanedCount: 1, cleanedRunIds: [id] });
      expect(only(db.rpcCalls).args).toEqual({
        _auth_user_id: id,
        _target_run_id: id,
        _stale_minutes: 5,
      });
    }
  });
});

describe("cleanStaleDeactivatedAgentRuns: failed calls", () => {
  it("D12 maps 42501 to a database refusal with a fixed message", async () => {
    const { db, cleanup } = setup();
    db.onRpc = refuses("42501");
    expectRefused(
      await caught(cleanup.cleanStaleDeactivatedAgentRuns({ adminAuthUserId: ADMIN })),
      "42501",
    );
    expect(db.rpcCalls).toHaveLength(1);
  });

  it("D13 maps 22023 to a database refusal with a fixed message", async () => {
    const { db, cleanup } = setup();
    db.onRpc = refuses("22023");
    expectRefused(
      await caught(cleanup.cleanStaleDeactivatedAgentRuns({ adminAuthUserId: ADMIN })),
      "22023",
    );
    expect(db.rpcCalls).toHaveLength(1);
  });

  it("D14 treats every other database error as neither a refusal nor 'not sent'", async () => {
    for (const code of ["40P01", "40001", "55P03", "57014", "XX000", "P0001", "PGRST202"]) {
      const { db, cleanup } = setup();
      db.onRpc = refuses(code);
      expectPlain(
        await caught(cleanup.cleanStaleDeactivatedAgentRuns({ adminAuthUserId: ADMIN })),
        REPO_ERROR_UNCLASSIFIED,
      );
      expect(db.rpcCalls).toHaveLength(1);
    }
  });

  it("D15 treats a thrown timeout, abort or dropped connection as result not known", async () => {
    const thrown: unknown[] = [
      new Error(`timeout ${SENSITIVE}`),
      Object.assign(new Error(`aborted ${SENSITIVE}`), { name: "AbortError" }),
      new TypeError(`fetch failed ${SENSITIVE}`),
      SENSITIVE,
      { status: 504, body: SENSITIVE },
      null,
      undefined,
    ];
    for (const error of thrown) {
      const { db, cleanup } = setup();
      db.onRpc = throws(error);
      expectPlain(
        await caught(cleanup.cleanStaleDeactivatedAgentRuns({ adminAuthUserId: ADMIN })),
        REPO_ERROR_RESULT_UNKNOWN,
      );
      expect(db.rpcCalls).toHaveLength(1);
    }
  });

  it("D16 never reports the client's network error object (empty code) as 'not sent'", async () => {
    // The shape the installed database client answers with when the request itself failed.
    const networkErrors = [
      {
        message: `TypeError: fetch failed ${SENSITIVE}`,
        details: SENSITIVE,
        hint: "",
        code: "",
      },
      {
        message: `AbortError: This operation was aborted ${SENSITIVE}`,
        details: SENSITIVE,
        hint: "Request was aborted (timeout or manual cancellation)",
        code: "",
      },
    ];
    for (const error of networkErrors) {
      const { db, cleanup } = setup();
      db.onRpc = () => ({ data: null, error, status: 0, statusText: "" });
      const result = await caught(
        cleanup.cleanStaleDeactivatedAgentRuns({ adminAuthUserId: ADMIN }),
      );
      // Known limit of the existing error parser: the label is "unclassified", not "result not
      // known". Either way it is a plain error, so a caller cannot take it for "nothing happened".
      expectPlain(result, REPO_ERROR_UNCLASSIFIED);
      expect(db.rpcCalls).toHaveLength(1);
    }
    // The same limit for a thrown network error that carries a text code of its own.
    const { db, cleanup } = setup();
    db.onRpc = throws(Object.assign(new Error(SENSITIVE), { code: "ECONNRESET" }));
    expectPlain(
      await caught(cleanup.cleanStaleDeactivatedAgentRuns({ adminAuthUserId: ADMIN })),
      REPO_ERROR_UNCLASSIFIED,
    );
    expect(db.rpcCalls).toHaveLength(1);
  });
});

describe("cleanStaleDeactivatedAgentRuns: answers that cannot be trusted", () => {
  async function expectUnreadable(answer: () => unknown, targetRunId: string | null = null) {
    const { db, cleanup } = setup();
    db.onRpc = answer;
    expectPlain(
      await caught(cleanup.cleanStaleDeactivatedAgentRuns({ adminAuthUserId: ADMIN, targetRunId })),
      REPO_ERROR_RESULT_UNKNOWN,
    );
    expect(db.rpcCalls).toHaveLength(1);
  }

  it("D17 reports result not known for an answer of the wrong shape", async () => {
    const odd: (() => unknown)[] = [
      gives(null),
      gives(undefined),
      gives("ok"),
      gives(true),
      gives(0),
      gives([]),
      gives([cleaned([])]),
      gives({}),
      gives({ ok: true }),
      gives({ ok: false, cleaned_count: 0, cleaned_run_ids: [] }),
      gives({ ok: "true", cleaned_count: 0, cleaned_run_ids: [] }),
      gives({ ok: 1, cleaned_count: 0, cleaned_run_ids: [] }),
      gives({ ok: false, code: "not_allowed", message: SENSITIVE }),
      gives({ ok: true, cleaned_run_ids: [] }),
      gives({ ok: true, cleaned_count: 0 }),
      gives(cleaned([], "0")),
      gives(cleaned([], -1)),
      gives(cleaned([], 0.5)),
      gives(cleaned([], Number.NaN)),
      gives(cleaned([], null)),
      gives({ ok: true, cleaned_count: 0, cleaned_run_ids: null }),
      gives({ ok: true, cleaned_count: 0, cleaned_run_ids: "" }),
      gives({ ok: true, cleaned_count: 1, cleaned_run_ids: RUN }),
      gives({ ok: true, cleaned_count: 1, cleaned_run_ids: { 0: RUN, length: 1 } }),
      () => undefined,
      () => null,
      () => "text",
      () => [],
    ];
    for (const answer of odd) await expectUnreadable(answer);
  });

  it("D18 reports result not known for bad ids, a wrong count, repeats or more than 50", async () => {
    expect(CLEANUP_MAX_BATCH).toBe(50);
    const odd: (() => unknown)[] = [
      gives(cleaned(["not-an-id"])),
      gives(cleaned([RUN, SENSITIVE])),
      gives(cleaned([`${RUN} `])),
      gives(cleaned([42])),
      gives(cleaned([null])),
      gives(cleaned([{ id: RUN }])),
      gives(cleaned([[RUN]])),
      gives(cleaned([RUN], 0)),
      gives(cleaned([RUN], 2)),
      gives(cleaned([], 1)),
      gives(cleaned([RUN, RUN])),
      gives(cleaned([RUN, RUN.toUpperCase()])),
      gives(cleaned(manyIds(51))),
      gives(cleaned(manyIds(51), 50)),
    ];
    for (const answer of odd) await expectUnreadable(answer);

    // Exactly 50 different ids is the largest answer that is accepted.
    const { db, cleanup } = setup();
    const fifty = manyIds(50);
    db.onRpc = gives(cleaned(fifty));
    expect(await cleanup.cleanStaleDeactivatedAgentRuns({ adminAuthUserId: ADMIN })).toEqual({
      cleanedCount: 50,
      cleanedRunIds: fifty,
    });
  });

  it("D19 reports result not known when a named run brings back another run or two", async () => {
    await expectUnreadable(gives(cleaned([RUN_2])), RUN);
    await expectUnreadable(gives(cleaned([RUN, RUN_2])), RUN);
    await expectUnreadable(gives(cleaned([RUN_2, RUN])), RUN);
  });
});

describe("cleanStaleDeactivatedAgentRuns: no retry, no leak, no entry point", () => {
  it("D20 never repeats a call, whatever went wrong", async () => {
    const failures: (() => unknown)[] = [
      refuses("42501"),
      refuses("22023"),
      refuses("40P01"),
      refuses("40001"),
      refuses("55P03"),
      refuses("57014"),
      throws(new Error("timeout")),
      throws(Object.assign(new Error("aborted"), { name: "AbortError" })),
      () => ({ data: null, error: { message: "TypeError: fetch failed", code: "" } }),
      gives(null),
      gives(cleaned([RUN], 3)),
    ];
    for (const failure of failures) {
      const { db, cleanup } = setup();
      // The second answer would be a success: a retry would turn the failure into a result.
      let answered = 0;
      db.onRpc = () => {
        answered += 1;
        return answered === 1 ? failure() : gives(cleaned([]))();
      };
      await caught(cleanup.cleanStaleDeactivatedAgentRuns({ adminAuthUserId: ADMIN }));
      expect(db.rpcCalls).toHaveLength(1);
      expect(answered).toBe(1);
    }
  });

  it("D21 keeps the database's text, personal data and the answer out of every error", async () => {
    const failures: (() => unknown)[] = [
      refuses("42501"),
      refuses("22023"),
      refuses("40P01"),
      refuses("XX000"),
      throws(new Error(SENSITIVE)),
      throws(SENSITIVE),
      () => ({ data: null, error: { message: SENSITIVE, details: SENSITIVE, code: "" } }),
      gives({ ok: false, message: SENSITIVE }),
      gives(cleaned([SENSITIVE])),
      gives({ ok: true, cleaned_count: 1, cleaned_run_ids: [RUN], note: SENSITIVE, extra: [1] }),
      gives(SENSITIVE),
    ];
    const allowed = [REPO_ERROR_REFUSED, REPO_ERROR_UNCLASSIFIED, REPO_ERROR_RESULT_UNKNOWN];
    for (const failure of failures) {
      const { db, cleanup } = setup();
      db.onRpc = failure;
      let error: Error | null = null;
      let result: unknown = null;
      try {
        result = await cleanup.cleanStaleDeactivatedAgentRuns({ adminAuthUserId: ADMIN });
      } catch (thrown) {
        error = thrown as Error;
      }
      if (error) {
        expect(allowed).toContain(error.message);
        expectSafe(error);
        expect(String(error.stack)).not.toContain("林雅婷");
        expect(JSON.stringify(Object.entries(error))).not.toContain("example.com");
      } else {
        // An answer with extra fields is accepted, and only the two known fields are passed on.
        expect(result).toEqual({ cleanedCount: 1, cleanedRunIds: [RUN] });
        expect(JSON.stringify(result)).not.toContain("林雅婷");
      }
    }
    // A refused input is not echoed either.
    const { cleanup } = setup();
    const refused = await caught(
      cleanup.cleanStaleDeactivatedAgentRuns(unchecked({ adminAuthUserId: SENSITIVE })),
    );
    expectNotSent(refused, REPO_ERROR_INVALID_ID);
  });

  it("D22 stays apart from the other repositories and adds no entry point", async () => {
    const { db, cleanup } = setup();
    const analysis = new SupabaseAgentRunRepository(db);
    const admin = new SupabaseAdminAgentRunRepository(db);
    expect("cleanStaleDeactivatedAgentRuns" in analysis).toBe(false);
    expect("cleanStaleDeactivatedAgentRuns" in admin).toBe(false);
    for (const name of [
      "startAgentRun",
      "completeAgentRun",
      "failAgentRun",
      "getAgentRun",
      "resolveUnknownAgentRun",
    ]) {
      expect(name in cleanup).toBe(false);
    }

    // The identity is whatever trusted server code passes: the adapter has no request to read.
    expect(adapterSource).not.toMatch(
      /createServerFn|createFileRoute|getRequest|inputValidator|console\.|fetch\(|ai-gateway/,
    );
    expect(adapterSource).not.toMatch(/import\(|createClient|client\.server|process\.env/);
    expect(adapterSource).not.toMatch(/\bcause\b|\.details|\.hint|setTimeout|retry/i);
    expect([...adapterSource.matchAll(/from "([^"]+)"/g)].map((m) => m[1]).sort()).toEqual([
      "./admin-agent-cleanup-repo",
      "./agent-repo-error",
      "./ai-agent-repo",
      "./supabase-agent-repo.server",
    ]);
    // Every pattern in the adapter is free of the `g` and `y` flags.
    const patterns = [...adapterSource.matchAll(/=\s*\/\^.*\$\/([a-z]*);/g)].map((m) => m[1]);
    expect(patterns).toEqual(["i"]);
    // One call site only.
    expect(adapterSource.match(/callAgentRpc\(/g)).toHaveLength(1);
  });
});
