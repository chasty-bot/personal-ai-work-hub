// All database reads and writes for the app. Row-level security in the database decides what
// each signed-in person may see or change; nothing here is trusted for access control.
import { supabase } from "@/integrations/supabase/client";
import { scanAllRows, STAT_PAGE_SIZE, type ScanOptions } from "./task-stats";
import type {
  AiSuggestion,
  Company,
  CompanyKind,
  LogEntry,
  Member,
  MemberInput,
  PermissionKey,
  Position,
  Priority,
  Task,
  TaskInput,
  TaskStatus,
  TaskSummary,
} from "./types";

export interface AppState {
  companies: Company[];
  positions: Position[];
  members: Member[];
  /**
   * Kept only so the switched-off AI pages still compile; always empty. Task lists are read a
   * page at a time (loadTaskPage) and the overview totals from every row (loadTaskSummaries).
   */
  tasks: Task[];
  /** Always empty while AI features are off: the ordinary pages do not read AI data. */
  suggestions: AiSuggestion[];
  /** Always empty while AI features are off. */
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

/** Returns null when the signed-in account has not been given access to the system. */
export async function loadAppState(): Promise<AppState | null> {
  const me = await supabase.rpc("current_user_id");
  if (me.error) throw me.error;
  if (!me.data) return null;
  const myId = me.data;

  const [companies, positions, users, roles, links] = await Promise.all([
    supabase.from("companies").select("id, name, kind, active").order("id"),
    // Names only: what each position grants is read below, and only as far as this person needs.
    supabase.from("positions").select("id, name").order("created_at").order("id"),
    supabase
      .from("users")
      .select("id, name, email, position_id, active")
      .order("created_at")
      .order("id"),
    supabase.from("user_roles").select("user_id, role"),
    supabase.from("user_companies").select("user_id, company_id"),
  ]);
  for (const r of [companies, positions, users, roles, links]) {
    if (r.error) throw r.error;
  }

  const admins = new Set(
    (roles.data ?? []).filter((r) => r.role === "admin").map((r) => r.user_id),
  );
  const companiesOf = new Map<string, string[]>();
  for (const l of links.data ?? []) {
    companiesOf.set(l.user_id, [...(companiesOf.get(l.user_id) ?? []), l.company_id]);
  }

  // An admin manages every position's permissions. Anyone else's screen needs only the
  // permissions of their own position, so the others are not fetched for them.
  const myPositionId = (users.data ?? []).find((u) => u.id === myId)?.position_id ?? null;
  const grantsOf = new Map<string, PermissionKey[]>();
  if (admins.has(myId) || myPositionId !== null) {
    const query = supabase.from("positions").select("id, permissions");
    const grants = await (admins.has(myId) ? query : query.eq("id", myPositionId ?? ""));
    if (grants.error) throw grants.error;
    for (const g of grants.data ?? []) grantsOf.set(g.id, g.permissions as PermissionKey[]);
  }

  return {
    currentUserId: myId,
    companies: (companies.data ?? []).map((c) => ({
      id: c.id,
      name: c.name,
      kind: c.kind as CompanyKind,
      active: c.active,
    })),
    positions: (positions.data ?? []).map((p) => ({
      id: p.id,
      name: p.name,
      permissions: grantsOf.get(p.id) ?? [],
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
    tasks: [],
    suggestions: [],
    logs: [],
  };
}

const TASK_COLUMNS =
  "id, title, category, company_id, assignee_id, start_date, due_date, status, priority, notes, updated_at";
const SUMMARY_COLUMNS =
  "id, title, company_id, assignee_id, start_date, due_date, status, priority, updated_at";

/**
 * Every task the person may see (optionally of one organisation), without notes or category,
 * for the overview totals. Complete or it throws: see scanAllRows. A cancelled read also throws.
 */
export async function loadTaskSummaries(
  companyId: string | null,
  options: ScanOptions = {},
): Promise<TaskSummary[]> {
  return scanAllRows<TaskSummary>(
    async (afterId, limit, signal) => {
      let query = supabase.from("tasks").select(SUMMARY_COLUMNS).order("id").limit(limit);
      if (companyId !== null) query = query.eq("company_id", companyId);
      if (afterId !== null) query = query.gt("id", afterId);
      if (signal) query = query.abortSignal(signal);
      const { data, error } = await query;
      if (error) throw error;
      return (data ?? []).map((t) => ({
        id: t.id,
        title: t.title,
        companyId: t.company_id,
        assigneeId: t.assignee_id ?? "",
        startDate: t.start_date,
        dueDate: t.due_date,
        status: t.status as TaskStatus,
        priority: t.priority as Priority,
        updatedAt: t.updated_at,
      }));
    },
    async (signal) => {
      let query = supabase.from("tasks").select("id", { count: "exact", head: true });
      if (companyId !== null) query = query.eq("company_id", companyId);
      if (signal) query = query.abortSignal(signal);
      const { count, error } = await query;
      if (error) throw error;
      if (count === null) throw new AppDataError("無法確認任務總數");
      return count;
    },
    STAT_PAGE_SIZE,
    options,
  );
}

export const TASK_PAGE_SIZE_DEFAULT = 50;
export const TASK_PAGE_SIZE_MAX = 100;

export interface TaskPageFilter {
  q: string;
  status: TaskStatus | null;
  companyId: string | null;
  priority: Priority | null;
  scope: "today" | "overdue" | null;
  /** yyyy-MM-dd in Taiwan; decides what "today" and "overdue" mean. */
  today: string;
  /** 1-based */
  page: number;
  pageSize: number;
}

export interface TaskPage {
  rows: Task[];
  /** Every task matching the filter, not just this page. */
  total: number;
}

/** Whole numbers only, at least 1 and at most TASK_PAGE_SIZE_MAX; anything else is the default. */
export function clampPageSize(size: number): number {
  if (!Number.isInteger(size) || size < 1) return TASK_PAGE_SIZE_DEFAULT;
  return Math.min(size, TASK_PAGE_SIZE_MAX);
}

/** One search term as a quoted pattern for a database "or" filter. */
function likePattern(term: string): string {
  return `"%${term.replace(/[\\"]/g, "\\$&")}%"`;
}

/** One page of the task list. Filtering, ordering and counting all happen in the database. */
export async function loadTaskPage(filter: TaskPageFilter): Promise<TaskPage> {
  const pageSize = clampPageSize(filter.pageSize);
  const page = Number.isInteger(filter.page) && filter.page > 0 ? filter.page : 1;
  let query = supabase.from("tasks").select(TASK_COLUMNS, { count: "exact" });
  const term = filter.q.trim();
  if (term !== "") {
    const pattern = likePattern(term);
    query = query.or(`title.ilike.${pattern},notes.ilike.${pattern},category.ilike.${pattern}`);
  }
  if (filter.status !== null) query = query.eq("status", filter.status);
  if (filter.companyId !== null) query = query.eq("company_id", filter.companyId);
  if (filter.priority !== null) query = query.eq("priority", filter.priority);
  if (filter.scope === "today") {
    query = query.eq("due_date", filter.today).not("status", "in", "(done,paused)");
  } else if (filter.scope === "overdue") {
    query = query.lt("due_date", filter.today).not("status", "in", "(done,paused)");
  }
  const from = (page - 1) * pageSize;
  const { data, count, error } = await query
    .order("due_date")
    .order("id")
    .range(from, from + pageSize - 1);
  if (error) throw error;
  if (count === null) throw new AppDataError("無法確認任務總數");
  return {
    total: count,
    rows: (data ?? []).map((t) => ({
      id: t.id,
      title: t.title,
      category: t.category,
      companyId: t.company_id,
      assigneeId: t.assignee_id ?? "",
      startDate: t.start_date,
      dueDate: t.due_date,
      status: t.status as TaskStatus,
      priority: t.priority as Priority,
      notes: t.notes,
      updatedAt: t.updated_at,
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
  const { data, error } = await supabase
    .from("tasks")
    .update(taskRow(input))
    .eq("id", id)
    .select("id");
  if (error) throw error;
  requireRow(data, "沒有權限修改這項任務，或任務已不存在");
}

export async function deleteTaskRow(id: string): Promise<void> {
  const { data, error } = await supabase.from("tasks").delete().eq("id", id).select("id");
  if (error) throw error;
  requireRow(data, "沒有權限刪除這項任務，或任務已不存在");
}

export async function insertCompany(input: { name: string; kind: CompanyKind }): Promise<void> {
  const { data, error } = await supabase.from("companies").insert(input).select("id");
  if (error) throw error;
  requireRow(data, "沒有權限新增公司或診所");
}

/** Renames an organisation or switches it on or off. Organisations are never deleted from the app. */
export async function updateCompanyRow(
  id: string,
  change: { name?: string; active?: boolean },
): Promise<void> {
  const { data, error } = await supabase.from("companies").update(change).eq("id", id).select("id");
  if (error) throw error;
  requireRow(data, "沒有權限修改這個公司或診所，或資料已不存在");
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

export async function setPositionPermissions(
  id: string,
  permissions: PermissionKey[],
): Promise<void> {
  const { data, error } = await supabase
    .from("positions")
    .update({ permissions })
    .eq("id", id)
    .select("id");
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
