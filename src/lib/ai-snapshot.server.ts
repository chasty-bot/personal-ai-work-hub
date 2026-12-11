// Server-only: reads what the signed-in person may see (row-level security applies) and
// builds the de-identified snapshot for AI analysis. Never calls AI.
import type { SupabaseClient } from "@supabase/supabase-js";

import type { Database } from "@/integrations/supabase/types";
import { buildSnapshot, dateInZone, type BuiltSnapshot } from "./ai-snapshot";

export async function loadSnapshotForCaller(supabase: SupabaseClient<Database>): Promise<BuiltSnapshot> {
  const [tasks, companies, people] = await Promise.all([
    supabase
      .from("tasks")
      .select("id, category, company_id, assignee_id, start_date, due_date, status, priority, notes, created_at, updated_at")
      .order("id")
      .limit(1000),
    supabase.from("companies").select("name"),
    supabase.from("users").select("name"),
  ]);
  for (const r of [tasks, companies, people]) {
    if (r.error) throw r.error;
  }
  return buildSnapshot(
    {
      tasks: (tasks.data ?? []).map((t) => ({
        id: t.id,
        category: t.category,
        companyId: t.company_id,
        assigneeId: t.assignee_id,
        startDate: t.start_date,
        dueDate: t.due_date,
        status: t.status,
        priority: t.priority,
        notes: t.notes,
        createdAt: t.created_at,
        updatedAt: t.updated_at,
      })),
      knownNames: [...(companies.data ?? []), ...(people.data ?? [])].map((r) => r.name),
    },
    dateInZone(new Date()),
  );
}
