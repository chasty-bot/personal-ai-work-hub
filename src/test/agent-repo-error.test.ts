import { readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import {
  isPostgrestLikeError,
  parsePostgrestError,
  REPO_ERROR_REFUSED,
  REPO_ERROR_RESULT_UNKNOWN,
  REPO_ERROR_TASK_CHANGED,
  REPO_ERROR_UNCLASSIFIED,
  TASK_CHANGED_DB_MESSAGE,
} from "@/lib/agent-repo-error";
import { RepoDatabaseError, RepoNotSentError } from "@/lib/ai-agent-repo";

const pg = (code: string, message: string, extra: Record<string, unknown> = {}) => ({
  code,
  message,
  details: null,
  hint: null,
  ...extra,
});

/** A plain error that is neither a database refusal nor "not sent". */
function expectPlain(result: Error, message: string) {
  expect(result).toBeInstanceOf(Error);
  expect(result).not.toBeInstanceOf(RepoDatabaseError);
  expect(result).not.toBeInstanceOf(RepoNotSentError);
  expect(result.message).toBe(message);
}

describe("parsePostgrestError: P0001", () => {
  it("A01 maps P0001 with the exact task-changed message to 22023", () => {
    const result = parsePostgrestError(pg("P0001", "有任務在整理資料後被修改，請重新分析"));
    expect(result).toBeInstanceOf(RepoDatabaseError);
    expect((result as RepoDatabaseError).sqlstate).toBe("22023");
    expect(result.message).toBe(REPO_ERROR_TASK_CHANGED);
  });

  it("A02 does not map P0001 when the message has surrounding whitespace", () => {
    for (const message of [
      ` ${TASK_CHANGED_DB_MESSAGE}`,
      `${TASK_CHANGED_DB_MESSAGE} `,
      ` ${TASK_CHANGED_DB_MESSAGE} `,
      `${TASK_CHANGED_DB_MESSAGE}\n`,
      `\t${TASK_CHANGED_DB_MESSAGE}`,
      `\u3000${TASK_CHANGED_DB_MESSAGE}`,
    ]) {
      expectPlain(parsePostgrestError(pg("P0001", message)), REPO_ERROR_UNCLASSIFIED);
    }
  });

  it("A03 does not map P0001 when the message has extra text around it", () => {
    for (const message of [
      `錯誤：${TASK_CHANGED_DB_MESSAGE}`,
      `${TASK_CHANGED_DB_MESSAGE}（細節）`,
      `${TASK_CHANGED_DB_MESSAGE}。`,
      `ERROR: ${TASK_CHANGED_DB_MESSAGE}`,
      TASK_CHANGED_DB_MESSAGE.slice(0, -1),
      TASK_CHANGED_DB_MESSAGE.replace("，", ","),
    ]) {
      expectPlain(parsePostgrestError(pg("P0001", message)), REPO_ERROR_UNCLASSIFIED);
    }
  });

  it("A04 does not map P0001 with any other message", () => {
    for (const message of [
      "這筆執行紀錄已經結束，不會重複寫入",
      "這筆執行紀錄已經結束，不可再次結案",
      "找不到這筆執行紀錄",
      "",
    ]) {
      expectPlain(parsePostgrestError(pg("P0001", message)), REPO_ERROR_UNCLASSIFIED);
    }
  });

  it("A05 needs the SQLSTATE to be exactly P0001 for the task-changed message", () => {
    for (const code of ["p0001", "P0002", "P0001 ", "", "XX000"]) {
      expectPlain(parsePostgrestError(pg(code, TASK_CHANGED_DB_MESSAGE)), REPO_ERROR_UNCLASSIFIED);
    }
  });

  it("A06 keeps the task-changed text identical to the database procedure", () => {
    const sql = readFileSync(
      path.resolve(process.cwd(), "drizzle/migrations/0007_fix_start_agent_run_unnest.sql"),
      "utf8",
    );
    expect(sql).toContain(`raise exception '${TASK_CHANGED_DB_MESSAGE}';`);
  });
});

describe("parsePostgrestError: 42501 and 22023", () => {
  it("A07 maps 42501 to a database refusal", () => {
    const result = parsePostgrestError(pg("42501", "沒有執行 AI 分析的權限"));
    expect(result).toBeInstanceOf(RepoDatabaseError);
    expect((result as RepoDatabaseError).sqlstate).toBe("42501");
    expect(result.message).toBe(REPO_ERROR_REFUSED);
  });

  it("A08 maps 22023 to a database refusal", () => {
    const result = parsePostgrestError(pg("22023", "任務對照格式錯誤"));
    expect(result).toBeInstanceOf(RepoDatabaseError);
    expect((result as RepoDatabaseError).sqlstate).toBe("22023");
    expect(result.message).toBe(REPO_ERROR_REFUSED);
  });

  it("A09 leaves every other SQLSTATE and API code unclassified", () => {
    for (const code of [
      "23505",
      "40001",
      "57014",
      "08006",
      "XX000",
      "PGRST301",
      "PGRST202",
      "42501 ",
      " 22023",
    ]) {
      expectPlain(parsePostgrestError(pg(code, "anything")), REPO_ERROR_UNCLASSIFIED);
    }
  });
});

describe("parsePostgrestError: not a database answer", () => {
  it("A10 treats a network timeout as result unknown, never as not sent", () => {
    const timeout = new Error("The operation timed out");
    timeout.name = "TimeoutError";
    expectPlain(parsePostgrestError(timeout), REPO_ERROR_RESULT_UNKNOWN);
    expectPlain(parsePostgrestError(new TypeError("fetch failed")), REPO_ERROR_RESULT_UNKNOWN);
  });

  it("A11 treats an aborted call as result unknown, never as not sent", () => {
    expectPlain(
      parsePostgrestError(new DOMException("This operation was aborted", "AbortError")),
      REPO_ERROR_RESULT_UNKNOWN,
    );
    const abort = new Error("aborted");
    abort.name = "AbortError";
    expectPlain(parsePostgrestError(abort), REPO_ERROR_RESULT_UNKNOWN);
  });

  it("A12 treats unexpected thrown values as result unknown", () => {
    for (const value of [null, undefined, "boom", 42, true, Symbol("x"), [], {}, () => undefined]) {
      expectPlain(parsePostgrestError(value), REPO_ERROR_RESULT_UNKNOWN);
    }
  });

  it("A13 treats objects that do not have the database answer shape as result unknown", () => {
    for (const value of [
      { code: 42501, message: "x" },
      { code: "42501" },
      { message: TASK_CHANGED_DB_MESSAGE },
      { code: "P0001", message: null },
      { code: null, message: TASK_CHANGED_DB_MESSAGE },
      { sqlstate: "42501", message: "x" },
      { error: { code: "42501", message: "x" } },
    ]) {
      expect(isPostgrestLikeError(value)).toBe(false);
      expectPlain(parsePostgrestError(value), REPO_ERROR_RESULT_UNKNOWN);
    }
  });

  it("A14 never decides from an HTTP status", () => {
    for (const status of [400, 401, 403, 404, 409, 500, 502, 504]) {
      expectPlain(parsePostgrestError({ status, statusText: "x" }), REPO_ERROR_RESULT_UNKNOWN);
      expectPlain(parsePostgrestError({ status, message: "x" }), REPO_ERROR_RESULT_UNKNOWN);
    }
    // The same SQLSTATE gives the same result whatever status came with it.
    for (const status of [200, 403, 500]) {
      const denied = parsePostgrestError(pg("42501", "x", { status }));
      expect((denied as RepoDatabaseError).sqlstate).toBe("42501");
      expectPlain(parsePostgrestError(pg("P0001", "x", { status })), REPO_ERROR_UNCLASSIFIED);
    }
  });

  it("A15 treats a transport failure reported in the answer shape as unclassified", () => {
    expectPlain(parsePostgrestError(pg("", "TypeError: Failed to fetch")), REPO_ERROR_UNCLASSIFIED);
    const reset = Object.assign(new Error("socket hang up"), { code: "ECONNRESET" });
    expectPlain(parsePostgrestError(reset), REPO_ERROR_UNCLASSIFIED);
  });

  it("A16 survives an object whose fields throw when read", () => {
    const hostile = Object.defineProperty({}, "code", {
      get() {
        throw new Error("no");
      },
    });
    expectPlain(parsePostgrestError(hostile), REPO_ERROR_RESULT_UNKNOWN);
  });
});

describe("parsePostgrestError: what the result carries", () => {
  const secret = "王小明 a@example.com 3f2b8c1e-1111-4222-8333-444455556666";
  const inputs: unknown[] = [
    pg("42501", secret),
    pg("22023", secret),
    pg("P0001", secret),
    pg("XX000", secret, { details: secret, hint: secret }),
    new Error(secret),
    secret,
    { reason: secret },
  ];

  it("A17 never copies the original message into the result", () => {
    const allowed = [
      REPO_ERROR_TASK_CHANGED,
      REPO_ERROR_REFUSED,
      REPO_ERROR_UNCLASSIFIED,
      REPO_ERROR_RESULT_UNKNOWN,
    ];
    for (const input of inputs) {
      const result = parsePostgrestError(input);
      expect(allowed).toContain(result.message);
      expect(
        JSON.stringify({ ...result, message: result.message, name: result.name }),
      ).not.toContain("王小明");
      expect(String(result)).not.toContain("example.com");
      expect((result as { cause?: unknown }).cause).toBeUndefined();
    }
  });

  it("A18 never returns RepoNotSentError for any input", () => {
    const all = [
      ...inputs,
      null,
      undefined,
      new TypeError("fetch failed"),
      pg("P0001", TASK_CHANGED_DB_MESSAGE),
    ];
    for (const input of all) {
      expect(parsePostgrestError(input)).not.toBeInstanceOf(RepoNotSentError);
    }
  });

  it("A19 returns a new error each time and leaves the input untouched", () => {
    const input = pg("42501", "x");
    const copy = { ...input };
    const first = parsePostgrestError(input);
    expect(parsePostgrestError(input)).not.toBe(first);
    expect(input).toEqual(copy);
    const thrown = new Error("x");
    expect(parsePostgrestError(thrown)).not.toBe(thrown);
  });
});
