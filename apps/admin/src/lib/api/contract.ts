import type * as T from "./interride-api";

/** A refusal the person can act on. The message is shown to them as written. */
export class ApiFailure extends Error {
  constructor(message: string, readonly status = 409, readonly code?: string) {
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

export const EXPORT_LISTS = ["customers", "drivers", "bookings", "trips", "payments", "settlements", "ledger", "wallet-entries"] as const;
export type ExportList = (typeof EXPORT_LISTS)[number];

/**
 * The admin endpoints of the InterRide API, one method each. Pages and actions
 * use only this, so sample data and the real API are interchangeable.
 * A detail that does not exist is null.
 */
export interface AdminApi {
  overview(): Promise<T.AdminOverview>;
  analytics(from: string, to: string): Promise<T.Analytics>;
  advancedAnalytics(from: string, to: string): Promise<T.AdvancedAnalytics>;
  /** At least two characters; at most 20 answers, only what the role may open. */
  search(q: string): Promise<T.SearchHit[]>;
  /** A CSV file of the whole filtered list, up to 10,000 rows. */
  exportList(list: ExportList, query: Record<string, string>): Promise<Response>;

  customers(query: ListQuery & { kycStatus?: string; sort?: string }): Promise<T.Page<T.CustomerRow>>;
  drivers(query: ListQuery & { driverStatus?: string; companyId?: string; sort?: string }): Promise<T.Page<T.DriverRow>>;
  users(query: ListQuery & { driverStatus?: string; drivers?: boolean }): Promise<T.Page<T.AdminUserRow>>;
  user(id: string): Promise<T.AdminUserDetail | null>;
  notes(userId: string): Promise<T.RecordNote[]>;
  addNote(userId: string, body: string): Promise<void>;
  suspendUser(id: string, reason: string): Promise<void>;
  reactivateUser(id: string): Promise<void>;
  decideDriver(id: string, request: T.VerificationDecisionRequest): Promise<void>;
  vehicles(query: ListQuery): Promise<T.Page<T.AdminVehicle>>;
  vehicle(id: string): Promise<T.AdminVehicle | null>;
  decideVehicle(id: string, request: T.VerificationDecisionRequest): Promise<void>;
  /** The stored document, passed through to the browser. */
  file(id: string): Promise<Response>;
  uploadFile(file: File): Promise<T.FileRef>;

  trips(query: ListQuery & { driverId?: string; from?: string; to?: string }): Promise<T.Page<T.AdminTrip>>;
  trip(id: string): Promise<T.AdminTripDetail | null>;
  tripTimeline(id: string): Promise<T.TimelineEntry[]>;
  tracker(): Promise<T.TrackedTrip[]>;
  /** Opening a trail is written to the audit log. */
  trail(tripId: string): Promise<T.Trail>;
  cancelTrip(id: string, reason: string): Promise<void>;
  negotiations(query: ListQuery & { tripId?: string; userId?: string }): Promise<T.Page<T.AdminNegotiation>>;
  negotiation(id: string): Promise<T.AdminNegotiation | null>;
  bookings(query: ListQuery & { tripId?: string; userId?: string }): Promise<T.Page<T.AdminBooking>>;
  booking(id: string): Promise<T.AdminBookingDetail | null>;
  bookingTimeline(id: string): Promise<T.TimelineEntry[]>;
  resolveDispute(bookingId: string, request: T.ResolveDisputeRequest): Promise<void>;

  payments(query: ListQuery): Promise<T.Page<T.AdminPayment>>;
  payment(id: string): Promise<T.AdminPaymentDetail | null>;
  refundPayment(id: string, request: T.AdminRefundRequest): Promise<void>;
  refunds(query: ListQuery): Promise<T.Page<T.Refund>>;
  resolveRefund(id: string, request: T.ResolveRefundRequest): Promise<void>;
  settlements(query: ListQuery & { driverId?: string }): Promise<T.Page<T.AdminSettlement>>;
  releaseSettlements(ids: string[]): Promise<T.ReleaseManyResponse>;
  releaseSettlement(id: string): Promise<void>;
  holdSettlement(id: string, reason: string): Promise<void>;
  unholdSettlement(id: string): Promise<void>;
  ledger(query: ListQuery & { bookingId?: string; from?: string; to?: string }): Promise<T.Page<T.LedgerEntry>>;
  reconciliation(from: string, to: string): Promise<T.Reconciliation>;

  tickets(query: ListQuery & { category?: string; userId?: string }): Promise<T.Page<T.AdminTicket>>;
  ticket(id: string): Promise<T.AdminTicketDetail | null>;
  updateTicket(id: string, request: T.UpdateTicketRequest): Promise<void>;
  addTicketNote(id: string, body: string): Promise<void>;

  settings(): Promise<T.Settings>;
  saveSettings(settings: Partial<T.Settings>): Promise<void>;
  audit(query: ListQuery & { adminId?: string; targetId?: string; action?: string; from?: string; to?: string }): Promise<T.Page<T.AuditEntry>>;
  changes(query: ListQuery & { recordType?: string; recordId?: string; actorId?: string; from?: string; to?: string }): Promise<T.Page<T.ChangeEntry>>;
  admins(query: ListQuery): Promise<T.Page<T.Admin>>;
  createAdmin(request: T.CreateAdminRequest): Promise<void>;
  updateAdmin(id: string, request: T.UpdateAdminRequest): Promise<void>;
  roles(): Promise<T.RoleInfo[]>;
  adminSessions(id: string): Promise<T.AdminSessionRow[]>;
  /** Ends every sign-in of that administrator. */
  signOutAdmin(id: string): Promise<void>;
  /** Ends this sign-in only. */
  logout(): Promise<void>;
  startTwoStep(): Promise<T.TwoStepSetup>;
  confirmTwoStep(code: string): Promise<void>;
  stopTwoStep(code: string): Promise<void>;

  kycCases(query: ListQuery & { subjectType?: string; assignedTo?: string }): Promise<T.Page<T.KycCase>>;
  kycCase(id: string): Promise<T.KycCaseDetail | null>;
  /** Asks the identity provider. The answer is recorded whatever it is, and decides nothing. */
  runCheck(id: string, type: T.RunnableCheckType): Promise<void>;
  assignKyc(id: string, adminId: string | null): Promise<void>;
  decideKyc(id: string, request: T.VerificationDecisionRequest): Promise<void>;
  expiring(query: ListQuery & { days?: number; kind?: string }): Promise<T.Page<T.ExpiringDocument>>;

  companies(query: ListQuery & { cityId?: string }): Promise<T.Page<T.Company>>;
  company(id: string): Promise<T.CompanyDetail | null>;
  createCompany(request: T.CompanyRequest): Promise<string>;
  updateCompany(id: string, request: Partial<T.CompanyRequest>): Promise<void>;
  addCompanyDriver(id: string, userId: string): Promise<void>;
  removeCompanyDriver(id: string, userId: string): Promise<void>;
  buses(query: ListQuery & { companyId?: string; service?: string }): Promise<T.Page<T.Bus>>;
  bus(id: string): Promise<T.Bus | null>;
  createBus(request: T.BusRequest): Promise<string>;
  updateBus(id: string, request: T.UpdateBusRequest): Promise<void>;
  decideBus(id: string, request: T.VerificationDecisionRequest): Promise<void>;
  terminals(query: ListQuery & { cityId?: string; companyId?: string }): Promise<T.Page<T.Terminal>>;
  terminal(id: string): Promise<T.Terminal | null>;
  createTerminal(request: T.TerminalRequest): Promise<string>;
  updateTerminal(id: string, request: Partial<T.TerminalRequest>): Promise<void>;
  schedules(query: ListQuery & { companyId?: string; terminalId?: string; day?: number }): Promise<T.Page<T.Schedule>>;
  createSchedule(request: T.ScheduleRequest): Promise<void>;
  updateSchedule(id: string, request: Partial<T.ScheduleRequest>): Promise<void>;
  deleteSchedule(id: string): Promise<void>;
  cities(): Promise<T.City[]>;

  wallets(query: ListQuery): Promise<T.Page<T.Wallet>>;
  walletsSummary(): Promise<T.WalletsSummary>;
  wallet(id: string): Promise<T.Wallet | null>;
  walletEntries(id: string, query: ListQuery): Promise<T.Page<T.WalletEntry>>;
  /** Asks for a change. A second administrator has to approve it. */
  requestWalletChange(walletId: string, request: T.WalletChangeRequest): Promise<void>;
  freezeWallet(id: string, reason: string): Promise<void>;
  unfreezeWallet(id: string): Promise<void>;
  approvals(query: ListQuery & { type?: string }): Promise<T.Page<T.Approval>>;
  approve(id: string, note?: string): Promise<void>;
  decline(id: string, note: string): Promise<void>;
  promotions(query: ListQuery): Promise<T.Page<T.Promotion>>;
  createPromotion(request: T.PromotionRequest): Promise<void>;
  updatePromotion(id: string, request: T.UpdatePromotionRequest): Promise<void>;

  paymentsSummary(from: string, to: string): Promise<T.PaymentsSummary>;
  chargebacks(query: ListQuery): Promise<T.Page<T.Chargeback>>;
  updateChargeback(id: string, request: T.UpdateChargebackRequest): Promise<void>;

  reviews(query: ListQuery & { userId?: string; maxRating?: number }): Promise<T.Page<T.AdminReview>>;
  hideReview(id: string, reason: string): Promise<void>;
  showReview(id: string): Promise<void>;
  riskFlags(query: ListQuery & { userId?: string; kind?: string }): Promise<T.Page<T.RiskFlag>>;
  decideRiskFlag(id: string, status: "cleared" | "confirmed", note: string): Promise<void>;
  announcements(query: ListQuery): Promise<T.Page<T.Announcement>>;
  sendAnnouncement(request: T.AnnouncementRequest): Promise<void>;
}
