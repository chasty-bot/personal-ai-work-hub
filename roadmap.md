# Roadmap

- [x] Real storage and sign-in (Lovable Cloud database with row-level security, Lovable Auth).
- [ ] n8n connection: waits on the user's n8n webhook details.
- Progress agent (approved plan in .lovable/plan/, order C/D → A → B → E → F → G → H; one stage per turn, report then wait for the user):
  - [x] C/D rule-based progress, warnings and workload on the AI 助理 page.
  - [x] Workload includes all assigned task statuses and visible members with zero tasks; verified against live assignments.
  - [x] A server-side AI connection: separate 執行 AI 分析 permission, connection test on AI 助理, one live call verified.
  - [x] B safe task snapshot: codes for tasks, companies and people, checked notes, preview on AI 助理; no AI call.
  - Next is E; waits on the user confirming stage B.
  - [ ] E AI suggestions: `agent_runs` table and `propose_suggestions` function.
  - [ ] F verify approval flow with AI suggestions.
  - [ ] G "開始分析" button, saved summary, run history.
  - [ ] H daily schedule; n8n waits on webhook details.
- [ ] Replace demo companies, clinics and staff with real names: waits on the user.
- [ ] Sign-in checked in the sandbox only up to the hosted sign-in page; the owner should confirm a full sign-in and sign-out in the preview.
