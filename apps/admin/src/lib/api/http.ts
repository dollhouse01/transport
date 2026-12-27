import type * as T from "./interride-api";
import { ApiFailure, type AdminApi } from "./contract";

/** The API no longer accepts this sign-in. */
export class SignedOut extends Error {}

const TIMEOUT_MS = 15_000;

type Query = Record<string, string | number | boolean | undefined>;

async function send(base: string, token: string | null, method: string, path: string, options: { query?: Query; body?: unknown } = {}) {
  const url = new URL(base + path);
  for (const [k, v] of Object.entries(options.query ?? {})) if (v !== undefined && v !== "") url.searchParams.set(k, String(v));
  let response: Response;
  try {
    response = await fetch(url, {
      method,
      cache: "no-store",
      signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: {
        ...(token && { authorization: `Bearer ${token}` }),
        ...(options.body !== undefined && { "content-type": "application/json" }),
      },
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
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
  throw new ApiFailure(fields.length ? `${message} ${fields.join(" ")}` : message, response.status);
}

export async function login(base: string, request: T.AdminLoginRequest): Promise<T.AdminSession> {
  return (await send(base, null, "POST", "/admin/auth/login", { body: request })).json();
}

export async function me(base: string, token: string): Promise<T.Admin> {
  return (await send(base, token, "GET", "/admin/me")).json();
}

export function httpApi(base: string, token: string): AdminApi {
  const read = async <R>(path: string, query?: object): Promise<R> =>
    (await send(base, token, "GET", `/admin${path}`, { query: query as Query })).json();
  const change = async (method: "POST" | "PATCH", path: string, body?: unknown) => {
    await send(base, token, method, `/admin${path}`, { body });
  };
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
    users: (query) => read("/users", query),
    user: (id) => readOne("/users", id),
    suspendUser: (id, reason) => change("POST", at("/users", id, "/suspend"), { reason }),
    reactivateUser: (id) => change("POST", at("/users", id, "/reactivate")),
    decideDriver: (id, request) => change("POST", at("/users", id, "/driver-decision"), request),
    vehicles: (query) => read("/vehicles", query),
    decideVehicle: (id, request) => change("POST", at("/vehicles", id, "/decision"), request),
    file: (id) => send(base, token, "GET", `/admin${at("/files", id)}`),
    trips: (query) => read("/trips", query),
    trip: (id) => readOne("/trips", id),
    cancelTrip: (id, reason) => change("POST", at("/trips", id, "/cancel"), { reason }),
    negotiations: (query) => read("/negotiations", query),
    negotiation: (id) => readOne("/negotiations", id),
    bookings: (query) => read("/bookings", query),
    booking: (id) => readOne("/bookings", id),
    resolveDispute: (id, request) => change("POST", at("/bookings", id, "/resolve-dispute"), request),
    payments: (query) => read("/payments", query),
    payment: (id) => readOne("/payments", id),
    refundPayment: (id, request) => change("POST", at("/payments", id, "/refund"), request),
    refunds: (query) => read("/refunds", query),
    resolveRefund: (id, request) => change("POST", at("/refunds", id, "/resolve"), request),
    settlements: (query) => read("/settlements", query),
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
    admins: (query) => read("/admins", query),
    createAdmin: (request) => change("POST", "/admins", request),
    updateAdmin: (id, request) => change("PATCH", at("/admins", id), request),
  };
}
