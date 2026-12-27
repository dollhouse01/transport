import { and, eq, inArray } from 'drizzle-orm';
import type { Booking, CancellationPreview, Party, Settings, SettlementStatus } from '../../contract/interride-api.js';
import type { UserRow } from '../common/auth.js';
import { naira } from '../common/notify.js';
import { percentOf, rulesFor, type SettingsService } from '../common/settings.js';
import { DAY, HOUR, iso, isoOrNull, MINUTE } from '../common/time.js';
import { byKey, fetchIn, loadUsers, publicUser, tripViews } from '../common/views.js';
import type { Queries, TripRow } from '../db/db.js';
import { reviews, settlements, trips, vehicles } from '../db/schema.js';
import { canBoard } from '../trips/boarding.js';
import { type BookingRow, HOLDING, UNPAID } from './lifecycle.js';

const PAID_AND_VISIBLE = ['confirmed', 'checked_in', 'in_progress', 'completed', 'disputed', 'no_show'];

/** What one side can do now. The endpoints check the same flags the app draws its buttons from. */
export function bookingActions(
  b: BookingRow,
  trip: TripRow,
  role: Party,
  settings: Settings,
  known: { reviewed: boolean; settlement: SettlementStatus | undefined },
): Booking['can'] {
  const rules = rulesFor(settings, trip);
  const now = Date.now();
  const departed = trip.departureAt.getTime() <= now;
  const notStarted = trip.status === 'published' || trip.status === 'full';
  const unpaid = UNPAID.includes(b.status);
  const passenger = role === 'passenger';
  const since = (at: Date | null, ms: number) => at !== null && at.getTime() + ms > now;
  const payoutStillHere = !['processing', 'paid'].includes(known.settlement ?? '');
  return {
    pay: passenger && unpaid && b.payBefore.getTime() > now,
    cancel: passenger && HOLDING.includes(b.status) && notStarted && (unpaid || !departed),
    checkIn: !passenger && b.status === 'confirmed' && canBoard(trip),
    markNoShow:
      !passenger &&
      b.status === 'confirmed' &&
      (notStarted || trip.status === 'in_progress') &&
      trip.departureAt.getTime() + rules.noShowGraceMinutes * MINUTE <= now,
    confirmArrival: passenger && b.status === 'in_progress' && !b.passengerConfirmedAt,
    dispute:
      passenger &&
      payoutStillHere &&
      ((['confirmed', 'checked_in'].includes(b.status) && departed) ||
        ['in_progress', 'no_show'].includes(b.status) ||
        (b.status === 'completed' && since(b.completedAt, rules.completionTimeoutHours * HOUR))),
    review: b.status === 'completed' && !known.reviewed,
    message:
      ['confirmed', 'checked_in', 'in_progress', 'disputed', 'no_show'].includes(b.status) ||
      (b.status === 'completed' && since(b.completedAt, DAY)),
  };
}

export async function bookingViews(
  q: Queries,
  settings: SettingsService,
  viewer: UserRow,
  rows: BookingRow[],
): Promise<Booking[]> {
  const ids = rows.map((b) => b.id);
  const rules = await settings.get(q);
  const tripRows = byKey(
    await fetchIn(rows.map((b) => b.tripId), (list) => q.select().from(trips).where(inArray(trips.id, list))),
    'id',
  );
  const tripById = byKey(await tripViews(q, settings, [...tripRows.values()]), 'id');
  const people = byKey(await loadUsers(q, rows.map((b) => b.passengerId)), 'id');
  const plates = byKey(
    await fetchIn([...tripRows.values()].map((t) => t.vehicleId), (list) =>
      q.select({ id: vehicles.id, plateNumber: vehicles.plateNumber }).from(vehicles).where(inArray(vehicles.id, list)),
    ),
    'id',
  );
  const reviewed = new Set(
    (
      await fetchIn(ids, (list) =>
        q
          .select({ bookingId: reviews.bookingId })
          .from(reviews)
          .where(and(inArray(reviews.bookingId, list), eq(reviews.reviewerId, viewer.id))),
      )
    ).map((r) => r.bookingId),
  );
  const owed = byKey(
    await fetchIn(ids, (list) =>
      q
        .select({ bookingId: settlements.bookingId, status: settlements.status })
        .from(settlements)
        .where(inArray(settlements.bookingId, list)),
    ),
    'bookingId',
  );
  return rows.map((b) => {
    const trip = tripRows.get(b.tripId)!;
    const myRole: Party = b.passengerId === viewer.id ? 'passenger' : 'driver';
    const showPaidDetails = myRole === 'passenger' && PAID_AND_VISIBLE.includes(b.status);
    return {
      id: b.id,
      reference: b.reference,
      status: b.status,
      myRole,
      trip: tripById.get(b.tripId)!,
      passenger: publicUser(people.get(b.passengerId)!),
      negotiationId: b.negotiationId,
      seats: b.seats,
      farePerSeatKobo: b.farePerSeatKobo,
      fareTotalKobo: b.fareTotalKobo,
      feeKobo: b.feeKobo,
      totalKobo: b.totalKobo,
      refundedKobo: b.refundedKobo,
      fromWalletKobo: b.walletBalanceKobo + b.walletCreditKobo,
      payBefore: UNPAID.includes(b.status) ? iso(b.payBefore) : null,
      boardingCode: showPaidDetails ? b.boardingCode : null,
      plateNumber: showPaidDetails ? plates.get(trip.vehicleId)!.plateNumber : null,
      confirmedAt: isoOrNull(b.confirmedAt),
      checkedInAt: isoOrNull(b.checkedInAt),
      driverCompletedAt: isoOrNull(b.driverCompletedAt),
      passengerConfirmedAt: isoOrNull(b.passengerConfirmedAt),
      completedAt: isoOrNull(b.completedAt),
      cancelledAt: isoOrNull(b.cancelledAt),
      cancelReason: b.cancelReason,
      can: bookingActions(b, trip, myRole, rules, { reviewed: reviewed.has(b.id), settlement: owed.get(b.id)?.status }),
      createdAt: iso(b.createdAt),
    };
  });
}

/** What a passenger gets back when they cancel now. */
export function cancellationTerms(
  b: BookingRow,
  trip: TripRow,
  settings: Settings,
  refundable: { fareKobo: number; feeKobo: number },
): CancellationPreview & { refund: { fareKobo: number; feeKobo: number } } {
  if (UNPAID.includes(b.status)) {
    return { refundKobo: 0, keptKobo: 0, explanation: 'You have not paid, so nothing is charged.', refund: { fareKobo: 0, feeKobo: 0 } };
  }
  const rules = rulesFor(settings, trip);
  const hours = rules.cancelFullRefundHoursBefore === 1 ? '1 hour' : `${rules.cancelFullRefundHoursBefore} hours`;
  const early = trip.departureAt.getTime() - Date.now() >= rules.cancelFullRefundHoursBefore * HOUR;
  const percent = early ? 100 : rules.cancelLateRefundPercent;
  const refund = {
    fareKobo: percentOf(refundable.fareKobo, percent),
    feeKobo: rules.cancelFeeRefundable ? refundable.feeKobo : 0,
  };
  const refundKobo = refund.fareKobo + refund.feeKobo;
  const keptKobo = refundable.fareKobo + refundable.feeKobo - refundKobo;
  const timing = `${early ? 'at least' : 'less than'} ${hours}`;
  const fee = rules.cancelFeeRefundable || !refundable.feeKobo ? '' : ` The ${naira(refundable.feeKobo)} booking fee is not refunded.`;
  return { refundKobo, keptKobo, explanation: `Cancelling ${timing} before departure returns ${percent}% of the fare.${fee}`, refund };
}
