import { Body, Controller, Get, HttpCode, Injectable, Param, Patch, Post, Query } from '@nestjs/common';
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import { z } from 'zod';
import type {
  AdminRefundRequest,
  Approval,
  Page,
  Promotion,
  PromotionRequest,
  UpdatePromotionRequest,
  Wallet,
  WalletChangeRequest,
  WalletsSummary,
} from '../../contract/interride-api.js';
import { type Actor, CurrentAdmin, ForAdmin, type UserRow } from '../common/auth.js';
import { ApiException, invalid, isDuplicate, notFound, wrongState } from '../common/errors.js';
import { naira } from '../common/notify.js';
import { iso, isoOrNull, lagosDate } from '../common/time.js';
import { isoDate, isoDateTime, limitOf, pageQuery, type Paging, reasonBody, shape, text, uuidParam, valid } from '../common/validation.js';
import { byKey, fetchIn } from '../common/views.js';
import { Db, type Tx } from '../db/db.js';
import { admins, approvals, promotions, users, wallets } from '../db/schema.js';
import { PaymentsService } from '../payments/payments.service.js';
import { promoCode } from '../wallets/wallets.controller.js';
import { type WalletRow, WalletsService } from '../wallets/wallets.service.js';
import { audit } from './audit.js';
import { listQuery, type ListQuery, matches, pagingOf, person } from './lists.js';

type ApprovalRow = typeof approvals.$inferSelect;
const total = sql<number>`count(*) over ()`.mapWith(Number);

const walletView = (w: WalletRow, owner: UserRow): Wallet => ({
  id: w.id,
  owner: person(owner),
  balanceKobo: w.balanceKobo,
  creditKobo: w.creditKobo,
  status: w.status,
  statusReason: w.statusReason,
  createdAt: iso(w.createdAt),
});

/** Things one admin asks for and a different one has to agree to. */
@Injectable()
export class ApprovalsService {
  constructor(
    private readonly db: Db,
    private readonly wallets: WalletsService,
    private readonly payments: PaymentsService,
  ) {}

  async views(rows: ApprovalRow[]): Promise<Approval[]> {
    const staff = byKey(
      await fetchIn(rows.flatMap((r) => [r.requestedById, r.decidedById ?? []].flat()), (ids) =>
        this.db.orm.select({ id: admins.id, name: admins.name }).from(admins).where(inArray(admins.id, ids)),
      ),
      'id',
    );
    return rows.map((r) => ({
      id: r.id,
      type: r.type,
      summary: r.summary,
      amountKobo: r.amountKobo,
      targetType: r.type === 'refund' ? 'payment' : 'wallet',
      targetId: r.targetId,
      reason: r.reason,
      status: r.status,
      requestedBy: staff.get(r.requestedById)!,
      decidedBy: (r.decidedById && staff.get(r.decidedById)) || null,
      decisionNote: r.decisionNote,
      createdAt: iso(r.createdAt),
      decidedAt: isoOrNull(r.decidedAt),
    }));
  }

  async request(
    actor: Actor,
    input: Pick<typeof approvals.$inferInsert, 'type' | 'summary' | 'amountKobo' | 'targetId' | 'reason'> & { request: object },
  ): Promise<Approval> {
    try {
      const row = await this.db.tx(async (tx) => {
        const [row] = await tx
          .insert(approvals)
          .values({ ...input, request: { ...input.request }, requestedById: actor.admin.id })
          .returning();
        await audit(tx, actor, `${input.type}.request`, { type: input.type === 'refund' ? 'payment' : 'wallet', id: input.targetId }, {
          approvalId: row!.id,
          amountKobo: input.amountKobo,
          reason: input.reason,
        });
        return row!;
      });
      return (await this.views([row]))[0]!;
    } catch (error) {
      if (isDuplicate(error)) throw wrongState('A refund of this payment is already waiting for approval');
      throw error;
    }
  }

  async waitingRefund(paymentId: string): Promise<Approval | null> {
    const rows = await this.db.orm
      .select()
      .from(approvals)
      .where(and(eq(approvals.type, 'refund'), eq(approvals.targetId, paymentId), eq(approvals.status, 'waiting')));
    return (await this.views(rows))[0] ?? null;
  }

  async list(query: ListQuery & { type?: Approval['type'] }): Promise<Page<Approval>> {
    const { limit, offset } = limitOf(query);
    const where = and(
      matches(query.q, approvals.summary, approvals.reason),
      query.status ? eq(sql`${approvals.status}`, query.status) : undefined,
      query.type && eq(approvals.type, query.type),
    );
    const rows = await this.db.orm
      .select()
      .from(approvals)
      .where(where)
      .orderBy(sql`${approvals.status} <> 'waiting'`, desc(approvals.createdAt))
      .limit(limit)
      .offset(offset);
    return { items: await this.views(rows), total: await this.db.orm.$count(approvals, where), ...pagingOf(query) };
  }

  /** Closes the request, inside the transaction that carries it out. */
  private async close(tx: Tx, actor: Actor, id: string, status: 'approved' | 'declined', note?: string): Promise<ApprovalRow> {
    const [row] = await tx.select().from(approvals).where(eq(approvals.id, id)).for('update');
    if (!row) throw notFound('Approval');
    if (row.status !== 'waiting') throw wrongState(`This was already ${row.status}`);
    if (status === 'approved' && row.requestedById === actor.admin.id) {
      throw new ApiException(403, 'OWN_REQUEST', 'Somebody else has to approve what you asked for');
    }
    const [closed] = await tx
      .update(approvals)
      .set({ status, decisionNote: note, decidedById: actor.admin.id, decidedAt: new Date() })
      .where(eq(approvals.id, id))
      .returning();
    await audit(tx, actor, status === 'approved' ? 'approval.approve' : 'approval.decline', { type: 'approval', id }, {
      type: row.type,
      amountKobo: row.amountKobo,
      targetId: row.targetId,
      note,
    });
    return closed!;
  }

  async decide(actor: Actor, id: string, approve: boolean, note?: string): Promise<Approval> {
    const [found] = await this.db.orm.select().from(approvals).where(eq(approvals.id, id));
    if (!found) throw notFound('Approval');
    if (!approve) await this.db.tx((tx) => this.close(tx, actor, id, 'declined', note));
    else if (found.type === 'refund') {
      await this.payments.refundByAdmin(found.targetId, found.request as unknown as AdminRefundRequest, async (tx) => {
        await this.close(tx, actor, id, 'approved', note);
      });
    } else {
      await this.db.tx(async (tx) => {
        await this.close(tx, actor, id, 'approved', note);
        await this.applyWalletChange(tx, found);
      });
    }
    const [row] = await this.db.orm.select().from(approvals).where(eq(approvals.id, id));
    return (await this.views([row!]))[0]!;
  }

  private async applyWalletChange(tx: Tx, approval: ApprovalRow) {
    const change = approval.request as unknown as WalletChangeRequest;
    const [owner] = await tx.select({ userId: wallets.userId }).from(wallets).where(eq(wallets.id, approval.targetId));
    const wallet = await this.wallets.lock(tx, owner!.userId);
    const { bucket, amountKobo, note, expiresOn } = change;
    if (amountKobo > 0) {
      await this.wallets.add(tx, wallet, { type: bucket === 'credit' ? 'goodwill_credit' : 'adjustment', bucket, amountKobo, note, expiresOn });
      await this.wallets.tell(tx, wallet.userId, bucket === 'credit' ? 'You have Ride2Geda credit' : 'Money added', `${naira(amountKobo)}: ${note}`);
    } else {
      await this.wallets.take(tx, wallet, { type: 'adjustment', bucket, amountKobo: -amountKobo, note });
      await this.wallets.tell(tx, wallet.userId, 'Your wallet changed', `${naira(-amountKobo)} was taken out: ${note}`);
    }
  }
}

@Injectable()
export class WalletDeskService {
  constructor(
    private readonly db: Db,
    private readonly wallets: WalletsService,
    private readonly approvals: ApprovalsService,
  ) {}

  async list(query: ListQuery): Promise<Page<Wallet>> {
    const { limit, offset } = limitOf(query);
    const rows = await this.db.orm
      .select({ wallet: wallets, owner: users, total })
      .from(wallets)
      .innerJoin(users, eq(users.id, wallets.userId))
      .where(
        and(
          matches(query.q, users.legalName, users.phone, users.email),
          query.status ? eq(sql`${wallets.status}`, query.status) : undefined,
        ),
      )
      .orderBy(desc(sql`${wallets.balanceKobo} + ${wallets.creditKobo}`), wallets.id)
      .limit(limit)
      .offset(offset);
    return { items: rows.map((r) => walletView(r.wallet, r.owner)), total: rows[0]?.total ?? 0, ...pagingOf(query) };
  }

  async summary(): Promise<WalletsSummary> {
    const [row] = await this.db.orm
      .select({
        wallets: sql<number>`count(*)`.mapWith(Number),
        frozen: sql<number>`count(*) filter (where ${wallets.status} = 'frozen')`.mapWith(Number),
        balanceKobo: sql<number>`coalesce(sum(${wallets.balanceKobo}), 0)`.mapWith(Number),
        creditKobo: sql<number>`coalesce(sum(${wallets.creditKobo}), 0)`.mapWith(Number),
      })
      .from(wallets);
    return row!;
  }

  async one(id: string): Promise<Wallet> {
    const [row] = await this.db.orm
      .select({ wallet: wallets, owner: users })
      .from(wallets)
      .innerJoin(users, eq(users.id, wallets.userId))
      .where(eq(wallets.id, id));
    if (!row) throw notFound('Wallet');
    return walletView(row.wallet, row.owner);
  }

  async ofUser(userId: string): Promise<Wallet> {
    const [owner] = await this.db.orm.select().from(users).where(eq(users.id, userId));
    if (!owner) throw notFound('User');
    return walletView(await this.db.tx((tx) => this.wallets.lock(tx, userId)), owner);
  }

  async entries(id: string, paging: Paging) {
    await this.one(id);
    return this.wallets.entries(id, paging);
  }

  async requestChange(actor: Actor, id: string, change: WalletChangeRequest): Promise<Approval> {
    const wallet = await this.one(id);
    const { amountKobo, bucket } = change;
    if (-amountKobo > (bucket === 'balance' ? wallet.balanceKobo : wallet.creditKobo)) {
      throw invalid('amountKobo', `This wallet does not hold that much ${bucket}`);
    }
    return this.approvals.request(actor, {
      type: 'wallet_change',
      summary: `${amountKobo > 0 ? 'Add' : 'Take'} ${naira(Math.abs(amountKobo))} ${bucket} ${amountKobo > 0 ? 'to' : 'from'} ${wallet.owner.legalName}`,
      amountKobo,
      targetId: id,
      reason: change.note,
      request: change,
    });
  }

  async setStatus(actor: Actor, id: string, status: 'active' | 'frozen', reason: string | null): Promise<Wallet> {
    await this.db.tx(async (tx) => {
      const rows = await tx.update(wallets).set({ status, statusReason: reason }).where(eq(wallets.id, id)).returning();
      if (!rows.length) throw notFound('Wallet');
      await audit(tx, actor, status === 'frozen' ? 'wallet.freeze' : 'wallet.unfreeze', { type: 'wallet', id }, { reason });
    });
    return this.one(id);
  }

  // ── Promotions ──

  private promotionView = ({ startsAt, endsAt, createdAt, ...p }: typeof promotions.$inferSelect): Promotion => ({
    ...p,
    startsAt: iso(startsAt),
    endsAt: iso(endsAt),
    createdAt: iso(createdAt),
  });

  async promotions(query: ListQuery): Promise<Page<Promotion>> {
    const where = and(
      matches(query.q, promotions.code, promotions.description),
      query.status ? eq(promotions.active, query.status === 'active') : undefined,
    );
    const { limit, offset } = limitOf(query);
    const rows = await this.db.orm.select().from(promotions).where(where).orderBy(desc(promotions.createdAt)).limit(limit).offset(offset);
    return { items: rows.map(this.promotionView), total: await this.db.orm.$count(promotions, where), ...pagingOf(query) };
  }

  async createPromotion(actor: Actor, input: PromotionRequest): Promise<Promotion> {
    try {
      return await this.db.tx(async (tx) => {
        const [row] = await tx
          .insert(promotions)
          .values({ ...input, startsAt: new Date(input.startsAt), endsAt: new Date(input.endsAt) })
          .returning();
        await audit(tx, actor, 'promotion.create', { type: 'promotion', id: row!.id }, { code: input.code, creditKobo: input.creditKobo });
        return this.promotionView(row!);
      });
    } catch (error) {
      if (isDuplicate(error)) throw invalid('code', 'This code already exists');
      throw error;
    }
  }

  async updatePromotion(actor: Actor, id: string, { endsAt, ...changes }: UpdatePromotionRequest): Promise<Promotion> {
    return this.db.tx(async (tx) => {
      const [row] = await tx
        .update(promotions)
        .set({ ...changes, ...(endsAt && { endsAt: new Date(endsAt) }) })
        .where(eq(promotions.id, id))
        .returning();
      if (!row) throw notFound('Promotion');
      if (row.endsAt <= row.startsAt) throw invalid('endsAt', 'Must be after the start');
      await audit(tx, actor, 'promotion.update', { type: 'promotion', id }, { ...changes, ...(endsAt && { endsAt }) });
      return this.promotionView(row);
    });
  }
}

const approvalsQuery = listQuery.extend({ type: z.enum(['wallet_change', 'refund']).optional() });
const change = shape<WalletChangeRequest>()(
  z
    .object({
      bucket: z.enum(['balance', 'credit']),
      amountKobo: z.number().int().min(-10_000_000_00).max(10_000_000_00).refine((v) => v !== 0, 'Say how much'),
      note: text(300, 3),
      expiresOn: isoDate.optional(),
    })
    .refine((v) => !v.expiresOn || (v.bucket === 'credit' && v.amountKobo > 0 && v.expiresOn >= lagosDate()), {
      path: ['expiresOn'],
      message: 'Only credit that is added can expire, from today on',
    }),
);
const promotion = shape<PromotionRequest>()(
  z
    .object({
      code: promoCode,
      description: text(300, 3),
      creditKobo: z.number().int().min(100).max(100_000_00),
      creditValidDays: z.number().int().min(1).max(730),
      startsAt: isoDateTime,
      endsAt: isoDateTime,
      usageLimit: z.number().int().min(1).nullable(),
      newCustomersOnly: z.boolean(),
    })
    .refine((v) => new Date(v.endsAt) > new Date(v.startsAt), { path: ['endsAt'], message: 'Must be after the start' }),
);
const updatePromotion = shape<UpdatePromotionRequest>()(
  z
    .object({ description: text(300, 3), endsAt: isoDateTime, usageLimit: z.number().int().min(1).nullable(), active: z.boolean() })
    .partial()
    .refine((v) => Object.keys(v).length > 0, 'Send at least one change'),
);
const optionalNote = z.object({ note: text(500).optional() });
const requiredNote = z.object({ note: text(500, 3) });

@ForAdmin('money')
@Controller('admin')
export class WalletDeskController {
  constructor(
    private readonly desk: WalletDeskService,
    private readonly approvalsService: ApprovalsService,
  ) {}

  @Get('wallets')
  list(@Query(valid(listQuery)) query: ListQuery) {
    return this.desk.list(query);
  }

  @Get('wallets/summary')
  summary() {
    return this.desk.summary();
  }

  @Get('wallets/:id')
  one(@Param('id', uuidParam) id: string) {
    return this.desk.one(id);
  }

  @Get('users/:id/wallet')
  ofUser(@Param('id', uuidParam) id: string) {
    return this.desk.ofUser(id);
  }

  @Get('wallets/:id/entries')
  entries(@Param('id', uuidParam) id: string, @Query(valid(pageQuery)) paging: Paging) {
    return this.desk.entries(id, paging);
  }

  @ForAdmin('wallet_requests')
  @Post('wallets/:id/changes')
  requestChange(@CurrentAdmin() actor: Actor, @Param('id', uuidParam) id: string, @Body(valid(change)) body: WalletChangeRequest) {
    return this.desk.requestChange(actor, id, body);
  }

  @Post('wallets/:id/freeze')
  @HttpCode(200)
  freeze(@CurrentAdmin() actor: Actor, @Param('id', uuidParam) id: string, @Body(valid(reasonBody)) body: { reason: string }) {
    return this.desk.setStatus(actor, id, 'frozen', body.reason);
  }

  @Post('wallets/:id/unfreeze')
  @HttpCode(200)
  unfreeze(@CurrentAdmin() actor: Actor, @Param('id', uuidParam) id: string) {
    return this.desk.setStatus(actor, id, 'active', null);
  }

  @Get('approvals')
  approvals(@Query(valid(approvalsQuery)) query: ListQuery & { type?: Approval['type'] }) {
    return this.approvalsService.list(query);
  }

  @Post('approvals/:id/approve')
  @HttpCode(200)
  approve(@CurrentAdmin() actor: Actor, @Param('id', uuidParam) id: string, @Body(valid(optionalNote)) body: { note?: string }) {
    return this.approvalsService.decide(actor, id, true, body.note);
  }

  @Post('approvals/:id/decline')
  @HttpCode(200)
  decline(@CurrentAdmin() actor: Actor, @Param('id', uuidParam) id: string, @Body(valid(requiredNote)) body: { note: string }) {
    return this.approvalsService.decide(actor, id, false, body.note);
  }

  @Get('promotions')
  promotions(@Query(valid(listQuery)) query: ListQuery) {
    return this.desk.promotions(query);
  }

  @Post('promotions')
  createPromotion(@CurrentAdmin() actor: Actor, @Body(valid(promotion)) body: PromotionRequest) {
    return this.desk.createPromotion(actor, body);
  }

  @Patch('promotions/:id')
  updatePromotion(@CurrentAdmin() actor: Actor, @Param('id', uuidParam) id: string, @Body(valid(updatePromotion)) body: UpdatePromotionRequest) {
    return this.desk.updatePromotion(actor, id, body);
  }
}
