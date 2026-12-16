import { format } from "date-fns";

import { taipeiDateKey } from "./taipei-date";
import type {
  AlertKind,
  Company,
  Priority,
  Task,
  TaskChange,
  TaskInput,
  TaskSummary,
} from "./types";
import { PRIORITY_LABELS, STATUS_LABELS } from "./types";

/** A task is overdue once its due date has passed and it is neither done nor paused. */
export function isOverdue(task: TaskSummary, today: string): boolean {
  return task.dueDate < today && task.status !== "done" && task.status !== "paused";
}

/** Today's tasks are due today and still open; the start date plays no part. */
export function isTodayTask(task: TaskSummary, today: string): boolean {
  return task.dueDate === today && isOpen(task);
}

export function daysOverdue(task: TaskSummary, today: string): number {
  const ms =
    new Date(`${today}T00:00:00Z`).getTime() - new Date(`${task.dueDate}T00:00:00Z`).getTime();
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
export function isOpen(task: TaskSummary): boolean {
  return task.status !== "done" && task.status !== "paused";
}

/** Whole days since the task was last changed, counted in Taiwan dates. */
export function daysSinceUpdate(task: TaskSummary, today: string): number {
  return Math.max(0, daysBetween(taipeiDateKey(task.updatedAt), today));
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
      alerts.push({
        task,
        kind: "stale",
        basis: `已 ${daysSinceUpdate(task, today)} 天沒有任何更新`,
      });
    }
  }
  const order: Record<AlertKind, number> = { overdue: 0, high_stalled: 1, due_soon: 2, stale: 3 };
  return alerts.sort(
    (a, b) => order[a.kind] - order[b.kind] || a.task.dueDate.localeCompare(b.task.dueDate),
  );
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

export function getWorkloads(
  tasks: readonly TaskSummary[],
  today: string,
  memberIds: readonly string[] = [],
): Workload[] {
  const byPerson = new Map<string, TaskSummary[]>();
  for (const id of memberIds) if (id !== "") byPerson.set(id, []);
  for (const t of tasks) byPerson.set(t.assigneeId, [...(byPerson.get(t.assigneeId) ?? []), t]);
  const assigned = [...byPerson].filter(([id]) => id !== "");
  const average =
    assigned.length === 0
      ? 0
      : assigned.reduce((n, [, list]) => n + list.filter(isOpen).length, 0) / assigned.length;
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
        uneven:
          assigneeId !== "" && openTasks.length >= average * 2 && openTasks.length - average >= 3,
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
  paused: number;
  /** Everything except paused tasks: what the completion rate is measured against. */
  counted: number;
  /** Neither done nor paused. */
  open: number;
  /** 0-100, rounded */
  completionRate: number;
}

/** Done divided by everything that is not paused, as a whole percentage; 0 when nothing counts. */
export function completionRate(done: number, total: number, paused: number): number {
  const counted = total - paused;
  return counted <= 0 ? 0 : Math.round((done / counted) * 100);
}

export function getTaskStats(tasks: readonly TaskSummary[], today: string): TaskStats {
  const done = tasks.filter((t) => t.status === "done").length;
  const paused = tasks.filter((t) => t.status === "paused").length;
  return {
    total: tasks.length,
    today: tasks.filter((t) => isTodayTask(t, today)).length,
    pending: tasks.filter((t) => t.status === "pending").length,
    inProgress: tasks.filter((t) => t.status === "in_progress").length,
    overdue: tasks.filter((t) => isOverdue(t, today)).length,
    done,
    paused,
    counted: tasks.length - paused,
    open: tasks.filter(isOpen).length,
    completionRate: completionRate(done, tasks.length, paused),
  };
}

const PRIORITY_WEIGHT: Record<Priority, number> = { high: 0, medium: 1, low: 2 };

/** A priority value this app does not know sorts after every known one. */
function priorityWeight(priority: string): number {
  return (PRIORITY_WEIGHT as Record<string, number | undefined>)[priority] ?? 99;
}

/**
 * Open tasks in suggested working order: overdue first, then priority, then earliest due date,
 * then id, so the order is the same however the rows arrived.
 */
export function rankOpenTasks<T extends TaskSummary>(tasks: readonly T[], today: string): T[] {
  return tasks.filter(isOpen).sort((a, b) => {
    const overdue = Number(isOverdue(b, today)) - Number(isOverdue(a, today));
    if (overdue !== 0) return overdue;
    const priority = priorityWeight(a.priority) - priorityWeight(b.priority);
    if (priority !== 0) return priority;
    const due = a.dueDate.localeCompare(b.dueDate);
    if (due !== 0) return due;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });
}

/** How many tasks the overview's priority list shows. */
export const PRIORITY_LIST_SIZE = 5;

/** Organisations a brand-new task may be filed under: active ones only. */
export function companiesForNewTask(companies: readonly Company[]): Company[] {
  return companies.filter((c) => c.active);
}

/**
 * Organisations offered when editing a task: the active ones, plus the task's own organisation
 * even when it has been deactivated, so past work can still be edited and closed.
 */
export function companiesForTask(
  companies: readonly Company[],
  originalCompanyId: string | null,
): Company[] {
  return companies.filter(
    (c) => c.active || (originalCompanyId !== null && c.id === originalCompanyId),
  );
}

/** Returns an error message when the task would be filed under a deactivated organisation it was not already in. */
export function validateTaskCompany(
  companyId: string,
  originalCompanyId: string | null,
  companies: readonly Company[],
): string | null {
  const company = companies.find((c) => c.id === companyId);
  if (!company) return "請選擇所屬公司";
  if (company.active || company.id === originalCompanyId) return null;
  return originalCompanyId === null
    ? "已停用的公司或診所不可新增任務"
    : "不可將任務轉移到已停用的公司或診所";
}

/**
 * Organisations offered on a person's form: the active ones, plus deactivated ones the person
 * already belongs to (those can be removed, or kept). A deactivated one cannot be newly added.
 */
export function companiesForMember(
  companies: readonly Company[],
  linkedCompanyIds: readonly string[],
): Company[] {
  return companies.filter((c) => c.active || linkedCompanyIds.includes(c.id));
}

/** Drops deactivated organisations the person did not already belong to. */
export function allowedMemberCompanyIds(
  selected: readonly string[],
  linkedCompanyIds: readonly string[],
  companies: readonly Company[],
): string[] {
  const allowed = new Set(companiesForMember(companies, linkedCompanyIds).map((c) => c.id));
  return selected.filter((id) => allowed.has(id));
}

/**
 * The ids the set-up script (drizzle/migrations/0000_create_core_schema.sql) gave its invented
 * sample rows, one by one: organisations, positions, people, tasks, AI suggestions. Kept equal
 * to that file by a test. Ids used only by the test seed are deliberately not here.
 */
export const DEMO_RECORD_IDS: readonly string[] = [
  "00000000-0000-4000-8000-0000000000c1",
  "00000000-0000-4000-8000-0000000000c2",
  "00000000-0000-4000-8000-0000000000c3",
  "00000000-0000-4000-8000-0000000000c4",
  "00000000-0000-4000-8000-0000000000c5",
  "00000000-0000-4000-8000-0000000000a1",
  "00000000-0000-4000-8000-0000000000a2",
  "00000000-0000-4000-8000-0000000000a3",
  "00000000-0000-4000-8000-0000000000a4",
  "00000000-0000-4000-8000-0000000000a5",
  "00000000-0000-4000-8000-0000000000b1",
  "00000000-0000-4000-8000-0000000000b2",
  "00000000-0000-4000-8000-0000000000b3",
  "00000000-0000-4000-8000-0000000000b4",
  "00000000-0000-4000-8000-0000000000b5",
  "00000000-0000-4000-8000-000000000101",
  "00000000-0000-4000-8000-000000000102",
  "00000000-0000-4000-8000-000000000103",
  "00000000-0000-4000-8000-000000000104",
  "00000000-0000-4000-8000-000000000105",
  "00000000-0000-4000-8000-000000000106",
  "00000000-0000-4000-8000-000000000107",
  "00000000-0000-4000-8000-000000000108",
  "00000000-0000-4000-8000-000000000109",
  "00000000-0000-4000-8000-000000000110",
  "00000000-0000-4000-8000-000000000111",
  "00000000-0000-4000-8000-000000000112",
  "00000000-0000-4000-8000-000000000113",
  "00000000-0000-4000-8000-000000000114",
  "00000000-0000-4000-8000-000000000201",
  "00000000-0000-4000-8000-000000000202",
  "00000000-0000-4000-8000-000000000203",
  "00000000-0000-4000-8000-000000000204",
  "00000000-0000-4000-8000-000000000205",
  "00000000-0000-4000-8000-000000000206",
];
const DEMO_RECORD_ID_SET = new Set(DEMO_RECORD_IDS);

/**
 * True only when the row carries an id the set-up script wrote. That shows where the id comes
 * from, nothing more: the row's details may have been edited since, and an id is only a default,
 * so a row made later could in principle be given one. False means "origin not known", never
 * "confirmed real".
 */
export function isDemoRecordId(id: string): boolean {
  return DEMO_RECORD_ID_SET.has(id);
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
