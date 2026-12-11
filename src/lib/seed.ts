import { addDays, format } from "date-fns";
import type { AiSuggestion, Company, LogEntry, Member, Position, Task } from "./types";

export interface AppState {
  companies: Company[];
  positions: Position[];
  members: Member[];
  tasks: Task[];
  suggestions: AiSuggestion[];
  logs: LogEntry[];
  currentUserId: string;
}

export function toDateKey(date: Date): string {
  return format(date, "yyyy-MM-dd");
}

/** Demo data, dated relative to `now` so the dashboard always has something for today. */
export function createSeed(now: Date): AppState {
  const d = (offset: number) => toDateKey(addDays(now, offset));
  const t = (offsetDays: number, hour: number) => {
    const x = addDays(now, offsetDays);
    x.setHours(hour, 0, 0, 0);
    return x.toISOString();
  };

  const companies: Company[] = [
    { id: "c1", name: "康澄診所", kind: "clinic" },
    { id: "c2", name: "沐晨牙醫診所", kind: "clinic" },
    { id: "c3", name: "禾昕健康管理顧問", kind: "company" },
    { id: "c4", name: "瑞恆生技股份有限公司", kind: "company" },
    { id: "c5", name: "柏安醫療器材有限公司", kind: "company" },
  ];

  const positions: Position[] = [
    {
      id: "p1",
      name: "行政主管",
      permissions: ["task_edit", "task_delete", "member_manage", "ai_approve", "log_view"],
    },
    { id: "p2", name: "行政專員", permissions: ["task_edit", "log_view"] },
    { id: "p3", name: "診所行政", permissions: ["task_edit"] },
    { id: "p4", name: "財務專員", permissions: ["task_edit", "log_view"] },
    { id: "p5", name: "檢視人員", permissions: [] },
  ];

  const members: Member[] = [
    { id: "m1", name: "林雅婷", email: "yating@example.com", role: "admin", positionId: "p1", active: true },
    { id: "m2", name: "陳冠宇", email: "guanyu@example.com", role: "user", positionId: "p2", active: true },
    { id: "m3", name: "張淑芬", email: "shufen@example.com", role: "user", positionId: "p3", active: true },
    { id: "m4", name: "黃志豪", email: "zhihao@example.com", role: "user", positionId: "p4", active: true },
    { id: "m5", name: "吳佩珊", email: "peishan@example.com", role: "user", positionId: "p5", active: true },
  ];

  const tasks: Task[] = [
    { id: "t1", title: "健保申報資料核對", category: "醫務行政", companyId: "c1", assigneeId: "m3", startDate: d(-2), dueDate: d(0), status: "in_progress", priority: "high", notes: "核對本月門診申報件數與金額。" },
    { id: "t2", title: "新進護理師報到手續", category: "人事", companyId: "c1", assigneeId: "m2", startDate: d(0), dueDate: d(2), status: "pending", priority: "medium", notes: "準備勞健保加保與到職文件。" },
    { id: "t3", title: "牙材月結採購單確認", category: "採購", companyId: "c2", assigneeId: "m3", startDate: d(-5), dueDate: d(-1), status: "review", priority: "high", notes: "廠商報價已回覆，待主管確認。" },
    { id: "t4", title: "十一月薪資計算", category: "財務", companyId: "c4", assigneeId: "m4", startDate: d(-6), dueDate: d(-3), status: "in_progress", priority: "high", notes: "含加班費與年終預估。" },
    { id: "t5", title: "診所消防安全設備檢修申報", category: "法規與評鑑", companyId: "c2", assigneeId: "m2", startDate: d(-10), dueDate: d(5), status: "in_progress", priority: "medium", notes: "" },
    { id: "t6", title: "年度健檢合約續約", category: "行政庶務", companyId: "c3", assigneeId: "m1", startDate: d(0), dueDate: d(7), status: "pending", priority: "medium", notes: "與三家企業客戶確認續約條件。" },
    { id: "t7", title: "辦公室租約到期提醒", category: "行政庶務", companyId: "c5", assigneeId: "m2", startDate: d(-1), dueDate: d(14), status: "pending", priority: "low", notes: "" },
    { id: "t8", title: "營業稅申報", category: "財務", companyId: "c3", assigneeId: "m4", startDate: d(-12), dueDate: d(-4), status: "done", priority: "high", notes: "已完成申報並存檔。" },
    { id: "t9", title: "掛號系統帳號權限盤點", category: "資訊", companyId: "c1", assigneeId: "m2", startDate: d(-3), dueDate: d(0), status: "pending", priority: "medium", notes: "離職人員帳號需停用。" },
    { id: "t10", title: "員工教育訓練時數統計", category: "人事", companyId: "c4", assigneeId: "m5", startDate: d(-8), dueDate: d(-2), status: "done", priority: "low", notes: "" },
    { id: "t11", title: "醫療廢棄物清運合約比價", category: "採購", companyId: "c1", assigneeId: "m3", startDate: d(-7), dueDate: d(3), status: "paused", priority: "low", notes: "等待第三家廠商報價。" },
    { id: "t12", title: "診所評鑑文件整理", category: "法規與評鑑", companyId: "c2", assigneeId: "m1", startDate: d(-14), dueDate: d(10), status: "in_progress", priority: "high", notes: "感染管制章節尚缺佐證資料。" },
    { id: "t13", title: "供應商請款單核銷", category: "財務", companyId: "c5", assigneeId: "m4", startDate: d(-4), dueDate: d(-1), status: "pending", priority: "medium", notes: "" },
    { id: "t14", title: "尾牙場地預訂", category: "行政庶務", companyId: "c4", assigneeId: "m2", startDate: d(-9), dueDate: d(-5), status: "done", priority: "medium", notes: "已付訂金。" },
  ];

  const suggestions: AiSuggestion[] = [
    { id: "s1", type: "priority", title: "將「供應商請款單核銷」的優先程度調為高", reason: "此任務已逾期 1 天且尚未開始，延遲可能影響供應商付款時程。", taskId: "t13", change: { priority: "high" }, status: "pending", createdAt: t(0, 8), decidedBy: null, decidedAt: null },
    { id: "s2", type: "reminder", title: "提醒黃志豪「十一月薪資計算」已逾期", reason: "任務已逾期 3 天，仍在進行中，建議通知負責人回報進度。", taskId: "t4", change: null, status: "pending", createdAt: t(0, 8), decidedBy: null, decidedAt: null },
    { id: "s3", type: "status", title: "將「牙材月結採購單確認」標記為已完成", reason: "任務已在待確認狀態超過 1 天，廠商報價已回覆。", taskId: "t3", change: { status: "done" }, status: "pending", createdAt: t(0, 8), decidedBy: null, decidedAt: null },
    { id: "s4", type: "reschedule", title: "將「醫療廢棄物清運合約比價」的截止日期延後一週", reason: "任務目前暫停中，等待廠商報價，原期限已不切實際。", taskId: "t11", change: { dueDate: d(10) }, status: "pending", createdAt: t(-1, 9), decidedBy: null, decidedAt: null },
    { id: "s5", type: "priority", title: "將「診所評鑑文件整理」的優先程度調為高", reason: "評鑑日期接近，且仍有章節缺少佐證資料。", taskId: "t12", change: { priority: "high" }, status: "approved", createdAt: t(-2, 9), decidedBy: "林雅婷", decidedAt: t(-2, 10) },
    { id: "s6", type: "reschedule", title: "將「營業稅申報」的截止日期延後三天", reason: "負責人同時有多項高優先任務。", taskId: "t8", change: null, status: "rejected", createdAt: t(-6, 9), decidedBy: "林雅婷", decidedAt: t(-6, 11) },
  ];

  const logs: LogEntry[] = [
    { id: "l1", time: t(-6, 9), suggestionId: "s6", title: "將「營業稅申報」的截止日期延後三天", action: "proposed", actor: "AI 助理", result: "等待管理者核准" },
    { id: "l2", time: t(-6, 11), suggestionId: "s6", title: "將「營業稅申報」的截止日期延後三天", action: "rejected", actor: "林雅婷", result: "已拒絕，未執行任何變更" },
    { id: "l3", time: t(-2, 9), suggestionId: "s5", title: "將「診所評鑑文件整理」的優先程度調為高", action: "proposed", actor: "AI 助理", result: "等待管理者核准" },
    { id: "l4", time: t(-2, 10), suggestionId: "s5", title: "將「診所評鑑文件整理」的優先程度調為高", action: "approved", actor: "林雅婷", result: "已套用：優先程度改為「高」" },
    { id: "l5", time: t(-1, 9), suggestionId: "s4", title: "將「醫療廢棄物清運合約比價」的截止日期延後一週", action: "proposed", actor: "AI 助理", result: "等待管理者核准" },
    { id: "l6", time: t(0, 8), suggestionId: "s1", title: "將「供應商請款單核銷」的優先程度調為高", action: "proposed", actor: "AI 助理", result: "等待管理者核准" },
    { id: "l7", time: t(0, 8), suggestionId: "s2", title: "提醒黃志豪「十一月薪資計算」已逾期", action: "proposed", actor: "AI 助理", result: "等待管理者核准" },
    { id: "l8", time: t(0, 8), suggestionId: "s3", title: "將「牙材月結採購單確認」標記為已完成", action: "proposed", actor: "AI 助理", result: "等待管理者核准" },
  ];

  return { companies, positions, members, tasks, suggestions, logs, currentUserId: "m1" };
}
