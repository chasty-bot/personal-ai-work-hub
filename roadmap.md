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
    - [ ] E2 onward: `agent_run_companies` (company RESTRICT) with read policies, `agent_run_keys` (design agreed: agent_run_id, task_code, task_id, task_updated_at; no client read), `ai_suggestions.agent_run_id`, procedures `start_agent_run` / `complete_agent_run` / `fail_agent_run` / `resolve_unknown_agent_run`, then server analysis code. Waits on the user confirming E1.
  - [ ] F verify approval flow with AI suggestions.
  - [ ] G "開始分析" button, saved summary, run history.
  - [ ] H daily schedule; n8n waits on webhook details.
- [ ] Replace demo companies, clinics and staff with real names: waits on the user.
- [ ] Sign-in checked in the sandbox only up to the hosted sign-in page; the owner should confirm a full sign-in and sign-out in the preview.
