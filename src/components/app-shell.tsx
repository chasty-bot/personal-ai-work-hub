import { Link, useRouterState } from "@tanstack/react-router";
import {
  Bot,
  ClipboardCheck,
  History,
  LayoutDashboard,
  ListTodo,
  ShieldCheck,
  Sparkles,
} from "lucide-react";
import type { ReactNode } from "react";

import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Sidebar,
  SidebarContent,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
  SidebarTrigger,
  useSidebar,
} from "@/components/ui/sidebar";
import { Skeleton } from "@/components/ui/skeleton";
import { useAppDataOptional } from "@/lib/store";
import { ROLE_LABELS } from "@/lib/types";

const workItems = [
  { title: "Dashboard", url: "/", icon: LayoutDashboard },
  { title: "任務管理", url: "/tasks", icon: ListTodo },
  { title: "權限管理", url: "/members", icon: ShieldCheck },
] as const;

const aiItems = [
  { title: "AI 助理", url: "/assistant", icon: Bot },
  { title: "AI 核准中心", url: "/approvals", icon: ClipboardCheck },
  { title: "執行紀錄", url: "/logs", icon: History },
] as const;

function AppSidebar() {
  const { setOpenMobile } = useSidebar();
  const data = useAppDataOptional();
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const pendingApprovals = data?.suggestions.filter((s) => s.status === "pending").length ?? 0;

  const renderItems = (items: typeof workItems | typeof aiItems) =>
    items.map((item) => (
      <SidebarMenuItem key={item.url}>
        <SidebarMenuButton asChild isActive={pathname === item.url} tooltip={item.title}>
          <Link to={item.url} onClick={() => setOpenMobile(false)}>
            <item.icon className="h-4 w-4" />
            <span>{item.title}</span>
          </Link>
        </SidebarMenuButton>
        {item.url === "/approvals" && pendingApprovals > 0 ? (
          <SidebarMenuBadge>{pendingApprovals}</SidebarMenuBadge>
        ) : null}
      </SidebarMenuItem>
    ));

  return (
    <Sidebar collapsible="icon">
      <SidebarHeader>
        <div className="flex items-center gap-2 px-1 py-1.5">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-primary text-primary-foreground">
            <Sparkles className="h-4 w-4" />
          </div>
          <div className="min-w-0 group-data-[collapsible=icon]:hidden">
            <p className="truncate text-sm font-semibold leading-tight">Personal AI Agent</p>
            <p className="truncate text-xs text-muted-foreground">行政管理系統</p>
          </div>
        </div>
      </SidebarHeader>
      <SidebarContent>
        <SidebarGroup>
          <SidebarGroupLabel>工作管理</SidebarGroupLabel>
          <SidebarGroupContent>
            <SidebarMenu>{renderItems(workItems)}</SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>
        <SidebarGroup>
          <SidebarGroupLabel>AI 協作</SidebarGroupLabel>
          <SidebarGroupContent>
            <SidebarMenu>{renderItems(aiItems)}</SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>
      </SidebarContent>
    </Sidebar>
  );
}

function UserSwitcher() {
  const data = useAppDataOptional();
  if (!data) return <Skeleton className="h-9 w-40" />;
  return (
    <div className="flex min-w-0 items-center gap-2">
      <span className="hidden text-xs text-muted-foreground sm:inline">示範身分</span>
      <Select value={data.currentUserId} onValueChange={data.setCurrentUser}>
        <SelectTrigger className="h-9 w-44 bg-card" aria-label="切換示範身分">
          <SelectValue />
        </SelectTrigger>
        <SelectContent align="end">
          {data.members.map((m) => (
            <SelectItem key={m.id} value={m.id}>
              {m.name}（{ROLE_LABELS[m.role]}）
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

function LoadingContent() {
  return (
    <div className="space-y-6" aria-busy="true" aria-label="載入中">
      <Skeleton className="h-8 w-48" />
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-5">
        {[0, 1, 2, 3, 4].map((i) => (
          <Skeleton key={i} className="h-24" />
        ))}
      </div>
      <Skeleton className="h-72" />
    </div>
  );
}

export function AppShell({ children }: { children: ReactNode }) {
  const data = useAppDataOptional();
  return (
    <SidebarProvider>
      <div className="flex min-h-screen w-full bg-background">
        <AppSidebar />
        <div className="flex min-w-0 flex-1 flex-col">
          <header className="sticky top-0 z-10 flex h-14 items-center justify-between gap-3 border-b bg-card px-3 sm:px-5">
            <SidebarTrigger aria-label="展開或收合側邊欄" />
            <UserSwitcher />
          </header>
          <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-6 sm:px-6 lg:px-8">
            {data ? children : <LoadingContent />}
          </main>
        </div>
      </div>
    </SidebarProvider>
  );
}
