// Domain types shared by every page. Field names map one-to-one to future database columns.

export const TASK_STATUSES = ["pending", "in_progress", "review", "done", "paused"] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];
export const STATUS_LABELS: Record<TaskStatus, string> = {
  pending: "待處理",
  in_progress: "進行中",
  review: "待確認",
  done: "已完成",
  paused: "暫停",
};

export const PRIORITIES = ["high", "medium", "low"] as const;
export type Priority = (typeof PRIORITIES)[number];
export const PRIORITY_LABELS: Record<Priority, string> = { high: "高", medium: "中", low: "低" };

export const CATEGORIES = [
  "人事",
  "財務",
  "採購",
  "行政庶務",
  "醫務行政",
  "法規與評鑑",
  "資訊",
  "其他",
] as const;

export const PERMISSIONS = [
  { key: "task_edit", label: "新增與編輯任務" },
  { key: "task_delete", label: "刪除任務" },
  { key: "member_manage", label: "管理人員與職位" },
  { key: "ai_approve", label: "核准 AI 建議" },
  { key: "ai_analyze", label: "執行 AI 分析" },
  { key: "log_view", label: "檢視執行紀錄" },
] as const;
export type PermissionKey = (typeof PERMISSIONS)[number]["key"];

export type MemberRole = "admin" | "user";
export const ROLE_LABELS: Record<MemberRole, string> = { admin: "管理者", user: "使用者" };

export interface Company {
  id: string;
  name: string;
  kind: "company" | "clinic";
  /** A deactivated organisation keeps its past tasks and people but takes no new ones. */
  active: boolean;
}
export type CompanyKind = Company["kind"];
export const COMPANY_KIND_LABELS: Record<CompanyKind, string> = { company: "公司", clinic: "診所" };

export interface Position {
  id: string;
  name: string;
  permissions: PermissionKey[];
}

export interface Member {
  id: string;
  name: string;
  email: string;
  role: MemberRole;
  positionId: string;
  active: boolean;
  /** Companies this person may access. Admins can access every company regardless. */
  companyIds: string[];
}

export interface Task {
  id: string;
  title: string;
  category: string;
  companyId: string;
  assigneeId: string;
  /** yyyy-MM-dd */
  startDate: string;
  /** yyyy-MM-dd */
  dueDate: string;
  status: TaskStatus;
  priority: Priority;
  notes: string;
  /** ISO timestamp of the last change, set by the database. */
  updatedAt: string;
}
export type TaskInput = Omit<Task, "id" | "updatedAt">;
/** What the overview totals read for every task: no notes, no category. */
export type TaskSummary = Omit<Task, "notes" | "category">;
export type MemberInput = Omit<Member, "id">;

export interface TaskChange {
  status?: TaskStatus;
  priority?: Priority;
  dueDate?: string;
}

export type SuggestionType = "priority" | "reminder" | "reschedule" | "status";
export const SUGGESTION_TYPE_LABELS: Record<SuggestionType, string> = {
  priority: "調整優先程度",
  reminder: "提醒通知",
  reschedule: "調整期限",
  status: "調整狀態",
};

export interface AiSuggestion {
  id: string;
  type: SuggestionType;
  title: string;
  reason: string;
  taskId: string | null;
  change: TaskChange | null;
  status: "pending" | "approved" | "rejected";
  createdAt: string;
  decidedBy: string | null;
  decidedAt: string | null;
}

export type LogAction = "proposed" | "approved" | "rejected" | "resolved";
export const LOG_ACTION_LABELS: Record<LogAction, string> = {
  proposed: "AI 提出建議",
  approved: "已核准",
  rejected: "已拒絕",
  resolved: "人工處理",
};

export interface LogEntry {
  id: string;
  time: string;
  suggestionId: string;
  title: string;
  action: LogAction;
  actor: string;
  result: string;
}

export type AlertKind = "overdue" | "due_soon" | "stale" | "high_stalled";
export const ALERT_LABELS: Record<AlertKind, string> = {
  overdue: "已逾期",
  due_soon: "即將到期",
  stale: "久未更新",
  high_stalled: "高優先停滯",
};
