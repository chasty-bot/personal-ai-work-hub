// Stage E4-4-I: the "AI 分析" block of the AI 助理 page. Client-safe: it imports the server
// function's declaration and the fixed result wording, never a server-only module.
//
// THE BLOCK IS SHUT. The page hands the panel a literal false for `open`, so the button is
// disabled and its click handler returns before doing anything. Nothing here opens the server:
// the two switches in `ai-agent-analysis.server.ts` decide that, and a call would only be told
// "尚未開放". Opening this block is a code change that needs the owner's separate approval.
//
// The browser sends nothing: no person, company, task, model or setting. What is shown comes
// from a fixed list of wording; text that is not on that list is never displayed.
import { useServerFn } from "@tanstack/react-start";
import { BrainCircuit } from "lucide-react";
import { useCallback, useState } from "react";

import { ToneBadge } from "@/components/badges";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { describeAnalysisResult } from "@/components/ai-analysis-entry-view";
import { analysisEntryUnknown, type AnalysisEntryResult } from "@/lib/ai-agent-analysis-entry";
import { runAiAnalysis } from "@/lib/ai-agent-analysis.functions";

export type AiAnalysisPanelState =
  { phase: "idle" } | { phase: "running" } | { phase: "done"; result: AnalysisEntryResult };

export function AiAnalysisPanel({
  open,
  state,
  onStart,
}: {
  /** False while the feature is not open: the button is disabled and does nothing. */
  open: boolean;
  state: AiAnalysisPanelState;
  onStart: () => void;
}) {
  const running = state.phase === "running";
  const shown = state.phase === "done" ? describeAnalysisResult(state.result) : null;
  // One analysis per visit to the page: after any result the button stays off. In particular a
  // result that is not known is never followed by a second try from here.
  const canStart = open && state.phase === "idle";

  return (
    <Card className="mb-6 min-w-0 shadow-(--shadow-card)">
      <CardHeader>
        <CardTitle className="flex flex-wrap items-center gap-2 text-base">
          <BrainCircuit className="h-4 w-4 text-primary" />
          AI 分析
          {open ? null : <ToneBadge tone="muted">尚未開放</ToneBadge>}
        </CardTitle>
        <CardDescription>
          由 AI 依去識別化的任務資料提出建議，建議會送到核准中心，核准後才會變更任務。這與上方的「AI
          連線測試」和「AI 分析資料預覽」是不同的功能。
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <Button
          type="button"
          disabled={!canStart}
          onClick={() => {
            if (!canStart) return;
            onStart();
          }}
        >
          {running ? "分析中…" : "開始 AI 分析"}
        </Button>
        {open ? null : (
          <p className="text-sm text-muted-foreground">
            這項功能尚未開放，按鈕目前無法使用，也不會送出任何請求或使用 AI 點數。
          </p>
        )}
        <div aria-live="polite" className="space-y-2">
          {running ? (
            <p className="text-sm text-muted-foreground">
              分析進行中，請不要關閉或重新整理頁面，也不要重複按下按鈕。
            </p>
          ) : null}
          {shown ? (
            <div className="space-y-2 rounded-md border bg-card px-3 py-2.5 text-sm">
              <p className="flex flex-wrap items-center gap-2">
                <ToneBadge tone={shown.tone}>{shown.label}</ToneBadge>
                <span className="min-w-0 break-words">{shown.message}</span>
              </p>
              {shown.status === "success" && shown.created !== null && shown.discarded !== null ? (
                <p className="tabular-nums text-muted-foreground">
                  新增建議 {shown.created} 筆，略過 {shown.discarded} 筆。
                </p>
              ) : null}
              {shown.status !== "success" && shown.status !== "disabled" ? (
                <p className="text-muted-foreground">
                  {shown.mayHaveBeenCharged
                    ? "這次請求可能已經使用 AI 點數。請先確認用量與執行紀錄，不要直接再試一次。"
                    : "這次沒有送出 AI 請求，不會使用 AI 點數。"}
                </p>
              ) : null}
            </div>
          ) : null}
        </div>
      </CardContent>
    </Card>
  );
}

/** What the AI 助理 page mounts. Calls nothing when it appears, and nothing while it is shut. */
export function AiAnalysisEntry() {
  // Gives a caller for the server function; making it sends no request.
  const callAnalysis = useServerFn(runAiAnalysis);
  const [state, setState] = useState<AiAnalysisPanelState>({ phase: "idle" });

  const start = useCallback(async () => {
    setState({ phase: "running" });
    let result: AnalysisEntryResult;
    try {
      // One call, no input, no retry.
      result = await callAnalysis();
    } catch {
      // The request itself failed: nothing is known about what ran.
      result = analysisEntryUnknown();
    }
    setState({ phase: "done", result });
  }, [callAnalysis]);

  // Shut: see the note at the top of this file.
  return <AiAnalysisPanel open={false} state={state} onStart={() => void start()} />;
}
