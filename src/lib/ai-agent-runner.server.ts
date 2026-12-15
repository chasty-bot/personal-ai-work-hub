// Stage E4-4-B: the real `AiRunner`. Server only; adds no entry point and is called by nothing yet.
// One request to the AI service per `run`, through the project's AI Gateway SDK, and never a second
// one: the SDK's own retries are switched off. No timer and no abort signal is set here: a request
// that is cut off still runs and is still charged, so the call is left to end by itself and the
// SDK's own errors are reported as they come.
// A run is reported `not_started` only when nothing was sent or the SDK itself says the request
// never began. Every other problem may have been charged. Nothing is logged, and no text of the
// request, the answer or the service's error leaves this file.
import { GatewayError, streamResponse } from "@lovable.dev/ai-gateway";

import {
  ANALYSIS_INSTRUCTIONS,
  ANALYSIS_PROMPT_VERSION,
  ANALYSIS_RESPONSE_SCHEMA,
  buildAnalysisInput,
} from "./ai-analysis";
import {
  AiRunnerError,
  type AiRunner,
  type AiRunnerErrorCode,
  type AiRunnerOutput,
} from "./ai-agent-runner";
import { collectResponse } from "./ai-connection";

/**
 * The only model this runner sends to. A guard, not a setting: the model is chosen where the
 * workflow is put together (`WorkflowDeps.model`) and arrives in `run`; any other value is refused
 * before a request exists.
 */
export const ANALYSIS_RUNNER_ACCEPTED_MODEL = "openai/gpt-6-astra" as const;

/** Fixed wording. The service's own error text is never passed on. */
export const AI_RUNNER_MESSAGES: Record<AiRunnerErrorCode, string> = {
  not_started: "AI 請求沒有送出",
  timed_out_in_flight: "AI 服務回應逾時，無法確認是否已計費",
  stream_aborted: "AI 回覆在傳送途中中斷，無法確認是否已計費",
  provider_error: "AI 服務發生錯誤，無法確認是否已計費",
};

function fail(code: AiRunnerErrorCode): AiRunnerError {
  return new AiRunnerError(code, AI_RUNNER_MESSAGES[code]);
}

/** The request did not come back with a stream. Only the SDK's own word makes it `not_started`. */
function beforeStream(error: unknown): AiRunnerError {
  if (error instanceof GatewayError) {
    if (error.outcome === "not_started") return fail("not_started");
    if (error.code === "timeout") return fail("timed_out_in_flight");
  }
  return fail("provider_error");
}

/** The answer had begun to arrive, so the request ran: never `not_started`, whatever is reported. */
function duringStream(error: unknown): AiRunnerError {
  if (error instanceof GatewayError && error.code === "timeout") return fail("timed_out_in_flight");
  return fail("stream_aborted");
}

export class GatewayAiRunner implements AiRunner {
  async run(payload: Parameters<AiRunner["run"]>[0]): Promise<AiRunnerOutput> {
    // Nothing has been sent yet, so these two refusals are proven to be free.
    if (payload.model !== ANALYSIS_RUNNER_ACCEPTED_MODEL) throw fail("not_started");
    if (payload.promptVersion !== ANALYSIS_PROMPT_VERSION) throw fail("not_started");

    let stream;
    try {
      stream = await streamResponse(
        {
          model: ANALYSIS_RUNNER_ACCEPTED_MODEL,
          instructions: ANALYSIS_INSTRUCTIONS,
          input: buildAnalysisInput(payload.inputSnapshot),
          text: {
            format: {
              type: "json_schema",
              name: "analysis_result",
              schema: ANALYSIS_RESPONSE_SCHEMA,
              strict: true,
            },
          },
        },
        { maxRetries: 0 },
      );
    } catch (error) {
      throw beforeStream(error);
    }

    let collected;
    try {
      collected = await collectResponse(stream);
    } catch (error) {
      throw duringStream(error);
    }
    // The stream ended without the service saying the answer was complete.
    if (!collected.completed) throw fail("stream_aborted");

    return {
      rawText: collected.text,
      inputTokens: collected.usage?.inputTokens ?? null,
      outputTokens: collected.usage?.outputTokens ?? null,
      // The streaming call cannot read the provider's HTTP request id.
      providerHttpRequestId: null,
      responseId: collected.requestId,
    };
  }
}
