import { createServerFn } from "@tanstack/react-start";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { describeAiFailure, type AiConnectionResult } from "./ai-connection";

/**
 * Stage A connection test. Takes no input from the browser: the text sent to AI is fixed and
 * fictional, and who may run it is decided by the database for the signed-in person.
 */
export const testAiConnection = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<AiConnectionResult> => {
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
