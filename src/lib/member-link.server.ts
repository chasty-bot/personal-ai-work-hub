// Links a person an admin pre-authorised (by email, on the members page) to the account they
// just signed in with. Runs with the service role because the user has no session yet.
export async function linkMemberAccount(user: { id: string; email?: string | null }): Promise<void> {
  if (!user.email) return;
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { error } = await supabaseAdmin.rpc("link_user_account", {
    _auth_user_id: user.id,
    _email: user.email,
  });
  if (error) console.error("Could not link the account to a member:", error.message);
}
