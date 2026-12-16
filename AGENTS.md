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
- "Today" and every date rule use Asia/Taipei through `src/lib/taipei-date.ts` (fixed offset, never the device's time zone); `watchTaipeiToday` sets it after mount and keeps it current (at Taiwan's midnight, on a short interval, on return to the foreground); general rules never import the AI modules' date helper; why: one business time zone on every device, and SSR cannot know the date.
- `AI_FEATURES_ENABLED` in `src/lib/ai-features.ts` (imports no AI module) is the one switch for AI screens and AI server functions: each AI server-function handler checks it as its first statement, the signed-in guard redirects the AI pages, the store's AI actions stop on it, and ordinary pages read no AI table; AI code, tables and procedures stay; why: phase one is administration only, and the switch does not replace database-side revocation (`decide_suggestion`, direct table reads).
- Overview totals come only from `useTaskStats` (`loadTaskSummaries` + `scanAllRows` in `src/lib/task-stats.ts`): keyset paging by id, ended only by an empty page, checked against an exact count, and shown complete or not at all (a failed re-read hides earlier numbers too); never from a fixed batch of rows; why: totals must not be cut off or half-shown.
- Task lists are paged in the database through `useTaskPage` (`loadTaskPage`: filter, order and exact count in the query; 50 rows by default, 100 at most); `AppState.tasks` stays empty and exists only so the switched-off AI pages compile; why: no list or total depends on a row cap.
- Organisations are added, renamed and switched on or off by admins only, and the app has no delete for them; a deactivated organisation takes no new task, no task moved in and no newly added person, while its past tasks and existing people stay editable (`companiesForTask`, `validateTaskCompany`, `companiesForMember` in `task-rules.ts`); these are screen rules until the database guards exist; why: deleting cascades to linked records, and history must stay workable.
- `/permissions` is for admins only: no nav entry and a redirect for everyone else, and `loadAppState` fetches other positions' permission lists only for admins; AI permission keys (`AI_PERMISSION_KEYS`) are shown read-only while AI is off and are never dropped on save; why: a position's permission list is sensitive, and AI grants must survive phase one.
- Rows with the set-up script's fixed id shape (`isDemoRecordId`) are labelled 示範資料 by `DemoBadge`; no other row is ever labelled, and no code deletes or rewrites sample rows; why: sample data must not pass as real data, and origin is the only thing an id proves.
- Outbound automation goes through `src/lib/integrations/n8n.ts` (currently a no-op); why: single hook point for the future n8n webhook.
- The app shell (sidebar, header) is `src/components/app-shell.tsx`; new pages need an entry in its nav arrays.
- Workload totals include every task status and every visible member, including zero assignments; open-work warnings exclude done and paused tasks and average across visible members, never unassigned work; why: assignment totals must reconcile with the task list without widening data access.
- `agent_runs`, `agent_run_companies`: SELECT only for `authenticated` (policy `can_view_agent_run`: admin, or runner or `log_view` holder with every covered company; never a run without companies) and `service_role`; `agent_run_keys`: no grants or policies, task codes only (`^T[0-9]{2,4}$`); why: run history never crosses companies and the task key never leaves the database.
- Agent data is written only by `start_agent_run`, `complete_agent_run`, `fail_agent_run`, `resolve_unknown_agent_run` (SECURITY DEFINER, `search_path = ''`, EXECUTE for `service_role` only); each maps the session-verified `_auth_user_id` to `users.id` and re-checks active state, permission and company scope; a finished run's status never changes; why: no forged, reopened or cross-company runs.
- `start_agent_run` returns blocking states as `{ok:false}` and never raises after marking a stale run unknown; `complete_agent_run` raises on malformed AI output and only skips, with a counted reason, suggestions whose task state changed; why: the unknown mark must commit and no partial suggestions remain.
- AI and analysis-data rules for code in `src/lib` are in `src/lib/AGENTS.md`.
- `sandbox_exec` has SELECT but no INSERT on any `public` table; for each new table revoke it (data-change tool, never a migration) and verify a real denied INSERT; app code never uses `SUPABASE_DB_URL`; why: only procedures write agent data.
