// E4-3-C1: in-memory client only. These tests do NOT verify real RLS, session binding,
// SQL permissions, transactions, concurrency or row locks. No network or live AI calls.
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import { InvalidSessionError, UserInactiveError } from "@/lib/ai-agent-context";
import {
  runAnalysisWorkflow,
  WorkflowPermissionDeniedError,
  WorkflowPreflightError,
  WorkflowStartAmbiguousError,
} from "@/lib/ai-agent-workflow";
import { AiRunnerError } from "@/lib/ai-agent-runner";
import { checkSnapshot } from "@/lib/ai-snapshot";
import { loadAnalysisData } from "@/lib/ai-snapshot.server";
import { SupabaseAnalysisContextProvider } from "@/lib/supabase-agent-context.server";
import providerSource from "@/lib/supabase-agent-context.server.ts?raw";
import {
  SupabaseAgentRunRepository,
  type AgentRepoDbClient,
} from "@/lib/supabase-agent-repo.server";
import { MockAiRunner } from "./mocks/ai-agent-mocks";

// Spy retains the real snapshot builder by default; only fault-injection tests override it.
vi.mock("@/lib/ai-snapshot.server", async (original) => {
  const actual = await original<typeof import("@/lib/ai-snapshot.server")>();
  return { ...actual, loadAnalysisData: vi.fn(actual.loadAnalysisData) };
});
const USER = "11111111-1111-4111-8111-111111111111";
const INTERNAL = "22222222-2222-4222-8222-222222222222";
const COMPANY = "33333333-3333-4333-8333-333333333333";
const TASK = "44444444-4444-4444-8444-444444444444";
const RUN = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const UPDATED = "2026-12-10T02:00:00.123456+00:00";
const NAME = "林雅婷";
const COMPANY_NAME = "康澄診所";
const PRIVATE = `${NAME} test@example.com ${USER}`;
type Row = Record<string, unknown>;
type Answer = { data: unknown; error: unknown };
type Query = { table: string; columns: string; filters: [string, unknown][] };

/** Projects selected columns, applies eq filters, and provides thenable list reads. */
class MemoryClient {
  queries: Query[] = [];
  calls: { fn: string; args: Record<string, unknown> }[] = [];
  tables: Record<string, Row[]> = {
    users: [{ id: INTERNAL, auth_user_id: USER, name: NAME, active: true }],
    companies: [{ name: COMPANY_NAME }],
    tasks: [
      {
        id: TASK,
        title: "不送出之任務標題",
        category: "財務",
        company_id: COMPANY,
        assignee_id: INTERNAL,
        start_date: "2026-12-01",
        due_date: "2026-12-20",
        status: "in_progress",
        priority: "high",
        notes: "",
        created_at: UPDATED,
        updated_at: UPDATED,
      },
    ],
    agent_runs: [],
  };
  permission = true;
  memberships = [COMPANY];
  queryError: unknown = null;
  queryThrown: unknown = null;
  rpcError: unknown = null;
  startThrown: unknown = null;
  completeLost = false;
  status: string | null = null;

  asRls(): SupabaseClient<Database> {
    return this as unknown as SupabaseClient<Database>;
  }
  asRepo(): AgentRepoDbClient {
    return this as unknown as AgentRepoDbClient;
  }
  from(table: string) {
    return {
      select: (columns: string) => {
        const entry: Query = { table, columns, filters: [] };
        this.queries.push(entry);
        const answer = (): Answer => {
          if (this.queryThrown) throw this.queryThrown;
          if (this.queryError) return { data: null, error: this.queryError };
          const rows = (this.tables[table] ?? []).filter((row) =>
            entry.filters.every(([key, value]) => row[key] === value),
          );
          return {
            data: rows.map((row) =>
              Object.fromEntries(
                columns.split(",").map((column) => [column.trim(), row[column.trim()]]),
              ),
            ),
            error: null,
          };
        };
        const query = {
          eq: (key: string, value: unknown) => {
            entry.filters.push([key, value]);
            return query;
          },
          order: (_key: string) => query,
          limit: (_count: number) => query,
          maybeSingle: () =>
            Promise.resolve().then(() => {
              const result = answer();
              const rows = result.data as Row[] | null;
              return { data: rows?.[0] ?? null, error: result.error };
            }),
          then: <TResult1 = Answer, TResult2 = never>(
            resolve?: ((value: Answer) => TResult1 | PromiseLike<TResult1>) | null,
            reject?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null,
          ) => Promise.resolve().then(answer).then(resolve, reject),
        };
        return query;
      },
    };
  }
  async rpc(fn: string, args: Record<string, unknown> = {}): Promise<Answer> {
    this.calls.push({ fn, args });
    if (this.rpcError) return { data: null, error: this.rpcError };
    let data: unknown;
    switch (fn) {
      case "has_permission":
        data = this.permission;
        break;
      case "user_company_ids":
        data = this.memberships;
        break;
      case "start_agent_run":
        if (this.startThrown) throw this.startThrown;
        this.status = "running";
        data = { ok: true, run_id: RUN };
        break;
      case "complete_agent_run":
        this.status = "success";
        this.tables["agent_runs"] = [
          {
            id: RUN,
            created_by: INTERNAL,
            status: "success",
            error_code: null,
            error_message: null,
            finished_at: UPDATED,
            suggestions_created: 0,
            suggestions_discarded: 0,
            discard_reasons: {},
          },
        ];
        if (this.completeLost) throw new Error(PRIVATE);
        data = { ok: true, suggestions_created: 0, suggestions_discarded: 0, discard_reasons: {} };
        break;
      case "fail_agent_run":
        this.status = String(args["_status"]);
        data = true;
        break;
      default:
        throw new Error("unexpected mock RPC");
    }
    return { data, error: null };
  }
}
const provider = (db: MemoryClient) => new SupabaseAnalysisContextProvider(db.asRls());
const userRow = (db: MemoryClient) => {
  const row = db.tables["users"]?.[0];
  if (!row) throw new Error("missing mock user");
  return row;
};
const pg = { code: "42501", message: PRIVATE };

beforeEach(() => {
  vi.clearAllMocks();
});

describe("E4-3-C1 Context Provider C01–C20", () => {
  it("C01 有效使用者取得完整上下文", async () => {
    const ctx = await provider(new MemoryClient()).getContext(USER);
    expect(Object.keys(ctx).sort()).toEqual(
      [
        "authUserId",
        "internalUserId",
        "userName",
        "companyIds",
        "snapshot",
        "taskMappings",
        "knownNames",
      ].sort(),
    );
  });
  it("C02 使用者不存在與無效 UUID 均拒絕", async () => {
    const db = new MemoryClient();
    db.tables["users"] = [];
    await expect(provider(db).getContext(USER)).rejects.toBeInstanceOf(InvalidSessionError);
    expect(db.calls).toHaveLength(0);
    await expect(provider(db).getContext("bad-id")).rejects.toBeInstanceOf(InvalidSessionError);
    expect(db.queries).toHaveLength(1);
  });
  it("C03 停用使用者拒絕且不查權限", async () => {
    const db = new MemoryClient();
    userRow(db)["active"] = false;
    await expect(provider(db).getContext(USER)).rejects.toBeInstanceOf(UserInactiveError);
    expect(db.calls).toHaveLength(0);
    expect(loadAnalysisData).not.toHaveBeenCalled();
  });
  it("C04 無 ai_analyze 權限拒絕", async () => {
    const db = new MemoryClient();
    db.permission = false;
    await expect(provider(db).getContext(USER)).rejects.toBeInstanceOf(
      WorkflowPermissionDeniedError,
    );
    expect(db.calls).toEqual([{ fn: "has_permission", args: { _key: "ai_analyze" } }]);
  });
  it("C05 無公司歸屬拒絕且不載入資料", async () => {
    const db = new MemoryClient();
    db.memberships = [];
    await expect(provider(db).getContext(USER)).rejects.toMatchObject({ reason: "no_companies" });
    expect(loadAnalysisData).not.toHaveBeenCalled();
  });
  it("C06 自身使用者欄位及 auth_user_id 過濾正確", async () => {
    const db = new MemoryClient();
    const ctx = await provider(db).getContext(USER);
    expect(ctx).toMatchObject({ authUserId: USER, internalUserId: INTERNAL, userName: NAME });
    expect(db.queries[0]).toEqual({
      table: "users",
      columns: "id, name, active, auth_user_id",
      filters: [["auth_user_id", USER]],
    });
  });
  it("C07 公司僅取 snapshot 範圍並拒絕不一致歸屬", async () => {
    const db = new MemoryClient();
    expect((await provider(db).getContext(USER)).companyIds).toEqual([COMPANY]);
    db.memberships = [INTERNAL];
    await expect(provider(db).getContext(USER)).rejects.toBeInstanceOf(
      WorkflowPermissionDeniedError,
    );
  });
  it("C08 snapshot 有完整白名單欄位且沒有原始任務標題", async () => {
    const ctx = await provider(new MemoryClient()).getContext(USER);
    expect(ctx.snapshot.tasks).toHaveLength(1);
    expect(ctx.snapshot.tasks[0]).toMatchObject({
      task: "T01",
      company: "C01",
      category: "財務",
      status: "in_progress",
      priority: "high",
      completedOn: null,
    });
    expect(JSON.stringify(ctx.snapshot)).not.toContain("不送出之任務標題");
  });
  it("C09 taskMappings 三欄完整", async () => {
    expect((await provider(new MemoryClient()).getContext(USER)).taskMappings).toEqual([
      { task_code: "T01", task_id: TASK, task_updated_at: UPDATED },
    ]);
  });
  it("C10 task_code 精準保真", async () => {
    const ctx = await provider(new MemoryClient()).getContext(USER);
    expect(ctx.taskMappings[0]?.task_code).toBe(ctx.snapshot.tasks[0]?.task);
    expect(ctx.taskMappings[0]?.task_code).toBe("T01");
  });
  it("C11 task_id 字串保真", async () => {
    const db = new MemoryClient();
    const mixed = "ABCDEFAB-4444-4444-8444-444444444444";
    const row = db.tables["tasks"]?.[0];
    if (!row) throw new Error("missing task");
    row["id"] = mixed;
    expect((await provider(db).getContext(USER)).taskMappings[0]?.task_id).toBe(mixed);
  });
  it("C12 task_updated_at 微秒與時區保真", async () => {
    const db = new MemoryClient();
    const timestamp = "2026-12-10T10:00:00.987654+08:00";
    const row = db.tables["tasks"]?.[0];
    if (!row) throw new Error("missing task");
    row["updated_at"] = timestamp;
    expect((await provider(db).getContext(USER)).taskMappings[0]?.task_updated_at).toBe(timestamp);
  });
  it("C13 knownNames 包含公司名稱", async () => {
    expect((await provider(new MemoryClient()).getContext(USER)).knownNames).toContain(
      COMPANY_NAME,
    );
  });
  it("C14 knownNames 包含人員名稱", async () => {
    expect((await provider(new MemoryClient()).getContext(USER)).knownNames).toContain(NAME);
  });
  it("C15 knownNames 與 snapshot 完全分離", async () => {
    const ctx = await provider(new MemoryClient()).getContext(USER);
    for (const text of [NAME, COMPANY_NAME, USER, INTERNAL, COMPANY, TASK, "knownNames"]) {
      expect(JSON.stringify(ctx.snapshot)).not.toContain(text);
    }
  });
  it("C16 真實 checkSnapshot 通過", async () => {
    const ctx = await provider(new MemoryClient()).getContext(USER);
    expect(checkSnapshot(ctx.snapshot, ctx.knownNames)).toEqual([]);
  });
  it("C17 checkSnapshot 失敗拒絕建立上下文", async () => {
    const db = new MemoryClient();
    const data = await loadAnalysisData(db.asRls());
    vi.mocked(loadAnalysisData).mockResolvedValueOnce({
      ...data,
      snapshot: { ...data.snapshot, generatedOn: PRIVATE },
    });
    await expect(provider(db).getContext(USER)).rejects.toMatchObject({
      name: "WorkflowPreflightError",
      reason: "snapshot_not_safe",
    });
  });
  it("C18 所有外部失敗均安全處理且不保留 cause", async () => {
    for (const stage of ["query", "thrown", "permission", "loader"] as const) {
      const db = new MemoryClient();
      if (stage === "query") db.queryError = pg;
      if (stage === "thrown") db.queryThrown = new Error(PRIVATE);
      if (stage === "permission") db.rpcError = pg;
      if (stage === "loader") vi.mocked(loadAnalysisData).mockRejectedValueOnce(new Error(PRIVATE));
      const error = await provider(db)
        .getContext(USER)
        .catch((e: Error) => e);
      expect(error).toBeInstanceOf(Error);
      expect((error as Error).message).not.toContain(NAME);
      expect((error as Error).message).not.toContain("example.com");
      expect((error as Error).message).not.toContain(USER);
      expect((error as Error & { cause?: unknown }).cause).toBeUndefined();
    }
  });
  it("C19 權限不足不呼叫 loadAnalysisData", async () => {
    const db = new MemoryClient();
    db.permission = false;
    await expect(provider(db).getContext(USER)).rejects.toBeInstanceOf(
      WorkflowPermissionDeniedError,
    );
    expect(loadAnalysisData).not.toHaveBeenCalled();
    expect(db.queries.map((q) => q.table)).toEqual(["users"]);
  });
  it("C20 僅使用注入 Client 且不建立管理者或 AI 入口", async () => {
    const db = new MemoryClient();
    await provider(db).getContext(USER);
    expect(loadAnalysisData).toHaveBeenCalledWith(db.asRls());
    expect(db.calls.map((c) => c.fn)).toEqual(["has_permission", "user_company_ids"]);
    expect(providerSource).not.toMatch(
      /supabaseAdmin|client\.server|createClient|createServerFn|console\.|ai-gateway/,
    );
  });
});

function workflow(db: MemoryClient, rawText = '{"summary":"目前工作進度穩定。","suggestions":[]}') {
  const runner = new MockAiRunner(() => ({
    rawText,
    inputTokens: 12,
    outputTokens: 8,
    providerHttpRequestId: null,
    responseId: "resp-not-a-request",
  }));
  return {
    runner,
    deps: {
      contextProvider: provider(db),
      repo: new SupabaseAgentRunRepository(db.asRepo()),
      runner,
      model: "mock-only",
      warn: vi.fn(),
    },
  };
}
describe("E4-3-C1 三方記憶體整合", () => {
  it("I01 Provider → Workflow → Repository 完成並保留映射", async () => {
    const db = new MemoryClient();
    const { deps, runner } = workflow(db);
    expect(await runAnalysisWorkflow(USER, deps)).toMatchObject({
      status: "success",
      stats: { suggestionsCreated: 0, suggestionsDiscarded: 0 },
    });
    expect(db.status).toBe("success");
    expect(runner.calls).toHaveLength(1);
    const start = db.calls.find((c) => c.fn === "start_agent_run");
    expect(start?.args["_task_mappings"]).toEqual([
      { task_code: "T01", task_id: TASK, task_updated_at: UPDATED },
    ]);
    expect(start?.args["_company_ids"]).toEqual([COMPANY]);
    const complete = db.calls.find((c) => c.fn === "complete_agent_run");
    expect(complete?.args["_request_id"]).toBeNull();
  });
  it("I02 敏感回答僅 fail 一次且不 complete", async () => {
    const db = new MemoryClient();
    const { deps } = workflow(db, PRIVATE);
    const result = await runAnalysisWorkflow(USER, deps);
    expect(result).toMatchObject({ status: "failed", errorCode: "sensitive_data" });
    expect(db.status).toBe("failed");
    expect(db.calls.filter((c) => c.fn === "complete_agent_run")).toHaveLength(0);
    const calls = db.calls.filter((c) => c.fn === "fail_agent_run");
    expect(calls).toHaveLength(1);
    expect(calls[0]?.args).toMatchObject({
      _raw_response: null,
      _input_tokens: 12,
      _output_tokens: 8,
      _request_id: null,
      _error_message: "AI 回傳內容包含敏感資訊，已取消並記錄",
    });
    expect(JSON.stringify(result)).not.toContain(NAME);
  });
  it("I03 start 傳輸不明不呼叫 Runner 或結案 RPC", async () => {
    const db = new MemoryClient();
    db.startThrown = new Error(PRIVATE);
    const { deps, runner } = workflow(db);
    await expect(runAnalysisWorkflow(USER, deps)).rejects.toBeInstanceOf(
      WorkflowStartAmbiguousError,
    );
    expect(runner.calls).toHaveLength(0);
    expect(db.status).toBeNull();
    expect(db.calls.filter((c) => c.fn.endsWith("agent_run")).map((c) => c.fn)).toEqual([
      "start_agent_run",
    ]);
  });
  it("I04 complete 結果遺失後只讀補償且不重複結案", async () => {
    const db = new MemoryClient();
    db.completeLost = true;
    const { deps } = workflow(db);
    expect(await runAnalysisWorkflow(USER, deps)).toMatchObject({ status: "success" });
    expect(db.status).toBe("success");
    expect(db.calls.filter((c) => c.fn === "complete_agent_run")).toHaveLength(1);
    expect(db.calls.filter((c) => c.fn === "fail_agent_run")).toHaveLength(0);
    expect(db.queries.find((q) => q.table === "agent_runs")?.filters).toEqual([
      ["id", RUN],
      ["created_by", INTERNAL],
    ]);
  });
  it("I05 Runner 逾時仍映射 unknown，不重試", async () => {
    const db = new MemoryClient();
    const { deps } = workflow(db);
    const runner = new MockAiRunner(() => {
      throw new AiRunnerError("timed_out_in_flight", PRIVATE);
    });
    expect(await runAnalysisWorkflow(USER, { ...deps, runner })).toMatchObject({
      status: "unknown",
      errorCode: "timeout",
      mayHaveBeenCharged: true,
    });
    expect(db.status).toBe("unknown");
    expect(runner.calls).toHaveLength(1);
    expect(db.calls.filter((c) => c.fn === "fail_agent_run")).toHaveLength(1);
  });
  it("I06 Provider 拒絕時不建立 Run", async () => {
    const db = new MemoryClient();
    db.memberships = [];
    const { deps, runner } = workflow(db);
    await expect(runAnalysisWorkflow(USER, deps)).rejects.toBeInstanceOf(WorkflowPreflightError);
    expect(runner.calls).toHaveLength(0);
    expect(db.calls.filter((c) => c.fn.endsWith("agent_run"))).toHaveLength(0);
  });
});
