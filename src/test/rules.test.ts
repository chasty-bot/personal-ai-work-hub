import { describe, expect, it } from "vitest";

import { can } from "@/lib/permissions";
import { getTaskStats, isOverdue, rankOpenTasks, validateTaskInput } from "@/lib/task-rules";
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
