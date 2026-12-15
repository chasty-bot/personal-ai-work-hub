// Created by the Lovable Auth integration. Edit to tune SDK options; it is
// only re-created when deleted.
import { createAuthServer, type AuthServer } from "@lovable.dev/lovable-auth-js/server";

import { AUTH_SETUP } from "@/integrations/auth/setup";

let instance: AuthServer | null = null;

export function getAuth(): AuthServer {
  if (!instance) {
    instance = createAuthServer({
      setup: AUTH_SETUP,
      trustRequestOrigin: true,
      errorURL: "/auth",
      hooks: {
        session: {
          create: {
            // Optional provisioning only: a failure here must not block sign-in.
            before: async ({ user }) => {
              try {
                const { linkMemberAccount } = await import("@/lib/member-link.server");
                await linkMemberAccount(user);
              } catch {
                // Fixed event only: the error itself may hold an email or a token.
                console.error(JSON.stringify({ event: "member_link", outcome: "hook_failed" }));
              }
            },
          },
        },
      },
    });
  }
  return instance;
}
