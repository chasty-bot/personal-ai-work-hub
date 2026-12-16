// The single data layer. Pages read and write only through useAppData(); the database calls
// themselves live in data-access.ts and access is enforced by row-level security.
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { toast } from "sonner";

import { lovable } from "@/integrations/lovable-client";
import {
  previewAnalysisSnapshot as previewAnalysisSnapshotFn,
  testAiConnection as testAiConnectionFn,
} from "./ai-agent.functions";
import type { AiConnectionResult } from "./ai-connection";
import { AI_DISABLED_MESSAGE, AI_FEATURES_ENABLED, canEditPermission } from "./ai-features";
import type { SnapshotPreviewResult } from "./ai-snapshot";
import {
  decideSuggestionRpc,
  deleteMemberRow,
  deletePositionRow,
  deleteTaskRow,
  describeError,
  insertCompany,
  insertPosition,
  insertTask,
  loadAppState,
  loadTaskPage,
  loadTaskSummaries,
  saveMember,
  setPositionPermissions,
  updateCompanyRow,
  updateTaskRow,
  type AppState,
  type TaskPage,
  type TaskPageFilter,
} from "./data-access";
import { notifyN8n } from "./integrations/n8n";
import { can as canDo } from "./permissions";
import { watchTaipeiToday } from "./taipei-date";
import type {
  CompanyKind,
  Member,
  MemberInput,
  PermissionKey,
  TaskInput,
  TaskSummary,
} from "./types";

export interface AppData extends AppState {
  /** yyyy-MM-dd in Taiwan (Asia/Taipei), whatever the device's own time zone; kept current while the page is open. */
  today: string;
  currentUser: Member | undefined;
  /** Shapes the screen only; the database enforces the same rule on every read and write. */
  can: (key: PermissionKey) => boolean;
  /** True while a change is being saved. */
  saving: boolean;
  // Every write resolves to true when saved; on failure it shows an error message and resolves to false.
  addTask: (input: TaskInput) => Promise<boolean>;
  updateTask: (id: string, input: TaskInput) => Promise<boolean>;
  deleteTask: (id: string) => Promise<boolean>;
  /** Admins only (enforced by the database). There is deliberately no way to delete an organisation. */
  addCompany: (input: { name: string; kind: CompanyKind }) => Promise<boolean>;
  renameCompany: (id: string, name: string) => Promise<boolean>;
  setCompanyActive: (id: string, active: boolean) => Promise<boolean>;
  addMember: (input: MemberInput) => Promise<boolean>;
  updateMember: (id: string, input: MemberInput) => Promise<boolean>;
  deleteMember: (id: string) => Promise<boolean>;
  addPosition: (name: string) => Promise<boolean>;
  deletePosition: (id: string) => Promise<boolean>;
  togglePermission: (positionId: string, key: PermissionKey) => Promise<boolean>;
  /** Resolves to the recorded result, or null when the decision was refused. */
  decideSuggestion: (id: string, approve: boolean) => Promise<string | null>;
  /**
   * Sends one fixed fictional sentence to AI. Called only from a button, never on page load.
   * Resolves to null when the request itself could not be made.
   */
  testAiConnection: () => Promise<AiConnectionResult | null>;
  /**
   * Builds the de-identified data AI analysis would receive, without calling AI.
   * Resolves to null (after an error message) when it could not be built.
   */
  previewAiSnapshot: () => Promise<Extract<SnapshotPreviewResult, { ok: true }> | null>;
}

export type AppDataStatus = "loading" | "ready" | "error" | "no-access";

interface StatusValue {
  status: AppDataStatus;
  retry: () => void;
}

const AppDataContext = createContext<AppData | null>(null);
const AppDataStatusContext = createContext<StatusValue>({
  status: "loading",
  retry: () => undefined,
});

const QUERY_KEY = "app-data";

export function AppDataProvider({ children }: { children: ReactNode }) {
  const { data: session } = lovable.auth.useSession();
  const userId = session?.user.id;
  const queryClient = useQueryClient();
  // Set after mount, then kept current: see watchTaipeiToday.
  const [today, setToday] = useState("");
  const [pending, setPending] = useState(0);
  const callAiTest = useServerFn(testAiConnectionFn);
  const callSnapshotPreview = useServerFn(previewAnalysisSnapshotFn);

  useEffect(() => watchTaipeiToday(setToday), []);

  const query = useQuery({
    queryKey: [QUERY_KEY, userId],
    queryFn: loadAppState,
    enabled: userId !== undefined,
    staleTime: 30_000,
    retry: 1,
  });
  const state = query.data;

  const run = useCallback(
    async <T,>(action: () => Promise<T>): Promise<{ ok: true; value: T } | { ok: false }> => {
      setPending((n) => n + 1);
      try {
        const value = await action();
        await queryClient.invalidateQueries({ queryKey: [QUERY_KEY] });
        return { ok: true, value };
      } catch (error) {
        toast.error(describeError(error));
        // Refresh anyway: the refusal often means the screen was out of date.
        void queryClient.invalidateQueries({ queryKey: [QUERY_KEY] });
        return { ok: false };
      } finally {
        setPending((n) => n - 1);
      }
    },
    [queryClient],
  );

  const value = useMemo<AppData | null>(() => {
    if (!state || today === "") return null;
    const currentUser = state.members.find((m) => m.id === state.currentUserId);
    const now = () => new Date().toISOString();
    const ok = async (action: () => Promise<unknown>) => (await run(action)).ok;

    return {
      ...state,
      today,
      currentUser,
      saving: pending > 0,
      can: (key) => canDo(currentUser, state.positions, key),

      addTask: (input) =>
        ok(async () => {
          const id = await insertTask(input);
          void notifyN8n({ event: "task.created", occurredAt: now(), data: { id, ...input } });
        }),
      updateTask: (id, input) =>
        ok(async () => {
          await updateTaskRow(id, input);
          void notifyN8n({ event: "task.updated", occurredAt: now(), data: { id, ...input } });
        }),
      deleteTask: (id) =>
        ok(async () => {
          await deleteTaskRow(id);
          void notifyN8n({ event: "task.deleted", occurredAt: now(), data: { id } });
        }),

      addCompany: (input) => ok(() => insertCompany(input)),
      renameCompany: (id, name) => ok(() => updateCompanyRow(id, { name })),
      setCompanyActive: (id, active) => ok(() => updateCompanyRow(id, { active })),

      addMember: (input) => ok(() => saveMember(null, input)),
      updateMember: (id, input) => ok(() => saveMember(id, input)),
      deleteMember: (id) => ok(() => deleteMemberRow(id)),

      addPosition: (name) => ok(() => insertPosition(name)),
      deletePosition: (id) => ok(() => deletePositionRow(id)),
      togglePermission: (positionId, key) => {
        // AI permissions stay as they are while AI features are off: no granting, no removing.
        if (!canEditPermission(key)) {
          toast.error(AI_DISABLED_MESSAGE);
          return Promise.resolve(false);
        }
        return ok(async () => {
          const position = state.positions.find((p) => p.id === positionId);
          if (!position) return;
          const permissions = position.permissions.includes(key)
            ? position.permissions.filter((k) => k !== key)
            : [...position.permissions, key];
          await setPositionPermissions(positionId, permissions);
        });
      },

      decideSuggestion: async (id, approve) => {
        if (!AI_FEATURES_ENABLED) {
          toast.error(AI_DISABLED_MESSAGE);
          return null;
        }
        const outcome = await run(async () => {
          const result = await decideSuggestionRpc(id, approve);
          void notifyN8n({
            event: approve ? "suggestion.approved" : "suggestion.rejected",
            occurredAt: now(),
            data: { suggestionId: id },
          });
          return result;
        });
        return outcome.ok ? outcome.value : null;
      },

      testAiConnection: async () => {
        if (!AI_FEATURES_ENABLED) {
          toast.error(AI_DISABLED_MESSAGE);
          return null;
        }
        setPending((n) => n + 1);
        try {
          const result = await callAiTest();
          if (!result.ok) toast.error(result.message);
          return result;
        } catch {
          // The answer never arrived, so the request may still have run.
          toast.error("無法確認這次 AI 連線的結果，請先到用量紀錄確認，不要直接重試");
          return null;
        } finally {
          setPending((n) => n - 1);
        }
      },

      previewAiSnapshot: async () => {
        if (!AI_FEATURES_ENABLED) {
          toast.error(AI_DISABLED_MESSAGE);
          return null;
        }
        setPending((n) => n + 1);
        try {
          const result = await callSnapshotPreview();
          if (result.ok) return result;
          toast.error(result.message);
          return null;
        } catch (error) {
          toast.error(describeError(error));
          return null;
        } finally {
          setPending((n) => n - 1);
        }
      },
    };
  }, [state, today, pending, run, callAiTest, callSnapshotPreview]);

  const status = useMemo<StatusValue>(() => {
    const retry = () => void query.refetch();
    if (query.isError && state === undefined) return { status: "error", retry };
    if (state === null) return { status: "no-access", retry };
    if (value) return { status: "ready", retry };
    return { status: "loading", retry };
  }, [query, state, value]);

  return (
    <AppDataStatusContext.Provider value={status}>
      <AppDataContext.Provider value={value}>{children}</AppDataContext.Provider>
    </AppDataStatusContext.Provider>
  );
}

/** Null until the data has loaded. */
export function useAppDataOptional(): AppData | null {
  return useContext(AppDataContext);
}

/** Loading, ready, failed, or signed in without access. */
export function useAppDataStatus(): StatusValue {
  return useContext(AppDataStatusContext);
}

/** For pages: the shell renders them only once data is ready. */
export function useAppData(): AppData {
  const data = useContext(AppDataContext);
  if (!data) throw new Error("useAppData must be used inside the app shell after data has loaded");
  return data;
}

export type TaskStatsState =
  /** Nothing read for this view yet; rowsRead counts the rows fetched so far. */
  | { status: "loading"; rowsRead: number }
  /** The totals could not be read completely, so none are shown. */
  | { status: "error"; refresh: () => void; retrying: boolean }
  | {
      status: "ready";
      tasks: TaskSummary[];
      /** When these rows were read, in milliseconds. */
      readAt: number;
      refreshing: boolean;
      refresh: () => void;
    };

/**
 * Every task of one organisation, or of all the person may see (null), for the overview totals.
 * Read again on entering the page, on switching organisation, after any saved change, when the
 * page returns to the foreground and on request; never on a timer.
 *
 * Entering the page or switching organisation always starts from "loading": numbers read for an
 * earlier visit are never shown and are not kept after leaving. A re-read on the same screen
 * keeps the last complete numbers and marks them as refreshing. A read that is replaced or left
 * behind is cancelled.
 */
export function useTaskStats(companyId: string | null): TaskStatsState {
  const { data: session } = lovable.auth.useSession();
  const userId = session?.user.id;
  const [rowsRead, setRowsRead] = useState(0);
  const query = useQuery({
    queryKey: [QUERY_KEY, "task-stats", userId, companyId],
    queryFn: ({ signal }) => {
      setRowsRead(0);
      return loadTaskSummaries(companyId, {
        signal,
        onProgress: (progress) => setRowsRead(progress.rows),
      });
    },
    enabled: userId !== undefined,
    staleTime: 0,
    gcTime: 0,
    refetchOnMount: "always",
    refetchOnWindowFocus: "always",
    refetchInterval: false,
    retry: 1,
  });
  const refresh = () => void query.refetch();
  // A failed re-read hides the earlier numbers too: old and new are never mixed.
  if (query.isError) return { status: "error", refresh, retrying: query.isFetching };
  // Only numbers read since this view was opened count; anything older is treated as not read.
  if (query.data === undefined || !query.isFetchedAfterMount) {
    return { status: "loading", rowsRead: query.isFetching ? rowsRead : 0 };
  }
  return {
    status: "ready",
    tasks: query.data,
    readAt: query.dataUpdatedAt,
    refreshing: query.isFetching,
    refresh,
  };
}

export type TaskPageState =
  | { status: "loading" }
  | { status: "error"; refresh: () => void }
  | { status: "ready"; page: TaskPage; refreshing: boolean };

/** One page of the task list, filtered and counted in the database. */
export function useTaskPage(filter: TaskPageFilter): TaskPageState {
  const { data: session } = lovable.auth.useSession();
  const userId = session?.user.id;
  const query = useQuery({
    queryKey: [QUERY_KEY, "task-page", userId, filter],
    queryFn: () => loadTaskPage(filter),
    enabled: userId !== undefined && filter.today !== "",
    staleTime: 0,
    placeholderData: keepPreviousData,
    retry: 1,
  });
  if (query.isError) return { status: "error", refresh: () => void query.refetch() };
  if (query.data === undefined) return { status: "loading" };
  return { status: "ready", page: query.data, refreshing: query.isFetching };
}
