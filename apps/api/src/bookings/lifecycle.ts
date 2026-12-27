import { Injectable } from '@nestjs/common';
import { and, eq, inArray, isNotNull, ne, sql } from 'drizzle-orm';
import type {
  BookingEvent,
  BookingStatus,
  Kobo,
  Party,
  SettlementStatus,
  TicketCategory,
  TicketPriority,
  TripStatus,
} from '../../contract/interride-api.js';
import { randomDigits, readableCode } from '../common/crypto.js';
import { conflict } from '../common/errors.js';
import { naira, Notifier } from '../common/notify.js';
import { route } from '../common/cities.js';
import { feeFor, rulesFor, SettingsService } from '../common/settings.js';
import { earliest, inFuture, MINUTE } from '../common/time.js';
import type { TripRow, Tx } from '../db/db.js';
import {
  bookingEvents,
  bookings,
  chargebacks,
  driverProfiles,
  negotiations,
  payments,
  refunds,
  settlements,
  tickets,
  trips,
  users,
  vehicles,
} from '../db/schema.js';
import { AdminRealtime, Realtime } from '../realtime/realtime.js';
import { WalletsService } from '../wallets/wallets.service.js';

export type BookingRow = typeof bookings.$inferSelect;
export type NegotiationRow = typeof negotiations.$inferSelect;
export type PaymentRow = typeof payments.$inferSelect;
export type EventActor = BookingEvent['actor'];

export const UNPAID: BookingStatus[] = ['awaiting_payment', 'payment_processing'];
/** On a refund that waits for the bank's decision on a chargeback. */
export const HELD_FOR_BANK = 'The bank has an open chargeback on this payment';
/** Bookings whose seats count in `trips.seatsTaken` before the journey starts. */
export const HOLDING: BookingStatus[] = [...UNPAID, 'confirmed', 'checked_in'];

/**
 * The state changes that several parts of the app share. Every method takes a transaction from
 * `Db.withTrip`, which holds the trip's lock; `trip` objects are updated in place to match.
 */
@Injectable()
export class Lifecycle {
  constructor(
    private readonly settings: SettingsService,
    private readonly notifier: Notifier,
    private readonly realtime: Realtime,
    private readonly admins: AdminRealtime,
    private readonly wallets: WalletsService,
  ) {}

  async updateTrip(tx: Tx, trip: TripRow, changes: Partial<TripRow>) {
    const before = trip.status;
    const [row] = await tx.update(trips).set(changes).where(eq(trips.id, trip.id)).returning();
    Object.assign(trip, row);
    if (trip.status !== before) {
      const riders = await tx
        .select({ id: bookings.passengerId })
        .from(bookings)
        .where(and(eq(bookings.tripId, trip.id), inArray(bookings.status, [...HOLDING, 'in_progress'])));
      const status: TripStatus = trip.status;
      tx.afterCommit(() =>
        this.realtime.send([trip.driverId, ...riders.map((r) => r.id)], 'trip.updated', { tripId: trip.id, status }),
      );
    }
  }

  private async takeSeats(tx: Tx, trip: TripRow, seats: number) {
    const seatsTaken = trip.seatsTaken + seats;
    if (seatsTaken > trip.seatsTotal) throw conflict('SEATS_UNAVAILABLE', 'There are not enough seats left on this trip');
    await this.updateTrip(tx, trip, { seatsTaken, status: seatsTaken === trip.seatsTotal ? 'full' : 'published' });
  }

  async releaseSeats(tx: Tx, trip: TripRow, booking: BookingRow) {
    await this.updateTrip(tx, trip, {
      seatsTaken: trip.seatsTaken - booking.seats,
      // Only a full trip opens up again; a cancelled or started one stays as it is.
      status: trip.status === 'full' ? 'published' : trip.status,
    });
  }

  async requireBookable(tx: Tx, trip: TripRow, passengerId: string) {
    if (trip.driverId === passengerId) throw conflict('OWN_TRIP', 'This is your own trip');
    if (trip.status === 'full') throw conflict('SEATS_UNAVAILABLE', 'This trip is full');
    if (trip.status !== 'published' || trip.departureAt <= new Date()) {
      throw conflict('TRIP_NOT_BOOKABLE', 'This trip can no longer be booked');
    }
    const [driver] = await tx
      .select({ account: users.status, verification: driverProfiles.status, vehicle: vehicles.status })
      .from(users)
      .innerJoin(driverProfiles, eq(driverProfiles.userId, users.id))
      .innerJoin(vehicles, eq(vehicles.id, trip.vehicleId))
      .where(eq(users.id, trip.driverId));
    if (driver?.account !== 'active' || driver.verification !== 'approved' || driver.vehicle !== 'approved') {
      throw conflict('TRIP_NOT_BOOKABLE', 'This trip cannot be booked right now');
    }
  }

  /** Locks the fare, holds the seats and starts the payment clock. */
  async createBooking(
    tx: Tx,
    trip: TripRow,
    input: { passengerId: string; seats: number; farePerSeatKobo: Kobo; negotiationId?: string; actor: Party },
  ): Promise<BookingRow> {
    await this.requireBookable(tx, trip, input.passengerId);
    const open = await tx.$count(
      bookings,
      and(eq(bookings.tripId, trip.id), eq(bookings.passengerId, input.passengerId), inArray(bookings.status, UNPAID)),
    );
    if (open) throw conflict('INVALID_STATE', 'There is already an unpaid booking for this passenger on this trip');
    await this.takeSeats(tx, trip, input.seats);
    const rules = rulesFor(await this.settings.get(tx), trip);
    const fareTotalKobo = input.farePerSeatKobo * input.seats;
    const feeKobo = feeFor(rules, fareTotalKobo);
    const [booking] = await tx
      .insert(bookings)
      .values({
        reference: `R2G-${readableCode(8)}`,
        tripId: trip.id,
        driverId: trip.driverId,
        passengerId: input.passengerId,
        negotiationId: input.negotiationId,
        status: 'awaiting_payment',
        seats: input.seats,
        farePerSeatKobo: input.farePerSeatKobo,
        fareTotalKobo,
        feeKobo,
        totalKobo: fareTotalKobo + feeKobo,
        payBefore: earliest(inFuture(rules.paymentWindowMinutes * MINUTE), trip.departureAt),
        boardingCode: randomDigits(4),
      })
      .returning();
    await this.recordStatus(tx, booking!, input.actor);
    if (input.actor === 'driver') {
      await this.notifier.notify(
        tx,
        input.passengerId,
        'booking_awaiting_payment',
        'Pay to confirm your seat',
        `${route(trip)}: ${naira(booking!.totalKobo)}. Your seat is held for ${rules.paymentWindowMinutes} minutes.`,
        { tripId: trip.id, bookingId: booking!.id },
      );
    }
    return booking!;
  }

  /** Takes the seats again for a payment that came in after the hold ended. */
  async reviveBooking(tx: Tx, trip: TripRow, booking: BookingRow): Promise<boolean> {
    const free = trip.seatsTotal - trip.seatsTaken;
    if (trip.status !== 'published' || trip.departureAt <= new Date() || free < booking.seats) return false;
    await this.takeSeats(tx, trip, booking.seats);
    return true;
  }

  async setBooking(
    tx: Tx,
    booking: BookingRow,
    actor: EventActor,
    changes: Partial<BookingRow>,
    note?: string,
  ): Promise<BookingRow> {
    const [row] = await tx.update(bookings).set(changes).where(eq(bookings.id, booking.id)).returning();
    if (row!.status !== booking.status) await this.recordStatus(tx, row!, actor, note);
    else this.announce(tx, row!);
    return row!;
  }

  private async recordStatus(tx: Tx, booking: BookingRow, actor: EventActor, note?: string) {
    await tx.insert(bookingEvents).values({ bookingId: booking.id, status: booking.status, actor, note });
    this.announce(tx, booking);
  }

  private announce(tx: Tx, { id, status, passengerId, driverId }: BookingRow) {
    tx.afterCommit(() => this.realtime.send([passengerId, driverId], 'booking.updated', { bookingId: id, status }));
  }

  async expireBooking(tx: Tx, trip: TripRow, booking: BookingRow) {
    await this.wallets.setBookingPart(tx, booking, 0);
    await this.setBooking(tx, booking, 'system', { status: 'expired' }, 'Not paid in time');
    await this.releaseSeats(tx, trip, booking);
    await this.notifier.notify(
      tx,
      booking.passengerId,
      'booking_expired',
      'Your seat was released',
      `The payment time for ${route(trip)} ran out.`,
      { tripId: trip.id, bookingId: booking.id },
    );
  }

  /** Ends every open negotiation on a trip that can no longer be booked. */
  async closeNegotiations(tx: Tx, trip: TripRow, status: 'declined' | 'expired') {
    const closed = await tx
      .update(negotiations)
      .set({ status, turn: null, expiresAt: null, closedBy: 'system', closedAt: new Date() })
      .where(and(eq(negotiations.tripId, trip.id), isNotNull(negotiations.turn)))
      .returning();
    for (const n of closed) this.announceNegotiation(tx, n);
  }

  announceNegotiation(tx: Tx, { id, status, passengerId, driverId }: NegotiationRow) {
    tx.afterCommit(() => this.realtime.send([passengerId, driverId], 'negotiation.updated', { negotiationId: id, status }));
  }

  /** What was paid for a booking and has not been given, or promised, back. */
  async refundable(tx: Tx, booking: BookingRow): Promise<{ payment: PaymentRow | undefined; fareKobo: Kobo; feeKobo: Kobo }> {
    // A second payment for the same booking is refunded on its own and never appears here.
    const [payment] = await tx
      .select()
      .from(payments)
      .where(and(eq(payments.bookingId, booking.id), eq(payments.countsForBooking, true)));
    if (!payment) return { payment: undefined, fareKobo: 0, feeKobo: 0 };
    const [given] = await tx
      .select({
        total: sql<number>`coalesce(sum(${refunds.amountKobo}), 0)`.mapWith(Number),
        fee: sql<number>`coalesce(sum(${refunds.feeKobo}), 0)`.mapWith(Number),
      })
      .from(refunds)
      .where(eq(refunds.paymentId, payment.id));
    return {
      payment,
      fareKobo: booking.fareTotalKobo - (given!.total - given!.fee),
      feeKobo: booking.feeKobo - given!.fee,
    };
  }

  async refundableTotal(tx: Tx, booking: BookingRow): Promise<Kobo> {
    const { fareKobo, feeKobo } = await this.refundable(tx, booking);
    return fareKobo + feeKobo;
  }

  /**
   * Queues a refund; the job sends it after this transaction is saved. The card's part goes first and
   * the wallet's part last, each back to where it came from unless `to` is "wallet". False when there
   * was nothing to give back, which includes a payment the bank has already taken back.
   */
  async queueRefund(
    tx: Tx,
    booking: BookingRow,
    payment: PaymentRow,
    amount: { fareKobo: Kobo; feeKobo: Kobo },
    reason: string,
    to: 'original' | 'wallet' = 'original',
  ): Promise<boolean> {
    const total = amount.fareKobo + amount.feeKobo;
    if (total <= 0) return false;
    const [given] = await tx
      .select({
        card: sql<number>`coalesce(sum(${refunds.amountKobo}) filter (where ${refunds.source} = 'gateway'), 0)`.mapWith(Number),
        balance: sql<number>`coalesce(sum(${refunds.amountKobo} - ${refunds.creditKobo}) filter (where ${refunds.source} = 'wallet'), 0)`.mapWith(Number),
      })
      .from(refunds)
      .where(eq(refunds.paymentId, payment.id));
    const card = Math.min(total, payment.gateway === 'wallet' ? 0 : payment.amountKobo - given!.card);
    const wallet = total - card;
    const cardFee = Math.min(amount.feeKobo, card);
    const [bank] = await tx
      .select()
      .from(chargebacks)
      .where(and(eq(chargebacks.paymentId, payment.id), ne(chargebacks.status, 'won')));
    const row = () => ({ reference: `rf-${readableCode(16).toLowerCase()}`, paymentId: payment.id, bookingId: booking.id, reason });
    const rows: (typeof refunds.$inferInsert)[] = [];
    if (card > 0 && bank?.status !== 'lost') {
      rows.push({
        ...row(),
        amountKobo: card,
        feeKobo: cardFee,
        destination: to,
        // Paying now and losing the dispute later would pay the passenger twice.
        ...(bank && { status: 'needs_review' as const, failureReason: HELD_FOR_BANK }),
      });
    }
    if (wallet > 0) {
      rows.push({
        ...row(),
        amountKobo: wallet,
        feeKobo: amount.feeKobo - cardFee,
        source: 'wallet',
        destination: 'wallet',
        // Their own money first, gifted credit last.
        creditKobo: wallet - Math.min(wallet, booking.walletBalanceKobo - given!.balance),
      });
    }
    if (!rows.length) return false;
    await tx.insert(refunds).values(rows);
    await tx.update(payments).set({ status: 'refund_pending' }).where(eq(payments.id, payment.id));
    return true;
  }

  /**
   * Moves what the driver is owed to a new state, less any fare refunded. Leaves a payout that is
   * already on its way, and a hold an admin placed, alone.
   */
  async setSettlement(tx: Tx, booking: BookingRow, status: SettlementStatus, note: string | null = null) {
    const { fareKobo } = await this.refundable(tx, booking);
    await tx
      .update(settlements)
      .set({
        amountKobo: fareKobo,
        status: fareKobo <= 0 ? 'cancelled' : sql`case when ${settlements.manualHold} then 'on_hold' else ${status} end`,
        note: sql`case when ${settlements.manualHold} then ${settlements.note} else ${note} end`,
      })
      .where(and(eq(settlements.bookingId, booking.id), inArray(settlements.status, ['pending', 'on_hold', 'ready', 'failed', 'cancelled'])));
  }

  /** Cancels one booking and gives back `refund`, which is at most what is refundable. */
  async cancelBooking(
    tx: Tx,
    trip: TripRow,
    booking: BookingRow,
    actor: EventActor,
    reason: string,
    refund: { fareKobo: Kobo; feeKobo: Kobo },
    refundTo?: 'original' | 'wallet',
  ): Promise<BookingRow> {
    const { payment } = await this.refundable(tx, booking);
    if (!payment) await this.wallets.setBookingPart(tx, booking, 0);
    const owesRefund = payment !== undefined && (await this.queueRefund(tx, booking, payment, refund, reason, refundTo));
    const updated = await this.setBooking(
      tx,
      booking,
      actor,
      { status: owesRefund ? 'refund_pending' : 'cancelled', cancelledAt: new Date(), cancelReason: reason },
      reason,
    );
    if (HOLDING.includes(booking.status)) await this.releaseSeats(tx, trip, booking);
    if (payment) await this.setSettlement(tx, updated, 'on_hold', 'Fare kept after a late cancellation');
    return updated;
  }

  async completeBooking(tx: Tx, booking: BookingRow, actor: EventActor, note?: string): Promise<BookingRow> {
    const updated = await this.setBooking(tx, booking, actor, { status: 'completed', completedAt: new Date() }, note);
    await this.setSettlement(tx, updated, 'ready');
    for (const userId of [booking.passengerId, booking.driverId]) {
      await this.notifier.notify(tx, userId, 'journey_completed', 'Journey completed', 'How was it? Leave a review.', {
        bookingId: booking.id,
        tripId: booking.tripId,
      });
    }
    return updated;
  }

  /** Cancels a trip for everyone on it. Paid passengers get everything back, the fee included. */
  async cancelTrip(tx: Tx, trip: TripRow, actor: EventActor, reason: string) {
    const active = await tx
      .select()
      .from(bookings)
      .where(and(eq(bookings.tripId, trip.id), inArray(bookings.status, HOLDING)));
    await this.updateTrip(tx, trip, { status: 'cancelled', cancelledAt: new Date(), cancelReason: reason });
    await this.closeNegotiations(tx, trip, 'declined');
    for (const booking of active) {
      await this.cancelBooking(tx, trip, booking, actor, `Trip cancelled: ${reason}`, await this.refundable(tx, booking));
      await this.notifier.notify(
        tx,
        booking.passengerId,
        'trip_cancelled',
        'Your trip was cancelled',
        `${route(trip)}: ${reason}${UNPAID.includes(booking.status) ? '' : ' You will get a full refund.'}`,
        { tripId: trip.id, bookingId: booking.id },
      );
    }
  }

  announceTicket(tx: Tx, { id, category, priority, subject }: typeof tickets.$inferSelect) {
    tx.afterCommit(() => this.admins.send('tickets', 'ticket.created', { ticketId: id, category, priority, subject }));
  }

  async openTicket(
    tx: Tx,
    input: {
      userId: string | null;
      category: TicketCategory;
      priority?: TicketPriority;
      subject: string;
      description: string;
      bookingId?: string;
      tripId?: string;
      evidenceFileIds?: string[];
      lat?: number;
      lng?: number;
    },
  ) {
    const [row] = await tx.insert(tickets).values(input).returning();
    this.announceTicket(tx, row!);
    return row!;
  }

  /** Tells every paid passenger still on the trip. */
  async notifyRiders(tx: Tx, trip: TripRow, ...message: [type: 'trip_updated' | 'trip_started' | 'trip_completed', title: string, body: string]) {
    const riders = await tx
      .select()
      .from(bookings)
      .where(and(eq(bookings.tripId, trip.id), inArray(bookings.status, ['confirmed', 'checked_in', 'in_progress'])));
    for (const b of riders) await this.notifier.notify(tx, b.passengerId, ...message, { tripId: trip.id, bookingId: b.id });
  }

  activeBookings(tx: Tx, tripId: string, statuses: BookingStatus[]) {
    return tx.select().from(bookings).where(and(eq(bookings.tripId, tripId), inArray(bookings.status, statuses)));
  }

  otherTripsOverlapping(tx: Tx, trip: Pick<TripRow, 'id' | 'driverId' | 'departureAt' | 'estimatedArrivalAt'>) {
    return tx.$count(
      trips,
      and(
        eq(trips.driverId, trip.driverId),
        ne(trips.id, trip.id),
        inArray(trips.status, ['published', 'full', 'in_progress']),
        sql`${trips.departureAt} < ${trip.estimatedArrivalAt} and ${trips.estimatedArrivalAt} > ${trip.departureAt}`,
      ),
    );
  }
}
