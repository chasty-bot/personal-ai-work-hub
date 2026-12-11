import { format } from "date-fns";

import type { AlertKind, Priority, Task, TaskChange, TaskInput } from "./types";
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

/** Thresholds for the progress agent's warnings, in days. */
export const DUE_SOON_DAYS = 3;
export const STALE_DAYS = 7;
export const HIGH_STALLED_DAYS = 3;
export const WORKLOAD_WINDOW_DAYS = 7;

function daysBetween(fromKey: string, toKey: string): number {
  const ms = new Date(`${toKey}T00:00:00Z`).getTime() - new Date(`${fromKey}T00:00:00Z`).getTime();
  return Math.round(ms / 86_400_000);
}

/** Open means neither done nor paused. */
export function isOpen(task: Task): boolean {
  return task.status !== "done" && task.status !== "paused";
}

/** Whole days since the task was last changed, by the viewer's local date. */
export function daysSinceUpdate(task: Task, today: string): number {
  return Math.max(0, daysBetween(toDateKey(new Date(task.updatedAt)), today));
}

/** Due today or within the next DUE_SOON_DAYS days, and still open. */
export function isDueSoon(task: Task, today: string): boolean {
  const left = daysBetween(today, task.dueDate);
  return isOpen(task) && left >= 0 && left <= DUE_SOON_DAYS;
}

/** Open and not changed for STALE_DAYS days or more. */
export function isStale(task: Task, today: string): boolean {
  return isOpen(task) && daysSinceUpdate(task, today) >= STALE_DAYS;
}

/**
 * High priority and either still pending HIGH_STALLED_DAYS days after its start date,
 * or in progress without any change for HIGH_STALLED_DAYS days.
 */
export function isHighPriorityStalled(task: Task, today: string): boolean {
  if (task.priority !== "high") return false;
  if (task.status === "pending") return daysBetween(task.startDate, today) >= HIGH_STALLED_DAYS;
  if (task.status === "in_progress") return daysSinceUpdate(task, today) >= HIGH_STALLED_DAYS;
  return false;
}

export interface TaskAlert {
  task: Task;
  kind: AlertKind;
  /** The rule and the actual values that triggered the warning. */
  basis: string;
}

/** Every warning with its evidence; one task can appear under several kinds. */
export function getTaskAlerts(tasks: Task[], today: string): TaskAlert[] {
  const alerts: TaskAlert[] = [];
  for (const task of tasks) {
    if (isOverdue(task, today)) {
      alerts.push({
        task,
        kind: "overdue",
        basis: `截止日 ${formatDate(task.dueDate)}，已逾期 ${daysOverdue(task, today)} 天`,
      });
    } else if (isDueSoon(task, today)) {
      const left = daysBetween(today, task.dueDate);
      alerts.push({
        task,
        kind: "due_soon",
        basis: `截止日 ${formatDate(task.dueDate)}，${left === 0 ? "今天到期" : `剩 ${left} 天`}`,
      });
    }
    if (isHighPriorityStalled(task, today)) {
      alerts.push({
        task,
        kind: "high_stalled",
        basis:
          task.status === "pending"
            ? `優先程度高，開始日 ${formatDate(task.startDate)} 已過 ${daysBetween(task.startDate, today)} 天仍待處理`
            : `優先程度高，進行中但已 ${daysSinceUpdate(task, today)} 天沒有更新`,
      });
    }
    if (isStale(task, today)) {
      alerts.push({ task, kind: "stale", basis: `已 ${daysSinceUpdate(task, today)} 天沒有任何更新` });
    }
  }
  const order: Record<AlertKind, number> = { overdue: 0, high_stalled: 1, due_soon: 2, stale: 3 };
  return alerts.sort((a, b) => order[a.kind] - order[b.kind] || a.task.dueDate.localeCompare(b.task.dueDate));
}

export interface Progress {
  total: number;
  pending: number;
  inProgress: number;
  review: number;
  done: number;
  paused: number;
  overdue: number;
  dueSoon: number;
}

export function getProgress(tasks: Task[], today: string): Progress {
  const count = (test: (t: Task) => boolean) => tasks.filter(test).length;
  return {
    total: tasks.length,
    pending: count((t) => t.status === "pending"),
    inProgress: count((t) => t.status === "in_progress"),
    review: count((t) => t.status === "review"),
    done: count((t) => t.status === "done"),
    paused: count((t) => t.status === "paused"),
    overdue: count((t) => isOverdue(t, today)),
    dueSoon: count((t) => isDueSoon(t, today)),
  };
}

export interface Workload {
  /** Empty string for tasks nobody is assigned to. */
  assigneeId: string;
  total: number;
  open: number;
  done: number;
  paused: number;
  overdue: number;
  /** Open tasks due within WORKLOAD_WINDOW_DAYS days, overdue ones excluded. */
  dueWithinWeek: number;
  /** At least twice the average open count and at least 3 more than it. Counts only, not difficulty. */
  uneven: boolean;
}

export function getWorkloads(tasks: Task[], today: string, memberIds: readonly string[] = []): Workload[] {
  const byPerson = new Map<string, Task[]>();
  for (const id of memberIds) if (id !== "") byPerson.set(id, []);
  for (const t of tasks) byPerson.set(t.assigneeId, [...(byPerson.get(t.assigneeId) ?? []), t]);
  const assigned = [...byPerson].filter(([id]) => id !== "");
  const average = assigned.length === 0 ? 0 : assigned.reduce((n, [, list]) => n + list.filter(isOpen).length, 0) / assigned.length;
  return [...byPerson]
    .map(([assigneeId, list]) => {
      const openTasks = list.filter(isOpen);
      return {
        assigneeId,
        total: list.length,
        open: openTasks.length,
        done: list.filter((t) => t.status === "done").length,
        paused: list.filter((t) => t.status === "paused").length,
        overdue: openTasks.filter((t) => isOverdue(t, today)).length,
        dueWithinWeek: openTasks.filter((t) => {
          const left = daysBetween(today, t.dueDate);
          return left >= 0 && left <= WORKLOAD_WINDOW_DAYS;
        }).length,
        uneven: assigneeId !== "" && openTasks.length >= average * 2 && openTasks.length - average >= 3,
      };
    })
    .sort((a, b) => b.open - a.open || b.overdue - a.overdue);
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
