import type {
  Admin, AdminBooking, AdminOverview, AdminTicket, Approval, BookingStatus, ChangedRecord, ChangeEntry, TripStatus, VerificationDecisionRequest, VerificationStatus,
} from "../interride-api";
import { ApiFailure, type AdminApi } from "../contract";
import { matches, paginate, within } from "./helpers";
import { insightApi } from "./insight";
import { operationsApi, type Tools } from "./operations";
import { buildOperations, enter, walletOf, type OperationsData } from "./operations-seed";
import { can, type Permission } from "@/lib/permissions";
import { BOOKING_STATUSES, TRIP_STATUSES } from "@/lib/statuses";
import { buildDemoData, person, type DemoData } from "./seed";

const DAY = 86_400_000;
export type DemoStore = DemoData & { ops: OperationsData };

export function buildDemoStore(): DemoStore {
  const base = buildDemoData();
  return { ...base, ops: buildOperations(base) };
}
const store = globalThis as typeof globalThis & { interrideDemo?: DemoStore };
const sharedData = () => (store.interrideDemo ??= buildDemoStore());
/** The sample administrator with this id, while their access is on. */
export const demoAdmin = (id: string) => sharedData().admins.find((a) => a.id === id && a.active);

/** The payment was verified, whatever happened to the booking afterwards. */
export const PAID: ReadonlySet<BookingStatus> = new Set(["confirmed", "checked_in", "in_progress", "completed", "refund_pending", "refunded", "disputed", "no_show"]);

const sum = (list: number[]) => list.reduce((a, b) => a + b, 0);
const tally = <K extends string>(keys: K[], rows: { status: K }[]) =>
  Object.fromEntries(keys.map((k) => [k, rows.filter((r) => r.status === k).length])) as Record<K, number>;
const share = (part: number, whole: number) => (whole ? Math.round((part / whole) * 1000) / 10 : null);

type CoreApi = Omit<AdminApi, keyof ReturnType<typeof operationsApi> | keyof ReturnType<typeof insightApi>>;

/** The admin API on sample data. It refuses what the contract says the platform refuses. */
export function demoApi(admin: Admin, db: DemoStore = sharedData()): AdminApi {
  const need = (permission: Permission) => {
    if (!can(admin.role, permission)) throw new ApiFailure("Your role does not allow this.", 403);
  };
  const reasonNeeded = (reason: string | undefined) => {
    if (!reason?.trim()) throw new ApiFailure("Give a reason.", 400);
    return reason.trim();
  };
  const find = <T extends { id: string }>(list: T[], id: string): T => {
    const row = list.find((r) => r.id === id);
    if (!row) throw new ApiFailure("This record was not found.", 404);
    return row;
  };
  const stamp = () => new Date().toISOString();
  const log = (action: string, targetType: string, targetId: string | null, detail: Record<string, unknown> = {}) => {
    db.audit.unshift({ id: crypto.randomUUID(), admin: { id: admin.id, name: admin.name }, action, targetType, targetId, detail, ip: null, createdAt: stamp() });
  };
  const move = (booking: AdminBooking, status: BookingStatus, note: string) => {
    booking.status = status;
    db.history.get(booking.id)!.push({ status, actor: "admin", note, createdAt: stamp() });
  };

  const decide = (record: { status: VerificationStatus; reason: string | null }, request: VerificationDecisionRequest, expiries: (string | null)[]) => {
    if (request.decision === "approve") {
      if (record.status === "not_submitted") throw new ApiFailure("Nothing has been submitted for review yet.");
      if (expiries.some((d) => d && d < stamp().slice(0, 10))) throw new ApiFailure("A document has expired. Ask for a new one instead.");
      record.reason = null;
    } else record.reason = reasonNeeded(request.reason);
    record.status = ({ approve: "approved", reject: "rejected", request_update: "needs_update", suspend: "suspended" } as const)[request.decision];
  };

  /** Sends money back and keeps the booking, payment, settlement and ledger in step. */
  const refund = (booking: AdminBooking, amountKobo: number, reason: string, to: "original" | "wallet" = "original") => {
    const payment = db.payments.find((p) => p.bookingId === booking.id && p.status === "successful");
    if (!payment) throw new ApiFailure("There is no successful payment to refund.");
    const left = payment.amountKobo - payment.refundedKobo;
    if (!Number.isInteger(amountKobo) || amountKobo <= 0 || amountKobo > left) throw new ApiFailure("The amount must be more than zero and at most what is left of the payment.", 400);
    const at = stamp();
    const id = `ref-${9001 + db.refunds.length}`;
    db.refunds.unshift({ id, paymentId: payment.id, amountKobo, to, status: "processed", reason, createdAt: at, processedAt: at });
    // Money kept in the wallet has not left InterRide, so it is not in the ledger.
    if (to === "original") db.ledger.unshift({ id: crypto.randomUUID(), type: "refund", amountKobo: -amountKobo, bookingId: booking.id, bookingReference: booking.reference, reference: id, createdAt: at });
    else enter(db.ops, walletOf(db, booking.passenger).id, { type: "refund", bucket: "balance", amountKobo, note: reason, expiresOn: null, bookingId: booking.id });
    payment.refundedKobo += amountKobo;
    booking.refundedKobo += amountKobo;
    if (payment.refundedKobo === payment.amountKobo) payment.status = "refunded";
    const settlement = db.settlements.find((s) => s.bookingId === booking.id);
    if (settlement && settlement.status !== "paid" && settlement.status !== "processing") {
      settlement.amountKobo = Math.max(0, Math.min(settlement.amountKobo, booking.fareTotalKobo - booking.refundedKobo));
      if (!settlement.amountKobo) settlement.status = "cancelled";
    }
  };
  /** Field by field, for the change log. */
  const track = (kind: ChangeEntry["kind"], recordType: ChangedRecord, recordId: string, before: object, after: object) => {
    const old = before as Record<string, unknown>;
    const changes = kind !== "updated" ? [] : Object.entries(after).filter(([k, v]) => JSON.stringify(old[k]) !== JSON.stringify(v)).map(([field, v]) => ({ field, before: old[field] ?? null, after: v }));
    if (changes.length || kind !== "updated") db.ops.changes.unshift({ id: crypto.randomUUID(), actor: { type: "admin", id: admin.id, name: admin.name }, recordType, recordId, kind, changes, createdAt: stamp() });
  };
  const ticketsOrder: Record<AdminTicket["priority"], number> = { urgent: 0, high: 1, normal: 2 };
  const waitingFor = (paymentId: string) => db.ops.approvals.find((a) => a.type === "refund" && a.targetId === paymentId && a.status === "waiting") ?? null;
  const closed = (t: AdminTicket) => (t.status === "resolved" || t.status === "closed" ? 1 : 0);

  const core: CoreApi = {
    async overview() {
      const paid = db.payments.filter((p) => p.status === "successful" || p.status === "refunded" || p.status === "refund_pending");
      const open = db.tickets.filter((t) => !closed(t));
      return {
        users: db.users.length,
        verifiedDrivers: db.users.filter((u) => u.driverStatus === "approved").length,
        trips: tally<TripStatus>(TRIP_STATUSES, db.trips),
        bookings: tally<BookingStatus>(BOOKING_STATUSES, db.bookings),
        collectedKobo: sum(paid.map((p) => p.amountKobo - p.refundedKobo)),
        feeRevenueKobo: sum(db.bookings.filter((b) => PAID.has(b.status)).map((b) => b.feeKobo - Math.max(0, b.refundedKobo - b.fareTotalKobo))),
        alerts: {
          driversToReview: db.users.filter((u) => u.driverStatus === "pending").length,
          vehiclesToReview: db.users.flatMap((u) => u.vehicles).filter((v) => v.status === "pending").length,
          openTickets: open.length,
          openSos: open.filter((t) => t.category === "sos").length,
          disputedBookings: db.bookings.filter((b) => b.status === "disputed").length,
          settlementsReady: db.settlements.filter((s) => s.status === "ready").length,
          refundsNeedingReview: db.refunds.filter((r) => r.status === "needs_review").length,
          kycToReview: db.ops.kyc.filter((k) => k.subjectType === "customer" && k.status === "pending").length,
          companiesToReview: db.ops.companies.filter((c) => c.status === "pending").length,
          approvalsWaiting: db.ops.approvals.filter((a) => a.status === "waiting").length,
          openChargebacks: db.ops.chargebacks.filter((c) => c.status === "needs_response").length,
          openRiskFlags: db.ops.risk.filter((r) => r.status === "open").length,
        },
      } satisfies AdminOverview;
    },

    async analytics(from, to) {
      const inside = within(from, to);
      const trips = db.trips.filter((t) => t.status !== "draft" && inside(t.createdAt));
      const negotiations = db.negotiations.filter((n) => inside(n.createdAt));
      const bookings = db.bookings.filter((b) => inside(b.createdAt));
      const paid = bookings.filter((b) => PAID.has(b.status));
      const accepted = negotiations.filter((n) => n.status === "accepted");
      const paidIds = new Set(db.bookings.filter((b) => PAID.has(b.status)).map((b) => b.id));
      const completed = bookings.filter((b) => b.status === "completed");
      const cancelled = (rows: AdminBooking[]) => rows.filter((b) => b.cancelledAt);
      const fee = (b: AdminBooking) => b.feeKobo - Math.max(0, b.refundedKobo - b.fareTotalKobo);
      const perPassenger = new Map<string, number>();
      for (const b of completed) perPassenger.set(b.passenger.id, (perPassenger.get(b.passenger.id) ?? 0) + 1);
      const routes = new Map(trips.map((t) => [`${t.origin.name} to ${t.destination.name}`, t]));
      const days: string[] = [];
      for (let d = Date.parse(from); d <= Date.parse(to); d += DAY) days.push(new Date(d).toISOString().slice(0, 10));
      return {
        from, to,
        kpis: {
          registeredDrivers: db.users.filter((u) => u.driverStatus !== "not_submitted").length,
          verifiedDrivers: db.users.filter((u) => u.driverStatus === "approved").length,
          publishedTrips: trips.length,
          passengerOffers: sum(negotiations.map((n) => n.offers.filter((o) => o.by === "passenger").length)),
          negotiationSuccessPercent: share(accepted.length, negotiations.length),
          bookingConversionPercent: share(accepted.filter((n) => n.bookingId && paidIds.has(n.bookingId)).length, accepted.length),
          tripCompletionPercent: share(completed.length, paid.length),
          cancellationPercent: share(cancelled(bookings).length, bookings.length),
          averageSeatFareKobo: paid.length ? Math.round(sum(paid.map((b) => b.fareTotalKobo)) / sum(paid.map((b) => b.seats))) : null,
          platformRevenueKobo: sum(paid.map(fee)),
          repeatBookingPercent: share([...perPassenger.values()].filter((n) => n > 1).length, perPassenger.size),
        },
        byRoute: [...routes].map(([route, t]) => {
          const of = bookings.filter((b) => b.route === route);
          const paidOf = of.filter((b) => PAID.has(b.status));
          return {
            originCityId: t.origin.id, destinationCityId: t.destination.id, route,
            trips: trips.filter((x) => x.origin.id === t.origin.id && x.destination.id === t.destination.id).length,
            negotiations: negotiations.filter((n) => n.route === route).length, paidBookings: paidOf.length,
            completedBookings: of.filter((b) => b.status === "completed").length, cancelledBookings: cancelled(of).length, revenueKobo: sum(paidOf.map(fee)),
          };
        }).sort((a, b) => b.paidBookings - a.paidBookings),
        byDay: days.map((date) => {
          const of = paid.filter((b) => b.createdAt.startsWith(date));
          return {
            date, trips: trips.filter((t) => t.createdAt.startsWith(date)).length,
            offers: sum(negotiations.map((n) => n.offers.filter((o) => o.createdAt.startsWith(date)).length)),
            paidBookings: of.length, collectedKobo: sum(of.map((b) => b.totalKobo - b.refundedKobo)), feeKobo: sum(of.map(fee)),
          };
        }),
      };
    },

    async users(query) {
      return paginate(db.users.filter((u) =>
        (!query.drivers || u.driverStatus !== "not_submitted") && (!query.driverStatus || u.driverStatus === query.driverStatus) &&
        matches(query, u.status, u.legalName, u.phone, u.email, ...u.vehicles.map((v) => v.plateNumber))), query);
    },
    async user(id) {
      const user = db.users.find((u) => u.id === id);
      const w = db.ops.wallets.find((x) => x.owner.id === id);
      return user ? { ...user, wallet: w ? { id: w.id, balanceKobo: w.balanceKobo, creditKobo: w.creditKobo, status: w.status } : null } : null;
    },
    async suspendUser(id, reason) {
      need("users.write");
      const user = find(db.users, id);
      const why = reasonNeeded(reason);
      track("updated", "user", id, user, { status: "suspended", statusReason: why });
      Object.assign(user, { status: "suspended", statusReason: why });
      log("user.suspend", "user", id, { name: user.legalName, reason: why });
    },
    async reactivateUser(id) {
      need("users.write");
      const user = find(db.users, id);
      track("updated", "user", id, user, { status: "active", statusReason: null });
      Object.assign(user, { status: "active", statusReason: null });
      log("user.reactivate", "user", id, { name: user.legalName });
    },
    async decideDriver(id, request) {
      need("verification.write");
      const user = find(db.users, id);
      const before = { ...user.driver };
      decide(user.driver, request, [user.driver.licenceExpiresOn]);
      track("updated", "driver", id, before, { status: user.driver.status, reason: user.driver.reason });
      user.driverStatus = user.driver.status;
      user.driver.reviewedAt = stamp();
      const kyc = db.ops.kyc.find((k) => k.subjectId === id);
      if (kyc) Object.assign(kyc, { status: user.driver.status, reason: user.driver.reason });
      log(`driver.${request.decision}`, "user", id, { name: user.legalName, ...(user.driver.reason && { reason: user.driver.reason }) });
    },
    async vehicles(query) {
      need("verification.read");
      return paginate(db.users.flatMap((u) => u.vehicles.map((v) => ({ ...v, owner: person(u) })))
        .filter((v) => matches(query, v.status, v.plateNumber, v.make, v.model, v.owner.legalName)), query);
    },
    async vehicle(id) {
      need("verification.read");
      const owner = db.users.find((u) => u.vehicles.some((v) => v.id === id));
      return owner ? { ...find(owner.vehicles, id), owner: person(owner) } : null;
    },
    async decideVehicle(id, request) {
      need("verification.write");
      const vehicle = find(db.users.flatMap((u) => u.vehicles), id);
      const before = { ...vehicle };
      decide(vehicle, request, vehicle.documents.map((d) => d.expiresOn));
      track("updated", "vehicle", id, before, { status: vehicle.status, reason: vehicle.reason });
      log(`vehicle.${request.decision}`, "vehicle", id, { plate: vehicle.plateNumber, ...(vehicle.reason && { reason: vehicle.reason }) });
    },
    async file(id) {
      need("verification.read");
      const kind = id.replace(/[^a-z0-9-]/gi, "");
      return new Response(
        `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 400"><rect width="640" height="400" fill="#e4f1ea"/><text x="320" y="195" text-anchor="middle" font-family="sans-serif" font-size="28" fill="#14201b">Sample document</text><text x="320" y="230" text-anchor="middle" font-family="sans-serif" font-size="16" fill="#5d6b64">${kind}</text></svg>`,
        { headers: { "content-type": "image/svg+xml" } },
      );
    },

    async trips(query) {
      const inside = within(query.from, query.to);
      return paginate(db.trips.filter((t) => (!query.driverId || t.driver.id === query.driverId) && inside(t.departureAt) &&
        matches(query, t.status, `${t.origin.name} to ${t.destination.name}`, t.driver.legalName, t.vehicle.plateNumber)), query);
    },
    async trip(id) {
      const trip = db.trips.find((t) => t.id === id);
      if (!trip) return null;
      return {
        ...trip, bookings: db.bookings.filter((b) => b.tripId === id),
        lastLocation: trip.status === "in_progress" ? { tripId: id, lat: 8.8486, lng: 7.8776, recordedAt: new Date(Date.now() - 4 * 60_000).toISOString() } : null,
      };
    },
    async cancelTrip(id, reason) {
      need("support.write");
      const trip = find(db.trips, id);
      if (trip.status !== "published" && trip.status !== "full") throw new ApiFailure("Only a published or full trip can be cancelled.");
      const why = reasonNeeded(reason);
      Object.assign(trip, { status: "cancelled", cancelReason: why, cancelledAt: stamp(), seatsAvailable: trip.seatsTotal });
      for (const b of db.bookings.filter((b) => b.tripId === id && !b.cancelledAt && b.status !== "expired")) {
        const paid = PAID.has(b.status);
        if (paid) refund(b, b.totalKobo - b.refundedKobo, why);
        move(b, paid ? "refunded" : "cancelled", why);
        Object.assign(b, { cancelledAt: stamp(), cancelReason: why, payBefore: null });
      }
      for (const n of db.negotiations.filter((n) => n.tripId === id && n.expiresAt)) {
        n.status = "expired";
        n.expiresAt = null;
        n.offers[n.offers.length - 1]!.status = "expired";
      }
      log("trip.cancel", "trip", id, { reason: why });
    },
    async negotiations(query) {
      return paginate(db.negotiations.filter((n) => (!query.tripId || n.tripId === query.tripId) &&
        (!query.userId || n.passenger.id === query.userId || n.driver.id === query.userId) &&
        matches(query, n.status, n.route, n.passenger.legalName, n.driver.legalName)), query);
    },
    async negotiation(id) {
      return db.negotiations.find((n) => n.id === id) ?? null;
    },
    async bookings(query) {
      return paginate(db.bookings.filter((b) => (!query.tripId || b.tripId === query.tripId) &&
        (!query.userId || b.passenger.id === query.userId || b.driver.id === query.userId) &&
        matches(query, b.status, b.reference, b.route, b.passenger.legalName, b.driver.legalName)), query);
    },
    async booking(id) {
      const booking = db.bookings.find((b) => b.id === id);
      if (!booking) return null;
      const payments = db.payments.filter((p) => p.bookingId === id);
      return {
        ...booking, payments, refunds: db.refunds.filter((r) => payments.some((p) => p.id === r.paymentId)),
        settlement: db.settlements.find((s) => s.bookingId === id) ?? null, tickets: db.tickets.filter((t) => t.bookingId === id), history: db.history.get(id) ?? [],
      };
    },
    async resolveDispute(id, request) {
      need("support.write");
      const booking = find(db.bookings, id);
      if (booking.status !== "disputed" && booking.status !== "no_show") throw new ApiFailure("This booking is not waiting for a decision.");
      const note = reasonNeeded(request.note);
      if (request.outcome === "refund") refund(booking, request.refundKobo ?? 0, note);
      const returned = request.outcome === "refund" && booking.refundedKobo >= booking.fareTotalKobo;
      move(booking, returned ? "refunded" : "completed", note);
      booking.completedAt = returned ? null : stamp();
      const settlement = db.settlements.find((s) => s.bookingId === id);
      if (settlement?.status === "on_hold") Object.assign(settlement, { status: "ready", note: null });
      log("booking.resolve_dispute", "booking", id, { reference: booking.reference, outcome: request.outcome, note });
    },

    async payments(query) {
      need("payments.read");
      return paginate(db.payments.filter((p) => matches(query, p.status, p.reference, p.bookingReference, p.passenger.legalName)), query);
    },
    async payment(id) {
      need("payments.read");
      const payment = db.payments.find((p) => p.id === id);
      return payment ? { ...payment, refunds: db.refunds.filter((r) => r.paymentId === id), waitingApproval: waitingFor(id) } : null;
    },
    async refundPayment(id, request) {
      need("payments.write");
      const payment = find(db.payments, id);
      const settlement = db.settlements.find((s) => s.bookingId === payment.bookingId);
      if (settlement?.status === "paid" || settlement?.status === "processing") throw new ApiFailure("The driver has already been paid for this booking.");
      const reason = reasonNeeded(request.reason);
      const amount = request.amountKobo ?? payment.amountKobo - payment.refundedKobo;
      if (amount > payment.amountKobo - payment.refundedKobo) throw new ApiFailure("The amount must be at most what is left of the payment.", 400);
      if (waitingFor(id)) throw new ApiFailure("A refund of this payment is already waiting for approval.");
      const send = () => {
        const booking = find(db.bookings, payment.bookingId);
        refund(booking, amount, reason, request.to);
        if (payment.status === "refunded") move(booking, "refunded", reason);
      };
      if (amount > db.settings.refundApprovalAboveKobo) {
        const approval: Approval = {
          id: crypto.randomUUID(), type: "refund", summary: `Refund of ${payment.bookingReference} to ${payment.passenger.legalName}`, amountKobo: amount, targetType: "payment", targetId: id, reason,
          status: "waiting", requestedBy: { id: admin.id, name: admin.name }, decidedBy: null, decisionNote: null, createdAt: stamp(), decidedAt: null,
        };
        db.ops.approvals.unshift(approval);
        db.ops.pending.set(approval.id, send);
      } else send();
      log("payment.refund", "payment", id, { reference: payment.reference, amountKobo: amount, reason });
    },
    async refunds(query) {
      need("payments.read");
      return paginate(db.refunds.filter((r) => matches(query, r.status, r.id, r.reason)), query);
    },
    async resolveRefund(id, request) {
      need("payments.write");
      const row = find(db.refunds, id);
      if (row.status !== "needs_review") throw new ApiFailure("This refund is not waiting for a review.");
      const payment = find(db.payments, row.paymentId);
      const booking = find(db.bookings, payment.bookingId);
      const at = stamp();
      Object.assign(row, { status: "processed", processedAt: at });
      payment.status = "refunded";
      payment.refundedKobo = booking.refundedKobo = row.amountKobo;
      db.ledger.unshift({ id: crypto.randomUUID(), type: "refund", amountKobo: -row.amountKobo, bookingId: booking.id, bookingReference: booking.reference, reference: id, createdAt: at });
      move(booking, "refunded", request.outcome === "retry" ? "Refund sent again" : "Refund confirmed at the gateway");
      log("refund.resolve", "refund", id, { outcome: request.outcome });
    },
    async settlements(query) {
      need("payments.read");
      return paginate(db.settlements.filter((s) => (!query.driverId || s.driver.id === query.driverId) && matches(query, s.status, s.bookingReference, s.driver.legalName)), query);
    },
    async releaseSettlement(id) {
      need("payments.write");
      const s = find(db.settlements, id);
      if (s.status !== "ready" && s.status !== "failed") throw new ApiFailure("Only a ready or failed settlement can be released.");
      s.status = "processing";
      s.failureReason = null;
      log("settlement.release", "settlement", id, { booking: s.bookingReference, amountKobo: s.amountKobo });
    },
    async holdSettlement(id, reason) {
      need("payments.write");
      const s = find(db.settlements, id);
      if (s.status !== "ready" && s.status !== "pending") throw new ApiFailure("Only a pending or ready settlement can be held.");
      s.note = reasonNeeded(reason);
      s.status = "on_hold";
      log("settlement.hold", "settlement", id, { booking: s.bookingReference, reason: s.note });
    },
    async unholdSettlement(id) {
      need("payments.write");
      const s = find(db.settlements, id);
      if (s.status !== "on_hold") throw new ApiFailure("This settlement is not on hold.");
      const booking = find(db.bookings, s.bookingId);
      if (booking.status === "disputed" || booking.status === "no_show") throw new ApiFailure("Decide the dispute on the booking first.");
      s.status = booking.status === "completed" ? "ready" : "pending";
      s.note = null;
      log("settlement.unhold", "settlement", id, { booking: s.bookingReference });
    },
    async ledger(query) {
      need("payments.read");
      const inside = within(query.from, query.to);
      return paginate(db.ledger.filter((l) => inside(l.createdAt) && (!query.bookingId || l.bookingId === query.bookingId) && matches({ q: query.q }, "", l.reference, l.bookingReference)), query);
    },
    async reconciliation(from, to) {
      need("payments.read");
      const inside = within(from, to);
      const total = (type: string) => sum(db.ledger.filter((l) => l.type === type && inside(l.createdAt)).map((l) => l.amountKobo));
      const [paymentsKobo, refundsKobo, payoutsKobo] = [total("payment"), -total("refund"), -total("payout")];
      const chargebacksKobo = -total("chargeback");
      const held = (key: "balanceKobo" | "creditKobo") => sum(db.ops.wallets.map((w) => w[key]));
      return {
        from, to, paymentsKobo, refundsKobo, payoutsKobo, topUpsKobo: total("top_up"), chargebacksKobo, balanceKobo: paymentsKobo - refundsKobo - payoutsKobo - chargebacksKobo,
        walletBalanceKobo: held("balanceKobo"), walletCreditKobo: held("creditKobo"), walletDifferences: [], differences: [],
      };
    },

    async tickets(query) {
      need("tickets.read");
      return paginate(db.tickets.filter((t) => (!query.category || t.category === query.category) && (!query.userId || t.user?.id === query.userId) &&
        matches(query, t.status, t.reference, t.subject, t.user?.legalName))
        .sort((a, b) => closed(a) - closed(b) || ticketsOrder[a.priority] - ticketsOrder[b.priority] || b.createdAt.localeCompare(a.createdAt)), query);
    },
    async ticket(id) {
      need("tickets.read");
      return db.tickets.find((t) => t.id === id) ?? null;
    },
    async updateTicket(id, request) {
      need("support.write");
      const t = find(db.tickets, id);
      if (request.status === "resolved" && !(request.resolution ?? t.resolution)?.trim()) throw new ApiFailure("Say how this was resolved. The user will see it.", 400);
      if (request.status) t.status = request.status;
      if (request.priority) t.priority = request.priority;
      if (request.resolution !== undefined) t.resolution = request.resolution.trim() || null;
      if (request.assignedToId !== undefined) {
        const owner = request.assignedToId ? find(db.admins, request.assignedToId) : null;
        t.assignedTo = owner && { id: owner.id, name: owner.name };
      }
      t.updatedAt = stamp();
      log("ticket.update", "ticket", id, { reference: t.reference, status: t.status, priority: t.priority });
    },
    async addTicketNote(id, body) {
      need("support.write");
      const t = find(db.tickets, id);
      if (!body.trim()) throw new ApiFailure("Write the note first.", 400);
      t.notes.push({ id: crypto.randomUUID(), adminName: admin.name, body: body.trim(), createdAt: stamp() });
      log("ticket.note", "ticket", id, { reference: t.reference });
    },

    async settings() {
      return { ...db.settings };
    },
    async saveSettings(next) {
      need("settings.write");
      log("settings.update", "settings", null, { from: db.settings, to: { ...db.settings, ...next } });
      track("updated", "settings", "settings", db.settings, next);
      db.settings = { ...db.settings, ...next };
    },
    async audit(query) {
      need("audit");
      const inside = within(query.from, query.to);
      return paginate(db.audit.filter((a) => (!query.adminId || a.admin?.id === query.adminId) && (!query.targetId || a.targetId === query.targetId) && inside(a.createdAt) && matches({ q: query.q }, "", a.action, a.admin?.name, a.targetId, JSON.stringify(a.detail))), query);
    },
    async admins(query) {
      need("admins");
      return paginate(db.admins, query);
    },
    async createAdmin(request) {
      need("admins");
      if (db.admins.some((a) => a.email === request.email)) throw new ApiFailure("An administrator already uses this email.");
      const row: Admin = { id: crypto.randomUUID(), name: request.name, email: request.email, role: request.role, active: true, twoStep: false, lastLoginAt: null, createdAt: stamp() };
      db.admins.push(row);
      log("admin.create", "admin", row.id, { email: row.email, role: row.role });
    },
    async updateAdmin(id, { password, resetTwoStep, ...request }) {
      need("admins");
      if (id === admin.id && (request.active === false || (request.role && request.role !== admin.role))) throw new ApiFailure("You can't remove your own access.");
      const row = find(db.admins, id);
      const next = { ...request, ...(resetTwoStep && { twoStep: false }) };
      track("updated", "admin", id, row, next);
      Object.assign(row, next);
      log("admin.update", "admin", id, { name: row.name, ...next, ...(password && { password: "changed" }) });
    },
  };
  const tools: Tools = { admin, db, need, reasonNeeded, find, stamp, log, track, decide };
  return { ...core, ...operationsApi({ ...tools, core }), ...insightApi(tools) };
}
