// Stage E4-4-A: the one place server code turns the context of `requireSupabaseAuth` into the
// identity the agent code works with. Server only; adds no entry point.
// The sign-in session is verified by that middleware (the Lovable Auth session of the request), which
// builds `context.supabase` and `context.userId` from the same request. This file verifies nothing
// again: it refuses a context that is incomplete and keeps the two values together, so later code
// cannot pair the person of one request with the database access of another.
// No database read, no procedure call, no role or permission check, no second client, no logging.
import type { SupabaseClient } from "@supabase/supabase-js";

import type { Database } from "@/integrations/supabase/types";
import { InvalidSessionError, UnauthorizedError } from "./ai-agent-context";

/** The part of the `requireSupabaseAuth` handler context this file reads. Nothing else is used. */
export interface VerifiedRequestContext {
  supabase: SupabaseClient<Database>;
  userId: string;
}

/** Frozen: the person and their own database access, from one verified request. */
export interface TrustedAgentSession {
  /** The id of the verified sign-in session (`users.auth_user_id`). */
  readonly authUserId: string;
  /** The same client the middleware made for that session; row-level security applies. */
  readonly supabase: SupabaseClient<Database>;
}

// Any version of id. No `g` or `y` flag: the pattern keeps no position between tests.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isObject(value: unknown): value is object {
  return (typeof value === "object" || typeof value === "function") && value !== null;
}

/**
 * Takes the handler context of a server function that uses `requireSupabaseAuth`, and nothing
 * else: there is no parameter for a user id, a client, companies or an administrator id.
 * Throws `UnauthorizedError` when there is no signed-in person and `InvalidSessionError` when the
 * context cannot be used. Both carry fixed wording only.
 */
export function resolveAgentSession(context: VerifiedRequestContext): TrustedAgentSession {
  const source: unknown = context;
  if (!isObject(source)) throw new UnauthorizedError();
  const userId: unknown = (source as { userId?: unknown }).userId;
  const supabase: unknown = (source as { supabase?: unknown }).supabase;

  if (userId === null || userId === undefined || userId === "") throw new UnauthorizedError();
  if (typeof userId !== "string" || !UUID.test(userId)) throw new InvalidSessionError();
  if (!isObject(supabase)) throw new InvalidSessionError();

  return Object.freeze({
    authUserId: userId,
    supabase: supabase as SupabaseClient<Database>,
  });
}
