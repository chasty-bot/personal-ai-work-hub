// Stage E4-2: the one call to AI, behind an interface so the workflow can be tested without it.
// The real runner (`@lovable.dev/ai-gateway`) is E4-4; until then only test mocks implement this.
import type { AnalysisSnapshot } from "./ai-snapshot";

/**
 * - `not_started`: the service proved the request never began. The only case known to be free.
 * - everything else: the request may have run and may have been charged.
 */
export type AiRunnerErrorCode =
  "not_started" | "timed_out_in_flight" | "stream_aborted" | "provider_error";

/** What is known about usage. `null` means not known; it is never replaced with 0. */
export interface AiRunnerBilling {
  inputTokens: number | null;
  outputTokens: number | null;
  /**
   * The request id from the provider's HTTP response header, and nothing else. The current
   * streaming call cannot read it, so the real runner passes null for now.
   */
  providerHttpRequestId: string | null;
  /** The id of the answer object (`resp_...`). Kept apart: it is never saved as a request id. */
  responseId: string | null;
}

export interface AiRunnerOutput extends AiRunnerBilling {
  rawText: string;
}

export class AiRunnerError extends Error {
  readonly code: AiRunnerErrorCode;
  /** False only for `not_started`; it cannot be set separately. */
  readonly mayHaveBeenCharged: boolean;
  readonly billing: AiRunnerBilling;

  constructor(code: AiRunnerErrorCode, message: string, billing: Partial<AiRunnerBilling> = {}) {
    super(message);
    this.name = "AiRunnerError";
    this.code = code;
    this.mayHaveBeenCharged = code !== "not_started";
    this.billing = {
      inputTokens: billing.inputTokens ?? null,
      outputTokens: billing.outputTokens ?? null,
      providerHttpRequestId: billing.providerHttpRequestId ?? null,
      responseId: billing.responseId ?? null,
    };
  }
}

export interface AiRunner {
  /** Called at most once per run. Implementations must not retry. */
  run(payload: {
    model: string;
    promptVersion: string;
    inputSnapshot: AnalysisSnapshot;
  }): Promise<AiRunnerOutput>;
}
