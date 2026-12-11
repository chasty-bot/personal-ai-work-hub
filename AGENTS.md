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

- Pages read and write data only through `useAppData()` in `src/lib/store.tsx`; why: the in-memory store is to be replaced by Supabase without touching pages.
- Domain types and label maps live in `src/lib/types.ts`; business rules (overdue, stats, ranking, validation, permissions) live as pure functions in `src/lib/task-rules.ts` and `src/lib/permissions.ts`, tested in `src/test/rules.test.ts`; why: one place to change a rule.
- The store seeds after mount and the shell renders pages only once data exists; why: demo dates depend on the viewer's local date, which SSR cannot know.
- Outbound automation goes through `src/lib/integrations/n8n.ts` (currently a no-op); why: single hook point for the future n8n webhook.
- The app shell (sidebar, header) is `src/components/app-shell.tsx`, rendered in `__root.tsx`; new pages need an entry in its nav arrays.
- Permission checks in the UI are demo-only until real sign-in exists; when a backend is added, enforce them server-side too.
