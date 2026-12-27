import type * as T from "./interride-api";
import { ApiFailure, type AdminApi } from "./contract";

/** The API no longer accepts this sign-in. */
export class SignedOut extends Error {}

const TIMEOUT_MS = 15_000;

/** Headers that say whose call this is (`callerHeaders`). */
type Caller = Record<string, string>;
type Query = Record<string, string | number | boolean | undefined>;

async function send(base: string, token: string | null, method: string, path: string, options: { query?: Query; body?: unknown; caller?: Caller } = {}) {
  const url = new URL(base + path);
  for (const [k, v] of Object.entries(options.query ?? {})) if (v !== undefined && v !== "") url.searchParams.set(k, String(v));
  let response: Response;
  try {
    response = await fetch(url, {
      method,
      cache: "no-store",
      signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: {
        ...options.caller,
        ...(token && { authorization: `Bearer ${token}` }),
        // A form names its own type, with the boundary between its parts.
        ...(options.body !== undefined && !(options.body instanceof FormData) && { "content-type": "application/json" }),
      },
      body: options.body === undefined || options.body instanceof FormData ? options.body : JSON.stringify(options.body),
    });
  } catch {
    // A change may have been saved even though its answer was lost.
    throw new ApiFailure(method === "GET" ? "The InterRide API did not answer. Try again shortly." : "The InterRide API did not answer, so this may or may not have been saved. Reload the page and check before you try again.", 503);
  }
  if (response.ok) return response;
  const refusal = (await response.json().catch(() => null)) as Partial<T.ApiError> | null;
  if (response.status === 401 && token) throw new SignedOut();
  const message = refusal?.error?.message ?? "The InterRide API could not complete this request.";
  const fields = Object.values(refusal?.error?.fields ?? {});
  throw new ApiFailure(fields.length ? `${message} ${fields.join(" ")}` : message, response.status, refusal?.error?.code);
}

export async function login(base: string, request: T.AdminLoginRequest, caller?: Caller): Promise<T.AdminSession> {
  return (await send(base, null, "POST", "/admin/auth/login", { body: request, caller })).json();
}

export async function me(base: string, token: string, caller?: Caller): Promise<T.Admin> {
  return (await send(base, token, "GET", "/admin/me", { caller })).json();
}

export function httpApi(base: string, token: string, caller?: Caller): AdminApi {
  const read = async <R>(path: string, query?: object): Promise<R> =>
    (await send(base, token, "GET", `/admin${path}`, { query: query as Query, caller })).json();
  const change = async (method: "POST" | "PATCH" | "DELETE", path: string, body?: unknown) => {
    await send(base, token, method, `/admin${path}`, { body, caller });
  };
  const ask = async <R>(path: string, body?: unknown): Promise<R> => (await send(base, token, "POST", `/admin${path}`, { body, caller })).json();
  const create = async (path: string, body: unknown) => (await ask<{ id: string }>(path, body)).id;
  const readOne = async <R>(path: string, id: string): Promise<R | null> => {
    try {
      return await read<R>(`${path}/${encodeURIComponent(id)}`);
    } catch (error) {
      // An id that is not a UUID is refused as invalid; to the reader it is simply not there.
      if (error instanceof ApiFailure && (error.status === 404 || error.status === 400)) return null;
      throw error;
    }
  };
  const at = (path: string, id: string, action = "") => `${path}/${encodeURIComponent(id)}${action}`;

  return {
    overview: () => read("/overview"),
    analytics: (from, to) => read("/analytics", { from, to }),
    advancedAnalytics: (from, to) => read("/analytics/advanced", { from, to }),
    search: (q) => read("/search", { q }),
    exportList: (list, query) => send(base, token, "GET", `/admin${at("/exports", list)}`, { query, caller }),
    customers: (query) => read("/customers", query),
    drivers: (query) => read("/drivers", query),
    users: (query) => read("/users", query),
    user: (id) => readOne("/users", id),
    notes: (id) => read(at("/users", id, "/notes")),
    addNote: (id, body) => change("POST", at("/users", id, "/notes"), { body }),
    suspendUser: (id, reason) => change("POST", at("/users", id, "/suspend"), { reason }),
    reactivateUser: (id) => change("POST", at("/users", id, "/reactivate")),
    decideDriver: (id, request) => change("POST", at("/users", id, "/driver-decision"), request),
    vehicles: (query) => read("/vehicles", query),
    vehicle: (id) => readOne("/vehicles", id),
    decideVehicle: (id, request) => change("POST", at("/vehicles", id, "/decision"), request),
    file: (id) => send(base, token, "GET", `/admin${at("/files", id)}`, { caller }),
    uploadFile: (file) => {
      const form = new FormData();
      form.set("file", file);
      return ask("/files", form);
    },
    trips: (query) => read("/trips", query),
    trip: (id) => readOne("/trips", id),
    tripTimeline: (id) => read(at("/trips", id, "/timeline")),
    tracker: () => read("/tracker"),
    trail: (id) => read(at("/tracker", id, "/trail")),
    cancelTrip: (id, reason) => change("POST", at("/trips", id, "/cancel"), { reason }),
    negotiations: (query) => read("/negotiations", query),
    negotiation: (id) => readOne("/negotiations", id),
    bookings: (query) => read("/bookings", query),
    booking: (id) => readOne("/bookings", id),
    bookingTimeline: (id) => read(at("/bookings", id, "/timeline")),
    resolveDispute: (id, request) => change("POST", at("/bookings", id, "/resolve-dispute"), request),
    payments: (query) => read("/payments", query),
    payment: (id) => readOne("/payments", id),
    refundPayment: (id, request) => change("POST", at("/payments", id, "/refund"), request),
    refunds: (query) => read("/refunds", query),
    resolveRefund: (id, request) => change("POST", at("/refunds", id, "/resolve"), request),
    settlements: (query) => read("/settlements", query),
    releaseSettlements: (ids) => ask("/settlements/release-many", { ids }),
    releaseSettlement: (id) => change("POST", at("/settlements", id, "/release")),
    holdSettlement: (id, reason) => change("POST", at("/settlements", id, "/hold"), { reason }),
    unholdSettlement: (id) => change("POST", at("/settlements", id, "/unhold")),
    ledger: (query) => read("/ledger", query),
    reconciliation: (from, to) => read("/reconciliation", { from, to }),
    tickets: (query) => read("/tickets", query),
    ticket: (id) => readOne("/tickets", id),
    updateTicket: (id, request) => change("PATCH", at("/tickets", id), request),
    addTicketNote: (id, body) => change("POST", at("/tickets", id, "/notes"), { body }),
    settings: () => read("/settings"),
    saveSettings: (settings) => change("PATCH", "/settings", settings),
    audit: (query) => read("/audit", query),
    changes: (query) => read("/changes", query),
    admins: (query) => read("/admins", query),
    createAdmin: (request) => change("POST", "/admins", request),
    updateAdmin: (id, request) => change("PATCH", at("/admins", id), request),
    roles: () => read("/roles"),
    adminSessions: (id) => read(at("/admins", id, "/sessions")),
    signOutAdmin: (id) => change("POST", at("/admins", id, "/sign-out")),
    logout: () => change("POST", "/auth/logout"),
    startTwoStep: () => ask("/me/two-step"),
    confirmTwoStep: (code) => change("POST", "/me/two-step/confirm", { code }),
    stopTwoStep: (code) => change("POST", "/me/two-step/off", { code }),
    kycCases: (query) => read("/kyc", query),
    kycCase: (id) => readOne("/kyc", id),
    runCheck: (id, type) => change("POST", at("/kyc", id, "/checks"), { type }),
    assignKyc: (id, adminId) => change("POST", at("/kyc", id, "/assign"), { adminId }),
    decideKyc: (id, request) => change("POST", at("/kyc", id, "/decision"), request),
    expiring: (query) => read("/expiring", query),
    companies: (query) => read("/companies", query),
    company: (id) => readOne("/companies", id),
    createCompany: (request) => create("/companies", request),
    updateCompany: (id, request) => change("PATCH", at("/companies", id), request),
    addCompanyDriver: (id, userId) => change("POST", at("/companies", id, "/drivers"), { userId }),
    removeCompanyDriver: (id, userId) => change("DELETE", at(at("/companies", id, "/drivers"), userId)),
    buses: (query) => read("/buses", query),
    bus: (id) => readOne("/buses", id),
    createBus: (request) => create("/buses", request),
    updateBus: (id, request) => change("PATCH", at("/buses", id), request),
    decideBus: (id, request) => change("POST", at("/buses", id, "/decision"), request),
    terminals: (query) => read("/terminals", query),
    terminal: (id) => readOne("/terminals", id),
    createTerminal: (request) => create("/terminals", request),
    updateTerminal: (id, request) => change("PATCH", at("/terminals", id), request),
    schedules: (query) => read("/schedules", query),
    createSchedule: (request) => change("POST", "/schedules", request),
    updateSchedule: (id, request) => change("PATCH", at("/schedules", id), request),
    deleteSchedule: (id) => change("DELETE", at("/schedules", id)),
    cities: async () => ((await (await send(base, null, "GET", "/config", { caller })).json()) as T.PublicConfig).cities,
    wallets: (query) => read("/wallets", query),
    walletsSummary: () => read("/wallets/summary"),
    wallet: (id) => readOne("/wallets", id),
    walletEntries: (id, query) => read(at("/wallets", id, "/entries"), query),
    requestWalletChange: (id, request) => change("POST", at("/wallets", id, "/changes"), request),
    freezeWallet: (id, reason) => change("POST", at("/wallets", id, "/freeze"), { reason }),
    unfreezeWallet: (id) => change("POST", at("/wallets", id, "/unfreeze")),
    approvals: (query) => read("/approvals", query),
    approve: (id, note) => change("POST", at("/approvals", id, "/approve"), { note }),
    decline: (id, note) => change("POST", at("/approvals", id, "/decline"), { note }),
    promotions: (query) => read("/promotions", query),
    createPromotion: (request) => change("POST", "/promotions", request),
    updatePromotion: (id, request) => change("PATCH", at("/promotions", id), request),
    paymentsSummary: (from, to) => read("/payments/summary", { from, to }),
    chargebacks: (query) => read("/chargebacks", query),
    updateChargeback: (id, request) => change("PATCH", at("/chargebacks", id), request),
    reviews: (query) => read("/reviews", query),
    hideReview: (id, reason) => change("POST", at("/reviews", id, "/hide"), { reason }),
    showReview: (id) => change("POST", at("/reviews", id, "/show")),
    riskFlags: (query) => read("/risk-flags", query),
    decideRiskFlag: (id, status, note) => change("POST", at("/risk-flags", id, "/decision"), { status, note }),
    announcements: (query) => read("/announcements", query),
    sendAnnouncement: (request) => change("POST", "/announcements", request),
  };
}
