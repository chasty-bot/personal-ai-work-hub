// Stage E4-3-C2: the real `StaleAgentRunCleanupRepository`. Server only; adds no entry point and
// reads nothing from a request. `adminAuthUserId` must be the id of the verified sign-in session:
// this file cannot check a session, it only refuses values that are not ids before anything is
// sent. The database checks the admin role again. One call, never repeated, and no logging: a
// database answer may hold text that must not be written anywhere.
import {
  CLEANUP_DEFAULT_STALE_MINUTES,
  CLEANUP_MAX_BATCH,
  CLEANUP_MAX_STALE_MINUTES,
  CLEANUP_MIN_STALE_MINUTES,
  REPO_ERROR_INVALID_STALE_MINUTES,
  type StaleAgentRunCleanupParams,
  type StaleAgentRunCleanupRepository,
  type StaleAgentRunCleanupResult,
} from "./admin-agent-cleanup-repo";
import { REPO_ERROR_RESULT_UNKNOWN } from "./agent-repo-error";
import { RepoNotSentError } from "./ai-agent-repo";
import {
  callAgentRpc,
  requireUuid,
  serviceRoleAgentClient,
  type AgentRepoDbClient,
} from "./supabase-agent-repo.server";

export const CLEANUP_RPC_NAME = "clean_stale_deactivated_agent_runs";

/**
 * Argument names of the procedure, written out here because the procedure is not in the generated
 * database types yet. Must stay identical to the parameter names in its migration.
 */
type CleanStaleRunsRpcArgs = {
  _auth_user_id: string;
  _target_run_id: string | null;
  _stale_minutes: number;
};

// Any version of id. No `g` or `y` flag: the pattern keeps no position between tests.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Refused before any call, so nothing has been sent. Never adjusted into the allowed range. */
function requireStaleMinutes(value: unknown): number {
  if (
    typeof value !== "number" ||
    !Number.isInteger(value) ||
    value < CLEANUP_MIN_STALE_MINUTES ||
    value > CLEANUP_MAX_STALE_MINUTES
  ) {
    throw new RepoNotSentError(REPO_ERROR_INVALID_STALE_MINUTES);
  }
  return value;
}

/**
 * Reads the procedure's answer. Anything unexpected means the call may have cleaned runs, so it
 * is reported as "result not known" with a fixed message and none of the answer's content.
 */
function readCleanResult(data: unknown, targetRunId: string | null): StaleAgentRunCleanupResult {
  const unknown = () => new Error(REPO_ERROR_RESULT_UNKNOWN);
  if (!isRecord(data) || data["ok"] !== true) throw unknown();

  const count = data["cleaned_count"];
  const ids = data["cleaned_run_ids"];
  if (typeof count !== "number" || !Number.isInteger(count) || count < 0) throw unknown();
  if (!Array.isArray(ids) || ids.length !== count || ids.length > CLEANUP_MAX_BATCH) {
    throw unknown();
  }

  const cleanedRunIds: string[] = [];
  const seen = new Set<string>();
  for (const id of ids as unknown[]) {
    if (typeof id !== "string" || !UUID.test(id)) throw unknown();
    const key = id.toLowerCase();
    if (seen.has(key)) throw unknown();
    seen.add(key);
    cleanedRunIds.push(id);
  }

  if (targetRunId !== null) {
    if (cleanedRunIds.length > 1) throw unknown();
    const cleaned = cleanedRunIds[0];
    if (cleaned !== undefined && cleaned.toLowerCase() !== targetRunId.toLowerCase()) {
      throw unknown();
    }
  }
  return { cleanedCount: count, cleanedRunIds };
}

export class SupabaseStaleAgentRunCleanupRepository implements StaleAgentRunCleanupRepository {
  private readonly client: AgentRepoDbClient;

  constructor(client: AgentRepoDbClient = serviceRoleAgentClient()) {
    this.client = client;
  }

  async cleanStaleDeactivatedAgentRuns(
    p: StaleAgentRunCleanupParams,
  ): Promise<StaleAgentRunCleanupResult> {
    requireUuid(p.adminAuthUserId);
    const target: unknown = p.targetRunId ?? null;
    if (target !== null) requireUuid(target);
    const staleMinutes = requireStaleMinutes(
      p.staleMinutes === undefined ? CLEANUP_DEFAULT_STALE_MINUTES : p.staleMinutes,
    );

    // All three are always sent, the null and the default included.
    const args: CleanStaleRunsRpcArgs = {
      _auth_user_id: p.adminAuthUserId,
      _target_run_id: target,
      _stale_minutes: staleMinutes,
    };
    return readCleanResult(await callAgentRpc(this.client, CLEANUP_RPC_NAME, args), target);
  }
}
