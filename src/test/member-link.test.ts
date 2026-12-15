// A-02. The database call is replaced by an in-memory stand-in: nothing is sent, no account is
// linked. These tests prove what the sign-in link step reports and that it never throws. They do
// NOT prove what `link_user_account` does in a real database.
import { describe, expect, it, vi } from "vitest";

import {
  linkMemberAccount,
  memberLinkErrorClass,
  type MemberLinkEvent,
} from "@/lib/member-link.server";
import authServerSource from "@/integrations/auth/auth.server.ts?raw";
import memberLinkSource from "@/lib/member-link.server.ts?raw";

const USER_ID = "11111111-1111-4111-8111-111111111111";
const EMAIL = "Private.Person@example.com";
const SENSITIVE = `relation failed for ${EMAIL} token sk-secret-do-not-print`;

function setup(rpc: (args: unknown) => Promise<{ error: { code?: string | null } | null }>) {
  const events: MemberLinkEvent[] = [];
  const call = vi.fn(rpc);
  return { events, call, deps: { rpc: call, report: (e: MemberLinkEvent) => void events.push(e) } };
}

describe("member link at sign-in", () => {
  it("sends nothing when the account has no email", async () => {
    for (const user of [
      { id: USER_ID },
      { id: USER_ID, email: null },
      { id: USER_ID, email: "" },
    ]) {
      const { events, call, deps } = setup(async () => ({ error: null }));
      await expect(linkMemberAccount(user, deps)).resolves.toBe("no_email");
      expect(call).not.toHaveBeenCalled();
      expect(events).toEqual([{ event: "member_link", outcome: "no_email" }]);
    }
  });

  it("calls the procedure once with the account id and the email as given", async () => {
    const { events, call, deps } = setup(async () => ({ error: null }));
    const outcome = await linkMemberAccount({ id: USER_ID, email: EMAIL }, deps);
    expect(call).toHaveBeenCalledTimes(1);
    expect(call).toHaveBeenCalledWith({ _auth_user_id: USER_ID, _email: EMAIL });
    // No error is not a confirmed link: the procedure returns nothing.
    expect(outcome).toBe("completed_result_unknown");
    expect(events).toEqual([{ event: "member_link", outcome: "completed_result_unknown" }]);
  });

  it("reports a database error with its code only, and does not throw or call again", async () => {
    const { events, call, deps } = setup(async () => ({
      error: { code: "42501", message: SENSITIVE, details: SENSITIVE } as { code: string },
    }));
    await expect(linkMemberAccount({ id: USER_ID, email: EMAIL }, deps)).resolves.toBe(
      "rpc_failed",
    );
    expect(call).toHaveBeenCalledTimes(1);
    expect(events).toEqual([{ event: "member_link", outcome: "rpc_failed", errorClass: "42501" }]);
  });

  it("passes on only a code of a known shape", () => {
    expect(memberLinkErrorClass("42501")).toBe("42501");
    expect(memberLinkErrorClass("PGRST202")).toBe("PGRST202");
    for (const code of [undefined, null, "", 42501, SENSITIVE, "42501 x", "pgrst202", EMAIL]) {
      expect(memberLinkErrorClass(code)).toBe("other");
    }
  });

  it("reports a call that threw without its text, and does not throw", async () => {
    const { events, deps } = setup(async () => {
      throw new Error(SENSITIVE);
    });
    await expect(linkMemberAccount({ id: USER_ID, email: EMAIL }, deps)).resolves.toBe(
      "call_threw",
    );
    expect(events).toEqual([{ event: "member_link", outcome: "call_threw" }]);
  });

  it("does not break sign-in when reporting itself fails", async () => {
    const deps = {
      rpc: async () => ({ error: null }),
      report: () => {
        throw new Error("log sink down");
      },
    };
    await expect(linkMemberAccount({ id: USER_ID, email: EMAIL }, deps)).resolves.toBe(
      "completed_result_unknown",
    );
  });

  it("never puts the email, the account id or error text into an event", async () => {
    const runs = [
      setup(async () => ({ error: null })),
      setup(async () => ({ error: { code: SENSITIVE } })),
      setup(async () => {
        throw new Error(SENSITIVE);
      }),
    ];
    for (const run of runs) {
      await linkMemberAccount({ id: USER_ID, email: EMAIL }, run.deps);
      const text = JSON.stringify(run.events);
      for (const secret of [EMAIL, EMAIL.toLowerCase(), USER_ID, "sk-secret", "relation failed"]) {
        expect(text).not.toContain(secret);
      }
    }
  });

  it("writes one JSON line to the console by default: error for failures, info otherwise", async () => {
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      await linkMemberAccount({ id: USER_ID, email: null });
      expect(info.mock.calls).toEqual([['{"event":"member_link","outcome":"no_email"}']]);
      expect(error).not.toHaveBeenCalled();
    } finally {
      info.mockRestore();
      error.mockRestore();
    }
  });

  it("keeps the call, the matching rule and the sign-in hook as they were", () => {
    // One procedure, the same two arguments, no other database access, no error text logged.
    expect(memberLinkSource.match(/supabaseAdmin\.\w+\(/g)).toEqual(["supabaseAdmin.rpc("]);
    expect(memberLinkSource).toContain('supabaseAdmin.rpc("link_user_account", args)');
    expect(memberLinkSource).not.toMatch(/\.from\(|\.message\b|\.details\b|\.hint\b|\.stack\b/);
    expect(memberLinkSource).not.toMatch(/console\.\w+\([^)]*(user|email|error)\b/);
    // The hook still swallows every failure, and no longer logs the error object.
    expect(authServerSource).toContain("await linkMemberAccount(user);");
    expect(authServerSource).toMatch(
      /\} catch \{\s*\/\/[^\n]*\n\s*console\.error\(JSON\.stringify\(/,
    );
    expect(authServerSource).not.toMatch(/console\.\w+\([^)]*\berror\)/);
    expect(authServerSource).not.toMatch(/\bthrow\b/);
  });
});
