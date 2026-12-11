import { Link, useRouter, useRouterState } from "@tanstack/react-router";
import {
  Bot,
  ClipboardCheck,
  History,
  LayoutDashboard,
  ListTodo,
  LogOut,
  ShieldCheck,
  Sparkles,
  UserCog,
} from "lucide-react";
import type { ReactNode } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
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
import { lovable } from "@/integrations/lovable-client";
import { AUTH_LOCALE } from "@/lib/auth-locale";
import { useAppDataOptional, useAppDataStatus } from "@/lib/store";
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

function useSignOut() {
  const router = useRouter();
  return () => {
    void lovable.auth.signOut({ callbackURL: "/" }).then(({ error }) => {
      if (error) toast.error("登出沒有完成，請再試一次");
      else void router.invalidate();
    });
  };
}

function UserMenu() {
  const data = useAppDataOptional();
  const { data: session } = lovable.auth.useSession();
  const signOut = useSignOut();
  const name = data?.currentUser?.name ?? session?.user.name ?? session?.user.email ?? "已登入";
  return (
    <div className="flex min-w-0 items-center gap-1 sm:gap-2">
      <div className="min-w-0 text-right leading-tight">
        <p className="truncate text-sm font-medium">{name}</p>
        {data?.currentUser ? (
          <p className="truncate text-xs text-muted-foreground">
            {ROLE_LABELS[data.currentUser.role]}
          </p>
        ) : null}
      </div>
      <Button
        variant="ghost"
        size="sm"
        onClick={() => {
          const { error } = lovable.auth.openAccount({ locale: AUTH_LOCALE });
          if (error) toast.error("目前無法開啟帳號設定");
        }}
      >
        <UserCog className="h-4 w-4" />
        <span className="hidden sm:inline">管理帳號</span>
        <span className="sr-only sm:hidden">管理帳號</span>
      </Button>
      <Button variant="outline" size="sm" onClick={signOut}>
        <LogOut className="h-4 w-4" />
        <span className="hidden sm:inline">登出</span>
        <span className="sr-only sm:hidden">登出</span>
      </Button>
    </div>
  );
}

function NoAccessContent() {
  const { data: session } = lovable.auth.useSession();
  const signOut = useSignOut();
  return (
    <div className="mx-auto max-w-md rounded-lg border bg-card p-6 text-center">
      <h1 className="text-lg font-semibold">此帳號尚未開通</h1>
      <p className="mt-2 text-sm text-muted-foreground">
        您已登入{session?.user.email ? `（${session.user.email}）` : ""}
        ，但尚未被加入系統或帳號已停用。請聯絡管理者在「權限管理」中以相同的電子郵件新增您，再重新登入。
      </p>
      <Button className="mt-4" variant="outline" onClick={signOut}>
        登出
      </Button>
    </div>
  );
}

function ErrorContent({ retry }: { retry: () => void }) {
  return (
    <div role="alert" className="mx-auto max-w-md rounded-lg border bg-card p-6 text-center">
      <h1 className="text-lg font-semibold">資料載入失敗</h1>
      <p className="mt-2 text-sm text-muted-foreground">請檢查網路連線後再試一次。</p>
      <Button className="mt-4" onClick={retry}>
        重新載入
      </Button>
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
  const { status, retry } = useAppDataStatus();
  return (
    <SidebarProvider>
      <div className="flex min-h-screen w-full bg-background">
        <AppSidebar />
        <div className="flex min-w-0 flex-1 flex-col">
          <header className="sticky top-0 z-10 flex h-14 items-center justify-between gap-3 border-b bg-card px-3 sm:px-5">
            <SidebarTrigger aria-label="展開或收合側邊欄" />
            <UserMenu />
          </header>
          <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-6 sm:px-6 lg:px-8">
            {data ? (
              children
            ) : status === "no-access" ? (
              <NoAccessContent />
            ) : status === "error" ? (
              <ErrorContent retry={retry} />
            ) : (
              <LoadingContent />
            )}
          </main>
        </div>
      </div>
    </SidebarProvider>
  );
}
