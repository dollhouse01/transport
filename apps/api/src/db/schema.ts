import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  date,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgTable,
  serial,
  text,
  timestamp,
  primaryKey,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import type {
  AdminRole,
  AnnouncementRequest,
  Approval,
  BookingEvent,
  BookingStatus,
  ChangedRecord,
  ChangeEntry,
  ChargebackStatus,
  CompanyDocumentType,
  CompanyRequest,
  EmergencyContact,
  LivenessDoubt,
  LivenessFailure,
  LivenessReview,
  LivenessStatus,
  LivenessStep,
  FilePurpose,
  IdentityCheck,
  IdentityCheckStatus,
  IdentityCheckType,
  IdentityType,
  KycSubjectType,
  NegotiationStatus,
  Notification,
  NotificationType,
  Party,
  PaymentStatus,
  Place,
  RefundStatus,
  RiskFlag,
  RiskKind,
  ServiceStatus,
  Settings,
  SettlementStatus,
  TicketCategory,
  TicketPriority,
  TicketStatus,
  TripStatus,
  TripStop,
  VehicleDocumentType,
  VerificationStatus,
  WalletEntryType,
} from '../../contract/interride-api.js';

const id = () => uuid().primaryKey().defaultRandom();
const at = () => timestamp({ withTimezone: true, mode: 'date' });
const createdAt = () => at().notNull().defaultNow();
const kobo = () => bigint({ mode: 'number' });

export const users = pgTable('users', {
  id: id(),
  legalName: text().notNull(),
  phone: text().notNull().unique(),
  phoneVerifiedAt: at(),
  email: text().unique(),
  passwordHash: text().notNull(),
  photoFileId: uuid(),
  emergencyContact: jsonb().$type<EmergencyContact>(),
  status: text().$type<'active' | 'suspended'>().notNull().default('active'),
  statusReason: text(),
  termsVersion: text().notNull(),
  termsAcceptedAt: createdAt(),
  ratingSum: integer().notNull().default(0),
  ratingCount: integer().notNull().default(0),
  createdAt: createdAt(),
});

export const otps = pgTable(
  'otps',
  {
    id: id(),
    phone: text().notNull(),
    purpose: text().$type<'verify' | 'reset'>().notNull(),
    codeHash: text().notNull(),
    attempts: integer().notNull().default(0),
    expiresAt: at().notNull(),
    consumedAt: at(),
    createdAt: createdAt(),
  },
  (t) => [index().on(t.phone, t.createdAt)],
);

/** One row per refresh token. Tokens from one sign-in share a family. */
export const refreshTokens = pgTable(
  'refresh_tokens',
  {
    id: id(),
    familyId: uuid().notNull(),
    userId: uuid().notNull().references(() => users.id),
    tokenHash: text().notNull().unique(),
    expiresAt: at().notNull(),
    usedAt: at(),
    revokedAt: at(),
    createdAt: createdAt(),
  },
  (t) => [index().on(t.familyId), index().on(t.userId)],
);

export const files = pgTable('files', {
  id: id(),
  /** Null for a company paper, which an admin uploads. */
  ownerId: uuid().references(() => users.id),
  purpose: text().$type<FilePurpose>().notNull(),
  mimeType: text().notNull(),
  sizeBytes: integer().notNull(),
  createdAt: createdAt(),
});

/** The same columns wherever a person proves who they are. */
const identity = () => ({
  dateOfBirth: date().notNull(),
  identityType: text().$type<IdentityType>().notNull(),
  identityNumberEncrypted: text().notNull(),
  /** Keyed, so that two accounts with one number can be found without reading it. */
  identityHash: text(),
  identityLast4: text().notNull(),
  identityFileId: uuid().notNull().references(() => files.id),
  selfieFileId: uuid().notNull().references(() => files.id),
  /** When the person agreed to checks with the issuing authority. */
  identityCheckConsentAt: at(),
});
const review = () => ({
  status: text().$type<VerificationStatus>().notNull(),
  reason: text(),
  submittedAt: createdAt(),
  reviewedAt: at(),
  reviewedBy: uuid(),
  assignedToId: uuid(),
});

export const customerKyc = pgTable(
  'customer_kyc',
  {
    userId: uuid().primaryKey().references(() => users.id),
    ...review(),
    ...identity(),
    address: text().notNull(),
    createdAt: createdAt(),
  },
  (t) => [index().on(t.status, t.submittedAt), index().on(t.identityHash)],
);

export const driverProfiles = pgTable('driver_profiles', {
  userId: uuid().primaryKey().references(() => users.id),
  ...review(),
  ...identity(),
  licenceNumber: text().notNull(),
  licenceExpiresOn: date().notNull(),
  licenceFileId: uuid().notNull().references(() => files.id),
  companyId: uuid().references(() => companies.id),
  createdAt: createdAt(),
}, (t) => [index().on(t.status, t.submittedAt), index().on(t.identityHash), index().on(t.companyId)]);

/** One row per run. Keeps what matched, never what the provider holds. */
export const identityChecks = pgTable(
  'identity_checks',
  {
    id: id(),
    subjectType: text().$type<KycSubjectType>().notNull(),
    subjectId: uuid().notNull(),
    type: text().$type<IdentityCheckType>().notNull(),
    status: text().$type<IdentityCheckStatus>().notNull(),
    provider: text().notNull(),
    providerReference: text(),
    comparisons: jsonb().$type<IdentityCheck['comparisons']>().notNull(),
    /** Null when it ran by itself. */
    runBy: uuid(),
    createdAt: createdAt(),
  },
  (t) => [index().on(t.subjectType, t.subjectId, t.createdAt)],
);

/** The person in front of their camera. `photos` are deleted after a while; the result stays. */
export const livenessChecks = pgTable(
  'liveness_checks',
  {
    id: id(),
    userId: uuid().notNull().references(() => users.id),
    status: text().$type<LivenessStatus>().notNull(),
    steps: jsonb().$type<LivenessStep[]>().notNull(),
    failure: text().$type<LivenessFailure>(),
    doubts: jsonb().$type<LivenessDoubt[]>().notNull().default([]),
    /** What the provider measured on each photo, to set its limits better. */
    measured: jsonb(),
    source: text().$type<LivenessReview['source']>().notNull().default('app'),
    provider: text().notNull(),
    providerReference: text(),
    photos: jsonb().$type<LivenessReview['photos']>().notNull().default([]),
    photosDeleted: boolean().notNull().default(false),
    /** The first photo again, kept for as long as a verification uses it. */
    selfieFileId: uuid().references(() => files.id),
    consentAt: at().notNull(),
    expiresAt: at().notNull(),
    finishedAt: at(),
    createdAt: createdAt(),
  },
  (t) => [index().on(t.userId, t.createdAt), index().on(t.selfieFileId), index().on(t.createdAt).where(sql`not ${t.photosDeleted}`)],
);

export const companies = pgTable(
  'companies',
  {
    id: id(),
    name: text().notNull(),
    rcNumber: text().notNull().unique(),
    ...review(),
    phone: text().notNull(),
    email: text().notNull(),
    cityId: text().notNull(),
    address: text().notNull(),
    contactName: text().notNull(),
    directors: jsonb().$type<NonNullable<CompanyRequest['directors']>>().notNull().default([]),
    createdAt: createdAt(),
  },
  (t) => [index().on(t.status)],
);

export const companyDocuments = pgTable(
  'company_documents',
  {
    id: id(),
    companyId: uuid().notNull().references(() => companies.id, { onDelete: 'cascade' }),
    type: text().$type<CompanyDocumentType>().notNull(),
    fileId: uuid().notNull().references(() => files.id),
    expiresOn: date(),
  },
  (t) => [index().on(t.companyId)],
);

/** Apart from private cars, whose owner drives them. Selling bus seats would give a trip a bus instead of a vehicle. */
export const buses = pgTable(
  'buses',
  {
    id: id(),
    companyId: uuid().notNull().references(() => companies.id),
    plateNumber: text().notNull().unique(),
    make: text().notNull(),
    model: text().notNull(),
    year: integer().notNull(),
    seats: integer().notNull(),
    airConditioned: boolean().notNull(),
    status: text().$type<VerificationStatus>().notNull().default('pending'),
    reason: text(),
    service: text().$type<ServiceStatus>().notNull().default('in_service'),
    insuranceExpiresOn: date().notNull(),
    roadworthinessExpiresOn: date().notNull(),
    createdAt: createdAt(),
  },
  (t) => [index().on(t.companyId), index().on(t.status)],
);

export const terminals = pgTable('terminals', {
  id: id(),
  name: text().notNull(),
  cityId: text().notNull(),
  address: text().notNull(),
  lat: doublePrecision(),
  lng: doublePrecision(),
  phone: text(),
  opensAt: text().notNull(),
  closesAt: text().notNull(),
  active: boolean().notNull().default(true),
  createdAt: createdAt(),
});

export const terminalCompanies = pgTable(
  'terminal_companies',
  {
    terminalId: uuid().notNull().references(() => terminals.id),
    companyId: uuid().notNull().references(() => companies.id),
  },
  (t) => [primaryKey({ columns: [t.terminalId, t.companyId] }), index().on(t.companyId)],
);

export const schedules = pgTable(
  'schedules',
  {
    id: id(),
    companyId: uuid().notNull().references(() => companies.id),
    fromTerminalId: uuid().notNull().references(() => terminals.id),
    toTerminalId: uuid().notNull().references(() => terminals.id),
    busId: uuid().references(() => buses.id),
    days: integer().array().notNull(),
    departsAt: text().notNull(),
    durationMinutes: integer().notNull(),
    farePerSeatKobo: kobo().notNull(),
    active: boolean().notNull().default(true),
    createdAt: createdAt(),
  },
  (t) => [index().on(t.companyId), index().on(t.fromTerminalId), index().on(t.toTerminalId)],
);

export const bankAccounts = pgTable('bank_accounts', {
  userId: uuid().primaryKey().references(() => users.id),
  bankCode: text().notNull(),
  bankName: text().notNull(),
  accountNumberEncrypted: text().notNull(),
  accountLast4: text().notNull(),
  accountName: text().notNull(),
  /** The gateway's reference for this account, made at the first payout. */
  recipientCode: text(),
  updatedAt: createdAt(),
});

export const vehicles = pgTable(
  'vehicles',
  {
    id: id(),
    ownerId: uuid().notNull().references(() => users.id),
    make: text().notNull(),
    model: text().notNull(),
    year: integer().notNull(),
    colour: text().notNull(),
    plateNumber: text().notNull().unique(),
    capacity: integer().notNull(),
    status: text().$type<VerificationStatus>().notNull(),
    reason: text(),
    reviewedAt: at(),
    reviewedBy: uuid(),
    createdAt: createdAt(),
  },
  (t) => [index().on(t.ownerId), index().on(t.status)],
);

export const vehicleDocuments = pgTable(
  'vehicle_documents',
  {
    id: id(),
    vehicleId: uuid().notNull().references(() => vehicles.id, { onDelete: 'cascade' }),
    type: text().$type<VehicleDocumentType>().notNull(),
    fileId: uuid().notNull().references(() => files.id),
    expiresOn: date(),
  },
  (t) => [index().on(t.vehicleId)],
);

export const trips = pgTable(
  'trips',
  {
    id: id(),
    driverId: uuid().notNull().references(() => users.id),
    vehicleId: uuid().notNull().references(() => vehicles.id),
    status: text().$type<TripStatus>().notNull(),
    originCityId: text().notNull(),
    destinationCityId: text().notNull(),
    pickup: jsonb().$type<Place>().notNull(),
    dropoff: jsonb().$type<Place>().notNull(),
    stops: jsonb().$type<TripStop[]>().notNull().default([]),
    departureAt: at().notNull(),
    estimatedArrivalAt: at().notNull(),
    seatsTotal: integer().notNull(),
    /** Held for payment plus booked. */
    seatsTaken: integer().notNull().default(0),
    farePerSeatKobo: kobo().notNull(),
    luggageAllowance: text(),
    notes: text(),
    startedAt: at(),
    completedAt: at(),
    cancelledAt: at(),
    cancelReason: text(),
    createdAt: createdAt(),
  },
  (t) => [
    index().on(t.originCityId, t.destinationCityId, t.departureAt),
    index().on(t.driverId, t.departureAt),
    index().on(t.status, t.departureAt),
    // The last line of defence against overbooking, whatever the code above it does.
    check('trips_seats_in_range', sql`${t.seatsTaken} >= 0 and ${t.seatsTaken} <= ${t.seatsTotal}`),
  ],
);

export const tripLocations = pgTable(
  'trip_locations',
  {
    id: id(),
    tripId: uuid().notNull().references(() => trips.id),
    lat: doublePrecision().notNull(),
    lng: doublePrecision().notNull(),
    recordedAt: at().notNull(),
    createdAt: createdAt(),
  },
  (t) => [index().on(t.tripId, t.recordedAt)],
);

export const negotiations = pgTable(
  'negotiations',
  {
    id: id(),
    tripId: uuid().notNull().references(() => trips.id),
    passengerId: uuid().notNull().references(() => users.id),
    driverId: uuid().notNull().references(() => users.id),
    seats: integer().notNull(),
    status: text().$type<NegotiationStatus>().notNull().default('pending_response'),
    /** Who must answer; null once closed. */
    turn: text().$type<Party>(),
    listedFareKobo: kobo().notNull(),
    countersUsed: integer().notNull().default(0),
    /** The limit when it was opened, so a settings change never moves the goalposts. */
    maxCounters: integer().notNull(),
    expiresAt: at(),
    closedBy: text().$type<Party | 'system'>(),
    closedAt: at(),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('negotiations_one_open').on(t.tripId, t.passengerId).where(sql`${t.turn} is not null`),
    index().on(t.passengerId),
    index().on(t.driverId),
    index().on(t.expiresAt),
  ],
);

/** Never updated or deleted; an offer's outcome follows from its negotiation. */
export const offers = pgTable(
  'offers',
  {
    id: id(),
    negotiationId: uuid().notNull().references(() => negotiations.id),
    round: integer().notNull(),
    by: text().$type<Party>().notNull(),
    amountPerSeatKobo: kobo().notNull(),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex().on(t.negotiationId, t.round)],
);

export const bookings = pgTable(
  'bookings',
  {
    id: id(),
    reference: text().notNull().unique(),
    tripId: uuid().notNull().references(() => trips.id),
    passengerId: uuid().notNull().references(() => users.id),
    driverId: uuid().notNull().references(() => users.id),
    negotiationId: uuid().unique().references(() => negotiations.id),
    status: text().$type<BookingStatus>().notNull(),
    seats: integer().notNull(),
    farePerSeatKobo: kobo().notNull(),
    fareTotalKobo: kobo().notNull(),
    feeKobo: kobo().notNull(),
    totalKobo: kobo().notNull(),
    refundedKobo: kobo().notNull().default(0),
    /** The part of the total taken from the passenger's wallet, by bucket. The card pays the rest. */
    walletBalanceKobo: kobo().notNull().default(0),
    walletCreditKobo: kobo().notNull().default(0),
    payBefore: at().notNull(),
    boardingCode: text().notNull(),
    boardingAttempts: integer().notNull().default(0),
    boardingLockedUntil: at(),
    confirmedAt: at(),
    checkedInAt: at(),
    driverCompletedAt: at(),
    passengerConfirmedAt: at(),
    completedAt: at(),
    cancelledAt: at(),
    cancelReason: text(),
    createdAt: createdAt(),
  },
  (t) => [
    index().on(t.tripId),
    index().on(t.passengerId, t.createdAt),
    index().on(t.driverId, t.createdAt),
    index().on(t.status, t.payBefore),
  ],
);

export const bookingEvents = pgTable(
  'booking_events',
  {
    id: serial().primaryKey(),
    bookingId: uuid().notNull().references(() => bookings.id),
    status: text().$type<BookingStatus>().notNull(),
    actor: text().$type<BookingEvent['actor']>().notNull(),
    note: text(),
    createdAt: createdAt(),
  },
  (t) => [index().on(t.bookingId)],
);

export const payments = pgTable(
  'payments',
  {
    id: id(),
    reference: text().notNull().unique(),
    bookingId: uuid().notNull().references(() => bookings.id),
    gateway: text().$type<'paystack' | 'sandbox' | 'wallet'>().notNull(),
    /** What the gateway charges. With gateway "wallet", what the wallet paid. */
    amountKobo: kobo().notNull(),
    status: text().$type<PaymentStatus>().notNull().default('pending'),
    refundedKobo: kobo().notNull().default(0),
    /** The payment that confirmed the booking. Any other successful one is refunded. */
    countsForBooking: boolean().notNull().default(false),
    failureReason: text(),
    checkoutUrl: text(),
    paidAt: at(),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('payments_one_per_booking').on(t.bookingId).where(sql`${t.countsForBooking}`),
    index().on(t.bookingId),
    index().on(t.status),
  ],
);

export const refunds = pgTable(
  'refunds',
  {
    id: id(),
    reference: text().notNull().unique(),
    paymentId: uuid().notNull().references(() => payments.id),
    bookingId: uuid().notNull().references(() => bookings.id),
    amountKobo: kobo().notNull(),
    /** The part of the amount that is booking fee; the rest is fare. */
    feeKobo: kobo().notNull(),
    /** Whose money it is: what the gateway charged, or what came out of the wallet. */
    source: text().$type<'gateway' | 'wallet'>().notNull().default('gateway'),
    /** `original` goes back through the gateway. */
    destination: text().$type<'original' | 'wallet'>().notNull().default('original'),
    /** The part of a wallet refund that goes back as credit. */
    creditKobo: kobo().notNull().default(0),
    status: text().$type<RefundStatus>().notNull().default('pending'),
    reason: text().notNull(),
    gatewayId: text(),
    failureReason: text(),
    checkedAt: at(),
    processedAt: at(),
    createdAt: createdAt(),
  },
  (t) => [index().on(t.paymentId), index().on(t.bookingId), index().on(t.status)],
);

/** What a driver is owed for one booking. */
export const settlements = pgTable(
  'settlements',
  {
    id: id(),
    bookingId: uuid().notNull().unique().references(() => bookings.id),
    driverId: uuid().notNull().references(() => users.id),
    amountKobo: kobo().notNull(),
    status: text().$type<SettlementStatus>().notNull().default('pending'),
    /** Put on hold by an admin; journey events leave it there. */
    manualHold: boolean().notNull().default(false),
    note: text(),
    /** A new one per attempt, and only after the last one certainly failed. */
    transferReference: text().unique(),
    gatewayReference: text(),
    failureReason: text(),
    checkedAt: at(),
    paidAt: at(),
    createdAt: createdAt(),
  },
  (t) => [index().on(t.driverId), index().on(t.status)],
);

/**
 * One per user, made at first use. `wallet_entries` is the record; the two totals here are kept in
 * step with it in the same transaction, and reconciliation compares them. Changed only through
 * `WalletsService`, which locks the row. Where a trip is locked too, the trip comes first.
 */
export const wallets = pgTable(
  'wallets',
  {
    id: id(),
    userId: uuid().notNull().unique().references(() => users.id),
    balanceKobo: kobo().notNull().default(0),
    creditKobo: kobo().notNull().default(0),
    status: text().$type<'active' | 'frozen'>().notNull().default('active'),
    statusReason: text(),
    createdAt: createdAt(),
  },
  (t) => [check('wallets_not_negative', sql`${t.balanceKobo} >= 0 and ${t.creditKobo} >= 0`)],
);

/** Only `remaining_kobo` ever changes. */
export const walletEntries = pgTable(
  'wallet_entries',
  {
    id: id(),
    number: serial().notNull().unique(),
    walletId: uuid().notNull().references(() => wallets.id),
    type: text().$type<WalletEntryType>().notNull(),
    bucket: text().$type<'balance' | 'credit'>().notNull(),
    amountKobo: kobo().notNull(),
    balanceAfterKobo: kobo().notNull(),
    bookingId: uuid().references(() => bookings.id),
    note: text(),
    expiresOn: date(),
    /** On credit that came in: what is not spent yet. Whatever expires first is spent first. */
    remainingKobo: kobo().notNull().default(0),
    createdAt: createdAt(),
  },
  (t) => [
    index().on(t.walletId, t.number),
    index('wallet_entries_unspent').on(t.expiresOn).where(sql`${t.remainingKobo} > 0`),
  ],
);

export const topUps = pgTable(
  'top_ups',
  {
    id: id(),
    reference: text().notNull().unique(),
    userId: uuid().notNull().references(() => users.id),
    amountKobo: kobo().notNull(),
    status: text().$type<'pending' | 'successful' | 'failed'>().notNull().default('pending'),
    failureReason: text(),
    paidAt: at(),
    createdAt: createdAt(),
  },
  (t) => [index().on(t.userId), index().on(t.status, t.createdAt)],
);

/** What one admin asked for and another has to agree to. */
export const approvals = pgTable(
  'approvals',
  {
    id: id(),
    type: text().$type<Approval['type']>().notNull(),
    summary: text().notNull(),
    amountKobo: kobo().notNull(),
    targetId: uuid().notNull(),
    reason: text().notNull(),
    /** What to do once approved, as the request said it. */
    request: jsonb().$type<Record<string, unknown>>().notNull(),
    status: text().$type<Approval['status']>().notNull().default('waiting'),
    requestedById: uuid().notNull().references(() => admins.id),
    decidedById: uuid().references(() => admins.id),
    decisionNote: text(),
    createdAt: createdAt(),
    decidedAt: at(),
  },
  (t) => [
    index().on(t.status, t.createdAt),
    uniqueIndex('approvals_one_refund').on(t.targetId).where(sql`${t.type} = 'refund' and ${t.status} = 'waiting'`),
  ],
);

export const promotions = pgTable('promotions', {
  id: id(),
  code: text().notNull().unique(),
  description: text().notNull(),
  creditKobo: kobo().notNull(),
  creditValidDays: integer().notNull(),
  startsAt: at().notNull(),
  endsAt: at().notNull(),
  usageLimit: integer(),
  newCustomersOnly: boolean().notNull(),
  used: integer().notNull().default(0),
  active: boolean().notNull().default(true),
  createdAt: createdAt(),
});

export const promotionUses = pgTable(
  'promotion_uses',
  {
    promotionId: uuid().notNull().references(() => promotions.id),
    userId: uuid().notNull().references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.promotionId, t.userId] })],
);

export const chargebacks = pgTable(
  'chargebacks',
  {
    id: id(),
    paymentId: uuid().notNull().references(() => payments.id),
    bookingId: uuid().notNull().references(() => bookings.id),
    amountKobo: kobo().notNull(),
    reason: text(),
    status: text().$type<ChargebackStatus>().notNull().default('needs_response'),
    respondBy: at(),
    note: text(),
    createdAt: createdAt(),
  },
  (t) => [
    index().on(t.bookingId),
    // The gateway may tell us about the same one more than once.
    uniqueIndex('chargebacks_one_open').on(t.paymentId).where(sql`${t.status} in ('needs_response', 'submitted')`),
  ],
);

/** Money that really moved. Never updated or deleted. */
export const ledgerEntries = pgTable(
  'ledger_entries',
  {
    id: id(),
    type: text().$type<'payment' | 'refund' | 'payout' | 'top_up' | 'chargeback'>().notNull(),
    amountKobo: kobo().notNull(),
    /** Null for a top-up. */
    bookingId: uuid().references(() => bookings.id),
    reference: text().notNull().unique(),
    createdAt: createdAt(),
  },
  (t) => [index().on(t.bookingId), index().on(t.createdAt)],
);

export const messages = pgTable(
  'messages',
  {
    id: id(),
    bookingId: uuid().notNull().references(() => bookings.id),
    by: text().$type<Party>().notNull(),
    body: text().notNull(),
    createdAt: createdAt(),
  },
  (t) => [index().on(t.bookingId, t.createdAt)],
);

export const reviews = pgTable(
  'reviews',
  {
    id: id(),
    bookingId: uuid().notNull().references(() => bookings.id),
    reviewerId: uuid().notNull().references(() => users.id),
    revieweeId: uuid().notNull().references(() => users.id),
    rating: integer().notNull(),
    comment: text(),
    /** Hidden by an admin: not shown, and not in the rating. */
    hiddenAt: at(),
    hiddenReason: text(),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex().on(t.bookingId, t.reviewerId), index().on(t.revieweeId, t.createdAt)],
);

export const notifications = pgTable(
  'notifications',
  {
    id: id(),
    userId: uuid().notNull().references(() => users.id),
    type: text().$type<NotificationType>().notNull(),
    title: text().notNull(),
    body: text().notNull(),
    data: jsonb().$type<Notification['data']>().notNull(),
    readAt: at(),
    createdAt: createdAt(),
  },
  (t) => [index().on(t.userId, t.createdAt)],
);

export const devices = pgTable('devices', {
  token: text().primaryKey(),
  userId: uuid().notNull().references(() => users.id),
  platform: text().$type<'android' | 'ios'>().notNull(),
  updatedAt: createdAt(),
});

export const admins = pgTable('admins', {
  id: id(),
  name: text().notNull(),
  email: text().notNull().unique(),
  passwordHash: text().notNull(),
  passwordChangedAt: createdAt(),
  role: text().$type<AdminRole>().notNull(),
  active: boolean().notNull().default(true),
  totpSecretEncrypted: text(),
  /** Null until the first code proved that the app is set up. */
  totpConfirmedAt: at(),
  /** The last code's time step, so that a code works once. */
  totpLastStep: integer(),
  lastLoginAt: at(),
  createdAt: createdAt(),
});

export const adminSessions = pgTable(
  'admin_sessions',
  {
    id: id(),
    adminId: uuid().notNull().references(() => admins.id),
    ip: text(),
    userAgent: text(),
    createdAt: createdAt(),
    lastSeenAt: createdAt(),
    expiresAt: at().notNull(),
    revokedAt: at(),
  },
  (t) => [index().on(t.adminId)],
);

export const userNotes = pgTable(
  'user_notes',
  {
    id: id(),
    userId: uuid().notNull().references(() => users.id),
    adminId: uuid().notNull().references(() => admins.id),
    body: text().notNull(),
    createdAt: createdAt(),
  },
  (t) => [index().on(t.userId, t.createdAt)],
);

export const riskFlags = pgTable(
  'risk_flags',
  {
    id: id(),
    kind: text().$type<RiskKind>().notNull(),
    userId: uuid().notNull().references(() => users.id),
    detail: text().notNull(),
    severity: text().$type<TicketPriority>().notNull(),
    status: text().$type<RiskFlag['status']>().notNull().default('open'),
    decidedById: uuid().references(() => admins.id),
    decisionNote: text(),
    createdAt: createdAt(),
  },
  (t) => [index().on(t.status, t.createdAt), index().on(t.userId, t.kind)],
);

export const announcements = pgTable('announcements', {
  id: id(),
  title: text().notNull(),
  body: text().notNull(),
  audience: text().$type<AnnouncementRequest['audience']>().notNull(),
  adminId: uuid().notNull().references(() => admins.id),
  recipients: integer().notNull(),
  createdAt: createdAt(),
});

/** Filled by database triggers (see the migration `change_log`), so no write can miss it. */
export const changes = pgTable(
  'changes',
  {
    id: id(),
    number: serial().notNull(),
    recordType: text().$type<ChangedRecord>().notNull(),
    recordId: text().notNull(),
    kind: text().$type<ChangeEntry['kind']>().notNull(),
    actorType: text().$type<ChangeEntry['actor']['type']>().notNull(),
    actorId: uuid(),
    /** Column name to [before, after]. */
    fields: jsonb().$type<Record<string, [unknown, unknown]>>().notNull(),
    createdAt: createdAt(),
  },
  (t) => [index().on(t.recordType, t.recordId), index().on(t.actorId), index().on(t.createdAt)],
);

export const tickets = pgTable(
  'tickets',
  {
    id: id(),
    number: serial().notNull().unique(),
    userId: uuid().references(() => users.id),
    category: text().$type<TicketCategory>().notNull(),
    priority: text().$type<TicketPriority>().notNull().default('normal'),
    status: text().$type<TicketStatus>().notNull().default('open'),
    subject: text().notNull(),
    description: text().notNull(),
    bookingId: uuid().references(() => bookings.id),
    tripId: uuid().references(() => trips.id),
    evidenceFileIds: uuid().array().notNull().default([]),
    lat: doublePrecision(),
    lng: doublePrecision(),
    assignedToId: uuid().references(() => admins.id),
    resolution: text(),
    createdAt: createdAt(),
    updatedAt: createdAt(),
  },
  (t) => [index().on(t.userId), index().on(t.status, t.priority), index().on(t.bookingId)],
);

export const ticketNotes = pgTable(
  'ticket_notes',
  {
    id: id(),
    ticketId: uuid().notNull().references(() => tickets.id),
    adminId: uuid().notNull().references(() => admins.id),
    body: text().notNull(),
    createdAt: createdAt(),
  },
  (t) => [index().on(t.ticketId)],
);

export const auditLog = pgTable(
  'audit_log',
  {
    id: id(),
    adminId: uuid().references(() => admins.id),
    action: text().notNull(),
    targetType: text().notNull(),
    targetId: text(),
    detail: jsonb().$type<Record<string, unknown>>().notNull(),
    ip: text(),
    createdAt: createdAt(),
  },
  (t) => [index().on(t.createdAt), index().on(t.targetId)],
);

/** One row. Holds only what an admin changed; the rest comes from the defaults in the code. */
export const settings = pgTable('settings', {
  id: integer().primaryKey().default(1),
  values: jsonb().$type<Partial<Settings>>().notNull(),
});

export const idempotencyKeys = pgTable(
  'idempotency_keys',
  {
    id: id(),
    userId: uuid().notNull(),
    key: text().notNull(),
    requestHash: text().notNull(),
    /** Null while the first request is still running. */
    response: jsonb().$type<unknown>(),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex().on(t.userId, t.key), index().on(t.createdAt)],
);

/** The pretend gateway's own memory, used only with PAYMENT_GATEWAY=sandbox. */
export const sandboxCharges = pgTable('sandbox_charges', {
  reference: text().primaryKey(),
  amountKobo: kobo().notNull(),
  returnUrl: text().notNull().default(''),
  status: text().$type<'pending' | 'success' | 'failed'>().notNull().default('pending'),
  createdAt: createdAt(),
});
