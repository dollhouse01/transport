import { Injectable } from '@nestjs/common';
import { and, asc, desc, eq, inArray, isNotNull, isNull, or } from 'drizzle-orm';
import type {
  AcceptNegotiationResponse,
  CreateNegotiationRequest,
  Kobo,
  Negotiation,
  Offer,
  Page,
  Party,
} from '../../contract/interride-api.js';
import { KycService } from '../accounts/kyc.js';
import type { UserRow } from '../common/auth.js';
import { route } from '../common/cities.js';
import { ApiException, conflict, isDuplicate, notFound, wrongState } from '../common/errors.js';
import { naira, Notifier } from '../common/notify.js';
import { minOfferFor, rulesFor, SettingsService } from '../common/settings.js';
import { earliest, inFuture, iso, isoOrNull, MINUTE } from '../common/time.js';
import { limitOf, type Paging } from '../common/validation.js';
import { byKey, displayName, fetchIn, loadUsers, publicUser, tripViews } from '../common/views.js';
import { Db, type Queries, type TripRow, type Tx } from '../db/db.js';
import { bookings, negotiations, offers, trips } from '../db/schema.js';
import { bookingViews } from './booking.view.js';
import { Lifecycle, type NegotiationRow } from './lifecycle.js';

export type OfferRow = typeof offers.$inferSelect;
const other = (party: Party): Party => (party === 'passenger' ? 'driver' : 'passenger');
const NAIRA = 100;

/**
 * Where the next counteroffer may land. Each one falls strictly between the two latest offers, so
 * the sides only ever move towards each other. The driver's first may go up to the listed fare.
 */
export function counterRange(
  n: Pick<NegotiationRow, 'turn' | 'countersUsed' | 'maxCounters' | 'listedFareKobo'>,
  history: Pick<OfferRow, 'amountPerSeatKobo'>[],
): { minKobo: Kobo; maxKobo: Kobo } | null {
  if (!n.turn || n.countersUsed >= n.maxCounters) return null;
  const latest = history.at(-1)!.amountPerSeatKobo;
  const previous = history.at(-2)?.amountPerSeatKobo;
  const range =
    n.turn === 'driver'
      ? { minKobo: latest + NAIRA, maxKobo: previous === undefined ? n.listedFareKobo : previous - NAIRA }
      : { minKobo: previous! + NAIRA, maxKobo: latest - NAIRA };
  return range.minKobo <= range.maxKobo ? range : null;
}

/** Offers are stored once and never changed, so what became of each one is worked out here. */
export function offerViews(n: Pick<NegotiationRow, 'status'>, history: OfferRow[]): Offer[] {
  const last: Record<NegotiationRow['status'], Offer['status']> = {
    pending_response: 'open',
    counteroffered: 'open',
    accepted: 'accepted',
    declined: 'declined',
    exhausted: 'declined',
    expired: 'expired',
  };
  return history.map((o, i) => ({
    id: o.id,
    round: o.round,
    by: o.by,
    amountPerSeatKobo: o.amountPerSeatKobo,
    status: i === history.length - 1 ? last[n.status] : 'countered',
    createdAt: iso(o.createdAt),
  }));
}

export async function offersByNegotiation(q: Queries, ids: string[]): Promise<Map<string, OfferRow[]>> {
  const rows = await fetchIn(ids, (list) =>
    q.select().from(offers).where(inArray(offers.negotiationId, list)).orderBy(asc(offers.round)),
  );
  return Map.groupBy(rows, (o) => o.negotiationId);
}

export const bookingIdsByNegotiation = async (q: Queries, ids: string[]) =>
  new Map(
    (
      await fetchIn(ids, (list) =>
        q
          .select({ id: bookings.id, negotiationId: bookings.negotiationId })
          .from(bookings)
          .where(inArray(bookings.negotiationId, list)),
      )
    ).map((b) => [b.negotiationId!, b.id]),
  );

@Injectable()
export class NegotiationsService {
  constructor(
    private readonly db: Db,
    private readonly settings: SettingsService,
    private readonly lifecycle: Lifecycle,
    private readonly notifier: Notifier,
    private readonly kyc: KycService,
  ) {}

  private async views(q: Queries, viewer: UserRow, rows: NegotiationRow[]): Promise<Negotiation[]> {
    const ids = rows.map((n) => n.id);
    const history = await offersByNegotiation(q, ids);
    const bookingIds = await bookingIdsByNegotiation(q, ids);
    const people = byKey(await loadUsers(q, rows.map((n) => n.passengerId)), 'id');
    const tripRows = await fetchIn(rows.map((n) => n.tripId), (list) => q.select().from(trips).where(inArray(trips.id, list)));
    const tripById = byKey(await tripViews(q, this.settings, tripRows), 'id');
    return rows.map((n) => {
      const mine = history.get(n.id)!;
      const myRole: Party = n.passengerId === viewer.id ? 'passenger' : 'driver';
      const myTurn = n.turn === myRole && n.expiresAt! > new Date();
      return {
        id: n.id,
        status: n.status,
        trip: tripById.get(n.tripId)!,
        passenger: publicUser(people.get(n.passengerId)!),
        seats: n.seats,
        myRole,
        turn: n.turn,
        currentAmountPerSeatKobo: mine.at(-1)!.amountPerSeatKobo,
        countersUsed: n.countersUsed,
        countersLeft: n.maxCounters - n.countersUsed,
        expiresAt: isoOrNull(n.expiresAt),
        // Either side can walk away at any time, not only on their turn.
        can: { accept: myTurn, decline: n.turn !== null, counter: myTurn ? counterRange(n, mine) : null },
        offers: offerViews(n, mine),
        bookingId: bookingIds.get(n.id) ?? null,
        createdAt: iso(n.createdAt),
      };
    });
  }

  private async view(q: Queries, viewer: UserRow, row: NegotiationRow) {
    return (await this.views(q, viewer, [row]))[0]!;
  }

  private async mine(q: Queries, user: UserRow, id: string): Promise<NegotiationRow> {
    const [row] = await q
      .select()
      .from(negotiations)
      .where(and(eq(negotiations.id, id), or(eq(negotiations.passengerId, user.id), eq(negotiations.driverId, user.id))));
    if (!row) throw notFound('Negotiation');
    return row;
  }

  async one(user: UserRow, id: string) {
    return this.view(this.db.orm, user, await this.mine(this.db.orm, user, id));
  }

  async list(
    user: UserRow,
    filter: { role?: Party; tripId?: string; open?: boolean },
    paging: Paging,
  ): Promise<Page<Negotiation>> {
    const q = this.db.orm;
    const asPassenger = eq(negotiations.passengerId, user.id);
    const asDriver = eq(negotiations.driverId, user.id);
    const where = and(
      filter.role === 'passenger' ? asPassenger : filter.role === 'driver' ? asDriver : or(asPassenger, asDriver),
      filter.tripId ? eq(negotiations.tripId, filter.tripId) : undefined,
      filter.open === undefined ? undefined : filter.open ? isNotNull(negotiations.turn) : isNull(negotiations.turn),
    );
    const { limit, offset } = limitOf(paging);
    const rows = await q.select().from(negotiations).where(where).orderBy(desc(negotiations.createdAt)).limit(limit).offset(offset);
    return { items: await this.views(q, user, rows), total: await q.$count(negotiations, where), ...paging };
  }

  async open(user: UserRow, { tripId, seats, amountPerSeatKobo }: CreateNegotiationRequest): Promise<Negotiation> {
    return this.db.withTrip(tripId, async (tx, trip) => {
      await this.kyc.requireIfNeeded(tx, user.id);
      await this.lifecycle.requireBookable(tx, trip, user.id);
      if (seats > trip.seatsTotal - trip.seatsTaken) {
        throw conflict('SEATS_UNAVAILABLE', 'There are not enough seats left on this trip');
      }
      const rules = rulesFor(await this.settings.get(tx), trip);
      const min = minOfferFor(rules, trip.farePerSeatKobo);
      if (amountPerSeatKobo < min || amountPerSeatKobo > trip.farePerSeatKobo) throw outOfRange(min, trip.farePerSeatKobo);
      const earlier = await tx.$count(
        negotiations,
        and(eq(negotiations.tripId, tripId), eq(negotiations.passengerId, user.id)),
      );
      if (earlier >= rules.maxNegotiationsPerTrip) {
        throw conflict('NEGOTIATION_LIMIT_REACHED', 'You cannot open another negotiation on this trip. You can still book at the listed price.');
      }
      try {
        const [row] = await tx
          .insert(negotiations)
          .values({
            tripId,
            passengerId: user.id,
            driverId: trip.driverId,
            seats,
            turn: 'driver',
            listedFareKobo: trip.farePerSeatKobo,
            maxCounters: rules.maxCounterOffers,
            expiresAt: this.expiry(trip, rules.offerExpiryMinutes),
          })
          .returning();
        await tx.insert(offers).values({ negotiationId: row!.id, round: 0, by: 'passenger', amountPerSeatKobo });
        this.lifecycle.announceNegotiation(tx, row!);
        await this.tell(tx, trip, row!, 'driver', 'offer_received', 'New offer', `${displayName(user.legalName)} offers ${naira(amountPerSeatKobo)} a seat for ${seats} seat(s), ${route(trip)}.`);
        return await this.view(tx, user, row!);
      } catch (error) {
        if (isDuplicate(error, 'negotiations_one_open')) throw wrongState('You already have an open offer on this trip');
        throw error;
      }
    });
  }

  async counter(user: UserRow, id: string, amountPerSeatKobo: Kobo): Promise<Negotiation> {
    return this.onMyTurn(user, id, async (tx, trip, n, role) => {
      if (n.countersUsed >= n.maxCounters) {
        throw conflict('COUNTER_LIMIT_REACHED', 'No counteroffers are left. You can accept or decline.');
      }
      await this.lifecycle.requireBookable(tx, trip, n.passengerId);
      const range = counterRange(n, (await offersByNegotiation(tx, [id])).get(id)!);
      if (!range) throw wrongState('There is no room left between the two offers. You can accept or decline.');
      if (amountPerSeatKobo < range.minKobo || amountPerSeatKobo > range.maxKobo) throw outOfRange(range.minKobo, range.maxKobo);
      const round = n.countersUsed + 1;
      await tx.insert(offers).values({ negotiationId: id, round, by: role, amountPerSeatKobo });
      const rules = rulesFor(await this.settings.get(tx), trip);
      const updated = await this.save(tx, n, {
        status: 'counteroffered',
        turn: other(role),
        countersUsed: round,
        expiresAt: this.expiry(trip, rules.offerExpiryMinutes),
      });
      const last = round === n.maxCounters ? ' This is the final offer.' : '';
      await this.tell(tx, trip, n, other(role), 'offer_countered', 'New counteroffer', `${displayName(user.legalName)} offers ${naira(amountPerSeatKobo)} a seat, ${route(trip)}.${last}`);
      return this.view(tx, user, updated);
    });
  }

  async accept(user: UserRow, id: string): Promise<AcceptNegotiationResponse> {
    return this.onMyTurn(user, id, async (tx, trip, n, role) => {
      const [offer] = await tx.select().from(offers).where(eq(offers.negotiationId, id)).orderBy(desc(offers.round)).limit(1);
      const booking = await this.lifecycle.createBooking(tx, trip, {
        passengerId: n.passengerId,
        seats: n.seats,
        farePerSeatKobo: offer!.amountPerSeatKobo,
        negotiationId: id,
        actor: role,
      });
      const updated = await this.save(tx, n, { status: 'accepted', ...closed(role) });
      if (role === 'passenger') {
        await this.tell(tx, trip, n, 'driver', 'offer_accepted', 'Offer accepted', `${displayName(user.legalName)} accepted ${naira(offer!.amountPerSeatKobo)} a seat and has been asked to pay.`);
      }
      return {
        negotiation: await this.view(tx, user, updated),
        booking: (await bookingViews(tx, this.settings, user, [booking]))[0]!,
      };
    });
  }

  async decline(user: UserRow, id: string): Promise<Negotiation> {
    return this.locked(user, id, async (tx, trip, n, role) => {
      if (!n.turn) throw wrongState('This negotiation is closed');
      const status = n.countersUsed >= n.maxCounters ? 'exhausted' : 'declined';
      const updated = await this.save(tx, n, { status, ...closed(role) });
      await this.tell(tx, trip, n, other(role), 'offer_declined', 'Offer declined', `${displayName(user.legalName)} ended the negotiation, ${route(trip)}.`);
      return this.view(tx, user, updated);
    });
  }

  /** For the job. Re-checks under the lock, because someone may have answered meanwhile. */
  async expire(id: string, tripId: string) {
    await this.db.withTrip(tripId, async (tx, trip) => {
      const [n] = await tx.select().from(negotiations).where(eq(negotiations.id, id));
      if (!n?.turn || n.expiresAt! > new Date()) return;
      await this.save(tx, n, { status: 'expired', ...closed('system') });
      for (const party of ['passenger', 'driver'] as const) {
        await this.tell(tx, trip, n, party, 'offer_expired', 'Offer expired', `Nobody answered in time, ${route(trip)}.`);
      }
    });
  }

  private async locked<T>(
    user: UserRow,
    id: string,
    work: (tx: Tx, trip: TripRow, n: NegotiationRow, role: Party) => Promise<T>,
  ): Promise<T> {
    const { tripId } = await this.mine(this.db.orm, user, id);
    return this.db.withTrip(tripId, async (tx, trip) => {
      const n = await this.mine(tx, user, id);
      return work(tx, trip, n, n.passengerId === user.id ? 'passenger' : 'driver');
    });
  }

  private onMyTurn<T>(user: UserRow, id: string, work: Parameters<typeof this.locked<T>>[2]): Promise<T> {
    return this.locked(user, id, async (tx, trip, n, role) => {
      if (n.status === 'expired' || (n.turn && n.expiresAt! <= new Date())) {
        throw conflict('NEGOTIATION_EXPIRED', 'This offer has expired');
      }
      if (!n.turn) throw wrongState('This negotiation is closed');
      if (n.turn !== role) throw conflict('NOT_YOUR_TURN', 'Waiting for the other side to answer');
      return work(tx, trip, n, role);
    });
  }

  private async save(tx: Tx, n: NegotiationRow, changes: Partial<NegotiationRow>): Promise<NegotiationRow> {
    const [row] = await tx.update(negotiations).set(changes).where(eq(negotiations.id, n.id)).returning();
    this.lifecycle.announceNegotiation(tx, row!);
    return row!;
  }

  private tell(tx: Tx, trip: TripRow, n: NegotiationRow, to: Party, type: 'offer_received' | 'offer_countered' | 'offer_accepted' | 'offer_declined' | 'offer_expired', title: string, body: string) {
    return this.notifier.notify(tx, to === 'driver' ? n.driverId : n.passengerId, type, title, body, {
      tripId: trip.id,
      negotiationId: n.id,
    });
  }

  private expiry = (trip: TripRow, minutes: number) => earliest(inFuture(minutes * MINUTE), trip.departureAt);
}

const closed = (by: Party | 'system') => ({ turn: null, expiresAt: null, closedBy: by, closedAt: new Date() });

const outOfRange = (min: Kobo, max: Kobo) =>
  new ApiException(400, 'OFFER_OUT_OF_RANGE', `Enter an amount from ${naira(min)} to ${naira(max)}`);
