// Stage E4-2: the order of one analysis run — context → start → one AI call → validate →
// complete or close. Everything it touches is injected, so this file never imports the database
// client or the AI service, and it has no entry point a browser can call.
//
// Rules that must not be loosened:
// - the caller's id comes from the verified session only;
// - nothing is ever retried: not the start, not the AI call, not the closing calls;
// - a run is "failed" only on proof (the AI call never began, or an answer came back and was
//   refused); every other AI problem is "unknown", because it may have been charged;
// - when a closing call's result is not known, the run is reported as unconfirmed and left as it
//   is. It is never closed a second time and never overwritten.
import {
  ANALYSIS_PROMPT_VERSION,
  validateAnalysisResponse,
  type AnalysisFailureCode,
  type AnalysisFlag,
} from "./ai-analysis";
import {
  InvalidSessionError,
  UnauthorizedError,
  type AnalysisContext,
  type AnalysisContextProvider,
} from "./ai-agent-context";
import {
  RepoDatabaseError,
  RepoNotSentError,
  START_BLOCK_CODES,
  type AgentRunRepository,
  type AgentRunStats,
  type StartBlockCode,
} from "./ai-agent-repo";
import {
  AiRunnerError,
  type AiRunner,
  type AiRunnerBilling,
  type AiRunnerErrorCode,
} from "./ai-agent-runner";
import { checkSnapshot, SNAPSHOT_TASK_LIMIT } from "./ai-snapshot";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const UUID_ANYWHERE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
const EMAIL_ANYWHERE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+/g;
const TASK_CODE = /^T[0-9]{2,4}$/;
const SQLSTATE_DENIED = "42501";
const SQLSTATE_INVALID = "22023";
const REQUEST_ID_MAX = 200;
const ERROR_MESSAGE_MAX = 500;

/** Proven on this server that no request was sent: no run exists and nothing was charged. */
export class WorkflowPreflightError extends Error {
  readonly reason: string;
  constructor(reason: string) {
    super("分析資料未通過送出前檢查，沒有開始分析");
    this.name = "WorkflowPreflightError";
    this.reason = reason;
  }
}

/** The database refused to start the run: the person is not allowed (SQLSTATE 42501). */
export class WorkflowPermissionDeniedError extends Error {
  constructor() {
    super("沒有執行 AI 分析的權限");
    this.name = "WorkflowPermissionDeniedError";
  }
}

/** The database refused to start the run: the data was not accepted (SQLSTATE 22023). */
export class WorkflowValidationError extends Error {
  constructor() {
    super("分析資料未被接受，可能是任務剛被修改，請重新整理後再試");
    this.name = "WorkflowValidationError";
  }
}

/**
 * The start call may have reached the database, but no answer came back, so a run may exist
 * whose id is not known. Nothing more is done: no AI call, no closing call, no second start.
 */
export class WorkflowStartAmbiguousError extends Error {
  constructor() {
    super("無法確認分析是否已開始，請稍後查看執行紀錄，不要直接重試");
    this.name = "WorkflowStartAmbiguousError";
  }
}

export type WorkflowErrorCode =
  | "not_started"
  | "timeout"
  | "stream_aborted"
  | "provider_error"
  | "runner_error"
  | "bad_format"
  | "sensitive_data"
  | "complete_rejected";

export type WorkflowResult =
  | {
      ok: true;
      status: "success";
      runId: string;
      stats: AgentRunStats;
      /** Places in the answer that mention a known name. Reported only; not stored anywhere yet. */
      flags: AnalysisFlag[];
      codesReplaced: number;
    }
  /** The run is saved as successful, but its counts could not be read. No numbers are made up. */
  | { ok: true; status: "success_unconfirmed_stats"; runId: string; stats: null }
  /** The database declined to start (already running, or an earlier run still needs checking). */
  | { ok: false; status: "blocked"; code: StartBlockCode; message: string }
  /** The run was closed, and the database confirmed it. */
  | {
      ok: false;
      status: "failed" | "unknown";
      runId: string;
      errorCode: WorkflowErrorCode;
      mayHaveBeenCharged: boolean;
    }
  /** How the run ended in the database is not known. It was left untouched. */
  | { ok: false; status: "unconfirmed"; runId: string; mayHaveBeenCharged: boolean };

/** Receives event names and run ids only: never answers, names or provider error text. */
export type WorkflowWarn = (event: string, detail: { runId?: string; sqlstate?: string }) => void;

export interface WorkflowDeps {
  contextProvider: AnalysisContextProvider;
  runner: AiRunner;
  repo: AgentRunRepository;
  model: string;
  warn?: WorkflowWarn;
}

/** Fixed wording saved with a closed run. Provider error text is never saved. */
const ERROR_MESSAGES: Record<WorkflowErrorCode, string> = {
  not_started: "AI 服務確認這次請求沒有開始",
  timeout: "AI 服務回應逾時，無法確認是否已計費",
  stream_aborted: "AI 回覆在傳送途中中斷，無法確認是否已計費",
  provider_error: "AI 服務發生錯誤，無法確認是否已計費",
  runner_error: "呼叫 AI 服務時發生未預期的錯誤，無法確認是否已計費",
  bad_format: "AI 回傳的內容不符合規定格式，未儲存任何建議",
  sensitive_data: "AI 回傳的內容包含不應出現的資料，未儲存任何建議",
  complete_rejected: "資料庫未接受 AI 的分析結果，未儲存任何建議",
};

const RUNNER_CODES: Record<AiRunnerErrorCode, WorkflowErrorCode> = {
  not_started: "not_started",
  timed_out_in_flight: "timeout",
  stream_aborted: "stream_aborted",
  provider_error: "provider_error",
};

const SENSITIVE: readonly AnalysisFailureCode[] = [
  "contains_database_id",
  "contains_email",
  "contains_known_name",
];

/**
 * Applied to every message saved with a run, whatever its source: database ids and email
 * addresses are masked, stack-trace lines dropped, and the result is cut to the column's length.
 */
export function sanitiseErrorMessage(text: string): string {
  return text
    .split(/\r?\n/)
    .filter((line) => !/^\s*at\s+\S/.test(line))
    .join(" ")
    .replace(UUID_ANYWHERE, "[id]")
    .replace(EMAIL_ANYWHERE, "[email]")
    .replace(/@/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, ERROR_MESSAGE_MAX);
}

const tokenCount = (value: number | null): number | null =>
  typeof value === "number" && Number.isInteger(value) && value >= 0 ? value : null;

/** Only the provider's HTTP request id may be saved. The answer id is never used in its place. */
function savedBilling(billing: AiRunnerBilling | null) {
  const id = billing?.providerHttpRequestId ?? null;
  return {
    inputTokens: tokenCount(billing?.inputTokens ?? null),
    outputTokens: tokenCount(billing?.outputTokens ?? null),
    requestId: typeof id === "string" && id !== "" && id.length <= REQUEST_ID_MAX ? id : null,
  };
}

/** Checked on this server before anything is sent. Returns the first problem, or null. */
export function checkAnalysisContext(context: AnalysisContext, authUserId: string): string | null {
  if (context.authUserId !== authUserId) return "identity_mismatch";
  if (!UUID.test(context.internalUserId)) return "bad_internal_user";
  const companies = context.companyIds;
  if (companies.length === 0) return "no_companies";
  if (!companies.every((id) => UUID.test(id)) || new Set(companies).size !== companies.length) {
    return "bad_companies";
  }
  const mappings = context.taskMappings;
  if (mappings.length === 0) return "no_tasks";
  if (mappings.length > SNAPSHOT_TASK_LIMIT) return "too_many_tasks";
  const codes = new Set<string>();
  const ids = new Set<string>();
  for (const m of mappings) {
    const keys = Object.keys(m);
    if (
      keys.length !== 3 ||
      !["task_code", "task_id", "task_updated_at"].every((k) => keys.includes(k))
    ) {
      return "bad_mapping_shape";
    }
    if (typeof m.task_code !== "string" || !TASK_CODE.test(m.task_code)) return "bad_task_code";
    if (typeof m.task_id !== "string" || !UUID.test(m.task_id)) return "bad_task_id";
    if (typeof m.task_updated_at !== "string" || Number.isNaN(Date.parse(m.task_updated_at))) {
      return "bad_task_updated_at";
    }
    if (codes.has(m.task_code)) return "duplicate_task_code";
    if (ids.has(m.task_id.toLowerCase())) return "duplicate_task_id";
    codes.add(m.task_code);
    ids.add(m.task_id.toLowerCase());
  }
  if (checkSnapshot(context.snapshot, context.knownNames).length > 0) return "snapshot_not_safe";
  const tasks = context.snapshot.tasks;
  if (tasks.length !== mappings.length || !tasks.every((t) => codes.has(t.task)))
    return "mapping_mismatch";
  return null;
}

/**
 * Runs one analysis for the person whose verified session gave `authUserId`.
 * Throws before a run exists (no session, context refused, start refused or not known);
 * after a run exists it always returns a result.
 */
export async function runAnalysisWorkflow(
  authUserId: string | null | undefined,
  deps: WorkflowDeps,
): Promise<WorkflowResult> {
  const warn: WorkflowWarn =
    deps.warn ?? ((event, detail) => console.warn(`[ai] ${event}`, detail));

  if (authUserId === null || authUserId === undefined || authUserId === "")
    throw new UnauthorizedError();
  if (typeof authUserId !== "string" || !UUID.test(authUserId)) throw new InvalidSessionError();

  const context = await deps.contextProvider.getContext(authUserId);
  const problem = checkAnalysisContext(context, authUserId);
  if (problem) throw new WorkflowPreflightError(problem);

  // --- start: the only call that creates a run -------------------------------------------
  let runId: string;
  try {
    const started = await deps.repo.startAgentRun({
      authUserId,
      companyIds: context.companyIds,
      model: deps.model,
      promptVersion: ANALYSIS_PROMPT_VERSION,
      inputSnapshot: context.snapshot,
      taskMappings: context.taskMappings,
    });
    if (started.ok === false) {
      if (!START_BLOCK_CODES.includes(started.code)) throw new WorkflowStartAmbiguousError();
      return {
        ok: false,
        status: "blocked",
        code: started.code,
        message: sanitiseErrorMessage(started.message),
      };
    }
    if (started.ok !== true || typeof started.runId !== "string" || !UUID.test(started.runId)) {
      throw new WorkflowStartAmbiguousError();
    }
    runId = started.runId;
  } catch (error) {
    if (error instanceof WorkflowStartAmbiguousError) {
      warn("start_result_not_known", {});
      throw error;
    }
    if (error instanceof RepoNotSentError) throw new WorkflowPreflightError("start_not_sent");
    if (error instanceof RepoDatabaseError && error.sqlstate === SQLSTATE_DENIED) {
      throw new WorkflowPermissionDeniedError();
    }
    if (error instanceof RepoDatabaseError && error.sqlstate === SQLSTATE_INVALID) {
      throw new WorkflowValidationError();
    }
    // Anything else: the database may have created a run we cannot name. Stop here.
    warn("start_result_not_known", {});
    throw new WorkflowStartAmbiguousError();
  }

  /** Closes the run once. A closing call that is not confirmed is reported, never repeated. */
  const close = async (
    status: "failed" | "unknown",
    errorCode: WorkflowErrorCode,
    billing: AiRunnerBilling | null,
    mayHaveBeenCharged: boolean,
  ): Promise<WorkflowResult> => {
    try {
      const closed = await deps.repo.failAgentRun({
        runId,
        authUserId,
        status,
        errorCode,
        errorMessage: sanitiseErrorMessage(ERROR_MESSAGES[errorCode]),
        // An answer that was refused, or never arrived whole, is not saved.
        rawResponse: null,
        ...savedBilling(billing),
      });
      if (closed === true) return { ok: false, status, runId, errorCode, mayHaveBeenCharged };
      warn("close_not_confirmed", { runId });
    } catch (error) {
      warn(
        "close_not_confirmed",
        error instanceof RepoDatabaseError ? { runId, sqlstate: error.sqlstate } : { runId },
      );
    }
    return { ok: false, status: "unconfirmed", runId, mayHaveBeenCharged };
  };

  // --- the one AI call ------------------------------------------------------------------
  let output;
  try {
    output = await deps.runner.run({
      model: deps.model,
      promptVersion: ANALYSIS_PROMPT_VERSION,
      inputSnapshot: context.snapshot,
    });
  } catch (error) {
    if (error instanceof AiRunnerError) {
      // Proof that nothing ran: nothing was used, so nothing is recorded as used.
      if (error.code === "not_started") return close("failed", "not_started", null, false);
      return close("unknown", RUNNER_CODES[error.code], error.billing, true);
    }
    return close("unknown", "runner_error", null, true);
  }

  // --- an answer came back: it was charged, whatever happens next -----------------------
  let checked;
  try {
    checked =
      typeof output.rawText === "string" && output.rawText.trim() !== ""
        ? validateAnalysisResponse(output.rawText, context.snapshot, context.knownNames)
        : null;
  } catch {
    checked = null;
  }
  if (checked === null || checked.ok === false) {
    const sensitive = checked !== null && SENSITIVE.includes(checked.code);
    return close("failed", sensitive ? "sensitive_data" : "bad_format", output, true);
  }

  // --- complete: suggestions, log and success in one database transaction ---------------
  try {
    const done = await deps.repo.completeAgentRun({
      runId,
      authUserId,
      rawResponse: output.rawText,
      summary: checked.summary,
      suggestions: checked.suggestions,
      ...savedBilling(output),
    });
    const stats = readStats(done);
    if (done.ok === true && stats) {
      return {
        ok: true,
        status: "success",
        runId,
        stats,
        flags: checked.flags,
        codesReplaced: checked.codesReplaced,
      };
    }
    // Answered, but not in the agreed form: look the run up instead of guessing.
  } catch (error) {
    if (error instanceof RepoDatabaseError && error.sqlstate === SQLSTATE_DENIED) {
      // For example the person was deactivated meanwhile. Nothing is forced through.
      warn("complete_denied", { runId, sqlstate: error.sqlstate });
      return { ok: false, status: "unconfirmed", runId, mayHaveBeenCharged: true };
    }
    if (error instanceof RepoDatabaseError && error.sqlstate === SQLSTATE_INVALID) {
      // The database refused the answer outright, so the run is still open and nothing was saved.
      return close("failed", "complete_rejected", output, true);
    }
  }

  // The completing call's result is not known. Read the run once, as its owner; never complete
  // again and never close it over a result that may already be saved.
  try {
    const run = await deps.repo.getAgentRun({ runId, authUserId });
    if (run && run.id === runId && run.status === "success") {
      const stats = run.stats ? readStats(run.stats) : null;
      return stats
        ? {
            ok: true,
            status: "success",
            runId,
            stats,
            flags: checked.flags,
            codesReplaced: checked.codesReplaced,
          }
        : { ok: true, status: "success_unconfirmed_stats", runId, stats: null };
    }
  } catch {
    // Falls through: still not known.
  }
  warn("complete_not_confirmed", { runId });
  return { ok: false, status: "unconfirmed", runId, mayHaveBeenCharged: true };
}

function readStats(value: AgentRunStats): AgentRunStats | null {
  const count = (n: unknown) => typeof n === "number" && Number.isInteger(n) && n >= 0;
  const reasons: unknown = value.discardReasons;
  if (!count(value.suggestionsCreated) || !count(value.suggestionsDiscarded)) return null;
  if (typeof reasons !== "object" || reasons === null || Array.isArray(reasons)) return null;
  if (!Object.values(reasons).every(count)) return null;
  return {
    suggestionsCreated: value.suggestionsCreated,
    suggestionsDiscarded: value.suggestionsDiscarded,
    discardReasons: { ...value.discardReasons },
  };
}
