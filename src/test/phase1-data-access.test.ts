// F-5 and F-6 (plan V3.5): what the data layer asks the database for. A recording stand-in takes
// the place of the database client, so these tests show the shape of the requests the app sends
// and nothing about what the database allows. A passing test here is NOT evidence that the
// database refuses anything: its own read rules for positions are unchanged and unverified.
import { beforeEach, describe, expect, it, vi } from "vitest";

interface Recorded {
  table: string;
  select: string;
  selectOptions: unknown;
  calls: Array<[string, ...unknown[]]>;
}
type Answer = { data?: unknown; error?: unknown; count?: number | null };

const db = vi.hoisted(() => ({
  queries: [] as Recorded[],
  rpc: [] as string[],
  answer: (_q: Recorded): Answer => ({ data: [] }),
  me: "me" as string | null,
}));

vi.mock("@/integrations/supabase/client", () => {
  const builder = (q: Recorded) => {
    const chain: Record<string, unknown> = {};
    for (const method of [
      "order",
      "eq",
      "gt",
      "lt",
      "not",
      "or",
      "limit",
      "range",
      "abortSignal",
    ]) {
      chain[method] = (...args: unknown[]) => {
        q.calls.push([method, ...args]);
        return chain;
      };
    }
    chain["then"] = (resolve: (value: Answer) => unknown, reject: (reason: unknown) => unknown) =>
      Promise.resolve(db.answer(q)).then(resolve, reject);
    return chain;
  };
  return {
    supabase: {
      rpc: (name: string) => {
        db.rpc.push(name);
        return Promise.resolve({ data: db.me, error: null });
      },
      from: (table: string) => ({
        select: (columns: string, options?: unknown) => {
          const q: Recorded = { table, select: columns, selectOptions: options, calls: [] };
          db.queries.push(q);
          return builder(q);
        },
      }),
    },
  };
});

import {
  AppDataError,
  loadAppState,
  loadTaskPage,
  loadTaskSummaries,
  type TaskPageFilter,
} from "@/lib/data-access";

const usersTable = (rows: Array<{ id: string; position_id: string | null }>) =>
  rows.map((u) => ({ ...u, name: u.id, email: `${u.id}@example.com`, active: true }));

/** Stand-in answers for loadAppState: who the person is, their role and their position. */
function signedInAs(role: "admin" | "user", positionId: string | null) {
  db.me = "me";
  db.answer = (q) => {
    if (q.table === "users") {
      return {
        data: usersTable([
          { id: "me", position_id: positionId },
          { id: "other", position_id: "p-other" },
        ]),
      };
    }
    if (q.table === "user_roles")
      return {
        data: [
          { user_id: "me", role },
          { user_id: "other", role: "user" },
        ],
      };
    if (q.table === "positions" && q.select.includes("permissions")) {
      const all = [
        { id: "p-mine", permissions: ["task_edit"] },
        { id: "p-other", permissions: ["member_manage", "task_delete"] },
      ];
      const own = q.calls.find((c) => c[0] === "eq" && c[1] === "id");
      return { data: own ? all.filter((p) => p.id === own[2]) : all };
    }
    if (q.table === "positions")
      return {
        data: [
          { id: "p-mine", name: "我的職位" },
          { id: "p-other", name: "別的職位" },
        ],
      };
    return { data: [] };
  };
}

const permissionQueries = () =>
  db.queries.filter((q) => q.table === "positions" && /permissions|\*/.test(q.select));
const filtersOf = (q: Recorded) => q.calls.filter((c) => c[0] !== "order");

beforeEach(() => {
  db.queries.length = 0;
  db.rpc.length = 0;
  db.answer = () => ({ data: [] });
  db.me = "me";
});

describe("F-5 the app asks only for the permission lists the person needs (request shape only, VF-15)", () => {
  it("someone who is not an admin asks for the permission list of their own position only", async () => {
    signedInAs("user", "p-mine");
    const state = await loadAppState();

    const asked = permissionQueries();
    expect(asked).toHaveLength(1);
    expect(asked[0]?.select).toBe("id, permissions");
    expect(filtersOf(asked[0] as Recorded)).toEqual([["eq", "id", "p-mine"]]);
    // Other positions are known by name only; their permission lists are empty on the screen.
    expect(state?.positions).toEqual([
      { id: "p-mine", name: "我的職位", permissions: ["task_edit"] },
      { id: "p-other", name: "別的職位", permissions: [] },
    ]);
  });

  it("no request anywhere reads positions with permissions and without the own-position filter", async () => {
    signedInAs("user", "p-mine");
    await loadAppState();
    for (const q of db.queries.filter((x) => x.table === "positions")) {
      const wantsPermissions = /permissions|\*/.test(q.select);
      const ownOnly = q.calls.some((c) => c[0] === "eq" && c[1] === "id" && c[2] === "p-mine");
      expect(wantsPermissions && !ownOnly).toBe(false);
    }
  });

  it("someone who is not an admin and has no position asks for no permission list at all", async () => {
    signedInAs("user", null);
    const state = await loadAppState();
    expect(permissionQueries()).toHaveLength(0);
    expect(state?.positions.every((p) => p.permissions.length === 0)).toBe(true);
  });

  it("only an admin sends the request without a position filter", async () => {
    signedInAs("admin", "p-mine");
    const state = await loadAppState();

    const asked = permissionQueries();
    expect(asked).toHaveLength(1);
    expect(filtersOf(asked[0] as Recorded)).toEqual([]);
    expect(state?.positions.map((p) => p.permissions)).toEqual([
      ["task_edit"],
      ["member_manage", "task_delete"],
    ]);
  });

  it("an account without access reads no table", async () => {
    db.me = null;
    await expect(loadAppState()).resolves.toBeNull();
    expect(db.queries).toHaveLength(0);
  });

  it("the ordinary pages read no task or AI table when the app starts", async () => {
    signedInAs("admin", "p-mine");
    await loadAppState();
    expect([...new Set(db.queries.map((q) => q.table))].sort()).toEqual(
      ["companies", "positions", "user_companies", "user_roles", "users"].sort(),
    );
  });
});

const filter = (over: Partial<TaskPageFilter> = {}): TaskPageFilter => ({
  q: "",
  status: null,
  companyId: null,
  priority: null,
  scope: null,
  today: "2026-12-16",
  page: 1,
  pageSize: 50,
  ...over,
});
/** Runs loadTaskPage against an empty, countable stand-in and returns the one request it sent. */
async function pageRequest(over: Partial<TaskPageFilter> = {}): Promise<Recorded> {
  db.queries.length = 0;
  db.answer = () => ({ data: [], count: 0 });
  await loadTaskPage(filter(over));
  expect(db.queries).toHaveLength(1);
  return db.queries[0] as Recorded;
}
const rangeOf = (q: Recorded) => q.calls.find((c) => c[0] === "range")?.slice(1);

describe("F-6 loadTaskPage paging edges and filters (request shape only, VF-16)", () => {
  it("asks for an exact count of every matching task together with the page", async () => {
    const q = await pageRequest();
    expect(q.table).toBe("tasks");
    expect(q.selectOptions).toEqual({ count: "exact" });
    expect(q.calls.filter((c) => c[0] === "order").map((c) => c[1])).toEqual(["due_date", "id"]);
  });

  it("page size: 50 by default, 1 at least, 100 at most, anything else back to 50", async () => {
    expect(rangeOf(await pageRequest({ pageSize: 50 }))).toEqual([0, 49]);
    expect(rangeOf(await pageRequest({ pageSize: 1 }))).toEqual([0, 0]);
    expect(rangeOf(await pageRequest({ pageSize: 100 }))).toEqual([0, 99]);
    expect(rangeOf(await pageRequest({ pageSize: 101 }))).toEqual([0, 99]);
    expect(rangeOf(await pageRequest({ pageSize: 100_000 }))).toEqual([0, 99]);
    for (const bad of [0, -5, 12.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(rangeOf(await pageRequest({ pageSize: bad }))).toEqual([0, 49]);
    }
  });

  it("page number: later pages move by whole pages; an invalid one is the first page", async () => {
    expect(rangeOf(await pageRequest({ page: 3, pageSize: 50 }))).toEqual([100, 149]);
    expect(rangeOf(await pageRequest({ page: 2, pageSize: 100 }))).toEqual([100, 199]);
    for (const bad of [0, -1, 1.5, Number.NaN]) {
      expect(rangeOf(await pageRequest({ page: bad }))).toEqual([0, 49]);
    }
  });

  it("today: due today, never done or paused", async () => {
    const q = await pageRequest({ scope: "today" });
    expect(filtersOf(q).filter((c) => c[0] !== "range")).toEqual([
      ["eq", "due_date", "2026-12-16"],
      ["not", "status", "in", "(done,paused)"],
    ]);
  });

  it("overdue: due before today, never done or paused", async () => {
    const q = await pageRequest({ scope: "overdue" });
    expect(filtersOf(q).filter((c) => c[0] !== "range")).toEqual([
      ["lt", "due_date", "2026-12-16"],
      ["not", "status", "in", "(done,paused)"],
    ]);
  });

  it("no scope adds no date or status condition; chosen filters are sent as equality", async () => {
    expect(filtersOf(await pageRequest()).filter((c) => c[0] !== "range")).toEqual([]);
    const q = await pageRequest({ status: "review", companyId: "c9", priority: "high" });
    expect(filtersOf(q).filter((c) => c[0] !== "range")).toEqual([
      ["eq", "status", "review"],
      ["eq", "company_id", "c9"],
      ["eq", "priority", "high"],
    ]);
  });

  it("search text is trimmed, quoted and escaped; blank text adds no condition", async () => {
    expect((await pageRequest({ q: "   " })).calls.some((c) => c[0] === "or")).toBe(false);

    const plain = await pageRequest({ q: "  報稅 " });
    expect(plain.calls.find((c) => c[0] === "or")?.[1]).toBe(
      'title.ilike."%報稅%",notes.ilike."%報稅%",category.ilike."%報稅%"',
    );

    // A quote, a backslash, a comma and brackets cannot break out of the quoted pattern.
    const tricky = await pageRequest({ q: 'a"b\\c,d)e' });
    const pattern = '"%a\\"b\\\\c,d)e%"';
    expect(tricky.calls.find((c) => c[0] === "or")?.[1]).toBe(
      `title.ilike.${pattern},notes.ilike.${pattern},category.ilike.${pattern}`,
    );
  });

  it("fails when the total cannot be confirmed, instead of showing a page without a total", async () => {
    db.answer = () => ({ data: [{ id: "t1" }], count: null });
    await expect(loadTaskPage(filter())).rejects.toBeInstanceOf(AppDataError);
  });

  it("fails when the database reports an error", async () => {
    db.answer = () => ({ data: null, count: null, error: { code: "42501", message: "denied" } });
    await expect(loadTaskPage(filter())).rejects.toMatchObject({ code: "42501" });
  });
});

describe("F-1 loadTaskSummaries hands the cancel signal to every request (request shape only)", () => {
  it("sends the signal with each page and with the count, and filters both by organisation", async () => {
    vi.spyOn(console, "info").mockImplementation(() => undefined);
    const controller = new AbortController();
    const row = (id: string) => ({
      id,
      title: "t",
      company_id: "c1",
      assignee_id: null,
      start_date: "2026-12-01",
      due_date: "2026-12-20",
      status: "pending",
      priority: "low",
      updated_at: "2026-12-15T02:00:00Z",
    });
    db.answer = (q) => {
      if ((q.selectOptions as { head?: boolean } | undefined)?.head) return { count: 2 };
      return { data: q.calls.some((c) => c[0] === "gt") ? [] : [row("a"), row("b")] };
    };

    const read = await loadTaskSummaries("c1", { signal: controller.signal });

    expect(read.map((t) => t.id)).toEqual(["a", "b"]);
    expect(read[0]?.assigneeId).toBe("");
    expect(db.queries).toHaveLength(3);
    for (const q of db.queries) {
      expect(q.calls).toContainEqual(["abortSignal", controller.signal]);
      expect(q.calls).toContainEqual(["eq", "company_id", "c1"]);
    }
    // No request carries a row limit other than the page size, and none uses an offset.
    expect(db.queries.flatMap((q) => q.calls).filter((c) => c[0] === "limit")).toEqual([
      ["limit", 500],
      ["limit", 500],
    ]);
    expect(db.queries.some((q) => q.calls.some((c) => c[0] === "range"))).toBe(false);
    vi.restoreAllMocks();
  });

  it("an already cancelled read sends nothing and returns nothing", async () => {
    vi.spyOn(console, "info").mockImplementation(() => undefined);
    const controller = new AbortController();
    controller.abort();
    await expect(loadTaskSummaries(null, { signal: controller.signal })).rejects.toThrow();
    expect(db.queries).toHaveLength(0);
    vi.restoreAllMocks();
  });
});
