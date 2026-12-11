import { format } from "date-fns";

import type { Priority, Task, TaskChange, TaskInput } from "./types";
import { PRIORITY_LABELS, STATUS_LABELS } from "./types";

/** A task is overdue once its due date has passed and it is neither done nor paused. */
export function isOverdue(task: Task, today: string): boolean {
  return task.dueDate < today && task.status !== "done" && task.status !== "paused";
}

/** Today's tasks start today or are due today. */
export function isTodayTask(task: Task, today: string): boolean {
  return task.startDate === today || task.dueDate === today;
}

export function daysOverdue(task: Task, today: string): number {
  const ms = new Date(`${today}T00:00:00Z`).getTime() - new Date(`${task.dueDate}T00:00:00Z`).getTime();
  return Math.max(0, Math.round(ms / 86_400_000));
}

export interface TaskStats {
  total: number;
  today: number;
  pending: number;
  inProgress: number;
  overdue: number;
  done: number;
  /** 0-100, rounded */
  completionRate: number;
}

export function getTaskStats(tasks: Task[], today: string): TaskStats {
  const done = tasks.filter((t) => t.status === "done").length;
  return {
    total: tasks.length,
    today: tasks.filter((t) => isTodayTask(t, today)).length,
    pending: tasks.filter((t) => t.status === "pending").length,
    inProgress: tasks.filter((t) => t.status === "in_progress").length,
    overdue: tasks.filter((t) => isOverdue(t, today)).length,
    done,
    completionRate: tasks.length === 0 ? 0 : Math.round((done / tasks.length) * 100),
  };
}

const PRIORITY_WEIGHT: Record<Priority, number> = { high: 0, medium: 1, low: 2 };

/** Open tasks in suggested working order: overdue first, then priority, then earliest due date. */
export function rankOpenTasks(tasks: Task[], today: string): Task[] {
  return tasks
    .filter((t) => t.status !== "done" && t.status !== "paused")
    .sort((a, b) => {
      const overdue = Number(isOverdue(b, today)) - Number(isOverdue(a, today));
      if (overdue !== 0) return overdue;
      const priority = PRIORITY_WEIGHT[a.priority] - PRIORITY_WEIGHT[b.priority];
      if (priority !== 0) return priority;
      return a.dueDate.localeCompare(b.dueDate);
    });
}

/** Returns an error message, or null when the task can be saved. */
export function validateTaskInput(input: TaskInput): string | null {
  if (input.title.trim() === "") return "請輸入任務名稱";
  if (input.companyId === "") return "請選擇所屬公司";
  if (input.assigneeId === "") return "請選擇負責人";
  if (input.startDate === "" || input.dueDate === "") return "請選擇開始日期與截止日期";
  if (input.dueDate < input.startDate) return "截止日期不可早於開始日期";
  return null;
}

export function describeChange(change: TaskChange): string {
  const parts: string[] = [];
  if (change.priority) parts.push(`優先程度改為「${PRIORITY_LABELS[change.priority]}」`);
  if (change.status) parts.push(`狀態改為「${STATUS_LABELS[change.status]}」`);
  if (change.dueDate) parts.push(`截止日期改為 ${formatDate(change.dueDate)}`);
  return parts.join("、");
}

export function formatDate(dateKey: string): string {
  return dateKey.replaceAll("-", "/");
}

export function formatDateTime(iso: string): string {
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}/${pad(d.getMonth() + 1)}/${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** yyyy-MM-dd in the local timezone. */
export function toDateKey(date: Date): string {
  return format(date, "yyyy-MM-dd");
}
