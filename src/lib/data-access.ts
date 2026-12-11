// All database reads and writes for the app. Row-level security in the database decides what
// each signed-in person may see or change; nothing here is trusted for access control.
import { supabase } from "@/integrations/supabase/client";
import type {
  AiSuggestion,
  Company,
  LogEntry,
  Member,
  MemberInput,
  PermissionKey,
  Position,
  Task,
  TaskChange,
  TaskInput,
} from "./types";

export interface AppState {
  companies: Company[];
  positions: Position[];
  members: Member[];
  tasks: Task[];
  suggestions: AiSuggestion[];
  logs: LogEntry[];
  /** The signed-in person's row in the users table. */
  currentUserId: string;
}

/** An error whose message is already written for the person using the app. */
export class AppDataError extends Error {}

const HAS_CJK = /[\u4e00-\u9fff]/;

/** Turns any failure into a short Traditional Chinese message. */
export function describeError(error: unknown): string {
  if (error instanceof AppDataError) return error.message;
  if (error instanceof TypeError) return "無法連線到伺服器，請檢查網路後再試";
  if (error !== null && typeof error === "object") {
    const e = error as { code?: unknown; message?: unknown };
    const message = typeof e.message === "string" ? e.message : "";
    // Messages raised by our own database functions are already in Chinese.
    if (HAS_CJK.test(message)) return message;
    if (e.code === "42501" || message.includes("row-level security")) return "沒有權限執行這個動作";
    if (e.code === "23503") return "這筆資料仍被其他資料使用，無法刪除";
    if (e.code === "23505") return "已有相同的資料";
    if (e.code === "23514") return "資料內容不符合規則，請檢查後再試";
    if (message.includes("Failed to fetch")) return "無法連線到伺服器，請檢查網路後再試";
  }
  return "發生錯誤，請稍後再試";
}

function parseChange(value: unknown): TaskChange | null {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return null;
  const v = value as Record<string, unknown>;
  const change: TaskChange = {};
  if (typeof v["priority"] === "string") change.priority = v["priority"] as NonNullable<TaskChange["priority"]>;
  if (typeof v["status"] === "string") change.status = v["status"] as NonNullable<TaskChange["status"]>;
  if (typeof v["dueDate"] === "string") change.dueDate = v["dueDate"];
  return Object.keys(change).length > 0 ? change : null;
}

/** Returns null when the signed-in account has not been given access to the system. */
export async function loadAppState(): Promise<AppState | null> {
  const me = await supabase.rpc("current_user_id");
  if (me.error) throw me.error;
  if (!me.data) return null;

  const [companies, positions, users, roles, links, tasks, suggestions, logs] = await Promise.all([
    supabase.from("companies").select("id, name, kind").order("id"),
    supabase.from("positions").select("id, name, permissions").order("created_at").order("id"),
    supabase.from("users").select("id, name, email, position_id, active").order("created_at").order("id"),
    supabase.from("user_roles").select("user_id, role"),
    supabase.from("user_companies").select("user_id, company_id"),
    supabase
      .from("tasks")
      .select("id, title, category, company_id, assignee_id, start_date, due_date, status, priority, notes, updated_at")
      .order("created_at", { ascending: false })
      .order("id")
      .limit(1000),
    supabase
      .from("ai_suggestions")
      .select("id, type, title, reason, task_id, change, status, created_at, decided_by_name, decided_at")
      .order("created_at", { ascending: false })
      .order("id")
      .limit(500),
    supabase
      .from("agent_logs")
      .select("id, created_at, suggestion_id, title, action, actor_name, result")
      .order("created_at", { ascending: false })
      .limit(500),
  ]);
  for (const r of [companies, positions, users, roles, links, tasks, suggestions, logs]) {
    if (r.error) throw r.error;
  }

  const admins = new Set((roles.data ?? []).filter((r) => r.role === "admin").map((r) => r.user_id));
  const companiesOf = new Map<string, string[]>();
  for (const l of links.data ?? []) {
    companiesOf.set(l.user_id, [...(companiesOf.get(l.user_id) ?? []), l.company_id]);
  }

  return {
    currentUserId: me.data,
    companies: (companies.data ?? []).map((c) => ({ id: c.id, name: c.name, kind: c.kind as Company["kind"] })),
    positions: (positions.data ?? []).map((p) => ({
      id: p.id,
      name: p.name,
      permissions: p.permissions as PermissionKey[],
    })),
    members: (users.data ?? []).map((u) => ({
      id: u.id,
      name: u.name,
      email: u.email,
      role: admins.has(u.id) ? "admin" : "user",
      positionId: u.position_id ?? "",
      active: u.active,
      companyIds: companiesOf.get(u.id) ?? [],
    })),
    tasks: (tasks.data ?? []).map((t) => ({
      id: t.id,
      title: t.title,
      category: t.category,
      companyId: t.company_id,
      assigneeId: t.assignee_id ?? "",
      startDate: t.start_date,
      dueDate: t.due_date,
      status: t.status as Task["status"],
      priority: t.priority as Task["priority"],
      notes: t.notes,
      updatedAt: t.updated_at,
    })),
    suggestions: (suggestions.data ?? []).map((s) => ({
      id: s.id,
      type: s.type as AiSuggestion["type"],
      title: s.title,
      reason: s.reason,
      taskId: s.task_id,
      change: parseChange(s.change),
      status: s.status as AiSuggestion["status"],
      createdAt: s.created_at,
      decidedBy: s.decided_by_name,
      decidedAt: s.decided_at,
    })),
    logs: (logs.data ?? []).map((l) => ({
      id: l.id,
      time: l.created_at,
      suggestionId: l.suggestion_id ?? "",
      title: l.title,
      action: l.action as LogEntry["action"],
      actor: l.actor_name,
      result: l.result,
    })),
  };
}

function taskRow(input: TaskInput) {
  return {
    title: input.title,
    category: input.category,
    company_id: input.companyId,
    assignee_id: input.assigneeId === "" ? null : input.assigneeId,
    start_date: input.startDate,
    due_date: input.dueDate,
    status: input.status,
    priority: input.priority,
    notes: input.notes,
  };
}

/** The database silently skips rows a person may not change, so an empty result means "not allowed or gone". */
function requireRow(rows: unknown[] | null, message: string): void {
  if (!rows || rows.length === 0) throw new AppDataError(message);
}

export async function insertTask(input: TaskInput): Promise<string> {
  const { data, error } = await supabase.from("tasks").insert(taskRow(input)).select("id").single();
  if (error) throw error;
  return data.id;
}

export async function updateTaskRow(id: string, input: TaskInput): Promise<void> {
  const { data, error } = await supabase.from("tasks").update(taskRow(input)).eq("id", id).select("id");
  if (error) throw error;
  requireRow(data, "沒有權限修改這項任務，或任務已不存在");
}

export async function deleteTaskRow(id: string): Promise<void> {
  const { data, error } = await supabase.from("tasks").delete().eq("id", id).select("id");
  if (error) throw error;
  requireRow(data, "沒有權限刪除這項任務，或任務已不存在");
}

export async function saveMember(id: string | null, input: MemberInput): Promise<void> {
  const { error } = await supabase.rpc("save_member", {
    // The generated type omits null; the database function treats null as "new person".
    p_id: id as string,
    p_name: input.name,
    p_email: input.email,
    p_role: input.role,
    p_position_id: (input.positionId === "" ? null : input.positionId) as string,
    p_active: input.active,
    p_company_ids: input.companyIds,
  });
  if (error) throw error;
}

export async function deleteMemberRow(id: string): Promise<void> {
  const { error } = await supabase.rpc("delete_member", { p_id: id });
  if (error) throw error;
}

export async function insertPosition(name: string): Promise<void> {
  const { error } = await supabase.from("positions").insert({ name, permissions: [] });
  if (error) throw error;
}

export async function deletePositionRow(id: string): Promise<void> {
  const { data, error } = await supabase.from("positions").delete().eq("id", id).select("id");
  if (error) throw error;
  requireRow(data, "沒有權限刪除這個職位，或職位已不存在");
}

export async function setPositionPermissions(id: string, permissions: PermissionKey[]): Promise<void> {
  const { data, error } = await supabase.from("positions").update({ permissions }).eq("id", id).select("id");
  if (error) throw error;
  requireRow(data, "沒有權限修改這個職位，或職位已不存在");
}

/** The database re-checks permission, company, pending status and the task's latest data, in one transaction. */
export async function decideSuggestionRpc(id: string, approve: boolean): Promise<string> {
  const { data, error } = await supabase.rpc("decide_suggestion", { p_id: id, p_approve: approve });
  if (error) throw error;
  const result = (data as { result?: unknown } | null)?.result;
  return typeof result === "string" ? result : "";
}
