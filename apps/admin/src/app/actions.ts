"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { ApiFailure, type AdminApi } from "@/lib/api/contract";
import { demoAdmins } from "@/lib/api/demo/seed";
import { login, SignedOut } from "@/lib/api/http";
import type { AdminRole, VerificationDecisionRequest } from "@/lib/api/interride-api";
import { parseNaira } from "@/lib/format";
import { ROLE_LABELS } from "@/lib/permissions";
import { dataSource, endSession, requireSession, startSession } from "@/lib/session";
import { readSettings } from "@/lib/settings-rules";
import { TICKET_PRIORITIES, TICKET_STATUSES } from "@/lib/statuses";

export interface ActionState {
  error?: string;
  /** When the last success happened; changes each time. */
  done?: number;
}
type Action = (state: ActionState, form: FormData) => Promise<ActionState>;

const text = (form: FormData, name: string) => {
  const value = form.get(name);
  return typeof value === "string" ? value.trim() : "";
};

function choice<T extends string>(form: FormData, name: string, allowed: readonly T[]): T {
  const value = text(form, name) as T;
  if (!allowed.includes(value)) throw new ApiFailure("Choose one of the listed options.", 400);
  return value;
}

function naira(form: FormData, name: string) {
  const kobo = parseNaira(text(form, name));
  if (kobo === null || kobo <= 0) throw new ApiFailure("Enter an amount in naira, for example 12000.", 400);
  return kobo;
}

async function run(work: (api: AdminApi) => Promise<void>): Promise<ActionState> {
  const { api } = await requireSession();
  try {
    await work(api);
  } catch (error) {
    if (error instanceof SignedOut) redirect("/login?expired=1");
    if (error instanceof ApiFailure) return { error: error.message };
    console.error("Admin action failed", error);
    return { error: "Something went wrong. Reload the page and check the record before you try again." };
  }
  revalidatePath("/", "layout");
  return { done: Date.now() };
}

function decision(form: FormData): VerificationDecisionRequest {
  const value = choice(form, "decision", ["approve", "reject", "request_update", "suspend"] as const);
  return value === "approve" ? { decision: value } : { decision: value, reason: text(form, "reason") };
}

export const decideDriver: Action = async (_, form) => run(async (api) => api.decideDriver(text(form, "id"), decision(form)));
export const decideVehicle: Action = async (_, form) => run(async (api) => api.decideVehicle(text(form, "id"), decision(form)));
export const suspendUser: Action = async (_, form) => run((api) => api.suspendUser(text(form, "id"), text(form, "reason")));
export const reactivateUser: Action = async (_, form) => run((api) => api.reactivateUser(text(form, "id")));
export const cancelTrip: Action = async (_, form) => run((api) => api.cancelTrip(text(form, "id"), text(form, "reason")));

export const completeDispute: Action = async (_, form) =>
  run((api) => api.resolveDispute(text(form, "id"), { outcome: "complete", note: text(form, "reason") }));
export const refundDispute: Action = async (_, form) =>
  run(async (api) => api.resolveDispute(text(form, "id"), { outcome: "refund", refundKobo: naira(form, "amount"), note: text(form, "reason") }));

export const refundPayment: Action = async (_, form) =>
  run(async (api) => api.refundPayment(text(form, "id"), { amountKobo: naira(form, "amount"), reason: text(form, "reason") }));
export const resolveRefund: Action = async (_, form) =>
  run(async (api) => api.resolveRefund(text(form, "id"), { outcome: choice(form, "outcome", ["refunded", "retry"] as const) }));
export const releaseSettlement: Action = async (_, form) => run((api) => api.releaseSettlement(text(form, "id")));
export const holdSettlement: Action = async (_, form) => run((api) => api.holdSettlement(text(form, "id"), text(form, "reason")));
export const unholdSettlement: Action = async (_, form) => run((api) => api.unholdSettlement(text(form, "id")));

export const updateTicket: Action = async (_, form) =>
  run(async (api) => {
    const status = choice(form, "status", TICKET_STATUSES);
    const resolution = text(form, "resolution");
    if (status === "resolved" && !resolution) throw new ApiFailure("Say how this was resolved. The user will see it.", 400);
    await api.updateTicket(text(form, "id"), { status, priority: choice(form, "priority", TICKET_PRIORITIES), ...(resolution && { resolution }) });
  });
export const assignTicketToMe: Action = async (_, form) => {
  const { admin } = await requireSession();
  return run((api) => api.updateTicket(text(form, "id"), { assignedToId: admin.id }));
};
export const addTicketNote: Action = async (_, form) => run((api) => api.addTicketNote(text(form, "id"), text(form, "body")));

export const saveSettings: Action = async (_, form) => {
  const settings = readSettings(form);
  return typeof settings === "string" ? { error: settings } : run((api) => api.saveSettings(settings));
};

const ROLES = Object.keys(ROLE_LABELS) as AdminRole[];

export const createAdmin: Action = async (_, form) =>
  run(async (api) => {
    // Not trimmed: spaces in a password are part of it.
    const password = String(form.get("password") ?? "");
    if (password.length < 12) throw new ApiFailure("The password needs at least 12 characters.", 400);
    await api.createAdmin({ name: text(form, "name"), email: text(form, "email").toLowerCase(), password, role: choice(form, "role", ROLES) });
  });
export const setAdminRole: Action = async (_, form) => run(async (api) => api.updateAdmin(text(form, "id"), { role: choice(form, "role", ROLES) }));
export const setAdminActive: Action = async (_, form) => run((api) => api.updateAdmin(text(form, "id"), { active: text(form, "active") === "true" }));

export const signIn: Action = async (_, form) => {
  const source = dataSource();
  if (source.kind === "none") return { error: "This console is not connected to the InterRide API yet." };
  if (source.kind === "demo") {
    const admin = demoAdmins().find((a) => a.id === text(form, "admin"));
    if (!admin) return { error: "Choose a role." };
    await startSession(admin.id, new Date(Date.now() + 8 * 60 * 60 * 1000));
  } else {
    try {
      const session = await login(source.url, { email: text(form, "email"), password: String(form.get("password") ?? "") });
      await startSession(session.accessToken, new Date(session.accessTokenExpiresAt));
    } catch (error) {
      if (error instanceof ApiFailure) return { error: error.message };
      throw error;
    }
  }
  redirect("/");
};

export async function signOut() {
  await endSession();
  redirect("/login");
}
