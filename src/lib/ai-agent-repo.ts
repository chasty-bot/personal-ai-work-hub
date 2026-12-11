// Stage E4-2: how the analysis workflow reaches the four database procedures of stage E3.
// Interface only: the real adapter (service-role calls to the procedures) is E4-3.
// Resolving an unknown run is deliberately NOT here; see `admin-agent-repo.ts`.
import type { ValidSuggestion } from "./ai-analysis";
import type { AnalysisTaskMapping } from "./ai-agent-context";
import type { AnalysisSnapshot } from "./ai-snapshot";

/**
 * How an implementation reports a failed call:
 * - `RepoDatabaseError`: the database itself answered with a PostgreSQL SQLSTATE;
 * - `RepoNotSentError`: provably nothing left this server;
 * - anything else thrown (timeout, dropped connection, a proxy's 502/504, abort): the call may
 *   have run. The workflow treats that as "result not known".
 */
export class RepoDatabaseError extends Error {
  readonly sqlstate: string;
  constructor(sqlstate: string, message = "database refused the call") {
    super(message);
    this.name = "RepoDatabaseError";
    this.sqlstate = sqlstate;
  }
}

export class RepoNotSentError extends Error {
  constructor(message = "the call was not sent") {
    super(message);
    this.name = "RepoNotSentError";
  }
}

export const START_BLOCK_CODES = [
  "timeout_marked_unknown",
  "already_running",
  "unresolved_unknown",
] as const;
export type StartBlockCode = (typeof START_BLOCK_CODES)[number];

export type StartAgentRunResult =
  { ok: true; runId: string } | { ok: false; code: StartBlockCode; message: string };

export interface AgentRunStats {
  suggestionsCreated: number;
  suggestionsDiscarded: number;
  discardReasons: Record<string, number>;
}

export type CompleteAgentRunResult = { ok: true } & AgentRunStats;

/** The few columns needed to tell how a run ended. Never the data sent or the raw answer. */
export type AgentRunRecord =
  | { id: string; status: "running" }
  | { id: string; status: "success"; stats: AgentRunStats | null; finishedAt: string | null }
  | {
      id: string;
      status: "failed" | "unknown";
      errorCode: string | null;
      errorMessage: string | null;
      finishedAt: string | null;
    };

export interface AgentRunRepository {
  startAgentRun(params: {
    authUserId: string;
    companyIds: string[];
    model: string;
    promptVersion: string;
    inputSnapshot: AnalysisSnapshot;
    taskMappings: AnalysisTaskMapping[];
  }): Promise<StartAgentRunResult>;

  completeAgentRun(params: {
    runId: string;
    authUserId: string;
    /** Required by the database (1..200000). Only an answer that passed validation is passed. */
    rawResponse: string;
    summary: string;
    inputTokens: number | null;
    outputTokens: number | null;
    requestId: string | null;
    suggestions: ValidSuggestion[];
  }): Promise<CompleteAgentRunResult>;

  /** True only when the database confirmed the run was closed. */
  failAgentRun(params: {
    runId: string;
    authUserId: string;
    status: "failed" | "unknown";
    errorCode: string;
    errorMessage: string | null;
    rawResponse: string | null;
    inputTokens: number | null;
    outputTokens: number | null;
    requestId: string | null;
  }): Promise<boolean>;

  /** Must return null unless the run was started by this same person. */
  getAgentRun(params: { runId: string; authUserId: string }): Promise<AgentRunRecord | null>;
}
