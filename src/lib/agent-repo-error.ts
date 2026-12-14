// Stage E4-3-A: turns what a database call threw or returned as `error` into the error classes
// the analysis workflow understands. Pure: no database client, no network, no logging.
// The original message is read only to compare it; it is never copied into the returned error.
import { RepoDatabaseError } from "./ai-agent-repo";

/**
 * The one exception in `start_agent_run` raised without an SQLSTATE of its own, so PostgreSQL
 * reports it as P0001. Must stay identical, character for character, to the text in the migration.
 */
export const TASK_CHANGED_DB_MESSAGE = "有任務在整理資料後被修改，請重新分析";

/** Fixed, safe messages of the errors returned here. */
export const REPO_ERROR_TASK_CHANGED = "task_modified_concurrently";
export const REPO_ERROR_REFUSED = "database_refused";
export const REPO_ERROR_UNCLASSIFIED = "database_error_unclassified";
export const REPO_ERROR_RESULT_UNKNOWN = "call_result_unknown";

const SQLSTATE_RAISE = "P0001";
const SQLSTATE_DENIED = "42501";
const SQLSTATE_INVALID = "22023";

interface PostgrestLikeError {
  code: string;
  message: string;
}

/** True only for the shape the database API answers with: a text `code` and a text `message`. */
export function isPostgrestLikeError(error: unknown): error is PostgrestLikeError {
  if (typeof error !== "object" || error === null) return false;
  try {
    const record = error as Record<string, unknown>;
    return typeof record["code"] === "string" && typeof record["message"] === "string";
  } catch {
    return false;
  }
}

/**
 * - P0001 whose message is exactly `TASK_CHANGED_DB_MESSAGE` → `RepoDatabaseError("22023")`;
 * - 42501 and 22023 → `RepoDatabaseError` with that SQLSTATE;
 * - every other answer from the database, any other P0001 included → a plain `Error`;
 * - anything that is not a database answer (timeout, abort, dropped connection, a thrown text or
 *   object) → a plain `Error`: the call may have run.
 * Never returns `RepoNotSentError`, and never looks at an HTTP status.
 */
export function parsePostgrestError(error: unknown): Error {
  if (!isPostgrestLikeError(error)) return new Error(REPO_ERROR_RESULT_UNKNOWN);

  const { code, message } = error;
  // Exact comparison of the untouched message: no trimming, no partial match.
  if (code === SQLSTATE_RAISE && message === TASK_CHANGED_DB_MESSAGE) {
    return new RepoDatabaseError(SQLSTATE_INVALID, REPO_ERROR_TASK_CHANGED);
  }
  if (code === SQLSTATE_DENIED || code === SQLSTATE_INVALID) {
    return new RepoDatabaseError(code, REPO_ERROR_REFUSED);
  }
  return new Error(REPO_ERROR_UNCLASSIFIED);
}
