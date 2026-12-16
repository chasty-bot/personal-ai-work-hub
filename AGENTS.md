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
- Domain types and label maps live in `src/lib/types.ts`; client-side rules (overdue, stats, ranking, validation, permission display) are pure functions in `src/lib/task-rules.ts` and `src/lib/permissions.ts`, tested in `src/test/rules.test.ts` and `src/test/phase1-rules.test.ts`; why: one place to change a rule.
- Access control is enforced in the database: every table has RLS combining position permission (`has_permission`) with company membership (`user_company_ids`); UI `can()` checks only shape the screen; why: front-end parameters must never widen access.
- `positions` rows are written only by admins (RLS `has_role(..., 'admin')`), not by `member_manage`; why: a position's permission list widens access for everyone holding it.
- `users`, `user_roles`, `user_companies`, `ai_suggestions`, `approvals` and `agent_logs` have no direct write grants; they change only through SECURITY DEFINER functions (`save_member`, `delete_member`, `decide_suggestion`) that re-check the caller; why: prevents self-promotion and double execution.
- Approving or rejecting an AI suggestion goes only through `decide_suggestion`, which locks the row, requires `pending`, re-reads the task and writes approval + log in one transaction; why: a suggestion must never run twice.
- Sign-in is Lovable Auth only (never `supabase.auth`); `public.users.auth_user_id` holds the auth id and is linked by email at sign-in in `src/lib/member-link.server.ts` via the service-role-only `link_user_account`; why: admins pre-authorise people by email before they have an account.
- Review findings A-01 to A-06 (status, limits, unblock conditions) are tracked in `docs/testing/independent-review-A01-A06.md`; A-01 and A-05 stay blocked until an isolated backend exists; why: static tests must not be read as live verification.
- All app pages live under `src/routes/_authenticated/` (guard in its `route.tsx`, which also mounts the data provider and shell); `/auth` is the only public page; why: the system is internal.
- Write functions in `useAppData()` return a promise that resolves false (after showing an error toast) on failure; callers show the success toast only on true; why: consistent loading, success and error feedback.
- "Today" and every date rule use Asia/Taipei via `src/lib/taipei-date.ts` (fixed offset, never the device zone); `watchTaipeiToday` keeps it current; general rules never import the AI date helper; why: one business time zone, and SSR cannot know the date.
- `AI_FEATURES_ENABLED` (`src/lib/ai-features.ts`, no AI import) is the one switch: first statement of every AI server-function handler, AI pages redirected in the signed-in guard, store AI actions stop, ordinary pages read no AI table; AI code and tables stay; why: phase one is administration only; it does not replace database-side revocation.
- Overview totals: only `useTaskStats` (`scanAllRows`: keyset by id, ended by an empty page, checked against an exact count, cancellable, no row cap), complete or not shown; entering or switching organisation shows loading first, a same-screen re-read keeps the last numbers marked refreshing; lists are paged by `useTaskPage` (50, max 100); why: no partial or stale numbers.
- Organisations: admin-only add, rename, on/off, no delete in the app; a deactivated one takes no new task, no task moved in, no newly added person, while past tasks and existing people stay editable (`validateTaskCompany`, `companiesForMember`); screen rules until database guards exist; why: delete cascades, history must stay workable.
- `/permissions` is admin-only (no nav entry, redirect, other positions' permission lists fetched only for admins); `AI_PERMISSION_KEYS` are read-only while AI is off and never dropped on save; why: permission lists are sensitive and AI grants must survive.
- Only ids in `DEMO_RECORD_IDS` (equal to the 0000 set-up script) get the 示範資料 label; unmarked means origin unknown; rows are never deleted or rewritten; why: an id proves origin only.
- Outbound automation goes through `src/lib/integrations/n8n.ts` (currently a no-op); why: single hook point for the future n8n webhook.
- The app shell (sidebar, header) is `src/components/app-shell.tsx`; new pages need an entry in its nav arrays.
- Workload totals include every task status and every visible member, including zero assignments; open-work warnings exclude done and paused tasks and average across visible members, never unassigned work; why: assignment totals must reconcile with the task list without widening data access.
- `agent_runs`, `agent_run_companies`: SELECT only for `authenticated` (policy `can_view_agent_run`: admin, or runner or `log_view` holder with every covered company; never a run without companies) and `service_role`; `agent_run_keys`: no grants or policies, task codes only (`^T[0-9]{2,4}$`); why: run history never crosses companies and the task key never leaves the database.
- Agent data is written only by `start_agent_run`, `complete_agent_run`, `fail_agent_run`, `resolve_unknown_agent_run` (SECURITY DEFINER, `search_path = ''`, EXECUTE for `service_role` only); each maps the session-verified `_auth_user_id` to `users.id` and re-checks active state, permission and company scope; a finished run's status never changes; why: no forged, reopened or cross-company runs.
- `start_agent_run` returns blocking states as `{ok:false}` and never raises after marking a stale run unknown; `complete_agent_run` raises on malformed AI output and only skips, with a counted reason, suggestions whose task state changed; why: the unknown mark must commit and no partial suggestions remain.
- AI and analysis-data rules for code in `src/lib` are in `src/lib/AGENTS.md`.
- `sandbox_exec` has SELECT but no INSERT on any `public` table; for each new table revoke it (data-change tool, never a migration) and verify a real denied INSERT; app code never uses `SUPABASE_DB_URL`; why: only procedures write agent data.
