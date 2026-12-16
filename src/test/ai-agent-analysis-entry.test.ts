// Stage E4-4-C. Everything the entry could reach is replaced by an in-memory stand-in for the
// whole file: the server-function builder, the sign-in middleware, the database's service-role
// client, the context provider, the run repository, the AI runner, the AI Gateway SDK and the
// workflow. No request leaves this process, no row is read or written and no AI usage is spent.
// These tests prove that the entry is shut, what a shut entry touches (nothing), how the parts
// would be put together and what the browser would be told. They do NOT prove the sign-in
// middleware, a real session, the database, the AI service or a published build.
import { describe, expect, it, vi } from "vitest";

import {
  ANALYSIS_ENTRY_MESSAGES,
  analysisEntryDisabled,
  type AnalysisEntryResult,
} from "@/lib/ai-agent-analysis-entry";
import entryTypesSource from "@/lib/ai-agent-analysis-entry.ts?raw";
import functionsSource from "@/lib/ai-agent-analysis.functions.ts?raw";
import serverSource from "@/lib/ai-agent-analysis.server.ts?raw";
import { InvalidSessionError, UnauthorizedError, UserInactiveError } from "@/lib/ai-agent-context";
import type { TrustedAgentSession, VerifiedRequestContext } from "@/lib/agent-session.server";
import type { WorkflowDeps, WorkflowResult } from "@/lib/ai-agent-workflow";

const spies = vi.hoisted(() => ({
  loaded: [] as string[],
  serverFn: {
    options: [] as unknown[],
    middleware: [] as unknown[][],
    validators: 0,
    handlers: [] as ((ctx: { context: unknown; data?: unknown }) => Promise<unknown>)[],
  },
  authMiddleware: { name: "requireSupabaseAuth stand-in" },
  adminTouched: vi.fn(),
  contextProvider: vi.fn(),
  getContext: vi.fn(),
  repository: vi.fn(),
  repoCall: vi.fn(),
  runner: vi.fn(),
  runnerRun: vi.fn(),
  streamResponse: vi.fn(),
  workflow: vi.fn(),
}));

vi.mock("@tanstack/react-start", () => ({
  createServerFn: (options: unknown) => {
    spies.serverFn.options.push(options);
    const builder = {
      middleware(list: unknown[]) {
        spies.serverFn.middleware.push(list);
        return builder;
      },
      inputValidator() {
        spies.serverFn.validators += 1;
        return builder;
      },
      handler(fn: (ctx: { context: unknown; data?: unknown }) => Promise<unknown>) {
        spies.serverFn.handlers.push(fn);
        return fn;
      },
    };
    return builder;
  },
}));
vi.mock("@/integrations/supabase/auth-middleware", () => ({
  requireSupabaseAuth: spies.authMiddleware,
}));
vi.mock("@/integrations/supabase/client.server", () => {
  spies.loaded.push("client.server");
  return {
    supabaseAdmin: new Proxy(
      {},
      {
        get(_target, prop) {
          spies.adminTouched(prop);
          return () => ({ data: null, error: null });
        },
      },
    ),
  };
});
vi.mock("@lovable.dev/ai-gateway", () => {
  spies.loaded.push("ai-gateway");
  class GatewayError extends Error {}
  return { GatewayError, streamResponse: spies.streamResponse };
});
vi.mock("@/lib/supabase-agent-context.server", () => {
  spies.loaded.push("context");
  class SupabaseAnalysisContextProvider {
    getContext = spies.getContext;
    constructor(...args: unknown[]) {
      spies.contextProvider(...args);
    }
  }
  return { SupabaseAnalysisContextProvider };
});
vi.mock("@/lib/supabase-agent-repo.server", () => {
  spies.loaded.push("repo");
  class SupabaseAgentRunRepository {
    startAgentRun = spies.repoCall;
    completeAgentRun = spies.repoCall;
    failAgentRun = spies.repoCall;
    getAgentRun = spies.repoCall;
    constructor(...args: unknown[]) {
      spies.repository(...args);
    }
  }
  return { SupabaseAgentRunRepository };
});
vi.mock("@/lib/ai-agent-runner.server", () => {
  spies.loaded.push("runner");
  class GatewayAiRunner {
    run = spies.runnerRun;
    constructor(...args: unknown[]) {
      spies.runner(...args);
    }
  }
  return { GatewayAiRunner };
});
vi.mock("@/lib/ai-agent-workflow", async (original) => ({
  ...(await original<typeof import("@/lib/ai-agent-workflow")>()),
  runAnalysisWorkflow: spies.workflow,
}));

const USER = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
const RUN = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const SENSITIVE = "林雅婷 a.lin@example.com sk-secret-key 99999999-9999-4999-8999-999999999999";
const LEAK = /林雅婷|example\.com|sk-secret|99999999|aaaaaaaa-aaaa|11111111-1111|22222222-2222/;

/** The person's own database client, with every way of using it recorded. */
function userClient() {
  const rpc = vi.fn();
  const from = vi.fn();
  const getUser = vi.fn();
  const getSession = vi.fn();
  return { client: { rpc, from, auth: { getUser, getSession } }, calls: [rpc, from, getUser] };
}

const everyDependency = () => [
  spies.adminTouched,
  spies.contextProvider,
  spies.getContext,
  spies.repository,
  spies.repoCall,
  spies.runner,
  spies.runnerRun,
  spies.streamResponse,
  spies.workflow,
];

function expectNothingTouched(): void {
  for (const spy of everyDependency()) expect(spy).not.toHaveBeenCalled();
}

async function loadServer() {
  return import("@/lib/ai-agent-analysis.server");
}

/** The handler the functions file registered, called the way the framework calls it. */
async function registeredHandler() {
  await import("@/lib/ai-agent-analysis.functions");
  const handler = spies.serverFn.handlers[0];
  if (!handler) throw new Error("no handler was registered");
  return handler;
}

function session(): { value: TrustedAgentSession; client: ReturnType<typeof userClient> } {
  const client = userClient();
  const value = Object.freeze({ authUserId: USER, supabase: client.client });
  return { value: value as unknown as TrustedAgentSession, client };
}

describe("the entry is shut", () => {
  it("C01 both switches are off and nothing at run time can turn them on", async () => {
    const server = await loadServer();
    expect(server.ANALYSIS_ENTRY_ENABLED).toBe(false);
    expect(server.ANALYSIS_IDENTITY_CHECK_DECIDED).toBe(false);
    expect(serverSource.match(/ANALYSIS_ENTRY_ENABLED = (\w+)/)?.[1]).toBe("false");
    expect(serverSource.match(/ANALYSIS_IDENTITY_CHECK_DECIDED = (\w+)/)?.[1]).toBe("false");
    // No environment variable, setting, request, storage or time decides anything in these files.
    for (const source of [serverSource, functionsSource, entryTypesSource]) {
      expect(source).not.toMatch(
        /process\.env|import\.meta\.env|getRequest|getRequestHeader|localStorage|Date\.now/,
      );
    }
    // ES module exports cannot be reassigned from outside.
    expect(() => {
      (server as { ANALYSIS_ENTRY_ENABLED: boolean }).ANALYSIS_ENTRY_ENABLED = true;
    }).toThrow();
    expect(server.ANALYSIS_ENTRY_ENABLED).toBe(false);
  });

  it("C02 registers one server function: sign-in middleware, no input check, one handler", async () => {
    await registeredHandler();
    expect(spies.serverFn.options).toEqual([{ method: "POST" }]);
    expect(spies.serverFn.middleware).toEqual([[spies.authMiddleware]]);
    expect(spies.serverFn.validators).toBe(0);
    expect(spies.serverFn.handlers).toHaveLength(1);
    expectNothingTouched();
  });

  it("C03 a signed-in direct call gets `disabled` and touches nothing", async () => {
    const handler = await registeredHandler();
    const { client, calls } = userClient();
    const result = await handler({ context: { supabase: client, userId: USER } });

    expect(result).toEqual({ ok: false, status: "disabled", message: "AI 分析功能尚未開放" });
    expectNothingTouched();
    for (const call of calls) expect(call).not.toHaveBeenCalled();
    // The modules that reach the database's service role and the AI service were never loaded.
    expect(spies.loaded).toEqual([]);
  });

  it("C04 nothing a caller sends changes that: forged ids, companies, tasks, model or switches", async () => {
    const handler = await registeredHandler();
    const forged = {
      userId: OTHER,
      authUserId: OTHER,
      adminAuthUserId: OTHER,
      companyIds: [OTHER],
      taskIds: [OTHER],
      model: "openai/gpt-6.1-terra",
      promptVersion: "e9",
      snapshot: { tasks: [] },
      force: true,
      enable: true,
      enabled: true,
      ANALYSIS_ENTRY_ENABLED: true,
    };
    for (const data of [forged, JSON.stringify(forged), [forged], null, undefined, true]) {
      const { client, calls } = userClient();
      const context = { ...forged, supabase: client, userId: USER, sendContext: forged };
      expect(await handler({ context, data })).toEqual(analysisEntryDisabled());
      for (const call of calls) expect(call).not.toHaveBeenCalled();
    }
    expectNothingTouched();
    expect(spies.loaded).toEqual([]);
  });

  it("C05 a context with no usable session is shut the same way, without an error", async () => {
    const handler = await registeredHandler();
    for (const context of [undefined, null, {}, { userId: "" }, { userId: SENSITIVE }]) {
      expect(await handler({ context })).toEqual(analysisEntryDisabled());
    }
    const { runAnalysisEntry } = await loadServer();
    expect(await runAnalysisEntry(undefined as unknown as VerifiedRequestContext)).toEqual(
      analysisEntryDisabled(),
    );
    expectNothingTouched();
    expect(spies.loaded).toEqual([]);
  });

  it("C06 each answer is a fresh object: changing one does not change the next", async () => {
    const handler = await registeredHandler();
    const first = (await handler({ context: {} })) as { status: string; message: string };
    first.status = "success";
    first.message = SENSITIVE;
    expect(await handler({ context: {} })).toEqual(analysisEntryDisabled());
  });
});

describe("how the parts would be put together (stand-ins only; the entry stays shut)", () => {
  it("C07 the provider gets the person's own client; the repository and runner get nothing", async () => {
    const { assembleAnalysisParts } = await loadServer();
    const { value, client } = session();
    const parts = await assembleAnalysisParts(value);

    expect(spies.contextProvider).toHaveBeenCalledTimes(1);
    expect(spies.contextProvider.mock.calls[0]).toHaveLength(1);
    expect(spies.contextProvider.mock.calls[0]?.[0]).toBe(client.client);
    expect(spies.repository.mock.calls).toEqual([[]]);
    expect(spies.runner.mock.calls).toEqual([[]]);
    expect(parts.runWorkflow).toBe(spies.workflow);
    // Putting the parts together calls none of them.
    for (const spy of [spies.getContext, spies.repoCall, spies.runnerRun, spies.workflow]) {
      expect(spy).not.toHaveBeenCalled();
    }
    expect(spies.streamResponse).not.toHaveBeenCalled();
    expect(spies.adminTouched).not.toHaveBeenCalled();
    for (const call of client.calls) expect(call).not.toHaveBeenCalled();
    vi.clearAllMocks();
  });

  it("C08 the workflow runs once, for the session's person, on the one approved model", async () => {
    const { executeAnalysis, ANALYSIS_WORKFLOW_MODEL } = await loadServer();
    const { value } = session();
    const parts = {
      contextProvider: { getContext: vi.fn() },
      runner: { run: vi.fn() },
      repo: {
        startAgentRun: vi.fn(),
        completeAgentRun: vi.fn(),
        failAgentRun: vi.fn(),
        getAgentRun: vi.fn(),
      },
      runWorkflow: vi.fn(async (): Promise<WorkflowResult> => ({
        ok: true,
        status: "success",
        runId: RUN,
        stats: { suggestionsCreated: 3, suggestionsDiscarded: 1, discardReasons: { x: 1 } },
        flags: [],
        codesReplaced: 0,
      })),
    };
    const result = await executeAnalysis(value, parts);

    expect(parts.runWorkflow).toHaveBeenCalledTimes(1);
    const [authUserId, deps] = parts.runWorkflow.mock.calls[0] as unknown as [string, WorkflowDeps];
    expect(authUserId).toBe(USER);
    expect(Object.keys(deps).sort()).toEqual(["contextProvider", "model", "repo", "runner"]);
    expect(deps.contextProvider).toBe(parts.contextProvider);
    expect(deps.runner).toBe(parts.runner);
    expect(deps.repo).toBe(parts.repo);
    expect(deps.model).toBe("openai/gpt-6-astra");
    expect(ANALYSIS_WORKFLOW_MODEL).toBe("openai/gpt-6-astra");
    expect(executeAnalysis.length).toBe(2);
    expect(result).toEqual({
      ok: true,
      status: "success",
      message: ANALYSIS_ENTRY_MESSAGES.success,
      suggestionsCreated: 3,
      suggestionsDiscarded: 1,
    });
  });

  it("C09 the runner's guard and the workflow's model are the same model", async () => {
    const { ANALYSIS_WORKFLOW_MODEL } = await loadServer();
    const runner = await vi.importActual<typeof import("@/lib/ai-agent-runner.server")>(
      "@/lib/ai-agent-runner.server",
    );
    expect(runner.ANALYSIS_RUNNER_ACCEPTED_MODEL).toBe(ANALYSIS_WORKFLOW_MODEL);
    expect(spies.streamResponse).not.toHaveBeenCalled();
  });
});

describe("what the browser would be told", () => {
  const stats = { suggestionsCreated: 2, suggestionsDiscarded: 0, discardReasons: {} };
  const outcomes: [WorkflowResult, Partial<AnalysisEntryResult> & { status: string }][] = [
    [
      {
        ok: true,
        status: "success",
        runId: RUN,
        stats,
        flags: [{ field: "summary", kind: "known_name", start: 1, end: 4 }] as never,
        codesReplaced: 2,
      },
      { ok: true, status: "success", suggestionsCreated: 2, suggestionsDiscarded: 0 },
    ],
    [
      { ok: true, status: "success_unconfirmed_stats", runId: RUN, stats: null },
      { ok: true, status: "success", suggestionsCreated: null, suggestionsDiscarded: null },
    ],
    [
      { ok: false, status: "blocked", code: "already_running", message: SENSITIVE },
      { status: "blocked", message: ANALYSIS_ENTRY_MESSAGES.blockedRunning },
    ],
    [
      { ok: false, status: "blocked", code: "unresolved_unknown", message: SENSITIVE },
      { status: "blocked", message: ANALYSIS_ENTRY_MESSAGES.blockedUnknown },
    ],
    [
      { ok: false, status: "blocked", code: "timeout_marked_unknown", message: SENSITIVE },
      { status: "blocked", message: ANALYSIS_ENTRY_MESSAGES.blockedUnknown },
    ],
    [
      {
        ok: false,
        status: "failed",
        runId: RUN,
        errorCode: "not_started",
        mayHaveBeenCharged: false,
      },
      { status: "failed", mayHaveBeenCharged: false },
    ],
    [
      {
        ok: false,
        status: "failed",
        runId: RUN,
        errorCode: "sensitive_data",
        mayHaveBeenCharged: true,
      },
      { status: "failed", mayHaveBeenCharged: true },
    ],
    [
      { ok: false, status: "unknown", runId: RUN, errorCode: "timeout", mayHaveBeenCharged: true },
      { status: "unknown", mayHaveBeenCharged: true },
    ],
    [
      { ok: false, status: "unconfirmed", runId: RUN, mayHaveBeenCharged: true },
      { status: "unknown", mayHaveBeenCharged: true },
    ],
    // How the run ended is not known, so it is never reported as proven free.
    [
      { ok: false, status: "unconfirmed", runId: RUN, mayHaveBeenCharged: false },
      { status: "unknown", mayHaveBeenCharged: true },
    ],
    [{ status: "something_new" } as unknown as WorkflowResult, { status: "unknown" }],
  ];

  it("C10 every workflow result becomes a status, fixed wording and at most two counts", async () => {
    const { toEntryResult } = await loadServer();
    const allowed = Object.values(ANALYSIS_ENTRY_MESSAGES) as string[];
    for (const [result, expected] of outcomes) {
      const told = toEntryResult(result);
      expect(told).toMatchObject(expected);
      expect(allowed).toContain(told.message);
      expect(Object.keys(told).sort()).toEqual(
        told.ok
          ? ["message", "ok", "status", "suggestionsCreated", "suggestionsDiscarded"]
          : ["mayHaveBeenCharged", "message", "ok", "status"],
      );
      expect(JSON.stringify(told)).not.toMatch(LEAK);
    }
  });

  it("C11 every stop before a run exists becomes fixed wording, never the error's own text", async () => {
    const { toEntryFailure, executeAnalysis } = await loadServer();
    const workflow = await import("@/lib/ai-agent-workflow");
    const failure = (status: string, mayHaveBeenCharged: boolean, message: string) => ({
      ok: false,
      status,
      mayHaveBeenCharged,
      message,
    });
    const M = ANALYSIS_ENTRY_MESSAGES;
    const cases: [unknown, unknown][] = [
      [new UnauthorizedError(), failure("not_allowed", false, M.notSignedIn)],
      [new InvalidSessionError(), failure("not_allowed", false, M.notSignedIn)],
      [new UserInactiveError(), failure("not_allowed", false, M.notAllowed)],
      [new workflow.WorkflowPermissionDeniedError(), failure("not_allowed", false, M.notAllowed)],
      [new workflow.WorkflowPreflightError(SENSITIVE), failure("not_started", false, M.notStarted)],
      [new workflow.WorkflowValidationError(), failure("not_started", false, M.notStarted)],
      [new workflow.WorkflowStartAmbiguousError(), failure("unknown", false, M.unknown)],
      [new Error(SENSITIVE), failure("unknown", true, M.unknown)],
      [new TypeError(SENSITIVE), failure("unknown", true, M.unknown)],
      [{ name: "UnauthorizedError", message: SENSITIVE }, failure("unknown", true, M.unknown)],
      [SENSITIVE, failure("unknown", true, M.unknown)],
      [undefined, failure("unknown", true, M.unknown)],
    ];
    for (const [error, expected] of cases) {
      expect(toEntryFailure(error)).toEqual(expected);
      // The same through the path the entry would take, and the workflow is not run a second time.
      const { value } = session();
      const runWorkflow = vi.fn(async (): Promise<WorkflowResult> => {
        throw error;
      });
      const parts = { runWorkflow } as unknown as Parameters<typeof executeAnalysis>[1];
      const told = await executeAnalysis(value, parts);
      expect(told).toEqual(expected);
      expect(runWorkflow).toHaveBeenCalledTimes(1);
      expect(JSON.stringify(told)).not.toMatch(LEAK);
    }
  });

  it("C12 an unknown or failed result is never followed by a second run", async () => {
    const { executeAnalysis } = await loadServer();
    for (const [result] of outcomes) {
      const { value } = session();
      const runWorkflow = vi.fn(async () => result);
      const parts = { runWorkflow } as unknown as Parameters<typeof executeAnalysis>[1];
      await executeAnalysis(value, parts);
      expect(runWorkflow).toHaveBeenCalledTimes(1);
    }
  });
});

describe("boundaries", () => {
  const importsOf = (source: string) =>
    [...source.matchAll(/from "([^"]+)"/g)].map((m) => m[1]).sort();

  it("C13 the functions file holds only the declaration and client-safe imports", () => {
    expect(importsOf(functionsSource)).toEqual([
      "./ai-agent-analysis-entry",
      // Phase one: the switch that turns every AI feature off. That file imports no AI module.
      "./ai-features",
      "@/integrations/supabase/auth-middleware",
      "@tanstack/react-start",
    ]);
    // The server implementation is loaded inside the handler only.
    expect([...functionsSource.matchAll(/import\("([^"]+)"\)/g)].map((m) => m[1])).toEqual([
      "./ai-agent-analysis.server",
    ]);
    expect(functionsSource).not.toMatch(/inputValidator|\bdata\b|sendContext|console\./);
    expect(functionsSource.match(/createServerFn\(/g)).toHaveLength(1);
    expect(functionsSource.match(/^export /gm)).toHaveLength(1);
  });

  it("C14 the result types file is client-safe: no imports at all", () => {
    expect(importsOf(entryTypesSource)).toEqual([]);
    expect(entryTypesSource).not.toMatch(/import\(|runId|flags|rawText|snapshot/);
  });

  it("C15 the server file reaches the service role and AI only through late imports, and logs nothing", () => {
    expect(importsOf(serverSource)).toEqual([
      "./agent-session.server",
      "./ai-agent-analysis-entry",
      "./ai-agent-context",
      "./ai-agent-repo",
      "./ai-agent-runner",
      "./ai-agent-workflow",
    ]);
    expect([...serverSource.matchAll(/import\("([^"]+)"\)/g)].map((m) => m[1]).sort()).toEqual([
      "./ai-agent-runner.server",
      "./ai-agent-workflow",
      "./supabase-agent-context.server",
      "./supabase-agent-repo.server",
    ]);
    expect(serverSource).not.toMatch(/console\.|\.message\b|\.stack\b|\bcause\b|toJSON/);
    expect(serverSource).not.toMatch(
      /\.auth\b|getUser|createClient|supabaseAdmin|\.rpc\(|\.from\(/,
    );
    expect(serverSource).not.toMatch(/createServerFn|createFileRoute|fetch\(|setTimeout|retry/i);
    expect(serverSource).not.toMatch(/admin-agent|cleanup|resolveUnknown|has_role/i);
    // The gate is the first statement of the only way in.
    const body = serverSource.slice(serverSource.indexOf("export async function runAnalysisEntry"));
    const firstStatement = body.slice(body.indexOf("{\n") + 2).trimStart();
    expect(firstStatement.startsWith("if (!ANALYSIS_ENTRY_ENABLED ||")).toBe(true);
    expect(serverSource.match(/runWorkflow\(/g)).toHaveLength(1);
  });

  it("C16 only the declaration and the shut AI 助理 block name the entry", () => {
    const sources = import.meta.glob("/src/**/*.{ts,tsx}", {
      eager: true,
      query: "?raw",
      import: "default",
    }) as Record<string, string>;
    const users = Object.entries(sources)
      .filter(([path]) => !path.startsWith("/src/test/") && !path.endsWith(".gen.ts"))
      .filter(([, text]) => /ai-agent-analysis\.(functions|server)|runAiAnalysis/.test(text))
      .map(([path]) => path)
      .sort();
    // Stage E4-4-I: the declaration, and the one page block that imports it so the function is
    // part of the build. That block is shut (see src/test/ai-analysis-entry-ui.test.tsx).
    expect(users).toEqual([
      "/src/components/ai-analysis-entry.tsx",
      "/src/lib/ai-agent-analysis.functions.ts",
    ]);
  });
});
