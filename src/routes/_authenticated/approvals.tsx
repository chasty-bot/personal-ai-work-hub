import { createFileRoute } from "@tanstack/react-router";
import { Check, X } from "lucide-react";
import { toast } from "sonner";

import { ToneBadge } from "@/components/badges";
import { PageHeader } from "@/components/page-header";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { pageHead } from "@/lib/head";
import { useAppData } from "@/lib/store";
import { describeChange, formatDateTime } from "@/lib/task-rules";
import { SUGGESTION_TYPE_LABELS, type AiSuggestion } from "@/lib/types";

export const Route = createFileRoute("/_authenticated/approvals")({
  head: () => pageHead("AI 核准中心", "檢視 AI 提出的建議，由管理者選擇核准或拒絕。"),
  component: ApprovalsPage,
});

function SuggestionCard({ suggestion }: { suggestion: AiSuggestion }) {
  const { tasks, can, saving, decideSuggestion } = useAppData();
  const canApprove = can("ai_approve");
  const task = tasks.find((t) => t.id === suggestion.taskId);
  const pending = suggestion.status === "pending";

  return (
    <Card className="shadow-(--shadow-card)">
      <CardContent className="p-4 sm:p-5">
        <div className="flex flex-wrap items-center gap-2">
          <ToneBadge tone="info">{SUGGESTION_TYPE_LABELS[suggestion.type]}</ToneBadge>
          {suggestion.status === "approved" ? <ToneBadge tone="success">已核准</ToneBadge> : null}
          {suggestion.status === "rejected" ? <ToneBadge tone="danger">已拒絕</ToneBadge> : null}
          <span className="text-xs text-muted-foreground">{formatDateTime(suggestion.createdAt)}</span>
        </div>
        <h2 className="mt-2 text-base font-medium">{suggestion.title}</h2>
        <p className="mt-1 text-sm text-muted-foreground">{suggestion.reason}</p>
        <dl className="mt-3 grid gap-1 text-sm sm:grid-cols-[6rem_minmax(0,1fr)]">
          <dt className="text-muted-foreground">相關任務</dt>
          <dd>{task?.title ?? "任務已不存在"}</dd>
          <dt className="text-muted-foreground">核准後</dt>
          <dd>
            {suggestion.change
              ? `自動套用：${describeChange(suggestion.change)}`
              : "僅記錄核准結果，需手動處理"}
          </dd>
          {!pending && suggestion.decidedBy && suggestion.decidedAt ? (
            <>
              <dt className="text-muted-foreground">處理人</dt>
              <dd>
                {suggestion.decidedBy}・{formatDateTime(suggestion.decidedAt)}
              </dd>
            </>
          ) : null}
        </dl>
        {pending ? (
          <div className="mt-4 flex gap-2">
            <Button
              size="sm"
              disabled={!canApprove || saving}
              onClick={() => {
                void decideSuggestion(suggestion.id, true).then((result) => {
                  if (result !== null) toast.success("已核准建議", { description: result });
                });
              }}
            >
              <Check className="h-4 w-4" />
              核准
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={!canApprove || saving}
              onClick={() => {
                void decideSuggestion(suggestion.id, false).then((result) => {
                  if (result !== null) toast("已拒絕建議");
                });
              }}
            >
              <X className="h-4 w-4" />
              拒絕
            </Button>
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}

function ApprovalsPage() {
  const { suggestions, can } = useAppData();
  const pending = suggestions.filter((s) => s.status === "pending");
  const decided = suggestions
    .filter((s) => s.status !== "pending")
    .sort((a, b) => (b.decidedAt ?? "").localeCompare(a.decidedAt ?? ""));

  return (
    <div>
      <PageHeader title="AI 核准中心" description="AI 的建議需經核准後才會套用。" />
      {!can("ai_approve") ? (
        <p className="mb-4 rounded-md border bg-card px-3 py-2 text-sm text-muted-foreground">
          目前身分沒有核准 AI 建議的權限，僅能檢視。
        </p>
      ) : null}
      <Tabs defaultValue="pending">
        <TabsList>
          <TabsTrigger value="pending">待核准（{pending.length}）</TabsTrigger>
          <TabsTrigger value="decided">已處理（{decided.length}）</TabsTrigger>
        </TabsList>
        <TabsContent value="pending" className="space-y-4">
          {pending.length === 0 ? (
            <p className="py-10 text-center text-sm text-muted-foreground">目前沒有待核准的建議</p>
          ) : (
            pending.map((s) => <SuggestionCard key={s.id} suggestion={s} />)
          )}
        </TabsContent>
        <TabsContent value="decided" className="space-y-4">
          {decided.length === 0 ? (
            <p className="py-10 text-center text-sm text-muted-foreground">尚無已處理的建議</p>
          ) : (
            decided.map((s) => <SuggestionCard key={s.id} suggestion={s} />)
          )}
        </TabsContent>
      </Tabs>
    </div>
  );
}
