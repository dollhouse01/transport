import { Body, Controller, Get, Injectable, Param, Post, Query, Res } from '@nestjs/common';
import { and, asc, desc, eq, isNull, or, sql } from 'drizzle-orm';
import type { Response } from 'express';
import { z } from 'zod';
import type { CustomerRow, DriverRow, Page, RecordNote, SearchHit, VerificationStatus } from '../../contract/interride-api.js';
import { kycStatusOf } from '../accounts/kyc.js';
import { type Actor, type AdminArea, allows, CurrentAdmin, ForAdmin } from '../common/auth.js';
import { route } from '../common/cities.js';
import { forbidden, notFound } from '../common/errors.js';
import { naira } from '../common/notify.js';
import { iso, isoOrNull } from '../common/time.js';
import { isoDate, limitOf, text, uuid, uuidParam, valid } from '../common/validation.js';
import { ratingOf } from '../common/views.js';
import { Db } from '../db/db.js';
import {
  admins,
  bookings,
  buses,
  companies,
  customerKyc,
  driverProfiles,
  payments,
  terminals,
  tickets,
  trips,
  userNotes,
  users,
  vehicles,
  walletEntries,
  wallets,
} from '../db/schema.js';
import { audit } from './audit.js';
import { between, listQuery, type ListQuery, matches, pagingOf } from './lists.js';
import { MoneyService } from './money.js';
import { OperationsService } from './operations.js';

type CustomerQuery = ListQuery & { kycStatus?: VerificationStatus; sort?: 'newest' | 'spent' | 'bookings' | 'last_booking' };
type DriverQuery = ListQuery & { driverStatus?: VerificationStatus; companyId?: string; sort?: 'newest' | 'trips' | 'rating' | 'earned' };
type ExportQuery = CustomerQuery & DriverQuery & { userId?: string; tripId?: string; driverId?: string; from?: string; to?: string };

const total = sql<number>`count(*) over ()`.mapWith(Number);
const MOST_EXPORTED = 10_000;

/** Customers and drivers with the numbers that matter about each, search over everything, and exports. */
@Injectable()
export class DirectoryService {
  constructor(
    private readonly db: Db,
    private readonly operations: OperationsService,
    private readonly money: MoneyService,
  ) {}

  async customers(query: CustomerQuery): Promise<Page<CustomerRow>> {
    const q = this.db.orm;
    const booked = q
      .select({
        userId: bookings.passengerId,
        n: sql<number>`count(*)`.mapWith(Number).as('n'),
        spent: sql<number>`sum(${bookings.totalKobo} - ${bookings.refundedKobo})`.mapWith(Number).as('spent'),
        last: sql<string>`max(${bookings.createdAt})`.as('last'),
      })
      .from(bookings)
      .where(sql`${bookings.confirmedAt} is not null`)
      .groupBy(bookings.passengerId)
      .as('booked');
    const kyc = sql<VerificationStatus>`case when ${driverProfiles.status} = 'approved' then 'approved' else coalesce(${customerKyc.status}, 'not_submitted') end`;
    const order = {
      newest: desc(users.createdAt),
      spent: sql`${booked.spent} desc nulls last`,
      bookings: sql`${booked.n} desc nulls last`,
      last_booking: sql`${booked.last} desc nulls last`,
    }[query.sort ?? 'newest'];
    const { limit, offset } = limitOf(query);
    const rows = await q
      .select({ user: users, kyc: customerKyc.status, driver: driverProfiles.status, wallet: wallets, n: booked.n, spent: booked.spent, last: booked.last, total })
      .from(users)
      .leftJoin(driverProfiles, eq(driverProfiles.userId, users.id))
      .leftJoin(customerKyc, eq(customerKyc.userId, users.id))
      .leftJoin(wallets, eq(wallets.userId, users.id))
      .leftJoin(booked, eq(booked.userId, users.id))
      .where(
        and(
          // A driver who also rides is a customer too.
          or(isNull(driverProfiles.userId), sql`${booked.n} > 0`),
          matches(query.q, users.legalName, users.phone, users.email),
          query.status ? eq(sql`${users.status}`, query.status) : undefined,
          query.kycStatus ? sql`${kyc} = ${query.kycStatus}` : undefined,
        ),
      )
      .orderBy(order, users.id)
      .limit(limit)
      .offset(offset);
    return {
      items: rows.map(({ user, ...r }) => ({
        id: user.id,
        legalName: user.legalName,
        phone: user.phone,
        email: user.email,
        status: user.status,
        kycStatus: kycStatusOf(r.kyc, r.driver),
        isDriver: r.driver !== null,
        bookings: r.n ?? 0,
        spentKobo: r.spent ?? 0,
        walletKobo: (r.wallet?.balanceKobo ?? 0) + (r.wallet?.creditKobo ?? 0),
        lastBookingAt: r.last ? iso(new Date(r.last)) : null,
        createdAt: iso(user.createdAt),
      })),
      total: rows[0]?.total ?? 0,
      ...pagingOf(query),
    };
  }

  async drivers(query: DriverQuery): Promise<Page<DriverRow>> {
    const q = this.db.orm;
    const drove = q
      .select({
        userId: trips.driverId,
        completed: sql<number>`count(*) filter (where ${trips.status} = 'completed')`.mapWith(Number).as('completed'),
        cancelled: sql<number>`count(*) filter (where ${trips.status} = 'cancelled')`.mapWith(Number).as('cancelled'),
        last: sql<string>`max(${trips.completedAt})`.as('last_trip'),
      })
      .from(trips)
      .groupBy(trips.driverId)
      .as('drove');
    // Correlated, so one value per driver without a second grouped join. Names are spelled out because
    // drizzle leaves the table off inside a sub-select.
    const earned = sql<number>`(select coalesce(sum(s.amount_kobo), 0) from settlements s where s.driver_id = users.id and s.status in ('ready', 'processing', 'paid', 'failed'))`.mapWith(Number);
    const cars = sql<number>`(select count(*) from vehicles v where v.owner_id = users.id)`.mapWith(Number);
    const order = {
      newest: desc(driverProfiles.submittedAt),
      trips: sql`${drove.completed} desc nulls last`,
      rating: sql`${users.ratingSum}::float / nullif(${users.ratingCount}, 0) desc nulls last`,
      earned: sql`${earned} desc`,
    }[query.sort ?? 'newest'];
    const { limit, offset } = limitOf(query);
    const rows = await q
      .select({ user: users, profile: driverProfiles, company: companies, completed: drove.completed, cancelled: drove.cancelled, last: drove.last, earned, cars, total })
      .from(driverProfiles)
      .innerJoin(users, eq(users.id, driverProfiles.userId))
      .leftJoin(companies, eq(companies.id, driverProfiles.companyId))
      .leftJoin(drove, eq(drove.userId, users.id))
      .where(
        and(
          matches(query.q, users.legalName, users.phone, users.email, driverProfiles.licenceNumber),
          query.status ? eq(sql`${users.status}`, query.status) : undefined,
          query.driverStatus && eq(driverProfiles.status, query.driverStatus),
          query.companyId ? eq(driverProfiles.companyId, query.companyId) : undefined,
        ),
      )
      .orderBy(order, users.id)
      .limit(limit)
      .offset(offset);
    return {
      items: rows.map(({ user, profile, company, ...r }) => ({
        id: user.id,
        legalName: user.legalName,
        phone: user.phone,
        status: user.status,
        driverStatus: profile.status,
        rating: ratingOf(user),
        reviewCount: user.ratingCount,
        vehicles: r.cars,
        company: company && { id: company.id, name: company.name },
        completedTrips: r.completed ?? 0,
        cancelledTrips: r.cancelled ?? 0,
        earnedKobo: r.earned,
        licenceExpiresOn: profile.licenceExpiresOn,
        lastTripAt: isoOrNull(r.last ? new Date(r.last) : null),
        submittedAt: iso(profile.submittedAt),
      })),
      total: rows[0]?.total ?? 0,
      ...pagingOf(query),
    };
  }

  // ── Notes ──

  async notes(userId: string): Promise<RecordNote[]> {
    const rows = await this.db.orm
      .select({ note: userNotes, adminName: admins.name })
      .from(userNotes)
      .innerJoin(admins, eq(admins.id, userNotes.adminId))
      .where(eq(userNotes.userId, userId))
      .orderBy(desc(userNotes.createdAt));
    return rows.map(({ note, adminName }) => ({ id: note.id, adminName, body: note.body, createdAt: iso(note.createdAt) }));
  }

  async addNote(actor: Actor, userId: string, body: string): Promise<RecordNote[]> {
    if (!(await this.db.orm.$count(users, eq(users.id, userId)))) throw notFound('User');
    await this.db.orm.insert(userNotes).values({ userId, adminId: actor.admin.id, body });
    return this.notes(userId);
  }

  // ── Search ──

  async search({ admin }: Actor, text: string): Promise<SearchHit[]> {
    const q = this.db.orm;
    const few = 5;
    const plate = text.replace(/[\s-]/g, '');
    const found: SearchHit[] = [];
    const look = async (area: AdminArea, work: () => Promise<SearchHit[]>) => {
      if (allows(admin, area)) found.push(...(await work()));
    };
    await look('users', async () =>
      (await q.select().from(users).where(matches(text.replace(/^0(?=\d{4})/, ''), users.legalName, users.phone, users.email)).limit(few)).map((u) => ({
        type: 'user',
        id: u.id,
        title: u.legalName,
        detail: u.phone,
      })),
    );
    await look('operations', async () => {
      const rows = await q
        .select({ b: bookings, t: trips })
        .from(bookings)
        .innerJoin(trips, eq(trips.id, bookings.tripId))
        .where(matches(text, bookings.reference))
        .limit(few);
      return rows.map(({ b, t }) => ({ type: 'booking', id: b.id, title: b.reference, detail: `${route(t)}, ${b.status.replaceAll('_', ' ')}` }));
    });
    await look('operations', async () => {
      if (!uuid.safeParse(text).success) return [];
      const rows = await q.select().from(trips).where(eq(trips.id, text));
      return rows.map((t) => ({ type: 'trip', id: t.id, title: route(t), detail: iso(t.departureAt) }));
    });
    await look('money', async () => {
      const rows = await q.select().from(payments).where(matches(text, payments.reference)).limit(few);
      return rows.map((p) => ({ type: 'payment', id: p.id, title: p.reference, detail: `${naira(p.amountKobo)}, ${p.status.replaceAll('_', ' ')}` }));
    });
    await look('verification', async () => [
      ...(await q.select().from(vehicles).where(matches(plate, vehicles.plateNumber)).limit(few)).map(
        (v): SearchHit => ({ type: 'vehicle', id: v.id, title: v.plateNumber, detail: `${v.make} ${v.model}` }),
      ),
      ...(await q.select().from(buses).where(matches(plate, buses.plateNumber)).limit(few)).map(
        (b): SearchHit => ({ type: 'bus', id: b.id, title: b.plateNumber, detail: `${b.make} ${b.model}, ${b.seats} seats` }),
      ),
      ...(await q.select().from(companies).where(matches(text, companies.name, companies.rcNumber)).limit(few)).map(
        (c): SearchHit => ({ type: 'company', id: c.id, title: c.name, detail: c.rcNumber }),
      ),
      ...(await q.select().from(terminals).where(matches(text, terminals.name)).limit(few)).map(
        (t): SearchHit => ({ type: 'terminal', id: t.id, title: t.name, detail: t.address }),
      ),
    ]);
    await look('tickets', async () => {
      const number = /^T-?(\d+)$/i.exec(text)?.[1];
      const rows = await q
        .select()
        .from(tickets)
        .where(number ? eq(tickets.number, Number(number) - 1000) : matches(text, tickets.subject))
        .orderBy(desc(tickets.createdAt))
        .limit(few);
      return rows.map((t) => ({ type: 'ticket', id: t.id, title: `T-${1000 + t.number}`, detail: t.subject }));
    });
    return found.slice(0, 20);
  }

  // ── Exports ──

  /** The same rows as the list on screen, with the same filters. */
  async export(actor: Actor, list: ExportList, query: ExportQuery): Promise<string> {
    const { area } = EXPORTS[list];
    if (!allows(actor.admin, area)) throw forbidden();
    const rows = await this.exportRows(list, { ...query, page: 1, pageSize: MOST_EXPORTED });
    const { page: _page, pageSize: _size, ...filters } = query;
    await audit(this.db.orm, actor, 'export', { type: list }, { filters, rows: rows.length });
    return toCsv(EXPORTS[list].columns, rows);
  }

  private async exportRows(list: ExportList, query: ExportQuery): Promise<Record<string, unknown>[]> {
    const flat = async <T extends object>(page: Promise<Page<T>>, more: (row: T) => Record<string, unknown> = () => ({})) =>
      (await page).items.map((row) => ({ ...row, ...more(row) }));
    switch (list) {
      case 'customers':
        return flat(this.customers(query));
      case 'drivers':
        return flat(this.drivers(query), (d) => ({ company: d.company?.name }));
      case 'bookings':
        return flat(this.operations.bookings(query), (b) => ({ passengerName: b.passenger.legalName, passengerPhone: b.passenger.phone, driverName: b.driver.legalName }));
      case 'trips':
        return flat(this.operations.trips(query), (t) => ({
          from: t.origin.name,
          to: t.destination.name,
          driverName: t.driver.legalName,
          plateNumber: t.vehicle.plateNumber,
        }));
      case 'payments':
        return flat(this.money.payments(query), (p) => ({ passengerName: p.passenger.legalName }));
      case 'settlements':
        return flat(this.money.settlements(query), (s) => ({ driverName: s.driver.legalName, bank: s.bankAccount?.bankName }));
      case 'ledger':
        return flat(this.money.ledger(query));
      case 'wallet-entries': {
        const rows = await this.db.orm
          .select({ entry: walletEntries, owner: users, reference: bookings.reference })
          .from(walletEntries)
          .innerJoin(wallets, eq(wallets.id, walletEntries.walletId))
          .innerJoin(users, eq(users.id, wallets.userId))
          .leftJoin(bookings, eq(bookings.id, walletEntries.bookingId))
          .where(and(between(walletEntries.createdAt, query), query.userId ? eq(wallets.userId, query.userId) : undefined))
          .orderBy(asc(walletEntries.number))
          .limit(MOST_EXPORTED);
        return rows.map(({ entry, owner, reference }) => ({
          ...entry,
          createdAt: iso(entry.createdAt),
          ownerName: owner.legalName,
          ownerPhone: owner.phone,
          bookingReference: reference,
        }));
      }
    }
  }
}

/** Columns in order. A name ending in Kobo is written in naira. */
const EXPORTS = {
  customers: {
    area: 'users',
    columns: ['legalName', 'phone', 'email', 'status', 'kycStatus', 'isDriver', 'bookings', 'spentKobo', 'walletKobo', 'lastBookingAt', 'createdAt'],
  },
  drivers: {
    area: 'users',
    columns: ['legalName', 'phone', 'status', 'driverStatus', 'company', 'rating', 'reviewCount', 'vehicles', 'completedTrips', 'cancelledTrips', 'earnedKobo', 'licenceExpiresOn', 'lastTripAt'],
  },
  bookings: {
    area: 'operations',
    columns: ['reference', 'status', 'route', 'departureAt', 'passengerName', 'passengerPhone', 'driverName', 'seats', 'farePerSeatKobo', 'feeKobo', 'totalKobo', 'fromWalletKobo', 'refundedKobo', 'createdAt'],
  },
  trips: {
    area: 'operations',
    columns: ['id', 'status', 'from', 'to', 'departureAt', 'driverName', 'plateNumber', 'seatsTotal', 'seatsAvailable', 'farePerSeatKobo', 'startedAt', 'completedAt', 'cancelReason'],
  },
  payments: {
    area: 'money',
    columns: ['reference', 'bookingReference', 'passengerName', 'gateway', 'amountKobo', 'refundedKobo', 'status', 'failureReason', 'paidAt', 'createdAt'],
  },
  settlements: {
    area: 'money',
    columns: ['bookingReference', 'driverName', 'bank', 'amountKobo', 'status', 'note', 'gatewayReference', 'failureReason', 'createdAt', 'paidAt'],
  },
  ledger: { area: 'money', columns: ['createdAt', 'type', 'amountKobo', 'bookingReference', 'reference'] },
  'wallet-entries': {
    area: 'money',
    columns: ['createdAt', 'ownerName', 'ownerPhone', 'type', 'bucket', 'amountKobo', 'balanceAfterKobo', 'bookingReference', 'note', 'expiresOn'],
  },
} as const satisfies Record<string, { area: AdminArea; columns: string[] }>;
type ExportList = keyof typeof EXPORTS;

export function toCsv(columns: readonly string[], rows: Record<string, unknown>[]): string {
  const cell = (value: unknown) => {
    if (typeof value === 'number') return String(value);
    let shown = value === null || value === undefined ? '' : String(value);
    // A spreadsheet would run a name like =HYPERLINK(…) as a formula.
    if (/^[=+\-@\t\r]/.test(shown)) shown = `'${shown}`;
    return /[",\n\r]/.test(shown) ? `"${shown.replaceAll('"', '""')}"` : shown;
  };
  const line = (values: unknown[]) => values.map(cell).join(',');
  const money = (column: string) => column.endsWith('Kobo');
  return [
    line(columns.map((c) => (money(c) ? `${c.slice(0, -4)} (NGN)` : c))),
    ...rows.map((r) => line(columns.map((c) => (money(c) && typeof r[c] === 'number' ? r[c] / 100 : r[c])))),
  ].join('\r\n');
}

const verificationStatus = z.enum(['not_submitted', 'pending', 'needs_update', 'approved', 'rejected', 'expired', 'suspended']).optional();
const customerQuery = listQuery.extend({ kycStatus: verificationStatus, sort: z.enum(['newest', 'spent', 'bookings', 'last_booking']).optional() });
const driverQuery = listQuery.extend({
  driverStatus: verificationStatus,
  companyId: uuid.optional(),
  sort: z.enum(['newest', 'trips', 'rating', 'earned']).optional(),
});
const exportQuery = listQuery.extend({
  kycStatus: verificationStatus,
  driverStatus: verificationStatus,
  companyId: uuid.optional(),
  userId: uuid.optional(),
  tripId: uuid.optional(),
  driverId: uuid.optional(),
  from: isoDate.optional(),
  to: isoDate.optional(),
});
const exportList = valid(z.enum(Object.keys(EXPORTS) as [ExportList, ...ExportList[]]));
const searchQuery = z.object({ q: text(100, 2) });
const note = z.object({ body: text(4000) });

@ForAdmin('users')
@Controller('admin')
export class DirectoryController {
  constructor(private readonly directory: DirectoryService) {}

  @Get('customers')
  customers(@Query(valid(customerQuery)) query: CustomerQuery) {
    return this.directory.customers(query);
  }

  @Get('drivers')
  drivers(@Query(valid(driverQuery)) query: DriverQuery) {
    return this.directory.drivers(query);
  }

  @Get('users/:id/notes')
  notes(@Param('id', uuidParam) id: string) {
    return this.directory.notes(id);
  }

  @Post('users/:id/notes')
  addNote(@CurrentAdmin() actor: Actor, @Param('id', uuidParam) id: string, @Body(valid(note)) body: { body: string }) {
    return this.directory.addNote(actor, id, body.body);
  }

  @ForAdmin('any')
  @Get('search')
  search(@CurrentAdmin() actor: Actor, @Query(valid(searchQuery)) query: { q: string }) {
    return this.directory.search(actor, query.q);
  }

  @ForAdmin('any')
  @Get('exports/:list')
  async export(@CurrentAdmin() actor: Actor, @Param('list', exportList) list: ExportList, @Query(valid(exportQuery)) query: ExportQuery, @Res() res: Response) {
    const csv = await this.directory.export(actor, list, query);
    // The mark at the start makes Excel read ₦ and accents correctly.
    res.attachment(`ride2geda-${list}.csv`).type('text/csv; charset=utf-8').send(`\uFEFF${csv}`);
  }
}
