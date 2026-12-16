// Phase one (plan V3.4): overview rules P0-2 to P0-5, deactivated organisations (G-2, G-3), the
// priority list (Q-5), list paging (Q-4), sample-data marking (Q-8) and read-only AI permissions
// (Q-3). Pure functions only: nothing here signs in or reaches a database.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

// The database client is not part of these tests: only the page-size rule is read from that file.
vi.mock("@/integrations/supabase/client", () => ({ supabase: {} }));

import {
  AI_FEATURES_ENABLED,
  AI_PERMISSION_KEYS,
  canEditPermission,
  isAiPagePath,
} from "@/lib/ai-features";
import { clampPageSize, TASK_PAGE_SIZE_DEFAULT, TASK_PAGE_SIZE_MAX } from "@/lib/data-access";
import {
  msUntilNextTaipeiMidnight,
  taipeiDateKey,
  TODAY_RECHECK_MS,
  watchTaipeiToday,
} from "@/lib/taipei-date";
import {
  allowedMemberCompanyIds,
  companiesForMember,
  companiesForNewTask,
  companiesForTask,
  completionRate,
  daysSinceUpdate,
  DEMO_RECORD_IDS,
  getTaskStats,
  getWorkloads,
  isDemoRecordId,
  isTodayTask,
  PRIORITY_LIST_SIZE,
  rankOpenTasks,
  validateTaskCompany,
} from "@/lib/task-rules";
import type { Company, Task } from "@/lib/types";

const TODAY = "2026-12-11";
const task = (over: Partial<Task>): Task => ({
  id: "x",
  title: "任務",
  category: "其他",
  companyId: "c1",
  assigneeId: "m1",
  startDate: "2026-12-01",
  dueDate: "2026-12-20",
  status: "pending",
  priority: "medium",
  notes: "",
  updatedAt: "2026-12-11T02:00:00Z",
  ...over,
});

describe("P0-2 and P0-3 today's tasks", () => {
  it("counts a task only when it is due today and neither done nor paused", () => {
    expect(isTodayTask(task({ dueDate: TODAY }), TODAY)).toBe(true);
    expect(isTodayTask(task({ dueDate: TODAY, status: "in_progress" }), TODAY)).toBe(true);
    expect(isTodayTask(task({ dueDate: TODAY, status: "review" }), TODAY)).toBe(true);
    expect(isTodayTask(task({ dueDate: TODAY, status: "done" }), TODAY)).toBe(false);
    expect(isTodayTask(task({ dueDate: TODAY, status: "paused" }), TODAY)).toBe(false);
  });

  it("ignores the start date: starting today without being due today does not count", () => {
    expect(isTodayTask(task({ startDate: TODAY, dueDate: "2026-12-20" }), TODAY)).toBe(false);
    expect(isTodayTask(task({ startDate: "2026-12-01", dueDate: TODAY }), TODAY)).toBe(true);
  });
});

describe("P0-3 paused work is not unfinished work", () => {
  const paused = task({ id: "p", status: "paused", dueDate: "2026-12-01" });
  const done = task({ id: "d", status: "done", dueDate: "2026-12-01" });

  it("leaves paused and done tasks out of overdue, today, the open count and the priority list", () => {
    const stats = getTaskStats([paused, done, task({ id: "o", dueDate: "2026-12-01" })], TODAY);
    expect(stats).toMatchObject({ overdue: 1, today: 0, open: 1, paused: 1, done: 1 });
    expect(rankOpenTasks([paused, done], TODAY)).toEqual([]);
  });

  it("leaves paused and done tasks out of a person's unfinished workload", () => {
    const [load] = getWorkloads([paused, done, task({ id: "o" })], TODAY);
    expect(load).toMatchObject({ assigneeId: "m1", total: 3, open: 1, overdue: 0 });
  });
});

describe("P0-4 completion rate", () => {
  it("divides done by everything that is not paused", () => {
    expect(completionRate(1, 4, 0)).toBe(25);
    expect(completionRate(1, 4, 2)).toBe(50);
    expect(completionRate(2, 3, 0)).toBe(67);
  });

  it("is 0% when nothing counts", () => {
    expect(completionRate(0, 0, 0)).toBe(0);
    expect(completionRate(0, 3, 3)).toBe(0);
  });

  it("is what the overview numbers use", () => {
    const stats = getTaskStats(
      [
        task({ id: "a", status: "done" }),
        task({ id: "b" }),
        task({ id: "c", status: "paused" }),
        task({ id: "d", status: "paused" }),
      ],
      TODAY,
    );
    expect(stats).toMatchObject({ total: 4, paused: 2, counted: 2, done: 1, completionRate: 50 });
  });
});

describe("P0-5 dates are Taiwan dates on every device", () => {
  const original = process.env["TZ"];
  afterEach(() => {
    if (original === undefined) delete process.env["TZ"];
    else process.env["TZ"] = original;
  });

  it.each(["UTC", "America/Los_Angeles", "Asia/Tokyo", "Pacific/Kiritimati"])(
    "gives the same date when the device is set to %s",
    (zone) => {
      process.env["TZ"] = zone;
      // 23:59:59 and 00:00:00 in Taiwan are different days.
      expect(taipeiDateKey("2026-12-16T15:59:59Z")).toBe("2026-12-16");
      expect(taipeiDateKey("2026-12-16T16:00:00Z")).toBe("2026-12-17");
      expect(taipeiDateKey(new Date("2026-12-31T16:00:00Z"))).toBe("2027-01-01");
      // "Days since the last change" uses the same Taiwan date.
      expect(daysSinceUpdate(task({ updatedAt: "2026-12-10T16:30:00Z" }), TODAY)).toBe(0);
      expect(daysSinceUpdate(task({ updatedAt: "2026-12-10T15:30:00Z" }), TODAY)).toBe(1);
    },
  );

  it("knows how long is left until Taiwan's midnight", () => {
    expect(msUntilNextTaipeiMidnight(Date.parse("2026-12-16T15:59:30Z"))).toBe(30_000);
    expect(msUntilNextTaipeiMidnight(Date.parse("2026-12-16T16:00:00Z"))).toBe(86_400_000);
  });
});

describe("Q-6 the date is re-checked while the page stays open", () => {
  afterEach(() => vi.useRealTimers());

  it("reports at once, at Taiwan's midnight, at least every 60 seconds, and on return to the foreground", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-16T15:59:30Z")); // 23:59:30 in Taiwan
    const seen: string[] = [];
    const stop = watchTaipeiToday((d) => seen.push(d));
    expect(seen).toEqual(["2026-12-16"]);

    // Thirty seconds later it is 00:00:00 in Taiwan; the change arrives within a second of it.
    vi.advanceTimersByTime(31_000);
    expect(seen.at(-1)).toBe("2026-12-17");
    const afterMidnight = seen.length;

    expect(TODAY_RECHECK_MS).toBeLessThanOrEqual(60_000);
    vi.advanceTimersByTime(60_000);
    expect(seen.length).toBeGreaterThan(afterMidnight);

    const beforeFocus = seen.length;
    window.dispatchEvent(new Event("focus"));
    document.dispatchEvent(new Event("visibilitychange"));
    expect(seen.length).toBeGreaterThan(beforeFocus);

    stop();
    const stopped = seen.length;
    vi.advanceTimersByTime(86_400_000 * 2);
    window.dispatchEvent(new Event("focus"));
    expect(seen.length).toBe(stopped);
  });
});

describe("Q-5 the overview's priority list", () => {
  it("shows five tasks, in the existing order: overdue, then priority, then due date", () => {
    expect(PRIORITY_LIST_SIZE).toBe(5);
    const many = [
      task({ id: "n1", priority: "low", dueDate: "2026-12-30" }),
      task({ id: "n2", priority: "medium", dueDate: "2026-12-29" }),
      task({ id: "n3", priority: "high", dueDate: "2026-12-28" }),
      task({ id: "n4", priority: "high", dueDate: "2026-12-27" }),
      task({ id: "late-low", priority: "low", dueDate: "2026-12-02" }),
      task({ id: "late-high", priority: "high", dueDate: "2026-12-03" }),
      task({ id: "n5", priority: "medium", dueDate: "2026-12-12" }),
    ];
    expect(
      rankOpenTasks(many, TODAY)
        .slice(0, PRIORITY_LIST_SIZE)
        .map((t) => t.id),
    ).toEqual(["late-high", "late-low", "n4", "n3", "n5"]);
  });
});

describe("G-2 tasks and deactivated organisations (screen rule only; the database rule is not built yet)", () => {
  const companies: Company[] = [
    { id: "on", name: "啟用中", kind: "company", active: true },
    { id: "off", name: "已停用", kind: "clinic", active: false },
    { id: "off2", name: "另一個已停用", kind: "clinic", active: false },
  ];

  it("offers only active organisations for a new task and refuses a deactivated one", () => {
    expect(companiesForNewTask(companies).map((c) => c.id)).toEqual(["on"]);
    expect(validateTaskCompany("on", null, companies)).toBeNull();
    expect(validateTaskCompany("off", null, companies)).toBe("已停用的公司或診所不可新增任務");
  });

  it("keeps a past task in its deactivated organisation editable", () => {
    expect(companiesForTask(companies, "off").map((c) => c.id)).toEqual(["on", "off"]);
    expect(validateTaskCompany("off", "off", companies)).toBeNull();
  });

  it("refuses moving a task into a deactivated organisation and allows moving one out", () => {
    expect(validateTaskCompany("off", "on", companies)).toBe("不可將任務轉移到已停用的公司或診所");
    expect(validateTaskCompany("off2", "off", companies)).toBe(
      "不可將任務轉移到已停用的公司或診所",
    );
    expect(validateTaskCompany("on", "off", companies)).toBeNull();
  });

  it("refuses an organisation the person cannot see", () => {
    expect(validateTaskCompany("elsewhere", null, companies)).not.toBeNull();
  });
});

describe("G-3 people and deactivated organisations (screen rule only; the database rule is not built yet)", () => {
  const companies: Company[] = [
    { id: "on", name: "啟用中", kind: "company", active: true },
    { id: "off", name: "已停用", kind: "clinic", active: false },
  ];

  it("does not offer a deactivated organisation to a new account or to someone not already in it", () => {
    expect(companiesForMember(companies, []).map((c) => c.id)).toEqual(["on"]);
    expect(allowedMemberCompanyIds(["on", "off"], [], companies)).toEqual(["on"]);
    expect(allowedMemberCompanyIds(["off"], ["on"], companies)).toEqual([]);
  });

  it("keeps an existing link to a deactivated organisation, which can also be removed", () => {
    expect(companiesForMember(companies, ["off"]).map((c) => c.id)).toEqual(["on", "off"]);
    expect(allowedMemberCompanyIds(["on", "off"], ["off"], companies)).toEqual(["on", "off"]);
    expect(allowedMemberCompanyIds(["on"], ["off"], companies)).toEqual(["on"]);
  });
});

describe("Q-8 sample rows are recognised by the set-up script's fixed ids only", () => {
  it("marks the fixed ids and nothing else", () => {
    expect(isDemoRecordId("00000000-0000-4000-8000-0000000000c1")).toBe(true);
    expect(isDemoRecordId("00000000-0000-4000-8000-000000000101")).toBe(true);
    expect(isDemoRecordId("3f2c9a1e-7b44-4d0a-9c1e-5a6b7c8d9e0f")).toBe(false);
    expect(isDemoRecordId("00000000-0000-4000-8000-0000000000c1-x")).toBe(false);
    expect(isDemoRecordId("")).toBe(false);
  });
});

describe("Q-3 AI permissions are kept but cannot be changed while AI features are off", () => {
  it("has the switch off", () => {
    expect(AI_FEATURES_ENABLED).toBe(false);
  });

  it("locks exactly the three AI permissions", () => {
    expect([...AI_PERMISSION_KEYS].sort()).toEqual(["ai_analyze", "ai_approve", "log_view"]);
    for (const key of AI_PERMISSION_KEYS) expect(canEditPermission(key)).toBe(false);
    for (const key of ["task_edit", "task_delete", "member_manage"] as const)
      expect(canEditPermission(key)).toBe(true);
    // The lock follows the switch: it is not a deletion of the permissions.
    expect(canEditPermission("ai_approve", true)).toBe(true);
  });

  it("leads the AI pages back to the overview", () => {
    for (const path of ["/assistant", "/approvals", "/logs", "/logs/", "/assistant/x"]) {
      expect(isAiPagePath(path)).toBe(true);
    }
    for (const path of ["/", "/tasks", "/companies", "/members", "/permissions", "/logsx"]) {
      expect(isAiPagePath(path)).toBe(false);
    }
  });
});

describe("Q-4 the task list is paged by the database", () => {
  it("defaults to 50 rows a page and never asks for more than 100", () => {
    expect(TASK_PAGE_SIZE_DEFAULT).toBe(50);
    expect(TASK_PAGE_SIZE_MAX).toBe(100);
    expect(clampPageSize(50)).toBe(50);
    expect(clampPageSize(100)).toBe(100);
    expect(clampPageSize(101)).toBe(100);
    expect(clampPageSize(5000)).toBe(100);
    expect(clampPageSize(0)).toBe(50);
    expect(clampPageSize(-3)).toBe(50);
    expect(clampPageSize(12.5)).toBe(50);
    expect(clampPageSize(Number.NaN)).toBe(50);
  });
});

describe("F-3 the sample-data list is exactly the set-up script's ids (static check of project files)", () => {
  const FIXED_ID = /00000000-0000-4000-8000-[0-9a-f]{12}/g;
  const idsIn = (path: string) =>
    [...new Set(readFileSync(resolve(process.cwd(), path), "utf8").match(FIXED_ID) ?? [])].sort();
  const setUpIds = idsIn("drizzle/migrations/0000_create_core_schema.sql");
  const testSeedIds = idsIn("docs/testing/d2-2-a-test-seed.sql");

  it("VF-10 equals the ids written by the set-up script: none missing, none extra", () => {
    expect(setUpIds.length).toBe(35);
    expect([...DEMO_RECORD_IDS].sort()).toEqual(setUpIds);
    expect(new Set(DEMO_RECORD_IDS).size).toBe(DEMO_RECORD_IDS.length);
  });

  it("VF-10 holds no id of the test seed, which shares none with the set-up script", () => {
    expect(testSeedIds.length).toBeGreaterThan(0);
    // No overlap exists today; if one is ever added it must be listed here on purpose.
    const sharedOnPurpose: string[] = [];
    expect(testSeedIds.filter((id) => setUpIds.includes(id))).toEqual(sharedOnPurpose);
    for (const id of testSeedIds) expect(isDemoRecordId(id)).toBe(false);
  });

  it("VF-11 an id of the same shape that the set-up script did not write is not marked", () => {
    expect(isDemoRecordId("00000000-0000-4000-8000-0000000000c6")).toBe(false);
    expect(isDemoRecordId("00000000-0000-4000-8000-000000000115")).toBe(false);
    expect(isDemoRecordId("00000000-0000-4000-8000-00000000d2a1")).toBe(false);
    expect(isDemoRecordId("00000000-0000-4000-8000-0000000000C1")).toBe(false);
    for (const id of DEMO_RECORD_IDS) expect(isDemoRecordId(id)).toBe(true);
  });
});

describe("F-4 the priority order is fixed for any data", () => {
  it("VF-14 orders by id when overdue, priority and due date are all equal", () => {
    const same = { priority: "medium", dueDate: "2026-12-20" } as const;
    const rows = [
      task({ id: "c", ...same }),
      task({ id: "a", ...same }),
      task({ id: "b", ...same }),
    ];
    expect(rankOpenTasks(rows, TODAY).map((t) => t.id)).toEqual(["a", "b", "c"]);
    expect(rankOpenTasks([...rows].reverse(), TODAY).map((t) => t.id)).toEqual(["a", "b", "c"]);
  });

  it("VF-14 keeps overdue, then priority, then due date ahead of the id", () => {
    const rows = [
      task({ id: "a", priority: "low", dueDate: "2026-12-20" }),
      task({ id: "b", priority: "high", dueDate: "2026-12-25" }),
      task({ id: "c", priority: "high", dueDate: "2026-12-22" }),
      task({ id: "z", priority: "low", dueDate: "2026-12-01" }),
    ];
    expect(rankOpenTasks(rows, TODAY).map((t) => t.id)).toEqual(["z", "c", "b", "a"]);
  });

  it("VF-14 puts an unknown priority after every known one, without failing", () => {
    const due = "2026-12-20";
    const rows = [
      task({ id: "u1", priority: "urgent" as Task["priority"], dueDate: due }),
      task({ id: "l", priority: "low", dueDate: due }),
      task({ id: "u0", priority: "" as Task["priority"], dueDate: due }),
      task({ id: "h", priority: "high", dueDate: due }),
      task({ id: "m", priority: "medium", dueDate: due }),
    ];
    expect(rankOpenTasks(rows, TODAY).map((t) => t.id)).toEqual(["h", "m", "l", "u0", "u1"]);
  });
});
