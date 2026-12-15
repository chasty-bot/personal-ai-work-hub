// Stage E4-4-A. Everything here uses in-memory stand-ins. It proves what `resolveAgentSession`
// accepts, refuses and returns. It does NOT prove the sign-in middleware, a real session, that the
// database sees the same person as `userId`, roles or permissions: nothing here reaches a server.
import { describe, expect, it, vi } from "vitest";

import { InvalidSessionError, UnauthorizedError } from "@/lib/ai-agent-context";
import { resolveAgentSession, type VerifiedRequestContext } from "@/lib/agent-session.server";
import helperSource from "@/lib/agent-session.server.ts?raw";

const USER = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
/** A valid id that is not version 4: any version is accepted. */
const USER_V1 = "c232ab00-9414-11ec-b3c8-9e6bdeced846";
const SENSITIVE = "eyJhbGciOi.secret-token.sig 林雅婷 a.lin@example.com";

/** A stand-in client whose every call is recorded: the helper must make none. */
function fakeClient() {
  const getUser = vi.fn();
  const getSession = vi.fn();
  const getClaims = vi.fn();
  const rpc = vi.fn();
  const from = vi.fn();
  const client = { auth: { getUser, getSession, getClaims }, rpc, from };
  return { client, calls: [getUser, getSession, getClaims, rpc, from] };
}

/** Lets a test pass a context the type would refuse. */
const unchecked = (value: unknown) => value as VerifiedRequestContext;

function caught(run: () => unknown): unknown {
  try {
    run();
  } catch (error) {
    return error;
  }
  throw new Error("expected a refusal");
}

describe("resolveAgentSession: a verified context", () => {
  it("S01 returns the session's id and the very same client", () => {
    const { client, calls } = fakeClient();
    const session = resolveAgentSession(unchecked({ supabase: client, userId: USER }));
    expect(session.authUserId).toBe(USER);
    expect(session.supabase).toBe(client);
    for (const call of calls) expect(call).not.toHaveBeenCalled();
  });

  it("S02 accepts any version of id and keeps its exact text", () => {
    const { client } = fakeClient();
    for (const id of [USER_V1, USER.toUpperCase()]) {
      expect(resolveAgentSession(unchecked({ supabase: client, userId: id })).authUserId).toBe(id);
    }
  });

  it("S03 returns only the two values, frozen, with nothing else from the context", () => {
    const { client } = fakeClient();
    const session = resolveAgentSession(
      unchecked({
        supabase: client,
        userId: USER,
        claims: { sub: USER, email: "a.lin@example.com" },
        accessToken: SENSITIVE,
        refreshToken: SENSITIVE,
      }),
    );
    expect(Object.keys(session).sort()).toEqual(["authUserId", "supabase"]);
    expect(Object.isFrozen(session)).toBe(true);
    expect(() => {
      (session as { authUserId: string }).authUserId = OTHER;
    }).toThrow(TypeError);
    expect(session.authUserId).toBe(USER);
    expect(JSON.stringify({ id: session.authUserId })).not.toContain("example.com");
  });
});

describe("resolveAgentSession: contexts that are refused", () => {
  it("S04 refuses a missing or empty user id as not signed in, touching nothing", () => {
    for (const userId of [undefined, null, ""]) {
      const { client, calls } = fakeClient();
      const error = caught(() => resolveAgentSession(unchecked({ supabase: client, userId })));
      expect(error).toBeInstanceOf(UnauthorizedError);
      for (const call of calls) expect(call).not.toHaveBeenCalled();
    }
    const { client } = fakeClient();
    expect(caught(() => resolveAgentSession(unchecked({ supabase: client })))).toBeInstanceOf(
      UnauthorizedError,
    );
  });

  it("S05 refuses a user id that is not an id", () => {
    const { client, calls } = fakeClient();
    for (const userId of [
      "not-an-id",
      ` ${USER}`,
      `${USER}\n`,
      `${USER}x`,
      USER.replace(/-/g, ""),
      `${USER},${OTHER}`,
      123,
      true,
      { id: USER },
      [USER],
    ]) {
      const error = caught(() => resolveAgentSession(unchecked({ supabase: client, userId })));
      expect(error).toBeInstanceOf(InvalidSessionError);
    }
    for (const call of calls) expect(call).not.toHaveBeenCalled();
  });

  it("S06 refuses a context without its database client", () => {
    for (const supabase of [undefined, null, "", "client", 0, true]) {
      const error = caught(() => resolveAgentSession(unchecked({ supabase, userId: USER })));
      expect(error).toBeInstanceOf(InvalidSessionError);
    }
    expect(caught(() => resolveAgentSession(unchecked({ userId: USER })))).toBeInstanceOf(
      InvalidSessionError,
    );
  });

  it("S07 refuses when there is no context at all", () => {
    for (const context of [undefined, null, "", USER, 0]) {
      expect(caught(() => resolveAgentSession(unchecked(context)))).toBeInstanceOf(
        UnauthorizedError,
      );
    }
  });

  it("S08 refusals carry fixed wording and nothing from the context", () => {
    const errors = [
      caught(() => resolveAgentSession(unchecked({ supabase: SENSITIVE, userId: USER }))),
      caught(() => resolveAgentSession(unchecked({ supabase: {}, userId: SENSITIVE }))),
      caught(() => resolveAgentSession(unchecked({ supabase: {}, userId: "", token: SENSITIVE }))),
    ] as Error[];
    expect(errors.map((e) => e.message)).toEqual([
      new InvalidSessionError().message,
      new InvalidSessionError().message,
      new UnauthorizedError().message,
    ]);
    for (const error of errors) {
      expect(error.cause).toBeUndefined();
      expect(Object.keys(error)).toEqual(["name"]);
      expect(`${error.message} ${error.stack ?? ""}`).not.toMatch(
        /secret-token|example\.com|林雅婷/,
      );
    }
  });
});

describe("resolveAgentSession: no way around the verified context", () => {
  it("S09 takes one argument and ignores identity values a caller adds beside it", () => {
    const { client } = fakeClient();
    const other = fakeClient().client;
    expect(resolveAgentSession.length).toBe(1);
    const context = unchecked({
      supabase: client,
      userId: USER,
      authUserId: OTHER,
      adminAuthUserId: OTHER,
      companyIds: [OTHER],
      client: other,
      claims: { sub: OTHER },
    });
    const withExtra = resolveAgentSession as unknown as (...args: unknown[]) => unknown;
    for (const session of [
      resolveAgentSession(context),
      withExtra(context, OTHER, other, { userId: OTHER, supabase: other }),
    ] as { authUserId: string; supabase: unknown }[]) {
      expect(session.authUserId).toBe(USER);
      expect(session.supabase).toBe(client);
    }
  });

  it("S10 is server only: no sign-in call, client, request, procedure, AI, log or entry point", () => {
    expect(helperSource).not.toMatch(/\.auth\b|getUser|getClaims|getSession\(|accessToken/);
    expect(helperSource).not.toMatch(/createClient|client\.server|supabaseAdmin|service_role/i);
    expect(helperSource).not.toMatch(/\.rpc\(|\.from\(|has_role|has_permission|user_company_ids/);
    expect(helperSource).not.toMatch(
      /createServerFn|createFileRoute|createMiddleware|getRequest|inputValidator|fetch\(/,
    );
    expect(helperSource).not.toMatch(/ai-gateway|console\.|process\.env|import\(|\bcause\b/);
    expect([...helperSource.matchAll(/from "([^"]+)"/g)].map((m) => m[1]).sort()).toEqual([
      "./ai-agent-context",
      "@/integrations/supabase/types",
      "@supabase/supabase-js",
    ]);
    // Both package imports are types only, so nothing but the two error classes is loaded.
    expect(helperSource.match(/^import type /gm)).toHaveLength(2);
    const patterns = [...helperSource.matchAll(/=\s*\/\^.*\$\/([a-z]*);/g)].map((m) => m[1]);
    expect(patterns).toEqual(["i"]);
    expect(helperSource.match(/^export (function|const|class) /gm)).toEqual(["export function "]);
  });
});
