import { createServerFn } from "@tanstack/react-start";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { analysisEntryUnknown, type AnalysisEntryResult } from "./ai-agent-analysis-entry";

/**
 * Stage E4-4-C: the entry point of a real AI analysis. Shut for now: see
 * `ai-agent-analysis.server.ts`. Takes no input at all, so nothing a browser sends can name a
 * person, a company, a task or a model; who is asking comes from the sign-in session only.
 * No page calls it yet.
 */
export const runAiAnalysis = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<AnalysisEntryResult> => {
    try {
      const { runAnalysisEntry } = await import("./ai-agent-analysis.server");
      return await runAnalysisEntry(context);
    } catch {
      return analysisEntryUnknown();
    }
  });
