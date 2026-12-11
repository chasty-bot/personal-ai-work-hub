import { describe, expect, it } from "vitest";

import { can } from "@/lib/permissions";
import {
  getTaskAlerts,
  getTaskStats,
  getWorkloads,
  isDueSoon,
  isHighPriorityStalled,
  isOverdue,
  isStale,
  rankOpenTasks,
  validateTaskInput,
} from "@/lib/task-rules";
import type { Member, Position, Task } from "@/lib/types";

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

describe("task rules", () => {
  it("treats a past-due task as overdue unless it is done or paused", () => {
    expect(isOverdue(task({ dueDate: "2026-12-10" }), TODAY)).toBe(true);
    expect(isOverdue(task({ dueDate: TODAY }), TODAY)).toBe(false);
    expect(isOverdue(task({ dueDate: "2026-12-10", status: "done" }), TODAY)).toBe(false);
    expect(isOverdue(task({ dueDate: "2026-12-10", status: "paused" }), TODAY)).toBe(false);
  });

  it("computes the dashboard numbers", () => {
    const stats = getTaskStats(
      [
        task({ id: "a", dueDate: TODAY, status: "in_progress" }),
        task({ id: "b", status: "pending" }),
        task({ id: "c", dueDate: "2026-12-05", status: "pending" }),
        task({ id: "d", status: "done" }),
      ],
      TODAY,
    );
    expect(stats).toMatchObject({
      total: 4,
      today: 1,
      pending: 2,
      inProgress: 1,
      overdue: 1,
      done: 1,
      completionRate: 25,
    });
  });

  it("ranks overdue first, then priority, then due date, and skips done and paused", () => {
    const ranked = rankOpenTasks(
      [
        task({ id: "low-soon", priority: "low", dueDate: "2026-12-12" }),
        task({ id: "high-late", priority: "high", dueDate: "2026-12-30" }),
        task({ id: "overdue-low", priority: "low", dueDate: "2026-12-01" }),
        task({ id: "done", status: "done", priority: "high" }),
        task({ id: "paused", status: "paused", priority: "high" }),
      ],
      TODAY,
    );
    expect(ranked.map((t) => t.id)).toEqual(["overdue-low", "high-late", "low-soon"]);
  });

  it("rejects a task without a name or with a due date before its start", () => {
    const { id: _id, ...input } = task({});
    expect(validateTaskInput(input)).toBeNull();
    expect(validateTaskInput({ ...input, title: "  " })).not.toBeNull();
    expect(validateTaskInput({ ...input, startDate: "2026-12-10", dueDate: "2026-12-09" })).not.toBeNull();
  });

  it("warns about open tasks due today or within 3 days", () => {
    expect(isDueSoon(task({ dueDate: TODAY }), TODAY)).toBe(true);
    expect(isDueSoon(task({ dueDate: "2026-12-14" }), TODAY)).toBe(true);
    expect(isDueSoon(task({ dueDate: "2026-12-15" }), TODAY)).toBe(false);
    expect(isDueSoon(task({ dueDate: "2026-12-10" }), TODAY)).toBe(false);
    expect(isDueSoon(task({ dueDate: "2026-12-12", status: "done" }), TODAY)).toBe(false);
  });

  it("flags open tasks with no change for 7 days", () => {
    expect(isStale(task({ updatedAt: "2026-12-04T03:00:00Z" }), TODAY)).toBe(true);
    expect(isStale(task({ updatedAt: "2026-12-05T03:00:00Z" }), TODAY)).toBe(false);
    expect(isStale(task({ updatedAt: "2026-11-01T03:00:00Z", status: "paused" }), TODAY)).toBe(false);
  });

  it("flags high-priority tasks pending 3 days after start, or in progress without change for 3 days", () => {
    expect(isHighPriorityStalled(task({ priority: "high", startDate: "2026-12-08" }), TODAY)).toBe(true);
    expect(isHighPriorityStalled(task({ priority: "high", startDate: "2026-12-09" }), TODAY)).toBe(false);
    expect(
      isHighPriorityStalled(
        task({ priority: "high", status: "in_progress", updatedAt: "2026-12-08T03:00:00Z" }),
        TODAY,
      ),
    ).toBe(true);
    expect(isHighPriorityStalled(task({ priority: "high", status: "in_progress" }), TODAY)).toBe(false);
    expect(isHighPriorityStalled(task({ priority: "medium", startDate: "2026-12-01" }), TODAY)).toBe(false);
  });

  it("gives every warning the values it is based on", () => {
    const alerts = getTaskAlerts(
      [task({ id: "late", dueDate: "2026-12-07" }), task({ id: "soon", dueDate: "2026-12-13" }), task({ id: "ok" })],
      TODAY,
    );
    expect(alerts.map((a) => [a.task.id, a.kind])).toEqual([
      ["late", "overdue"],
      ["soon", "due_soon"],
    ]);
    expect(alerts[0]?.basis).toContain("已逾期 4 天");
    expect(alerts[1]?.basis).toContain("剩 2 天");
  });

  it("marks a workload uneven only at twice the average and 3 more open tasks", () => {
    const six = Array.from({ length: 6 }, (_, i) => task({ id: `a${i}`, assigneeId: "busy" }));
    const loads = getWorkloads(
      [...six, task({ id: "b", assigneeId: "m2" }), task({ id: "c", assigneeId: "m3" }), task({ id: "d", assigneeId: "busy", status: "done" })],
      TODAY,
    );
    expect(loads[0]).toMatchObject({ assigneeId: "busy", open: 6, uneven: true });
    expect(loads.filter((l) => l.uneven)).toHaveLength(1);
    const even = getWorkloads([task({ assigneeId: "m1" }), task({ id: "y", assigneeId: "m2" }), task({ id: "z", assigneeId: "m2" })], TODAY);
    expect(even.some((l) => l.uneven)).toBe(false);
  });

  it("accounts for every assigned status and includes people with no tasks", () => {
    const loads = getWorkloads([
      task({ id: "a", status: "pending" }),
      task({ id: "b", status: "in_progress" }),
      task({ id: "c", status: "review" }),
      task({ id: "d", status: "done", dueDate: TODAY }),
      task({ id: "e", status: "paused", dueDate: TODAY }),
      task({ id: "f", assigneeId: "", dueDate: TODAY }),
    ], TODAY, ["m1", "m2"]);
    expect(loads.find((w) => w.assigneeId === "m1")).toMatchObject({ total: 5, open: 3, done: 1, paused: 1, dueWithinWeek: 0 });
    expect(loads.find((w) => w.assigneeId === "m2")).toMatchObject({ total: 0, open: 0, done: 0, paused: 0 });
    expect(loads.find((w) => w.assigneeId === "")).toMatchObject({ total: 1, open: 1, uneven: false });
    expect(loads.reduce((sum, w) => sum + w.total, 0)).toBe(6);
    expect(loads.every((w) => w.total === w.open + w.done + w.paused)).toBe(true);
  });

  it("includes zero-workload people in the average but excludes unassigned work", () => {
    const busy = Array.from({ length: 6 }, (_, i) => task({ id: `busy-${i}` }));
    const unassigned = Array.from({ length: 10 }, (_, i) => task({ id: `none-${i}`, assigneeId: "" }));
    expect(getWorkloads([...busy, ...unassigned], TODAY, ["m1", "m2"])
      .find((w) => w.assigneeId === "m1")?.uneven).toBe(true);
  });
});

describe("permissions", () => {
  const positions: Position[] = [{ id: "p", name: "行政專員", permissions: ["task_edit"] }];
  const member = (over: Partial<Member>): Member => ({
    id: "m",
    name: "測試",
    email: "t@example.com",
    role: "user",
    positionId: "p",
    active: true,
    companyIds: [],
    ...over,
  });

  it("gives admins everything and users only what their position grants", () => {
    expect(can(member({ role: "admin" }), positions, "ai_approve")).toBe(true);
    expect(can(member({}), positions, "task_edit")).toBe(true);
    expect(can(member({}), positions, "task_delete")).toBe(false);
  });

  it("gives inactive or unknown members nothing", () => {
    expect(can(member({ role: "admin", active: false }), positions, "task_edit")).toBe(false);
    expect(can(undefined, positions, "task_edit")).toBe(false);
  });
});
