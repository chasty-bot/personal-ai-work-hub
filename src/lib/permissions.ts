import type { Member, PermissionKey, Position } from "./types";

/** Admins can do everything; users get what their job position grants; inactive members get nothing. */
export function can(
  member: Member | undefined,
  positions: Position[],
  key: PermissionKey,
): boolean {
  if (!member || !member.active) return false;
  if (member.role === "admin") return true;
  const position = positions.find((p) => p.id === member.positionId);
  return position ? position.permissions.includes(key) : false;
}
