import { Injectable } from '@nestjs/common';
import { and, asc, desc, eq, gt, isNotNull, lt, sql } from 'drizzle-orm';
import type { Kobo, MyWallet, Page, WalletEntry, WalletEntryType } from '../../contract/interride-api.js';
import type { UserRow } from '../common/auth.js';
import { ApiException, conflict, wrongState } from '../common/errors.js';
import { naira, Notifier } from '../common/notify.js';
import { SettingsService } from '../common/settings.js';
import { DAY, inFuture, iso, lagosDate } from '../common/time.js';
import { limitOf, type Paging } from '../common/validation.js';
import { Db, type Queries, type Tx } from '../db/db.js';
import { bookings, promotions, promotionUses, walletEntries, wallets } from '../db/schema.js';
import { customerKycOf } from '../accounts/kyc.js';

export type WalletRow = typeof wallets.$inferSelect;
type Bucket = 'balance' | 'credit';
type BookingRow = typeof bookings.$inferSelect;
interface Movement {
  type: WalletEntryType;
  bucket: Bucket;
  /** Always positive; `add` and `take` give it its sign. */
  amountKobo: Kobo;
  bookingId?: string;
  note?: string;
  expiresOn?: string | null;
}

/** Credit given back after its booking falls through stays usable for at least this long. */
const GRACE_DAYS = 30;
/** Card checkouts below this are refused by the gateway. */
export const SMALLEST_CARD_PAYMENT = 100_00;

export const walletEntryView = (e: typeof walletEntries.$inferSelect): WalletEntry => ({
  id: e.id,
  type: e.type,
  bucket: e.bucket,
  amountKobo: e.amountKobo,
  balanceAfterKobo: e.balanceAfterKobo,
  bookingId: e.bookingId,
  note: e.note,
  expiresOn: e.amountKobo > 0 ? e.expiresOn : null,
  createdAt: iso(e.createdAt),
});

/** The only place that changes wallets. */
@Injectable()
export class WalletsService {
  constructor(
    private readonly db: Db,
    private readonly settings: SettingsService,
    private readonly notifier: Notifier,
  ) {}

  /** Makes the wallet if there is none, locks it, and takes out credit that has run out. */
  async lock(tx: Tx, userId: string): Promise<WalletRow> {
    await tx.insert(wallets).values({ userId }).onConflictDoNothing();
    const [wallet] = await tx.select().from(wallets).where(eq(wallets.userId, userId)).for('update');
    const over = await tx
      .select()
      .from(walletEntries)
      .where(and(eq(walletEntries.walletId, wallet!.id), gt(walletEntries.remainingKobo, 0), lt(walletEntries.expiresOn, lagosDate())));
    for (const lot of over) {
      await tx.update(walletEntries).set({ remainingKobo: 0 }).where(eq(walletEntries.id, lot.id));
      await this.record(tx, wallet!, { type: 'credit_expired', bucket: 'credit', amountKobo: -lot.remainingKobo });
    }
    return wallet!;
  }

  /** Writes the entry and the new total together. `wallet` is updated in place. */
  private async record(tx: Tx, wallet: WalletRow, movement: Movement) {
    const total = movement.bucket === 'balance' ? 'balanceKobo' : 'creditKobo';
    wallet[total] += movement.amountKobo;
    await tx.update(wallets).set({ [total]: wallet[total] }).where(eq(wallets.id, wallet.id));
    await tx.insert(walletEntries).values({
      ...movement,
      walletId: wallet.id,
      balanceAfterKobo: wallet[total],
      remainingKobo: movement.bucket === 'credit' ? Math.max(0, movement.amountKobo) : 0,
    });
  }

  async add(tx: Tx, wallet: WalletRow, movement: Movement) {
    if (movement.amountKobo > 0) await this.record(tx, wallet, movement);
  }

  /** Fails when there is not enough. Credit that runs out first is spent first. */
  async take(tx: Tx, wallet: WalletRow, movement: Movement) {
    if (movement.amountKobo <= 0) return;
    if (movement.amountKobo > (movement.bucket === 'balance' ? wallet.balanceKobo : wallet.creditKobo)) {
      throw wrongState(`There is not enough ${movement.bucket} in this wallet`);
    }
    let expiresOn: string | null = null;
    if (movement.bucket === 'credit') {
      const lots = await tx
        .select()
        .from(walletEntries)
        .where(and(eq(walletEntries.walletId, wallet.id), gt(walletEntries.remainingKobo, 0)))
        .orderBy(sql`${walletEntries.expiresOn} asc nulls last`, asc(walletEntries.number));
      let left = movement.amountKobo;
      for (const lot of lots) {
        if (!left) break;
        const used = Math.min(left, lot.remainingKobo);
        left -= used;
        // The latest date used is kept on the spending, in case it has to be given back.
        expiresOn = lot.expiresOn;
        await tx.update(walletEntries).set({ remainingKobo: lot.remainingKobo - used }).where(eq(walletEntries.id, lot.id));
      }
    }
    await this.record(tx, wallet, { ...movement, amountKobo: -movement.amountKobo, expiresOn });
  }

  // ── Bookings ──

  /** The most the wallet can pay of this booking, counting what it already does. */
  async payable(tx: Tx, booking: BookingRow): Promise<Kobo> {
    const wallet = await this.lock(tx, booking.passengerId);
    if (wallet.status === 'frozen') return 0;
    const most = Math.min(booking.totalKobo, booking.walletBalanceKobo + booking.walletCreditKobo + wallet.balanceKobo + wallet.creditKobo);
    const card = booking.totalKobo - most;
    return card > 0 && card < SMALLEST_CARD_PAYMENT ? Math.max(0, booking.totalKobo - SMALLEST_CARD_PAYMENT) : most;
  }

  /**
   * Makes the wallet's part of an unpaid booking exactly this much, by taking or giving back the
   * difference. False, with nothing changed, when the wallet cannot cover it.
   */
  async setBookingPart(tx: Tx, booking: BookingRow, amountKobo: Kobo): Promise<boolean> {
    const now = booking.walletBalanceKobo + booking.walletCreditKobo;
    if (amountKobo === now) return true;
    const wallet = await this.lock(tx, booking.passengerId);
    const part = { bookingId: booking.id };
    const after = { walletBalanceKobo: booking.walletBalanceKobo, walletCreditKobo: booking.walletCreditKobo };
    if (amountKobo > now) {
      const more = amountKobo - now;
      if (wallet.status === 'frozen' || wallet.balanceKobo + wallet.creditKobo < more) return false;
      const credit = Math.min(more, wallet.creditKobo);
      await this.take(tx, wallet, { ...part, type: 'booking_payment', bucket: 'credit', amountKobo: credit });
      await this.take(tx, wallet, { ...part, type: 'booking_payment', bucket: 'balance', amountKobo: more - credit });
      after.walletCreditKobo += credit;
      after.walletBalanceKobo += more - credit;
    } else {
      const balance = Math.min(now - amountKobo, booking.walletBalanceKobo);
      const credit = now - amountKobo - balance;
      await this.giveBack(tx, wallet, booking.id, 'booking_released', balance, credit);
      after.walletBalanceKobo -= balance;
      after.walletCreditKobo -= credit;
    }
    await tx.update(bookings).set(after).where(eq(bookings.id, booking.id));
    Object.assign(booking, after);
    return true;
  }

  private async giveBack(tx: Tx, wallet: WalletRow, bookingId: string, type: 'booking_released' | 'refund', balance: Kobo, credit: Kobo) {
    await this.add(tx, wallet, { type, bookingId, bucket: 'balance', amountKobo: balance });
    if (!credit) return;
    const [spent] = await tx
      .select({ expiresOn: walletEntries.expiresOn })
      .from(walletEntries)
      .where(and(eq(walletEntries.bookingId, bookingId), eq(walletEntries.bucket, 'credit'), eq(walletEntries.type, 'booking_payment')))
      .orderBy(desc(walletEntries.number))
      .limit(1);
    const grace = lagosDate(inFuture(GRACE_DAYS * DAY));
    const until = spent?.expiresOn ?? null;
    await this.add(tx, wallet, { type, bookingId, bucket: 'credit', amountKobo: credit, expiresOn: until && until < grace ? grace : until });
  }

  /** A refund that ends here: the wallet's own part, or the card's when the passenger chose so. */
  async refund(tx: Tx, userId: string, bookingId: string, amountKobo: Kobo, creditKobo: Kobo) {
    await this.giveBack(tx, await this.lock(tx, userId), bookingId, 'refund', amountKobo - creditKobo, creditKobo);
  }

  // ── The customer's own view ──

  private async limit(q: Queries, userId: string): Promise<Kobo> {
    const s = await this.settings.get(q);
    return (await customerKycOf(q, userId)).status === 'approved' ? s.walletLimitVerifiedKobo : s.walletLimitKobo;
  }

  async entries(walletId: string, paging: Paging): Promise<Page<WalletEntry>> {
    const q = this.db.orm;
    const here = eq(walletEntries.walletId, walletId);
    const { limit, offset } = limitOf(paging);
    const rows = await q.select().from(walletEntries).where(here).orderBy(desc(walletEntries.number)).limit(limit).offset(offset);
    return { items: rows.map(walletEntryView), total: await q.$count(walletEntries, here), page: paging.page, pageSize: paging.pageSize };
  }

  async mine(user: UserRow, paging: Paging): Promise<MyWallet> {
    const [wallet] = await this.db.orm.select().from(wallets).where(eq(wallets.userId, user.id));
    return {
      balanceKobo: wallet?.balanceKobo ?? 0,
      creditKobo: wallet?.creditKobo ?? 0,
      status: wallet?.status ?? 'active',
      limitKobo: await this.limit(this.db.orm, user.id),
      entries: wallet ? await this.entries(wallet.id, paging) : { items: [], total: 0, ...paging },
    };
  }

  /** Before a top-up starts. Money that already arrived is never refused. */
  async requireRoom(user: UserRow, amountKobo: Kobo) {
    if (!(await this.settings.get()).walletTopUpsEnabled) throw conflict('WALLET_TOP_UPS_OFF', 'Adding money to the wallet is not open yet');
    const [wallet] = await this.db.orm.select().from(wallets).where(eq(wallets.userId, user.id));
    if (wallet?.status === 'frozen') throw new ApiException(403, 'WALLET_FROZEN', 'This wallet is frozen. Please contact support.');
    const limit = await this.limit(this.db.orm, user.id);
    if ((wallet?.balanceKobo ?? 0) + amountKobo > limit) {
      throw conflict('WALLET_LIMIT', `Your wallet can hold at most ${naira(limit)}`);
    }
  }

  async redeem(user: UserRow, code: string, paging: Paging): Promise<MyWallet> {
    const refuse = (message: string) => conflict('PROMO_INVALID', message);
    await this.db.tx(async (tx) => {
      const [promo] = await tx.select().from(promotions).where(eq(promotions.code, code)).for('update');
      const now = new Date();
      if (!promo?.active || promo.startsAt > now || promo.endsAt <= now) throw refuse('This code is not valid');
      if (promo.usageLimit !== null && promo.used >= promo.usageLimit) throw refuse('This code has been used up');
      if (promo.newCustomersOnly) {
        const paid = await tx.$count(bookings, and(eq(bookings.passengerId, user.id), isNotNull(bookings.confirmedAt)));
        if (paid) throw refuse('This code is for a first booking');
      }
      const added = await tx.insert(promotionUses).values({ promotionId: promo.id, userId: user.id }).onConflictDoNothing().returning();
      if (!added.length) throw refuse('You have already used this code');
      await tx.update(promotions).set({ used: promo.used + 1 }).where(eq(promotions.id, promo.id));
      const wallet = await this.lock(tx, user.id);
      if (wallet.status === 'frozen') throw new ApiException(403, 'WALLET_FROZEN', 'This wallet is frozen. Please contact support.');
      await this.add(tx, wallet, {
        type: 'promo_credit',
        bucket: 'credit',
        amountKobo: promo.creditKobo,
        note: promo.code,
        expiresOn: lagosDate(inFuture(promo.creditValidDays * DAY)),
      });
    });
    return this.mine(user, paging);
  }

  async tell(tx: Tx, userId: string, title: string, body: string) {
    await this.notifier.notify(tx, userId, 'wallet_changed', title, body);
  }

  // ── Background work ──

  /** Locking a wallet takes out what has run out. */
  async expireCredit(batch: number) {
    const due = await this.db.orm
      .selectDistinctOn([wallets.userId], { userId: wallets.userId })
      .from(walletEntries)
      .innerJoin(wallets, eq(wallets.id, walletEntries.walletId))
      .where(and(gt(walletEntries.remainingKobo, 0), lt(walletEntries.expiresOn, lagosDate())))
      .limit(batch);
    for (const { userId } of due) await this.db.tx((tx) => this.lock(tx, userId));
  }
}

