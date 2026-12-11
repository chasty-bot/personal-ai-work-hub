import { PriorityBadge, StatusBadge } from "@/components/badges";
import { useAppData } from "@/lib/store";
import { daysOverdue, formatDate, isOverdue } from "@/lib/task-rules";
import type { Task } from "@/lib/types";

export function TaskList({ tasks, empty }: { tasks: Task[]; empty: string }) {
  const { companies, members, today } = useAppData();
  if (tasks.length === 0) {
    return <p className="py-6 text-center text-sm text-muted-foreground">{empty}</p>;
  }
  return (
    <ul className="divide-y">
      {tasks.map((task) => {
        const overdue = isOverdue(task, today);
        return (
          <li
            key={task.id}
            className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 py-3 first:pt-0 last:pb-0"
          >
            <div className="min-w-0">
              <p className="truncate text-sm font-medium text-foreground">{task.title}</p>
              <p className="mt-0.5 truncate text-xs text-muted-foreground">
                {companies.find((c) => c.id === task.companyId)?.name ?? "未指定公司"}・
                {members.find((m) => m.id === task.assigneeId)?.name ?? "未指派"}・
                <span className={overdue ? "font-medium text-destructive" : undefined}>
                  {overdue
                    ? `逾期 ${daysOverdue(task, today)} 天`
                    : `截止 ${formatDate(task.dueDate)}`}
                </span>
              </p>
            </div>
            <div className="flex shrink-0 items-center gap-1.5">
              <PriorityBadge priority={task.priority} />
              <StatusBadge status={task.status} />
            </div>
          </li>
        );
      })}
    </ul>
  );
}
