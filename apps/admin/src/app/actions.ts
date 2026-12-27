"use server";

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { ApiFailure, type AdminApi } from "@/lib/api/contract";
import { demoAdmin } from "@/lib/api/demo/api";
import { login, SignedOut } from "@/lib/api/http";
import type { AdminRole, CompanyRequest, TerminalRequest, VerificationDecisionRequest } from "@/lib/api/interride-api";
import { callerHeaders } from "@/lib/caller";
import { formatNumber, isDate, label, parseNaira, today } from "@/lib/format";
import { ROLE_LABELS } from "@/lib/permissions";
import { qrPath } from "@/lib/qr";
import { dataSource, endSession, requireSession, startSession } from "@/lib/session";
import { readSettings } from "@/lib/settings-rules";
import { AUDIENCES, CHECK_TYPES, COMPANY_DOCUMENTS, SERVICE_STATUSES, TICKET_PRIORITIES, TICKET_STATUSES } from "@/lib/statuses";

export interface ActionState {
  error?: string;
  /** When the last success happened; changes each time. */
  done?: number;
  /** What to say about it, when "Saved" is not enough. */
  message?: string;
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

function whole(form: FormData, name: string, what: string, min: number, max: number) {
  const typed = text(form, name);
  const value = typed === "" ? NaN : Number(typed);
  if (!Number.isInteger(value) || value < min || value > max) throw new ApiFailure(`${what} must be a whole number from ${formatNumber(min)} to ${formatNumber(max)}.`, 400);
  return value;
}

function date(form: FormData, name: string, what: string) {
  const value = text(form, name);
  if (!isDate(value)) throw new ApiFailure(`Choose a date for ${what}.`, 400);
  return value;
}

/** Work may answer with something to tell the administrator. */
async function run(work: (api: AdminApi) => Promise<string | void>): Promise<ActionState> {
  const { api } = await requireSession();
  let message: string | void;
  try {
    message = await work(api);
  } catch (error) {
    if (error instanceof SignedOut) redirect("/login?expired=1");
    if (error instanceof ApiFailure) return { error: error.message };
    console.error("Admin action failed", error);
    return { error: "Something went wrong. Reload the page and check the record before you try again." };
  }
  revalidatePath("/", "layout");
  return { done: Date.now(), ...(message && { message }) };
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
  run(async (api) => {
    const id = text(form, "id");
    await api.refundPayment(id, { amountKobo: naira(form, "amount"), reason: text(form, "reason"), to: choice(form, "to", ["original", "wallet"] as const) });
    if ((await api.payment(id))?.waitingApproval) return "This refund is above the limit, so it waits for a second administrator to approve it.";
  });
export const resolveRefund: Action = async (_, form) =>
  run(async (api) => api.resolveRefund(text(form, "id"), { outcome: choice(form, "outcome", ["refunded", "retry"] as const) }));
export const releaseSettlement: Action = async (_, form) => run((api) => api.releaseSettlement(text(form, "id")));
export const holdSettlement: Action = async (_, form) => run((api) => api.holdSettlement(text(form, "id"), text(form, "reason")));
export const unholdSettlement: Action = async (_, form) => run((api) => api.unholdSettlement(text(form, "id")));

export const releaseSettlements: Action = async (_, form) =>
  run(async (api) => {
    const ids = form.getAll("ids").map(String);
    if (!ids.length) throw new ApiFailure("Tick the payouts to release first.", 400);
    const { results } = await api.releaseSettlements(ids);
    const refused = results.filter((r) => r.error);
    if (refused.length) return `${results.length - refused.length} released, ${refused.length} refused: ${[...new Set(refused.map((r) => r.error))].join(" ")}`;
  });
export const updateChargeback: Action = async (_, form) =>
  run(async (api) => api.updateChargeback(text(form, "id"), { status: choice(form, "status", ["submitted", "won", "lost"] as const), ...(text(form, "reason") && { note: text(form, "reason") }) }));

export const requestWalletChange: Action = async (_, form) =>
  run(async (api) => {
    const bucket = choice(form, "bucket", ["credit", "balance"] as const);
    const sign = choice(form, "direction", ["add", "take"] as const) === "add" ? 1 : -1;
    const expiresOn = text(form, "expiresOn");
    if (bucket === "credit" && sign > 0 && expiresOn && expiresOn <= today()) throw new ApiFailure("The credit has to expire after today.", 400);
    await api.requestWalletChange(text(form, "id"), { bucket, amountKobo: sign * naira(form, "amount"), note: text(form, "note"), ...(bucket === "credit" && sign > 0 && expiresOn && { expiresOn }) });
  });
export const freezeWallet: Action = async (_, form) => run((api) => api.freezeWallet(text(form, "id"), text(form, "reason")));
export const unfreezeWallet: Action = async (_, form) => run((api) => api.unfreezeWallet(text(form, "id")));
export const approve: Action = async (_, form) => run((api) => api.approve(text(form, "id"), text(form, "note") || undefined));
export const decline: Action = async (_, form) => run((api) => api.decline(text(form, "id"), text(form, "reason")));

/** A date as the moment it starts, or ends, in Nigeria. */
const lagos = (day: string, time: string) => new Date(`${day}T${time}+01:00`).toISOString();

export const createPromotion: Action = async (_, form) =>
  run(async (api) => {
    const code = text(form, "code").toUpperCase();
    if (!/^[A-Z0-9]{4,20}$/.test(code)) throw new ApiFailure("The code needs 4 to 20 letters and digits, without spaces.", 400);
    const [from, to] = [date(form, "from", "the first day"), date(form, "to", "the last day")];
    if (to < from) throw new ApiFailure("The last day comes before the first day.", 400);
    await api.createPromotion({
      code, description: text(form, "description"), creditKobo: naira(form, "amount"), creditValidDays: whole(form, "validDays", "Credit lasts", 1, 365), startsAt: lagos(from, "00:00:00"), endsAt: lagos(to, "23:59:59"),
      usageLimit: text(form, "limit") ? whole(form, "limit", "The limit", 1, 1_000_000) : null, newCustomersOnly: form.has("newCustomersOnly"),
    });
  });
export const setPromotionActive: Action = async (_, form) => run((api) => api.updatePromotion(text(form, "id"), { active: text(form, "active") === "true" }));

// KYC -----------------------------------------------------------------------------------
export const runCheck: Action = async (_, form) =>
  run(async (api) => {
    const id = text(form, "id");
    const type = choice(form, "type", CHECK_TYPES);
    await api.runCheck(id, type);
    const answer = (await api.kycCase(id))?.checks.find((c) => c.type === type);
    if (answer) return `Answer: ${label(answer.status).toLowerCase()}.`;
  });
export const assignKyc: Action = async (_, form) => {
  const { admin } = await requireSession();
  return run((api) => api.assignKyc(text(form, "id"), text(form, "to") === "nobody" ? null : admin.id));
};
export const decideKyc: Action = async (_, form) => run(async (api) => api.decideKyc(text(form, "id"), decision(form)));

// Bus companies ---------------------------------------------------------------------------
const HOUR = /^([01]\d|2[0-3]):[0-5]\d$/;
function clock(form: FormData, name: string, what: string) {
  const value = text(form, name);
  if (!HOUR.test(value)) throw new ApiFailure(`Give a time for ${what}, for example 06:30.`, 400);
  return value;
}
const directors = (form: FormData) =>
  text(form, "directors").split("\n").map((line) => line.trim()).filter(Boolean).map((line) => {
    const [name, phone] = line.split(",").map((part) => part.trim());
    return { name: name!, ...(phone && { phone }) };
  });
const company = (form: FormData): CompanyRequest => ({
  name: text(form, "name"), rcNumber: text(form, "rcNumber").toUpperCase().replace(/\s/g, ""), phone: text(form, "phone"), email: text(form, "email").toLowerCase(), cityId: text(form, "cityId"), address: text(form, "address"),
  contactName: text(form, "contactName"), directors: directors(form),
});

/** Goes to the new record once it exists. */
async function runAndOpen(path: string, work: (api: AdminApi) => Promise<string>): Promise<ActionState> {
  let id = "";
  const state = await run(async (api) => { id = await work(api); });
  if (state.done) redirect(`${path}/${encodeURIComponent(id)}`);
  return state;
}

export const createCompany: Action = async (_, form) => runAndOpen("/companies", (api) => api.createCompany(company(form)));
export const updateCompany: Action = async (_, form) =>
  run(async (api) => {
    const id = text(form, "id");
    const now = await api.company(id);
    const next = company(form);
    // A new name or RC number sends the company back to review, so only what changed is sent.
    const before = now && { ...now, cityId: now.city.id };
    const changed = Object.entries(next).filter(([k, v]) => JSON.stringify(before?.[k as keyof typeof before]) !== JSON.stringify(v));
    if (changed.length) await api.updateCompany(id, Object.fromEntries(changed));
  });
export const addCompanyPaper: Action = async (_, form) =>
  run(async (api) => {
    const file = form.get("file");
    if (!(file instanceof File) || !file.size) throw new ApiFailure("Choose a file.", 400);
    if (file.size > 10 * 1024 * 1024) throw new ApiFailure("The file is larger than 10 MB.", 400);
    const type = choice(form, "type", COMPANY_DOCUMENTS);
    const expiresOn = text(form, "expiresOn");
    const id = text(form, "id");
    const now = await api.company(id);
    if (!now) throw new ApiFailure("This company was not found.", 404);
    const saved = await api.uploadFile(file);
    // The whole list is replaced; a newer paper of the same kind takes the older one's place.
    const kept = now.documents.filter((d) => type === "other" || d.type !== type).map((d) => ({ type: d.type, fileId: d.fileId, ...(d.expiresOn && { expiresOn: d.expiresOn }) }));
    await api.updateCompany(id, { documents: [...kept, { type, fileId: saved.id, ...(expiresOn && { expiresOn }) }] });
  });
export const addCompanyDriver: Action = async (_, form) =>
  run(async (api) => {
    const found = await api.drivers({ q: text(form, "phone"), pageSize: 2 });
    if (found.total !== 1) throw new ApiFailure(found.total ? "More than one driver matches. Type the whole phone number." : "No driver has this phone number. They have to apply to drive in the app first.", 404);
    await api.addCompanyDriver(text(form, "id"), found.items[0]!.id);
  });
export const removeCompanyDriver: Action = async (_, form) => run((api) => api.removeCompanyDriver(text(form, "id"), text(form, "userId")));

const bus = (form: FormData) => ({
  plateNumber: text(form, "plateNumber").toUpperCase(), make: text(form, "make"), model: text(form, "model"), year: whole(form, "year", "The year", 1980, new Date().getFullYear() + 1), seats: whole(form, "seats", "Seats", 5, 80),
  airConditioned: form.has("airConditioned"), insuranceExpiresOn: date(form, "insuranceExpiresOn", "the insurance"), roadworthinessExpiresOn: date(form, "roadworthinessExpiresOn", "the roadworthiness certificate"),
});
export const createBus: Action = async (_, form) => runAndOpen("/buses", async (api) => api.createBus({ ...bus(form), companyId: text(form, "companyId") }));
export const updateBus: Action = async (_, form) => run(async (api) => api.updateBus(text(form, "id"), { ...bus(form), service: choice(form, "service", SERVICE_STATUSES) }));
export const decideBus: Action = async (_, form) => run(async (api) => api.decideBus(text(form, "id"), decision(form)));

function terminal(form: FormData): TerminalRequest {
  const at = text(form, "place") ? text(form, "place").split(",").map(Number) : null;
  if (at && (at.length !== 2 || at.some((n) => !Number.isFinite(n)) || at[0]! < 4 || at[0]! > 14 || at[1]! < 2 || at[1]! > 15)) throw new ApiFailure("Write the position as latitude, longitude inside Nigeria, for example 9.0765, 7.3986.", 400);
  return {
    name: text(form, "name"), cityId: text(form, "cityId"), address: text(form, "address"), opensAt: clock(form, "opensAt", "opening"), closesAt: clock(form, "closesAt", "closing"), companyIds: form.getAll("companyIds").map(String),
    ...(text(form, "phone") && { phone: text(form, "phone") }), ...(at && { lat: at[0]!, lng: at[1]! }), active: !form.has("closed"),
  };
}
export const createTerminal: Action = async (_, form) => runAndOpen("/terminals", async (api) => api.createTerminal(terminal(form)));
export const updateTerminal: Action = async (_, form) => run(async (api) => api.updateTerminal(text(form, "id"), terminal(form)));

const weekdays = (form: FormData) => {
  const days = form.getAll("days").map(Number).filter((d) => d >= 1 && d <= 7);
  if (!days.length) throw new ApiFailure("Choose at least one day.", 400);
  return days;
};
export const createSchedule: Action = async (_, form) =>
  run(async (api) => {
    const [fromTerminalId, toTerminalId] = [text(form, "fromTerminalId"), text(form, "toTerminalId")];
    if (fromTerminalId === toTerminalId) throw new ApiFailure("Choose two different terminals.", 400);
    const minutes = whole(form, "hours", "Hours", 0, 48) * 60 + whole(form, "minutes", "Minutes", 0, 59);
    if (!minutes) throw new ApiFailure("Give the journey time.", 400);
    await api.createSchedule({
      companyId: text(form, "companyId"), fromTerminalId, toTerminalId, busId: text(form, "busId") || null, days: weekdays(form), departsAt: clock(form, "departsAt", "departure"), durationMinutes: minutes, farePerSeatKobo: naira(form, "fare"),
    });
  });
export const updateSchedule: Action = async (_, form) =>
  run(async (api) => api.updateSchedule(text(form, "id"), { departsAt: clock(form, "departsAt", "departure"), farePerSeatKobo: naira(form, "fare"), days: weekdays(form) }));
export const setScheduleActive: Action = async (_, form) => run((api) => api.updateSchedule(text(form, "id"), { active: text(form, "active") === "true" }));
export const deleteSchedule: Action = async (_, form) => run((api) => api.deleteSchedule(text(form, "id")));

// Care and safety ---------------------------------------------------------------------------
export const addNote: Action = async (_, form) => run((api) => api.addNote(text(form, "id"), text(form, "body")));
export const hideReview: Action = async (_, form) => run((api) => api.hideReview(text(form, "id"), text(form, "reason")));
export const showReview: Action = async (_, form) => run((api) => api.showReview(text(form, "id")));
export const decideRiskFlag: Action = async (_, form) => run(async (api) => api.decideRiskFlag(text(form, "id"), choice(form, "status", ["cleared", "confirmed"] as const), text(form, "reason")));
export const sendAnnouncement: Action = async (_, form) =>
  run(async (api) => api.sendAnnouncement({ title: text(form, "title"), body: text(form, "body"), audience: choice(form, "audience", AUDIENCES) }));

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

export const setAdminPassword: Action = async (_, form) =>
  run(async (api) => {
    const password = String(form.get("password") ?? "");
    if (password.length < 12) throw new ApiFailure("The password needs at least 12 characters.", 400);
    await api.updateAdmin(text(form, "id"), { password });
  });
export const resetTwoStep: Action = async (_, form) => run((api) => api.updateAdmin(text(form, "id"), { resetTwoStep: true }));
export const signOutAdmin: Action = async (_, form) => run((api) => api.signOutAdmin(text(form, "id")));

export interface TwoStepState extends ActionState {
  setup?: { secret: string; qr: { size: number; path: string } };
}
/** Asks for a new secret. Nothing changes until a code made from it is confirmed. */
export async function startTwoStep(): Promise<TwoStepState> {
  const { api } = await requireSession();
  try {
    const { secret, otpauthUrl } = await api.startTwoStep();
    return { setup: { secret, qr: qrPath(otpauthUrl) } };
  } catch (error) {
    if (error instanceof SignedOut) redirect("/login?expired=1");
    if (error instanceof ApiFailure) return { error: error.message };
    throw error;
  }
}
const code = (form: FormData) => text(form, "code").replace(/\s/g, "");
export const confirmTwoStep: Action = async (_, form) => run((api) => api.confirmTwoStep(code(form)));
export const stopTwoStep: Action = async (_, form) => run((api) => api.stopTwoStep(code(form)));

export interface SignInState extends ActionState {
  /** The password was right and a code is still needed. */
  needsCode?: boolean;
}
export async function signIn(_: SignInState, form: FormData): Promise<SignInState> {
  const source = dataSource();
  if (source.kind === "none") return { error: "This console is not connected to the Ride2Geda API yet." };
  if (source.kind === "demo") {
    const admin = demoAdmin(text(form, "admin"));
    if (!admin) return { error: "This role's access has been turned off." };
    await startSession(admin.id, new Date(Date.now() + 8 * 60 * 60 * 1000));
  } else {
    try {
      const session = await login(source.url, { email: text(form, "email"), password: String(form.get("password") ?? ""), ...(code(form) && { code: code(form) }) }, callerHeaders(await headers()));
      await startSession(session.accessToken, new Date(session.accessTokenExpiresAt));
    } catch (error) {
      if (!(error instanceof ApiFailure)) throw error;
      if (error.code === "TWO_STEP_REQUIRED") return { needsCode: true };
      return { error: error.message, needsCode: error.code === "TWO_STEP_INVALID" };
    }
  }
  redirect("/");
}

export async function signOut() {
  try {
    await (await requireSession()).api.logout();
  } catch (error) {
    // The cookie goes whatever the API says; a token it did not hear about ends by itself.
    if (!(error instanceof ApiFailure || error instanceof SignedOut)) throw error;
  }
  await endSession();
  redirect("/login");
}
