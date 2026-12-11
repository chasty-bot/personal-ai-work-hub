// Stage E4-2, T01–T30 (including T16b and T29a/T29b). Every test here runs in memory against mocks. They show how the workflow
// decides; they do NOT verify the real database, its procedures, row-level security, grants, the
// real adapters or the real AI service. Those are stage E4-3 and E4-4.
import { describe, expect, it, vi } from "vitest";

import {
  InvalidSessionError,
  UnauthorizedError,
  UserInactiveError,
  type AnalysisContext,
} from "@/lib/ai-agent-context";
import { RepoDatabaseError, RepoNotSentError, type AgentRunRepository } from "@/lib/ai-agent-repo";
import { AiRunnerError, type AiRunnerOutput } from "@/lib/ai-agent-runner";
import {
  checkAnalysisContext,
  runAnalysisWorkflow,
  sanitiseErrorMessage,
  WorkflowPermissionDeniedError,
  WorkflowPreflightError,
  WorkflowStartAmbiguousError,
  WorkflowValidationError,
  type WorkflowResult,
} from "@/lib/ai-agent-workflow";
import workflowSource from "@/lib/ai-agent-workflow.ts?raw";
import { ANALYSIS_PROMPT_VERSION, ANALYSIS_RAW_MAX } from "@/lib/ai-analysis";
import { buildSnapshot, type SnapshotSourceTask } from "@/lib/ai-snapshot";

import {
  MockAdminAgentRunRepository,
  MockAgentRunRepository,
  MockAiRunner,
  MockAnalysisContextProvider,
  type RepoOverrides,
} from "./mocks/ai-agent-mocks";

const USER = "55555555-5555-4555-8555-555555555555";
const OTHER_USER = "66666666-6666-4666-8666-666666666666";
const COMPANY = "33333333-3333-4333-8333-333333333333";
const ID_1 = "11111111-1111-4111-8111-111111111111";
const ID_2 = "22222222-2222-4222-8222-222222222222";
const MODEL = "mock/test-agent-e42";
const names = ["林雅婷", "康澄診所"];

function task(id: string, over: Partial<SnapshotSourceTask> = {}): SnapshotSourceTask {
  return {
    id,
    category: "財務",
    companyId: COMPANY,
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

function context(over: Partial<AnalysisContext> = {}): AnalysisContext {
  const built = buildSnapshot(
    { tasks: [task(ID_1), task(ID_2, { priority: "low" })], knownNames: names },
    "2026-12-11",
    (items) => [...items],
  );
  return {
    authUserId: USER,
    internalUserId: "77777777-7777-4777-8777-777777777777",
    userName: "林雅婷",
    companyIds: [COMPANY],
    snapshot: built.snapshot,
    taskMappings: Object.entries(built.key.tasks).map(([task_code, task_id]) => ({
      task_code,
      task_id,
      task_updated_at: "2026-12-10T02:00:00.123456+00:00",
    })),
    knownNames: names,
    ...over,
  };
}

const GOOD = JSON.stringify({
  summary: "有一項高優先任務接近期限。",
  suggestions: [
    {
      task_code: "T01",
      type: "priority",
      reason: "期限接近且尚未完成。",
      change: { priority: "medium" },
    },
  ],
});
const output = (over: Partial<AiRunnerOutput> = {}): AiRunnerOutput => ({
  rawText: GOOD,
  inputTokens: 120,
  outputTokens: 45,
  providerHttpRequestId: null,
  responseId: "resp_789",
  ...over,
});
const transport = () => new Error("socket hang up");

function setup(
  options: {
    answer?: () => AiRunnerOutput;
    repo?: RepoOverrides;
    context?: () => AnalysisContext;
  } = {},
) {
  const provider = new MockAnalysisContextProvider(options.context ?? (() => context()));
  const runner = new MockAiRunner(options.answer ?? (() => output()));
  const repo = new MockAgentRunRepository(options.repo);
  const warn = vi.fn();
  // No argument means the signed-in test person; an explicit undefined stays undefined.
  const run = (...session: [(string | null | undefined)?]) =>
    runAnalysisWorkflow(session.length > 0 ? session[0] : USER, {
      contextProvider: provider,
      runner,
      repo,
      model: MODEL,
      warn,
    });
  return { provider, runner, repo, warn, run };
}

const throws = (error: unknown) => () => {
  throw error;
};
const runIdOf = (result: WorkflowResult) => ("runId" in result ? result.runId : null);
const only = <T>(items: T[]): T => {
  expect(items).toHaveLength(1);
  return items[0] as T;
};

describe("analysis workflow (in-memory mocks only)", () => {
  it("T01 standard success: start, one AI call, complete, counts returned", async () => {
    const s = setup();
    const result = await s.run();
    expect(result).toMatchObject({
      ok: true,
      status: "success",
      stats: { suggestionsCreated: 1, suggestionsDiscarded: 0, discardReasons: {} },
    });
    const started = only(s.repo.calls.startAgentRun);
    expect(started).toMatchObject({
      authUserId: USER,
      companyIds: [COMPANY],
      model: MODEL,
      promptVersion: ANALYSIS_PROMPT_VERSION,
    });
    // AI receives exactly the object that was saved with the run, and nothing else.
    const sent = only(s.runner.calls);
    expect(sent.inputSnapshot).toBe(started.inputSnapshot);
    expect(Object.keys(sent).sort()).toEqual(["inputSnapshot", "model", "promptVersion"]);
    expect(JSON.stringify(sent)).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-|林雅婷|康澄診所/);
    const completed = only(s.repo.calls.completeAgentRun);
    expect(completed).toMatchObject({
      runId: runIdOf(result),
      authUserId: USER,
      rawResponse: GOOD,
      requestId: null,
    });
    expect(s.repo.calls.failAgentRun).toHaveLength(0);
    expect(s.repo.calls.getAgentRun).toHaveLength(0);
  });

  it("T02 AI call proven not started: closed as failed, nothing recorded as used", async () => {
    const s = setup({
      answer: throws(
        new AiRunnerError("not_started", "x", { inputTokens: 9, providerHttpRequestId: "req_x" }),
      ),
    });
    const result = await s.run();
    expect(result).toMatchObject({
      ok: false,
      status: "failed",
      errorCode: "not_started",
      mayHaveBeenCharged: false,
    });
    expect(only(s.repo.calls.failAgentRun)).toMatchObject({
      status: "failed",
      errorCode: "not_started",
      inputTokens: null,
      outputTokens: null,
      requestId: null,
      rawResponse: null,
    });
    expect(s.repo.calls.completeAgentRun).toHaveLength(0);
  });

  it("T03 AI call timed out: closed as unknown, unknown token counts stay null, never 0", async () => {
    const s = setup({ answer: throws(new AiRunnerError("timed_out_in_flight", "x")) });
    const result = await s.run();
    expect(result).toMatchObject({
      ok: false,
      status: "unknown",
      errorCode: "timeout",
      mayHaveBeenCharged: true,
    });
    const closed = only(s.repo.calls.failAgentRun);
    expect(closed).toMatchObject({ status: "unknown", errorCode: "timeout", rawResponse: null });
    expect(closed.inputTokens).toBeNull();
    expect(closed.outputTokens).toBeNull();
    expect(s.runner.calls).toHaveLength(1); // not retried
  });

  it("T04 answer cut off mid-stream: closed as unknown; a real request id is kept, otherwise null", async () => {
    const withId = setup({
      answer: throws(
        new AiRunnerError("stream_aborted", "x", {
          providerHttpRequestId: "req_42",
          inputTokens: 80,
        }),
      ),
    });
    expect(await withId.run()).toMatchObject({ status: "unknown", errorCode: "stream_aborted" });
    expect(only(withId.repo.calls.failAgentRun)).toMatchObject({
      requestId: "req_42",
      inputTokens: 80,
      outputTokens: null,
    });

    const without = setup({ answer: throws(new AiRunnerError("stream_aborted", "x")) });
    await without.run();
    expect(only(without.repo.calls.failAgentRun).requestId).toBeNull();

    // An error of a kind the runner did not classify is never taken as "free".
    const odd = setup({ answer: throws(new TypeError("boom")) });
    expect(await odd.run()).toMatchObject({
      status: "unknown",
      errorCode: "runner_error",
      mayHaveBeenCharged: true,
    });
  });

  it("T05 answer is not in the agreed format: failed, answer not saved, usage kept", async () => {
    for (const rawText of [
      "這不是 JSON",
      "",
      JSON.stringify({ summary: "好", suggestions: [], extra: 1 }),
    ]) {
      const s = setup({ answer: () => output({ rawText, providerHttpRequestId: "req_5" }) });
      const result = await s.run();
      expect(result).toMatchObject({
        ok: false,
        status: "failed",
        errorCode: "bad_format",
        mayHaveBeenCharged: true,
      });
      expect(only(s.repo.calls.failAgentRun)).toMatchObject({
        status: "failed",
        errorCode: "bad_format",
        rawResponse: null,
        inputTokens: 120,
        outputTokens: 45,
        requestId: "req_5",
      });
      expect(s.repo.calls.completeAgentRun).toHaveLength(0);
    }
  });

  it("T06 answer contains a database id or an email: failed, nothing of it is saved", async () => {
    for (const leak of [ID_1, "amy@example.com"]) {
      const rawText = JSON.stringify({ summary: `請看 ${leak}`, suggestions: [] });
      const s = setup({ answer: () => output({ rawText }) });
      expect(await s.run()).toMatchObject({ status: "failed", errorCode: "sensitive_data" });
      const closed = only(s.repo.calls.failAgentRun);
      expect(closed.rawResponse).toBeNull();
      expect(closed.inputTokens).toBe(120);
      expect(JSON.stringify(closed)).not.toContain(leak);
      expect(closed.errorMessage).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-|@/);
      expect(JSON.stringify(s.warn.mock.calls)).not.toContain(leak);
    }
  });

  it("T07 no session: refused before anything is read or started", async () => {
    for (const missing of [null, undefined, ""]) {
      const s = setup();
      await expect(s.run(missing)).rejects.toBeInstanceOf(UnauthorizedError);
      expect(s.provider.calls).toHaveLength(0);
      expect(s.repo.calls.startAgentRun).toHaveLength(0);
      expect(s.runner.calls).toHaveLength(0);
    }
  });

  it("T08 session id is not a valid id: refused before anything is read or started", async () => {
    for (const bad of ["not-a-uuid", `${USER} or 1=1`, "1"]) {
      const s = setup();
      await expect(s.run(bad)).rejects.toBeInstanceOf(InvalidSessionError);
      expect(s.provider.calls).toHaveLength(0);
      expect(s.repo.calls.startAgentRun).toHaveLength(0);
    }
  });

  it("T09 person is not active: the provider's refusal stops the run before start", async () => {
    const s = setup({ context: throws(new UserInactiveError()) });
    await expect(s.run()).rejects.toBeInstanceOf(UserInactiveError);
    expect(s.provider.calls).toEqual([USER]);
    expect(s.repo.calls.startAgentRun).toHaveLength(0);
    expect(s.runner.calls).toHaveLength(0);
  });

  it("T10 database declines to start: reported as blocked, AI is not called", async () => {
    for (const code of [
      "already_running",
      "unresolved_unknown",
      "timeout_marked_unknown",
    ] as const) {
      const s = setup({
        repo: { start: () => ({ ok: false, code, message: "請先確認前一次分析" }) },
      });
      expect(await s.run()).toEqual({
        ok: false,
        status: "blocked",
        code,
        message: "請先確認前一次分析",
      });
      expect(s.runner.calls).toHaveLength(0);
      expect(s.repo.calls.failAgentRun).toHaveLength(0);
    }
    // The mock's own state: a second start while the first is running is declined.
    const s = setup({
      repo: { complete: throws(transport()), get: () => ({ id: "x", status: "running" }) },
    });
    await s.run();
    expect(await s.run()).toMatchObject({ ok: false, status: "blocked", code: "already_running" });
    expect(s.runner.calls).toHaveLength(1);
  });

  it("T11 start result not known: stops at once, no AI call, no closing call, no second start", async () => {
    const cases = [
      throws(transport()),
      throws(new RepoDatabaseError("57014")),
      () => ({ ok: true, runId: "" }) as const,
    ];
    for (const start of cases) {
      const s = setup({ repo: { start } });
      await expect(s.run()).rejects.toBeInstanceOf(WorkflowStartAmbiguousError);
      expect(s.repo.calls.startAgentRun).toHaveLength(1);
      expect(s.runner.calls).toHaveLength(0);
      expect(s.repo.calls.failAgentRun).toHaveLength(0);
      expect(s.repo.calls.getAgentRun).toHaveLength(0);
      expect(s.warn).toHaveBeenCalledWith("start_result_not_known", {});
    }
    // A clear refusal from the database is not "not known".
    const denied = setup({ repo: { start: throws(new RepoDatabaseError("42501")) } });
    await expect(denied.run()).rejects.toBeInstanceOf(WorkflowPermissionDeniedError);
    const invalid = setup({ repo: { start: throws(new RepoDatabaseError("22023")) } });
    await expect(invalid.run()).rejects.toBeInstanceOf(WorkflowValidationError);
    expect(denied.runner.calls.length + invalid.runner.calls.length).toBe(0);
    expect(denied.warn).not.toHaveBeenCalled();
  });

  it("T12 complete returns the database's own counts", async () => {
    const stats = {
      suggestionsCreated: 0,
      suggestionsDiscarded: 1,
      discardReasons: { task_changed: 1 },
    };
    const s = setup({ repo: { complete: () => ({ ok: true, ...stats }) } });
    expect(await s.run()).toMatchObject({ ok: true, status: "success", stats });
    // An answer with no suggestions is a valid result.
    const empty = setup({
      answer: () =>
        output({
          rawText: JSON.stringify({ summary: "目前沒有需要調整的任務。", suggestions: [] }),
        }),
    });
    expect(await empty.run()).toMatchObject({
      ok: true,
      status: "success",
      stats: { suggestionsCreated: 0 },
    });
  });

  it("T13 complete result not known, look-up shows success with counts: success", async () => {
    const s = setup({
      repo: {
        complete: (_p, apply) => {
          apply(); // saved, but the answer never arrived
          throw transport();
        },
      },
    });
    const result = await s.run();
    expect(result).toMatchObject({ ok: true, status: "success", stats: { suggestionsCreated: 1 } });
    expect(s.repo.calls.completeAgentRun).toHaveLength(1);
    expect(only(s.repo.calls.getAgentRun)).toEqual({ runId: runIdOf(result), authUserId: USER });
    expect(s.repo.calls.failAgentRun).toHaveLength(0);
  });

  it("T14 complete result not known, look-up shows success without counts: no numbers invented", async () => {
    const s = setup({
      repo: {
        hideStats: true,
        complete: (_p, apply) => {
          apply();
          throw transport();
        },
      },
    });
    const result = await s.run();
    expect(result).toEqual({
      ok: true,
      status: "success_unconfirmed_stats",
      runId: runIdOf(result),
      stats: null,
    });
  });

  it("T15 complete result not known and look-up fails or shows running: unconfirmed, run left alone", async () => {
    const lookups: RepoOverrides["get"][] = [
      throws(transport()),
      (_p, apply) => apply(),
      () => null,
    ];
    for (const get of lookups) {
      const s = setup({ repo: { complete: throws(transport()), ...(get ? { get } : {}) } });
      const result = await s.run();
      expect(result).toEqual({
        ok: false,
        status: "unconfirmed",
        runId: runIdOf(result),
        mayHaveBeenCharged: true,
      });
      expect(s.repo.calls.completeAgentRun).toHaveLength(1); // never completed twice
      expect(s.repo.calls.failAgentRun).toHaveLength(0); // never closed over it
      expect(s.repo.calls.getAgentRun).toHaveLength(1);
      expect([...s.repo.runs.values()].map((r) => r.status)).toEqual(["running"]);
    }
  });

  it("T16 complete refused with 42501: unconfirmed, nothing forced through", async () => {
    const s = setup({ repo: { complete: throws(new RepoDatabaseError("42501")) } });
    const result = await s.run();
    expect(result).toMatchObject({ ok: false, status: "unconfirmed", mayHaveBeenCharged: true });
    expect(s.repo.calls.failAgentRun).toHaveLength(0);
    expect(s.repo.calls.getAgentRun).toHaveLength(0);
    expect(s.warn).toHaveBeenCalledWith("complete_denied", {
      runId: runIdOf(result),
      sqlstate: "42501",
    });
  });

  it("T16b complete refused with 22023: run closed as failed, usage kept, answer not saved", async () => {
    const s = setup({ repo: { complete: throws(new RepoDatabaseError("22023")) } });
    expect(await s.run()).toMatchObject({
      ok: false,
      status: "failed",
      errorCode: "complete_rejected",
      mayHaveBeenCharged: true,
    });
    expect(only(s.repo.calls.failAgentRun)).toMatchObject({
      status: "failed",
      rawResponse: null,
      inputTokens: 120,
      outputTokens: 45,
    });
  });

  it("T17 closing call refused, lost or not confirmed: unconfirmed, no crash, no second attempt", async () => {
    const closings: RepoOverrides["fail"][] = [
      throws(new RepoDatabaseError("42501")),
      throws(transport()),
      () => false,
    ];
    for (const fail of closings) {
      const s = setup({
        answer: throws(new AiRunnerError("timed_out_in_flight", "x")),
        repo: { ...(fail ? { fail } : {}) },
      });
      const result = await s.run();
      expect(result).toEqual({
        ok: false,
        status: "unconfirmed",
        runId: runIdOf(result),
        mayHaveBeenCharged: true,
      });
      expect(s.repo.calls.failAgentRun).toHaveLength(1);
      expect(s.warn).toHaveBeenCalledTimes(1);
      expect(s.warn.mock.calls[0]?.[0]).toBe("close_not_confirmed");
    }
  });

  it("T18 resolving an unknown run without the admin role is refused with 42501", async () => {
    const admin = new MockAdminAgentRunRepository([OTHER_USER]);
    const call = (adminAuthUserId: string) =>
      admin.resolveUnknownAgentRun({
        runId: "aaaaaaaa-0000-4000-8000-000000000001",
        adminAuthUserId,
        resolutionStatus: "no_charge_confirmed",
        resolutionReason: "已到用量紀錄確認這次沒有產生費用",
      });
    await expect(call(USER)).rejects.toMatchObject({ sqlstate: "42501" });
    expect(admin.resolved).toHaveLength(0);
    await expect(call(OTHER_USER)).resolves.toBe(true);
  });

  it("T19 the workflow cannot reach the admin action, the database client or the AI service", () => {
    const repo: AgentRunRepository = new MockAgentRunRepository();
    // @ts-expect-error the workflow's repository type has no such method
    expect(repo.resolveUnknownAgentRun).toBeUndefined();
    expect("resolveUnknownAgentRun" in repo).toBe(false);
    const imports = [...workflowSource.matchAll(/from "([^"]+)"/g)].map((m) => m[1]);
    expect(imports.sort()).toEqual([
      "./ai-agent-context",
      "./ai-agent-repo",
      "./ai-agent-runner",
      "./ai-analysis",
      "./ai-snapshot",
    ]);
    expect(workflowSource).not.toMatch(/import\(|resolveUnknown|createServerFn|navigator|fetch\(/);
  });

  it("T20 start provably not sent: preflight error, not treated as 'not known'", async () => {
    const s = setup({ repo: { start: throws(new RepoNotSentError()) } });
    const error: unknown = await s.run().catch((e: unknown) => e);
    expect(error).toBeInstanceOf(WorkflowPreflightError);
    expect(error).toMatchObject({ reason: "start_not_sent" });
    expect(s.runner.calls).toHaveLength(0);
    expect(s.repo.calls.failAgentRun).toHaveLength(0);
    expect(s.warn).not.toHaveBeenCalled();
  });

  it("T21 summary too long, empty or containing an id: refused by the server check, run closed", async () => {
    const summaries: [string, string][] = [
      ["長".repeat(1001), "bad_format"],
      ["   ", "bad_format"],
      [`任務 ${ID_2} 已逾期`, "sensitive_data"],
    ];
    for (const [summary, errorCode] of summaries) {
      const s = setup({
        answer: () => output({ rawText: JSON.stringify({ summary, suggestions: [] }) }),
      });
      expect(await s.run()).toMatchObject({ ok: false, status: "failed", errorCode });
      expect(only(s.repo.calls.failAgentRun)).toMatchObject({
        status: "failed",
        rawResponse: null,
      });
      expect(s.repo.calls.completeAgentRun).toHaveLength(0);
    }
  });

  it("T22 task key and data do not match: stopped before anything is sent", async () => {
    const base = context();
    const [first, second] = base.taskMappings;
    if (!first || !second) throw new Error("fixture");
    const bad: [string, Partial<AnalysisContext>][] = [
      ["mapping_mismatch", { taskMappings: [first, { ...second, task_code: "T09" }] }],
      ["mapping_mismatch", { taskMappings: [first] }],
      ["duplicate_task_code", { taskMappings: [first, { ...second, task_code: first.task_code }] }],
      ["duplicate_task_id", { taskMappings: [first, { ...second, task_id: first.task_id }] }],
      ["bad_task_code", { taskMappings: [first, { ...second, task_code: "X1" }] }],
      ["bad_task_id", { taskMappings: [first, { ...second, task_id: "12" }] }],
      ["bad_task_updated_at", { taskMappings: [first, { ...second, task_updated_at: "昨天" }] }],
      [
        "bad_mapping_shape",
        { taskMappings: [first, { ...second, title: "報稅" } as typeof second] },
      ],
      ["no_tasks", { taskMappings: [], snapshot: { ...base.snapshot, tasks: [] } }],
      ["no_companies", { companyIds: [] }],
      ["bad_companies", { companyIds: [COMPANY, COMPANY] }],
      ["identity_mismatch", { authUserId: OTHER_USER }],
      [
        "snapshot_not_safe",
        { snapshot: { ...base.snapshot, title: "報稅" } as typeof base.snapshot },
      ],
    ];
    for (const [reason, over] of bad) {
      const s = setup({ context: () => context(over) });
      const error: unknown = await s.run().catch((e: unknown) => e);
      expect(error).toBeInstanceOf(WorkflowPreflightError);
      expect(error).toMatchObject({ reason });
      expect(s.repo.calls.startAgentRun).toHaveLength(0);
      expect(s.runner.calls).toHaveLength(0);
    }
    expect(checkAnalysisContext(base, USER)).toBeNull();
  });

  it("T23 look-up of a run that belongs to someone else returns nothing: unconfirmed (workflow logic only)", async () => {
    const s = setup({
      repo: {
        ownerOfNewRun: OTHER_USER,
        complete: (p) => {
          // Saved under the other person, answer lost.
          const run = s.repo.runs.get(p.runId);
          if (run) run.status = "success";
          throw transport();
        },
      },
    });
    const result = await s.run();
    expect(result).toMatchObject({ ok: false, status: "unconfirmed" });
    const lookup = only(s.repo.calls.getAgentRun);
    expect(lookup.authUserId).toBe(USER); // always the session's own id
    expect(await s.repo.getAgentRun({ runId: lookup.runId, authUserId: OTHER_USER })).toMatchObject(
      { status: "success" },
    );
    expect(await s.repo.getAgentRun({ runId: lookup.runId, authUserId: USER })).toBeNull();
  });

  it("T24 usage tracking: only a real HTTP request id is saved, tokens kept or null, messages cleaned", async () => {
    // A: real request id and usage, answer in the wrong format.
    const a = setup({
      answer: () =>
        output({
          rawText: "{oops",
          providerHttpRequestId: "req_123456",
          inputTokens: 120,
          outputTokens: 45,
        }),
    });
    expect(await a.run()).toMatchObject({ status: "failed", mayHaveBeenCharged: true });
    expect(only(a.repo.calls.failAgentRun)).toMatchObject({
      requestId: "req_123456",
      inputTokens: 120,
      outputTokens: 45,
      status: "failed",
      rawResponse: null,
    });

    // B: only an answer id, no usage, stream cut off.
    const b = setup({
      answer: throws(
        new AiRunnerError("stream_aborted", "at fetch (node:1:1)", { responseId: "resp_789" }),
      ),
    });
    expect(await b.run()).toMatchObject({ status: "unknown", mayHaveBeenCharged: true });
    const closedB = only(b.repo.calls.failAgentRun);
    expect(closedB).toMatchObject({
      requestId: null,
      inputTokens: null,
      outputTokens: null,
      status: "unknown",
    });
    expect(JSON.stringify(closedB)).not.toMatch(/resp_789|node:1:1/);

    // On success too, the answer id never stands in for the request id.
    const c = setup({
      answer: () => output({ responseId: "resp_789", providerHttpRequestId: null }),
    });
    await c.run();
    expect(only(c.repo.calls.completeAgentRun).requestId).toBeNull();
    const d = setup({ answer: () => output({ providerHttpRequestId: "req_777" }) });
    await d.run();
    expect(only(d.repo.calls.completeAgentRun)).toMatchObject({
      requestId: "req_777",
      inputTokens: 120,
      outputTokens: 45,
    });

    // Values that cannot be real usage are not saved, and are not turned into 0.
    const e = setup({
      answer: () =>
        output({
          rawText: "x",
          inputTokens: -1,
          outputTokens: 1.5,
          providerHttpRequestId: "r".repeat(201),
        }),
    });
    await e.run();
    expect(only(e.repo.calls.failAgentRun)).toMatchObject({
      inputTokens: null,
      outputTokens: null,
      requestId: null,
    });

    // The cleaner applied to every saved message.
    const cleaned = sanitiseErrorMessage(
      `Error: user ${ID_1} <amy@example.com> failed @home\n    at run (/srv/app.js:10:5)\n    at async main (/srv/app.js:2:1)\n` +
        "長".repeat(600),
    );
    expect(cleaned).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-|@|app\.js/);
    expect(cleaned).toContain("[id]");
    expect(cleaned).toContain("[email]");
    expect(cleaned.length).toBeLessThanOrEqual(500);
    for (const s of [a, b, e]) {
      expect(only(s.repo.calls.failAgentRun).errorMessage).toMatch(/^[^@]{1,500}$/);
    }
  });
});

describe("raw response privacy (in-memory workflow and RPC mocks)", () => {
  const secrets = ["林雅婷", "privacy@example.com", ID_2];
  const safeMessage = "AI 回傳的內容包含不應出現的資料，未儲存任何建議";

  const assertPrivateFailure = async (
    rawText: string,
    requestId: string | null,
    repo: RepoOverrides = {},
    expected: "failed" | "unconfirmed" = "failed",
  ) => {
    const s = setup({
      answer: () =>
        output({ rawText, providerHttpRequestId: requestId, responseId: "resp_never_saved" }),
      repo,
    });
    const result = await s.run();
    expect(result).toMatchObject({ ok: false, status: expected, mayHaveBeenCharged: true });
    if (expected === "failed") expect(result).toMatchObject({ errorCode: "sensitive_data" });
    expect(s.runner.calls).toHaveLength(1);
    expect(s.repo.calls.completeAgentRun).toHaveLength(0);
    expect(s.repo.calls.getAgentRun).toHaveLength(0);
    const closed = only(s.repo.calls.failAgentRun);
    expect(closed).toMatchObject({
      status: "failed",
      errorCode: "sensitive_data",
      errorMessage: safeMessage,
      rawResponse: null,
      inputTokens: 120,
      outputTokens: 45,
      requestId,
    });
    expect(s.repo.runs.get(closed.runId)?.status).toBe(
      expected === "failed" ? "failed" : "running",
    );
    for (const text of [
      JSON.stringify(result),
      JSON.stringify(closed),
      JSON.stringify(s.warn.mock.calls),
    ]) {
      for (const secret of secrets) expect(text).not.toContain(secret);
      expect(text).not.toContain("resp_never_saved");
      expect(text).not.toContain(rawText);
    }
    if (expected === "failed") expect(s.warn).not.toHaveBeenCalled();
    else expect(s.warn).toHaveBeenCalledTimes(1);
    return s;
  };

  it("T25 known name in extra fields, nested arrays and malformed text blocks complete and retains billing", async () => {
    for (const raw of [
      JSON.stringify({ summary: "正常", suggestions: [], author: "林雅婷" }),
      JSON.stringify({ summary: "正常", suggestions: [], extra: { rows: [{ person: "林雅婷" }] } }),
      "不是 JSON：林雅婷",
      '{"summary":"\\u6797\\u96c5\\u5a77","suggestions":[]}',
    ]) {
      await assertPrivateFailure(raw, "req_privacy_t25");
      await assertPrivateFailure(raw, null);
    }
  });

  it("T26 email outside structured fields blocks complete, preserves tokens and never uses response id", async () => {
    for (const raw of [
      JSON.stringify({
        summary: "正常",
        suggestions: [],
        extra: [{ contact: "privacy@example.com" }],
      }),
      "不是 JSON：privacy@example.com",
    ]) {
      await assertPrivateFailure(raw, "req_privacy_t26");
      await assertPrivateFailure(raw, null);
    }
  });

  it("T27 UUID outside structured fields blocks complete and retains real HTTP request id or null", async () => {
    for (const raw of [
      JSON.stringify({ summary: "正常", suggestions: [], extra: { id: ID_2 } }),
      `不是 JSON：${ID_2}`,
    ]) {
      await assertPrivateFailure(raw, "req_privacy_t27");
      await assertPrivateFailure(raw, null);
    }
  });

  it("T28 only fully validated rawText completes; allowed codes and anonymised placeholders remain safe", async () => {
    const rawText = JSON.stringify({
      summary: "T01、P01、C01 進度正常，[姓名] 與 [P01] 已匿名化。",
      suggestions: [],
    });
    const s = setup({
      answer: () => output({ rawText, providerHttpRequestId: "req_privacy_t28" }),
    });
    const result = await s.run();
    expect(result).toMatchObject({ ok: true, status: "success", flags: [] });
    expect(only(s.repo.calls.completeAgentRun)).toMatchObject({
      rawResponse: rawText,
      requestId: "req_privacy_t28",
      inputTokens: 120,
      outputTokens: 45,
    });
    expect(s.repo.calls.failAgentRun).toHaveLength(0);
    expect(s.warn).not.toHaveBeenCalled();
    for (const secret of secrets) expect(JSON.stringify(result)).not.toContain(secret);
  });

  it("T29a fail throws: unconfirmed, one fail call, no sensitive provider or exception text in outputs", async () => {
    for (const error of [
      new RepoDatabaseError("42501"),
      new Error(`林雅婷 privacy@example.com ${ID_2}`),
    ]) {
      await assertPrivateFailure("不是 JSON：林雅婷", null, { fail: throws(error) }, "unconfirmed");
    }
  });

  it("T29b fail returns false: unconfirmed, one fail call, rawResponse null and billing retained", async () => {
    await assertPrivateFailure(
      "不是 JSON：privacy@example.com",
      "req_privacy_t29",
      { fail: () => false },
      "unconfirmed",
    );
  });

  it("T30 oversized sensitive rawText is sensitive_data, complete zero and fail once", async () => {
    for (const secret of secrets) {
      await assertPrivateFailure("文".repeat(ANALYSIS_RAW_MAX + 1) + secret, "req_privacy_t30");
    }
  });
});
