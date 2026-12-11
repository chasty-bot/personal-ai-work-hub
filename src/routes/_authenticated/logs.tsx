import { createFileRoute } from "@tanstack/react-router";

import { ToneBadge } from "@/components/badges";
import { PageHeader } from "@/components/page-header";
import { Card } from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { pageHead } from "@/lib/head";
import { useAppData } from "@/lib/store";
import { formatDateTime } from "@/lib/task-rules";
import { LOG_ACTION_LABELS, type LogAction } from "@/lib/types";

export const Route = createFileRoute("/_authenticated/logs")({
  head: () => pageHead("執行紀錄", "保留 AI 建議、核准結果與執行結果的完整紀錄。"),
  component: LogsPage,
});

const ACTION_TONE: Record<LogAction, "info" | "success" | "danger"> = {
  proposed: "info",
  approved: "success",
  rejected: "danger",
  resolved: "info",
};

function LogsPage() {
  const { logs, can } = useAppData();
  const sorted = [...logs].sort((a, b) => b.time.localeCompare(a.time));

  if (!can("log_view")) {
    return (
      <div>
        <PageHeader title="執行紀錄" />
        <p className="rounded-md border bg-card px-3 py-6 text-center text-sm text-muted-foreground">
          目前身分沒有檢視執行紀錄的權限。
        </p>
      </div>
    );
  }

  return (
    <div>
      <PageHeader title="執行紀錄" description={`共 ${sorted.length} 筆紀錄，由新到舊排列。`} />
      <Card className="overflow-hidden shadow-(--shadow-card)">
        <div className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="whitespace-nowrap">時間</TableHead>
                <TableHead>AI 建議</TableHead>
                <TableHead>動作</TableHead>
                <TableHead className="hidden sm:table-cell">處理人</TableHead>
                <TableHead className="hidden md:table-cell">執行結果</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {sorted.map((log) => (
                <TableRow key={log.id}>
                  <TableCell className="whitespace-nowrap tabular-nums text-muted-foreground">
                    {formatDateTime(log.time)}
                  </TableCell>
                  <TableCell className="min-w-48">
                    <p className="font-medium">{log.title}</p>
                    <p className="mt-0.5 text-xs text-muted-foreground md:hidden">
                      {log.actor}・{log.result}
                    </p>
                  </TableCell>
                  <TableCell>
                    <ToneBadge tone={ACTION_TONE[log.action]}>{LOG_ACTION_LABELS[log.action]}</ToneBadge>
                  </TableCell>
                  <TableCell className="hidden whitespace-nowrap sm:table-cell">{log.actor}</TableCell>
                  <TableCell className="hidden md:table-cell">{log.result}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      </Card>
    </div>
  );
}
