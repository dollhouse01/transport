import { Injectable } from '@nestjs/common';
import { and, asc, desc, eq, gte, ilike, inArray, lt, lte, sql } from 'drizzle-orm';
import type {
  CreateTripRequest,
  LocationInput,
  Page,
  SosRequest,
  Ticket,
  Trip,
  TripLocation,
  TripSearchQuery,
  TripStatus,
  UpdateTripRequest,
} from '../../contract/interride-api.js';
import { requireApprovedDriver } from '../accounts/drivers.service.js';
import { Lifecycle, UNPAID } from '../bookings/lifecycle.js';
import type { UserRow } from '../common/auth.js';
import { knownCity, placesMatching, route, scopeOf } from '../common/cities.js';
import { ApiException, conflict, forbidden, invalid, notFound, wrongState } from '../common/errors.js';
import { Sms } from '../common/notify.js';
import { SettingsService } from '../common/settings.js';
import { HOUR, inFuture, iso, lagosRange, lagosTime, MINUTE } from '../common/time.js';
import { limitOf, type Paging } from '../common/validation.js';
import { tripViews } from '../common/views.js';
import { Db, type Queries, type TripRow, type Tx } from '../db/db.js';
import { bookings, driverProfiles, tripLocations, trips, users, vehicles } from '../db/schema.js';
import { Realtime } from '../realtime/realtime.js';
import { ticketView } from '../support/ticket.view.js';
import { canBoard } from './boarding.js';

@Injectable()
export class TripsService {
  constructor(
    private readonly db: Db,
    private readonly settings: SettingsService,
    private readonly lifecycle: Lifecycle,
    private readonly realtime: Realtime,
    private readonly sms: Sms,
  ) {}

  private async view(q: Queries, trip: TripRow): Promise<Trip> {
    return (await tripViews(q, this.settings, [trip]))[0]!;
  }

  async search(query: TripSearchQuery & Paging): Promise<Page<Trip>> {
    knownCity(query.from, 'from');
    knownCity(query.to, 'to');
    const { start, end } = lagosRange(query.date, query.date);
    const scope = scopeOf({ originCityId: query.from, destinationCityId: query.to });
    const q = this.db.orm;
    const rating = sql`${users.ratingSum}::float / nullif(${users.ratingCount}, 0)`;
    const where = and(
      inArray(trips.originCityId, placesMatching(query.from, scope)),
      inArray(trips.destinationCityId, placesMatching(query.to, scope)),
      eq(trips.status, 'published'),
      gte(trips.departureAt, start),
      lt(trips.departureAt, end),
      sql`${trips.departureAt} > now()`,
      sql`${trips.seatsTotal} - ${trips.seatsTaken} >= ${query.seats ?? 1}`,
      eq(users.status, 'active'),
      eq(driverProfiles.status, 'approved'),
      eq(vehicles.status, 'approved'),
      query.maxFareKobo ? lte(trips.farePerSeatKobo, query.maxFareKobo) : undefined,
      query.departAfter ? gte(trips.departureAt, lagosTime(query.date, query.departAfter)) : undefined,
      query.departBefore ? lte(trips.departureAt, lagosTime(query.date, query.departBefore)) : undefined,
      query.minRating ? sql`${rating} >= ${query.minRating}` : undefined,
      query.vehicle ? ilike(sql`${vehicles.make} || ' ' || ${vehicles.model}`, `%${query.vehicle.replace(/[%_\\]/g, '\\$&')}%`) : undefined,
    );
    const order = {
      departure: asc(trips.departureAt),
      fare: asc(trips.farePerSeatKobo),
      rating: sql`${rating} desc nulls last`,
    }[query.sort ?? 'departure'];
    const { limit, offset } = limitOf(query);
    const rows = await q
      .select({ trip: trips, total: sql<number>`count(*) over ()`.mapWith(Number) })
      .from(trips)
      .innerJoin(users, eq(users.id, trips.driverId))
      .innerJoin(driverProfiles, eq(driverProfiles.userId, trips.driverId))
      .innerJoin(vehicles, eq(vehicles.id, trips.vehicleId))
      .where(where)
      .orderBy(order, asc(trips.departureAt), asc(trips.id))
      .limit(limit)
      .offset(offset);
    return {
      items: await tripViews(q, this.settings, rows.map((r) => r.trip)),
      total: rows[0]?.total ?? 0,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  async one(id: string, viewer?: UserRow): Promise<Trip> {
    const q = this.db.orm;
    const [trip] = await q.select().from(trips).where(eq(trips.id, id));
    if (!trip) throw notFound('Trip');
    if (['draft', 'cancelled'].includes(trip.status) && trip.driverId !== viewer?.id) {
      const booked = viewer && (await q.$count(bookings, and(eq(bookings.tripId, id), eq(bookings.passengerId, viewer.id))));
      if (!booked) throw notFound('Trip');
    }
    return this.view(q, trip);
  }

  async mine(driverId: string, status: TripStatus | undefined, paging: Paging): Promise<Page<Trip>> {
    const q = this.db.orm;
    const where = and(eq(trips.driverId, driverId), status && eq(trips.status, status));
    const { limit, offset } = limitOf(paging);
    const rows = await q.select().from(trips).where(where).orderBy(desc(trips.departureAt)).limit(limit).offset(offset);
    return { items: await tripViews(q, this.settings, rows), total: await q.$count(trips, where), ...paging };
  }

  async create(user: UserRow, { status = 'published', ...input }: CreateTripRequest): Promise<Trip> {
    this.checkRoute(input);
    return this.db.tx(async (tx) => {
      // A driver publishing twice at once would slip past the overlap check.
      await this.lockDriver(tx, user.id);
      await this.requireVehicle(tx, user.id, input.vehicleId, input.seats, status === 'published');
      const [trip] = await tx
        .insert(trips)
        .values({
          vehicleId: input.vehicleId,
          originCityId: input.originCityId,
          destinationCityId: input.destinationCityId,
          pickup: input.pickup,
          dropoff: input.dropoff,
          stops: input.stops ?? [],
          departureAt: new Date(input.departureAt),
          estimatedArrivalAt: new Date(input.estimatedArrivalAt),
          seatsTotal: input.seats,
          farePerSeatKobo: input.farePerSeatKobo,
          luggageAllowance: input.luggageAllowance,
          notes: input.notes,
          driverId: user.id,
          status,
        })
        .returning();
      if (status === 'published') await this.requirePublishable(tx, trip!);
      return this.view(tx, trip!);
    });
  }

  async publish(user: UserRow, id: string): Promise<Trip> {
    return this.asDriver(user, id, async (tx, trip) => {
      if (trip.status !== 'draft') throw wrongState('Only a draft can be published');
      await this.lockDriver(tx, user.id);
      await this.requireVehicle(tx, user.id, trip.vehicleId, trip.seatsTotal, true);
      await this.requirePublishable(tx, trip);
      await this.lifecycle.updateTrip(tx, trip, { status: 'published' });
    });
  }

  async update(user: UserRow, id: string, { seats, ...input }: UpdateTripRequest): Promise<Trip> {
    return this.asDriver(user, id, async (tx, trip) => {
      if (!['draft', 'published', 'full'].includes(trip.status)) throw wrongState('This trip can no longer be changed');
      const { luggageAllowance, notes, ...fixed } = input;
      const changesTheDeal = Object.values(fixed).some((v) => v !== undefined);
      if (changesTheDeal && trip.seatsTaken > 0) {
        throw wrongState('Passengers have booked this trip, so only seats, luggage and notes can change');
      }
      const seatsTotal = seats ?? trip.seatsTotal;
      if (seatsTotal < trip.seatsTaken) throw invalid('seats', `${trip.seatsTaken} seats are already taken`);
      const next = {
        ...input,
        departureAt: input.departureAt ? new Date(input.departureAt) : trip.departureAt,
        estimatedArrivalAt: input.estimatedArrivalAt ? new Date(input.estimatedArrivalAt) : trip.estimatedArrivalAt,
        seatsTotal,
      };
      if (changesTheDeal) {
        this.checkRoute({
          originCityId: input.originCityId ?? trip.originCityId,
          destinationCityId: input.destinationCityId ?? trip.destinationCityId,
          departureAt: iso(next.departureAt),
          estimatedArrivalAt: iso(next.estimatedArrivalAt),
          stops: input.stops ?? trip.stops,
        });
        // Offers were made on the old terms.
        await this.lifecycle.closeNegotiations(tx, trip, 'declined');
      }
      const live = trip.status !== 'draft';
      if (live) await this.lockDriver(tx, user.id);
      await this.requireVehicle(tx, user.id, input.vehicleId ?? trip.vehicleId, seatsTotal, live);
      await this.lifecycle.updateTrip(tx, trip, {
        ...next,
        status: live ? (trip.seatsTaken === seatsTotal ? 'full' : 'published') : 'draft',
      });
      if (live && changesTheDeal) await this.requirePublishable(tx, trip);
      if (luggageAllowance !== undefined || notes !== undefined) {
        await this.lifecycle.notifyRiders(tx, trip, 'trip_updated', 'Trip details changed', `${route(trip)}: please check the trip notes.`);
      }
    });
  }

  async cancel(user: UserRow, id: string, reason: string): Promise<Trip> {
    return this.asDriver(user, id, async (tx, trip) => {
      if (!['draft', 'published', 'full'].includes(trip.status)) throw wrongState('This trip can no longer be cancelled');
      await this.lifecycle.cancelTrip(tx, trip, 'driver', reason);
    });
  }

  async start(user: UserRow, id: string, location?: LocationInput): Promise<Trip> {
    return this.asDriver(user, id, async (tx, trip) => {
      if (!['published', 'full'].includes(trip.status)) throw wrongState('This trip cannot be started');
      if (!canBoard(trip)) throw wrongState('You can start from 2 hours before departure');
      for (const unpaid of await this.lifecycle.activeBookings(tx, id, UNPAID)) {
        await this.lifecycle.expireBooking(tx, trip, unpaid);
      }
      await this.lifecycle.closeNegotiations(tx, trip, 'expired');
      await this.lifecycle.updateTrip(tx, trip, { status: 'in_progress', startedAt: new Date() });
      await this.lifecycle.notifyRiders(tx, trip, 'trip_started', 'Your trip has started', route(trip));
      for (const booking of await this.lifecycle.activeBookings(tx, id, ['checked_in'])) {
        await this.lifecycle.setBooking(tx, booking, 'driver', { status: 'in_progress' });
      }
      if (location) await this.saveLocation(tx, trip, location);
    });
  }

  async complete(user: UserRow, id: string): Promise<Trip> {
    return this.asDriver(user, id, async (tx, trip) => {
      if (trip.status !== 'in_progress') throw wrongState('Only a trip in progress can be completed');
      await this.finish(tx, trip, 'driver');
    });
  }

  /** Also used by the job that closes trips their driver forgot. */
  async finish(tx: Tx, trip: TripRow, actor: 'driver' | 'system') {
    const now = new Date();
    await this.lifecycle.notifyRiders(tx, trip, 'trip_completed', 'You have arrived', 'Please confirm your arrival, or report a problem.');
    await this.lifecycle.updateTrip(tx, trip, { status: 'completed', completedAt: now });
    for (const booking of await this.lifecycle.activeBookings(tx, trip.id, ['confirmed', 'in_progress'])) {
      if (booking.status === 'confirmed') {
        await this.lifecycle.setBooking(tx, booking, 'system', { status: 'no_show' }, 'Never checked in');
        await this.lifecycle.setSettlement(tx, booking, 'on_hold', 'Passenger did not board');
        continue;
      }
      const updated = await this.lifecycle.setBooking(tx, booking, actor, { driverCompletedAt: now });
      if (updated.passengerConfirmedAt) await this.lifecycle.completeBooking(tx, updated, actor);
    }
  }

  async postLocation(user: UserRow, id: string, input: LocationInput) {
    await this.db.withTrip(id, async (tx, trip) => {
      if (trip.driverId !== user.id) throw notFound('Trip');
      if (trip.status !== 'in_progress') throw wrongState('Location is only shared while the trip is in progress');
      await this.saveLocation(tx, trip, input);
    });
  }

  private async saveLocation(tx: Tx, trip: TripRow, input: LocationInput) {
    const recordedAt = new Date(input.recordedAt);
    if (recordedAt > inFuture(5 * MINUTE)) throw invalid('recordedAt', 'This time is in the future');
    await tx.insert(tripLocations).values({ tripId: trip.id, lat: input.lat, lng: input.lng, recordedAt });
    const riders = await this.lifecycle.activeBookings(tx, trip.id, ['in_progress']);
    const location: TripLocation = { tripId: trip.id, lat: input.lat, lng: input.lng, recordedAt: iso(recordedAt) };
    tx.afterCommit(() => this.realtime.send(riders.map((b) => b.passengerId), 'trip.location', location));
  }

  async location(user: UserRow, id: string): Promise<TripLocation | null> {
    const q = this.db.orm;
    const [trip] = await q.select().from(trips).where(eq(trips.id, id));
    const allowed =
      trip &&
      (trip.driverId === user.id ||
        (await q.$count(
          bookings,
          and(eq(bookings.tripId, id), eq(bookings.passengerId, user.id), eq(bookings.status, 'in_progress')),
        )));
    if (!allowed) throw notFound('Trip');
    return trip.status === 'in_progress' ? lastLocation(q, id) : null;
  }

  async sos(user: UserRow, id: string, input: SosRequest): Promise<Ticket> {
    return this.db.withTrip(id, async (tx, trip) => {
      const [booking] = (await this.lifecycle.activeBookings(tx, id, ['checked_in', 'in_progress', 'disputed'])).filter(
        (b) => b.passengerId === user.id,
      );
      if (trip.driverId !== user.id && !booking) throw notFound('Trip');
      if (!canBoard(trip)) throw wrongState('SOS is available while the trip is under way');
      const ticket = await this.lifecycle.openTicket(tx, {
        userId: user.id,
        category: 'sos',
        priority: 'urgent',
        subject: `SOS on ${route(trip)}`,
        description: input.message ?? 'SOS button pressed',
        tripId: id,
        bookingId: booking?.id,
        lat: input.lat,
        lng: input.lng,
      });
      const contact = user.emergencyContact;
      if (contact) {
        const where = input.lat !== undefined && input.lng !== undefined ? ` Location: https://maps.google.com/?q=${input.lat},${input.lng}` : '';
        tx.afterCommit(() =>
          this.sms.send(contact.phone, `${user.legalName} pressed SOS on a Ride2Geda trip, ${route(trip)}.${where} Please call them.`),
        );
      }
      return ticketView(ticket);
    });
  }

  private async asDriver(user: UserRow, id: string, work: (tx: Tx, trip: TripRow) => Promise<void>): Promise<Trip> {
    return this.db.withTrip(id, async (tx, trip) => {
      if (trip.driverId !== user.id) throw notFound('Trip');
      await work(tx, trip);
      return this.view(tx, trip);
    });
  }

  private checkRoute(t: Pick<CreateTripRequest, 'originCityId' | 'destinationCityId' | 'departureAt' | 'estimatedArrivalAt' | 'stops'>) {
    const origin = knownCity(t.originCityId, 'originCityId');
    const destination = knownCity(t.destinationCityId, 'destinationCityId');
    if (origin.id === destination.id) throw invalid('destinationCityId', 'Choose two different places');
    if (origin.state === destination.state && scopeOf(t) === 'intercity') {
      throw invalid('destinationCityId', 'Trips inside one state are only open around Abuja for now');
    }
    t.stops?.forEach((s, i) => knownCity(s.cityId, `stops.${i}.cityId`));
    const [departure, arrival] = [new Date(t.departureAt), new Date(t.estimatedArrivalAt)];
    if (departure <= inFuture(0)) throw invalid('departureAt', 'Departure must be in the future');
    if (arrival <= departure) throw invalid('estimatedArrivalAt', 'Arrival must be after departure');
    if (arrival.getTime() - departure.getTime() > 48 * HOUR) throw invalid('estimatedArrivalAt', 'A trip can take at most 48 hours');
  }

  private async requireVehicle(tx: Tx, ownerId: string, vehicleId: string, seats: number, mustBeApproved: boolean) {
    const [vehicle] = await tx.select().from(vehicles).where(and(eq(vehicles.id, vehicleId), eq(vehicles.ownerId, ownerId)));
    if (!vehicle) throw invalid('vehicleId', 'Choose one of your vehicles');
    if (seats > vehicle.capacity) throw invalid('seats', `This vehicle has ${vehicle.capacity} passenger seats`);
    if (mustBeApproved) {
      await requireApprovedDriver(tx, ownerId);
      if (vehicle.status !== 'approved') {
        throw new ApiException(403, 'VEHICLE_NOT_APPROVED', 'This vehicle must be approved first');
      };
    }
  }

  private async requirePublishable(tx: Tx, trip: TripRow) {
    if (trip.departureAt <= new Date()) throw invalid('departureAt', 'Departure must be in the future');
    if (await this.lifecycle.otherTripsOverlapping(tx, trip)) {
      throw conflict('TRIP_CONFLICT', 'You have another trip at that time');
    }
  }

  private async lockDriver(tx: Tx, driverId: string) {
    const [driver] = await tx.select().from(users).where(eq(users.id, driverId)).for('update');
    if (!driver) throw forbidden();
  }
}

export async function lastLocation(q: Queries, tripId: string): Promise<TripLocation | null> {
  const [row] = await q
    .select()
    .from(tripLocations)
    .where(eq(tripLocations.tripId, tripId))
    .orderBy(desc(tripLocations.recordedAt))
    .limit(1);
  return row ? { tripId, lat: row.lat, lng: row.lng, recordedAt: iso(row.recordedAt) } : null;
}
