import { createFileRoute, Link } from "@tanstack/react-router";
import {
  AlertTriangle,
  CalendarDays,
  CircleDashed,
  ClipboardCheck,
  Loader,
  RefreshCw,
} from "lucide-react";
import type { ComponentType, ReactNode } from "react";
import { z } from "zod";

import { PageHeader } from "@/components/page-header";
import { TaskList } from "@/components/task-list";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { pageHead } from "@/lib/head";
import { useAppData, useTaskStats } from "@/lib/store";
import { taipeiTimeLabel } from "@/lib/taipei-date";
import {
  formatDate,
  getTaskStats,
  getWorkloads,
  isOverdue,
  isTodayTask,
  PRIORITY_LIST_SIZE,
  rankOpenTasks,
} from "@/lib/task-rules";
import type { TaskSummary } from "@/lib/types";

const searchSchema = z.object({
  /** One organisation's id; left out for all the organisations the person may see. */
  org: z.string().optional(),
});

export const Route = createFileRoute("/_authenticated/")({
  validateSearch: searchSchema,
  head: () => pageHead("工作總覽", "今日任務、待處理、進行中、已逾期任務與完成率總覽。"),
  component: Index,
});

/** How many rows the today and overdue lists show before pointing to the full task list. */
const LIST_PREVIEW_SIZE = 10;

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

function StatsLoading({ rowsRead }: { rowsRead: number }) {
  return (
    <div className="space-y-6" aria-busy="true" aria-label="統計載入中">
      <p role="status" className="text-xs text-muted-foreground">
        統計載入中，讀完全部資料後才會顯示數字
        {rowsRead > 0 ? `・已讀取 ${rowsRead.toLocaleString("en-US")} 筆` : ""}
      </p>
      <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-5">
        {[0, 1, 2, 3, 4].map((i) => (
          <Skeleton key={i} className="h-24" />
        ))}
      </div>
      <Skeleton className="h-72" />
    </div>
  );
}

/** Shown instead of every number when the totals could not be read completely. */
function StatsError({ refresh, retrying }: { refresh: () => void; retrying: boolean }) {
  return (
    <div role="alert" className="rounded-lg border bg-card p-6 text-center">
      <h2 className="text-base font-semibold">統計資料無法完整載入</h2>
      <p className="mt-2 text-sm text-muted-foreground">
        為避免顯示不完整的數字，這裡暫時不顯示任何統計。請稍後再試一次。
      </p>
      <Button className="mt-4" onClick={refresh} disabled={retrying} aria-busy={retrying}>
        {retrying ? <Loader className="h-4 w-4 animate-spin" /> : null}
        {retrying ? "重新載入中…" : "重新載入"}
      </Button>
    </div>
  );
}

function Index() {
  const { today, companies, members } = useAppData();
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  // Only an organisation the person may see is accepted; anything else means "all".
  const scope = companies.find((c) => c.id === search.org) ?? null;
  const stats = useTaskStats(scope ? scope.id : null);
  const taskSearch = scope ? { company: scope.id } : {};

  return (
    <div>
      <PageHeader
        title="工作總覽"
        description={`${formatDate(today)}（台灣時間）・${scope ? scope.name : "全部可查看的公司與診所"}`}
        actions={
          <>
            <Select
              value={scope ? scope.id : "all"}
              onValueChange={(v) =>
                void navigate({ to: ".", replace: true, search: v === "all" ? {} : { org: v } })
              }
            >
              <SelectTrigger className="w-44 bg-card sm:w-56" aria-label="統計範圍">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">全部組織</SelectItem>
                {companies.map((c) => (
                  <SelectItem key={c.id} value={c.id}>
                    {c.name}
                    {c.active ? "" : "（已停用）"}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Button
              variant="outline"
              disabled={
                stats.status === "loading" ||
                (stats.status === "ready" && stats.refreshing) ||
                (stats.status === "error" && stats.retrying)
              }
              onClick={() => (stats.status === "loading" ? undefined : stats.refresh())}
            >
              <RefreshCw className="h-4 w-4" />
              重新整理
            </Button>
          </>
        }
      />
      {search.org !== undefined && !scope ? (
        <p
          role="status"
          className="mb-4 rounded-md border bg-card px-3 py-2 text-sm text-muted-foreground"
        >
          找不到指定的公司或診所，或目前身分無權查看，已改為顯示全部可查看的組織。
        </p>
      ) : null}

      {stats.status === "loading" ? (
        <StatsLoading rowsRead={stats.rowsRead} />
      ) : stats.status === "error" ? (
        <StatsError refresh={stats.refresh} retrying={stats.retrying} />
      ) : (
        <Overview
          tasks={stats.tasks}
          today={today}
          readAt={stats.readAt}
          refreshing={stats.refreshing}
          taskSearch={taskSearch}
          companies={scope ? [scope] : companies}
          memberIds={(scope ? members.filter((m) => m.companyIds.includes(scope.id)) : members).map(
            (m) => m.id,
          )}
        />
      )}
    </div>
  );
}

function Overview({
  tasks,
  today,
  readAt,
  refreshing,
  taskSearch,
  companies,
  memberIds,
}: {
  tasks: TaskSummary[];
  today: string;
  readAt: number;
  refreshing: boolean;
  taskSearch: { company?: string };
  companies: readonly { id: string; name: string; active: boolean }[];
  memberIds: string[];
}) {
  const { members } = useAppData();
  const stats = getTaskStats(tasks, today);
  const todayTasks = tasks.filter((t) => isTodayTask(t, today));
  const overdueTasks = tasks
    .filter((t) => isOverdue(t, today))
    .sort((a, b) => a.dueDate.localeCompare(b.dueDate));
  const priorityTasks = rankOpenTasks(tasks, today).slice(0, PRIORITY_LIST_SIZE);
  const workloads = getWorkloads(tasks, today, memberIds).filter(
    (w) => w.assigneeId !== "" || w.total > 0,
  );

  return (
    <div>
      {refreshing ? (
        <p
          role="status"
          className="mb-3 rounded-md border bg-card px-3 py-2 text-sm text-muted-foreground"
        >
          更新中…以下仍是 {taipeiTimeLabel(readAt)} 讀取的完整數字，讀完後會一次換成最新數字。
        </p>
      ) : null}
      <p className="mb-3 text-xs text-muted-foreground" aria-live="polite">
        統計時間 {taipeiTimeLabel(readAt)}・共 {stats.total}{" "}
        項任務。數字由逐頁讀取的完整資料計算並核對總筆數；讀取期間若有人異動資料，可能與資料庫當下略有差異。
      </p>

      <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-5">
        <Link to="/tasks" search={{ ...taskSearch, scope: "today" }} aria-label="查看今日任務">
          <StatCard
            label="今日任務"
            value={String(stats.today)}
            icon={CalendarDays}
            tone="text-primary"
          />
        </Link>
        <Link to="/tasks" search={{ ...taskSearch, status: "pending" }} aria-label="查看待處理任務">
          <StatCard
            label="待處理"
            value={String(stats.pending)}
            icon={CircleDashed}
            tone="text-muted-foreground"
          />
        </Link>
        <Link
          to="/tasks"
          search={{ ...taskSearch, status: "in_progress" }}
          aria-label="查看進行中任務"
        >
          <StatCard
            label="進行中"
            value={String(stats.inProgress)}
            icon={Loader}
            tone="text-info"
          />
        </Link>
        <Link to="/tasks" search={{ ...taskSearch, scope: "overdue" }} aria-label="查看已逾期任務">
          <StatCard
            label="已逾期"
            value={String(stats.overdue)}
            icon={AlertTriangle}
            tone="text-destructive"
          />
        </Link>
        <div className="col-span-2 lg:col-span-1">
          <StatCard
            label="完成率"
            value={`${stats.completionRate}%`}
            icon={ClipboardCheck}
            tone="text-success"
          >
            <Progress value={stats.completionRate} className="mt-3 h-1.5" aria-label="完成率" />
            <p className="mt-1.5 text-xs text-muted-foreground">
              已完成 {stats.done} / {stats.counted}（不含暫停 {stats.paused} 項）
            </p>
          </StatCard>
        </div>
      </div>

      <div className="mt-6 grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <Card className="shadow-(--shadow-card)">
            <CardHeader>
              <CardTitle className="text-base">優先任務</CardTitle>
              <CardDescription>
                未完成任務依「已逾期、優先程度、截止日、編號」排序的前 {PRIORITY_LIST_SIZE} 項
              </CardDescription>
            </CardHeader>
            <CardContent>
              <TaskList tasks={priorityTasks} empty="目前沒有未完成的任務" />
              <Button asChild variant="outline" className="mt-4 w-full">
                <Link to="/tasks" search={taskSearch}>
                  前往完整任務列表
                </Link>
              </Button>
            </CardContent>
          </Card>
          <Card className="shadow-(--shadow-card)">
            <CardHeader>
              <CardTitle className="text-base">今日任務</CardTitle>
              <CardDescription>今天截止且尚未完成的任務（不含暫停）</CardDescription>
            </CardHeader>
            <CardContent>
              <TaskList tasks={todayTasks.slice(0, LIST_PREVIEW_SIZE)} empty="今天沒有到期的任務" />
              {todayTasks.length > LIST_PREVIEW_SIZE ? (
                <Button asChild variant="ghost" className="mt-3 w-full">
                  <Link to="/tasks" search={{ ...taskSearch, scope: "today" }}>
                    查看全部 {todayTasks.length} 項
                  </Link>
                </Button>
              ) : null}
            </CardContent>
          </Card>
          <Card className="shadow-(--shadow-card)">
            <CardHeader>
              <CardTitle className="text-base">已逾期任務</CardTitle>
              <CardDescription>已過截止日期且尚未完成（不含暫停）</CardDescription>
            </CardHeader>
            <CardContent>
              <TaskList tasks={overdueTasks.slice(0, LIST_PREVIEW_SIZE)} empty="目前沒有逾期任務" />
              {overdueTasks.length > LIST_PREVIEW_SIZE ? (
                <Button asChild variant="ghost" className="mt-3 w-full">
                  <Link to="/tasks" search={{ ...taskSearch, scope: "overdue" }}>
                    查看全部 {overdueTasks.length} 項
                  </Link>
                </Button>
              ) : null}
            </CardContent>
          </Card>
        </div>

        <div className="space-y-6">
          <Card className="shadow-(--shadow-card)">
            <CardHeader>
              <CardTitle className="text-base">各公司／診所任務概況</CardTitle>
              <CardDescription>未完成 / 計入完成率的任務（不含暫停）</CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              {companies.map((company) => {
                const own = getTaskStats(
                  tasks.filter((t) => t.companyId === company.id),
                  today,
                );
                return (
                  <div key={company.id}>
                    <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-2 text-sm">
                      <span className="truncate">
                        {company.name}
                        {company.active ? "" : "（已停用）"}
                      </span>
                      <span className="tabular-nums text-muted-foreground">
                        {own.open} / {own.counted}
                      </span>
                    </div>
                    <Progress
                      value={own.completionRate}
                      className="mt-1.5 h-1.5"
                      aria-label={`${company.name} 完成率 ${own.completionRate}%`}
                    />
                  </div>
                );
              })}
            </CardContent>
          </Card>
          <Card className="shadow-(--shadow-card)">
            <CardHeader>
              <CardTitle className="text-base">未完成工作量</CardTitle>
              <CardDescription>每人未完成的任務數（不含已完成與暫停）</CardDescription>
            </CardHeader>
            <CardContent>
              {workloads.length === 0 ? (
                <p className="py-6 text-center text-sm text-muted-foreground">
                  目前沒有可顯示的人員
                </p>
              ) : (
                <ul className="divide-y">
                  {workloads.map((w) => (
                    <li
                      key={w.assigneeId}
                      className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 py-2 text-sm first:pt-0 last:pb-0"
                    >
                      <span className="truncate">
                        {w.assigneeId === ""
                          ? "未指派"
                          : (members.find((m) => m.id === w.assigneeId)?.name ?? "其他人員")}
                      </span>
                      <span className="tabular-nums text-muted-foreground">
                        {w.open} 項{w.overdue > 0 ? `・逾期 ${w.overdue}` : ""}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
