# Roadmap

- [x] Real storage and sign-in (Lovable Cloud database with row-level security, Lovable Auth).
- [ ] n8n connection: waits on the user's n8n webhook details.
- Progress agent (approved plan in .lovable/plan/, order C/D → A → B → E → F → G → H; one stage per turn, report then wait for the user):
  - [x] C/D rule-based progress, warnings and workload on the AI 助理 page.
  - [x] Workload includes all assigned task statuses and visible members with zero tasks; verified against live assignments.
  - [x] A server-side AI connection: separate 執行 AI 分析 permission, connection test on AI 助理, one live call verified.
  - [x] B safe task snapshot: codes for tasks, companies and people, checked notes, preview on AI 助理; no AI call.
  - E is built in small steps the user confirms one at a time (final plan in .lovable/plan.md plus the user's later rules on unknown runs, caller identity, run visibility and manual resolution):
    - [x] E1 `agent_runs` table (migration 0004), no client access, one running run per person, finished status locked.
    - [x] E2 `agent_run_companies` (company RESTRICT) and `agent_run_keys` (migration 0005): no policies, no client access; `service_role` reads companies only, nothing on keys. Per the user's E2 spec no read policy was added yet.
    - [x] E3 database procedures (migrations 0006, 0007): `start_agent_run`, `complete_agent_run`, `fail_agent_run`, `resolve_unknown_agent_run`, read access to run history through `can_view_agent_run`, `agent_run_id` on `ai_suggestions` and `agent_logs`, log action `resolved`. Verified with fictional data, then removed.
    - [ ] E4 server analysis code: `runAnalysis` server function (identity from the session only, snapshot and task key built on the server, GPT-6 Astra as tested), strict JSON validation of the AI answer, the agreed failure handling (failed only when the SDK reports `not_started`, otherwise unknown; check the result of `fail_agent_run`; never retry), preview without raw ids. Waits on the user confirming E3.
  - [ ] F verify approval flow with AI suggestions.
  - [ ] G "開始分析" button, saved summary, run history.
  - [ ] H daily schedule; n8n waits on webhook details.
- [ ] Replace demo companies, clinics and staff with real names: waits on the user.
- [ ] Sign-in checked in the sandbox only up to the hosted sign-in page; the owner should confirm a full sign-in and sign-out in the preview.
