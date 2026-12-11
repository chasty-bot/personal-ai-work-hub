import { describe, expect, it } from "vitest";

import { buildSnapshot, checkNote, type SnapshotSourceTask } from "@/lib/ai-snapshot";

const names = ["林雅婷", "康澄診所"];
const keep = <T,>(items: readonly T[]) => [...items];
const reverse = <T,>(items: readonly T[]) => [...items].reverse();

function task(id: string, over: Partial<SnapshotSourceTask> = {}): SnapshotSourceTask {
  return {
    id,
    category: "財務",
    companyId: "company-uuid-1",
    assigneeId: "person-uuid-1",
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

describe("note check", () => {
  it("passes plain administrative wording", () => {
    expect(checkNote("廠商報價已回覆，待主管確認。", names)).toBeNull();
    expect(checkNote("改用 Excel 整理後轉 PDF", names)).toBeNull();
  });

  it("rejects contact details, links and long numbers", () => {
    expect(checkNote("請寄到 amy@example.com", names)).toBe("contact");
    expect(checkNote("資料在 https://example.com/a", names)).toBe("link");
    expect(checkNote("聯絡 0912-345-678", names)).toBe("number");
    expect(checkNote("聯絡０９１２３４５６７８", names)).toBe("number");
    expect(checkNote("證號 A123456789", names)).toBe("number");
  });

  it("rejects medical and personal wording, known names and personal titles", () => {
    expect(checkNote("病患下週回診需提醒", names)).toBe("sensitive_word");
    expect(checkNote("請林雅婷協助確認", names)).toBe("known_name");
    expect(checkNote("轉交康澄診所櫃台", names)).toBe("known_name");
    expect(checkNote("王先生來電詢問", names)).toBe("person_reference");
  });

  it("rejects what it has no basis to judge", () => {
    expect(checkNote("John Smith follow up", names)).toBe("unverified");
    expect(checkNote("123", names)).toBe("unverified");
    expect(checkNote("よろしく", names)).toBe("unverified");
    expect(checkNote("文".repeat(201), names)).toBe("too_long");
  });
});

describe("analysis snapshot", () => {
  const today = "2026-12-11";

  it("replaces every identifier with a code and carries no name, title or email", () => {
    const built = buildSnapshot(
      {
        tasks: [
          task("task-uuid-1", { notes: "待主管確認。" }),
          task("task-uuid-2", { companyId: "company-uuid-2", assigneeId: null, notes: "請林雅婷處理 a@b.co" }),
        ],
        knownNames: names,
      },
      today,
      keep,
    );
    expect(built.snapshot.tasks).toEqual([
      {
        task: "T01",
        company: "C01",
        assignee: "P01",
        category: "財務",
        status: "in_progress",
        priority: "high",
        createdOn: "2026-12-01",
        startOn: "2026-12-01",
        dueOn: "2026-12-20",
        updatedOn: "2026-12-10",
        completedOn: null,
        note: "待主管確認。",
      },
      expect.objectContaining({ task: "T02", company: "C02", assignee: null, note: null }),
    ]);
    const sent = JSON.stringify(built.snapshot);
    for (const secret of ["uuid", "林雅婷", "@", "康澄"]) expect(sent).not.toContain(secret);
    expect(built.key.tasks).toEqual({ T01: "task-uuid-1", T02: "task-uuid-2" });
    expect(built.report.notesExcluded).toEqual([{ task: "T02", reason: "contact" }]);
    expect(built.report).toMatchObject({ tasksRead: 2, tasksIncluded: 2, notesIncluded: 1, notesEmpty: 0 });
  });

  it("gives codes in shuffled order, not database order", () => {
    const source = { tasks: [task("a"), task("b")], knownNames: [] };
    expect(buildSnapshot(source, today, reverse).key.tasks).toEqual({ T01: "b", T02: "a" });
  });

  it("never reports a completion date, even for finished tasks", () => {
    const built = buildSnapshot({ tasks: [task("a", { status: "done" })], knownNames: [] }, today, keep);
    expect(built.snapshot.tasks[0]?.completedOn).toBeNull();
    expect(built.snapshot.tasks[0]?.updatedOn).toBe("2026-12-10");
  });

  it("leaves out finished tasks unchanged for more than 14 days and rows it cannot classify", () => {
    const built = buildSnapshot(
      {
        tasks: [
          task("old", { status: "done", updatedAt: "2026-11-26T02:00:00Z" }),
          task("edge", { status: "done", updatedAt: "2026-11-27T02:00:00Z" }),
          task("odd", { status: "archived" }),
          task("open", { status: "pending", updatedAt: "2026-01-01T02:00:00Z" }),
        ],
        knownNames: [],
      },
      today,
      keep,
    );
    expect(Object.values(built.key.tasks).sort()).toEqual(["edge", "open"]);
    expect(built.report).toMatchObject({ tasksSkippedOldDone: 1, tasksSkippedOther: 1 });
  });

  it("uses the Taipei calendar date and a fixed category list", () => {
    const built = buildSnapshot(
      { tasks: [task("a", { updatedAt: "2026-12-10T17:30:00Z", category: "王小明專案" })], knownNames: [] },
      today,
      keep,
    );
    expect(built.snapshot.tasks[0]).toMatchObject({ updatedOn: "2026-12-11", category: "其他" });
  });
});
