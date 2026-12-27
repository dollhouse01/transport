import { Controller, Get, Injectable, Query } from '@nestjs/common';
import { and, count, eq, inArray, notInArray, type SQL, sql } from 'drizzle-orm';
import type { AdminOverview, Analytics, BookingStatus, TripStatus } from '../../contract/interride-api.js';
import { ForAdmin } from '../common/auth.js';
import { route } from '../common/cities.js';
import { invalid } from '../common/errors.js';
import { DAY, lagosRange } from '../common/time.js';
import { valid } from '../common/validation.js';
import { Db } from '../db/db.js';
import { bookings, driverProfiles, refunds, settlements, tickets, trips, users, vehicles } from '../db/schema.js';
import { period } from './money.js';

const TRIP_STATUSES: TripStatus[] = ['draft', 'published', 'full', 'in_progress', 'completed', 'cancelled'];
const BOOKING_STATUSES: BookingStatus[] = [
  'awaiting_payment',
  'payment_processing',
  'confirmed',
  'checked_in',
  'in_progress',
  'completed',
  'cancelled',
  'expired',
  'refund_pending',
  'refunded',
  'disputed',
  'no_show',
];

const percent = (part: number, whole: number) => (whole ? Math.round((part / whole) * 1000) / 10 : null);

@Injectable()
export class ReportsService {
  constructor(private readonly db: Db) {}

  private async numbers(query: SQL): Promise<Record<string, number>> {
    const { rows } = await this.db.orm.execute(query);
    return Object.fromEntries(Object.entries(rows[0]!).map(([k, v]) => [k, Number(v)]));
  }

  private async rows(query: SQL): Promise<Record<string, string>[]> {
    return (await this.db.orm.execute(query)).rows as Record<string, string>[];
  }

  async overview(): Promise<AdminOverview> {
    const q = this.db.orm;
    const tripCounts = await q.select({ status: trips.status, n: count() }).from(trips).groupBy(trips.status);
    const bookingCounts = await q.select({ status: bookings.status, n: count() }).from(bookings).groupBy(bookings.status);
    const money = await this.numbers(sql`
      select
        (select coalesce(sum(amount_kobo), 0) from ledger_entries where type in ('payment', 'refund')) as collected,
        (select coalesce(sum(fee_kobo), 0) from bookings where confirmed_at is not null)
          - (select coalesce(sum(r.fee_kobo), 0) from refunds r join payments p on p.id = r.payment_id
             where r.status = 'processed' and p.counts_for_booking) as fees`);
    const openTickets = notInArray(tickets.status, ['resolved', 'closed']);
    return {
      users: await q.$count(users),
      verifiedDrivers: await q.$count(driverProfiles, eq(driverProfiles.status, 'approved')),
      trips: Object.fromEntries(TRIP_STATUSES.map((s) => [s, tripCounts.find((c) => c.status === s)?.n ?? 0])) as AdminOverview['trips'],
      bookings: Object.fromEntries(
        BOOKING_STATUSES.map((s) => [s, bookingCounts.find((c) => c.status === s)?.n ?? 0]),
      ) as AdminOverview['bookings'],
      collectedKobo: money.collected!,
      feeRevenueKobo: money.fees!,
      alerts: {
        driversToReview: await q.$count(driverProfiles, eq(driverProfiles.status, 'pending')),
        vehiclesToReview: await q.$count(vehicles, eq(vehicles.status, 'pending')),
        openTickets: await q.$count(tickets, openTickets),
        openSos: await q.$count(tickets, and(openTickets, eq(tickets.category, 'sos'))),
        disputedBookings: await q.$count(bookings, eq(bookings.status, 'disputed')),
        settlementsReady: await q.$count(settlements, eq(settlements.status, 'ready')),
        refundsNeedingReview: await q.$count(refunds, inArray(refunds.status, ['needs_review', 'failed'])),
      },
    };
  }

  /** Bookings count in the period they were paid in; everything else when it was created. */
  async analytics({ from, to }: { from: string; to: string }): Promise<Analytics> {
    if (from > to) throw invalid('to', 'Must not be before "from"');
    const range = lagosRange(from, to);
    if (range.end.getTime() - range.start.getTime() > 366 * DAY) throw invalid('to', 'Choose at most a year');
    const start = range.start.toISOString();
    const end = range.end.toISOString();
    const inRange = (column: string) => sql`${sql.raw(column)} >= ${start} and ${sql.raw(column)} < ${end}`;
    const day = (column: string) => sql`to_char(${sql.raw(column)} at time zone 'Africa/Lagos', 'YYYY-MM-DD')`;

    const k = await this.numbers(sql`
      select
        (select count(*) from driver_profiles where ${inRange('created_at')}) as registered,
        (select count(*) from driver_profiles where status = 'approved' and ${inRange('reviewed_at')}) as verified,
        (select count(*) from trips where status <> 'draft' and ${inRange('created_at')}) as trips,
        (select count(*) from offers where by = 'passenger' and ${inRange('created_at')}) as offers,
        (select count(*) from negotiations where turn is null and ${inRange('created_at')}) as closed,
        (select count(*) from negotiations where status = 'accepted' and ${inRange('created_at')}) as accepted,
        (select count(*) from negotiations n join bookings b on b.negotiation_id = n.id
          where b.confirmed_at is not null and ${inRange('n.created_at')}) as converted,
        paid.*,
        (select coalesce(sum(r.fee_kobo), 0) from refunds r join payments p on p.id = r.payment_id
          where p.counts_for_booking and r.status = 'processed' and ${inRange('r.processed_at')}) as fee_refunds,
        (select count(*) from (select passenger_id from bookings where status = 'completed' and completed_at < ${end}
          group by passenger_id) riders) as riders,
        (select count(*) from (select passenger_id from bookings where status = 'completed' and completed_at < ${end}
          group by passenger_id having count(*) > 1) riders) as repeat_riders
      from (
        select count(*) as paid, count(*) filter (where status = 'completed') as completed,
          count(*) filter (where cancelled_at is not null) as cancelled,
          coalesce(sum(fare_total_kobo), 0) as fares, coalesce(sum(seats), 0) as seats, coalesce(sum(fee_kobo), 0) as fees
        from bookings where ${inRange('confirmed_at')}
      ) paid`);

    const byRoute = await this.rows(sql`
      select t.origin_city_id as origin, t.destination_city_id as destination,
        count(distinct t.id) filter (where t.status <> 'draft' and ${inRange('t.created_at')}) as trips,
        coalesce(sum(n.made), 0) as negotiations, coalesce(sum(b.paid), 0) as paid, coalesce(sum(b.completed), 0) as completed,
        coalesce(sum(b.cancelled), 0) as cancelled, coalesce(sum(b.revenue), 0) as revenue
      from trips t
      left join (select trip_id, count(*) as made from negotiations where ${inRange('created_at')} group by trip_id) n on n.trip_id = t.id
      left join (
        select trip_id, count(*) as paid, count(*) filter (where status = 'completed') as completed,
          count(*) filter (where cancelled_at is not null) as cancelled, sum(fee_kobo) as revenue
        from bookings where ${inRange('confirmed_at')} group by trip_id
      ) b on b.trip_id = t.id
      where ${inRange('t.created_at')} or n.made > 0 or b.paid > 0
      group by 1, 2 order by paid desc, trips desc limit 100`);

    const byDay = await this.rows(sql`
      select to_char(d, 'YYYY-MM-DD') as date, coalesce(t.n, 0) as trips, coalesce(o.n, 0) as offers,
        coalesce(b.n, 0) as paid, coalesce(b.fees, 0) as fees, coalesce(l.total, 0) as collected
      from generate_series(${from}::timestamp, ${to}::timestamp, interval '1 day') d
      left join (select ${day('created_at')} as date, count(*) as n from trips
        where status <> 'draft' and ${inRange('created_at')} group by 1) t on t.date = to_char(d, 'YYYY-MM-DD')
      left join (select ${day('created_at')} as date, count(*) as n from offers
        where by = 'passenger' and ${inRange('created_at')} group by 1) o on o.date = to_char(d, 'YYYY-MM-DD')
      left join (select ${day('confirmed_at')} as date, count(*) as n, sum(fee_kobo) as fees from bookings
        where ${inRange('confirmed_at')} group by 1) b on b.date = to_char(d, 'YYYY-MM-DD')
      left join (select ${day('created_at')} as date, sum(amount_kobo) as total from ledger_entries
        where type in ('payment', 'refund') and ${inRange('created_at')} group by 1) l on l.date = to_char(d, 'YYYY-MM-DD')
      order by d`);

    return {
      from,
      to,
      kpis: {
        registeredDrivers: k.registered!,
        verifiedDrivers: k.verified!,
        publishedTrips: k.trips!,
        passengerOffers: k.offers!,
        negotiationSuccessPercent: percent(k.accepted!, k.closed!),
        bookingConversionPercent: percent(k.converted!, k.accepted!),
        tripCompletionPercent: percent(k.completed!, k.paid!),
        cancellationPercent: percent(k.cancelled!, k.paid!),
        averageSeatFareKobo: k.seats ? Math.round(k.fares! / k.seats) : null,
        platformRevenueKobo: k.fees! - k.fee_refunds!,
        repeatBookingPercent: percent(k.repeat_riders!, k.riders!),
      },
      byRoute: byRoute.map((r) => ({
        originCityId: r.origin!,
        destinationCityId: r.destination!,
        route: route({ originCityId: r.origin!, destinationCityId: r.destination! }),
        trips: Number(r.trips),
        negotiations: Number(r.negotiations),
        paidBookings: Number(r.paid),
        completedBookings: Number(r.completed),
        cancelledBookings: Number(r.cancelled),
        revenueKobo: Number(r.revenue),
      })),
      byDay: byDay.map((r) => ({
        date: r.date!,
        trips: Number(r.trips),
        offers: Number(r.offers),
        paidBookings: Number(r.paid),
        collectedKobo: Number(r.collected),
        feeKobo: Number(r.fees),
      })),
    };
  }
}

@ForAdmin('any')
@Controller('admin')
export class ReportsController {
  constructor(private readonly reports: ReportsService) {}

  @Get('overview')
  overview() {
    return this.reports.overview();
  }

  @Get('analytics')
  analytics(@Query(valid(period)) query: { from: string; to: string }) {
    return this.reports.analytics(query);
  }
}
