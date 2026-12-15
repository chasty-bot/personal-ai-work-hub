// Stage E4-3-C2: the administrator-only clean-up of runs left "running" by a member who has since
// been deactivated. Its own interface, apart from `AdminAgentRunRepository` and from the analysis
// repository, so neither the analysis workflow nor the existing admin action can reach it.
// Interface only: no entry point, no page and no database object is added by this file.

export const CLEANUP_DEFAULT_STALE_MINUTES = 5;
export const CLEANUP_MIN_STALE_MINUTES = 5;
export const CLEANUP_MAX_STALE_MINUTES = 1440;
/** The most runs one call of the database procedure cleans. */
export const CLEANUP_MAX_BATCH = 50;

/** Fixed message when the number of minutes is refused before any call is made. */
export const REPO_ERROR_INVALID_STALE_MINUTES = "invalid_stale_minutes_not_sent";

export interface StaleAgentRunCleanupParams {
  /**
   * Must be the id of the verified sign-in session, passed by trusted server code. Never a value
   * from a request body. The database checks the admin role again and refuses anyone else with
   * SQLSTATE 42501.
   */
  adminAuthUserId: string;
  /** One run to clean, or null (the default) for the oldest batch. */
  targetRunId?: string | null;
  /** Whole minutes, 5..1440. Default 5. A value outside the range is refused, never adjusted. */
  staleMinutes?: number;
}

export interface StaleAgentRunCleanupResult {
  cleanedCount: number;
  cleanedRunIds: string[];
}

export interface StaleAgentRunCleanupRepository {
  /**
   * Zero cleaned runs means only that this call cleaned nothing: it says nothing about whether a
   * target exists, why it did not qualify, or what an earlier call with an unknown result did.
   * Failures follow the rules of `ai-agent-repo.ts`: `RepoNotSentError` only when provably nothing
   * was sent, `RepoDatabaseError` for a clear refusal, any other error means the result is not
   * known. Nothing is retried.
   */
  cleanStaleDeactivatedAgentRuns(
    params: StaleAgentRunCleanupParams,
  ): Promise<StaleAgentRunCleanupResult>;
}
