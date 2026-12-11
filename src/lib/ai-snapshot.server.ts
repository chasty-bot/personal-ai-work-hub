// Server-only: reads what the signed-in person may see (row-level security applies) and
// builds the de-identified snapshot for AI analysis. Never calls AI.
// The preview and the real analysis both go through `loadAnalysisData`, so they cannot differ.
import type { SupabaseClient } from "@supabase/supabase-js";

import type { Database } from "@/integrations/supabase/types";
import {
  buildSnapshot,
  checkSnapshot,
  dateInZone,
  toPreview,
  type AnalysisSnapshot,
  type SnapshotPreview,
  type SnapshotReport,
} from "./ai-snapshot";

/** Stays on the server. `taskKey` and `companyIds` go to the database with the run, never to the browser or to AI. */
export interface AnalysisData {
  snapshot: AnalysisSnapshot;
  report: SnapshotReport;
  /** Task code → task id, with `updated_at` as the exact string the database returned. */
  taskKey: { taskCode: string; taskId: string; taskUpdatedAt: string }[];
  /** Companies of the tasks in the snapshot. */
  companyIds: string[];
  /** Used only to check text; never sent. */
  knownNames: string[];
  preview: SnapshotPreview;
}

export async function loadAnalysisData(supabase: SupabaseClient<Database>): Promise<AnalysisData> {
  const [tasks, companies, people] = await Promise.all([
    supabase
      .from("tasks")
      .select(
        "id, title, category, company_id, assignee_id, start_date, due_date, status, priority, notes, created_at, updated_at",
      )
      .order("id")
      .limit(1000),
    supabase.from("companies").select("name"),
    supabase.from("users").select("name"),
  ]);
  for (const r of [tasks, companies, people]) {
    if (r.error) throw r.error;
  }
  const rows = tasks.data ?? [];
  const knownNames = [...(companies.data ?? []), ...(people.data ?? [])].map((r) => r.name);
  // Task names are kept apart from the rows the snapshot is built from, so they cannot enter it.
  const built = buildSnapshot(
    {
      tasks: rows.map((t) => ({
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
      knownNames,
    },
    dateInZone(new Date()),
  );
  const problems = checkSnapshot(built.snapshot, knownNames);
  if (problems.length > 0) {
    // The problems name fields only, never values.
    throw new Error(`analysis data failed the safety check: ${problems.slice(0, 5).join("; ")}`);
  }

  const byId = new Map(rows.map((t) => [t.id, t]));
  const taskKey: AnalysisData["taskKey"] = [];
  const companyIds = new Set<string>();
  for (const [taskCode, taskId] of Object.entries(built.key.tasks)) {
    const row = byId.get(taskId);
    if (!row) throw new Error("analysis data: a task code has no task");
    taskKey.push({ taskCode, taskId, taskUpdatedAt: row.updated_at });
    companyIds.add(row.company_id);
  }
  return {
    snapshot: built.snapshot,
    report: built.report,
    taskKey,
    companyIds: [...companyIds],
    knownNames,
    preview: toPreview(built, new Map(rows.map((t) => [t.id, t.title]))),
  };
}
