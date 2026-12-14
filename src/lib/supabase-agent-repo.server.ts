// Stage E4-3-B: the real `AgentRunRepository`. Calls the stage E3 database procedures with the
// service role, which is the only role allowed to run them. Server only; adds no entry point.
// `authUserId` must be the id of the verified sign-in session: this file cannot check a session,
// it only refuses values that are not ids before anything is sent. No logging: a database answer
// may hold text that must not be written anywhere.
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import type { Database } from "@/integrations/supabase/types";

import {
  parsePostgrestError,
  REPO_ERROR_RESULT_UNKNOWN,
  REPO_ERROR_UNCLASSIFIED,
} from "./agent-repo-error";
import {
  RepoNotSentError,
  START_BLOCK_CODES,
  type AgentRunRecord,
  type AgentRunRepository,
  type AgentRunStats,
  type CompleteAgentRunResult,
  type StartAgentRunResult,
  type StartBlockCode,
} from "./ai-agent-repo";

/** The few database-client calls the adapters use, so tests can pass an in-memory stand-in. */
export interface AgentRepoDbAnswer {
  data: unknown;
  error: unknown;
}
export interface AgentRepoDbQuery {
  eq(column: string, value: unknown): AgentRepoDbQuery;
  maybeSingle(): PromiseLike<AgentRepoDbAnswer>;
}
export interface AgentRepoDbClient {
  rpc(fn: string, args: Record<string, unknown>): PromiseLike<AgentRepoDbAnswer>;
  from(table: string): { select(columns: string): AgentRepoDbQuery };
}

/** Argument names of one procedure, checked against the generated database types. */
export type AgentRpcArgs<Name extends keyof Database["public"]["Functions"]> = Record<
  keyof Database["public"]["Functions"][Name]["Args"],
  unknown
>;

/** Fixed message when an id is refused before any call is made. */
export const REPO_ERROR_INVALID_ID = "invalid_identifier_not_sent";

/** The only columns `getAgentRun` reads. Never the data sent, the raw answer or the summary. */
export const AGENT_RUN_COLUMNS =
  "id, status, error_code, error_message, finished_at, suggestions_created, suggestions_discarded, discard_reasons";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The existing service-role client, seen through the narrow interface above. */
export function serviceRoleAgentClient(): AgentRepoDbClient {
  return supabaseAdmin as unknown as AgentRepoDbClient;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Refuses a value that is not an id before any call: nothing has been sent, so this is the one
 * place these adapters throw `RepoNotSentError`. An extra guard only, not a session check.
 */
export function requireUuid(value: unknown): asserts value is string {
  if (typeof value !== "string" || !UUID.test(value)) {
    throw new RepoNotSentError(REPO_ERROR_INVALID_ID);
  }
}

/** Returns `data` of a database answer, or throws the safe error for its `error`. */
function readAnswer(answer: unknown): unknown {
  if (!isRecord(answer)) throw new Error(REPO_ERROR_RESULT_UNKNOWN);
  const error = answer["error"];
  if (error !== null && error !== undefined) throw parsePostgrestError(error);
  return answer["data"];
}

/** Calls one procedure. Whatever goes wrong is rethrown as a safe error, never the original. */
export async function callAgentRpc(
  client: AgentRepoDbClient,
  fn: string,
  args: Record<string, unknown>,
): Promise<unknown> {
  let answer: unknown;
  try {
    answer = await client.rpc(fn, args);
  } catch (error) {
    throw parsePostgrestError(error);
  }
  return readAnswer(answer);
}

/** A procedure that answers true or false. Anything else: the call may have run. */
export function readConfirmation(data: unknown): boolean {
  if (data === true || data === false) return data;
  throw new Error(REPO_ERROR_RESULT_UNKNOWN);
}

function isCount(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0;
}

function readStats(created: unknown, discarded: unknown, reasons: unknown): AgentRunStats | null {
  if (!isCount(created) || !isCount(discarded) || !isRecord(reasons)) return null;
  const discardReasons: Record<string, number> = {};
  for (const [reason, count] of Object.entries(reasons)) {
    if (!isCount(count)) return null;
    discardReasons[reason] = count;
  }
  return { suggestionsCreated: created, suggestionsDiscarded: discarded, discardReasons };
}

function isStartBlockCode(value: unknown): value is StartBlockCode {
  return typeof value === "string" && (START_BLOCK_CODES as readonly string[]).includes(value);
}

function textOrNull(value: unknown): string | null {
  if (value === null || typeof value === "string") return value;
  throw new Error(REPO_ERROR_UNCLASSIFIED);
}

export class SupabaseAgentRunRepository implements AgentRunRepository {
  private readonly client: AgentRepoDbClient;

  constructor(client: AgentRepoDbClient = serviceRoleAgentClient()) {
    this.client = client;
  }

  async startAgentRun(
    p: Parameters<AgentRunRepository["startAgentRun"]>[0],
  ): Promise<StartAgentRunResult> {
    requireUuid(p.authUserId);
    const args: AgentRpcArgs<"start_agent_run"> = {
      _auth_user_id: p.authUserId,
      _company_ids: p.companyIds,
      _model: p.model,
      _prompt_version: p.promptVersion,
      _input_snapshot: p.inputSnapshot,
      // `task_updated_at` is passed on as the exact text the database gave.
      _task_mappings: p.taskMappings.map((m) => ({
        task_code: m.task_code,
        task_id: m.task_id,
        task_updated_at: m.task_updated_at,
      })),
    };
    const data = await callAgentRpc(this.client, "start_agent_run", args);
    if (isRecord(data)) {
      const runId = data["run_id"];
      if (data["ok"] === true && typeof runId === "string" && UUID.test(runId)) {
        return { ok: true, runId };
      }
      const code = data["code"];
      const message = data["message"];
      if (data["ok"] === false && isStartBlockCode(code) && typeof message === "string") {
        return { ok: false, code, message };
      }
    }
    // An answer that cannot be read: a run may exist.
    throw new Error(REPO_ERROR_RESULT_UNKNOWN);
  }

  async completeAgentRun(
    p: Parameters<AgentRunRepository["completeAgentRun"]>[0],
  ): Promise<CompleteAgentRunResult> {
    requireUuid(p.runId);
    requireUuid(p.authUserId);
    const args: AgentRpcArgs<"complete_agent_run"> = {
      _run_id: p.runId,
      _auth_user_id: p.authUserId,
      _raw_response: p.rawResponse,
      _summary: p.summary,
      _input_tokens: p.inputTokens,
      _output_tokens: p.outputTokens,
      _request_id: p.requestId,
      _suggestions: p.suggestions,
    };
    const data = await callAgentRpc(this.client, "complete_agent_run", args);
    if (isRecord(data) && data["ok"] === true) {
      const stats = readStats(
        data["suggestions_created"],
        data["suggestions_discarded"],
        data["discard_reasons"],
      );
      if (stats) return { ok: true, ...stats };
    }
    throw new Error(REPO_ERROR_RESULT_UNKNOWN);
  }

  async failAgentRun(p: Parameters<AgentRunRepository["failAgentRun"]>[0]): Promise<boolean> {
    requireUuid(p.runId);
    requireUuid(p.authUserId);
    const args: AgentRpcArgs<"fail_agent_run"> = {
      _run_id: p.runId,
      _auth_user_id: p.authUserId,
      _status: p.status,
      _error_code: p.errorCode,
      _error_message: p.errorMessage,
      _raw_response: p.rawResponse,
      _input_tokens: p.inputTokens,
      _output_tokens: p.outputTokens,
      _request_id: p.requestId,
    };
    return readConfirmation(await callAgentRpc(this.client, "fail_agent_run", args));
  }

  async getAgentRun(p: { runId: string; authUserId: string }): Promise<AgentRunRecord | null> {
    requireUuid(p.runId);
    requireUuid(p.authUserId);

    // Step 1: the active member behind this sign-in. None: stop, and never look at runs.
    const user = await this.readOne("users", "id", [
      ["auth_user_id", p.authUserId],
      ["active", true],
    ]);
    if (user === null || user === undefined) return null;
    if (!isRecord(user)) throw new Error(REPO_ERROR_UNCLASSIFIED);
    const internalUserId = user["id"];
    if (typeof internalUserId !== "string" || !UUID.test(internalUserId)) {
      throw new Error(REPO_ERROR_UNCLASSIFIED);
    }

    // Step 2: that one run, and only if this person started it.
    const run = await this.readOne("agent_runs", AGENT_RUN_COLUMNS, [
      ["id", p.runId],
      ["created_by", internalUserId],
    ]);
    if (run === null || run === undefined) return null;
    if (!isRecord(run) || run["id"] !== p.runId) throw new Error(REPO_ERROR_UNCLASSIFIED);

    const status = run["status"];
    if (status === "running") return { id: p.runId, status };
    if (status === "success") {
      const stats = readStats(
        run["suggestions_created"],
        run["suggestions_discarded"],
        run["discard_reasons"],
      );
      if (!stats) throw new Error(REPO_ERROR_UNCLASSIFIED);
      return { id: p.runId, status, stats, finishedAt: textOrNull(run["finished_at"]) };
    }
    if (status === "failed" || status === "unknown") {
      return {
        id: p.runId,
        status,
        errorCode: textOrNull(run["error_code"]),
        errorMessage: textOrNull(run["error_message"]),
        finishedAt: textOrNull(run["finished_at"]),
      };
    }
    throw new Error(REPO_ERROR_UNCLASSIFIED);
  }

  /** One row or null. A failed read is thrown as a safe error, never turned into "not found". */
  private async readOne(
    table: string,
    columns: string,
    filters: [column: string, value: unknown][],
  ): Promise<unknown> {
    let answer: unknown;
    try {
      let query = this.client.from(table).select(columns);
      for (const [column, value] of filters) query = query.eq(column, value);
      answer = await query.maybeSingle();
    } catch (error) {
      throw parsePostgrestError(error);
    }
    return readAnswer(answer);
  }
}
