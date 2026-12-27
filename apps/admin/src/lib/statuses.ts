import type {
  Announcement, Approval, BookingStatus, ChangedRecord, ChargebackStatus, CompanyDocumentType, ExpiringDocument, RunnableCheckType, KycSubjectType, NegotiationStatus, PaymentStatus,
  RefundStatus, RiskFlag, RiskKind, ServiceStatus, SettlementStatus, TicketCategory, TicketPriority, TicketStatus, TripStatus, VerificationStatus,
} from "@/lib/api/interride-api";

// The contract is types only, so the lists the filters need are written out here.
// Each record must name every status, or this file does not compile.
const keys = <K extends string>(record: Record<K, 1>) => Object.keys(record) as K[];

export const VERIFICATION_STATUSES = keys<VerificationStatus>({ pending: 1, needs_update: 1, approved: 1, rejected: 1, expired: 1, suspended: 1, not_submitted: 1 });
export const ACCOUNT_STATUSES = ["active", "suspended"] as const;
export const TRIP_STATUSES = keys<TripStatus>({ draft: 1, published: 1, full: 1, in_progress: 1, completed: 1, cancelled: 1 });
export const NEGOTIATION_STATUSES = keys<NegotiationStatus>({ pending_response: 1, counteroffered: 1, accepted: 1, declined: 1, expired: 1, exhausted: 1 });
export const BOOKING_STATUSES = keys<BookingStatus>({
  awaiting_payment: 1, payment_processing: 1, confirmed: 1, checked_in: 1, in_progress: 1, completed: 1, cancelled: 1,
  expired: 1, refund_pending: 1, refunded: 1, disputed: 1, no_show: 1,
});
export const PAYMENT_STATUSES = keys<PaymentStatus>({ pending: 1, successful: 1, failed: 1, reversed: 1, refund_pending: 1, refunded: 1 });
export const REFUND_STATUSES = keys<RefundStatus>({ pending: 1, processing: 1, processed: 1, failed: 1, needs_review: 1 });
export const SETTLEMENT_STATUSES = keys<SettlementStatus>({ pending: 1, on_hold: 1, ready: 1, processing: 1, paid: 1, failed: 1, cancelled: 1 });
export const TICKET_STATUSES = keys<TicketStatus>({ open: 1, in_review: 1, resolved: 1, closed: 1 });
export const TICKET_CATEGORIES = keys<TicketCategory>({ sos: 1, incident: 1, dispute: 1, complaint: 1, payment: 1, other: 1 });
export const TICKET_PRIORITIES = keys<TicketPriority>({ urgent: 1, high: 1, normal: 1 });

export const KYC_SUBJECTS = keys<KycSubjectType>({ customer: 1, driver: 1, company: 1 });
export const CHECK_TYPES = keys<RunnableCheckType>({ nin: 1, driving_licence: 1, face_match: 1, id_photo: 1, cac: 1, bank_account: 1 });
export const SERVICE_STATUSES = keys<ServiceStatus>({ in_service: 1, maintenance: 1, retired: 1 });
export const EXPIRING_KINDS = keys<ExpiringDocument["kind"]>({ driving_licence: 1, vehicle_insurance: 1, vehicle_roadworthiness: 1, bus_insurance: 1, bus_roadworthiness: 1, company_document: 1 });
export const APPROVAL_STATUSES = keys<Approval["status"]>({ waiting: 1, approved: 1, declined: 1 });
export const CHARGEBACK_STATUSES = keys<ChargebackStatus>({ needs_response: 1, submitted: 1, won: 1, lost: 1 });
export const RISK_STATUSES = keys<RiskFlag["status"]>({ open: 1, cleared: 1, confirmed: 1 });
export const RISK_KINDS = keys<RiskKind>({ shared_identity: 1, shared_bank_account: 1, identity_mismatch: 1, many_cancellations: 1, many_no_shows: 1, failed_payments: 1, failed_liveness: 1 });
export const AUDIENCES = keys<Announcement["audience"]>({ everyone: 1, customers: 1, drivers: 1 });
export const CHANGED_RECORDS = keys<ChangedRecord>({
  user: 1, driver: 1, customer_kyc: 1, vehicle: 1, trip: 1, booking: 1, settlement: 1, company: 1, bus: 1, terminal: 1, schedule: 1, promotion: 1, admin: 1, settings: 1,
});
export const COMPANY_DOCUMENTS = keys<CompanyDocumentType>({ cac_certificate: 1, tax_certificate: 1, operating_licence: 1, insurance: 1, other: 1 });
