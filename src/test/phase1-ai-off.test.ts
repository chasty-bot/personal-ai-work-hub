// Phase one (plan V3.4, P2-a): one switch turns off every AI screen and AI server function.
// These are in-memory and source checks. They do not show what the database allows: a signed-in
// person can still call `decide_suggestion` and read the AI tables directly until the database
// itself is changed, which needs the separate test backend.
import { beforeEach, describe, expect, it, vi } from "vitest";

import shellSource from "@/components/app-shell.tsx?raw";
import analysisFunctionsSource from "@/lib/ai-agent-analysis.functions.ts?raw";
import functionsSource from "@/lib/ai-agent.functions.ts?raw";
import featuresSource from "@/lib/ai-features.ts?raw";
import dataAccessSource from "@/lib/data-access.ts?raw";
import storeSource from "@/lib/store.tsx?raw";
import guardSource from "@/routes/_authenticated/route.tsx?raw";
import overviewSource from "@/routes/_authenticated/index.tsx?raw";

const spies = vi.hoisted(() => ({
  handlers: [] as Array<(call: unknown) => Promise<unknown>>,
  loaded: [] as string[],
  mayRunAnalysis: vi.fn(),
  runConnectionTest: vi.fn(),
  loadAnalysisData: vi.fn(),
}));

vi.mock("@tanstack/react-start", () => ({
  createServerFn: () => {
    const chain = {
      middleware: () => chain,
      inputValidator: () => chain,
      handler: (fn: (call: unknown) => Promise<unknown>) => {
        spies.handlers.push(fn);
        return fn;
      },
    };
    return chain;
  },
}));
vi.mock("@/integrations/supabase/auth-middleware", () => ({ requireSupabaseAuth: {} }));
vi.mock("@/lib/ai-agent.server", () => {
  spies.loaded.push("ai-agent.server");
  return { mayRunAnalysis: spies.mayRunAnalysis, runConnectionTest: spies.runConnectionTest };
});
vi.mock("@/lib/ai-snapshot.server", () => {
  spies.loaded.push("ai-snapshot.server");
  return { loadAnalysisData: spies.loadAnalysisData };
});

beforeEach(() => vi.clearAllMocks());

describe("V1-4 the two AI server functions refuse before anything else", () => {
  it("answers `not open` with no permission check, no data read, no AI call and no AI module loaded", async () => {
    await import("@/lib/ai-agent.functions");
    expect(spies.handlers).toHaveLength(2);
    const client = { rpc: vi.fn(), from: vi.fn() };

    const [connection, preview] = await Promise.all(
      spies.handlers.map((handler) =>
        handler({ context: { supabase: client, userId: "someone" } }),
      ),
    );

    expect(connection).toEqual({
      ok: false,
      code: "not_allowed",
      message: "第一階段 AI 功能停用",
      mayHaveBeenCharged: false,
      requestId: null,
      runId: null,
    });
    expect(preview).toEqual({ ok: false, message: "第一階段 AI 功能停用" });
    expect(client.rpc).not.toHaveBeenCalled();
    expect(client.from).not.toHaveBeenCalled();
    expect(spies.mayRunAnalysis).not.toHaveBeenCalled();
    expect(spies.runConnectionTest).not.toHaveBeenCalled();
    expect(spies.loadAnalysisData).not.toHaveBeenCalled();
    expect(spies.loaded).toEqual([]);
  });

  it("has the switch check as the first statement of all three handlers", () => {
    const first = /\.handler\(async \([^)]*\)[^{]*\{\s*if \(!AI_FEATURES_ENABLED\)/g;
    expect(functionsSource.match(first)).toHaveLength(2);
    expect(functionsSource.match(/\.handler\(/g)).toHaveLength(2);
    expect(analysisFunctionsSource.match(first)).toHaveLength(1);
    expect(analysisFunctionsSource.match(/\.handler\(/g)).toHaveLength(1);
  });

  it("keeps the switch a constant that nothing at run time decides, in a file with no AI import", () => {
    expect(featuresSource).toMatch(/export const AI_FEATURES_ENABLED = false as boolean;/);
    expect(featuresSource).not.toMatch(
      /process\.env|import\.meta\.env|localStorage|ai-gateway|\.server/,
    );
    expect([...featuresSource.matchAll(/from "([^"]+)"/g)].map((m) => m[1])).toEqual(["./types"]);
  });
});

describe("V1-1 to V1-3 the screens (source checks)", () => {
  it("has no AI entry in the sidebar and offers the five administration pages", () => {
    for (const path of ["/assistant", "/approvals", "/logs"])
      expect(shellSource).not.toContain(`"${path}"`);
    expect(shellSource).not.toMatch(/AI 協作|AI 助理|AI 核准中心|suggestions/);
    for (const title of ["工作總覽", "任務管理", "公司／診所管理", "人員管理", "權限管理"]) {
      expect(shellSource).toContain(`title: "${title}"`);
    }
    // The permissions entry is the only one limited to admins.
    expect(shellSource.match(/adminOnly: true/g)).toHaveLength(1);
    expect(shellSource).toMatch(
      /title: "權限管理", url: "\/permissions", icon: ShieldCheck, adminOnly: true/,
    );
  });

  it("sends the AI pages back to the overview in the signed-in guard", () => {
    expect(guardSource).toContain(
      'if (!AI_FEATURES_ENABLED && isAiPagePath(location.pathname)) throw redirect({ to: "/" });',
    );
  });

  it("has no AI card on the overview", () => {
    expect(overviewSource).not.toMatch(/approvals|suggestions|AI/);
  });

  it("reads no AI table for the ordinary pages", () => {
    const tables = [...dataAccessSource.matchAll(/\.from\("([a-z_]+)"\)/g)].map((m) => m[1]);
    expect([...new Set(tables)].sort()).toEqual([
      "companies",
      "positions",
      "tasks",
      "user_companies",
      "user_roles",
      "users",
    ]);
  });

  it("stops the store's AI actions before they reach a server function or the database", () => {
    const guarded =
      /(decideSuggestion|testAiConnection|previewAiSnapshot): async \([^)]*\) => \{\s*if \(!AI_FEATURES_ENABLED\) \{/g;
    expect([...storeSource.matchAll(guarded)].map((m) => m[1])).toEqual([
      "decideSuggestion",
      "testAiConnection",
      "previewAiSnapshot",
    ]);
  });
});

describe("the task list never loads a fixed batch of rows any more (source checks)", () => {
  it("has no fixed row limit in the data layer", () => {
    expect(dataAccessSource).not.toMatch(/\.limit\(\s*\d/);
  });

  it("offers no way to delete an organisation", () => {
    expect(dataAccessSource).not.toMatch(/from\("companies"\)\s*\.delete\(/);
    expect(storeSource).not.toMatch(/deleteCompany/);
  });
});
