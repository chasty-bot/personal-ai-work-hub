// The overview totals are read from every matching row, a page at a time. These tests use an
// in-memory stand-in for the database: they show the paging logic, not real database behaviour.
import { afterEach, describe, expect, it, vi } from "vitest";

import { getTaskStats } from "@/lib/task-rules";
import * as taskStatsModule from "@/lib/task-stats";
import {
  IncompleteStatsError,
  scanAllRows,
  StatsCancelledError,
  STAT_PAGE_SIZE,
  type ScanProgress,
} from "@/lib/task-stats";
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

describe("F-1 no row limit, cancelling, progress and monitoring (stand-in data)", () => {
  afterEach(() => vi.restoreAllMocks());

  /** Ids only, answered by position, so a very large table stays cheap to stand in for. */
  function bigTable(count: number) {
    const rows = Array.from({ length: count }, (_, i) => ({ id: String(i).padStart(12, "0") }));
    let requests = 0;
    const fetchPage = (afterId: string | null, limit: number) => {
      requests += 1;
      const from = afterId === null ? 0 : Number(afterId) + 1;
      return Promise.resolve(rows.slice(from, from + limit));
    };
    return { rows, fetchPage, requests: () => requests, countAll: () => Promise.resolve(count) };
  }

  it("VF-2 reads 1,200,000 rows completely, in pages of 100,000", async () => {
    vi.spyOn(console, "info").mockImplementation(() => undefined);
    const db = bigTable(1_200_000);
    const read = await scanAllRows(db.fetchPage, db.countAll, 100_000);

    expect(read).toHaveLength(1_200_000);
    expect(read[0]?.id).toBe("000000000000");
    expect(read.at(-1)?.id).toBe("000001199999");
    // Twelve full pages and the empty one that ends the read.
    expect(db.requests()).toBe(13);
  });

  it("VF-1 the module exports no row or page limit", () => {
    const names = Object.keys(taskStatsModule);
    expect(names.sort()).toEqual(
      ["IncompleteStatsError", "STAT_PAGE_SIZE", "StatsCancelledError", "scanAllRows"].sort(),
    );
    expect(names.filter((name) => /MAX|LIMIT|CAP/i.test(name))).toEqual([]);
  });

  it("VF-3 a cancelled read hands back nothing and asks for no further page", async () => {
    vi.spyOn(console, "info").mockImplementation(() => undefined);
    const db = standIn(makeRows(2501));
    const controller = new AbortController();
    const seen: Array<AbortSignal | undefined> = [];
    const fetchPage = (afterId: string | null, limit: number, signal?: AbortSignal) => {
      seen.push(signal);
      if (seen.length === 2) controller.abort();
      return db.fetchPage(afterId, limit);
    };
    const counted = vi.fn(db.countAll);

    const outcome = await scanAllRows(fetchPage, counted, STAT_PAGE_SIZE, {
      signal: controller.signal,
    }).then(
      (rows) => ({ rows }),
      (error: unknown) => ({ error }),
    );

    expect(outcome).not.toHaveProperty("rows");
    expect((outcome as { error: unknown }).error).toBeInstanceOf(StatsCancelledError);
    // Cancelled during the second request: no third page, no count, no second pass.
    expect(db.calls).toHaveLength(2);
    expect(counted).not.toHaveBeenCalled();
    // The same signal is handed to every request so the request itself can be stopped.
    expect(seen.every((signal) => signal === controller.signal)).toBe(true);
  });

  it("VF-3 a read cancelled before it starts makes no request at all", async () => {
    vi.spyOn(console, "info").mockImplementation(() => undefined);
    const db = standIn(makeRows(10));
    const controller = new AbortController();
    controller.abort();
    await expect(
      scanAllRows(db.fetchPage, db.countAll, STAT_PAGE_SIZE, { signal: controller.signal }),
    ).rejects.toBeInstanceOf(StatsCancelledError);
    expect(db.calls).toHaveLength(0);
  });

  it("VF-4 reports progress page by page; the last report equals what was returned", async () => {
    vi.spyOn(console, "info").mockImplementation(() => undefined);
    const db = standIn(makeRows(1234));
    const progress: ScanProgress[] = [];
    const read = await scanAllRows(db.fetchPage, db.countAll, STAT_PAGE_SIZE, {
      onProgress: (p) => progress.push({ ...p }),
    });

    expect(progress).toEqual([
      { rows: 500, pages: 1 },
      { rows: 1000, pages: 2 },
      { rows: 1234, pages: 3 },
    ]);
    expect(progress.at(-1)?.rows).toBe(read.length);
  });

  it("VF-4 logs counts, pages, time and whether it re-read, and nothing about the tasks", async () => {
    const info = vi.spyOn(console, "info").mockImplementation(() => undefined);
    const rows = makeRows(600);
    const db = standIn(rows);
    const counts = [601, 600];
    await scanAllRows(db.fetchPage, () => Promise.resolve(counts.shift() ?? -1));

    expect(info).toHaveBeenCalledTimes(1);
    const line = String(info.mock.calls[0]?.[0]);
    const logged = JSON.parse(line) as Record<string, unknown>;
    expect(Object.keys(logged).sort()).toEqual(
      ["event", "ms", "outcome", "pages", "reread", "rows"].sort(),
    );
    expect(logged).toMatchObject({
      event: "task_stats_read",
      outcome: "complete",
      rows: 600,
      pages: 2,
      reread: true,
    });
    expect(typeof logged["ms"]).toBe("number");
    expect(line).not.toContain("任務");
    expect(line).not.toContain(rows[0]?.id ?? "missing");
  });

  it("VF-4 logs a failed read as failed and a cancelled one as cancelled", async () => {
    const info = vi.spyOn(console, "info").mockImplementation(() => undefined);
    const db = standIn(makeRows(600));
    await expect(scanAllRows(db.fetchPage, () => Promise.resolve(601))).rejects.toBeInstanceOf(
      IncompleteStatsError,
    );
    const controller = new AbortController();
    controller.abort();
    await expect(
      scanAllRows(db.fetchPage, db.countAll, STAT_PAGE_SIZE, { signal: controller.signal }),
    ).rejects.toBeInstanceOf(StatsCancelledError);

    const outcomes = info.mock.calls.map(
      (call) => (JSON.parse(String(call[0])) as { outcome: string }).outcome,
    );
    expect(outcomes).toEqual(["failed", "cancelled"]);
  });
});
