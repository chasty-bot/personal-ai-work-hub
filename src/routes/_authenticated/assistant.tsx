import { createFileRoute } from "@tanstack/react-router";
import { AlarmClock, BarChart3, Info, ListOrdered, PlugZap, Sparkles, TriangleAlert, Users } from "lucide-react";
import { useState } from "react";

import { PriorityBadge, ToneBadge } from "@/components/badges";
import { PageHeader } from "@/components/page-header";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import type { AiConnectionResult } from "@/lib/ai-connection";
import { pageHead } from "@/lib/head";
import { useAppData } from "@/lib/store";
import {
  DUE_SOON_DAYS,
  HIGH_STALLED_DAYS,
  STALE_DAYS,
  WORKLOAD_WINDOW_DAYS,
  daysOverdue,
  formatDate,
  getProgress,
  getTaskAlerts,
  getTaskStats,
  getWorkloads,
  isOverdue,
  isTodayTask,
  rankOpenTasks,
} from "@/lib/task-rules";
import { ALERT_LABELS, type AlertKind } from "@/lib/types";

const ALERT_TONES: Record<AlertKind, "danger" | "warning" | "muted"> = {
  overdue: "danger",
  high_stalled: "danger",
  due_soon: "warning",
  stale: "muted",
};
const th = "px-3 py-2 text-left font-medium whitespace-nowrap";
const td = "px-3 py-2.5 tabular-nums whitespace-nowrap";

export const Route = createFileRoute("/_authenticated/assistant")({
  head: () => pageHead("AI 助理", "今日工作摘要、逾期提醒與工作優先順序建議。"),
  component: AssistantPage,
});

function AssistantPage() {
  const { tasks, members, companies, today, can } = useAppData();
  const stats = getTaskStats(tasks, today);
  const overdue = tasks
    .filter((t) => isOverdue(t, today))
    .sort((a, b) => a.dueDate.localeCompare(b.dueDate));
  const ranked = rankOpenTasks(tasks, today).slice(0, 6);
  const dueToday = tasks.filter((t) => isTodayTask(t, today) && t.status !== "done");
  const review = tasks.filter((t) => t.status === "review").length;
  const name = (id: string) => members.find((m) => m.id === id)?.name ?? "未指派";
  const company = (id: string) => companies.find((c) => c.id === id)?.name ?? "未指定公司";
  const alerts = getTaskAlerts(tasks, today);
  const workloads = getWorkloads(tasks, today, members.map((m) => m.id));
  const progress = companies.map((c) => ({
    company: c,
    numbers: getProgress(
      tasks.filter((t) => t.companyId === c.id),
      today,
    ),
  }));

  return (
    <div>
      <PageHeader title="AI 助理" description="協助你掌握今天的工作重點。" />
      <p className="mb-6 flex items-start gap-2 rounded-md border bg-card px-3 py-2.5 text-sm text-muted-foreground">
        <Info className="mt-0.5 h-4 w-4 shrink-0 text-info" />
        目前內容是依任務資料自動整理的預覽，尚未串接 AI。串接後，這裡會顯示 AI 產生的摘要與建議。
      </p>

      {can("ai_analyze") ? <AiConnectionTest /> : null}

      <div className="grid gap-6 lg:grid-cols-2">
        <Card className="min-w-0 shadow-(--shadow-card) lg:col-span-2">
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

        <Card className="min-w-0 shadow-(--shadow-card)">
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

        <Card className="min-w-0 shadow-(--shadow-card)">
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

        <Card className="min-w-0 shadow-(--shadow-card) lg:col-span-2">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <BarChart3 className="h-4 w-4 text-primary" />
              各公司任務進度
            </CardTitle>
            <CardDescription>
              即將到期：今天起 {DUE_SOON_DAYS} 天內到期且尚未完成
            </CardDescription>
          </CardHeader>
          <CardContent>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="border-b text-xs text-muted-foreground">
                  <tr>
                    <th className={th}>公司／診所</th>
                    <th className={th}>待處理</th>
                    <th className={th}>進行中</th>
                    <th className={th}>待確認</th>
                    <th className={th}>已完成</th>
                    <th className={th}>暫停</th>
                    <th className={th}>已逾期</th>
                    <th className={th}>即將到期</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {progress.map(({ company: c, numbers: n }) => (
                    <tr key={c.id}>
                      <td className="px-3 py-2.5 font-medium whitespace-nowrap">{c.name}</td>
                      <td className={td}>{n.pending}</td>
                      <td className={td}>{n.inProgress}</td>
                      <td className={td}>{n.review}</td>
                      <td className={td}>{n.done}</td>
                      <td className={td}>{n.paused}</td>
                      <td className={n.overdue > 0 ? `${td} font-medium text-destructive` : td}>{n.overdue}</td>
                      <td className={n.dueSoon > 0 ? `${td} font-medium text-warning` : td}>{n.dueSoon}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>

        <Card className="min-w-0 shadow-(--shadow-card) lg:col-span-2">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <TriangleAlert className="h-4 w-4 text-warning" />
              異常預警
            </CardTitle>
            <CardDescription>
              依固定規則判斷：已過截止日；{DUE_SOON_DAYS} 天內到期；{STALE_DAYS} 天以上沒有更新；優先程度高但{" "}
              {HIGH_STALLED_DAYS} 天沒有進展。每筆都列出判斷依據。
            </CardDescription>
          </CardHeader>
          <CardContent>
            {alerts.length === 0 ? (
              <p className="py-4 text-center text-sm text-muted-foreground">目前沒有符合預警規則的任務</p>
            ) : (
              <ul className="divide-y">
                {alerts.map((a) => (
                  <li
                    key={`${a.task.id}-${a.kind}`}
                    className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-3 py-3 first:pt-0 last:pb-0"
                  >
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium">{a.task.title}</p>
                      <p className="text-xs text-muted-foreground">
                        {company(a.task.companyId)}・{name(a.task.assigneeId)}
                      </p>
                      <p className="mt-1 text-xs">依據：{a.basis}</p>
                    </div>
                    <ToneBadge tone={ALERT_TONES[a.kind]}>{ALERT_LABELS[a.kind]}</ToneBadge>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>

        <Card className="min-w-0 shadow-(--shadow-card) lg:col-span-2">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <Users className="h-4 w-4 text-info" />
              人員工作負荷
            </CardTitle>
            <CardDescription>
              依您可檢視的任務與人員統計；分配總數包含所有狀態。系統沒有工時或難度資料，數量多不代表工作量一定較重。
            </CardDescription>
          </CardHeader>
          <CardContent>
            {workloads.length === 0 ? (
              <p className="py-4 text-center text-sm text-muted-foreground">目前沒有可檢視的人員或任務</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="border-b text-xs text-muted-foreground">
                    <tr>
                      <th className={th}>人員</th>
                      <th className={th}>分配總數</th>
                      <th className={th}>待處理／進行中／待確認</th>
                      <th className={th}>已完成</th>
                      <th className={th}>暫停</th>
                      <th className={th}>已逾期</th>
                      <th className={th}>{WORKLOAD_WINDOW_DAYS} 天內到期</th>
                      <th className={th}>備註</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {workloads.map((w) => (
                      <tr key={w.assigneeId}>
                        <td className="px-3 py-2.5 font-medium whitespace-nowrap">{name(w.assigneeId)}</td>
                        <td className={td}>{w.total}</td>
                        <td className={td}>{w.open}</td>
                        <td className={td}>{w.done}</td>
                        <td className={td}>{w.paused}</td>
                        <td className={w.overdue > 0 ? `${td} font-medium text-destructive` : td}>{w.overdue}</td>
                        <td className={td}>{w.dueWithinWeek}</td>
                        <td className="px-3 py-2.5 whitespace-nowrap">
                          {w.uneven ? <ToneBadge tone="warning">分配可能不均</ToneBadge> : null}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <p className="mt-3 text-xs text-muted-foreground">
              「分配可能不均」：待處理、進行中與待確認的合計數達可檢視人員平均的 2 倍，且至少多 3 項；已完成與暫停不納入預警。
            </p>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

/** Stage A only: proves the server can reach AI. Runs on the button, never when the page opens. */
function AiConnectionTest() {
  const { testAiConnection } = useAppData();
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<AiConnectionResult | null>(null);

  const run = async () => {
    setRunning(true);
    setResult(await testAiConnection());
    setRunning(false);
  };

  return (
    <Card className="mb-6 min-w-0 shadow-(--shadow-card)">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <PlugZap className="h-4 w-4 text-primary" />
          AI 連線測試
        </CardTitle>
        <CardDescription>
          只送出一句虛構的測試文字，不包含任何任務、人員或公司資料。每按一次會使用少量 AI 點數；開啟或重新整理頁面不會呼叫
          AI。
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <Button onClick={() => void run()} disabled={running}>
          {running ? "測試中…" : "測試 AI 連線"}
        </Button>
        {result ? (
          <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1.5 text-sm" aria-live="polite">
            <dt className="text-muted-foreground">結果</dt>
            <dd className={result.ok ? "font-medium" : "font-medium text-destructive"}>
              {result.ok ? "連線成功" : result.message}
            </dd>
            {result.ok ? (
              <>
                <dt className="text-muted-foreground">AI 回覆</dt>
                <dd className="break-words">{result.text}</dd>
                <dt className="text-muted-foreground">模型</dt>
                <dd className="break-words">{result.model}</dd>
                <dt className="text-muted-foreground">用量</dt>
                <dd className="tabular-nums">
                  {result.usage
                    ? `輸入 ${result.usage.inputTokens}、輸出 ${result.usage.outputTokens}、合計 ${result.usage.totalTokens} token`
                    : "這次回覆沒有附上用量"}
                </dd>
              </>
            ) : null}
            {result.requestId ? (
              <>
                <dt className="text-muted-foreground">請求編號</dt>
                <dd className="break-all font-mono text-xs">{result.requestId}</dd>
              </>
            ) : null}
          </dl>
        ) : null}
      </CardContent>
    </Card>
  );
}
