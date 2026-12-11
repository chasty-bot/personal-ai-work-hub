// Stage B: turns task rows into the minimal, de-identified data that AI analysis may receive.
// Pure and client-safe so it can be tested; it is only ever run on the server (ai-snapshot.server.ts).
// Nothing here calls AI.
import { CATEGORIES, PRIORITIES, TASK_STATUSES, type Priority, type TaskStatus } from "./types";

/** Finished tasks are included only when last changed within this many days. */
export const SNAPSHOT_DONE_WINDOW_DAYS = 14;
export const SNAPSHOT_NOTE_MAX = 200;
export const SNAPSHOT_TASK_LIMIT = 300;
/** Timestamps become calendar dates in this zone; the server cannot know the viewer's. */
export const SNAPSHOT_TIME_ZONE = "Asia/Taipei";

export type NoteExclusion =
  | "too_long"
  | "contact"
  | "link"
  | "number"
  | "sensitive_word"
  | "known_name"
  | "person_reference"
  | "unverified";

export const NOTE_EXCLUSION_LABELS: Record<NoteExclusion, string> = {
  too_long: `超過 ${SNAPSHOT_NOTE_MAX} 字，無法逐一確認`,
  contact: "含電子郵件或帳號符號",
  link: "含網址",
  number: "含較長的數字（可能是電話、證號或病歷號）",
  sensitive_word: "含個資、醫療或帳密相關字詞",
  known_name: "含系統內的人員或公司名稱",
  person_reference: "含對個人的稱呼",
  unverified: "內容無法判斷是否安全",
};

const SENSITIVE_WORDS = [
  "病患", "病人", "患者", "個案", "病歷", "病史", "診斷", "處方", "用藥", "藥物", "檢驗", "檢查報告",
  "手術", "住院", "回診", "就診", "看診", "症狀", "過敏", "懷孕", "確診", "身分證", "身份證", "健保卡",
  "護照", "生日", "出生", "住址", "地址", "電話", "手機", "密碼", "帳號", "帳戶", "信用卡", "薪資", "薪水",
] as const;
const PERSON_WORDS = ["先生", "小姐", "女士", "太太"] as const;
/** Latin words that are known to be harmless; any other Latin word could be a name or an account. */
const ALLOWED_LATIN: ReadonlySet<string> = new Set([
  "ai", "pdf", "excel", "word", "it", "hr", "iso", "kpi", "ok", "n8n", "app", "erp", "his", "sop",
]);
const ALLOWED_CHARS = /^[\u3400-\u4dbf\u4e00-\u9fff0-9\s。、「」『』《》〈〉…—·\-.,;:?!()[\]/%+#&"'~=$]*$/;
const HAS_CJK = /[\u3400-\u4dbf\u4e00-\u9fff]/;

/**
 * A note passes only when nothing suspicious is found AND everything in it is recognised.
 * It cannot recognise a personal name that is not in `knownNames` and carries no title.
 */
export function checkNote(text: string, knownNames: readonly string[]): NoteExclusion | null {
  // NFKC folds full-width digits, letters and punctuation into their ordinary forms.
  const note = text.normalize("NFKC").trim();
  if (note.length > SNAPSHOT_NOTE_MAX) return "too_long";
  if (note.includes("@")) return "contact";
  if (/https?:|www\.|\.(com|tw|net|org|io)\b/i.test(note)) return "link";
  const digitsJoined = note.replace(/(?<=\d)[\s\-()/.]+(?=\d)/g, "");
  if (/\d{5,}/.test(digitsJoined) || /[A-Za-z][12]\d{8}/.test(note)) return "number";
  if (SENSITIVE_WORDS.some((w) => note.includes(w))) return "sensitive_word";
  const lower = note.toLowerCase();
  if (/password|passwd|patient/.test(lower)) return "sensitive_word";
  for (const name of knownNames) {
    const n = name.normalize("NFKC").trim().toLowerCase();
    if (n.length >= 2 && lower.includes(n)) return "known_name";
  }
  if (PERSON_WORDS.some((w) => note.includes(w))) return "person_reference";
  const latin = lower.match(/[a-z][a-z0-9]*/g) ?? [];
  if (latin.some((word) => !ALLOWED_LATIN.has(word))) return "unverified";
  const rest = lower.replace(/[a-z][a-z0-9]*/g, "");
  if (!ALLOWED_CHARS.test(rest)) return "unverified";
  // Digits or symbols alone give nothing to judge by.
  if (!HAS_CJK.test(note) && latin.length === 0) return "unverified";
  return null;
}

export interface SnapshotSourceTask {
  id: string;
  category: string;
  companyId: string;
  assigneeId: string | null;
  /** yyyy-MM-dd */
  startDate: string;
  /** yyyy-MM-dd */
  dueDate: string;
  status: string;
  priority: string;
  notes: string;
  /** ISO timestamps */
  createdAt: string;
  updatedAt: string;
}

export interface SnapshotSource {
  tasks: SnapshotSourceTask[];
  /** Names are used only to reject notes that mention them; they never enter the snapshot. */
  knownNames: string[];
}

/** One task as AI would receive it. No title, no names, no ids from the database. */
export interface SnapshotTask {
  task: string;
  company: string;
  assignee: string | null;
  category: string;
  status: TaskStatus;
  priority: Priority;
  createdOn: string;
  startOn: string;
  dueOn: string;
  /** Date of the last change of any kind; not a completion date. */
  updatedOn: string;
  /** Always null for now: the database does not record when a task was finished. */
  completedOn: string | null;
  note: string | null;
}

export interface AnalysisSnapshot {
  generatedOn: string;
  /** Finished tasks are included only when their last change of any kind is within this many days. */
  doneIncludedIfChangedWithinDays: number;
  tasks: SnapshotTask[];
}

/**
 * The only fields AI analysis may receive. `buildSnapshot` writes exactly these and
 * `checkSnapshot` refuses anything else, so a new field cannot reach AI by accident.
 */
export const SNAPSHOT_FIELDS = ["generatedOn", "doneIncludedIfChangedWithinDays", "tasks"] as const;
export const SNAPSHOT_TASK_FIELDS = [
  "task",
  "company",
  "assignee",
  "category",
  "status",
  "priority",
  "createdOn",
  "startOn",
  "dueOn",
  "updatedOn",
  "completedOn",
  "note",
] as const satisfies readonly (keyof SnapshotTask)[];

/** Code → database id. Made and kept on the server for one run; never accepted from the browser. */
export interface SnapshotKey {
  tasks: Record<string, string>;
  companies: Record<string, string>;
  people: Record<string, string>;
}

export interface SnapshotReport {
  tasksRead: number;
  tasksIncluded: number;
  /** Finished tasks whose last change is older than the window. */
  tasksSkippedOldDone: number;
  /** Rows with an unknown status or priority, or beyond the task limit. */
  tasksSkippedOther: number;
  notesIncluded: number;
  notesEmpty: number;
  notesExcluded: { task: string; reason: NoteExclusion }[];
}

export interface BuiltSnapshot {
  snapshot: AnalysisSnapshot;
  key: SnapshotKey;
  report: SnapshotReport;
}

/**
 * What the browser gets for the preview: the data as AI would receive it and the report.
 * No code-to-id key. Task names are given only for tasks whose note was left out, as plain text.
 */
export interface SnapshotPreview {
  snapshot: AnalysisSnapshot;
  report: SnapshotReport;
  excludedNoteTitles: Record<string, string>;
}

export type SnapshotPreviewResult = ({ ok: true } & SnapshotPreview) | { ok: false; message: string };

/** `titleOf` maps a database task id to its name; only the names of excluded-note tasks are used. */
export function toPreview(built: BuiltSnapshot, titleOf: ReadonlyMap<string, string>): SnapshotPreview {
  const excludedNoteTitles: Record<string, string> = {};
  for (const { task } of built.report.notesExcluded) {
    const id = built.key.tasks[task];
    excludedNoteTitles[task] = (id ? titleOf.get(id) : undefined) ?? "—";
  }
  return { snapshot: built.snapshot, report: built.report, excludedNoteTitles };
}

/** Calendar date (yyyy-MM-dd) of a moment in the snapshot's time zone. */
export function dateInZone(moment: string | Date, timeZone: string = SNAPSHOT_TIME_ZONE): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(
    typeof moment === "string" ? new Date(moment) : moment,
  );
}

function daysBetween(fromKey: string, toKey: string): number {
  return Math.round(
    (new Date(`${toKey}T00:00:00Z`).getTime() - new Date(`${fromKey}T00:00:00Z`).getTime()) / 86_400_000,
  );
}

/** Random order, so a code says nothing about creation order, alphabet or database id. */
export function secureShuffle<T>(items: readonly T[]): T[] {
  const out = [...items];
  const random = new Uint32Array(out.length);
  crypto.getRandomValues(random);
  for (let i = out.length - 1; i > 0; i--) {
    const j = (random[i] ?? 0) % (i + 1);
    const a = out[i] as T;
    out[i] = out[j] as T;
    out[j] = a;
  }
  return out;
}

function assignCodes(ids: string[], prefix: string, shuffle: <T>(items: readonly T[]) => T[]) {
  const width = Math.max(2, String(ids.length).length);
  const codeOf = new Map<string, string>();
  const key: Record<string, string> = {};
  shuffle([...new Set(ids)]).forEach((id, index) => {
    const code = `${prefix}${String(index + 1).padStart(width, "0")}`;
    codeOf.set(id, code);
    key[code] = id;
  });
  return { codeOf, key };
}

export function buildSnapshot(
  source: SnapshotSource,
  today: string,
  shuffle: <T>(items: readonly T[]) => T[] = secureShuffle,
): BuiltSnapshot {
  const report: SnapshotReport = {
    tasksRead: source.tasks.length,
    tasksIncluded: 0,
    tasksSkippedOldDone: 0,
    tasksSkippedOther: 0,
    notesIncluded: 0,
    notesEmpty: 0,
    notesExcluded: [],
  };

  const kept: (SnapshotSourceTask & { status: TaskStatus; priority: Priority; updatedOn: string })[] = [];
  for (const t of source.tasks) {
    const status = TASK_STATUSES.find((s) => s === t.status);
    const priority = PRIORITIES.find((p) => p === t.priority);
    if (!status || !priority) {
      report.tasksSkippedOther++;
      continue;
    }
    const updatedOn = dateInZone(t.updatedAt);
    if (status === "done" && daysBetween(updatedOn, today) > SNAPSHOT_DONE_WINDOW_DAYS) {
      report.tasksSkippedOldDone++;
      continue;
    }
    if (kept.length >= SNAPSHOT_TASK_LIMIT) {
      report.tasksSkippedOther++;
      continue;
    }
    kept.push({ ...t, status, priority, updatedOn });
  }

  const tasks = assignCodes(kept.map((t) => t.id), "T", shuffle);
  const companies = assignCodes(kept.map((t) => t.companyId), "C", shuffle);
  const people = assignCodes(
    kept.flatMap((t) => (t.assigneeId ? [t.assigneeId] : [])),
    "P",
    shuffle,
  );

  const rows: SnapshotTask[] = kept.map((t) => {
    const code = tasks.codeOf.get(t.id) ?? "";
    const raw = t.notes.trim();
    let note: string | null = null;
    if (raw === "") {
      report.notesEmpty++;
    } else {
      const reason = checkNote(raw, source.knownNames);
      if (reason) report.notesExcluded.push({ task: code, reason });
      else {
        note = raw;
        report.notesIncluded++;
      }
    }
    return {
      task: code,
      company: companies.codeOf.get(t.companyId) ?? "",
      assignee: t.assigneeId ? (people.codeOf.get(t.assigneeId) ?? null) : null,
      category: CATEGORIES.find((c) => c === t.category) ?? "其他",
      status: t.status,
      priority: t.priority,
      createdOn: dateInZone(t.createdAt),
      startOn: t.startDate,
      dueOn: t.dueDate,
      updatedOn: t.updatedOn,
      completedOn: null,
      note,
    };
  });
  // Ordered by code so the list does not follow the database's order either.
  rows.sort((a, b) => a.task.localeCompare(b.task));
  report.notesExcluded.sort((a, b) => a.task.localeCompare(b.task));
  report.tasksIncluded = rows.length;

  return {
    snapshot: { generatedOn: today, doneIncludedIfChangedWithinDays: SNAPSHOT_DONE_WINDOW_DAYS, tasks: rows },
    key: { tasks: tasks.key, companies: companies.key, people: people.key },
    report,
  };
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const DATABASE_ID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

function sameKeys(value: object, allowed: readonly string[]): boolean {
  const keys = Object.keys(value);
  return keys.length === allowed.length && allowed.every((k) => keys.includes(k));
}

/**
 * Last check before anything is sent to AI or shown as "what AI would receive". Works from the
 * allowed field list and each field's fixed form, not from a search for bad words: a value passes
 * only when it is a code, a date, a value from a fixed list, or a note that passes `checkNote`.
 * Returns the problems found; an empty list means the data may be sent.
 */
export function checkSnapshot(value: unknown, knownNames: readonly string[]): string[] {
  const problems: string[] = [];
  if (typeof value !== "object" || value === null || Array.isArray(value)) return ["snapshot is not an object"];
  if (!sameKeys(value, SNAPSHOT_FIELDS)) problems.push("snapshot has fields outside the allowed list");
  const top = value as Record<string, unknown>;
  if (typeof top["generatedOn"] !== "string" || !DAY.test(top["generatedOn"])) problems.push("generatedOn is not a date");
  if (top["doneIncludedIfChangedWithinDays"] !== SNAPSHOT_DONE_WINDOW_DAYS) {
    problems.push("doneIncludedIfChangedWithinDays is not the fixed window");
  }
  const tasks = top["tasks"];
  if (!Array.isArray(tasks)) return [...problems, "tasks is not a list"];
  if (tasks.length > SNAPSHOT_TASK_LIMIT) problems.push("too many tasks");

  const isDay = (v: unknown) => typeof v === "string" && DAY.test(v);
  const isCode = (v: unknown, prefix: string) => typeof v === "string" && new RegExp(`^${prefix}\\d{2,4}$`).test(v);
  const oneOf = (v: unknown, list: readonly string[]) => typeof v === "string" && list.includes(v);
  const seen = new Set<unknown>();
  tasks.forEach((row: unknown, i) => {
    const at = `tasks[${i}]`;
    if (typeof row !== "object" || row === null || Array.isArray(row)) {
      problems.push(`${at} is not an object`);
      return;
    }
    if (!sameKeys(row, SNAPSHOT_TASK_FIELDS)) problems.push(`${at} has fields outside the allowed list`);
    const t = row as Record<string, unknown>;
    if (!isCode(t["task"], "T")) problems.push(`${at}.task is not a task code`);
    else if (seen.has(t["task"])) problems.push(`${at}.task is used twice`);
    seen.add(t["task"]);
    if (!isCode(t["company"], "C")) problems.push(`${at}.company is not a company code`);
    if (t["assignee"] !== null && !isCode(t["assignee"], "P")) problems.push(`${at}.assignee is not a person code`);
    if (!oneOf(t["category"], CATEGORIES)) problems.push(`${at}.category is not in the fixed list`);
    if (!oneOf(t["status"], TASK_STATUSES)) problems.push(`${at}.status is not in the fixed list`);
    if (!oneOf(t["priority"], PRIORITIES)) problems.push(`${at}.priority is not in the fixed list`);
    for (const field of ["createdOn", "startOn", "dueOn", "updatedOn"] as const) {
      if (!isDay(t[field])) problems.push(`${at}.${field} is not a date`);
    }
    if (t["completedOn"] !== null && !isDay(t["completedOn"])) problems.push(`${at}.completedOn is not a date`);
    const note = t["note"];
    if (note !== null && (typeof note !== "string" || note.trim() === "" || checkNote(note, knownNames) !== null)) {
      problems.push(`${at}.note did not pass the note check`);
    }
  });

  // Belt and braces over the whole text: nothing shaped like a database id or an email address.
  const text = JSON.stringify(value);
  if (DATABASE_ID.test(text)) problems.push("contains something shaped like a database id");
  if (text.includes("@")) problems.push("contains an @ sign");
  return problems;
}
