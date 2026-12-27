import { Controller, Get, Injectable, Param } from '@nestjs/common';
import { and, asc, desc, eq, gte, inArray, lt, notInArray, or } from 'drizzle-orm';
import type { TimelineEntry, TrackedTrip, Trail, TripAlert } from '../../contract/interride-api.js';
import { HOLDING } from '../bookings/lifecycle.js';
import { type Actor, CurrentAdmin, ForAdmin } from '../common/auth.js';
import { city, route } from '../common/cities.js';
import { notFound } from '../common/errors.js';
import { naira } from '../common/notify.js';
import { ago, DAY, HOUR, inFuture, iso, isoOrNull, MINUTE } from '../common/time.js';
import { uuidParam } from '../common/validation.js';
import { byKey, fetchIn, loadUsers } from '../common/views.js';
import { Db, type TripRow } from '../db/db.js';
import {
  bookingEvents,
  bookings,
  negotiations,
  offers,
  payments,
  refunds,
  reviews,
  settlements,
  tickets,
  tripLocations,
  trips,
  vehicles,
} from '../db/schema.js';
import { ticketView } from '../support/ticket.view.js';
import { audit } from './audit.js';
import { person } from './lists.js';

const SIGNAL_LOST = 15 * MINUTE;
type Point = { lat: number; lng: number };

/** Kilometres, straight over the ground. */
function distance(a: Point, b: Point): number {
  const rad = Math.PI / 180;
  const x = Math.sin(((b.lat - a.lat) * rad) / 2) ** 2;
  const y = Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(((b.lng - a.lng) * rad) / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(x + y));
}

/** How far along the way, by the distance left against the distance done. */
export function progress(origin: Point, destination: Point, now: Point): number {
  const [done, left] = [distance(origin, now), distance(now, destination)];
  return done + left ? Math.round((done / (done + left)) * 100) : 0;
}

const endOf = (cityId: string, place: { lat?: number; lng?: number }) => {
  const { name, lat, lng } = city(cityId);
  return { name, lat: place.lat ?? lat, lng: place.lng ?? lng };
};

const words = (status: string) => status.replaceAll('_', ' ');

@Injectable()
export class TrackerService {
  constructor(private readonly db: Db) {}

  async live(): Promise<TrackedTrip[]> {
    const q = this.db.orm;
    const rows = await q
      .select()
      .from(trips)
      .where(
        or(
          eq(trips.status, 'in_progress'),
          // A day later the job closes a trip that never started.
          and(inArray(trips.status, ['published', 'full']), lt(trips.departureAt, inFuture(2 * HOUR)), gte(trips.departureAt, ago(DAY))),
        ),
      )
      .orderBy(asc(trips.departureAt))
      .limit(500);
    const ids = rows.map((t) => t.id);
    const people = byKey(await loadUsers(q, rows.map((t) => t.driverId)), 'id');
    const cars = byKey(await fetchIn(rows.map((t) => t.vehicleId), (list) => q.select().from(vehicles).where(inArray(vehicles.id, list))), 'id');
    const riders = await fetchIn(ids, (list) =>
      q.select().from(bookings).where(and(inArray(bookings.tripId, list), inArray(bookings.status, [...HOLDING, 'in_progress']))),
    );
    const places = byKey(
      await fetchIn(ids, (list) =>
        q
          .selectDistinctOn([tripLocations.tripId])
          .from(tripLocations)
          .where(inArray(tripLocations.tripId, list))
          .orderBy(tripLocations.tripId, desc(tripLocations.recordedAt)),
      ),
      'tripId',
    );
    const sos = byKey(
      await fetchIn(ids, (list) =>
        q
          .select()
          .from(tickets)
          .where(and(inArray(tickets.tripId, list), eq(tickets.category, 'sos'), notInArray(tickets.status, ['resolved', 'closed']))),
      ),
      'tripId',
    );
    return rows.map((t) => {
      const car = cars.get(t.vehicleId)!;
      const at = t.status === 'in_progress' ? places.get(t.id) : undefined;
      const origin = endOf(t.originCityId, t.pickup);
      const destination = endOf(t.destinationCityId, t.dropoff);
      const aboard = riders.filter((b) => b.tripId === t.id && ['checked_in', 'in_progress'].includes(b.status));
      const expected = riders.filter((b) => b.tripId === t.id && b.status === 'confirmed');
      const seats = (list: typeof riders) => list.reduce((sum, b) => sum + b.seats, 0);
      return {
        tripId: t.id,
        route: route(t),
        status: t.status,
        driver: person(people.get(t.driverId)!),
        plateNumber: car.plateNumber,
        vehicle: `${car.colour} ${car.make} ${car.model}`,
        departureAt: iso(t.departureAt),
        estimatedArrivalAt: iso(t.estimatedArrivalAt),
        startedAt: isoOrNull(t.startedAt),
        origin,
        destination,
        passengersAboard: seats(aboard),
        passengersExpected: seats(expected) + seats(aboard),
        lastLocation: at ? { lat: at.lat, lng: at.lng, recordedAt: iso(at.recordedAt) } : null,
        progressPercent: at ? progress(origin, destination, at) : null,
        alerts: this.alerts(t, at?.recordedAt, sos.has(t.id)),
        openSosTicketId: sos.get(t.id)?.id ?? null,
      };
    });
  }

  private alerts(t: TripRow, seen: Date | undefined, sos: boolean): TripAlert[] {
    const now = new Date();
    const moving = t.status === 'in_progress';
    const alerts: TripAlert[] = [];
    if (sos) alerts.push('sos');
    if (!moving && t.departureAt < now) alerts.push('late_start');
    if (moving && t.estimatedArrivalAt < now) alerts.push('overdue');
    if (moving && (seen ?? t.startedAt ?? now) < ago(SIGNAL_LOST)) alerts.push('signal_lost');
    return alerts;
  }

  async trail(actor: Actor, tripId: string): Promise<Trail> {
    await this.trip(tripId);
    const rows = await this.db.orm
      .select()
      .from(tripLocations)
      .where(eq(tripLocations.tripId, tripId))
      .orderBy(asc(tripLocations.recordedAt))
      .limit(20_000);
    await audit(this.db.orm, actor, 'trip.view_trail', { type: 'trip', id: tripId });
    return rows.map((l) => ({ lat: l.lat, lng: l.lng, recordedAt: iso(l.recordedAt) }));
  }

  private async trip(id: string): Promise<TripRow> {
    const [trip] = await this.db.orm.select().from(trips).where(eq(trips.id, id));
    if (!trip) throw notFound('Trip');
    return trip;
  }

  // ── Timelines ──

  private tripEntries(trip: TripRow): (TimelineEntry | null)[] {
    const entry = (at: Date | null, title: string, detail: string | null = null): TimelineEntry | null =>
      at && { at: iso(at), kind: 'trip', title, detail };
    return [
      entry(trip.startedAt, 'Trip started'),
      entry(trip.completedAt, 'Trip completed'),
      entry(trip.cancelledAt, 'Trip cancelled', trip.cancelReason),
    ];
  }

  async bookingTimeline(id: string): Promise<TimelineEntry[]> {
    const q = this.db.orm;
    const [booking] = await q.select().from(bookings).where(eq(bookings.id, id));
    if (!booking) throw notFound('Booking');
    const entries: (TimelineEntry | null)[] = this.tripEntries(await this.trip(booking.tripId));
    const add = (at: Date | null, kind: TimelineEntry['kind'], title: string, detail: string | null = null) =>
      entries.push(at && { at: iso(at), kind, title, detail });

    if (booking.negotiationId) {
      const [negotiation] = await q.select().from(negotiations).where(eq(negotiations.id, booking.negotiationId));
      for (const o of await q.select().from(offers).where(eq(offers.negotiationId, booking.negotiationId))) {
        add(o.createdAt, 'offer', `${o.by === 'driver' ? 'Driver' : 'Passenger'} offered ${naira(o.amountPerSeatKobo)} a seat`, `Listed at ${naira(negotiation!.listedFareKobo)}`);
      }
    }
    for (const e of await q.select().from(bookingEvents).where(eq(bookingEvents.bookingId, id)).orderBy(asc(bookingEvents.id))) {
      add(e.createdAt, 'booking', `Booking ${words(e.status)}`, [`By ${e.actor}`, e.note].filter(Boolean).join('. '));
    }
    for (const p of await q.select().from(payments).where(eq(payments.bookingId, id))) {
      const how = p.gateway === 'wallet' ? 'from the wallet' : `by ${p.gateway}`;
      if (p.gateway !== 'wallet') add(p.createdAt, 'payment', `Checkout opened for ${naira(p.amountKobo)}`, p.reference);
      add(p.paidAt, 'payment', `Paid ${naira(p.amountKobo)} ${how}`, p.reference);
      if (p.status === 'failed') add(p.createdAt, 'payment', 'Payment failed', p.failureReason);
    }
    for (const r of await q.select().from(refunds).where(eq(refunds.bookingId, id))) {
      add(r.createdAt, 'refund', `Refund of ${naira(r.amountKobo)} asked for`, r.reason);
      add(r.processedAt, 'refund', `Refunded ${naira(r.amountKobo)} to the ${r.destination === 'wallet' ? 'wallet' : 'bank'}`, r.reference);
    }
    const [settlement] = await q.select().from(settlements).where(eq(settlements.bookingId, id));
    if (settlement) add(settlement.paidAt, 'payout', `Driver paid ${naira(settlement.amountKobo)}`, settlement.transferReference);
    for (const t of await q.select().from(tickets).where(eq(tickets.bookingId, id))) add(t.createdAt, 'ticket', `${ticketView(t).reference}: ${t.subject}`, words(t.status));
    for (const r of await q.select().from(reviews).where(eq(reviews.bookingId, id))) {
      add(r.createdAt, 'review', `${r.reviewerId === booking.driverId ? 'Driver' : 'Passenger'} gave ${r.rating} of 5`, r.comment);
    }
    return inOrder(entries);
  }

  async tripTimeline(id: string): Promise<TimelineEntry[]> {
    const q = this.db.orm;
    const trip = await this.trip(id);
    const events = await q
      .select({ event: bookingEvents, reference: bookings.reference, seats: bookings.seats })
      .from(bookingEvents)
      .innerJoin(bookings, eq(bookings.id, bookingEvents.bookingId))
      .where(eq(bookings.tripId, id))
      .orderBy(asc(bookingEvents.id));
    const raised = await q.select().from(tickets).where(eq(tickets.tripId, id));
    return inOrder([
      { at: iso(trip.createdAt), kind: 'trip', title: 'Trip created', detail: `${trip.seatsTotal} seats at ${naira(trip.farePerSeatKobo)}` },
      ...this.tripEntries(trip),
      ...events.map(
        ({ event, reference, seats }): TimelineEntry => ({
          at: iso(event.createdAt),
          kind: 'booking',
          title: `${reference} ${words(event.status)}`,
          detail: [`${seats} seat(s)`, event.note].filter(Boolean).join('. '),
        }),
      ),
      ...raised.map((t): TimelineEntry => ({ at: iso(t.createdAt), kind: 'ticket', title: `${ticketView(t).reference}: ${t.subject}`, detail: words(t.status) })),
    ]);
  }
}

const inOrder = (entries: (TimelineEntry | null)[]) =>
  entries.filter((e) => e !== null).sort((a, b) => a.at.localeCompare(b.at));

@ForAdmin('operations')
@Controller('admin')
export class TrackerController {
  constructor(private readonly tracker: TrackerService) {}

  @Get('tracker')
  live() {
    return this.tracker.live();
  }

  @Get('tracker/:tripId/trail')
  trail(@CurrentAdmin() actor: Actor, @Param('tripId', uuidParam) tripId: string) {
    return this.tracker.trail(actor, tripId);
  }

  @Get('trips/:id/timeline')
  trip(@Param('id', uuidParam) id: string) {
    return this.tracker.tripTimeline(id);
  }

  @Get('bookings/:id/timeline')
  booking(@Param('id', uuidParam) id: string) {
    return this.tracker.bookingTimeline(id);
  }
}
