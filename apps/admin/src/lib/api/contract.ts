import type * as T from "./interride-api";

/** A refusal the person can act on. The message is shown to them as written. */
export class ApiFailure extends Error {
  constructor(message: string, readonly status = 409) {
    super(message);
    this.name = "ApiFailure";
  }
}

export interface ListQuery {
  q?: string;
  status?: string;
  page?: number;
  pageSize?: number;
}

/**
 * The admin endpoints of the InterRide API, one method each. Pages and actions
 * use only this, so sample data and the real API are interchangeable.
 * A detail that does not exist is null.
 */
export interface AdminApi {
  overview(): Promise<T.AdminOverview>;
  analytics(from: string, to: string): Promise<T.Analytics>;

  users(query: ListQuery & { driverStatus?: string; drivers?: boolean }): Promise<T.Page<T.AdminUserRow>>;
  user(id: string): Promise<T.AdminUserDetail | null>;
  suspendUser(id: string, reason: string): Promise<void>;
  reactivateUser(id: string): Promise<void>;
  decideDriver(id: string, request: T.VerificationDecisionRequest): Promise<void>;
  vehicles(query: ListQuery): Promise<T.Page<T.AdminVehicle>>;
  decideVehicle(id: string, request: T.VerificationDecisionRequest): Promise<void>;
  /** The stored document, passed through to the browser. */
  file(id: string): Promise<Response>;

  trips(query: ListQuery & { driverId?: string }): Promise<T.Page<T.AdminTrip>>;
  trip(id: string): Promise<T.AdminTripDetail | null>;
  cancelTrip(id: string, reason: string): Promise<void>;
  negotiations(query: ListQuery & { tripId?: string; userId?: string }): Promise<T.Page<T.AdminNegotiation>>;
  negotiation(id: string): Promise<T.AdminNegotiation | null>;
  bookings(query: ListQuery & { tripId?: string; userId?: string }): Promise<T.Page<T.AdminBooking>>;
  booking(id: string): Promise<T.AdminBookingDetail | null>;
  resolveDispute(bookingId: string, request: T.ResolveDisputeRequest): Promise<void>;

  payments(query: ListQuery): Promise<T.Page<T.AdminPayment>>;
  payment(id: string): Promise<T.AdminPaymentDetail | null>;
  refundPayment(id: string, request: T.AdminRefundRequest): Promise<void>;
  refunds(query: ListQuery): Promise<T.Page<T.Refund>>;
  resolveRefund(id: string, request: T.ResolveRefundRequest): Promise<void>;
  settlements(query: ListQuery & { driverId?: string }): Promise<T.Page<T.AdminSettlement>>;
  releaseSettlement(id: string): Promise<void>;
  holdSettlement(id: string, reason: string): Promise<void>;
  unholdSettlement(id: string): Promise<void>;
  ledger(query: ListQuery & { from?: string; to?: string }): Promise<T.Page<T.LedgerEntry>>;
  reconciliation(from: string, to: string): Promise<T.Reconciliation>;

  tickets(query: ListQuery & { category?: string; userId?: string }): Promise<T.Page<T.AdminTicket>>;
  ticket(id: string): Promise<T.AdminTicketDetail | null>;
  updateTicket(id: string, request: T.UpdateTicketRequest): Promise<void>;
  addTicketNote(id: string, body: string): Promise<void>;

  settings(): Promise<T.Settings>;
  saveSettings(settings: Partial<T.Settings>): Promise<void>;
  audit(query: ListQuery): Promise<T.Page<T.AuditEntry>>;
  admins(query: ListQuery): Promise<T.Page<T.Admin>>;
  createAdmin(request: T.CreateAdminRequest): Promise<void>;
  updateAdmin(id: string, request: T.UpdateAdminRequest): Promise<void>;
}
