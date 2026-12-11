// Server-only: the single place that talks to the AI service. The key stays on the server.
import { GatewayError, streamResponse } from "@lovable.dev/ai-gateway";
import type { SupabaseClient } from "@supabase/supabase-js";

import type { Database } from "@/integrations/supabase/types";
import {
  AI_TEST_MODEL,
  AI_TEST_PROMPT,
  collectResponse,
  describeAiFailure,
  mayHaveBeenCharged,
  type AiConnectionResult,
} from "./ai-connection";

/**
 * Checked with the caller's own database identity, before any AI call: the person must be an
 * active member holding the separate analysis permission and have at least one company.
 */
export async function mayRunAnalysis(supabase: SupabaseClient<Database>): Promise<boolean> {
  const permission = await supabase.rpc("has_permission", { _key: "ai_analyze" });
  if (permission.error || permission.data !== true) return false;
  const companies = await supabase.rpc("user_company_ids");
  return !companies.error && (companies.data ?? []).length > 0;
}

/** One call with fixed fictional text. Never retried here: a failed call may already be charged. */
export async function runConnectionTest(): Promise<AiConnectionResult> {
  let runId: string | null = null;
  try {
    const stream = await streamResponse({
      model: AI_TEST_MODEL,
      input: AI_TEST_PROMPT,
      reasoning: { effort: "low" },
      max_output_tokens: 2000,
    });
    runId = stream.runId ?? null;
    const collected = await collectResponse(stream);
    if (!collected.completed || collected.text.trim() === "") {
      return {
        ok: false,
        code: "invalid_response",
        message: describeAiFailure("invalid_response", true),
        mayHaveBeenCharged: true,
        requestId: collected.requestId,
        runId,
      };
    }
    return {
      ok: true,
      text: collected.text.trim(),
      model: collected.model ?? AI_TEST_MODEL,
      usage: collected.usage,
      requestId: collected.requestId,
      runId,
    };
  } catch (error) {
    if (error instanceof GatewayError) {
      // toJSON() leaves out prompt content and credentials.
      console.error("[ai] connection test failed", error.toJSON());
      const charged = mayHaveBeenCharged(error.outcome);
      return {
        ok: false,
        code: error.code,
        message: describeAiFailure(error.code, charged),
        mayHaveBeenCharged: charged,
        requestId: error.ids?.requestId ?? error.ids?.logId ?? null,
        runId: error.ids?.runId ?? runId,
      };
    }
    console.error("[ai] connection test failed", error instanceof Error ? error.message : "unknown error");
    return {
      ok: false,
      code: "unknown",
      message: describeAiFailure("unknown", true),
      mayHaveBeenCharged: true,
      requestId: null,
      runId,
    };
  }
}
