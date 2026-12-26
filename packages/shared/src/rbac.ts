import type { Role } from "./types.js";

export type Permission =
  | "room:view"
  | "room:create"
  | "room:delete"
  | "message:send"
  | "message:pin"
  | "ai:invoke"
  | "ai:cancel_any"
  | "whisper:use"
  | "branch:use"
  | "rag:upload"
  | "rag:delete"
  | "artifact:create"
  | "persona:create"
  | "key:manage_personal"
  | "key:manage_workspace"
  | "mcp:manage_personal"
  | "mcp:manage_workspace"
  | "mcp:approve_mutating"
  | "invite:manage"
  | "member:manage"
  | "workspace:settings"
  | "audit:view"
  | "workspace:delete";

export const ROLE_RANK: Record<Role, number> = {
  guest: 10,
  member: 20,
  admin: 30,
  owner: 40,
};

const ROLE_PERMISSIONS: Record<Role, ReadonlySet<Permission>> = {
  guest: new Set<Permission>([
    "room:view",
    "message:send",
    "whisper:use",
  ]),
  member: new Set<Permission>([
    "room:view",
    "room:create",
    "message:send",
    "ai:invoke",
    "whisper:use",
    "branch:use",
    "rag:upload",
    "artifact:create",
    "persona:create",
    "key:manage_personal",
    "mcp:manage_personal",
  ]),
  admin: new Set<Permission>([
    "room:view",
    "room:create",
    "room:delete",
    "message:send",
    "message:pin",
    "ai:invoke",
    "ai:cancel_any",
    "whisper:use",
    "branch:use",
    "rag:upload",
    "rag:delete",
    "artifact:create",
    "persona:create",
    "key:manage_personal",
    "key:manage_workspace",
    "mcp:manage_personal",
    "mcp:manage_workspace",
    "mcp:approve_mutating",
    "invite:manage",
    "member:manage",
    "workspace:settings",
    "audit:view",
  ]),
  owner: new Set<Permission>([
    "room:view",
    "room:create",
    "room:delete",
    "message:send",
    "message:pin",
    "ai:invoke",
    "ai:cancel_any",
    "whisper:use",
    "branch:use",
    "rag:upload",
    "rag:delete",
    "artifact:create",
    "persona:create",
    "key:manage_personal",
    "key:manage_workspace",
    "mcp:manage_personal",
    "mcp:manage_workspace",
    "mcp:approve_mutating",
    "invite:manage",
    "member:manage",
    "workspace:settings",
    "audit:view",
    "workspace:delete",
  ]),
};

export function hasPermission(role: Role, permission: Permission): boolean {
  return ROLE_PERMISSIONS[role]?.has(permission) ?? false;
}

export function isRoleAtLeast(role: Role, minimum: Role): boolean {
  return ROLE_RANK[role] >= ROLE_RANK[minimum];
}

export function effectiveRole(workspaceRole: Role, roomRole?: Role | null): Role {
  if (!roomRole) return workspaceRole;
  return ROLE_RANK[roomRole] > ROLE_RANK[workspaceRole] ? roomRole : workspaceRole;
}

export function canCancelStream(role: Role, actorUserId: string, invokerUserId: string): boolean {
  return actorUserId === invokerUserId || hasPermission(role, "ai:cancel_any");
}

export function canApproveToolExecution(
  role: Role,
  requiredRole: Role = "admin",
): boolean {
  return hasPermission(role, "mcp:approve_mutating") && isRoleAtLeast(role, requiredRole);
}

export function canAccessConnector(
  actorUserId: string,
  actorRole: Role,
  connectorOwnerUserId: string | null,
): boolean {
  if (connectorOwnerUserId === null) {
    return isRoleAtLeast(actorRole, "member");
  }
  return connectorOwnerUserId === actorUserId;
}

export function canManageByokKey(
  actorUserId: string,
  actorRole: Role,
  keyOwnerUserId: string | null,
): boolean {
  if (keyOwnerUserId === null) {
    return hasPermission(actorRole, "key:manage_workspace");
  }
  return keyOwnerUserId === actorUserId && hasPermission(actorRole, "key:manage_personal");
}

export function getRbacMatrixSnapshot(): Record<Role, Permission[]> {
  return {
    owner: Array.from(ROLE_PERMISSIONS.owner),
    admin: Array.from(ROLE_PERMISSIONS.admin),
    member: Array.from(ROLE_PERMISSIONS.member),
    guest: Array.from(ROLE_PERMISSIONS.guest),
  };
}
