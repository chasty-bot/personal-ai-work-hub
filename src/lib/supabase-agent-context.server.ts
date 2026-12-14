// E4-3-C1: server-only context provider; no entry point, AI call or administrative client.
// E4-4 must inject context.supabase and context.userId from the SAME requireSupabaseAuth
// request. UUID validation is not session verification. All reads retain the caller's RLS.
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import { parsePostgrestError, REPO_ERROR_UNCLASSIFIED } from "./agent-repo-error";
import {
  InvalidSessionError,
  UserInactiveError,
  type AnalysisContext,
  type AnalysisContextProvider,
} from "./ai-agent-context";
import { WorkflowPermissionDeniedError, WorkflowPreflightError } from "./ai-agent-workflow";
import { checkSnapshot } from "./ai-snapshot";
import { loadAnalysisData } from "./ai-snapshot.server";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Only external failures cross this boundary; never retain their text, cause or logs. */
async function read<T>(call: () => PromiseLike<{ data: T; error: unknown }>): Promise<T> {
  let answer: { data: T; error: unknown };
  try {
    answer = await call();
  } catch (error) {
    throw parsePostgrestError(error);
  }
  if (answer.error) throw parsePostgrestError(answer.error);
  return answer.data;
}

export class SupabaseAnalysisContextProvider implements AnalysisContextProvider {
  constructor(private readonly supabase: SupabaseClient<Database>) {}

  async getContext(authUserId: string): Promise<AnalysisContext> {
    if (typeof authUserId !== "string" || !UUID.test(authUserId)) throw new InvalidSessionError();
    // Do not filter active here: distinguish an absent member from a visible inactive member.
    const user = await read(() =>
      this.supabase
        .from("users")
        .select("id, name, active, auth_user_id")
        .eq("auth_user_id", authUserId)
        .maybeSingle(),
    );
    if (!user) throw new InvalidSessionError();
    if (
      user.auth_user_id !== authUserId ||
      typeof user.id !== "string" ||
      !UUID.test(user.id) ||
      typeof user.name !== "string" ||
      typeof user.active !== "boolean"
    ) {
      throw new Error(REPO_ERROR_UNCLASSIFIED);
    }
    if (!user.active) throw new UserInactiveError();

    // Same permission/membership queries as mayRunAnalysis; no AI module import.
    const allowed = await read(() => this.supabase.rpc("has_permission", { _key: "ai_analyze" }));
    if (allowed !== true) throw new WorkflowPermissionDeniedError();
    const memberships = await read(() => this.supabase.rpc("user_company_ids"));
    if (
      !Array.isArray(memberships) ||
      !memberships.every((id) => typeof id === "string" && UUID.test(id))
    ) {
      throw new Error(REPO_ERROR_UNCLASSIFIED);
    }
    if (memberships.length === 0) throw new WorkflowPreflightError("no_companies");

    let data;
    try {
      data = await loadAnalysisData(this.supabase);
    } catch (error) {
      throw parsePostgrestError(error);
    }
    if (checkSnapshot(data.snapshot, data.knownNames).length > 0) {
      throw new WorkflowPreflightError("snapshot_not_safe");
    }
    // Defensive consistency check, not a replacement for database RLS.
    if (!data.companyIds.every((id) => memberships.includes(id))) {
      throw new WorkflowPermissionDeniedError();
    }
    return {
      authUserId,
      internalUserId: user.id,
      userName: user.name,
      companyIds: data.companyIds,
      snapshot: data.snapshot,
      taskMappings: data.taskKey.map(({ taskCode, taskId, taskUpdatedAt }) => ({
        task_code: taskCode,
        task_id: taskId,
        // Preserve the exact database text, including microseconds and timezone.
        task_updated_at: taskUpdatedAt,
      })),
      knownNames: data.knownNames,
    };
  }
}
