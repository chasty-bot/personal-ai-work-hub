// Links a person an admin pre-authorised (by email, on the members page) to the account they
// just signed in with. Runs with the service role because the user has no session yet.
// Optional provisioning: it never throws and never blocks sign-in. Each run reports one
// structured event that holds an outcome and, for a failure, a short error class. It never
// holds the email, the account id, a token or the text of an error.

/**
 * - `no_email`: the account has no email, so nothing was sent.
 * - `completed_result_unknown`: the procedure returned without an error. `link_user_account`
 *   returns nothing, so this does NOT say whether a member was linked now, was linked before, or
 *   no member matched. It is never reported as a success.
 * - `rpc_failed`: the database answered with an error. The account is not known to be linked.
 * - `call_threw`: the call could not be made or broke off. Whether it ran is not known.
 */
export type MemberLinkOutcome =
  "no_email" | "completed_result_unknown" | "rpc_failed" | "call_threw";

export type MemberLinkEvent = {
  event: "member_link";
  outcome: MemberLinkOutcome;
  /** A SQLSTATE or an API error code when it has that shape, otherwise "other". Failures only. */
  errorClass?: string;
};

type LinkRpc = (args: {
  _auth_user_id: string;
  _email: string;
}) => PromiseLike<{ error: { code?: string | null } | null }>;

export type MemberLinkDeps = {
  rpc: LinkRpc;
  report: (event: MemberLinkEvent) => void;
};

const ERROR_CLASS = /^(?:[0-9A-Z]{5}|PGRST[0-9]{3})$/;

/** Only a code of a known shape is passed on; anything else could carry text. */
export function memberLinkErrorClass(code: unknown): string {
  return typeof code === "string" && ERROR_CLASS.test(code) ? code : "other";
}

function reportToConsole(event: MemberLinkEvent): void {
  const line = JSON.stringify(event);
  if (event.outcome === "rpc_failed" || event.outcome === "call_threw") console.error(line);
  else console.info(line);
}

const defaultDeps: MemberLinkDeps = {
  rpc: async (args) => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    return supabaseAdmin.rpc("link_user_account", args);
  },
  report: reportToConsole,
};

export async function linkMemberAccount(
  user: { id: string; email?: string | null },
  deps: MemberLinkDeps = defaultDeps,
): Promise<MemberLinkOutcome> {
  let event: MemberLinkEvent;
  if (!user.email) {
    event = { event: "member_link", outcome: "no_email" };
  } else {
    try {
      const { error } = await deps.rpc({ _auth_user_id: user.id, _email: user.email });
      event = error
        ? {
            event: "member_link",
            outcome: "rpc_failed",
            errorClass: memberLinkErrorClass(error.code),
          }
        : { event: "member_link", outcome: "completed_result_unknown" };
    } catch {
      event = { event: "member_link", outcome: "call_threw" };
    }
  }
  try {
    deps.report(event);
  } catch {
    // Reporting must not break sign-in either.
  }
  return event.outcome;
}
