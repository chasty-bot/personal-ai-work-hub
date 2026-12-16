import { isDemoRecordId } from "@/lib/task-rules";

/**
 * Marks a row whose id is one the system's set-up script wrote for its invented sample data.
 * Renders nothing for any other row: that means "origin not known", not "real".
 */
export function DemoBadge({ id }: { id: string }) {
  if (!isDemoRecordId(id)) return null;
  return (
    <span
      title="編號與系統建置時寫入的虛構示範資料相同；內容可能已被修改"
      className="inline-flex shrink-0 items-center whitespace-nowrap rounded-md border border-warning/40 bg-warning/15 px-1.5 py-0.5 text-xs font-medium text-warning"
    >
      示範資料
    </span>
  );
}

/** One fixed line for every list that can show the label. */
export function DemoSourceNote() {
  return (
    <p className="mb-3 text-xs text-muted-foreground">
      「示範資料」只標示編號與系統建置時寫入的示範資料相同的項目；未標示不代表已確認為真實資料。
    </p>
  );
}
