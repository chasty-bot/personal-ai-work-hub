// Stage E4-4-I: the "AI 分析" block of the AI 助理 page. Client-safe: it names the server
// function's declaration file and the fixed result wording, never a server-only module.
//
// THIS BLOCK CANNOT RUN AN ANALYSIS. Its button is always disabled and has no handler; the file
// holds no caller for the server function, no state and no flag that could turn the button on.
// Whether analysis is open is decided on the server only (`ai-agent-analysis.server.ts`).
// Making the button work is a later code change that needs the owner's explicit approval.
import { BrainCircuit } from "lucide-react";

import { describeAnalysisResult } from "@/components/ai-analysis-entry-view";
import { ToneBadge } from "@/components/badges";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import type { AnalysisEntryResult } from "@/lib/ai-agent-analysis-entry";
// Named here only so the server function is part of the application's build. Nothing is bound
// to a name, so nothing in this file can call it.
import "@/lib/ai-agent-analysis.functions";

/**
 * Shows one result with fixed wording only. Display only: it has no button and starts nothing.
 * Not mounted on any page yet; kept for the stage that opens analysis.
 */
export function AnalysisResultNotice({ result }: { result: AnalysisEntryResult }) {
  const shown = describeAnalysisResult(result);
  return (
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
  );
}

/** What the AI 助理 page mounts: a notice that analysis is not open, and a button that is off. */
export function AiAnalysisEntry() {
  return (
    <Card className="mb-6 min-w-0 shadow-(--shadow-card)">
      <CardHeader>
        <CardTitle className="flex flex-wrap items-center gap-2 text-base">
          <BrainCircuit className="h-4 w-4 text-primary" />
          AI 分析
          <ToneBadge tone="muted">尚未開放</ToneBadge>
        </CardTitle>
        <CardDescription>
          由 AI 依去識別化的任務資料提出建議，建議會送到核准中心，核准後才會變更任務。這與上方的「AI
          連線測試」和「AI 分析資料預覽」是不同的功能。
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <Button type="button" disabled>
          開始 AI 分析
        </Button>
        <p className="text-sm text-muted-foreground">
          這項功能尚未開放，按鈕目前無法使用，也不會送出任何請求或使用 AI 點數。
        </p>
      </CardContent>
    </Card>
  );
}
