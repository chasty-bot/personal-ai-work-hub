import { createFileRoute, Link } from "@tanstack/react-router";
import { AlertTriangle, CalendarDays, CircleDashed, ClipboardCheck, Loader } from "lucide-react";
import type { ComponentType, ReactNode } from "react";

import { PageHeader } from "@/components/page-header";
import { TaskList } from "@/components/task-list";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { pageHead } from "@/lib/head";
import { useAppData } from "@/lib/store";
import { formatDate, getTaskStats, isOverdue, isTodayTask } from "@/lib/task-rules";

export const Route = createFileRoute("/_authenticated/")({
  head: () => pageHead("Dashboard", "今日任務、待處理、進行中、已逾期任務與完成率總覽。"),
  component: Index,
});

function StatCard({
  label,
  value,
  icon: Icon,
  tone,
  children,
}: {
  label: string;
  value: string;
  icon: ComponentType<{ className?: string }>;
  tone: string;
  children?: ReactNode;
}) {
  return (
    <Card className="h-full shadow-(--shadow-card) transition-colors hover:border-ring/50">
      <CardContent className="p-4 sm:p-5">
        <div className="flex items-center justify-between gap-2">
          <p className="text-sm text-muted-foreground">{label}</p>
          <Icon className={`h-4 w-4 shrink-0 ${tone}`} />
        </div>
        <p className="mt-2 text-3xl font-semibold tabular-nums tracking-tight">{value}</p>
        {children}
      </CardContent>
    </Card>
  );
}

function Index() {
  const { tasks, today, companies, suggestions } = useAppData();
  const stats = getTaskStats(tasks, today);
  const todayTasks = tasks.filter((t) => isTodayTask(t, today));
  const overdueTasks = tasks
    .filter((t) => isOverdue(t, today))
    .sort((a, b) => a.dueDate.localeCompare(b.dueDate));
  const pendingApprovals = suggestions.filter((s) => s.status === "pending").length;

  return (
    <div>
      <PageHeader title="Dashboard" description={`${formatDate(today)}・共 ${stats.total} 項任務`} />

      <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-5">
        <Link to="/tasks" search={{ scope: "today" }} aria-label="查看今日任務">
          <StatCard label="今日任務" value={String(stats.today)} icon={CalendarDays} tone="text-primary" />
        </Link>
        <Link to="/tasks" search={{ status: "pending" }} aria-label="查看待處理任務">
          <StatCard label="待處理" value={String(stats.pending)} icon={CircleDashed} tone="text-muted-foreground" />
        </Link>
        <Link to="/tasks" search={{ status: "in_progress" }} aria-label="查看進行中任務">
          <StatCard label="進行中" value={String(stats.inProgress)} icon={Loader} tone="text-info" />
        </Link>
        <Link to="/tasks" search={{ scope: "overdue" }} aria-label="查看已逾期任務">
          <StatCard label="已逾期" value={String(stats.overdue)} icon={AlertTriangle} tone="text-destructive" />
        </Link>
        <div className="col-span-2 lg:col-span-1">
          <StatCard label="完成率" value={`${stats.completionRate}%`} icon={ClipboardCheck} tone="text-success">
            <Progress value={stats.completionRate} className="mt-3 h-1.5" aria-label="完成率" />
            <p className="mt-1.5 text-xs text-muted-foreground">
              已完成 {stats.done} / {stats.total}
            </p>
          </StatCard>
        </div>
      </div>

      <div className="mt-6 grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <Card className="shadow-(--shadow-card)">
            <CardHeader>
              <CardTitle className="text-base">今日任務</CardTitle>
              <CardDescription>今天開始或今天截止的任務</CardDescription>
            </CardHeader>
            <CardContent>
              <TaskList tasks={todayTasks} empty="今天沒有排定的任務" />
            </CardContent>
          </Card>
          <Card className="shadow-(--shadow-card)">
            <CardHeader>
              <CardTitle className="text-base">已逾期任務</CardTitle>
              <CardDescription>已過截止日期且尚未完成</CardDescription>
            </CardHeader>
            <CardContent>
              <TaskList tasks={overdueTasks} empty="目前沒有逾期任務" />
            </CardContent>
          </Card>
        </div>

        <div className="space-y-6">
          <Card className="shadow-(--shadow-card)">
            <CardHeader>
              <CardTitle className="text-base">各公司任務概況</CardTitle>
              <CardDescription>未完成 / 全部</CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              {companies.map((company) => {
                const all = tasks.filter((t) => t.companyId === company.id);
                const done = all.filter((t) => t.status === "done").length;
                const rate = all.length === 0 ? 0 : Math.round((done / all.length) * 100);
                return (
                  <div key={company.id}>
                    <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-2 text-sm">
                      <span className="truncate">{company.name}</span>
                      <span className="tabular-nums text-muted-foreground">
                        {all.length - done} / {all.length}
                      </span>
                    </div>
                    <Progress value={rate} className="mt-1.5 h-1.5" aria-label={`${company.name} 完成率`} />
                  </div>
                );
              })}
            </CardContent>
          </Card>
          <Card className="shadow-(--shadow-card)">
            <CardHeader>
              <CardTitle className="text-base">AI 待核准建議</CardTitle>
              <CardDescription>
                {pendingApprovals > 0
                  ? `有 ${pendingApprovals} 項建議等待核准`
                  : "目前沒有待核准的建議"}
              </CardDescription>
            </CardHeader>
            <CardContent>
              <Button asChild variant="outline" className="w-full">
                <Link to="/approvals">前往 AI 核准中心</Link>
              </Button>
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
