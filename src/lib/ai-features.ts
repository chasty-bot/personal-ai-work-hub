// The single switch for every AI feature a person can reach. Imports no AI module on purpose:
// screens and server functions read this value and stop before touching anything else.
import type { PermissionKey } from "./types";

/** Phase one: every AI screen and AI server function is off. */
export const AI_FEATURES_ENABLED = false as boolean;

export const AI_DISABLED_MESSAGE = "第一階段 AI 功能停用";

/** Pages that exist only for AI features; while the switch is off they lead back to the overview. */
export const AI_PAGE_PATHS = ["/assistant", "/approvals", "/logs"] as const;

export function isAiPagePath(pathname: string): boolean {
  const path = pathname.length > 1 ? pathname.replace(/\/+$/, "") : pathname;
  return AI_PAGE_PATHS.some((p) => path === p || path.startsWith(`${p}/`));
}

/** Permissions that only matter to AI features. Kept in the data, shown read-only while AI is off. */
export const AI_PERMISSION_KEYS: readonly PermissionKey[] = [
  "ai_approve",
  "ai_analyze",
  "log_view",
];

export function isAiPermission(key: PermissionKey): boolean {
  return AI_PERMISSION_KEYS.includes(key);
}

/** True when the permission may be granted or removed on the permissions page right now. */
export function canEditPermission(
  key: PermissionKey,
  enabled: boolean = AI_FEATURES_ENABLED,
): boolean {
  return enabled || !isAiPermission(key);
}
