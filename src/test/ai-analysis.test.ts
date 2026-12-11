import { describe, expect, it } from "vitest";

import {
  ANALYSIS_INSTRUCTIONS,
  ANALYSIS_PROMPT_VERSION,
  ANALYSIS_RAW_MAX,
  ANALYSIS_RESPONSE_SCHEMA,
  buildAnalysisInput,
  codesOf,
  isRealDate,
  neutraliseCodes,
  validateAnalysisResponse,
} from "@/lib/ai-analysis";
import {
  buildSnapshot,
  checkSnapshot,
  SNAPSHOT_TASK_FIELDS,
  toPreview,
  type SnapshotSourceTask,
} from "@/lib/ai-snapshot";

const names = ["林雅婷", "康澄診所", "王"];
const keep = <T>(items: readonly T[]) => [...items];
const ID_1 = "11111111-1111-4111-8111-111111111111";
const ID_2 = "22222222-2222-4222-8222-222222222222";

function task(id: string, over: Partial<SnapshotSourceTask> = {}): SnapshotSourceTask {
  return {
    id,
    category: "財務",
    companyId: "33333333-3333-4333-8333-333333333333",
    assigneeId: "44444444-4444-4444-8444-444444444444",
    startDate: "2026-12-01",
    dueDate: "2026-12-20",
    status: "in_progress",
    priority: "high",
    notes: "",
    createdAt: "2026-12-01T02:00:00Z",
    updatedAt: "2026-12-10T02:00:00Z",
    ...over,
  };
}

const built = buildSnapshot(
  {
    tasks: [
      task(ID_1, { notes: "待主管確認。" }),
      task(ID_2, { priority: "low", notes: "請林雅婷處理" }),
    ],
    knownNames: names,
  },
  "2026-12-11",
  keep,
);
const snapshot = built.snapshot;

const answer = (suggestions: unknown[], summary: unknown = "有一項高優先任務接近期限。") =>
  JSON.stringify({ summary, suggestions });
const good = {
  task_code: "T01",
  type: "priority",
  reason: "期限接近且尚未完成。",
  change: { priority: "medium" },
};
const check = (raw: string) => validateAnalysisResponse(raw, snapshot, names);
const codeOfFailure = (raw: string) => {
  const result = check(raw);
  return result.ok ? "ok" : result.code;
};

describe("instructions and input", () => {
  it("carry the fixed rules under version e1", () => {
    expect(ANALYSIS_PROMPT_VERSION).toBe("e1");
    for (const rule of [
      "updatedOn 是任務最後一次任何修改的日期，不是完成日期",
      "completedOn 為 null 代表完成日期未知",
      "不得自行計算或陳述完成率",
      "task_code 只能使用資料中出現的任務代號",
      "最多提出 10 筆建議",
      "priority（調整優先程度）",
      "status（調整狀態）",
      "reschedule（調整期限）",
      "reminder（提醒處理）",
    ]) {
      expect(ANALYSIS_INSTRUCTIONS).toContain(rule);
    }
  });

  it("send exactly the snapshot and nothing that identifies anyone", () => {
    const sent = buildAnalysisInput(snapshot);
    expect(JSON.parse(sent)).toEqual(snapshot);
    for (const secret of [ID_1, ID_2, "3333", "4444", "林雅婷", "康澄", "@"])
      expect(sent).not.toContain(secret);
    expect(Object.keys(JSON.parse(sent))).toEqual([
      "generatedOn",
      "doneIncludedIfChangedWithinDays",
      "tasks",
    ]);
  });

  it("allow no extra fields in the answer format", () => {
    expect(ANALYSIS_RESPONSE_SCHEMA.additionalProperties).toBe(false);
    expect(ANALYSIS_RESPONSE_SCHEMA.properties.suggestions.items.additionalProperties).toBe(false);
  });
});

describe("check of the data before it is sent", () => {
  it("passes what buildSnapshot makes, with exactly the allowed fields", () => {
    expect(checkSnapshot(snapshot, names)).toEqual([]);
    for (const row of snapshot.tasks)
      expect(Object.keys(row).sort()).toEqual([...SNAPSHOT_TASK_FIELDS].sort());
  });

  it("refuses a field outside the allowed list, even a harmless-looking one", () => {
    const extra = { ...snapshot, tasks: [{ ...snapshot.tasks[0], title: "年度預算" }] };
    expect(checkSnapshot(extra, names)).toContain("tasks[0] has fields outside the allowed list");
    expect(checkSnapshot({ ...snapshot, key: {} }, names)).toContain(
      "snapshot has fields outside the allowed list",
    );
  });

  it("refuses ids, emails, names and free text where a code, date or fixed value belongs", () => {
    const first = snapshot.tasks[0];
    const withRow = (over: object) =>
      checkSnapshot({ ...snapshot, tasks: [{ ...first, ...over }] }, names);
    expect(withRow({ task: ID_1 })).toContain("tasks[0].task is not a task code");
    expect(withRow({ company: "康澄診所" })).toContain("tasks[0].company is not a company code");
    expect(withRow({ assignee: "林雅婷" })).toContain("tasks[0].assignee is not a person code");
    expect(withRow({ category: "王小明專案" })).toContain(
      "tasks[0].category is not in the fixed list",
    );
    expect(withRow({ dueOn: "2026-12-20T00:00:00Z" })).toContain("tasks[0].dueOn is not a date");
    expect(withRow({ note: "請寄到 amy@example.com" })).toContain(
      "tasks[0].note did not pass the note check",
    );
    expect(withRow({ note: "請林雅婷協助" })).toContain(
      "tasks[0].note did not pass the note check",
    );
    expect(withRow({ note: `見 ${ID_1}` })).toContain(
      "contains something shaped like a database id",
    );
  });

  it("gives the preview no key and no id, only the names of tasks whose note was left out", () => {
    const preview = toPreview(
      built,
      new Map([
        [ID_1, "年度預算"],
        [ID_2, "採購合約"],
      ]),
    );
    expect(Object.keys(preview).sort()).toEqual(["excludedNoteTitles", "report", "snapshot"]);
    expect(preview.snapshot).toBe(built.snapshot);
    expect(preview.excludedNoteTitles).toEqual({ T02: "採購合約" });
    const text = JSON.stringify(preview);
    for (const secret of [ID_1, ID_2, "3333", "4444", "年度預算"])
      expect(text).not.toContain(secret);
  });
});

describe("check of the AI answer", () => {
  it("accepts a well-formed answer in the form the database takes", () => {
    const result = check(
      answer([
        good,
        { task_code: "T02", type: "reminder", reason: "已久未更新。", change: null },
        {
          task_code: "T01",
          type: "reschedule",
          reason: "需要更多時間。",
          change: { dueDate: "2026-12-31" },
        },
        { task_code: "T02", type: "status", reason: "可先暫停。", change: { status: "paused" } },
      ]),
    );
    expect(result).toEqual({
      ok: true,
      summary: "有一項高優先任務接近期限。",
      suggestions: [
        good,
        { task_code: "T02", type: "reminder", reason: "已久未更新。", change: null },
        {
          task_code: "T01",
          type: "reschedule",
          reason: "需要更多時間。",
          change: { dueDate: "2026-12-31" },
        },
        { task_code: "T02", type: "status", reason: "可先暫停。", change: { status: "paused" } },
      ],
      flags: [],
      codesReplaced: 0,
    });
  });

  it("accepts an answer with no suggestions", () => {
    expect(check(answer([]))).toMatchObject({ ok: true, suggestions: [] });
  });

  it("fails the whole answer when its shape is wrong", () => {
    expect(codeOfFailure("抱歉，我無法處理")).toBe("not_json");
    expect(codeOfFailure("[]")).toBe("bad_shape");
    expect(codeOfFailure(JSON.stringify({ summary: "好", suggestions: [], note: "x" }))).toBe(
      "bad_shape",
    );
    expect(codeOfFailure(JSON.stringify({ summary: "好" }))).toBe("bad_shape");
    expect(codeOfFailure(JSON.stringify({ summary: "好", suggestions: {} }))).toBe("bad_shape");
    expect(codeOfFailure(answer([], ""))).toBe("bad_summary");
    expect(codeOfFailure(answer([], "   "))).toBe("bad_summary");
    expect(codeOfFailure(answer([], 5))).toBe("bad_summary");
    expect(codeOfFailure(answer([], "文".repeat(1001)))).toBe("bad_summary");
    expect(codeOfFailure(answer([], "文".repeat(1000)))).toBe("ok");
    expect(codeOfFailure(" ".repeat(200_001))).toBe("too_long");
  });

  it("refuses 11 suggestions instead of cutting the list", () => {
    expect(codeOfFailure(answer(Array.from({ length: 11 }, () => good)))).toBe("too_many");
    expect(codeOfFailure(answer(Array.from({ length: 10 }, () => good)))).toBe("ok");
  });

  it("fails the whole answer for one malformed suggestion, as the database does", () => {
    const one = (over: object, drop?: string) => {
      const item: Record<string, unknown> = { ...good, ...over };
      if (drop) delete item[drop];
      return codeOfFailure(answer([good, item]));
    };
    expect(one({ title: "自訂標題" })).toBe("bad_suggestion");
    expect(one({ task_id: ID_1 })).toBe("contains_database_id");
    expect(one({}, "reason")).toBe("bad_suggestion");
    expect(one({ task_code: 1 })).toBe("bad_suggestion");
    expect(one({ task_code: ID_1 })).toBe("contains_database_id");
    expect(one({ task_code: "t01" })).toBe("bad_task_code");
    expect(one({ task_code: "T99" })).toBe("unknown_task_code");
    expect(one({ type: "delete" })).toBe("bad_type");
    expect(one({ reason: "  " })).toBe("bad_reason");
    expect(one({ reason: "文".repeat(501) })).toBe("bad_reason");
    expect(one({ change: null })).toBe("bad_change");
    expect(one({ change: { priority: "urgent" } })).toBe("bad_change");
    expect(one({ change: { status: "paused" } })).toBe("bad_change");
    expect(one({ change: { priority: "low", status: "done" } })).toBe("bad_change");
    expect(one({ type: "status", change: { status: "archived" } })).toBe("bad_change");
    expect(one({ type: "reschedule", change: { dueDate: "2026-02-30" } })).toBe("bad_change");
    expect(one({ type: "reschedule", change: { dueDate: "2026/12/31" } })).toBe("bad_change");
    expect(one({ type: "reminder", change: { priority: "low" } })).toBe("bad_change");
    expect(one({ type: "reminder", change: {} })).toBe("bad_change");
    expect(one({ change: { priority: "high" } })).toBe("same_as_current");
    expect(one({ type: "status", change: { status: "in_progress" } })).toBe("same_as_current");
    expect(one({ type: "reschedule", change: { dueDate: "2026-12-20" } })).toBe("same_as_current");
    const failed = check(answer([good, { ...good, type: "delete" }]));
    expect(failed).toMatchObject({ ok: false, index: 1 });
  });

  it("leaves repeats and a due date before the start for the database to skip and count", () => {
    const result = check(
      answer([
        good,
        good,
        {
          task_code: "T01",
          type: "reschedule",
          reason: "提前。",
          change: { dueDate: "2026-11-01" },
        },
      ]),
    );
    expect(result).toMatchObject({ ok: true });
    expect(result.ok && result.suggestions).toHaveLength(3);
  });

  it("refuses database ids and email addresses anywhere in the text", () => {
    expect(codeOfFailure(answer([], `請見 ${ID_1}`))).toBe("contains_database_id");
    expect(codeOfFailure(answer([{ ...good, reason: `任務 ${ID_2.toUpperCase()} 逾期` }]))).toBe(
      "contains_database_id",
    );
    expect(codeOfFailure(answer([{ ...good, reason: "請聯絡 amy@example.com" }]))).toBe(
      "contains_email",
    );
    expect(codeOfFailure(answer([{ ...good, reason: "完成度 @ 80% 左右" }]))).toBe("ok");
  });

  it("refuses a known name without returning it, and ignores one-character names", () => {
    const result = check(
      answer(
        [good, { ...good, type: "reminder", change: null, reason: "建議由林雅婷跟進。" }],
        "王牌任務進度正常。",
      ),
    );
    expect(result).toMatchObject({ ok: false, code: "contains_known_name" });
    expect(JSON.stringify(result)).not.toContain("林雅婷");
    expect(check(answer([], "王牌任務進度正常。"))).toMatchObject({ ok: true, flags: [] });
  });

  it("T30 raw sensitivity takes precedence over the actual length limit and malformed JSON", () => {
    const prefix = "文".repeat(ANALYSIS_RAW_MAX + 1);
    expect(codeOfFailure(prefix + "林雅婷")).toBe("contains_known_name");
    expect(codeOfFailure(prefix + "test@example.com")).toBe("contains_email");
    expect(codeOfFailure(prefix + ID_1)).toBe("contains_database_id");
    expect(codeOfFailure(prefix)).toBe("too_long");
  });

  it("scans nested fields, arrays and malformed text repeatedly without regex state", () => {
    for (let repeat = 0; repeat < 3; repeat++) {
      expect(codeOfFailure(JSON.stringify({ nested: [{ person: "林雅婷" }] }))).toBe(
        "contains_known_name",
      );
      expect(codeOfFailure(`not JSON: test@example.com`)).toBe("contains_email");
      expect(codeOfFailure(`not JSON: ${ID_1}`)).toBe("contains_database_id");
      expect(codeOfFailure(answer([]))).toBe("ok");
    }
    expect(codeOfFailure('{"summary":"\\u6797\\u96c5\\u5a77","suggestions":[]}')).toBe(
      "contains_known_name",
    );
  });
});

describe("codes in the text", () => {
  const codes = codesOf(snapshot);

  it("are replaced with wording that keeps the meaning", () => {
    expect(neutraliseCodes("T01 已接近期限，與 T02 同一負責人 P01。", codes, "T01")).toEqual({
      text: "此任務已接近期限，與另一項任務同一某位人員。",
      replaced: 3,
    });
    expect(neutraliseCodes("任務 T01 屬於公司 C01", codes, "T01").text).toBe("此任務屬於某間公司");
    expect(neutraliseCodes("T02 與 T01 進度落後", codes, null).text).toBe(
      "某項任務與某項任務進度落後",
    );
  });

  it("leave alone what only looks like a code", () => {
    for (const text of ["改用 T99 表單", "型號 XT01A", "ISO9001 與 P2P", "C02 不在這次資料中"]) {
      expect(neutraliseCodes(text, codes, "T01")).toEqual({ text, replaced: 0 });
    }
  });

  it("are replaced in the saved summary and reasons and counted", () => {
    const result = check(answer([{ ...good, reason: "T01 的期限接近。" }], "T02 需要注意。"));
    expect(result).toMatchObject({
      ok: true,
      summary: "某項任務需要注意。",
      suggestions: [{ reason: "此任務的期限接近。" }],
      codesReplaced: 2,
    });
  });
});

describe("real calendar dates", () => {
  it("match the database rule", () => {
    expect(isRealDate("2028-02-29")).toBe(true);
    expect(isRealDate("2026-02-29")).toBe(false);
    expect(isRealDate("2026-13-01")).toBe(false);
    expect(isRealDate("2026-12-00")).toBe(false);
    expect(isRealDate("2026-1-5")).toBe(false);
    expect(isRealDate("0000-01-01")).toBe(false);
  });
});
