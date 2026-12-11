// In-memory stand-ins for the three things the analysis workflow depends on, plus the
// administrator-only repository. Nothing here opens a connection of any kind.
import type { AdminAgentRunRepository } from "@/lib/admin-agent-repo";
import type { AnalysisContext, AnalysisContextProvider } from "@/lib/ai-agent-context";
import {
  RepoDatabaseError,
  type AgentRunRecord,
  type AgentRunRepository,
  type AgentRunStats,
  type CompleteAgentRunResult,
  type StartAgentRunResult,
} from "@/lib/ai-agent-repo";
import type { AiRunner, AiRunnerOutput } from "@/lib/ai-agent-runner";

type Params<K extends keyof AgentRunRepository> = Parameters<AgentRunRepository[K]>[0];

export class MockAnalysisContextProvider implements AnalysisContextProvider {
  readonly calls: string[] = [];
  constructor(private readonly answer: (authUserId: string) => AnalysisContext) {}
  async getContext(authUserId: string): Promise<AnalysisContext> {
    this.calls.push(authUserId);
    return this.answer(authUserId);
  }
}

export class MockAiRunner implements AiRunner {
  readonly calls: Parameters<AiRunner["run"]>[0][] = [];
  /** `answer` returns the output or throws, as the real runner would. */
  constructor(private readonly answer: () => AiRunnerOutput) {}
  async run(payload: Parameters<AiRunner["run"]>[0]): Promise<AiRunnerOutput> {
    this.calls.push(payload);
    return this.answer();
  }
}

interface StoredRun {
  id: string;
  owner: string;
  status: "running" | "success" | "failed" | "unknown";
  stats: AgentRunStats | null;
  errorCode: string | null;
}

export interface RepoOverrides {
  start?: (p: Params<"startAgentRun">) => StartAgentRunResult;
  /** Runs instead of the default. `apply` performs the default write, for "saved, answer lost". */
  complete?: (
    p: Params<"completeAgentRun">,
    apply: () => CompleteAgentRunResult,
  ) => CompleteAgentRunResult;
  fail?: (p: Params<"failAgentRun">, apply: () => boolean) => boolean;
  get?: (p: Params<"getAgentRun">, apply: () => AgentRunRecord | null) => AgentRunRecord | null;
  /** Who the stored run belongs to, when different from the caller. */
  ownerOfNewRun?: string;
  /** What a look-up shows for a successful run's counts. */
  hideStats?: boolean;
}

/** Behaves like the stage E3 procedures in the ways the workflow relies on. */
export class MockAgentRunRepository implements AgentRunRepository {
  readonly runs = new Map<string, StoredRun>();
  readonly calls: { [K in keyof AgentRunRepository]: Params<K>[] } = {
    startAgentRun: [],
    completeAgentRun: [],
    failAgentRun: [],
    getAgentRun: [],
  };
  private next = 1;
  constructor(private readonly overrides: RepoOverrides = {}) {}

  async startAgentRun(p: Params<"startAgentRun">): Promise<StartAgentRunResult> {
    this.calls.startAgentRun.push(p);
    if (this.overrides.start) return this.overrides.start(p);
    const owner = this.overrides.ownerOfNewRun ?? p.authUserId;
    if ([...this.runs.values()].some((r) => r.owner === owner && r.status === "running")) {
      return { ok: false, code: "already_running", message: "已有一次分析正在進行" };
    }
    const id = `aaaaaaaa-0000-4000-8000-${String(this.next++).padStart(12, "0")}`;
    this.runs.set(id, { id, owner, status: "running", stats: null, errorCode: null });
    return { ok: true, runId: id };
  }

  private open(runId: string, authUserId: string): StoredRun {
    const run = this.runs.get(runId);
    if (!run || run.owner !== authUserId) throw new RepoDatabaseError("42501");
    if (run.status !== "running") throw new RepoDatabaseError("22023");
    return run;
  }

  async completeAgentRun(p: Params<"completeAgentRun">): Promise<CompleteAgentRunResult> {
    this.calls.completeAgentRun.push(p);
    const apply = (): CompleteAgentRunResult => {
      const run = this.open(p.runId, p.authUserId);
      run.status = "success";
      run.stats = {
        suggestionsCreated: p.suggestions.length,
        suggestionsDiscarded: 0,
        discardReasons: {},
      };
      return { ok: true, ...run.stats };
    };
    return this.overrides.complete ? this.overrides.complete(p, apply) : apply();
  }

  async failAgentRun(p: Params<"failAgentRun">): Promise<boolean> {
    this.calls.failAgentRun.push(p);
    const apply = (): boolean => {
      const run = this.open(p.runId, p.authUserId);
      run.status = p.status;
      run.errorCode = p.errorCode;
      return true;
    };
    return this.overrides.fail ? this.overrides.fail(p, apply) : apply();
  }

  async getAgentRun(p: Params<"getAgentRun">): Promise<AgentRunRecord | null> {
    this.calls.getAgentRun.push(p);
    const apply = (): AgentRunRecord | null => {
      const run = this.runs.get(p.runId);
      if (!run || run.owner !== p.authUserId) return null;
      if (run.status === "running") return { id: run.id, status: "running" };
      if (run.status === "success") {
        return {
          id: run.id,
          status: "success",
          stats: this.overrides.hideStats ? null : run.stats,
          finishedAt: null,
        };
      }
      return {
        id: run.id,
        status: run.status,
        errorCode: run.errorCode,
        errorMessage: null,
        finishedAt: null,
      };
    };
    return this.overrides.get ? this.overrides.get(p, apply) : apply();
  }
}

export class MockAdminAgentRunRepository implements AdminAgentRunRepository {
  readonly resolved: string[] = [];
  constructor(private readonly adminIds: readonly string[]) {}
  async resolveUnknownAgentRun(
    p: Parameters<AdminAgentRunRepository["resolveUnknownAgentRun"]>[0],
  ): Promise<boolean> {
    if (!this.adminIds.includes(p.adminAuthUserId)) throw new RepoDatabaseError("42501");
    this.resolved.push(p.runId);
    return true;
  }
}
