revoke execute on function public.link_user_account(uuid, text) from public, anon, authenticated;
revoke execute on function public.tasks_before_write() from public, anon, authenticated;
grant execute on function public.link_user_account(uuid, text) to service_role;

revoke all on public.companies, public.positions, public.users, public.user_roles, public.user_companies,
  public.tasks, public.ai_suggestions, public.approvals, public.agent_logs from anon;
revoke insert, update, delete, truncate, references, trigger on public.users, public.user_roles, public.user_companies,
  public.ai_suggestions, public.approvals, public.agent_logs from authenticated;
revoke truncate, references, trigger on public.companies, public.positions, public.tasks from authenticated;

-- Undo the link written by the security check itself.
update public.users set auth_user_id = null where id = '00000000-0000-4000-8000-0000000000b1';