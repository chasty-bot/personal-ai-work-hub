import { createServerFn } from "@tanstack/react-start";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { describeAiFailure, type AiConnectionResult } from "./ai-connection";
import { AI_DISABLED_MESSAGE, AI_FEATURES_ENABLED } from "./ai-features";
import type { SnapshotPreviewResult } from "./ai-snapshot";

/**
 * Stage A connection test. Takes no input from the browser: the text sent to AI is fixed and
 * fictional, and who may run it is decided by the database for the signed-in person.
 */
export const testAiConnection = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<AiConnectionResult> => {
    if (!AI_FEATURES_ENABLED) {
      return {
        ok: false,
        code: "not_allowed",
        message: AI_DISABLED_MESSAGE,
        mayHaveBeenCharged: false,
        requestId: null,
        runId: null,
      };
    }
    const { mayRunAnalysis, runConnectionTest } = await import("./ai-agent.server");
    if (!(await mayRunAnalysis(context.supabase))) {
      return {
        ok: false,
        code: "not_allowed",
        message: describeAiFailure("not_allowed", false),
        mayHaveBeenCharged: false,
        requestId: null,
        runId: null,
      };
    }
    return runConnectionTest();
  });

/**
 * Stage B preview of the data AI analysis would receive. Calls no AI. Takes no input: the rows
 * come from the caller's own database access and the codes are made on the server.
 */
export const previewAnalysisSnapshot = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<SnapshotPreviewResult> => {
    if (!AI_FEATURES_ENABLED) return { ok: false, message: AI_DISABLED_MESSAGE };
    const { mayRunAnalysis } = await import("./ai-agent.server");
    if (!(await mayRunAnalysis(context.supabase))) {
      return { ok: false, message: describeAiFailure("not_allowed", false) };
    }
    try {
      const { loadAnalysisData } = await import("./ai-snapshot.server");
      // Only the preview part leaves the server: no code-to-id key, no company ids.
      return { ok: true, ...(await loadAnalysisData(context.supabase)).preview };
    } catch (error) {
      console.error("[ai] snapshot preview failed", error instanceof Error ? error.message : "unknown error");
      return { ok: false, message: "無法讀取任務資料，請稍後再試" };
    }
  });
