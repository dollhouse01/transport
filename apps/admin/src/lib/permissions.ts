import type { AdminRole } from "@/lib/api/interride-api";

/**
 * The role table of the API contract (API.md, "Admin"). It only decides what the
 * console shows; the API checks every request itself.
 */
export type Permission =
  | "users.write"
  | "verification.read" | "verification.write"
  | "tickets.read" | "support.write"
  | "payments.read" | "payments.write"
  | "settings.write" | "admins" | "audit";

const GRANTS: Record<Exclude<AdminRole, "super_admin">, readonly Permission[]> = {
  verifier: ["verification.read", "verification.write"],
  support: ["users.write", "verification.read", "tickets.read", "support.write", "payments.read"],
  finance: ["tickets.read", "payments.read", "payments.write"],
};

export const can = (role: AdminRole, permission: Permission) => role === "super_admin" || GRANTS[role].includes(permission);

export const ROLE_LABELS: Record<AdminRole, string> = {
  super_admin: "Super admin",
  verifier: "Verification officer",
  finance: "Finance officer",
  support: "Support agent",
};
