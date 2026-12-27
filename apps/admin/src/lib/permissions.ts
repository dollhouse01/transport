import type { AdminRole } from "@/lib/api/interride-api";

/**
 * The role table of the API contract (API.md, "Admin"). It only decides what the
 * console shows; the API checks every request itself.
 */
export type Permission =
  | "users.write"
  /** KYC, driver and vehicle decisions, companies, buses, terminals, timetable, expiring papers, risk and files. */
  | "verification.read" | "verification.write"
  | "reviews.read"
  | "tickets.read"
  /** Cancel trips, decide disputes, work on tickets, hide reviews, send announcements. */
  | "support.write"
  /** Payments, refunds, chargebacks, payouts, ledger, wallets, approvals and promotions. */
  | "payments.read" | "payments.write"
  /** Ask for a change to a wallet, which someone else then approves. */
  | "wallets.ask"
  | "settings.write" | "admins" | "audit";

const GRANTS: Record<Exclude<AdminRole, "super_admin">, readonly Permission[]> = {
  verifier: ["verification.read", "verification.write", "reviews.read"],
  support: ["users.write", "verification.read", "reviews.read", "tickets.read", "support.write", "payments.read", "wallets.ask"],
  finance: ["tickets.read", "payments.read", "payments.write", "wallets.ask"],
};

export const can = (role: AdminRole, permission: Permission) => role === "super_admin" || GRANTS[role].includes(permission);

export const ROLE_LABELS: Record<AdminRole, string> = {
  super_admin: "Super admin",
  verifier: "Verification officer",
  finance: "Finance officer",
  support: "Support agent",
};
