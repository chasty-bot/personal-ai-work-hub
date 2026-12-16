import { useState, type FormEvent } from "react";
import { toast } from "sonner";

import { DemoBadge } from "@/components/demo-badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { useAppData } from "@/lib/store";
import {
  companiesForNewTask,
  companiesForTask,
  validateTaskCompany,
  validateTaskInput,
} from "@/lib/task-rules";
import {
  CATEGORIES,
  PRIORITIES,
  PRIORITY_LABELS,
  STATUS_LABELS,
  TASK_STATUSES,
  type Priority,
  type Task,
  type TaskInput,
  type TaskStatus,
} from "@/lib/types";

export function TaskFormDialog({ task, onClose }: { task: Task | null; onClose: () => void }) {
  const { companies, members, currentUserId, today, saving, addTask, updateTask } = useAppData();
  // A deactivated organisation takes no new task and no task moved in from elsewhere, but a
  // task already filed under it can still be edited, re-dated and closed, or moved out.
  const originalCompanyId = task ? task.companyId : null;
  const companyOptions = task
    ? companiesForTask(companies, originalCompanyId)
    : companiesForNewTask(companies);
  const [form, setForm] = useState<TaskInput>(() => {
    if (task) {
      const { id: _id, ...rest } = task;
      return rest;
    }
    return {
      title: "",
      category: "行政庶務",
      companyId: companiesForNewTask(companies)[0]?.id ?? "",
      assigneeId: currentUserId,
      startDate: today,
      dueDate: today,
      status: "pending",
      priority: "medium",
      notes: "",
    };
  });
  const [error, setError] = useState<string | null>(null);
  const set = <K extends keyof TaskInput>(key: K, value: TaskInput[K]) =>
    setForm((f) => ({ ...f, [key]: value }));

  const assignees = members.filter((m) => m.active || m.id === form.assigneeId);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const input = { ...form, title: form.title.trim() };
    const message =
      validateTaskInput(input) ??
      validateTaskCompany(input.companyId, originalCompanyId, companies);
    if (message) {
      setError(message);
      return;
    }
    setError(null);
    const saved = task ? await updateTask(task.id, input) : await addTask(input);
    if (!saved) return;
    toast.success(task ? "任務已更新" : "任務已新增");
    onClose();
  };

  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            {task ? "編輯任務" : "新增任務"}
            {task ? <DemoBadge id={task.id} /> : null}
          </DialogTitle>
          <DialogDescription>填寫任務內容後儲存。</DialogDescription>
        </DialogHeader>
        <form onSubmit={(e) => void submit(e)} className="grid gap-4">
          <div className="grid gap-1.5">
            <Label htmlFor="task-title">任務名稱</Label>
            <Input
              id="task-title"
              value={form.title}
              onChange={(e) => set("title", e.target.value)}
              maxLength={100}
              autoFocus
            />
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="grid gap-1.5">
              <Label htmlFor="task-category">分類</Label>
              <Select value={form.category} onValueChange={(v) => set("category", v)}>
                <SelectTrigger id="task-category">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {CATEGORIES.map((c) => (
                    <SelectItem key={c} value={c}>
                      {c}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="task-company">所屬公司</Label>
              <Select value={form.companyId} onValueChange={(v) => set("companyId", v)}>
                <SelectTrigger id="task-company">
                  <SelectValue placeholder="請選擇" />
                </SelectTrigger>
                <SelectContent>
                  {companyOptions.map((c) => (
                    <SelectItem key={c.id} value={c.id}>
                      {c.name}
                      {c.active ? "" : "（已停用）"}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="task-assignee">負責人</Label>
              <Select value={form.assigneeId} onValueChange={(v) => set("assigneeId", v)}>
                <SelectTrigger id="task-assignee">
                  <SelectValue placeholder="請選擇" />
                </SelectTrigger>
                <SelectContent>
                  {assignees.map((m) => (
                    <SelectItem key={m.id} value={m.id}>
                      {m.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="task-status">狀態</Label>
              <Select value={form.status} onValueChange={(v) => set("status", v as TaskStatus)}>
                <SelectTrigger id="task-status">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {TASK_STATUSES.map((s) => (
                    <SelectItem key={s} value={s}>
                      {STATUS_LABELS[s]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="task-start">開始日期</Label>
              <Input
                id="task-start"
                type="date"
                value={form.startDate}
                onChange={(e) => set("startDate", e.target.value)}
              />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="task-due">截止日期</Label>
              <Input
                id="task-due"
                type="date"
                value={form.dueDate}
                onChange={(e) => set("dueDate", e.target.value)}
              />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="task-priority">優先程度</Label>
              <Select value={form.priority} onValueChange={(v) => set("priority", v as Priority)}>
                <SelectTrigger id="task-priority">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {PRIORITIES.map((p) => (
                    <SelectItem key={p} value={p}>
                      {PRIORITY_LABELS[p]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="task-notes">備註</Label>
            <Textarea
              id="task-notes"
              value={form.notes}
              onChange={(e) => set("notes", e.target.value)}
              rows={3}
              maxLength={1000}
            />
          </div>
          {error ? (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          ) : null}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              取消
            </Button>
            <Button type="submit" disabled={saving}>
              {saving ? "儲存中…" : "儲存"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
