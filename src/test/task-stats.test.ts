// The overview totals are read from every matching row, a page at a time. These tests use an
// in-memory stand-in for the database: they show the paging logic, not real database behaviour.
import { describe, expect, it } from "vitest";

import { getTaskStats } from "@/lib/task-rules";
import { IncompleteStatsError, scanAllRows, STAT_PAGE_SIZE } from "@/lib/task-stats";
import type { TaskSummary } from "@/lib/types";

const TODAY = "2026-12-16";
const STATUSES = ["pending", "in_progress", "review", "done", "paused"] as const;

function makeRows(count: number): TaskSummary[] {
  return Array.from({ length: count }, (_, i) => ({
    id: `00000000-0000-4000-9000-${String(i).padStart(12, "0")}`,
    title: `任務 ${i}`,
    companyId: i % 2 === 0 ? "c1" : "c2",
    assigneeId: `m${i % 7}`,
    startDate: "2026-12-01",
    dueDate: i % 3 === 0 ? TODAY : i % 3 === 1 ? "2026-12-05" : "2026-12-30",
    status: STATUSES[i % STATUSES.length] ?? "pending",
    priority: "medium",
    updatedAt: "2026-12-15T02:00:00Z",
  }));
}

/** A stand-in table: ordered by id, answering "rows after this id", never more than `serverCap`. */
function standIn(rows: TaskSummary[], serverCap = Number.POSITIVE_INFINITY) {
  const calls: Array<{ afterId: string | null; limit: number; returned: number }> = [];
  const fetchPage = (afterId: string | null, limit: number): Promise<TaskSummary[]> => {
    const page = rows
      .filter((r) => afterId === null || r.id > afterId)
      .slice(0, Math.min(limit, serverCap));
    calls.push({ afterId, limit, returned: page.length });
    return Promise.resolve(page);
  };
  return { fetchPage, calls, countAll: () => Promise.resolve(rows.length) };
}

describe("reading every row for the overview totals (stand-in data)", () => {
  it("V1-11 totals 2,501 rows exactly: six pages of 500 and one empty page", async () => {
    const rows = makeRows(2501);
    const db = standIn(rows);
    const read = await scanAllRows(db.fetchPage, db.countAll);

    expect(STAT_PAGE_SIZE).toBe(500);
    expect(db.calls.map((c) => c.returned)).toEqual([500, 500, 500, 500, 500, 1, 0]);
    expect(read).toHaveLength(2501);
    expect(new Set(read.map((r) => r.id)).size).toBe(2501);
    // Every number equals the same calculation over all rows, not over the first page or 1,000.
    expect(getTaskStats(read, TODAY)).toEqual(getTaskStats(rows, TODAY));
    expect(getTaskStats(read, TODAY)).not.toEqual(getTaskStats(rows.slice(0, 1000), TODAY));
    expect(getTaskStats(read, TODAY).total).toBe(2501);
  });

  it("V1-12 does not stop early when the server returns fewer rows than asked for", async () => {
    const rows = makeRows(2501);
    const db = standIn(rows, 200);
    const read = await scanAllRows(db.fetchPage, db.countAll);

    expect(db.calls.every((c) => c.limit === 500 && c.returned <= 200)).toBe(true);
    expect(db.calls.at(-1)?.returned).toBe(0);
    expect(getTaskStats(read, TODAY)).toEqual(getTaskStats(rows, TODAY));
  });

  it("returns an empty result for an empty table", async () => {
    const db = standIn([]);
    await expect(scanAllRows(db.fetchPage, db.countAll)).resolves.toEqual([]);
  });

  it("V1-13 fails whole when one page fails: no rows are handed back", async () => {
    const db = standIn(makeRows(2501));
    let n = 0;
    const failing = (afterId: string | null, limit: number) => {
      n += 1;
      return n === 3 ? Promise.reject(new Error("page 3 failed")) : db.fetchPage(afterId, limit);
    };
    await expect(scanAllRows(failing, db.countAll)).rejects.toThrow("page 3 failed");
  });

  it("V1-13 fails whole when the row count is not confirmed", async () => {
    const db = standIn(makeRows(600));
    await expect(
      scanAllRows(db.fetchPage, () => Promise.reject(new Error("count failed"))),
    ).rejects.toThrow("count failed");
  });

  it("V1-13 re-reads once when the count does not match, and fails when it still does not", async () => {
    const db = standIn(makeRows(600));
    await expect(scanAllRows(db.fetchPage, () => Promise.resolve(601))).rejects.toBeInstanceOf(
      IncompleteStatsError,
    );
    // Two full reads were made: 500 + 100 + empty, twice.
    expect(db.calls.map((c) => c.returned)).toEqual([500, 100, 0, 500, 100, 0]);
  });

  it("accepts the second read when rows changed during the first", async () => {
    const rows = makeRows(600);
    const db = standIn(rows);
    const counts = [601, 600];
    const read = await scanAllRows(db.fetchPage, () => Promise.resolve(counts.shift() ?? -1));
    expect(read).toHaveLength(600);
  });

  it("fails instead of looping or double-counting when the cursor does not move forward", async () => {
    const rows = makeRows(10);
    const stuck = () => Promise.resolve(rows.slice(0, 5));
    await expect(scanAllRows(stuck, () => Promise.resolve(10))).rejects.toBeInstanceOf(
      IncompleteStatsError,
    );
  });
});
