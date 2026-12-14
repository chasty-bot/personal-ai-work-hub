// Stage E4-3-B: the real `AdminAgentRunRepository`, kept apart from the analysis repository so
// the analysis workflow cannot reach it. Server only; adds no entry point.
// `adminAuthUserId` must be the id of the verified sign-in session, never a value from a request
// body. The database checks the admin role again and refuses anyone else with SQLSTATE 42501.
import type { AdminAgentRunRepository } from "./admin-agent-repo";
import {
  callAgentRpc,
  readConfirmation,
  requireUuid,
  serviceRoleAgentClient,
  type AgentRepoDbClient,
  type AgentRpcArgs,
} from "./supabase-agent-repo.server";

export class SupabaseAdminAgentRunRepository implements AdminAgentRunRepository {
  private readonly client: AgentRepoDbClient;

  constructor(client: AgentRepoDbClient = serviceRoleAgentClient()) {
    this.client = client;
  }

  async resolveUnknownAgentRun(
    p: Parameters<AdminAgentRunRepository["resolveUnknownAgentRun"]>[0],
  ): Promise<boolean> {
    requireUuid(p.runId);
    requireUuid(p.adminAuthUserId);
    const args: AgentRpcArgs<"resolve_unknown_agent_run"> = {
      _run_id: p.runId,
      _auth_user_id: p.adminAuthUserId,
      _resolution_status: p.resolutionStatus,
      _resolution_reason: p.resolutionReason,
    };
    return readConfirmation(await callAgentRpc(this.client, "resolve_unknown_agent_run", args));
  }
}
