import { isDemoRecordId } from "@/lib/task-rules";

/** Marks a row that came from the system's own invented sample data. Renders nothing for any other row. */
export function DemoBadge({ id }: { id: string }) {
  if (!isDemoRecordId(id)) return null;
  return (
    <span
      title="系統建置時寫入的虛構示範資料，不是真實業務資料"
      className="inline-flex shrink-0 items-center whitespace-nowrap rounded-md border border-warning/40 bg-warning/15 px-1.5 py-0.5 text-xs font-medium text-warning"
    >
      示範資料
    </span>
  );
}
