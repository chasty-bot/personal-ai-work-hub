import { Outlet, createFileRoute, redirect } from "@tanstack/react-router";

import { AppShell } from "@/components/app-shell";
import { AI_FEATURES_ENABLED, isAiPagePath } from "@/lib/ai-features";
import { AppDataProvider } from "@/lib/store";

// Every page of the system sits behind sign-in. This guard protects the pages only;
// the data itself is protected by row-level security in the database.
export const Route = createFileRoute("/_authenticated")({
  beforeLoad: ({ context, location }) => {
    if (!context.session) throw redirect({ to: "/auth" });
    // While AI features are off their pages lead back to the overview. This only shapes the
    // screen: the server functions refuse on their own and the database keeps its own rules.
    if (!AI_FEATURES_ENABLED && isAiPagePath(location.pathname)) throw redirect({ to: "/" });
  },
  component: AuthenticatedLayout,
});

function AuthenticatedLayout() {
  return (
    <AppDataProvider>
      <AppShell>
        <Outlet />
      </AppShell>
    </AppDataProvider>
  );
}
