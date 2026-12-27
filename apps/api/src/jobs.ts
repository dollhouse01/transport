import { Injectable, Logger, type OnApplicationBootstrap, type OnApplicationShutdown } from '@nestjs/common';
import { and, eq, gt, inArray, isNotNull, isNull, lt, or, sql } from 'drizzle-orm';
import { CommunityService } from './admin/community.js';
import { type BookingRow, Lifecycle, UNPAID } from './bookings/lifecycle.js';
import { NegotiationsService } from './bookings/negotiations.service.js';
import { route } from './common/cities.js';
import { Notifier } from './common/notify.js';
import { SettingsService } from './common/settings.js';
import { ago, DAY, HOUR, lagosDate, MINUTE } from './common/time.js';
import { LivenessService } from './identity/liveness.js';
import { config } from './config.js';
import { Db, type TripRow, type Tx } from './db/db.js';
import {
  adminSessions,
  bookings,
  buses,
  driverProfiles,
  idempotencyKeys,
  negotiations,
  otps,
  payments,
  refreshTokens,
  refunds,
  settlements,
  trips,
  vehicleDocuments,
  vehicles,
} from './db/schema.js';
import { PaymentsService } from './payments/payments.service.js';
import { PayoutsService } from './payments/payouts.service.js';
import { TripsService } from './trips/trips.service.js';
import { TopUpsService } from './wallets/top-ups.service.js';
import { WalletsService } from './wallets/wallets.service.js';

const TICK = 10_000;
const JOBS_LOCK = 7_042_001;
const BATCH = 100;

/**
 * Everything that must happen without anyone pressing a button. The work list is always read from
 * the database, so a restart loses nothing, and each item is checked again under its trip's lock.
 */
@Injectable()
export class Jobs implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly log = new Logger('Jobs');
  private timer?: NodeJS.Timeout;
  private running?: Promise<unknown>;
  private readonly lastRun = new Map<string, number>();

  constructor(
    private readonly db: Db,
    private readonly settings: SettingsService,
    private readonly lifecycle: Lifecycle,
    private readonly notifier: Notifier,
    private readonly negotiations: NegotiationsService,
    private readonly payments: PaymentsService,
    private readonly payouts: PayoutsService,
    private readonly trips: TripsService,
    private readonly wallets: WalletsService,
    private readonly topUps: TopUpsService,
    private readonly community: CommunityService,
    private readonly liveness: LivenessService,
  ) {}

  onApplicationBootstrap() {
    if (!config.JOBS_ENABLED) return;
    this.timer = setInterval(() => {
      this.running ??= this.db
        .exclusively(JOBS_LOCK, () => this.runDue())
        .catch((error) => this.log.error(error))
        .finally(() => (this.running = undefined));
    }, TICK);
  }

  async onApplicationShutdown() {
    clearInterval(this.timer);
    await this.running;
  }

  private readonly schedule: [name: string, every: number, work: () => Promise<void>][] = [
    ['expire offers', 0, () => this.expireOffers()],
    ['expire unpaid bookings', 0, () => this.expireBookings()],
    ['send refunds', 0, () => this.sendRefunds()],
    ['follow up money', 5 * MINUTE, () => this.followUpMoney()],
    ['follow up top-ups', 5 * MINUTE, () => this.topUps.followUp(BATCH)],
    ['expire wallet credit', HOUR, () => this.wallets.expireCredit(BATCH)],
    ['raise risk flags', HOUR, () => this.community.raiseFlags()],
    ['close journeys', MINUTE, () => this.closeJourneys()],
    ['expire documents', HOUR, () => this.expireDocuments()],
    ['delete face photos', HOUR, () => this.liveness.cleanUp(BATCH)],
    ['clean up', HOUR, () => this.cleanUp()],
  ];

  private async runDue() {
    for (const [name, every, work] of this.schedule) {
      if (Date.now() - (this.lastRun.get(name) ?? 0) < every) continue;
      this.lastRun.set(name, Date.now());
      await work().catch((error) => this.log.error(`${name}: ${error.stack}`));
    }
  }

  /** Runs everything now. For tests. */
  async runAll() {
    for (const [, , work] of this.schedule) await work();
  }

  /** One bad record must not stop the rest. */
  private async each<T>(items: T[], work: (item: T) => Promise<unknown>) {
    for (const item of items) {
      try {
        await work(item);
      } catch (error) {
        this.log.error((error as Error).stack);
      }
    }
  }

  async expireOffers() {
    const due = await this.db.orm
      .select()
      .from(negotiations)
      .where(and(isNotNull(negotiations.turn), lt(negotiations.expiresAt, new Date())))
      .limit(BATCH);
    await this.each(due, (n) => this.negotiations.expire(n.id, n.tripId));
  }

  async expireBookings() {
    const due = await this.db.orm
      .select()
      .from(bookings)
      .where(and(inArray(bookings.status, UNPAID), lt(bookings.payBefore, new Date())))
      .limit(BATCH);
    await this.each(due, async (booking) => {
      // The passenger may have paid just now. If the gateway is down, release anyway: a payment
      // found later takes the seats again or is refunded.
      const open = await this.db.orm
        .select()
        .from(payments)
        .where(and(eq(payments.bookingId, booking.id), eq(payments.status, 'pending')));
      await this.each(open, (p) => this.payments.check(p.reference));
      await this.recheck(booking, async (tx, trip, now) => {
        if (UNPAID.includes(now.status)) await this.lifecycle.expireBooking(tx, trip, now);
      });
    });
  }

  private recheck(booking: BookingRow, work: (tx: Tx, trip: TripRow, now: BookingRow) => Promise<void>) {
    return this.db.withTrip(booking.tripId, async (tx, trip) => {
      const [now] = await tx.select().from(bookings).where(eq(bookings.id, booking.id));
      await work(tx, trip, now!);
    });
  }

  async sendRefunds() {
    const due = await this.db.orm.select({ id: refunds.id }).from(refunds).where(eq(refunds.status, 'pending')).limit(BATCH);
    await this.each(due, (r) => this.payments.sendRefund(r.id));
  }

  /** For webhooks that never came. */
  async followUpMoney() {
    const q = this.db.orm;
    const quiet = ago(5 * MINUTE);
    const waiting = await q
      .select()
      .from(payments)
      .where(and(eq(payments.status, 'pending'), lt(payments.createdAt, quiet), gt(payments.createdAt, ago(2 * DAY))))
      .limit(BATCH);
    await this.each(waiting, (p) => this.payments.check(p.reference));
    await q
      .update(payments)
      .set({ status: 'failed', failureReason: 'Never paid' })
      .where(and(eq(payments.status, 'pending'), lt(payments.createdAt, ago(2 * DAY))));

    const sent = await q
      .select()
      .from(refunds)
      .where(and(eq(refunds.status, 'processing'), or(isNull(refunds.checkedAt), lt(refunds.checkedAt, quiet))))
      .limit(BATCH);
    await this.each(sent, (r) => this.payments.checkRefund(r));

    const transfers = await q
      .select()
      .from(settlements)
      .where(and(eq(settlements.status, 'processing'), lt(settlements.checkedAt, quiet)))
      .limit(BATCH);
    await this.each(transfers, (s) => this.payouts.check(s.transferReference!));
  }

  async closeJourneys() {
    const q = this.db.orm;
    const { completionTimeoutHours } = await this.settings.get();
    const timeout = ago(completionTimeoutHours * HOUR);

    const silent = await q
      .select()
      .from(bookings)
      .where(and(eq(bookings.status, 'in_progress'), lt(bookings.driverCompletedAt, timeout)))
      .limit(BATCH);
    await this.each(silent, (booking) =>
      this.recheck(booking, async (tx, _trip, now) => {
        if (now.status === 'in_progress') {
          await this.lifecycle.completeBooking(tx, now, 'system', 'The passenger did not answer in time');
        }
      }),
    );

    const forgotten = await q
      .select({ id: trips.id })
      .from(trips)
      .where(and(eq(trips.status, 'in_progress'), lt(trips.estimatedArrivalAt, timeout)))
      .limit(BATCH);
    await this.each(forgotten, ({ id }) =>
      this.db.withTrip(id, async (tx, trip) => {
        if (trip.status === 'in_progress') await this.trips.finish(tx, trip, 'system');
      }),
    );

    const neverStarted = await q
      .select({ id: trips.id })
      .from(trips)
      .where(and(inArray(trips.status, ['published', 'full']), lt(trips.departureAt, ago(DAY))))
      .limit(BATCH);
    await this.each(neverStarted, ({ id }) => this.closeNeverStarted(id));
  }

  /** Did the driver not come, or only forget the button? A person has to decide who gets the money. */
  private async closeNeverStarted(tripId: string) {
    await this.db.withTrip(tripId, async (tx, trip) => {
      if (!['published', 'full'].includes(trip.status)) return;
      for (const booking of await this.lifecycle.activeBookings(tx, tripId, ['confirmed', 'checked_in'])) {
        const updated = await this.lifecycle.setBooking(tx, booking, 'system', { status: 'disputed' }, 'The trip was never started');
        await this.lifecycle.setSettlement(tx, updated, 'on_hold', 'The trip was never started');
        await this.lifecycle.releaseSeats(tx, trip, booking);
        await this.lifecycle.openTicket(tx, {
          userId: booking.passengerId,
          category: 'dispute',
          priority: 'high',
          subject: `Trip never started: ${booking.reference}, ${route(trip)}`,
          description: 'The driver did not start this trip within a day of its departure. Ask both sides, then refund or complete the booking.',
          bookingId: booking.id,
          tripId,
        });
      }
      await this.lifecycle.cancelTrip(tx, trip, 'system', 'The trip was never started');
    });
  }

  async expireDocuments() {
    const today = lagosDate();
    await this.db.tx(async (tx) => {
      const drivers = await tx
        .update(driverProfiles)
        .set({ status: 'expired', reason: 'Your driving licence has expired' })
        .where(and(eq(driverProfiles.status, 'approved'), lt(driverProfiles.licenceExpiresOn, today)))
        .returning();
      for (const d of drivers) {
        await this.notifier.notify(tx, d.userId, 'driver_status_changed', 'Licence expired', 'Upload your new licence to publish trips again.');
      }
      const expired = tx
        .select({ id: vehicleDocuments.vehicleId })
        .from(vehicleDocuments)
        .where(and(inArray(vehicleDocuments.type, ['insurance', 'roadworthiness']), lt(vehicleDocuments.expiresOn, today)));
      const cars = await tx
        .update(vehicles)
        .set({ status: 'expired', reason: 'A vehicle document has expired' })
        .where(and(eq(vehicles.status, 'approved'), inArray(vehicles.id, expired)))
        .returning();
      await tx
        .update(buses)
        .set({ status: 'expired', reason: 'The insurance or roadworthiness has expired' })
        .where(and(eq(buses.status, 'approved'), or(lt(buses.insuranceExpiresOn, today), lt(buses.roadworthinessExpiresOn, today))));
      for (const v of cars) {
        await this.notifier.notify(tx, v.ownerId, 'vehicle_status_changed', 'Vehicle document expired', `Upload a new document for your ${v.make} ${v.model}.`, {
          vehicleId: v.id,
        });
      }
    });
  }

  async cleanUp() {
    const q = this.db.orm;
    await q.delete(adminSessions).where(lt(adminSessions.expiresAt, ago(30 * DAY)));
    await q.delete(otps).where(lt(otps.createdAt, ago(DAY)));
    await q.delete(refreshTokens).where(lt(refreshTokens.expiresAt, new Date()));
    await q.delete(idempotencyKeys).where(lt(idempotencyKeys.createdAt, ago(DAY)));
    // Where a journey went is only needed while it could still be disputed.
    await q.execute(sql`delete from trip_locations where created_at < now() - interval '30 days'`);
  }
}
