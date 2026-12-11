<!-- LOVABLE:BEGIN -->
> [!IMPORTANT]
> This project is connected to [Lovable](https://lovable.dev). Avoid rewriting
> published git history — force pushing, or rebasing/amending/squashing commits
> that are already pushed — as it rewrites history on Lovable's side and the
> user will likely lose their project history.
>
> Commits you push to the connected branch sync back to Lovable and show up in
> the editor, so keep the branch in a working state.

## What Lovable manages

Rules outside this block are the project's own. Change the pieces below in
Lovable, not by hand. With the [Lovable MCP](https://mcp.lovable.dev)
connected, `send_message` asks Lovable to do it; otherwise ask the user to
use the editor.

- **Database.** Do not add or edit `supabase/migrations/` or `drizzle/`.
  Ask Lovable to change the schema.
- **Generated files.** Do not edit a file whose header says it is automatically
  generated.
- **AI gateway.** Keep model calls on Lovable's gateway, and keep
  `LOVABLE_API_KEY` out of browser code.
- **Connectors.** Lovable provides native connectors. `list_connectors` shows
  which are enabled; `get_connector_setup_url` only returns the dashboard link. When a
  connector is enabled, calls go through the connector gateway and need
  `LOVABLE_API_KEY`. When Lovable does not provide one, users can bring their
  own key and store it in Secrets.
- **Secrets.** Lovable manages them. Do not put secret values in the repo.
<!-- LOVABLE:END -->

## Project rules

- Pages read and write data only through `useAppData()` in `src/lib/store.tsx`; all database calls live in `src/lib/data-access.ts`; why: one data layer, pages stay unaware of the backend.
- Domain types and label maps live in `src/lib/types.ts`; client-side rules (overdue, stats, ranking, validation, permission display) are pure functions in `src/lib/task-rules.ts` and `src/lib/permissions.ts`, tested in `src/test/rules.test.ts`; why: one place to change a rule.
- Access control is enforced in the database: every table has RLS combining position permission (`has_permission`) with company membership (`user_company_ids`); UI `can()` checks only shape the screen; why: front-end parameters must never widen access.
- `positions` rows are written only by admins (RLS `has_role(..., 'admin')`), not by `member_manage`; why: a position's permission list widens access for everyone holding it.
- `users`, `user_roles`, `user_companies`, `ai_suggestions`, `approvals` and `agent_logs` have no direct write grants; they change only through SECURITY DEFINER functions (`save_member`, `delete_member`, `decide_suggestion`) that re-check the caller; why: prevents self-promotion and double execution.
- Approving or rejecting an AI suggestion goes only through `decide_suggestion`, which locks the row, requires `pending`, re-reads the task and writes approval + log in one transaction; why: a suggestion must never run twice.
- Sign-in is Lovable Auth only (never `supabase.auth`); `public.users.auth_user_id` holds the auth id and is linked by email at sign-in in `src/lib/member-link.server.ts` via the service-role-only `link_user_account`; why: admins pre-authorise people by email before they have an account.
- All app pages live under `src/routes/_authenticated/` (guard in its `route.tsx`, which also mounts the data provider and shell); `/auth` is the only public page; why: the system is internal.
- Write functions in `useAppData()` return a promise that resolves false (after showing an error toast) on failure; callers show the success toast only on true; why: consistent loading, success and error feedback.
- "Today" is set after mount from the viewer's local date; why: SSR cannot know the viewer's timezone.
- Outbound automation goes through `src/lib/integrations/n8n.ts` (currently a no-op); why: single hook point for the future n8n webhook.
- The app shell (sidebar, header) is `src/components/app-shell.tsx`; new pages need an entry in its nav arrays.
- Workload totals include every task status and every visible member, including zero assignments; open-work warnings exclude done and paused tasks and average across visible members, never unassigned work; why: assignment totals must reconcile with the task list without widening data access.
- AI calls go only through `src/lib/ai-agent.server.ts` using `@lovable.dev/ai-gateway`, reached by server functions in `src/lib/ai-agent.functions.ts` that take no access-deciding input and first check the caller's own `has_permission('ai_analyze')` plus company membership; client-safe result types, stream reader and failure messages live in `src/lib/ai-connection.ts`; why: one billed entry point, authorised in the database, never on page load.
- AI failures are returned as typed results, never retried automatically; why: a failed call may already be charged.
- After changing AI models run `bunx ai-gateway generate --model <id>` (output in `src/generated/ai-gateway`, not hand-edited); why: model contracts are type-checked.
- Data for AI analysis is built only by `buildSnapshot` in `src/lib/ai-snapshot.ts` (pure, tested in `src/test/ai-snapshot.test.ts`), fed by `src/lib/ai-snapshot.server.ts` with rows read as the caller (RLS); codes are shuffled per run and the code-to-id key is made on the server, never taken from the browser; why: one audited path decides what leaves the system.
- Free text reaches AI only through `checkNote` (reject unless every part is recognised); task titles, names and emails are never in the snapshot; `completedOn` stays null until the database records a real completion time; why: length limits are not a safety check and `updated_at` is not a completion date.
- `agent_runs`: no grants for `anon`/`authenticated`, SELECT only for `service_role`; rows change only through SECURITY DEFINER procedures that re-check the actor's active state, permission and company scope; a finished run's status never changes (`agent_runs_guard_update`); why: no forged or reopened runs.
- `agent_run_companies` and `agent_run_keys`: RLS on, no policies, no grants for `anon`/`authenticated`; `service_role` has SELECT on the first only; the second is used only inside SECURITY DEFINER procedures and holds task codes only (`^T[0-9]{2,4}$`, as `assignCodes` in `src/lib/ai-snapshot.ts`); why: the code-to-task key never leaves the database.
- `sandbox_exec` has SELECT but no INSERT on agent tables, `ai_suggestions`, `agent_logs`, `tasks`; for each new agent table revoke it (data-change tool, never a migration) and verify a real denied INSERT; app code never uses `SUPABASE_DB_URL`; why: only procedures write agent data.
