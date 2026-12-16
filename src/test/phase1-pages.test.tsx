// Phase one page checks with stand-in data (plan V3.4, V1-13, V1-16, V1-19, V1-22). Nothing here
// signs in or reaches a database: they show what the screens draw for a given state, not what
// the database would allow.
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ComponentType, ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { Company, Member, PermissionKey, Position, TaskSummary } from "@/lib/types";

const spies = vi.hoisted(() => ({
  navigate: vi.fn(),
  toastError: vi.fn(),
  togglePermission: vi.fn(() => Promise.resolve(true)),
  setCompanyActive: vi.fn(() => Promise.resolve(true)),
  search: {} as Record<string, unknown>,
  appData: {} as Record<string, unknown>,
  stats: { status: "loading" } as Record<string, unknown>,
}));

vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: Record<string, unknown>) => ({
    ...options,
    useSearch: () => spies.search,
    useNavigate: () => spies.navigate,
  }),
  useNavigate: () => spies.navigate,
  Link: ({
    children,
    to,
    search: _search,
    ...rest
  }: {
    children: ReactNode;
    to: string;
    search?: unknown;
    "aria-label"?: string;
  }) => (
    <a href={to} {...rest}>
      {children}
    </a>
  ),
}));
vi.mock("sonner", () => ({ toast: { error: spies.toastError, success: vi.fn() } }));
vi.mock("@/lib/store", () => ({
  useAppData: () => spies.appData,
  useTaskStats: () => spies.stats,
}));

import { Route as CompaniesRoute } from "@/routes/_authenticated/companies";
import { Route as OverviewRoute } from "@/routes/_authenticated/index";
import { Route as PermissionsRoute } from "@/routes/_authenticated/permissions";

const pageOf = (route: unknown) => (route as { component: ComponentType }).component;

const SEED = "00000000-0000-4000-8000-0000000000c1";
const companies: Company[] = [
  { id: SEED, name: "示範診所", kind: "clinic", active: true },
  { id: "7d0c1f52-3a8e-4b6d-9f10-2c4e6a8b0d12", name: "停用公司", kind: "company", active: false },
];
const positions: Position[] = [
  { id: "p1", name: "行政主管", permissions: ["task_edit", "ai_approve"] },
  { id: "p2", name: "檢視人員", permissions: [] },
];
const member = (over: Partial<Member>): Member => ({
  id: "me",
  name: "本人",
  email: "me@example.com",
  role: "user",
  positionId: "p1",
  active: true,
  companyIds: [SEED],
  ...over,
});

function signInAs(currentUser: Member) {
  spies.appData = {
    today: "2026-12-16",
    companies,
    positions,
    members: [currentUser],
    currentUser,
    currentUserId: currentUser.id,
    saving: false,
    can: (_key: PermissionKey) => currentUser.role === "admin",
    togglePermission: spies.togglePermission,
    setCompanyActive: spies.setCompanyActive,
    addPosition: vi.fn(),
    deletePosition: vi.fn(),
    addCompany: vi.fn(),
    renameCompany: vi.fn(),
  };
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  spies.search = {};
  spies.stats = { status: "loading" };
});

describe("Q-1 and Q-2 the permissions page is for admins only", () => {
  it("draws nothing of the page for anyone else, says so, and goes back to the overview", () => {
    signInAs(member({ role: "user" }));
    const Page = pageOf(PermissionsRoute);
    render(<Page />);

    expect(screen.queryByRole("table")).toBeNull();
    expect(screen.queryAllByRole("checkbox")).toHaveLength(0);
    for (const position of positions) expect(screen.queryByText(position.name)).toBeNull();
    expect(screen.getByRole("alert").textContent).toContain("沒有權限");
    expect(spies.toastError).toHaveBeenCalledWith("沒有權限查看權限管理");
    expect(spies.navigate).toHaveBeenCalledWith({ to: "/", replace: true });
  });

  it("turns away a deactivated admin as well", () => {
    signInAs(member({ role: "admin", active: false }));
    const Page = pageOf(PermissionsRoute);
    render(<Page />);
    expect(screen.queryByRole("table")).toBeNull();
    expect(spies.navigate).toHaveBeenCalledWith({ to: "/", replace: true });
  });
});

describe("Q-3 AI permissions are shown, kept and locked", () => {
  it("shows an admin every permission, with the three AI ones disabled and labelled", () => {
    signInAs(member({ role: "admin" }));
    const Page = pageOf(PermissionsRoute);
    render(<Page />);

    expect(spies.navigate).not.toHaveBeenCalled();
    const boxes = screen.getAllByRole("checkbox");
    expect(boxes).toHaveLength(positions.length * 6);
    const locked = boxes.filter((box) => (box as HTMLButtonElement).disabled);
    expect(locked).toHaveLength(positions.length * 3);
    for (const box of locked)
      expect(box.getAttribute("aria-label")).toContain("第一階段 AI 功能停用");
    // An existing AI grant is still shown as granted: it is kept, not removed.
    const kept = screen.getByRole("checkbox", { name: /行政主管：核准 AI 建議/ });
    expect(kept.getAttribute("aria-checked")).toBe("true");
    expect((kept as HTMLButtonElement).disabled).toBe(true);
    // Clicking a locked box changes nothing.
    fireEvent.click(kept);
    expect(spies.togglePermission).not.toHaveBeenCalled();
    // An ordinary permission can still be changed.
    fireEvent.click(screen.getByRole("checkbox", { name: "檢視人員：新增與編輯任務" }));
    expect(spies.togglePermission).toHaveBeenCalledWith("p2", "task_edit");
  });
});

describe("V1-16 organisations: admins manage, nobody deletes", () => {
  it("gives a non-admin a read-only list", () => {
    signInAs(member({ role: "user" }));
    const Page = pageOf(CompaniesRoute);
    render(<Page />);
    expect(screen.getByText("示範診所")).toBeTruthy();
    expect(screen.queryAllByRole("switch")).toHaveLength(0);
    expect(screen.queryAllByRole("button")).toHaveLength(0);
  });

  it("gives an admin add, rename and on/off, and no delete", () => {
    signInAs(member({ role: "admin" }));
    const Page = pageOf(CompaniesRoute);
    render(<Page />);
    expect(screen.getByRole("button", { name: "新增公司／診所" })).toBeTruthy();
    expect(screen.getAllByRole("switch")).toHaveLength(companies.length);
    expect(screen.getByRole("button", { name: "編輯 示範診所" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /刪除/ })).toBeNull();
    expect(document.body.textContent).not.toContain("刪除");

    fireEvent.click(screen.getByRole("switch", { name: "示範診所：啟用" }));
    expect(spies.setCompanyActive).toHaveBeenCalledWith(SEED, false);
  });

  it("V1-22 marks only the row with a set-up script id as sample data", () => {
    signInAs(member({ role: "admin" }));
    const Page = pageOf(CompaniesRoute);
    render(<Page />);
    expect(screen.getAllByText("示範資料")).toHaveLength(1);
  });
});

describe("V1-13 the overview shows complete numbers or none", () => {
  const rows: TaskSummary[] = [
    {
      id: "t1",
      title: "今天到期",
      companyId: SEED,
      assigneeId: "me",
      startDate: "2026-12-01",
      dueDate: "2026-12-16",
      status: "pending",
      priority: "high",
      updatedAt: "2026-12-15T02:00:00Z",
    },
    {
      id: "t2",
      title: "已完成",
      companyId: SEED,
      assigneeId: "me",
      startDate: "2026-12-01",
      dueDate: "2026-12-10",
      status: "done",
      priority: "low",
      updatedAt: "2026-12-15T02:00:00Z",
    },
    {
      id: "t3",
      title: "已暫停",
      companyId: SEED,
      assigneeId: "me",
      startDate: "2026-12-01",
      dueDate: "2026-12-16",
      status: "paused",
      priority: "low",
      updatedAt: "2026-12-15T02:00:00Z",
    },
  ];

  it("shows no number at all when the read failed, only the error and a retry", () => {
    signInAs(member({ role: "admin" }));
    const refresh = vi.fn();
    spies.stats = { status: "error", refresh };
    const Page = pageOf(OverviewRoute);
    render(<Page />);

    expect(screen.getByRole("alert").textContent).toContain("統計資料無法完整載入");
    for (const label of ["今日任務", "待處理", "進行中", "已逾期", "完成率", "優先任務"]) {
      expect(screen.queryByText(label)).toBeNull();
    }
    fireEvent.click(screen.getByRole("button", { name: "重新載入" }));
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("shows the numbers by the confirmed rules once every row was read", () => {
    signInAs(member({ role: "admin" }));
    spies.stats = {
      status: "ready",
      tasks: rows,
      readAt: Date.parse("2026-12-16T02:00:00Z"),
      refreshing: false,
      refresh: vi.fn(),
    };
    const Page = pageOf(OverviewRoute);
    render(<Page />);

    // One task is due today and open; the paused one due today is not counted (P0-2, P0-3).
    expect(screen.getByRole("link", { name: "查看今日任務" }).textContent).toContain("1");
    // Done 1 of 2 counted tasks: the paused one is left out of the base (P0-4).
    expect(screen.getByText("50%")).toBeTruthy();
    expect(screen.getByText(/已完成 1 \/ 2（不含暫停 1 項）/)).toBeTruthy();
    expect(screen.getByText(/統計時間 10:00・共 3 項任務/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "前往完整任務列表" })).toBeTruthy();
  });

  it("P0-6 ignores an organisation the person cannot see and says so", () => {
    signInAs(member({ role: "user" }));
    spies.search = { org: "not-mine" };
    spies.stats = { status: "ready", tasks: [], readAt: 0, refreshing: false, refresh: vi.fn() };
    const Page = pageOf(OverviewRoute);
    render(<Page />);
    expect(screen.getByRole("status").textContent).toContain("已改為顯示全部可查看的組織");
  });
});
