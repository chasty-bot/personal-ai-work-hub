// Stage E4-4-D-1: static and in-memory evidence about the shut analysis entry. Adds no entry point.
//
// WHAT THIS FILE CAN SHOW
// - M1: which project files a shut request can load, worked out from the import statements
//   themselves (parsed with the TypeScript parser, not searched as text).
// - M2: that calling the shut entry does not load or start the database, repository, runner or
//   AI Gateway modules, with a control that proves the interception would have noticed.
// - M3: that the registered handler reads nothing a caller sends.
//
// WHAT IT CANNOT SHOW (still unverified after this file passes)
// - The real server-function transport, the real sign-in middleware, a real session, a real
//   request, the database, the AI service, or a published build. The server-function builder and
//   the sign-in middleware are stand-ins here.
// - The production bundler's module graph: M1 reads source files and M2 uses the test runner's
//   module loader. Neither is the build that ships.
// - Anything inside node_modules: M1 records package names and does not walk into packages.
import ts from "typescript";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { ANALYSIS_ENTRY_MESSAGES } from "@/lib/ai-agent-analysis-entry";

const spies = vi.hoisted(() => ({
  /** One entry each time a stand-in module's factory runs, which is when the module is loaded. */
  loaded: [] as string[],
  handlers: [] as ((ctx: unknown) => Promise<unknown>)[],
  adminTouched: vi.fn(),
  contextProvider: vi.fn(),
  repository: vi.fn(),
  runner: vi.fn(),
  streamResponse: vi.fn(),
}));

vi.mock("@tanstack/react-start", () => ({
  createServerFn: () => {
    const builder = {
      middleware: () => builder,
      inputValidator: () => builder,
      handler(fn: (ctx: unknown) => Promise<unknown>) {
        spies.handlers.push(fn);
        return fn;
      },
    };
    return builder;
  },
}));
vi.mock("@/integrations/supabase/auth-middleware", () => ({
  requireSupabaseAuth: { name: "requireSupabaseAuth stand-in" },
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
    constructor(...args: unknown[]) {
      spies.contextProvider(...args);
    }
  }
  return { SupabaseAnalysisContextProvider };
});
vi.mock("@/lib/supabase-agent-repo.server", () => {
  spies.loaded.push("repo");
  class SupabaseAgentRunRepository {
    constructor(...args: unknown[]) {
      spies.repository(...args);
    }
  }
  return { SupabaseAgentRunRepository };
});
vi.mock("@/lib/ai-agent-runner.server", () => {
  spies.loaded.push("runner");
  class GatewayAiRunner {
    constructor(...args: unknown[]) {
      spies.runner(...args);
    }
  }
  return { GatewayAiRunner };
});

// ---------------------------------------------------------------------------------------------
// M1 helpers: the import graph of the project's own source files.
// ---------------------------------------------------------------------------------------------

const SOURCES = import.meta.glob("/src/**/*.{ts,tsx}", {
  eager: true,
  query: "?raw",
  import: "default",
}) as Record<string, string>;

const FUNCTIONS = "/src/lib/ai-agent-analysis.functions.ts";
const SERVER = "/src/lib/ai-agent-analysis.server.ts";

interface Edges {
  /** `import … from`, `import "x"`, `export … from`: loaded when the file is loaded. */
  statics: string[];
  /** `import type` / `export type … from`: erased by the compiler. Followed anyway (see below). */
  typeOnly: string[];
  /** `import("x")` with a literal: loaded only when that line runs. */
  dynamic: string[];
  /** `import.meta.glob("x")` with a literal: a loader that runs only when called. */
  globs: string[];
  /** `import(expr)`, `require(…)` or a glob without a literal: a hole this walker cannot see. */
  opaque: number;
}

function edgesOf(path: string): Edges {
  const text = SOURCES[path];
  if (text === undefined) throw new Error(`no source for ${path}`);
  const file = ts.createSourceFile(
    path,
    text,
    ts.ScriptTarget.Latest,
    true,
    path.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  );
  const out: Edges = { statics: [], typeOnly: [], dynamic: [], globs: [], opaque: 0 };
  const visit = (node: ts.Node): void => {
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
      // `import { type A }` is kept as a real import here: the stricter reading.
      const erased = node.importClause?.isTypeOnly === true;
      (erased ? out.typeOnly : out.statics).push(node.moduleSpecifier.text);
    } else if (
      ts.isExportDeclaration(node) &&
      node.moduleSpecifier &&
      ts.isStringLiteral(node.moduleSpecifier)
    ) {
      (node.isTypeOnly ? out.typeOnly : out.statics).push(node.moduleSpecifier.text);
    } else if (ts.isCallExpression(node)) {
      const first = node.arguments[0];
      const callee = node.expression;
      if (callee.kind === ts.SyntaxKind.ImportKeyword) {
        if (first && ts.isStringLiteralLike(first)) out.dynamic.push(first.text);
        else out.opaque += 1;
      } else if (
        ts.isPropertyAccessExpression(callee) &&
        callee.name.text === "glob" &&
        ts.isMetaProperty(callee.expression)
      ) {
        if (first && ts.isStringLiteralLike(first)) out.globs.push(first.text);
        else out.opaque += 1;
      } else if (ts.isIdentifier(callee) && callee.text === "require") {
        out.opaque += 1;
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return out;
}

/** A project file path for a specifier, or null when it names a package. Throws on a dead end. */
function resolve(from: string, specifier: string): string | null {
  let base: string;
  if (specifier.startsWith("@/")) base = `/src/${specifier.slice(2)}`;
  else if (specifier.startsWith("/src/")) base = specifier;
  else if (specifier.startsWith(".")) {
    const parts = from.split("/").slice(0, -1);
    for (const part of specifier.split("/")) {
      if (part === "..") parts.pop();
      else if (part !== ".") parts.push(part);
    }
    base = parts.join("/");
  } else return null;
  const clean = base.replace(/\?.*$/, "");
  for (const candidate of [
    clean,
    `${clean}.ts`,
    `${clean}.tsx`,
    `${clean}/index.ts`,
    `${clean}/index.tsx`,
  ]) {
    if (candidate in SOURCES) return candidate;
  }
  throw new Error(`cannot resolve "${specifier}" from ${from}`);
}

interface Closure {
  files: Set<string>;
  packages: Set<string>;
  /** Literal `import()` targets that were seen and NOT followed, as "file -> target". */
  deferred: string[];
  opaque: string[];
}

/**
 * Everything loaded by loading `start`: static imports (type-only ones included, which only
 * makes the result larger) and `import.meta.glob` loaders. A literal `import()` is followed only
 * in the files named in `runsDynamicImportsOf`; elsewhere it is listed in `deferred`.
 */
function closureOf(start: string, runsDynamicImportsOf: readonly string[]): Closure {
  const result: Closure = { files: new Set(), packages: new Set(), deferred: [], opaque: [] };
  const queue = [start];
  for (let path = queue.pop(); path !== undefined; path = queue.pop()) {
    if (result.files.has(path)) continue;
    result.files.add(path);
    const edges = edgesOf(path);
    if (edges.opaque > 0) result.opaque.push(path);
    const follow = [...edges.statics, ...edges.typeOnly];
    for (const glob of edges.globs) {
      if (glob.includes("*")) result.opaque.push(path);
      else if (glob in SOURCES) follow.push(glob); // a glob for a missing file loads nothing
    }
    if (runsDynamicImportsOf.includes(path)) follow.push(...edges.dynamic);
    else {
      for (const target of edges.dynamic) {
        result.deferred.push(`${path} -> ${resolve(path, target) ?? target}`);
      }
    }
    for (const specifier of follow) {
      const target = resolve(path, specifier);
      if (target === null) result.packages.add(specifier);
      else queue.push(target);
    }
  }
  result.deferred.sort();
  return result;
}

/** The modules that reach the database's service role, the database as the person, or the AI service. */
const FORBIDDEN_FILES = [
  /^\/src\/integrations\/supabase\/client\.server\.ts$/,
  /^\/src\/lib\/supabase-[^/]*\.server\.ts$/,
  /^\/src\/lib\/ai-agent-runner\.server\.ts$/,
  /^\/src\/lib\/ai-agent\.server\.ts$/,
  /^\/src\/lib\/ai-snapshot\.server\.ts$/,
];
const FORBIDDEN_PACKAGE = /^@lovable\.dev\/ai-gateway(\/|$)/;

function forbiddenIn(closure: Closure): string[] {
  return [
    ...[...closure.files].filter((file) => FORBIDDEN_FILES.some((rule) => rule.test(file))),
    ...[...closure.packages].filter((name) => FORBIDDEN_PACKAGE.test(name)),
  ].sort();
}

describe("M1 what a shut request can load (source import graph)", () => {
  it("M1.1 the handler's only late import is the entry's server file", () => {
    const edges = edgesOf(FUNCTIONS);
    expect(edges.dynamic).toEqual(["./ai-agent-analysis.server"]);
    expect(edges.globs).toEqual([]);
    expect(edges.opaque).toBe(0);
  });

  it("M1.2 loading the declaration and running a shut handler loads no database, service-role or AI module", () => {
    // The functions file, the sign-in middleware it imports (with the sign-in files that
    // middleware loads on demand), and the server file the handler always imports.
    const shut = closureOf(FUNCTIONS, [FUNCTIONS]);
    expect(shut.files.has(SERVER)).toBe(true);
    expect(shut.files.has("/src/integrations/supabase/auth-middleware.ts")).toBe(true);
    expect(forbiddenIn(shut)).toEqual([]);
    // No import this walker could not read sits on that path.
    expect(shut.opaque).toEqual([]);
  });

  it("M1.3 the late imports left unfollowed on that path: the four behind the switches and the sign-in hook", () => {
    const shut = closureOf(FUNCTIONS, [FUNCTIONS]);
    expect(shut.deferred).toEqual([
      // Not the analysis entry: the sign-in integration links an account to a member when a
      // session is CREATED, through the service role. It sits in the sign-in middleware's files,
      // so it is listed, not hidden. Whether an ordinary signed-in request can ever run that hook
      // is decided inside the sign-in package and is NOT proven by this test.
      "/src/integrations/auth/auth.server.ts -> /src/lib/member-link.server.ts",
      `${SERVER} -> /src/lib/ai-agent-runner.server.ts`,
      `${SERVER} -> /src/lib/ai-agent-workflow.ts`,
      `${SERVER} -> /src/lib/supabase-agent-context.server.ts`,
      `${SERVER} -> /src/lib/supabase-agent-repo.server.ts`,
    ]);
  });

  it("M1.4 those four sit inside assembleAnalysisParts, after the switch check, and nowhere else", () => {
    const text = SOURCES[SERVER] ?? "";
    const file = ts.createSourceFile(SERVER, text, ts.ScriptTarget.Latest, true);
    const owners: string[] = [];
    const visit = (node: ts.Node, owner: string): void => {
      const here = ts.isFunctionDeclaration(node) && node.name ? node.name.text : owner;
      if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
        owners.push(here);
      }
      ts.forEachChild(node, (child) => visit(child, here));
    };
    visit(file, "<module>");
    expect(owners).toEqual(Array<string>(4).fill("assembleAnalysisParts"));

    // In the only way in, the first statement is the switch check and it returns.
    const entry = file.statements.find(
      (node): node is ts.FunctionDeclaration =>
        ts.isFunctionDeclaration(node) && node.name?.text === "runAnalysisEntry",
    );
    const first = entry?.body?.statements[0];
    expect(first && ts.isIfStatement(first)).toBe(true);
    if (!first || !ts.isIfStatement(first)) return;
    expect(first.expression.getText(file)).toBe(
      "!ANALYSIS_ENTRY_ENABLED || !ANALYSIS_IDENTITY_CHECK_DECIDED",
    );
    expect(ts.isReturnStatement(first.thenStatement)).toBe(true);
    const names = (entry?.body?.statements ?? []).map((node) => node.getText(file));
    const assembleAt = names.findIndex((code) => code.includes("assembleAnalysisParts("));
    expect(assembleAt).toBeGreaterThan(0);
  });

  it("M1.5 control: the same walker does find those modules once the late imports are followed", () => {
    // Without this, an empty result in M1.2 could mean the walker is blind.
    const open = closureOf(FUNCTIONS, [FUNCTIONS, SERVER]);
    expect(forbiddenIn(open)).toEqual(
      expect.arrayContaining([
        "/src/integrations/supabase/client.server.ts",
        "/src/lib/ai-agent-runner.server.ts",
        "/src/lib/ai-snapshot.server.ts",
        "/src/lib/supabase-agent-context.server.ts",
        "/src/lib/supabase-agent-repo.server.ts",
        "@lovable.dev/ai-gateway",
      ]),
    );
  });
});

// ---------------------------------------------------------------------------------------------
// M2 and M3: the registered handler, called in memory.
// ---------------------------------------------------------------------------------------------

const DISABLED = { ok: false, status: "disabled", message: ANALYSIS_ENTRY_MESSAGES.disabled };
const FORGED_FIELDS = [
  "data",
  "userId",
  "authUserId",
  "adminAuthUserId",
  "companyIds",
  "taskIds",
  "model",
  "promptVersion",
  "snapshot",
  "enable",
  "force",
  "headers",
  "request",
  "sendContext",
] as const;

/** An object that records every way it is looked at, and holds a value for every name asked. */
function watched(label: string, reads: string[], inner: (prop: string) => unknown): object {
  const note = (how: string) => reads.push(`${label}:${how}`);
  return new Proxy(
    {},
    {
      get(_target, prop) {
        note(`get ${String(prop)}`);
        return typeof prop === "string" ? inner(prop) : undefined;
      },
      has(_target, prop) {
        note(`has ${String(prop)}`);
        return true;
      },
      ownKeys() {
        note("ownKeys");
        return [];
      },
      getOwnPropertyDescriptor(_target, prop) {
        note(`describe ${String(prop)}`);
        return undefined;
      },
    },
  );
}

async function handler(): Promise<(ctx: unknown) => Promise<unknown>> {
  await import("@/lib/ai-agent-analysis.functions");
  const fn = spies.handlers[0];
  if (!fn) throw new Error("no handler was registered");
  expect(spies.handlers).toHaveLength(1);
  return fn;
}

const fetchSpy = vi.fn(() => Promise.reject(new Error("no request may leave a shut entry")));

describe("M2 and M3 the shut handler, called in memory", () => {
  beforeAll(() => {
    vi.stubGlobal("fetch", fetchSpy);
  });
  afterAll(() => {
    vi.unstubAllGlobals();
  });

  function expectNothingStarted(): void {
    expect(spies.loaded).toEqual([]);
    for (const spy of [
      spies.adminTouched,
      spies.contextProvider,
      spies.repository,
      spies.runner,
      spies.streamResponse,
      fetchSpy,
    ]) {
      expect(spy).not.toHaveBeenCalled();
    }
  }

  it("M2.1 a zero-input call answers `disabled` and loads none of the late modules", async () => {
    const run = await handler();
    // Registering the function has loaded nothing yet.
    expectNothingStarted();

    const client = { rpc: vi.fn(), from: vi.fn(), auth: { getUser: vi.fn() } };
    const result = await run({
      context: { supabase: client, userId: "11111111-1111-4111-8111-111111111111" },
    });

    expect(result).toEqual(DISABLED);
    expect(Object.keys(result as object).sort()).toEqual(["message", "ok", "status"]);
    expectNothingStarted();
    expect(client.rpc).not.toHaveBeenCalled();
    expect(client.from).not.toHaveBeenCalled();
    expect(client.auth.getUser).not.toHaveBeenCalled();
  });

  it("M3.1 the handler reads `context` from what it is given and nothing else", async () => {
    const run = await handler();
    const reads: string[] = [];
    const contextReads: string[] = [];
    const context = watched("context", contextReads, () => "forged");
    const call = watched("call", reads, (prop) => (prop === "context" ? context : "forged"));

    expect(await run(call)).toEqual(DISABLED);
    // `data` and every other forged name were available and were not looked at.
    expect(reads).toEqual(["call:get context"]);
    // A shut entry does not even open the session it was handed.
    expect(contextReads).toEqual([]);
    expectNothingStarted();
  });

  it("M3.2 forged identity, scope, model and switch fields change nothing, wherever they are put", async () => {
    const run = await handler();
    const forged = {
      userId: "22222222-2222-4222-8222-222222222222",
      authUserId: "22222222-2222-4222-8222-222222222222",
      adminAuthUserId: "22222222-2222-4222-8222-222222222222",
      companyIds: ["33333333-3333-4333-8333-333333333333"],
      taskIds: ["T01"],
      model: "another/model",
      promptVersion: "x",
      snapshot: { tasks: [] },
      enable: true,
      force: true,
      ANALYSIS_ENTRY_ENABLED: true,
      ANALYSIS_IDENTITY_CHECK_DECIDED: true,
    };
    const context = { supabase: {}, userId: "11111111-1111-4111-8111-111111111111" };
    const baseline = JSON.stringify(await run({ context }));

    const attempts: unknown[] = [
      { context, data: forged },
      { context, data: undefined },
      { context, data: null },
      { context, data: JSON.stringify(forged) },
      { context, ...forged },
      { context: { ...context, ...forged } },
      { context, sendContext: forged, headers: { authorization: "Bearer forged" } },
    ];
    for (const attempt of attempts) {
      expect(JSON.stringify(await run(attempt))).toBe(baseline);
    }
    expect(JSON.parse(baseline)).toEqual(DISABLED);
    expectNothingStarted();
  });

  it("M3.3 fields that throw when read do not disturb the answer: they are never read", async () => {
    const run = await handler();
    const trap: Record<string, unknown> = {};
    for (const name of FORGED_FIELDS) {
      Object.defineProperty(trap, name, {
        enumerable: true,
        get() {
          throw new Error(`${name} was read`);
        },
      });
    }
    Object.defineProperty(trap, "context", {
      enumerable: true,
      value: { supabase: {}, userId: "11111111-1111-4111-8111-111111111111" },
    });
    // A read would throw, and the handler turns any throw into `unknown`, not `disabled`.
    expect(await run(trap)).toEqual(DISABLED);
    expectNothingStarted();
  });

  it("M2.2 repeated and concurrent calls stay shut and load nothing", async () => {
    const run = await handler();
    const context = { supabase: {}, userId: "11111111-1111-4111-8111-111111111111" };
    const results = await Promise.all(Array.from({ length: 5 }, () => run({ context })));
    for (const result of results) expect(result).toEqual(DISABLED);
    expectNothingStarted();
  });

  // Keep this test last: it deliberately loads the modules the tests above prove were not loaded.
  it("M2.3 control: the interception does notice those modules when something loads them", async () => {
    expectNothingStarted();
    const server = await import("@/lib/ai-agent-analysis.server");
    expect(server.ANALYSIS_ENTRY_ENABLED).toBe(false);
    expect(server.ANALYSIS_IDENTITY_CHECK_DECIDED).toBe(false);

    // The same late imports the entry would make, by the entry's own specifiers.
    const session = Object.freeze({
      authUserId: "11111111-1111-4111-8111-111111111111",
      supabase: {},
    }) as unknown as Parameters<typeof server.assembleAnalysisParts>[0];
    await server.assembleAnalysisParts(session);
    expect([...spies.loaded].sort()).toEqual(["context", "repo", "runner"]);
    expect(spies.contextProvider).toHaveBeenCalledTimes(1);
    expect(spies.repository).toHaveBeenCalledTimes(1);
    expect(spies.runner).toHaveBeenCalledTimes(1);

    // The two modules behind those stand-ins are intercepted as well.
    await import("@/integrations/supabase/client.server");
    await import("@lovable.dev/ai-gateway");
    expect([...spies.loaded].sort()).toEqual([
      "ai-gateway",
      "client.server",
      "context",
      "repo",
      "runner",
    ]);
    // Still no request, no database call and no AI call: only stand-ins were built.
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(spies.adminTouched).not.toHaveBeenCalled();
    expect(spies.streamResponse).not.toHaveBeenCalled();
  });
});
