// F-2 (plan V3.5, decision R-1): when the overview totals are read again and what is shown
// meanwhile. The data layer is a stand-in that answers when the test says so: these tests show
// the hook's own logic, not real network timing, several people changing data, or the database.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { TaskInput, TaskSummary } from "@/lib/types";

interface Read {
  companyId: string | null;
  signal: AbortSignal | undefined;
  progress: (rows: number) => void;
  finish: (rows: TaskSummary[]) => void;
  fail: () => void;
}

const spies = vi.hoisted(() => ({
  reads: [] as unknown[],
  load: vi.fn(),
  loadAppState: vi.fn(),
  insertTask: vi.fn(() => Promise.resolve("new-id")),
  toastError: vi.fn(),
}));
const reads = spies.reads as Read[];

vi.mock("@/integrations/supabase/client", () => ({ supabase: {} }));
vi.mock("@/integrations/lovable-client", () => ({
  lovable: { auth: { useSession: () => ({ data: { user: { id: "auth-1" } } }) } },
}));
vi.mock("@tanstack/react-start", () => ({ useServerFn: (fn: unknown) => fn }));
vi.mock("@/lib/ai-agent.functions", () => ({
  previewAnalysisSnapshot: vi.fn(),
  testAiConnection: vi.fn(),
}));
vi.mock("sonner", () => ({ toast: { error: spies.toastError, success: vi.fn() } }));
vi.mock("@/lib/data-access", async (original) => ({
  ...(await original<typeof import("@/lib/data-access")>()),
  loadTaskSummaries: spies.load,
  loadAppState: spies.loadAppState,
  insertTask: spies.insertTask,
}));

import { AppDataProvider, useAppDataOptional, useTaskStats } from "@/lib/store";

const row = (id: string): TaskSummary => ({
  id,
  title: id,
  companyId: "c1",
  assigneeId: "",
  startDate: "2026-12-01",
  dueDate: "2026-12-20",
  status: "pending",
  priority: "low",
  updatedAt: "2026-12-15T02:00:00Z",
});
const lastRead = (): Read => {
  const read = reads.at(-1);
  if (!read) throw new Error("no read was started");
  return read;
};

let client: QueryClient;
const wrapper = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={client}>{children}</QueryClientProvider>
);
const withAppData = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={client}>
    <AppDataProvider>{children}</AppDataProvider>
  </QueryClientProvider>
);

beforeEach(() => {
  reads.length = 0;
  client = new QueryClient({ defaultOptions: { queries: { retryDelay: 1 } } });
  spies.load.mockImplementation(
    (
      companyId: string | null,
      options: { signal?: AbortSignal; onProgress?: (p: { rows: number; pages: number }) => void },
    ) =>
      new Promise<TaskSummary[]>((resolve, reject) => {
        reads.push({
          companyId,
          signal: options.signal,
          progress: (rows) => options.onProgress?.({ rows, pages: 1 }),
          finish: resolve,
          fail: () => reject(new Error("read failed")),
        });
      }),
  );
});
afterEach(() => {
  cleanup();
  client.clear();
  vi.clearAllMocks();
  vi.useRealTimers();
});

/** Opens the overview for one organisation and lets its first read finish. */
async function openReady(companyId: string | null, rows: TaskSummary[]) {
  const view = renderHook(({ org }: { org: string | null }) => useTaskStats(org), {
    wrapper,
    initialProps: { org: companyId },
  });
  await waitFor(() => expect(reads).toHaveLength(1));
  act(() => lastRead().finish(rows));
  await waitFor(() => expect(view.result.current.status).toBe("ready"));
  return view;
}

describe("first read", () => {
  it("is loading, reports rows read so far, and shows numbers only once everything was read", async () => {
    const view = renderHook(() => useTaskStats(null), { wrapper });
    expect(view.result.current).toEqual({ status: "loading", rowsRead: 0 });
    await waitFor(() => expect(reads).toHaveLength(1));
    expect(lastRead().companyId).toBeNull();

    act(() => lastRead().progress(500));
    expect(view.result.current).toEqual({ status: "loading", rowsRead: 500 });
    act(() => lastRead().progress(1000));
    expect(view.result.current).toEqual({ status: "loading", rowsRead: 1000 });

    act(() => lastRead().finish([row("a")]));
    await waitFor(() => expect(view.result.current.status).toBe("ready"));
    expect(view.result.current).toMatchObject({ tasks: [row("a")], refreshing: false });
  });
});

describe("R-1 switching organisation or coming back always starts from loading (VF-5)", () => {
  it("shows no number for the new organisation until its own read has finished", async () => {
    const view = await openReady("A", [row("a1")]);

    view.rerender({ org: "B" });
    expect(view.result.current.status).toBe("loading");
    expect(view.result.current).not.toHaveProperty("tasks");
    await waitFor(() => expect(reads).toHaveLength(2));
    expect(lastRead().companyId).toBe("B");
    act(() => lastRead().finish([row("b1")]));
    await waitFor(() => expect(view.result.current.status).toBe("ready"));
    expect(view.result.current).toMatchObject({ tasks: [row("b1")] });
  });

  it("does not show the earlier numbers when switching back to an organisation already seen", async () => {
    const view = await openReady("A", [row("a1")]);
    view.rerender({ org: "B" });
    await waitFor(() => expect(reads).toHaveLength(2));
    act(() => lastRead().finish([row("b1")]));
    await waitFor(() => expect(view.result.current.status).toBe("ready"));

    view.rerender({ org: "A" });
    // Immediately, and for as long as the new read runs: loading, never the numbers from before.
    expect(view.result.current.status).toBe("loading");
    await waitFor(() => expect(reads).toHaveLength(3));
    expect(lastRead().companyId).toBe("A");
    expect(view.result.current.status).toBe("loading");
    expect(view.result.current).not.toHaveProperty("tasks");

    act(() => lastRead().finish([row("a2")]));
    await waitFor(() => expect(view.result.current.status).toBe("ready"));
    expect(view.result.current).toMatchObject({ tasks: [row("a2")] });
  });

  it("starts from loading again after leaving the overview and coming back", async () => {
    const first = await openReady(null, [row("a")]);
    first.unmount();

    const second = renderHook(() => useTaskStats(null), { wrapper });
    expect(second.result.current.status).toBe("loading");
    await waitFor(() => expect(reads).toHaveLength(2));
    expect(second.result.current.status).toBe("loading");
    expect(second.result.current).not.toHaveProperty("tasks");
    act(() => lastRead().finish([row("b")]));
    await waitFor(() => expect(second.result.current.status).toBe("ready"));
    expect(second.result.current).toMatchObject({ tasks: [row("b")] });
  });

  it("keeps nothing after leaving: the earlier numbers are dropped, not stored", async () => {
    const view = await openReady(null, [row("a")]);
    view.unmount();
    await waitFor(() =>
      expect(client.getQueryCache().findAll({ queryKey: ["app-data", "task-stats"] })).toEqual([]),
    );
  });
});

describe("R-1 a re-read on the same screen keeps the last complete numbers (VF-6)", () => {
  it("on request: same numbers, marked as refreshing, then replaced in one step", async () => {
    const view = await openReady(null, [row("a")]);
    const before = view.result.current;
    if (before.status !== "ready") throw new Error("not ready");

    act(() => before.refresh());
    await waitFor(() => expect(reads).toHaveLength(2));
    expect(view.result.current).toMatchObject({
      status: "ready",
      tasks: [row("a")],
      readAt: before.readAt,
      refreshing: true,
    });

    act(() => lastRead().finish([row("a"), row("b")]));
    await waitFor(() => expect(view.result.current).toMatchObject({ refreshing: false }));
    expect(view.result.current).toMatchObject({ status: "ready", tasks: [row("a"), row("b")] });
  });

  it("when the page returns to the foreground", async () => {
    const view = await openReady(null, [row("a")]);
    act(() => {
      window.dispatchEvent(new Event("visibilitychange"));
    });
    await waitFor(() => expect(reads).toHaveLength(2));
    expect(view.result.current).toMatchObject({
      status: "ready",
      tasks: [row("a")],
      refreshing: true,
    });
  });
});

describe("a failed re-read shows an error and no numbers (VF-7, VF-9)", () => {
  it("drops the earlier numbers, and marks the reload as under way when asked again", async () => {
    const view = await openReady(null, [row("a")]);
    const before = view.result.current;
    if (before.status !== "ready") throw new Error("not ready");

    act(() => before.refresh());
    await waitFor(() => expect(reads).toHaveLength(2));
    act(() => lastRead().fail());
    // One automatic second attempt, then the whole block is an error.
    await waitFor(() => expect(reads).toHaveLength(3));
    act(() => lastRead().fail());
    await waitFor(() => expect(view.result.current.status).toBe("error"));
    expect(view.result.current).not.toHaveProperty("tasks");
    expect(view.result.current).toMatchObject({ retrying: false });

    const failed = view.result.current;
    if (failed.status !== "error") throw new Error("not an error");
    act(() => failed.refresh());
    await waitFor(() => expect(view.result.current).toMatchObject({ retrying: true }));
    expect(view.result.current.status).toBe("error");
    expect(view.result.current).not.toHaveProperty("tasks");

    act(() => lastRead().finish([row("c")]));
    await waitFor(() => expect(view.result.current.status).toBe("ready"));
    expect(view.result.current).toMatchObject({ tasks: [row("c")], refreshing: false });
  });
});

describe("a read that is replaced or left behind is cancelled (VF-8)", () => {
  it("cancels the running read when the organisation is switched", async () => {
    const view = renderHook(({ org }: { org: string | null }) => useTaskStats(org), {
      wrapper,
      initialProps: { org: "A" as string | null },
    });
    await waitFor(() => expect(reads).toHaveLength(1));
    const first = lastRead();
    expect(first.signal?.aborted).toBe(false);

    view.rerender({ org: "B" });
    await waitFor(() => expect(reads).toHaveLength(2));
    expect(first.signal?.aborted).toBe(true);
    expect(lastRead().signal?.aborted).toBe(false);
  });

  it("cancels the running read when the overview is left", async () => {
    const view = renderHook(() => useTaskStats(null), { wrapper });
    await waitFor(() => expect(reads).toHaveLength(1));
    view.unmount();
    await waitFor(() => expect(lastRead().signal?.aborted).toBe(true));
  });

  it("cancels the running read when a new one is asked for, without a second copy", async () => {
    const view = await openReady(null, [row("a")]);
    const ready = view.result.current;
    if (ready.status !== "ready") throw new Error("not ready");
    act(() => ready.refresh());
    await waitFor(() => expect(reads).toHaveLength(2));
    const second = lastRead();

    act(() => ready.refresh());
    await waitFor(() => expect(reads).toHaveLength(3));
    expect(second.signal?.aborted).toBe(true);
    expect(reads.filter((r) => r.signal?.aborted === false)).toHaveLength(2);
  });

  it("after a saved change the totals are read again and the read in progress is cancelled", async () => {
    spies.loadAppState.mockResolvedValue({
      currentUserId: "me",
      companies: [],
      positions: [],
      members: [],
      tasks: [],
      suggestions: [],
      logs: [],
    });
    const view = renderHook(() => ({ stats: useTaskStats(null), app: useAppDataOptional() }), {
      wrapper: withAppData,
    });
    await waitFor(() => expect(reads).toHaveLength(1));
    act(() => lastRead().finish([row("a")]));
    await waitFor(() => expect(view.result.current.stats.status).toBe("ready"));
    await waitFor(() => expect(view.result.current.app).not.toBeNull());

    const stats = view.result.current.stats;
    if (stats.status !== "ready") throw new Error("not ready");
    act(() => stats.refresh());
    await waitFor(() => expect(reads).toHaveLength(2));
    const inProgress = lastRead();

    const input: TaskInput = {
      title: "新任務",
      category: "其他",
      companyId: "c1",
      assigneeId: "me",
      startDate: "2026-12-16",
      dueDate: "2026-12-20",
      status: "pending",
      priority: "low",
      notes: "",
    };
    let saved: Promise<boolean> | undefined;
    act(() => {
      saved = view.result.current.app?.addTask(input);
    });
    await waitFor(() => expect(reads).toHaveLength(3));
    expect(spies.insertTask).toHaveBeenCalledTimes(1);
    expect(inProgress.signal?.aborted).toBe(true);
    // Meanwhile the last complete numbers stay, marked as refreshing.
    expect(view.result.current.stats).toMatchObject({
      status: "ready",
      tasks: [row("a")],
      refreshing: true,
    });

    let outcome: boolean | undefined;
    await act(async () => {
      lastRead().finish([row("a"), row("new-id")]);
      outcome = await saved;
    });
    expect(outcome).toBe(true);
    await waitFor(() =>
      expect(view.result.current.stats).toMatchObject({
        tasks: [row("a"), row("new-id")],
        refreshing: false,
      }),
    );
  });
});

describe("no timed re-read (VF-8)", () => {
  it("reads once and not again while ten minutes pass with the page open", async () => {
    vi.useFakeTimers();
    const view = renderHook(() => useTaskStats(null), { wrapper });
    await act(() => vi.advanceTimersByTimeAsync(10));
    expect(reads).toHaveLength(1);
    lastRead().finish([row("a")]);
    await act(() => vi.advanceTimersByTimeAsync(10));
    expect(view.result.current.status).toBe("ready");

    await act(() => vi.advanceTimersByTimeAsync(10 * 60_000));
    expect(reads).toHaveLength(1);
    expect(view.result.current).toMatchObject({ status: "ready", refreshing: false });
  });
});
