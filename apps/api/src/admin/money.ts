import { Body, Controller, Get, HttpCode, Injectable, Param, Patch, Post, Query } from '@nestjs/common';
import { and, asc, desc, eq, gte, isNotNull, lt, ne, sql } from 'drizzle-orm';
import { z } from 'zod';
import type {
  AdminPayment,
  AdminPaymentDetail,
  AdminRefundRequest,
  AdminSettlement,
  Chargeback,
  LedgerEntry,
  Page,
  PaymentsSummary,
  Reconciliation,
  Refund,
  ReleaseManyRequest,
  ReleaseManyResponse,
  ResolveRefundRequest,
  UpdateChargebackRequest,
} from '../../contract/interride-api.js';
import { Lifecycle, type PaymentRow } from '../bookings/lifecycle.js';
import { type Actor, CurrentAdmin, ForAdmin, type UserRow } from '../common/auth.js';
import { ApiException, invalid, notFound, wrongState } from '../common/errors.js';
import { naira } from '../common/notify.js';
import { SettingsService } from '../common/settings.js';
import { DAY, iso, isoOrNull, lagosRange } from '../common/time.js';
import { isoDate, limitOf, reasonBody, shape, text, uuid, uuidParam, valid } from '../common/validation.js';
import { Db } from '../db/db.js';
import { bankAccounts, bookings, chargebacks, ledgerEntries, payments, refunds, settlements, users } from '../db/schema.js';
import { paymentView, PaymentsService, type RefundRow } from '../payments/payments.service.js';
import { bankAccountView, PayoutsService, settlementView } from '../payments/payouts.service.js';
import { audit } from './audit.js';
import { between, listQuery, type ListQuery, matches, pagingOf, person } from './lists.js';
import { ApprovalsService } from './wallets.js';

export const refundView = (r: RefundRow): Refund => ({
  id: r.id,
  paymentId: r.paymentId,
  amountKobo: r.amountKobo,
  to: r.destination,
  status: r.status,
  reason: r.reason,
  createdAt: iso(r.createdAt),
  processedAt: isoOrNull(r.processedAt),
});

/** At most a year. */
export function checkedRange(from: string, to: string) {
  if (from > to) throw invalid('to', 'Must not be before "from"');
  const range = lagosRange(from, to);
  if (range.end.getTime() - range.start.getTime() > 366 * DAY) throw invalid('to', 'Choose at most a year');
  return range;
}

type LedgerQuery = ListQuery & { bookingId?: string; from?: string; to?: string };
const total = sql<number>`count(*) over ()`.mapWith(Number);
const sum = (value: unknown) => sql<number>`coalesce(sum(${value}), 0)`.mapWith(Number);

@Injectable()
export class MoneyService {
  constructor(
    private readonly db: Db,
    private readonly paymentsService: PaymentsService,
    private readonly payouts: PayoutsService,
    private readonly lifecycle: Lifecycle,
    private readonly settings: SettingsService,
    private readonly approvals: ApprovalsService,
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
    return { ...this.paymentRow(row), refunds: returned.map(refundView), waitingApproval: await this.approvals.waitingRefund(id) };
  }

  async refund(actor: Actor, id: string, request: AdminRefundRequest): Promise<AdminPaymentDetail> {
    const payment = await this.payment(id);
    const [booking] = await this.db.orm.select().from(bookings).where(eq(bookings.id, payment.bookingId));
    const amountKobo = request.amountKobo ?? (await this.db.tx((tx) => this.lifecycle.refundableTotal(tx, booking!)));
    if (amountKobo > (await this.settings.get()).refundApprovalAboveKobo) {
      await this.approvals.request(actor, {
        type: 'refund',
        summary: `Refund ${naira(amountKobo)} of ${payment.bookingReference} to ${payment.passenger.legalName}`,
        amountKobo,
        targetId: id,
        reason: request.reason,
        // The amount that was asked for, even if more could be refunded by the time it is approved.
        request: { ...request, amountKobo },
      });
    } else {
      await this.paymentsService.refundByAdmin(id, request, (tx) =>
        audit(tx, actor, 'payment.refund', { type: 'payment', id }, { ...request, amountKobo: request.amountKobo ?? 'all' }),
      );
    }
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

  async releaseMany(actor: Actor, ids: string[]): Promise<ReleaseManyResponse> {
    const results: ReleaseManyResponse['results'] = [];
    for (const id of new Set(ids)) {
      try {
        results.push({ id, settlement: await this.changeSettlement(actor, id, 'release'), error: null });
      } catch (error) {
        if (!(error instanceof ApiException)) throw error;
        results.push({ id, settlement: null, error: (error.getResponse() as { error: { message: string } }).error.message });
      }
    }
    return { results };
  }

  private selectChargebacks() {
    return this.db.orm
      .select({ c: chargebacks, reference: bookings.reference, passenger: users, total })
      .from(chargebacks)
      .innerJoin(bookings, eq(bookings.id, chargebacks.bookingId))
      .innerJoin(users, eq(users.id, bookings.passengerId));
  }

  private chargebackRow = (r: { c: typeof chargebacks.$inferSelect; reference: string; passenger: UserRow }): Chargeback => ({
    id: r.c.id,
    paymentId: r.c.paymentId,
    bookingId: r.c.bookingId,
    bookingReference: r.reference,
    passenger: person(r.passenger),
    amountKobo: r.c.amountKobo,
    reason: r.c.reason,
    status: r.c.status,
    respondBy: isoOrNull(r.c.respondBy),
    note: r.c.note,
    createdAt: iso(r.c.createdAt),
  });

  async chargebacks(query: ListQuery): Promise<Page<Chargeback>> {
    const { limit, offset } = limitOf(query);
    const rows = await this.selectChargebacks()
      .where(
        and(
          matches(query.q, bookings.reference, users.legalName, users.phone),
          query.status ? eq(sql`${chargebacks.status}`, query.status) : undefined,
        ),
      )
      .orderBy(sql`${chargebacks.status} in ('won', 'lost')`, asc(chargebacks.respondBy), desc(chargebacks.createdAt))
      .limit(limit)
      .offset(offset);
    return { items: rows.map(this.chargebackRow), total: rows[0]?.total ?? 0, ...pagingOf(query) };
  }

  async updateChargeback(actor: Actor, id: string, request: UpdateChargebackRequest): Promise<Chargeback> {
    await this.paymentsService.settleChargeback(id, request, (tx) =>
      audit(tx, actor, 'chargeback.update', { type: 'chargeback', id }, { ...request }),
    );
    const [row] = await this.selectChargebacks().where(eq(chargebacks.id, id));
    return this.chargebackRow(row!);
  }

  async summary({ from, to }: { from: string; to: string }): Promise<PaymentsSummary> {
    const { start, end } = checkedRange(from, to);
    const q = this.db.orm;
    const range = [start.toISOString(), end.toISOString()] as const;
    const card = and(ne(payments.gateway, 'wallet'), gte(payments.createdAt, start), lt(payments.createdAt, end));
    const paid = and(card, isNotNull(payments.paidAt));
    const attempts = await q.$count(payments, card);
    const successful = await q.$count(payments, paid);
    const failed = await q.$count(payments, and(card, eq(payments.status, 'failed')));
    const failureReasons = await q
      .select({ reason: sql<string>`coalesce(${payments.failureReason}, 'Unknown')`, count: sql<number>`count(*)`.mapWith(Number) })
      .from(payments)
      .where(and(card, eq(payments.status, 'failed')))
      .groupBy(sql`1`)
      .orderBy(sql`2 desc`)
      .limit(10);
    const { rows: days } = await q.execute<Record<'date' | 'payment' | 'refund' | 'payout' | 'top_up', string>>(sql`
      select to_char(d, 'YYYY-MM-DD') as date,
        coalesce(sum(l.amount_kobo) filter (where l.type = 'payment'), 0) as payment,
        coalesce(-sum(l.amount_kobo) filter (where l.type = 'refund'), 0) as refund,
        coalesce(-sum(l.amount_kobo) filter (where l.type = 'payout'), 0) as payout,
        coalesce(sum(l.amount_kobo) filter (where l.type = 'top_up'), 0) as top_up
      from generate_series(${from}::timestamp, ${to}::timestamp, interval '1 day') d
      left join ledger_entries l on l.created_at >= ${range[0]} and l.created_at < ${range[1]}
        and (l.created_at at time zone 'Africa/Lagos')::date = d::date
      group by d order by d`);
    const all = (key: 'payment' | 'refund' | 'payout' | 'top_up') => days.reduce((sum, d) => sum + Number(d[key]), 0);
    const { rows: [rest] } = await q.execute<Record<'balance' | 'credit' | 'fees', string>>(sql`
      select
        coalesce(-sum(amount_kobo) filter (where bucket = 'balance'), 0) as balance,
        coalesce(-sum(amount_kobo) filter (where bucket = 'credit'), 0) as credit,
        (select coalesce(sum(fee_kobo), 0) from bookings where confirmed_at >= ${range[0]} and confirmed_at < ${range[1]})
          - (select coalesce(sum(r.fee_kobo), 0) from refunds r join payments p on p.id = r.payment_id
             where p.counts_for_booking and r.status = 'processed' and r.processed_at >= ${range[0]} and r.processed_at < ${range[1]}) as fees
      from wallet_entries e
      where created_at >= ${range[0]} and created_at < ${range[1]} and (type in ('booking_payment', 'booking_released')
        or (type = 'refund' and exists (select 1 from refunds r where r.booking_id = e.booking_id and r.source = 'wallet')))`);
    return {
      from,
      to,
      attempts,
      successful,
      failed,
      successPercent: successful + failed ? Math.round((successful / (successful + failed)) * 1000) / 10 : null,
      collectedKobo: all('payment'),
      refundedKobo: all('refund'),
      paidOutKobo: all('payout'),
      topUpsKobo: all('top_up'),
      walletBalanceSpentKobo: Number(rest!.balance),
      walletCreditSpentKobo: Number(rest!.credit),
      feesKobo: Number(rest!.fees),
      byDay: days.map((d) => ({
        date: d.date,
        collectedKobo: Number(d.payment),
        refundedKobo: Number(d.refund),
        paidOutKobo: Number(d.payout),
      })),
      failureReasons,
    };
  }

  async ledger(query: LedgerQuery): Promise<Page<LedgerEntry>> {
    const { limit, offset } = limitOf(query);
    const rows = await this.db.orm
      .select({ entry: ledgerEntries, reference: bookings.reference, total })
      .from(ledgerEntries)
      .leftJoin(bookings, eq(bookings.id, ledgerEntries.bookingId))
      .where(
        and(
          matches(query.q, ledgerEntries.reference, bookings.reference),
          query.bookingId ? eq(ledgerEntries.bookingId, query.bookingId) : undefined,
          query.status ? eq(sql`${ledgerEntries.type}`, query.status) : undefined,
          between(ledgerEntries.createdAt, query),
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
    const { start, end } = checkedRange(from, to);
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
          coalesce((select sum(p.amount_kobo) from payments p where p.booking_id = b.id and p.paid_at is not null and p.gateway <> 'wallet'), 0)
            - coalesce((select sum(r.amount_kobo) from refunds r where r.booking_id = b.id and r.status = 'processed' and r.destination = 'original'), 0)
            - coalesce((select sum(c.amount_kobo) from chargebacks c where c.booking_id = b.id and c.status = 'lost'), 0)
            - coalesce((select sum(s.amount_kobo) from settlements s where s.booking_id = b.id and s.status = 'paid'), 0) as expected
        from bookings b
        where b.id in (select booking_id from ledger_entries where created_at >= ${start.toISOString()} and created_at < ${end.toISOString()})
      ) compared
      where ledger <> expected
      order by reference
      limit 100`);
    const { rows: [held] } = await this.db.orm.execute<{ balance: string; credit: string }>(
      sql`select coalesce(sum(balance_kobo), 0) as balance, coalesce(sum(credit_kobo), 0) as credit from wallets`,
    );
    const { rows: wrong } = await this.db.orm.execute<{ id: string; entries: string; wallet: string }>(sql`
      select w.id, coalesce(sum(e.amount_kobo), 0) as entries, w.balance_kobo + w.credit_kobo as wallet
      from wallets w left join wallet_entries e on e.wallet_id = w.id
      group by w.id
      having coalesce(sum(e.amount_kobo) filter (where e.bucket = 'balance'), 0) <> w.balance_kobo
        or coalesce(sum(e.amount_kobo) filter (where e.bucket = 'credit'), 0) <> w.credit_kobo
        or coalesce(sum(e.remaining_kobo), 0) <> w.credit_kobo
      limit 100`);
    return {
      from,
      to,
      paymentsKobo: of('payment'),
      refundsKobo: -of('refund'),
      payoutsKobo: -of('payout'),
      topUpsKobo: of('top_up'),
      chargebacksKobo: -of('chargeback'),
      balanceKobo: sums.reduce((sum, s) => sum + s.total, 0),
      walletBalanceKobo: Number(held!.balance),
      walletCreditKobo: Number(held!.credit),
      walletDifferences: wrong.map((w) => ({ walletId: w.id, entriesKobo: Number(w.entries), walletKobo: Number(w.wallet) })),
      differences: rows.map((r) => ({
        bookingId: r.id,
        bookingReference: r.reference,
        ledgerKobo: Number(r.ledger),
        expectedKobo: Number(r.expected),
      })),
    };
  }
}

const refundBody = shape<AdminRefundRequest>()(
  z.object({ amountKobo: z.number().int().positive().optional(), reason: text(500, 3), to: z.enum(['original', 'wallet']).optional() }),
);
const chargebackBody = shape<UpdateChargebackRequest>()(
  z.object({ status: z.enum(['submitted', 'won', 'lost']), note: text(1000, 3).optional() }),
);
const releaseMany = shape<ReleaseManyRequest>()(z.object({ ids: z.array(uuid).min(1).max(50) }));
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

  @Get('payments/summary')
  summary(@Query(valid(period)) query: { from: string; to: string }) {
    return this.money.summary(query);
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

  @Post('settlements/release-many')
  @HttpCode(200)
  releaseMany(@CurrentAdmin() actor: Actor, @Body(valid(releaseMany)) body: ReleaseManyRequest) {
    return this.money.releaseMany(actor, body.ids);
  }

  @Get('chargebacks')
  chargebacks(@Query(valid(listQuery)) query: ListQuery) {
    return this.money.chargebacks(query);
  }

  @Patch('chargebacks/:id')
  updateChargeback(@CurrentAdmin() actor: Actor, @Param('id', uuidParam) id: string, @Body(valid(chargebackBody)) body: UpdateChargebackRequest) {
    return this.money.updateChargeback(actor, id, body);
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
