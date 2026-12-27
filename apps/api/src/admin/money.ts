import { Body, Controller, Get, HttpCode, Injectable, Param, Post, Query } from '@nestjs/common';
import { and, asc, desc, eq, gte, lt, sql } from 'drizzle-orm';
import { z } from 'zod';
import type {
  AdminPayment,
  AdminPaymentDetail,
  AdminRefundRequest,
  AdminSettlement,
  LedgerEntry,
  Page,
  Reconciliation,
  Refund,
  ResolveRefundRequest,
} from '../../contract/interride-api.js';
import type { PaymentRow } from '../bookings/lifecycle.js';
import { type Actor, CurrentAdmin, ForAdmin, type UserRow } from '../common/auth.js';
import { invalid, notFound, wrongState } from '../common/errors.js';
import { DAY, iso, isoOrNull, lagosRange, lagosTime } from '../common/time.js';
import { isoDate, limitOf, reasonBody, shape, text, uuid, uuidParam, valid } from '../common/validation.js';
import { Db } from '../db/db.js';
import { bankAccounts, bookings, ledgerEntries, payments, refunds, settlements, users } from '../db/schema.js';
import { paymentView, PaymentsService, type RefundRow } from '../payments/payments.service.js';
import { bankAccountView, PayoutsService, settlementView } from '../payments/payouts.service.js';
import { audit } from './audit.js';
import { listQuery, type ListQuery, matches, pagingOf, person } from './lists.js';

export const refundView = (r: RefundRow): Refund => ({
  id: r.id,
  paymentId: r.paymentId,
  amountKobo: r.amountKobo,
  status: r.status,
  reason: r.reason,
  createdAt: iso(r.createdAt),
  processedAt: isoOrNull(r.processedAt),
});

type LedgerQuery = ListQuery & { bookingId?: string; from?: string; to?: string };
const total = sql<number>`count(*) over ()`.mapWith(Number);
const sum = (value: unknown) => sql<number>`coalesce(sum(${value}), 0)`.mapWith(Number);

@Injectable()
export class MoneyService {
  constructor(
    private readonly db: Db,
    private readonly paymentsService: PaymentsService,
    private readonly payouts: PayoutsService,
  ) {}

  private paymentRow = (r: { payment: PaymentRow; reference: string; passenger: UserRow }): AdminPayment => ({
    ...paymentView(r.payment),
    bookingReference: r.reference,
    passenger: person(r.passenger),
  });

  private selectPayments() {
    return this.db.orm
      .select({ payment: payments, reference: bookings.reference, passenger: users, total })
      .from(payments)
      .innerJoin(bookings, eq(bookings.id, payments.bookingId))
      .innerJoin(users, eq(users.id, bookings.passengerId));
  }

  async payments(query: ListQuery): Promise<Page<AdminPayment>> {
    const { limit, offset } = limitOf(query);
    const rows = await this.selectPayments()
      .where(
        and(
          matches(query.q, payments.reference, bookings.reference, users.legalName, users.phone),
          query.status ? eq(sql`${payments.status}`, query.status) : undefined,
        ),
      )
      .orderBy(desc(payments.createdAt), payments.id)
      .limit(limit)
      .offset(offset);
    return { items: rows.map(this.paymentRow), total: rows[0]?.total ?? 0, ...pagingOf(query) };
  }

  async payment(id: string): Promise<AdminPaymentDetail> {
    const [row] = await this.selectPayments().where(eq(payments.id, id));
    if (!row) throw notFound('Payment');
    const returned = await this.db.orm.select().from(refunds).where(eq(refunds.paymentId, id)).orderBy(asc(refunds.createdAt));
    return { ...this.paymentRow(row), refunds: returned.map(refundView) };
  }

  async refund(actor: Actor, id: string, { amountKobo, reason }: AdminRefundRequest): Promise<AdminPaymentDetail> {
    await this.paymentsService.refundByAdmin(id, amountKobo, reason);
    await audit(this.db.orm, actor, 'payment.refund', { type: 'payment', id }, { amountKobo: amountKobo ?? 'all', reason });
    return this.payment(id);
  }

  async refunds(query: ListQuery): Promise<Page<Refund>> {
    const q = this.db.orm;
    const { limit, offset } = limitOf(query);
    const rows = await q
      .select({ refund: refunds, total })
      .from(refunds)
      .innerJoin(bookings, eq(bookings.id, refunds.bookingId))
      .where(
        and(
          matches(query.q, refunds.reference, bookings.reference, refunds.reason),
          query.status ? eq(sql`${refunds.status}`, query.status) : undefined,
        ),
      )
      .orderBy(desc(refunds.createdAt), refunds.id)
      .limit(limit)
      .offset(offset);
    return { items: rows.map((r) => refundView(r.refund)), total: rows[0]?.total ?? 0, ...pagingOf(query) };
  }

  async resolveRefund(actor: Actor, id: string, { outcome }: ResolveRefundRequest): Promise<Refund> {
    const q = this.db.orm;
    const [refund] = await q.select().from(refunds).where(eq(refunds.id, id));
    if (!refund) throw notFound('Refund');
    if (!['needs_review', 'failed'].includes(refund.status)) throw wrongState('This refund does not need a decision');
    await this.paymentsService.resolveRefund(id, outcome);
    await audit(q, actor, 'refund.resolve', { type: 'refund', id }, { outcome });
    const [after] = await q.select().from(refunds).where(eq(refunds.id, id));
    return refundView(after!);
  }

  private selectSettlements() {
    return this.db.orm
      .select({ s: settlements, reference: bookings.reference, driver: users, account: bankAccounts, total })
      .from(settlements)
      .innerJoin(bookings, eq(bookings.id, settlements.bookingId))
      .innerJoin(users, eq(users.id, settlements.driverId))
      .leftJoin(bankAccounts, eq(bankAccounts.userId, settlements.driverId));
  }

  private settlementRow = (r: {
    s: typeof settlements.$inferSelect;
    reference: string;
    driver: UserRow;
    account: typeof bankAccounts.$inferSelect | null;
  }): AdminSettlement => ({
    ...settlementView(r.s, r.reference),
    driver: person(r.driver),
    bankAccount: r.account ? bankAccountView(r.account) : null,
    gatewayReference: r.s.gatewayReference,
    failureReason: r.s.failureReason,
  });

  async settlements(query: ListQuery & { driverId?: string }): Promise<Page<AdminSettlement>> {
    const { limit, offset } = limitOf(query);
    const rows = await this.selectSettlements()
      .where(
        and(
          matches(query.q, bookings.reference, users.legalName, users.phone),
          query.status ? eq(sql`${settlements.status}`, query.status) : undefined,
          query.driverId ? eq(settlements.driverId, query.driverId) : undefined,
        ),
      )
      .orderBy(desc(settlements.createdAt), settlements.id)
      .limit(limit)
      .offset(offset);
    return { items: rows.map(this.settlementRow), total: rows[0]?.total ?? 0, ...pagingOf(query) };
  }

  /** Runs the change, then writes the audit line and returns the result. */
  async changeSettlement(actor: Actor, id: string, action: 'release' | 'hold' | 'unhold', reason?: string): Promise<AdminSettlement> {
    // Written first for a release: money may move even if this server stops half way.
    if (action === 'release') await audit(this.db.orm, actor, 'settlement.release', { type: 'settlement', id });
    if (action === 'release') await this.payouts.release(id);
    else if (action === 'hold') await this.payouts.hold(id, reason!);
    else await this.payouts.unhold(id);
    if (action !== 'release') await audit(this.db.orm, actor, `settlement.${action}`, { type: 'settlement', id }, { reason });
    const [row] = await this.selectSettlements().where(eq(settlements.id, id));
    return this.settlementRow(row!);
  }

  async ledger(query: LedgerQuery): Promise<Page<LedgerEntry>> {
    const { limit, offset } = limitOf(query);
    const rows = await this.db.orm
      .select({ entry: ledgerEntries, reference: bookings.reference, total })
      .from(ledgerEntries)
      .innerJoin(bookings, eq(bookings.id, ledgerEntries.bookingId))
      .where(
        and(
          matches(query.q, ledgerEntries.reference, bookings.reference),
          query.bookingId ? eq(ledgerEntries.bookingId, query.bookingId) : undefined,
          query.from ? gte(ledgerEntries.createdAt, lagosTime(query.from)) : undefined,
          query.to ? lt(ledgerEntries.createdAt, new Date(lagosTime(query.to).getTime() + DAY)) : undefined,
        ),
      )
      .orderBy(desc(ledgerEntries.createdAt), ledgerEntries.id)
      .limit(limit)
      .offset(offset);
    return {
      items: rows.map(({ entry, reference }) => ({
        id: entry.id,
        type: entry.type,
        amountKobo: entry.amountKobo,
        bookingId: entry.bookingId,
        bookingReference: reference,
        reference: entry.reference,
        createdAt: iso(entry.createdAt),
      })),
      total: rows[0]?.total ?? 0,
      ...pagingOf(query),
    };
  }

  async reconciliation({ from, to }: { from: string; to: string }): Promise<Reconciliation> {
    if (from > to) throw invalid('to', 'Must not be before "from"');
    const { start, end } = lagosRange(from, to);
    const within = and(gte(ledgerEntries.createdAt, start), lt(ledgerEntries.createdAt, end));
    const sums = await this.db.orm
      .select({ type: ledgerEntries.type, total: sum(ledgerEntries.amountKobo) })
      .from(ledgerEntries)
      .where(within)
      .groupBy(ledgerEntries.type);
    const of = (type: LedgerEntry['type']) => sums.find((s) => s.type === type)?.total ?? 0;
    // For each booking with money moved in the period: the ledger against the records it describes.
    const { rows } = await this.db.orm.execute<{ id: string; reference: string; ledger: string; expected: string }>(sql`
      select * from (
        select b.id, b.reference,
          (select sum(l.amount_kobo) from ledger_entries l where l.booking_id = b.id) as ledger,
          coalesce((select sum(p.amount_kobo) from payments p where p.booking_id = b.id and p.paid_at is not null), 0)
            - coalesce((select sum(r.amount_kobo) from refunds r where r.booking_id = b.id and r.status = 'processed'), 0)
            - coalesce((select sum(s.amount_kobo) from settlements s where s.booking_id = b.id and s.status = 'paid'), 0) as expected
        from bookings b
        where b.id in (select booking_id from ledger_entries where created_at >= ${start.toISOString()} and created_at < ${end.toISOString()})
      ) compared
      where ledger <> expected
      order by reference
      limit 100`);
    return {
      from,
      to,
      paymentsKobo: of('payment'),
      refundsKobo: -of('refund'),
      payoutsKobo: -of('payout'),
      balanceKobo: of('payment') + of('refund') + of('payout'),
      differences: rows.map((r) => ({
        bookingId: r.id,
        bookingReference: r.reference,
        ledgerKobo: Number(r.ledger),
        expectedKobo: Number(r.expected),
      })),
    };
  }
}

const refundBody = shape<AdminRefundRequest>()(z.object({ amountKobo: z.number().int().positive().optional(), reason: text(500, 3) }));
const resolveRefund = shape<ResolveRefundRequest>()(z.object({ outcome: z.enum(['refunded', 'retry']) }));
const settlementQuery = listQuery.extend({ driverId: uuid.optional() });
const ledgerQuery = listQuery.extend({ bookingId: uuid.optional(), from: isoDate.optional(), to: isoDate.optional() });
export const period = z.object({ from: isoDate, to: isoDate });

@ForAdmin('money')
@Controller('admin')
export class MoneyController {
  constructor(private readonly money: MoneyService) {}

  @Get('payments')
  payments(@Query(valid(listQuery)) query: ListQuery) {
    return this.money.payments(query);
  }

  @Get('payments/:id')
  payment(@Param('id', uuidParam) id: string) {
    return this.money.payment(id);
  }

  @Post('payments/:id/refund')
  @HttpCode(200)
  refund(@CurrentAdmin() actor: Actor, @Param('id', uuidParam) id: string, @Body(valid(refundBody)) body: AdminRefundRequest) {
    return this.money.refund(actor, id, body);
  }

  @Get('refunds')
  refunds(@Query(valid(listQuery)) query: ListQuery) {
    return this.money.refunds(query);
  }

  @Post('refunds/:id/resolve')
  @HttpCode(200)
  resolveRefund(@CurrentAdmin() actor: Actor, @Param('id', uuidParam) id: string, @Body(valid(resolveRefund)) body: ResolveRefundRequest) {
    return this.money.resolveRefund(actor, id, body);
  }

  @Get('settlements')
  settlements(@Query(valid(settlementQuery)) query: ListQuery & { driverId?: string }) {
    return this.money.settlements(query);
  }

  @Post('settlements/:id/release')
  @HttpCode(200)
  release(@CurrentAdmin() actor: Actor, @Param('id', uuidParam) id: string) {
    return this.money.changeSettlement(actor, id, 'release');
  }

  @Post('settlements/:id/hold')
  @HttpCode(200)
  hold(@CurrentAdmin() actor: Actor, @Param('id', uuidParam) id: string, @Body(valid(reasonBody)) body: { reason: string }) {
    return this.money.changeSettlement(actor, id, 'hold', body.reason);
  }

  @Post('settlements/:id/unhold')
  @HttpCode(200)
  unhold(@CurrentAdmin() actor: Actor, @Param('id', uuidParam) id: string) {
    return this.money.changeSettlement(actor, id, 'unhold');
  }

  @Get('ledger')
  ledger(@Query(valid(ledgerQuery)) query: LedgerQuery) {
    return this.money.ledger(query);
  }

  @Get('reconciliation')
  reconciliation(@Query(valid(period)) query: { from: string; to: string }) {
    return this.money.reconciliation(query);
  }
}
