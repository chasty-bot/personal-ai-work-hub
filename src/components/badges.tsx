import { cn } from "@/lib/utils";
import { PRIORITY_LABELS, STATUS_LABELS, type Priority, type TaskStatus } from "@/lib/types";

const base = "inline-flex items-center whitespace-nowrap rounded-md px-2 py-0.5 text-xs font-medium";

const STATUS_STYLES: Record<TaskStatus, string> = {
  pending: "bg-muted text-muted-foreground",
  in_progress: "bg-info/10 text-info",
  review: "bg-warning/15 text-warning",
  done: "bg-success/10 text-success",
  paused: "border border-border text-muted-foreground",
};

const PRIORITY_STYLES: Record<Priority, string> = {
  high: "bg-destructive/10 text-destructive",
  medium: "bg-warning/15 text-warning",
  low: "bg-muted text-muted-foreground",
};

export function StatusBadge({ status }: { status: TaskStatus }) {
  return <span className={cn(base, STATUS_STYLES[status])}>{STATUS_LABELS[status]}</span>;
}

export function PriorityBadge({ priority }: { priority: Priority }) {
  return <span className={cn(base, PRIORITY_STYLES[priority])}>{PRIORITY_LABELS[priority]}</span>;
}

export function ToneBadge({
  tone,
  children,
}: {
  tone: "info" | "success" | "warning" | "danger" | "muted";
  children: React.ReactNode;
}) {
  const styles = {
    info: "bg-info/10 text-info",
    success: "bg-success/10 text-success",
    warning: "bg-warning/15 text-warning",
    danger: "bg-destructive/10 text-destructive",
    muted: "bg-muted text-muted-foreground",
  } as const;
  return <span className={cn(base, styles[tone])}>{children}</span>;
}
