import { createFileRoute, redirect, useRouter } from "@tanstack/react-router";
import { Sparkles } from "lucide-react";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { lovable } from "@/integrations/lovable-client";
import { AUTH_LOCALE } from "@/lib/auth-locale";
import { pageHead } from "@/lib/head";

export const Route = createFileRoute("/auth")({
  validateSearch: (s: Record<string, unknown>): { error?: string; error_description?: string } => {
    const error = s["error"];
    const description = s["error_description"];
    return {
      ...(typeof error === "string" ? { error } : {}),
      ...(typeof description === "string" ? { error_description: description } : {}),
    };
  },
  beforeLoad: ({ context }) => {
    if (context.session) throw redirect({ to: "/" });
  },
  head: () => pageHead("登入", "登入 Personal AI Agent System 行政管理系統。"),
  component: AuthPage,
});

const options = { callbackURL: "/", errorCallbackURL: "/auth", locale: AUTH_LOCALE };

function AuthPage() {
  const search = Route.useSearch();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  const finish = async (result: Promise<{ error?: unknown }>) => {
    setBusy(true);
    setFailed(false);
    try {
      const { error } = await result;
      if (error) setFailed(true);
      else await router.invalidate();
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  };

  const showError = failed || search.error !== undefined;
  const denied = search.error === "access_denied";

  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4 py-10">
      <Card className="w-full max-w-sm shadow-(--shadow-card)">
        <CardContent className="p-6 sm:p-8">
          <div className="flex h-10 w-10 items-center justify-center rounded-md bg-primary text-primary-foreground">
            <Sparkles className="h-5 w-5" />
          </div>
          <h1 className="mt-4 text-xl font-semibold">Personal AI Agent System</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            行政管理系統。請登入後使用，僅限已獲授權的人員。
          </p>

          {showError ? (
            <div role="alert" className="mt-4 rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm">
              <p className="font-medium text-destructive">
                {denied ? "此帳號尚未獲得使用權限" : "登入沒有完成，請再試一次"}
              </p>
              {denied ? (
                <p className="mt-1 text-muted-foreground">請聯絡系統管理者為您開通。</p>
              ) : null}
              {search.error_description ? (
                <p className="mt-1 text-muted-foreground">{search.error_description}</p>
              ) : null}
            </div>
          ) : null}

          <div className="mt-6 grid gap-2">
            <Button disabled={busy} onClick={() => void finish(lovable.auth.signIn(options))}>
              {busy ? "處理中…" : "登入"}
            </Button>
            <Button
              variant="outline"
              disabled={busy}
              onClick={() => void finish(lovable.auth.signUp(options))}
            >
              建立帳號
            </Button>
          </div>
          <p className="mt-4 text-xs text-muted-foreground">
            可使用 Email 驗證碼、Google 或 Lovable 帳號登入。新帳號需由管理者開通後才能看到資料。
          </p>
        </CardContent>
      </Card>
    </div>
  );
}
