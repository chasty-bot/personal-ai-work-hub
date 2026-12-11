import { createFileRoute } from "@tanstack/react-router";
import { AlarmClock, Info, ListOrdered, Sparkles } from "lucide-react";

import { PriorityBadge } from "@/components/badges";
import { PageHeader } from "@/components/page-header";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { pageHead } from "@/lib/head";
import { useAppData } from "@/lib/store";
import { daysOverdue, formatDate, getTaskStats, isOverdue, isTodayTask, rankOpenTasks } from "@/lib/task-rules";

export const Route = createFileRoute("/_authenticated/assistant")({
  head: () => pageHead("AI 助理", "今日工作摘要、逾期提醒與工作優先順序建議。"),
  component: AssistantPage,
});

function AssistantPage() {
  const { tasks, members, companies, today } = useAppData();
  const stats = getTaskStats(tasks, today);
  const overdue = tasks
    .filter((t) => isOverdue(t, today))
    .sort((a, b) => a.dueDate.localeCompare(b.dueDate));
  const ranked = rankOpenTasks(tasks, today).slice(0, 6);
  const dueToday = tasks.filter((t) => isTodayTask(t, today) && t.status !== "done");
  const review = tasks.filter((t) => t.status === "review").length;
  const name = (id: string) => members.find((m) => m.id === id)?.name ?? "未指派";
  const company = (id: string) => companies.find((c) => c.id === id)?.name ?? "未指定公司";

  return (
    <div>
      <PageHeader title="AI 助理" description="協助你掌握今天的工作重點。" />
      <p className="mb-6 flex items-start gap-2 rounded-md border bg-card px-3 py-2.5 text-sm text-muted-foreground">
        <Info className="mt-0.5 h-4 w-4 shrink-0 text-info" />
        目前內容是依任務資料自動整理的預覽，尚未串接 AI。串接後，這裡會顯示 AI 產生的摘要與建議。
      </p>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card className="shadow-(--shadow-card) lg:col-span-2">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <Sparkles className="h-4 w-4 text-primary" />
              今日工作摘要
            </CardTitle>
            <CardDescription>{formatDate(today)}</CardDescription>
          </CardHeader>
          <CardContent>
            <ul className="list-disc space-y-1.5 pl-5 text-sm leading-relaxed">
              <li>
                今天有 <strong>{dueToday.length}</strong> 項任務需要處理
                {dueToday.length > 0 ? `：${dueToday.map((t) => t.title).join("、")}。` : "。"}
              </li>
              <li>
                目前有 <strong>{stats.overdue}</strong> 項任務已逾期、
                <strong>{stats.inProgress}</strong> 項進行中、<strong>{stats.pending}</strong> 項待處理。
              </li>
              <li>
                有 <strong>{review}</strong> 項任務等待確認，整體完成率為{" "}
                <strong>{stats.completionRate}%</strong>。
              </li>
            </ul>
          </CardContent>
        </Card>

        <Card className="shadow-(--shadow-card)">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <AlarmClock className="h-4 w-4 text-destructive" />
              逾期提醒
            </CardTitle>
            <CardDescription>已過截止日期且尚未完成的任務</CardDescription>
          </CardHeader>
          <CardContent>
            {overdue.length === 0 ? (
              <p className="py-4 text-center text-sm text-muted-foreground">目前沒有逾期任務</p>
            ) : (
              <ul className="divide-y">
                {overdue.map((t) => (
                  <li
                    key={t.id}
                    className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 py-3 first:pt-0 last:pb-0"
                  >
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium">{t.title}</p>
                      <p className="truncate text-xs text-muted-foreground">
                        {company(t.companyId)}・{name(t.assigneeId)}
                      </p>
                    </div>
                    <span className="shrink-0 text-sm font-medium text-destructive">
                      逾期 {daysOverdue(t, today)} 天
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>

        <Card className="shadow-(--shadow-card)">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <ListOrdered className="h-4 w-4 text-info" />
              工作優先順序建議
            </CardTitle>
            <CardDescription>逾期優先，其次依優先程度與截止日期排序</CardDescription>
          </CardHeader>
          <CardContent>
            {ranked.length === 0 ? (
              <p className="py-4 text-center text-sm text-muted-foreground">目前沒有未完成的任務</p>
            ) : (
              <ol className="divide-y">
                {ranked.map((t, index) => (
                  <li
                    key={t.id}
                    className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-3 py-3 first:pt-0 last:pb-0"
                  >
                    <span className="flex h-6 w-6 items-center justify-center rounded-full bg-muted text-xs font-medium tabular-nums">
                      {index + 1}
                    </span>
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium">{t.title}</p>
                      <p className="truncate text-xs text-muted-foreground">
                        {isOverdue(t, today)
                          ? `已逾期 ${daysOverdue(t, today)} 天`
                          : `截止 ${formatDate(t.dueDate)}`}
                        ・{name(t.assigneeId)}
                      </p>
                    </div>
                    <PriorityBadge priority={t.priority} />
                  </li>
                ))}
              </ol>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
