import { Body, Controller, Get, HttpCode, Injectable, Param, Post, Query } from '@nestjs/common';
import { aliasedTable, and, desc, eq, inArray, isNotNull, isNull, lte, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { AdminReview, Announcement, AnnouncementRequest, Page, RiskFlag, RiskKind } from '../../contract/interride-api.js';
import { type Actor, CurrentAdmin, ForAdmin } from '../common/auth.js';
import { notFound, wrongState } from '../common/errors.js';
import { notificationView } from '../common/notify.js';
import { iso } from '../common/time.js';
import { limitOf, pageQuery, type Paging, reasonBody, shape, text, uuid, uuidParam, valid } from '../common/validation.js';
import { byKey, fetchIn } from '../common/views.js';
import { Db } from '../db/db.js';
import { admins, announcements, driverProfiles, notifications, reviews, riskFlags, users } from '../db/schema.js';
import { Realtime } from '../realtime/realtime.js';
import { audit } from './audit.js';
import { listQuery, type ListQuery, matches, pagingOf, person } from './lists.js';

type ReviewQuery = ListQuery & { userId?: string; maxRating?: number };
type FlagQuery = ListQuery & { kind?: RiskKind; userId?: string };

const total = sql<number>`count(*) over ()`.mapWith(Number);
const reviewers = aliasedTable(users, 'reviewers');
const reviewees = aliasedTable(users, 'reviewees');

@Injectable()
export class CommunityService {
  constructor(
    private readonly db: Db,
    private readonly realtime: Realtime,
  ) {}

  // ── Reviews ──

  private selectReviews() {
    return this.db.orm
      .select({ review: reviews, reviewer: reviewers, reviewee: reviewees, total })
      .from(reviews)
      .innerJoin(reviewers, eq(reviewers.id, reviews.reviewerId))
      .innerJoin(reviewees, eq(reviewees.id, reviews.revieweeId));
  }

  private reviewRow = (r: { review: typeof reviews.$inferSelect; reviewer: typeof users.$inferSelect; reviewee: typeof users.$inferSelect }): AdminReview => ({
    id: r.review.id,
    bookingId: r.review.bookingId,
    reviewer: person(r.reviewer),
    reviewee: person(r.reviewee),
    rating: r.review.rating,
    comment: r.review.comment,
    hidden: r.review.hiddenAt !== null,
    hiddenReason: r.review.hiddenReason,
    createdAt: iso(r.review.createdAt),
  });

  async reviews(query: ReviewQuery): Promise<Page<AdminReview>> {
    const { limit, offset } = limitOf(query);
    const rows = await this.selectReviews()
      .where(
        and(
          matches(query.q, reviews.comment, reviewers.legalName, reviewees.legalName),
          query.status === 'hidden' ? isNotNull(reviews.hiddenAt) : query.status ? isNull(reviews.hiddenAt) : undefined,
          query.userId ? eq(reviews.revieweeId, query.userId) : undefined,
          query.maxRating ? lte(reviews.rating, query.maxRating) : undefined,
        ),
      )
      .orderBy(desc(reviews.createdAt), reviews.id)
      .limit(limit)
      .offset(offset);
    return { items: rows.map(this.reviewRow), total: rows[0]?.total ?? 0, ...pagingOf(query) };
  }

  async setHidden(actor: Actor, id: string, hidden: boolean, reason: string | null): Promise<AdminReview> {
    await this.db.tx(async (tx) => {
      const [review] = await tx.select().from(reviews).where(eq(reviews.id, id)).for('update');
      if (!review) throw notFound('Review');
      if ((review.hiddenAt !== null) === hidden) throw wrongState(`This review is already ${hidden ? 'hidden' : 'visible'}`);
      await tx.update(reviews).set({ hiddenAt: hidden ? new Date() : null, hiddenReason: reason }).where(eq(reviews.id, id));
      const sign = hidden ? -1 : 1;
      await tx
        .update(users)
        .set({ ratingSum: sql`${users.ratingSum} + ${sign * review.rating}`, ratingCount: sql`${users.ratingCount} + ${sign}` })
        .where(eq(users.id, review.revieweeId));
      await audit(tx, actor, hidden ? 'review.hide' : 'review.show', { type: 'review', id }, { reason });
    });
    const [row] = await this.selectReviews().where(eq(reviews.id, id));
    return this.reviewRow(row!);
  }

  // ── Risk flags ──

  private async flagRows(rows: { flag: typeof riskFlags.$inferSelect; user: typeof users.$inferSelect }[]): Promise<RiskFlag[]> {
    const staff = byKey(
      await fetchIn(rows.flatMap((r) => r.flag.decidedById ?? []), (ids) => this.db.orm.select().from(admins).where(inArray(admins.id, ids))),
      'id',
    );
    return rows.map(({ flag, user }) => {
      const admin = staff.get(flag.decidedById ?? '');
      return {
        id: flag.id,
        kind: flag.kind,
        user: person(user),
        detail: flag.detail,
        severity: flag.severity,
        status: flag.status,
        decidedBy: admin ? { id: admin.id, name: admin.name } : null,
        decisionNote: flag.decisionNote,
        createdAt: iso(flag.createdAt),
      };
    });
  }

  private selectFlags() {
    return this.db.orm.select({ flag: riskFlags, user: users, total }).from(riskFlags).innerJoin(users, eq(users.id, riskFlags.userId));
  }

  async flags(query: FlagQuery): Promise<Page<RiskFlag>> {
    const { limit, offset } = limitOf(query);
    const rows = await this.selectFlags()
      .where(
        and(
          matches(query.q, users.legalName, users.phone, riskFlags.detail),
          query.status ? eq(sql`${riskFlags.status}`, query.status) : undefined,
          query.kind && eq(riskFlags.kind, query.kind),
          query.userId ? eq(riskFlags.userId, query.userId) : undefined,
        ),
      )
      .orderBy(
        sql`${riskFlags.status} <> 'open'`,
        sql`case ${riskFlags.severity} when 'urgent' then 0 when 'high' then 1 else 2 end`,
        desc(riskFlags.createdAt),
      )
      .limit(limit)
      .offset(offset);
    return { items: await this.flagRows(rows), total: rows[0]?.total ?? 0, ...pagingOf(query) };
  }

  async decideFlag(actor: Actor, id: string, { status, note }: { status: 'cleared' | 'confirmed'; note: string }): Promise<RiskFlag> {
    await this.db.tx(async (tx) => {
      const rows = await tx
        .update(riskFlags)
        .set({ status, decisionNote: note, decidedById: actor.admin.id })
        .where(eq(riskFlags.id, id))
        .returning();
      if (!rows.length) throw notFound('Flag');
      await audit(tx, actor, `risk.${status}`, { type: 'user', id: rows[0]!.userId }, { kind: rows[0]!.kind, note });
    });
    return (await this.flagRows(await this.selectFlags().where(eq(riskFlags.id, id))))[0]!;
  }

  /** Looks for accounts worth a second look. A kind is not raised again for a person within 30 days of the last time. */
  async raiseFlags() {
    await this.db.orm.execute(sql`
      insert into risk_flags (kind, user_id, detail, severity)
      select kind, user_id, detail, severity from (
        select 'shared_identity' as kind, a.user_id, 'Gave the same identity number as ' || count(distinct b.user_id) || ' other account(s)' as detail, 'urgent' as severity
          from (select user_id, identity_hash from driver_profiles union select user_id, identity_hash from customer_kyc) a
          join (select user_id, identity_hash from driver_profiles union select user_id, identity_hash from customer_kyc) b
            on b.identity_hash = a.identity_hash and b.user_id <> a.user_id
          group by a.user_id
        union all
        select 'shared_bank_account', a.user_id, 'Is paid into the same bank account as ' || count(*) || ' other driver(s)', 'high'
          from bank_accounts a join bank_accounts b
            on b.bank_code = a.bank_code and b.account_last4 = a.account_last4 and b.account_name = a.account_name and b.user_id <> a.user_id
          group by a.user_id
        union all
        select distinct 'identity_mismatch', c.subject_id, 'The ' || replace(c.type, '_', ' ') || ' check did not match', 'high'
          from identity_checks c
          where c.subject_type <> 'company' and c.type in ('nin', 'driving_licence', 'face_match', 'id_photo') and c.status = 'mismatch'
            and c.created_at > now() - interval '30 days'
        union all
        select 'many_cancellations', passenger_id, 'Cancelled ' || count(*) || ' paid bookings in 30 days', 'normal'
          from bookings where cancelled_at > now() - interval '30 days' and confirmed_at is not null
            and exists (select 1 from booking_events e where e.booking_id = bookings.id and e.actor = 'passenger' and e.status in ('cancelled', 'refund_pending'))
          group by passenger_id having count(*) >= 4
        union all
        select 'many_cancellations', driver_id, 'Cancelled ' || count(*) || ' trips in 30 days', 'high'
          from trips where status = 'cancelled' and cancelled_at > now() - interval '30 days'
            and exists (select 1 from bookings b where b.trip_id = trips.id)
          group by driver_id having count(*) >= 3
        union all
        select 'many_no_shows', b.passenger_id, 'Did not turn up ' || count(distinct b.id) || ' times in 60 days', 'normal'
          from bookings b join booking_events e on e.booking_id = b.id and e.status = 'no_show'
          where e.created_at > now() - interval '60 days' group by b.passenger_id having count(distinct b.id) >= 3
        union all
        select 'failed_payments', b.passenger_id, count(*) || ' failed payments in 24 hours', 'high'
          from payments p join bookings b on b.id = p.booking_id
          where p.status = 'failed' and p.failure_reason <> 'Never paid' and p.created_at > now() - interval '1 day'
          group by b.passenger_id having count(*) >= 5
        union all
        select 'failed_liveness', user_id, 'Failed ' || count(*) || ' liveness checks in 24 hours', 'high'
          from liveness_checks where status = 'failed' and created_at > now() - interval '1 day'
          group by user_id having count(*) >= 3
      ) found
      where not exists (
        select 1 from risk_flags r where r.user_id = found.user_id and r.kind = found.kind
          and (r.status = 'open' or r.created_at > now() - interval '30 days'))`);
  }

  // ── Announcements ──

  async announcements(paging: Paging): Promise<Page<Announcement>> {
    const q = this.db.orm;
    const { limit, offset } = limitOf(paging);
    const rows = await q
      .select({ a: announcements, sentBy: admins.name })
      .from(announcements)
      .innerJoin(admins, eq(admins.id, announcements.adminId))
      .orderBy(desc(announcements.createdAt))
      .limit(limit)
      .offset(offset);
    return { items: rows.map((r) => this.announcementRow(r.a, r.sentBy)), total: await q.$count(announcements), ...pagingOf(paging) };
  }

  private announcementRow = (a: typeof announcements.$inferSelect, sentBy: string): Announcement => ({
    id: a.id,
    title: a.title,
    body: a.body,
    audience: a.audience,
    sentBy,
    recipients: a.recipients,
    sentAt: iso(a.createdAt),
  });

  async announce(actor: Actor, { title, body, audience }: AnnouncementRequest): Promise<Announcement> {
    return this.db.tx(async (tx) => {
      const approved = tx.select({ id: driverProfiles.userId }).from(driverProfiles).where(eq(driverProfiles.status, 'approved'));
      const to = await tx
        .select({ id: users.id })
        .from(users)
        .where(
          and(
            eq(users.status, 'active'),
            isNotNull(users.phoneVerifiedAt),
            audience === 'drivers' ? inArray(users.id, approved) : audience === 'customers' ? sql`${users.id} not in ${approved}` : undefined,
          ),
        );
      const [row] = await tx.insert(announcements).values({ title, body, audience, adminId: actor.admin.id, recipients: to.length }).returning();
      for (let i = 0; i < to.length; i += 1000) {
        const batch = to.slice(i, i + 1000).map(({ id }) => ({ userId: id, type: 'announcement' as const, title, body, data: {} }));
        const saved = await tx.insert(notifications).values(batch).returning();
        tx.afterCommit(() => saved.forEach((n) => this.realtime.send([n.userId], 'notification.created', notificationView(n))));
      }
      await audit(tx, actor, 'announcement.send', { type: 'announcement', id: row!.id }, { title, audience, recipients: to.length });
      return this.announcementRow(row!, actor.admin.name);
    });
  }
}

const reviewQuery = listQuery.extend({ userId: uuid.optional(), maxRating: z.coerce.number().int().min(1).max(5).optional() });
const flagQuery = listQuery.extend({
  userId: uuid.optional(),
  kind: z.enum(['shared_identity', 'shared_bank_account', 'identity_mismatch', 'many_cancellations', 'many_no_shows', 'failed_payments', 'failed_liveness']).optional(),
});
const flagDecision = z.object({ status: z.enum(['cleared', 'confirmed']), note: text(1000, 3) });
const announcement = shape<AnnouncementRequest>()(
  z.object({ title: text(80, 3), body: text(1000, 3), audience: z.enum(['everyone', 'customers', 'drivers']) }),
);

@ForAdmin('reviews')
@Controller('admin')
export class CommunityController {
  constructor(private readonly community: CommunityService) {}

  @Get('reviews')
  reviews(@Query(valid(reviewQuery)) query: ReviewQuery) {
    return this.community.reviews(query);
  }

  @Post('reviews/:id/hide')
  @HttpCode(200)
  hide(@CurrentAdmin() actor: Actor, @Param('id', uuidParam) id: string, @Body(valid(reasonBody)) body: { reason: string }) {
    return this.community.setHidden(actor, id, true, body.reason);
  }

  @Post('reviews/:id/show')
  @HttpCode(200)
  show(@CurrentAdmin() actor: Actor, @Param('id', uuidParam) id: string) {
    return this.community.setHidden(actor, id, false, null);
  }

  @ForAdmin('verification')
  @Get('risk-flags')
  flags(@Query(valid(flagQuery)) query: FlagQuery) {
    return this.community.flags(query);
  }

  @ForAdmin('verification')
  @Post('risk-flags/:id/decision')
  @HttpCode(200)
  decideFlag(
    @CurrentAdmin() actor: Actor,
    @Param('id', uuidParam) id: string,
    @Body(valid(flagDecision)) body: { status: 'cleared' | 'confirmed'; note: string },
  ) {
    return this.community.decideFlag(actor, id, body);
  }

  @ForAdmin('tickets')
  @Get('announcements')
  announcements(@Query(valid(pageQuery)) paging: Paging) {
    return this.community.announcements(paging);
  }

  @ForAdmin('tickets')
  @Post('announcements')
  announce(@CurrentAdmin() actor: Actor, @Body(valid(announcement)) body: AnnouncementRequest) {
    return this.community.announce(actor, body);
  }
}
