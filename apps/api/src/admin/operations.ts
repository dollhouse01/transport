import { Body, Controller, Get, HttpCode, Injectable, Param, Patch, Post, Query } from '@nestjs/common';
import { aliasedTable, and, asc, desc, eq, gte, inArray, lt, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import type {
  AdminBooking,
  AdminBookingDetail,
  AdminNegotiation,
  AdminTicket,
  AdminTicketDetail,
  AdminTrip,
  AdminTripDetail,
  Page,
  ResolveDisputeRequest,
  TicketCategory,
  TicketPriority,
  UpdateTicketRequest,
} from '../../contract/interride-api.js';
import { type BookingRow, Lifecycle, type NegotiationRow } from '../bookings/lifecycle.js';
import { bookingIdsByNegotiation, offersByNegotiation, offerViews } from '../bookings/negotiations.service.js';
import { type Actor, CurrentAdmin, ForAdmin } from '../common/auth.js';
import { route } from '../common/cities.js';
import { invalid, notFound, wrongState } from '../common/errors.js';
import { naira, Notifier } from '../common/notify.js';
import { minOfferFor, rulesFor, SettingsService } from '../common/settings.js';
import { DAY, iso, isoOrNull, lagosTime } from '../common/time.js';
import { isoDate, limitOf, reasonBody, shape, text, uuid, uuidParam, valid } from '../common/validation.js';
import { byKey, fetchIn, loadUsers, tripCore } from '../common/views.js';
import { Db, type TripRow } from '../db/db.js';
import {
  admins,
  bookingEvents,
  bookings,
  negotiations,
  payments,
  refunds,
  settlements,
  ticketNotes,
  tickets,
  trips,
  users,
  vehicles,
} from '../db/schema.js';
import { paymentView } from '../payments/payments.service.js';
import { settlementView } from '../payments/payouts.service.js';
import { type TicketRow, ticketView } from '../support/ticket.view.js';
import { lastLocation } from '../trips/trips.service.js';
import { audit } from './audit.js';
import { listQuery, type ListQuery, matches, pagingOf, person } from './lists.js';
import { refundView } from './money.js';

type TripQuery = ListQuery & { driverId?: string; from?: string; to?: string };
type RecordQuery = ListQuery & { tripId?: string; userId?: string };
type TicketQuery = ListQuery & { category?: TicketCategory; priority?: TicketPriority; userId?: string };

const passengers = aliasedTable(users, 'passengers');
const drivers = aliasedTable(users, 'drivers');
const total = sql<number>`count(*) over ()`.mapWith(Number);

@Injectable()
export class OperationsService {
  constructor(
    private readonly db: Db,
    private readonly settings: SettingsService,
    private readonly lifecycle: Lifecycle,
    private readonly notifier: Notifier,
  ) {}

  // ── Trips ──

  private async tripRows(rows: TripRow[]): Promise<AdminTrip[]> {
    const q = this.db.orm;
    const rules = await this.settings.get();
    const people = byKey(await loadUsers(q, rows.map((t) => t.driverId)), 'id');
    const cars = byKey(
      await fetchIn(rows.map((t) => t.vehicleId), (ids) => q.select().from(vehicles).where(inArray(vehicles.id, ids))),
      'id',
    );
    return rows.map((t) => {
      const { id, make, model, year, colour, plateNumber, status } = cars.get(t.vehicleId)!;
      return {
        ...tripCore(t, minOfferFor(rulesFor(rules, t), t.farePerSeatKobo)),
        driver: person(people.get(t.driverId)!),
        vehicle: { id, make, model, year, colour, plateNumber, status },
      };
    });
  }

  async trips(query: TripQuery): Promise<Page<AdminTrip>> {
    const { limit, offset } = limitOf(query);
    const rows = await this.db.orm
      .select({ trip: trips, total })
      .from(trips)
      .innerJoin(drivers, eq(drivers.id, trips.driverId))
      .where(
        and(
          matches(query.q, drivers.legalName, drivers.phone, trips.originCityId, trips.destinationCityId),
          query.status ? eq(sql`${trips.status}`, query.status) : undefined,
          query.driverId ? eq(trips.driverId, query.driverId) : undefined,
          query.from ? gte(trips.departureAt, lagosTime(query.from)) : undefined,
          query.to ? lt(trips.departureAt, new Date(lagosTime(query.to).getTime() + DAY)) : undefined,
        ),
      )
      .orderBy(desc(trips.departureAt), trips.id)
      .limit(limit)
      .offset(offset);
    return { items: await this.tripRows(rows.map((r) => r.trip)), total: rows[0]?.total ?? 0, ...pagingOf(query) };
  }

  async trip(id: string): Promise<AdminTripDetail> {
    const q = this.db.orm;
    const [row] = await q.select().from(trips).where(eq(trips.id, id));
    if (!row) throw notFound('Trip');
    const booked = await q.select().from(bookings).where(eq(bookings.tripId, id)).orderBy(asc(bookings.createdAt));
    return {
      ...(await this.tripRows([row]))[0]!,
      bookings: await this.bookingRows(booked),
      lastLocation: await lastLocation(q, id),
    };
  }

  async cancelTrip(actor: Actor, id: string, reason: string): Promise<AdminTripDetail> {
    await this.db.withTrip(id, async (tx, trip) => {
      if (!['draft', 'published', 'full'].includes(trip.status)) throw wrongState('This trip can no longer be cancelled');
      await this.lifecycle.cancelTrip(tx, trip, 'admin', reason);
      await this.notifier.notify(tx, trip.driverId, 'trip_cancelled', 'Ride2Geda cancelled your trip', `${route(trip)}: ${reason}`, { tripId: id });
      await audit(tx, actor, 'trip.cancel', { type: 'trip', id }, { reason });
    });
    return this.trip(id);
  }

  // ── Negotiations ──

  private async negotiationRows(rows: NegotiationRow[]): Promise<AdminNegotiation[]> {
    const q = this.db.orm;
    const ids = rows.map((n) => n.id);
    const history = await offersByNegotiation(q, ids);
    const bookingIds = await bookingIdsByNegotiation(q, ids);
    const people = byKey(await loadUsers(q, rows.flatMap((n) => [n.passengerId, n.driverId])), 'id');
    const tripById = byKey(await fetchIn(rows.map((n) => n.tripId), (list) => q.select().from(trips).where(inArray(trips.id, list))), 'id');
    return rows.map((n) => {
      const trip = tripById.get(n.tripId)!;
      const made = history.get(n.id)!;
      return {
        id: n.id,
        status: n.status,
        tripId: n.tripId,
        route: route(trip),
        departureAt: iso(trip.departureAt),
        passenger: person(people.get(n.passengerId)!),
        driver: person(people.get(n.driverId)!),
        seats: n.seats,
        listedFarePerSeatKobo: n.listedFareKobo,
        currentAmountPerSeatKobo: made.at(-1)!.amountPerSeatKobo,
        countersUsed: n.countersUsed,
        expiresAt: isoOrNull(n.expiresAt),
        bookingId: bookingIds.get(n.id) ?? null,
        offers: offerViews(n, made),
        createdAt: iso(n.createdAt),
      };
    });
  }

  async negotiations(query: RecordQuery): Promise<Page<AdminNegotiation>> {
    const { limit, offset } = limitOf(query);
    const rows = await this.db.orm
      .select({ negotiation: negotiations, total })
      .from(negotiations)
      .innerJoin(passengers, eq(passengers.id, negotiations.passengerId))
      .innerJoin(drivers, eq(drivers.id, negotiations.driverId))
      .where(
        and(
          matches(query.q, passengers.legalName, passengers.phone, drivers.legalName, drivers.phone),
          query.status ? eq(sql`${negotiations.status}`, query.status) : undefined,
          query.tripId ? eq(negotiations.tripId, query.tripId) : undefined,
          query.userId ? or(eq(negotiations.passengerId, query.userId), eq(negotiations.driverId, query.userId)) : undefined,
        ),
      )
      .orderBy(desc(negotiations.createdAt), negotiations.id)
      .limit(limit)
      .offset(offset);
    return { items: await this.negotiationRows(rows.map((r) => r.negotiation)), total: rows[0]?.total ?? 0, ...pagingOf(query) };
  }

  async negotiation(id: string): Promise<AdminNegotiation> {
    const [row] = await this.db.orm.select().from(negotiations).where(eq(negotiations.id, id));
    if (!row) throw notFound('Negotiation');
    return (await this.negotiationRows([row]))[0]!;
  }

  // ── Bookings ──

  private async bookingRows(rows: BookingRow[]): Promise<AdminBooking[]> {
    const q = this.db.orm;
    const people = byKey(await loadUsers(q, rows.flatMap((b) => [b.passengerId, b.driverId])), 'id');
    const tripById = byKey(await fetchIn(rows.map((b) => b.tripId), (list) => q.select().from(trips).where(inArray(trips.id, list))), 'id');
    return rows.map((b) => {
      const trip = tripById.get(b.tripId)!;
      return {
        id: b.id,
        reference: b.reference,
        status: b.status,
        tripId: b.tripId,
        route: route(trip),
        departureAt: iso(trip.departureAt),
        passenger: person(people.get(b.passengerId)!),
        driver: person(people.get(b.driverId)!),
        negotiationId: b.negotiationId,
        seats: b.seats,
        farePerSeatKobo: b.farePerSeatKobo,
        fareTotalKobo: b.fareTotalKobo,
        feeKobo: b.feeKobo,
        totalKobo: b.totalKobo,
        refundedKobo: b.refundedKobo,
        fromWalletKobo: b.walletBalanceKobo + b.walletCreditKobo,
        payBefore: ['awaiting_payment', 'payment_processing'].includes(b.status) ? iso(b.payBefore) : null,
        confirmedAt: isoOrNull(b.confirmedAt),
        checkedInAt: isoOrNull(b.checkedInAt),
        driverCompletedAt: isoOrNull(b.driverCompletedAt),
        passengerConfirmedAt: isoOrNull(b.passengerConfirmedAt),
        completedAt: isoOrNull(b.completedAt),
        cancelledAt: isoOrNull(b.cancelledAt),
        cancelReason: b.cancelReason,
        createdAt: iso(b.createdAt),
      };
    });
  }

  async bookings(query: RecordQuery): Promise<Page<AdminBooking>> {
    const { limit, offset } = limitOf(query);
    const rows = await this.db.orm
      .select({ booking: bookings, total })
      .from(bookings)
      .innerJoin(passengers, eq(passengers.id, bookings.passengerId))
      .innerJoin(drivers, eq(drivers.id, bookings.driverId))
      .where(
        and(
          matches(query.q, bookings.reference, passengers.legalName, passengers.phone, drivers.legalName, drivers.phone),
          query.status ? eq(sql`${bookings.status}`, query.status) : undefined,
          query.tripId ? eq(bookings.tripId, query.tripId) : undefined,
          query.userId ? or(eq(bookings.passengerId, query.userId), eq(bookings.driverId, query.userId)) : undefined,
        ),
      )
      .orderBy(desc(bookings.createdAt), bookings.id)
      .limit(limit)
      .offset(offset);
    return { items: await this.bookingRows(rows.map((r) => r.booking)), total: rows[0]?.total ?? 0, ...pagingOf(query) };
  }

  async booking(id: string): Promise<AdminBookingDetail> {
    const q = this.db.orm;
    const [row] = await q.select().from(bookings).where(eq(bookings.id, id));
    if (!row) throw notFound('Booking');
    const paid = await q.select().from(payments).where(eq(payments.bookingId, id)).orderBy(asc(payments.createdAt));
    const returned = await q.select().from(refunds).where(eq(refunds.bookingId, id)).orderBy(asc(refunds.createdAt));
    const [settlement] = await q.select().from(settlements).where(eq(settlements.bookingId, id));
    const raised = await q.select().from(tickets).where(eq(tickets.bookingId, id)).orderBy(asc(tickets.createdAt));
    const events = await q.select().from(bookingEvents).where(eq(bookingEvents.bookingId, id)).orderBy(asc(bookingEvents.id));
    return {
      ...(await this.bookingRows([row]))[0]!,
      payments: paid.map(paymentView),
      refunds: returned.map(refundView),
      settlement: settlement ? settlementView(settlement, row.reference) : null,
      tickets: raised.map(ticketView),
      history: events.map((e) => ({ status: e.status, actor: e.actor, note: e.note, createdAt: iso(e.createdAt) })),
    };
  }

  /** The last word on a dispute or a no-show: who gets the money. */
  async resolveDispute(actor: Actor, id: string, { outcome, refundKobo, note }: ResolveDisputeRequest): Promise<AdminBookingDetail> {
    const [found] = await this.db.orm.select().from(bookings).where(eq(bookings.id, id));
    if (!found) throw notFound('Booking');
    await this.db.withTrip(found.tripId, async (tx, trip) => {
      const [booking] = await tx.select().from(bookings).where(eq(bookings.id, id));
      if (!['disputed', 'no_show'].includes(booking!.status)) throw wrongState('This booking has nothing to decide');
      const left = await this.lifecycle.refundable(tx, booking!);
      if (outcome === 'complete') {
        await this.lifecycle.completeBooking(tx, booking!, 'admin', note);
      } else {
        const most = left.fareKobo + left.feeKobo;
        if (refundKobo! > most) throw invalid('refundKobo', `At most ${naira(most)} can be refunded`);
        const fareKobo = Math.min(refundKobo!, left.fareKobo);
        const queued = await this.lifecycle.queueRefund(tx, booking!, left.payment!, { fareKobo, feeKobo: refundKobo! - fareKobo }, note);
        if (!queued) throw wrongState("The passenger's bank has already taken this payment back");
        const updated = await this.lifecycle.setBooking(tx, booking!, 'admin', { status: 'refund_pending' }, note);
        await this.lifecycle.setSettlement(tx, updated, 'ready', 'After a dispute decision');
      }
      await tx
        .update(tickets)
        .set({ status: 'resolved', resolution: note, updatedAt: new Date() })
        .where(and(eq(tickets.bookingId, id), eq(tickets.category, 'dispute'), inArray(tickets.status, ['open', 'in_review'])));
      for (const userId of [booking!.passengerId, booking!.driverId]) {
        await this.notifier.notify(tx, userId, 'ticket_updated', 'Decision on your booking', `${route(trip)}: ${note}`, { bookingId: id });
      }
      await audit(tx, actor, 'booking.resolve_dispute', { type: 'booking', id }, { outcome, refundKobo, note });
    });
    return this.booking(id);
  }

  // ── Tickets ──

  private async ticketRows(rows: TicketRow[]): Promise<AdminTicket[]> {
    const q = this.db.orm;
    const people = byKey(await loadUsers(q, rows.flatMap((t) => t.userId ?? [])), 'id');
    const staff = byKey(await fetchIn(rows.flatMap((t) => t.assignedToId ?? []), (ids) => q.select().from(admins).where(inArray(admins.id, ids))), 'id');
    return rows.map((t) => {
      const user = t.userId ? people.get(t.userId) : undefined;
      const admin = t.assignedToId ? staff.get(t.assignedToId) : undefined;
      return {
        ...ticketView(t),
        user: user ? person(user) : null,
        assignedTo: admin ? { id: admin.id, name: admin.name } : null,
        location: t.lat !== null && t.lng !== null ? { lat: t.lat, lng: t.lng } : null,
      };
    });
  }

  async tickets(query: TicketQuery): Promise<Page<AdminTicket>> {
    const { limit, offset } = limitOf(query);
    const number = /^T-?(\d+)$/i.exec(query.q ?? '')?.[1];
    const rows = await this.db.orm
      .select({ ticket: tickets, total })
      .from(tickets)
      .leftJoin(users, eq(users.id, tickets.userId))
      .where(
        and(
          number ? eq(tickets.number, Number(number) - 1000) : matches(query.q, tickets.subject, users.legalName, users.phone),
          query.status ? eq(sql`${tickets.status}`, query.status) : undefined,
          query.category ? eq(tickets.category, query.category) : undefined,
          query.priority ? eq(tickets.priority, query.priority) : undefined,
          query.userId ? eq(tickets.userId, query.userId) : undefined,
        ),
      )
      .orderBy(
        sql`${tickets.status} in ('resolved', 'closed')`,
        sql`case ${tickets.priority} when 'urgent' then 0 when 'high' then 1 else 2 end`,
        desc(tickets.createdAt),
      )
      .limit(limit)
      .offset(offset);
    return { items: await this.ticketRows(rows.map((r) => r.ticket)), total: rows[0]?.total ?? 0, ...pagingOf(query) };
  }

  async ticket(id: string): Promise<AdminTicketDetail> {
    const q = this.db.orm;
    const [row] = await q.select().from(tickets).where(eq(tickets.id, id));
    if (!row) throw notFound('Ticket');
    const notes = await q
      .select({ note: ticketNotes, adminName: admins.name })
      .from(ticketNotes)
      .innerJoin(admins, eq(admins.id, ticketNotes.adminId))
      .where(eq(ticketNotes.ticketId, id))
      .orderBy(asc(ticketNotes.createdAt));
    return {
      ...(await this.ticketRows([row]))[0]!,
      notes: notes.map(({ note, adminName }) => ({ id: note.id, adminName, body: note.body, createdAt: iso(note.createdAt) })),
    };
  }

  async updateTicket(actor: Actor, id: string, changes: UpdateTicketRequest): Promise<AdminTicketDetail> {
    if (changes.assignedToId && !(await this.db.orm.$count(admins, and(eq(admins.id, changes.assignedToId), eq(admins.active, true))))) {
      throw invalid('assignedToId', 'Choose an active admin');
    }
    await this.db.tx(async (tx) => {
      const [row] = await tx
        .update(tickets)
        .set({ ...changes, updatedAt: new Date() })
        .where(eq(tickets.id, id))
        .returning();
      if (!row) throw notFound('Ticket');
      await audit(tx, actor, 'ticket.update', { type: 'ticket', id }, { ...changes });
      if (row.userId && (changes.status || changes.resolution)) {
        await this.notifier.notify(tx, row.userId, 'ticket_updated', `Update on ${ticketView(row).reference}`, changes.resolution ?? `Your request is now ${row.status.replace('_', ' ')}.`, {
          ticketId: id,
        });
      }
    });
    return this.ticket(id);
  }

  async addNote(actor: Actor, id: string, body: string): Promise<AdminTicketDetail> {
    if (!(await this.db.orm.$count(tickets, eq(tickets.id, id)))) throw notFound('Ticket');
    await this.db.orm.insert(ticketNotes).values({ ticketId: id, adminId: actor.admin.id, body });
    return this.ticket(id);
  }
}

const tripQuery = listQuery.extend({ driverId: uuid.optional(), from: isoDate.optional(), to: isoDate.optional() });
const recordQuery = listQuery.extend({ tripId: uuid.optional(), userId: uuid.optional() });
const ticketPriority = z.enum(['normal', 'high', 'urgent']);
const ticketQuery = listQuery.extend({
  category: z.enum(['complaint', 'payment', 'incident', 'dispute', 'sos', 'other']).optional(),
  priority: ticketPriority.optional(),
  userId: uuid.optional(),
});
const resolveDispute = shape<ResolveDisputeRequest>()(
  z
    .object({ outcome: z.enum(['complete', 'refund']), refundKobo: z.number().int().positive().optional(), note: text(1000, 3) })
    .refine((v) => v.outcome === 'complete' || v.refundKobo, { path: ['refundKobo'], message: 'Say how much to refund' }),
);
const updateTicket = shape<UpdateTicketRequest>()(
  z
    .object({
      status: z.enum(['open', 'in_review', 'resolved', 'closed']),
      priority: ticketPriority,
      assignedToId: uuid.nullable(),
      resolution: text(2000, 3),
    })
    .partial()
    .refine((v) => Object.keys(v).length > 0, 'Send at least one change')
    .refine((v) => v.status !== 'resolved' || v.resolution, { path: ['resolution'], message: 'Say how it was resolved' }),
);
const note = z.object({ body: text(4000) });

@ForAdmin('operations')
@Controller('admin')
export class OperationsController {
  constructor(private readonly operations: OperationsService) {}

  @Get('trips')
  trips(@Query(valid(tripQuery)) query: TripQuery) {
    return this.operations.trips(query);
  }

  @Get('trips/:id')
  trip(@Param('id', uuidParam) id: string) {
    return this.operations.trip(id);
  }

  @Post('trips/:id/cancel')
  @HttpCode(200)
  cancelTrip(@CurrentAdmin() actor: Actor, @Param('id', uuidParam) id: string, @Body(valid(reasonBody)) body: { reason: string }) {
    return this.operations.cancelTrip(actor, id, body.reason);
  }

  @Get('negotiations')
  negotiations(@Query(valid(recordQuery)) query: RecordQuery) {
    return this.operations.negotiations(query);
  }

  @Get('negotiations/:id')
  negotiation(@Param('id', uuidParam) id: string) {
    return this.operations.negotiation(id);
  }

  @Get('bookings')
  bookings(@Query(valid(recordQuery)) query: RecordQuery) {
    return this.operations.bookings(query);
  }

  @Get('bookings/:id')
  booking(@Param('id', uuidParam) id: string) {
    return this.operations.booking(id);
  }

  @Post('bookings/:id/resolve-dispute')
  @HttpCode(200)
  resolveDispute(@CurrentAdmin() actor: Actor, @Param('id', uuidParam) id: string, @Body(valid(resolveDispute)) body: ResolveDisputeRequest) {
    return this.operations.resolveDispute(actor, id, body);
  }

  @ForAdmin('tickets')
  @Get('tickets')
  tickets(@Query(valid(ticketQuery)) query: TicketQuery) {
    return this.operations.tickets(query);
  }

  @ForAdmin('tickets')
  @Get('tickets/:id')
  ticket(@Param('id', uuidParam) id: string) {
    return this.operations.ticket(id);
  }

  @ForAdmin('tickets')
  @Patch('tickets/:id')
  updateTicket(@CurrentAdmin() actor: Actor, @Param('id', uuidParam) id: string, @Body(valid(updateTicket)) body: UpdateTicketRequest) {
    return this.operations.updateTicket(actor, id, body);
  }

  @ForAdmin('tickets')
  @Post('tickets/:id/notes')
  addNote(@CurrentAdmin() actor: Actor, @Param('id', uuidParam) id: string, @Body(valid(note)) body: { body: string }) {
    return this.operations.addNote(actor, id, body.body);
  }
}
