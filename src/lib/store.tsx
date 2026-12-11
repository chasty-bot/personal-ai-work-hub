// The single data layer. Pages read and write only through useAppData(), so replacing this
// in-memory store with Supabase queries later does not touch the pages.
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { notifyN8n } from "./integrations/n8n";
import { can as canDo } from "./permissions";
import { createSeed, toDateKey, type AppState } from "./seed";
import { describeChange } from "./task-rules";
import type { LogEntry, Member, MemberInput, PermissionKey, TaskInput } from "./types";

export interface AppData extends AppState {
  /** yyyy-MM-dd in the viewer's timezone */
  today: string;
  currentUser: Member | undefined;
  can: (key: PermissionKey) => boolean;
  setCurrentUser: (id: string) => void;
  addTask: (input: TaskInput) => void;
  updateTask: (id: string, input: TaskInput) => void;
  deleteTask: (id: string) => void;
  addMember: (input: MemberInput) => void;
  updateMember: (id: string, input: MemberInput) => void;
  deleteMember: (id: string) => void;
  addPosition: (name: string) => void;
  deletePosition: (id: string) => void;
  togglePermission: (positionId: string, key: PermissionKey) => void;
  decideSuggestion: (id: string, approve: boolean) => void;
}

const AppDataContext = createContext<AppData | null>(null);

export function AppDataProvider({ children }: { children: ReactNode }) {
  // Seeded after mount: the demo data depends on the viewer's local date, which the server cannot know.
  const [state, setState] = useState<AppState | null>(null);
  const [today, setToday] = useState("");

  useEffect(() => {
    const now = new Date();
    setToday(toDateKey(now));
    setState(createSeed(now));
  }, []);

  const value = useMemo<AppData | null>(() => {
    if (!state) return null;
    const update = (fn: (s: AppState) => AppState) => setState((s) => (s ? fn(s) : s));
    const currentUser = state.members.find((m) => m.id === state.currentUserId);

    return {
      ...state,
      today,
      currentUser,
      can: (key) => canDo(currentUser, state.positions, key),
      setCurrentUser: (id) => update((s) => ({ ...s, currentUserId: id })),

      addTask: (input) => {
        const task = { ...input, id: crypto.randomUUID() };
        update((s) => ({ ...s, tasks: [task, ...s.tasks] }));
        void notifyN8n({ event: "task.created", occurredAt: new Date().toISOString(), data: task });
      },
      updateTask: (id, input) => {
        update((s) => ({ ...s, tasks: s.tasks.map((t) => (t.id === id ? { ...input, id } : t)) }));
        void notifyN8n({ event: "task.updated", occurredAt: new Date().toISOString(), data: { id, ...input } });
      },
      deleteTask: (id) => {
        update((s) => ({ ...s, tasks: s.tasks.filter((t) => t.id !== id) }));
        void notifyN8n({ event: "task.deleted", occurredAt: new Date().toISOString(), data: { id } });
      },

      addMember: (input) => {
        const member = { ...input, id: crypto.randomUUID() };
        update((s) => ({ ...s, members: [...s.members, member] }));
      },
      updateMember: (id, input) =>
        update((s) => ({ ...s, members: s.members.map((m) => (m.id === id ? { ...input, id } : m)) })),
      deleteMember: (id) => update((s) => ({ ...s, members: s.members.filter((m) => m.id !== id) })),

      addPosition: (name) => {
        const position = { id: crypto.randomUUID(), name, permissions: [] };
        update((s) => ({ ...s, positions: [...s.positions, position] }));
      },
      deletePosition: (id) =>
        update((s) => ({ ...s, positions: s.positions.filter((p) => p.id !== id) })),
      togglePermission: (positionId, key) =>
        update((s) => ({
          ...s,
          positions: s.positions.map((p) =>
            p.id !== positionId
              ? p
              : {
                  ...p,
                  permissions: p.permissions.includes(key)
                    ? p.permissions.filter((k) => k !== key)
                    : [...p.permissions, key],
                },
          ),
        })),

      decideSuggestion: (id, approve) => {
        const suggestion = state.suggestions.find((s) => s.id === id);
        if (!suggestion || suggestion.status !== "pending") return;
        const now = new Date().toISOString();
        const actor = currentUser?.name ?? "未知";
        const change = suggestion.change;
        const task = state.tasks.find((t) => t.id === suggestion.taskId);
        const applies = approve && change !== null && task !== undefined;
        const result = !approve
          ? "已拒絕，未執行任何變更"
          : applies
            ? `已套用：${describeChange(change)}`
            : "已核准；尚未串接自動執行，請手動處理";
        const log: LogEntry = {
          id: crypto.randomUUID(),
          time: now,
          suggestionId: id,
          title: suggestion.title,
          action: approve ? "approved" : "rejected",
          actor,
          result,
        };
        update((s) => ({
          ...s,
          suggestions: s.suggestions.map((x) =>
            x.id === id
              ? { ...x, status: approve ? "approved" : "rejected", decidedBy: actor, decidedAt: now }
              : x,
          ),
          tasks: applies ? s.tasks.map((t) => (t.id === task.id ? { ...t, ...change } : t)) : s.tasks,
          logs: [log, ...s.logs],
        }));
        void notifyN8n({
          event: approve ? "suggestion.approved" : "suggestion.rejected",
          occurredAt: now,
          data: { suggestionId: id },
        });
      },
    };
  }, [state, today]);

  return <AppDataContext.Provider value={value}>{children}</AppDataContext.Provider>;
}

/** Null until the data has loaded. */
export function useAppDataOptional(): AppData | null {
  return useContext(AppDataContext);
}

/** For pages: the shell renders them only once data is ready. */
export function useAppData(): AppData {
  const data = useContext(AppDataContext);
  if (!data) throw new Error("useAppData must be used inside the app shell after data has loaded");
  return data;
}
