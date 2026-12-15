// Stage E4-4-C: puts one real analysis together for the signed-in person. Server only.
//
// THE ENTRY IS SHUT. `runAnalysisEntry` answers "disabled" before it looks at the session, the
// database, the AI service or any of the modules that reach them, and nothing can open it at run
// time: the two switches below are constants in this file, read from no environment variable,
// setting, request or page. Opening it is a code change that needs the owner's separate approval.
//
// When open, the person is the one of the verified sign-in session and nobody else: the same
// `requireSupabaseAuth` context gives the id and the person's own database access, the companies
// are read by the context provider under that access, and the same id goes to the database
// procedures. Nothing is retried and the workflow runs once.
import {
  ANALYSIS_ENTRY_MESSAGES as MESSAGES,
  analysisEntryDisabled,
  analysisEntryUnknown,
  type AnalysisEntryResult,
} from "./ai-agent-analysis-entry";
import {
  InvalidSessionError,
  UnauthorizedError,
  UserInactiveError,
  type AnalysisContextProvider,
} from "./ai-agent-context";
import type { AgentRunRepository } from "./ai-agent-repo";
import type { AiRunner } from "./ai-agent-runner";
import {
  WorkflowPermissionDeniedError,
  WorkflowPreflightError,
  WorkflowStartAmbiguousError,
  WorkflowValidationError,
  type WorkflowDeps,
  type WorkflowResult,
} from "./ai-agent-workflow";
import {
  resolveAgentSession,
  type TrustedAgentSession,
  type VerifiedRequestContext,
} from "./agent-session.server";

/** Shut. Not a setting: there is no way to change it without changing this line. */
export const ANALYSIS_ENTRY_ENABLED = false as boolean;

/**
 * Open question that also keeps the entry shut: nothing yet proves, independently of the sign-in
 * middleware, that the database sees the same person as `context.userId`. Stays false until the
 * owner decides how that is checked (or that the middleware's own guarantee is enough).
 */
export const ANALYSIS_IDENTITY_CHECK_DECIDED = false as boolean;

/** The one model real analysis runs on, handed to the workflow as `WorkflowDeps.model`. */
export const ANALYSIS_WORKFLOW_MODEL = "openai/gpt-6-astra";

/** The parts of one analysis. Made on the server only; never taken from a request. */
export interface AnalysisParts {
  contextProvider: AnalysisContextProvider;
  runner: AiRunner;
  repo: AgentRunRepository;
  runWorkflow: (authUserId: string, deps: WorkflowDeps) => Promise<WorkflowResult>;
}

function refused(
  status: "blocked" | "not_allowed" | "not_started" | "failed" | "unknown",
  message: string,
  mayHaveBeenCharged: boolean,
): AnalysisEntryResult {
  return { ok: false, status, message, mayHaveBeenCharged };
}

/** What the browser is told about a finished workflow: a status, fixed wording and two counts. */
export function toEntryResult(result: WorkflowResult): AnalysisEntryResult {
  switch (result.status) {
    case "success":
      return {
        ok: true,
        status: "success",
        message: MESSAGES.success,
        suggestionsCreated: result.stats.suggestionsCreated,
        suggestionsDiscarded: result.stats.suggestionsDiscarded,
      };
    case "success_unconfirmed_stats":
      return {
        ok: true,
        status: "success",
        message: MESSAGES.successNoCounts,
        suggestionsCreated: null,
        suggestionsDiscarded: null,
      };
    case "blocked":
      return refused(
        "blocked",
        result.code === "already_running" ? MESSAGES.blockedRunning : MESSAGES.blockedUnknown,
        false,
      );
    case "failed":
      return result.mayHaveBeenCharged
        ? refused("failed", MESSAGES.failedCharged, true)
        : refused("failed", MESSAGES.failedNotCharged, false);
    case "unknown":
    case "unconfirmed":
      return analysisEntryUnknown();
    default:
      return analysisEntryUnknown();
  }
}

/** What the browser is told when the workflow stopped before a run existed. Never the error's text. */
export function toEntryFailure(error: unknown): AnalysisEntryResult {
  if (error instanceof UnauthorizedError || error instanceof InvalidSessionError) {
    return refused("not_allowed", MESSAGES.notSignedIn, false);
  }
  if (error instanceof UserInactiveError || error instanceof WorkflowPermissionDeniedError) {
    return refused("not_allowed", MESSAGES.notAllowed, false);
  }
  if (error instanceof WorkflowPreflightError || error instanceof WorkflowValidationError) {
    return refused("not_started", MESSAGES.notStarted, false);
  }
  if (error instanceof WorkflowStartAmbiguousError) {
    // A run may exist, but no AI request was made.
    return refused("unknown", MESSAGES.unknown, false);
  }
  // Not one of the workflow's own stops: nothing is assumed about what ran.
  return analysisEntryUnknown();
}

/**
 * The real parts for one person. The modules that reach the database's service role and the AI
 * service are loaded here and nowhere earlier, so a shut entry never loads them.
 */
export async function assembleAnalysisParts(session: TrustedAgentSession): Promise<AnalysisParts> {
  const [context, repo, runner, workflow] = await Promise.all([
    import("./supabase-agent-context.server"),
    import("./supabase-agent-repo.server"),
    import("./ai-agent-runner.server"),
    import("./ai-agent-workflow"),
  ]);
  return {
    // Reads as the person: row-level security applies.
    contextProvider: new context.SupabaseAnalysisContextProvider(session.supabase),
    runner: new runner.GatewayAiRunner(),
    repo: new repo.SupabaseAgentRunRepository(),
    runWorkflow: workflow.runAnalysisWorkflow,
  };
}

/** Runs the workflow once for the person of `session`. Always answers; never throws, never retries. */
export async function executeAnalysis(
  session: TrustedAgentSession,
  parts: AnalysisParts,
): Promise<AnalysisEntryResult> {
  let result: WorkflowResult;
  try {
    result = await parts.runWorkflow(session.authUserId, {
      contextProvider: parts.contextProvider,
      runner: parts.runner,
      repo: parts.repo,
      model: ANALYSIS_WORKFLOW_MODEL,
    });
  } catch (error) {
    return toEntryFailure(error);
  }
  try {
    return toEntryResult(result);
  } catch {
    return analysisEntryUnknown();
  }
}

/**
 * The only way in. Takes the handler context of `requireSupabaseAuth` and nothing else: no user,
 * company, task, model or switch can be passed.
 */
export async function runAnalysisEntry(
  context: VerifiedRequestContext,
): Promise<AnalysisEntryResult> {
  if (!ANALYSIS_ENTRY_ENABLED || !ANALYSIS_IDENTITY_CHECK_DECIDED) return analysisEntryDisabled();

  let session: TrustedAgentSession;
  try {
    session = resolveAgentSession(context);
  } catch (error) {
    return toEntryFailure(error);
  }
  let parts: AnalysisParts;
  try {
    parts = await assembleAnalysisParts(session);
  } catch {
    // Nothing was sent anywhere: the parts could not even be made.
    return refused("not_started", MESSAGES.notStarted, false);
  }
  return executeAnalysis(session, parts);
}
