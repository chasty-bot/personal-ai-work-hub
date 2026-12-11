import { createFileRoute } from "@tanstack/react-router";
import { Pencil, Plus, Search, Trash2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { z } from "zod";

import { PriorityBadge, StatusBadge } from "@/components/badges";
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
import { pageHead } from "@/lib/head";
import { useAppData } from "@/lib/store";
import { formatDate, isOverdue, isTodayTask } from "@/lib/task-rules";
import {
  PRIORITIES,
  PRIORITY_LABELS,
  STATUS_LABELS,
  TASK_STATUSES,
  type Task,
} from "@/lib/types";

const searchSchema = z.object({
  q: z.string().optional(),
  status: z.string().optional(),
  company: z.string().optional(),
  priority: z.string().optional(),
  scope: z.string().optional(),
});

export const Route = createFileRoute("/_authenticated/tasks")({
  validateSearch: searchSchema,
  head: () => pageHead("任務管理", "新增、編輯、刪除與篩選各公司及診所的行政任務。"),
  component: TasksPage,
});

type FilterKey = "q" | "status" | "company" | "priority" | "scope";

function TasksPage() {
  const { tasks, companies, members, today, can, deleteTask } = useAppData();
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const [editing, setEditing] = useState<Task | "new" | null>(null);
  const [deleting, setDeleting] = useState<Task | null>(null);

  const canEdit = can("task_edit");
  const canDelete = can("task_delete");

  const setFilter = (key: FilterKey, value: string) =>
    void navigate({
      to: ".",
      replace: true,
      search: (prev) => ({ ...prev, [key]: value === "" || value === "all" ? undefined : value }),
    });

  const q = (search.q ?? "").trim().toLowerCase();
  const filtered = tasks
    .filter((t) => {
      if (q && !`${t.title} ${t.notes} ${t.category}`.toLowerCase().includes(q)) return false;
      if (search.status && t.status !== search.status) return false;
      if (search.company && t.companyId !== search.company) return false;
      if (search.priority && t.priority !== search.priority) return false;
      if (search.scope === "today" && !isTodayTask(t, today)) return false;
      if (search.scope === "overdue" && !isOverdue(t, today)) return false;
      return true;
    })
    .sort((a, b) => a.dueDate.localeCompare(b.dueDate));

  const hasFilters = Boolean(
    search.q || search.status || search.company || search.priority || search.scope,
  );

  return (
    <div>
      <PageHeader
        title="任務管理"
        description={`顯示 ${filtered.length} / ${tasks.length} 項任務`}
        actions={
          <Button onClick={() => setEditing("new")} disabled={!canEdit}>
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
            value={search.q ?? ""}
            onChange={(e) => setFilter("q", e.target.value)}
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
          onClick={() => void navigate({ to: ".", replace: true, search: {} })}
        >
          清除篩選
        </Button>
      </div>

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
              {filtered.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={9} className="py-10 text-center text-muted-foreground">
                    沒有符合條件的任務
                  </TableCell>
                </TableRow>
              ) : (
                filtered.map((task) => {
                  const company = companies.find((c) => c.id === task.companyId)?.name ?? "—";
                  const assignee = members.find((m) => m.id === task.assigneeId)?.name ?? "未指派";
                  const overdue = isOverdue(task, today);
                  return (
                    <TableRow key={task.id}>
                      <TableCell className="max-w-64">
                        <p className="truncate font-medium">{task.title}</p>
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
                      <TableCell className="hidden whitespace-nowrap md:table-cell">{company}</TableCell>
                      <TableCell className="hidden whitespace-nowrap sm:table-cell">{assignee}</TableCell>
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

      {editing ? (
        <TaskFormDialog task={editing === "new" ? null : editing} onClose={() => setEditing(null)} />
      ) : null}

      <AlertDialog open={deleting !== null} onOpenChange={(open) => (open ? undefined : setDeleting(null))}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>確定要刪除這項任務嗎？</AlertDialogTitle>
            <AlertDialogDescription>
              「{deleting?.title}」刪除後無法復原。
            </AlertDialogDescription>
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
