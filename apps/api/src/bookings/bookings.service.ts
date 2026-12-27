import { Injectable } from '@nestjs/common';
import { and, asc, desc, eq, or, sql } from 'drizzle-orm';
import type {
  Booking,
  BookingStatus,
  CancelBookingRequest,
  CancellationPreview,
  CreateBookingRequest,
  DisputeRequest,
  Message,
  Page,
  Party,
  Receipt,
  Review,
  ReviewRequest,
} from '../../contract/interride-api.js';
import { FilesService } from '../accounts/files.service.js';
import { KycService } from '../accounts/kyc.js';
import { reviewView } from '../accounts/profile.service.js';
import type { UserRow } from '../common/auth.js';
import { route } from '../common/cities.js';
import { sameText } from '../common/crypto.js';
import { ApiException, notFound, wrongState } from '../common/errors.js';
import { Notifier } from '../common/notify.js';
import { SettingsService } from '../common/settings.js';
import { inFuture, iso, MINUTE } from '../common/time.js';
import { limitOf, type Paging } from '../common/validation.js';
import { displayName } from '../common/views.js';
import { Db, type Queries, type TripRow, type Tx } from '../db/db.js';
import { bookings, messages, payments, reviews, settlements, trips, users } from '../db/schema.js';
import { Realtime } from '../realtime/realtime.js';
import { bookingActions, bookingViews, cancellationTerms } from './booking.view.js';
import { type BookingRow, Lifecycle } from './lifecycle.js';

const BOARDING_TRIES = 5;
const BOARDING_LOCK = 5 * MINUTE;

@Injectable()
export class BookingsService {
  constructor(
    private readonly db: Db,
    private readonly settings: SettingsService,
    private readonly lifecycle: Lifecycle,
    private readonly notifier: Notifier,
    private readonly realtime: Realtime,
    private readonly files: FilesService,
    private readonly kyc: KycService,
  ) {}

  private async view(q: Queries, user: UserRow, booking: BookingRow): Promise<Booking> {
    return (await bookingViews(q, this.settings, user, [booking]))[0]!;
  }

  async create(user: UserRow, { tripId, seats }: CreateBookingRequest): Promise<Booking> {
    return this.db.withTrip(tripId, async (tx, trip) => {
      await this.kyc.requireIfNeeded(tx, user.id);
      const booking = await this.lifecycle.createBooking(tx, trip, {
        passengerId: user.id,
        seats,
        farePerSeatKobo: trip.farePerSeatKobo,
        actor: 'passenger',
      });
      return this.view(tx, user, booking);
    });
  }

  async list(user: UserRow, filter: { role?: Party; status?: BookingStatus }, paging: Paging): Promise<Page<Booking>> {
    const q = this.db.orm;
    const asPassenger = eq(bookings.passengerId, user.id);
    const asDriver = eq(bookings.driverId, user.id);
    const where = and(
      filter.role === 'passenger' ? asPassenger : filter.role === 'driver' ? asDriver : or(asPassenger, asDriver),
      filter.status && eq(bookings.status, filter.status),
    );
    const { limit, offset } = limitOf(paging);
    const rows = await q.select().from(bookings).where(where).orderBy(desc(bookings.createdAt)).limit(limit).offset(offset);
    return { items: await bookingViews(q, this.settings, user, rows), total: await q.$count(bookings, where), ...paging };
  }

  async forTrip(user: UserRow, tripId: string): Promise<Booking[]> {
    const q = this.db.orm;
    const [trip] = await q.select().from(trips).where(and(eq(trips.id, tripId), eq(trips.driverId, user.id)));
    if (!trip) throw notFound('Trip');
    const rows = await q.select().from(bookings).where(eq(bookings.tripId, tripId)).orderBy(asc(bookings.createdAt));
    return bookingViews(q, this.settings, user, rows);
  }

  /** The booking, if this user is its passenger or its driver. */
  private async mine(q: Queries, user: UserRow, id: string): Promise<BookingRow> {
    const [row] = await q
      .select()
      .from(bookings)
      .where(and(eq(bookings.id, id), or(eq(bookings.passengerId, user.id), eq(bookings.driverId, user.id))));
    if (!row) throw notFound('Booking');
    return row;
  }

  async one(user: UserRow, id: string): Promise<Booking> {
    return this.view(this.db.orm, user, await this.mine(this.db.orm, user, id));
  }

  /** Holds the trip's lock and checks the same flag the app uses for its button. */
  private async act<T>(
    user: UserRow,
    id: string,
    action: keyof Booking['can'],
    refusal: string,
    work: (tx: Tx, trip: TripRow, booking: BookingRow, role: Party) => Promise<T>,
  ): Promise<T> {
    const { tripId } = await this.mine(this.db.orm, user, id);
    return this.db.withTrip(tripId, async (tx, trip) => {
      const booking = await this.mine(tx, user, id);
      const role: Party = booking.passengerId === user.id ? 'passenger' : 'driver';
      const [review] = await tx
        .select()
        .from(reviews)
        .where(and(eq(reviews.bookingId, id), eq(reviews.reviewerId, user.id)));
      const [settlement] = await tx.select().from(settlements).where(eq(settlements.bookingId, id));
      const can = bookingActions(booking, trip, role, await this.settings.get(tx), {
        reviewed: Boolean(review),
        settlement: settlement?.status,
      });
      if (!can[action]) throw wrongState(refusal);
      return work(tx, trip, booking, role);
    });
  }

  async previewCancellation(user: UserRow, id: string): Promise<CancellationPreview> {
    return this.act(user, id, 'cancel', 'This booking can no longer be cancelled', async (tx, trip, booking) => {
      const terms = cancellationTerms(booking, trip, await this.settings.get(tx), await this.lifecycle.refundable(tx, booking));
      return { refundKobo: terms.refundKobo, keptKobo: terms.keptKobo, explanation: terms.explanation };
    });
  }

  async cancel(user: UserRow, id: string, { reason, refundTo }: CancelBookingRequest): Promise<Booking> {
    return this.act(user, id, 'cancel', 'This booking can no longer be cancelled', async (tx, trip, booking) => {
      const terms = cancellationTerms(booking, trip, await this.settings.get(tx), await this.lifecycle.refundable(tx, booking));
      const updated = await this.lifecycle.cancelBooking(tx, trip, booking, 'passenger', reason, terms.refund, refundTo);
      await this.notifier.notify(
        tx,
        booking.driverId,
        'booking_cancelled',
        'A passenger cancelled',
        `${displayName(user.legalName)}, ${booking.seats} seat(s), ${route(trip)}.`,
        { tripId: trip.id, bookingId: id },
      );
      return this.view(tx, user, updated);
    });
  }

  async checkIn(user: UserRow, id: string, code: string): Promise<Booking> {
    // A wrong code must be counted, so the refusal is thrown after the transaction is saved.
    const result = await this.act(user, id, 'checkIn', 'This passenger cannot be checked in now', async (tx, trip, booking) => {
      if (booking.boardingLockedUntil && booking.boardingLockedUntil > new Date()) {
        return new ApiException(429, 'RATE_LIMITED', 'Too many wrong codes. Try again in a few minutes.');
      }
      if (!sameText(code, booking.boardingCode)) {
        const tries = booking.boardingAttempts + 1;
        const lock = tries >= BOARDING_TRIES;
        await tx
          .update(bookings)
          .set({ boardingAttempts: lock ? 0 : tries, boardingLockedUntil: lock ? inFuture(BOARDING_LOCK) : null })
          .where(eq(bookings.id, id));
        return new ApiException(400, 'BOARDING_CODE_INVALID', 'That boarding code is not right');
      }
      const updated = await this.lifecycle.setBooking(tx, booking, 'driver', { status: 'checked_in', checkedInAt: new Date() });
      const boarded =
        trip.status === 'in_progress' ? await this.lifecycle.setBooking(tx, updated, 'driver', { status: 'in_progress' }) : updated;
      return this.view(tx, user, boarded);
    });
    if (result instanceof ApiException) throw result;
    return result;
  }

  async noShow(user: UserRow, id: string): Promise<Booking> {
    return this.act(user, id, 'markNoShow', 'A no-show can be recorded after the grace period', async (tx, trip, booking) => {
      const updated = await this.lifecycle.setBooking(tx, booking, 'driver', { status: 'no_show' });
      await this.lifecycle.setSettlement(tx, updated, 'on_hold', 'Passenger did not board');
      await this.notifier.notify(
        tx,
        booking.passengerId,
        'booking_cancelled',
        'You were marked as a no-show',
        `${route(trip)}. If this is wrong, report a problem on the booking.`,
        { tripId: trip.id, bookingId: id },
      );
      return this.view(tx, user, updated);
    });
  }

  async confirmArrival(user: UserRow, id: string): Promise<Booking> {
    return this.act(user, id, 'confirmArrival', 'This journey cannot be confirmed now', async (tx, _trip, booking) => {
      let updated = await this.lifecycle.setBooking(tx, booking, 'passenger', { passengerConfirmedAt: new Date() });
      if (updated.driverCompletedAt) updated = await this.lifecycle.completeBooking(tx, updated, 'passenger');
      return this.view(tx, user, updated);
    });
  }

  async dispute(user: UserRow, id: string, input: DisputeRequest): Promise<Booking> {
    const evidence = Object.fromEntries((input.evidenceFileIds ?? []).map((f, i) => [`evidenceFileIds.${i}`, f]));
    await this.files.requireOwn(user.id, evidence, ['evidence']);
    return this.act(user, id, 'dispute', 'A problem can no longer be reported on this booking', async (tx, trip, booking) => {
      const updated = await this.lifecycle.setBooking(tx, booking, 'passenger', { status: 'disputed' }, input.description);
      await this.lifecycle.setSettlement(tx, updated, 'on_hold', 'Disputed by the passenger');
      await this.lifecycle.openTicket(tx, {
        userId: user.id,
        category: 'dispute',
        priority: 'high',
        subject: `Dispute on ${booking.reference}, ${route(trip)}`,
        description: input.description,
        bookingId: id,
        tripId: trip.id,
        evidenceFileIds: input.evidenceFileIds,
      });
      return this.view(tx, user, updated);
    });
  }

  async review(user: UserRow, id: string, input: ReviewRequest): Promise<Review> {
    return this.act(user, id, 'review', 'This journey cannot be reviewed', async (tx, _trip, booking, role) => {
      const revieweeId = role === 'passenger' ? booking.driverId : booking.passengerId;
      const [row] = await tx
        .insert(reviews)
        .values({ bookingId: id, reviewerId: user.id, revieweeId, rating: input.rating, comment: input.comment })
        .returning();
      await tx
        .update(users)
        .set({ ratingSum: sql`${users.ratingSum} + ${input.rating}`, ratingCount: sql`${users.ratingCount} + 1` })
        .where(eq(users.id, revieweeId));
      return reviewView(row!, user);
    });
  }

  async messages(user: UserRow, id: string, paging: Paging): Promise<Page<Message>> {
    const q = this.db.orm;
    await this.mine(q, user, id);
    const here = eq(messages.bookingId, id);
    const { limit, offset } = limitOf(paging);
    const rows = await q.select().from(messages).where(here).orderBy(desc(messages.createdAt)).limit(limit).offset(offset);
    return { items: rows.map(messageView), total: await q.$count(messages, here), ...paging };
  }

  async sendMessage(user: UserRow, id: string, body: string): Promise<Message> {
    return this.act(user, id, 'message', 'Messages open once the booking is paid', async (tx, trip, booking, role) => {
      const [row] = await tx.insert(messages).values({ bookingId: id, by: role, body }).returning();
      const message = messageView(row!);
      tx.afterCommit(() => this.realtime.send([booking.passengerId, booking.driverId], 'message.created', message));
      const to = role === 'passenger' ? booking.driverId : booking.passengerId;
      await this.notifier.notify(tx, to, 'message_received', displayName(user.legalName), body.slice(0, 140), {
        tripId: trip.id,
        bookingId: id,
      });
      return message;
    });
  }

  async receipt(user: UserRow, id: string): Promise<Receipt> {
    const q = this.db.orm;
    const [found] = await q
      .select({ booking: bookings, trip: trips, payment: payments })
      .from(bookings)
      .innerJoin(trips, eq(trips.id, bookings.tripId))
      .innerJoin(payments, and(eq(payments.bookingId, bookings.id), eq(payments.countsForBooking, true)))
      .where(and(eq(bookings.id, id), eq(bookings.passengerId, user.id)));
    if (!found) throw notFound('Receipt');
    const { booking, trip, payment } = found;
    return {
      bookingReference: booking.reference,
      paymentReference: payment.reference,
      passengerName: user.legalName,
      route: route(trip),
      departureAt: iso(trip.departureAt),
      seats: booking.seats,
      farePerSeatKobo: booking.farePerSeatKobo,
      fareTotalKobo: booking.fareTotalKobo,
      feeKobo: booking.feeKobo,
      totalKobo: booking.totalKobo,
      refundedKobo: booking.refundedKobo,
      paidAt: iso(payment.paidAt!),
    };
  }
}

const messageView = (m: typeof messages.$inferSelect): Message => ({
  id: m.id,
  bookingId: m.bookingId,
  by: m.by,
  body: m.body,
  createdAt: iso(m.createdAt),
});
