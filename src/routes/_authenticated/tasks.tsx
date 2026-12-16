import { createFileRoute } from "@tanstack/react-router";
import { Pencil, Plus, Search, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { z } from "zod";

import { PriorityBadge, StatusBadge } from "@/components/badges";
import { DemoBadge, DemoSourceNote } from "@/components/demo-badge";
import { PageHeader } from "@/components/page-header";
import { TaskFormDialog } from "@/components/task-form-dialog";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { clampPageSize, TASK_PAGE_SIZE_DEFAULT, TASK_PAGE_SIZE_MAX } from "@/lib/data-access";
import { pageHead } from "@/lib/head";
import { useAppData, useTaskPage } from "@/lib/store";
import { companiesForNewTask, formatDate, isOverdue } from "@/lib/task-rules";
import {
  PRIORITIES,
  PRIORITY_LABELS,
  STATUS_LABELS,
  TASK_STATUSES,
  type Priority,
  type Task,
  type TaskStatus,
} from "@/lib/types";

const searchSchema = z.object({
  q: z.string().optional(),
  status: z.string().optional(),
  company: z.string().optional(),
  priority: z.string().optional(),
  scope: z.string().optional(),
  /** 1-based page of the list; the database does the paging. */
  page: z.number().default(1).catch(1),
  /** Rows per page: 50 unless stated, never more than 100. */
  size: z.number().default(TASK_PAGE_SIZE_DEFAULT).catch(TASK_PAGE_SIZE_DEFAULT),
});

export const Route = createFileRoute("/_authenticated/tasks")({
  validateSearch: searchSchema,
  head: () => pageHead("任務管理", "新增、編輯、刪除與篩選各公司及診所的行政任務。"),
  component: TasksPage,
});

type FilterKey = "q" | "status" | "company" | "priority" | "scope";

function TasksPage() {
  const { companies, members, today, can, deleteTask } = useAppData();
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const [editing, setEditing] = useState<Task | "new" | null>(null);
  const [deleting, setDeleting] = useState<Task | null>(null);
  // Typed text is sent to the database a moment after typing stops, not on every key.
  const [term, setTerm] = useState(search.q ?? "");

  const canEdit = can("task_edit");
  const canDelete = can("task_delete");
  const canAdd = canEdit && companiesForNewTask(companies).length > 0;

  // Any filter change starts again from the first page.
  const setFilter = (key: FilterKey, value: string) =>
    void navigate({
      to: ".",
      replace: true,
      search: (prev) => ({
        ...prev,
        [key]: value === "" || value === "all" ? undefined : value,
        page: 1,
      }),
    });

  useEffect(() => {
    if (term === (search.q ?? "")) return;
    const timer = setTimeout(() => setFilter("q", term), 300);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only the typed text restarts the wait
  }, [term]);

  const pageSize = clampPageSize(search.size);
  const page = Number.isInteger(search.page) && search.page > 0 ? search.page : 1;
  // Only values the page itself offers reach the database; anything else in the address is ignored.
  const list = useTaskPage({
    q: search.q ?? "",
    status: TASK_STATUSES.find((s) => s === search.status) ?? null,
    companyId: companies.find((c) => c.id === search.company)?.id ?? null,
    priority: PRIORITIES.find((p) => p === search.priority) ?? null,
    scope: search.scope === "today" || search.scope === "overdue" ? search.scope : null,
    today,
    page,
    pageSize,
  });
  const total = list.status === "ready" ? list.page.total : 0;
  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  const rows = list.status === "ready" ? list.page.rows : [];
  const goToPage = (next: number) =>
    void navigate({ to: ".", replace: true, search: (prev) => ({ ...prev, page: next }) });

  // A page past the end (rows were removed, or the address was typed) falls back to the last one.
  useEffect(() => {
    if (list.status === "ready" && !list.refreshing && page > pageCount) goToPage(pageCount);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reacts to the list result only
  }, [list.status, page, pageCount]);

  const hasFilters = Boolean(
    search.q || search.status || search.company || search.priority || search.scope,
  );

  return (
    <div>
      <PageHeader
        title="任務管理"
        description={
          list.status === "ready"
            ? `符合條件共 ${total} 項・第 ${Math.min(page, pageCount)} / ${pageCount} 頁（每頁 ${pageSize} 項）`
            : list.status === "error"
              ? "任務清單載入失敗"
              : "載入中…"
        }
        actions={
          <Button
            onClick={() => setEditing("new")}
            disabled={!canAdd}
            title={canEdit && !canAdd ? "沒有啟用中的公司或診所可新增任務" : undefined}
          >
            <Plus className="h-4 w-4" />
            新增任務
          </Button>
        }
      />
      {!canEdit ? (
        <p className="mb-4 rounded-md border bg-card px-3 py-2 text-sm text-muted-foreground">
          目前身分沒有新增與編輯任務的權限，僅能檢視。
        </p>
      ) : null}

      <div className="mb-4 grid grid-cols-2 gap-2 lg:grid-cols-[minmax(0,1fr)_repeat(4,9.5rem)_auto]">
        <div className="relative col-span-2 lg:col-span-1">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            aria-label="搜尋任務"
            placeholder="搜尋任務名稱、分類或備註"
            className="bg-card pl-8"
            value={term}
            onChange={(e) => setTerm(e.target.value)}
          />
        </div>
        <Select value={search.scope ?? "all"} onValueChange={(v) => setFilter("scope", v)}>
          <SelectTrigger className="bg-card" aria-label="篩選範圍">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">全部範圍</SelectItem>
            <SelectItem value="today">今日任務</SelectItem>
            <SelectItem value="overdue">已逾期</SelectItem>
          </SelectContent>
        </Select>
        <Select value={search.status ?? "all"} onValueChange={(v) => setFilter("status", v)}>
          <SelectTrigger className="bg-card" aria-label="篩選狀態">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">全部狀態</SelectItem>
            {TASK_STATUSES.map((s) => (
              <SelectItem key={s} value={s}>
                {STATUS_LABELS[s]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select value={search.company ?? "all"} onValueChange={(v) => setFilter("company", v)}>
          <SelectTrigger className="bg-card" aria-label="篩選公司">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">全部公司</SelectItem>
            {companies.map((c) => (
              <SelectItem key={c.id} value={c.id}>
                {c.name}
                {c.active ? "" : "（已停用）"}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select value={search.priority ?? "all"} onValueChange={(v) => setFilter("priority", v)}>
          <SelectTrigger className="bg-card" aria-label="篩選優先程度">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">全部優先程度</SelectItem>
            {PRIORITIES.map((p) => (
              <SelectItem key={p} value={p}>
                優先程度：{PRIORITY_LABELS[p]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Button
          variant="ghost"
          className="col-span-2 lg:col-span-1"
          disabled={!hasFilters}
          onClick={() => {
            setTerm("");
            void navigate({ to: ".", replace: true, search: { size: pageSize } });
          }}
        >
          清除篩選
        </Button>
      </div>

      <DemoSourceNote />
      <Card className="overflow-hidden shadow-(--shadow-card)">
        <div className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>任務名稱</TableHead>
                <TableHead className="hidden lg:table-cell">分類</TableHead>
                <TableHead className="hidden md:table-cell">所屬公司</TableHead>
                <TableHead className="hidden sm:table-cell">負責人</TableHead>
                <TableHead className="hidden xl:table-cell">開始日期</TableHead>
                <TableHead>截止日期</TableHead>
                <TableHead>狀態</TableHead>
                <TableHead className="hidden sm:table-cell">優先</TableHead>
                <TableHead className="text-right">操作</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {list.status === "loading" ? (
                <TableRow>
                  <TableCell
                    colSpan={9}
                    className="py-10 text-center text-muted-foreground"
                    aria-busy="true"
                  >
                    載入中…
                  </TableCell>
                </TableRow>
              ) : list.status === "error" ? (
                <TableRow>
                  <TableCell colSpan={9} className="py-10 text-center">
                    <p role="alert" className="text-sm text-muted-foreground">
                      任務清單無法載入，沒有顯示任何資料。
                    </p>
                    <Button className="mt-3" variant="outline" onClick={list.refresh}>
                      重新載入
                    </Button>
                  </TableCell>
                </TableRow>
              ) : rows.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={9} className="py-10 text-center text-muted-foreground">
                    沒有符合條件的任務
                  </TableCell>
                </TableRow>
              ) : (
                rows.map((task) => {
                  const owner = companies.find((c) => c.id === task.companyId);
                  const company = owner ? `${owner.name}${owner.active ? "" : "（已停用）"}` : "—";
                  const assignee = members.find((m) => m.id === task.assigneeId)?.name ?? "未指派";
                  const overdue = isOverdue(task, today);
                  return (
                    <TableRow key={task.id}>
                      <TableCell className="max-w-64">
                        <p className="flex min-w-0 items-center gap-1.5 font-medium">
                          <span className="truncate">{task.title}</span>
                          <DemoBadge id={task.id} />
                        </p>
                        <p className="truncate text-xs text-muted-foreground md:hidden">
                          {company}・{assignee}
                        </p>
                        {task.notes ? (
                          <p className="hidden truncate text-xs text-muted-foreground md:block">
                            {task.notes}
                          </p>
                        ) : null}
                      </TableCell>
                      <TableCell className="hidden whitespace-nowrap lg:table-cell">
                        {task.category}
                      </TableCell>
                      <TableCell className="hidden whitespace-nowrap md:table-cell">
                        {company}
                      </TableCell>
                      <TableCell className="hidden whitespace-nowrap sm:table-cell">
                        {assignee}
                      </TableCell>
                      <TableCell className="hidden whitespace-nowrap tabular-nums xl:table-cell">
                        {formatDate(task.startDate)}
                      </TableCell>
                      <TableCell
                        className={`whitespace-nowrap tabular-nums ${overdue ? "font-medium text-destructive" : ""}`}
                      >
                        {formatDate(task.dueDate)}
                        {overdue ? <span className="ml-1 text-xs">逾期</span> : null}
                      </TableCell>
                      <TableCell>
                        <StatusBadge status={task.status} />
                      </TableCell>
                      <TableCell className="hidden sm:table-cell">
                        <PriorityBadge priority={task.priority} />
                      </TableCell>
                      <TableCell className="text-right">
                        <div className="flex justify-end gap-1">
                          <Button
                            variant="ghost"
                            size="icon"
                            aria-label={`編輯 ${task.title}`}
                            disabled={!canEdit}
                            onClick={() => setEditing(task)}
                          >
                            <Pencil className="h-4 w-4" />
                          </Button>
                          <Button
                            variant="ghost"
                            size="icon"
                            aria-label={`刪除 ${task.title}`}
                            disabled={!canDelete}
                            onClick={() => setDeleting(task)}
                          >
                            <Trash2 className="h-4 w-4" />
                          </Button>
                        </div>
                      </TableCell>
                    </TableRow>
                  );
                })
              )}
            </TableBody>
          </Table>
        </div>
      </Card>

      <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <span>每頁</span>
          <Select
            value={String(pageSize)}
            onValueChange={(v) =>
              void navigate({
                to: ".",
                replace: true,
                search: (prev) => ({ ...prev, size: Number(v), page: 1 }),
              })
            }
          >
            <SelectTrigger className="w-24 bg-card" aria-label="每頁筆數">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {[...new Set([TASK_PAGE_SIZE_DEFAULT, TASK_PAGE_SIZE_MAX, pageSize])]
                .sort((a, b) => a - b)
                .map((n) => (
                  <SelectItem key={n} value={String(n)}>
                    {n} 項
                  </SelectItem>
                ))}
            </SelectContent>
          </Select>
        </div>
        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            disabled={page <= 1}
            onClick={() => goToPage(page - 1)}
          >
            上一頁
          </Button>
          <span className="text-sm tabular-nums text-muted-foreground" aria-live="polite">
            第 {Math.min(page, pageCount)} / {pageCount} 頁
          </span>
          <Button
            variant="outline"
            size="sm"
            disabled={page >= pageCount}
            onClick={() => goToPage(page + 1)}
          >
            下一頁
          </Button>
        </div>
      </div>

      {editing ? (
        <TaskFormDialog
          task={editing === "new" ? null : editing}
          onClose={() => setEditing(null)}
        />
      ) : null}

      <AlertDialog
        open={deleting !== null}
        onOpenChange={(open) => (open ? undefined : setDeleting(null))}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>確定要刪除這項任務嗎？</AlertDialogTitle>
            <AlertDialogDescription>「{deleting?.title}」刪除後無法復原。</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>取消</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                const target = deleting;
                setDeleting(null);
                if (target) {
                  void deleteTask(target.id).then((ok) => {
                    if (ok) toast.success("任務已刪除");
                  });
                }
              }}
            >
              刪除
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
