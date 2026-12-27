import { Injectable, Logger } from '@nestjs/common';
import { and, eq, gt, lt } from 'drizzle-orm';
import type { TopUp, TopUpRequest, TopUpResponse } from '../../contract/interride-api.js';
import type { UserRow } from '../common/auth.js';
import { readableCode } from '../common/crypto.js';
import { notFound } from '../common/errors.js';
import { naira } from '../common/notify.js';
import { ago, DAY, iso, MINUTE } from '../common/time.js';
import { config } from '../config.js';
import { Db } from '../db/db.js';
import { ledgerEntries, tickets, topUps, wallets } from '../db/schema.js';
import { Gateway, gatewayFailure, returnUrl } from '../payments/gateway.js';
import { WalletsService } from './wallets.service.js';

const topUpView = (t: typeof topUps.$inferSelect): TopUp => ({
  reference: t.reference,
  amountKobo: t.amountKobo,
  status: t.status,
  createdAt: iso(t.createdAt),
});

/** Money customers put in their wallet. Counted only after asking the gateway, like every payment. */
@Injectable()
export class TopUpsService {
  private readonly log = new Logger('TopUps');

  constructor(
    private readonly db: Db,
    private readonly gateway: Gateway,
    private readonly wallets: WalletsService,
  ) {}

  async start(user: UserRow, { amountKobo, client }: TopUpRequest): Promise<TopUpResponse> {
    await this.wallets.requireRoom(user, amountKobo);
    const [row] = await this.db.orm
      .insert(topUps)
      .values({ reference: `tu-${readableCode(20).toLowerCase()}`, userId: user.id, amountKobo })
      .returning();
    try {
      const { checkoutUrl } = await this.gateway.startCharge({
        reference: row!.reference,
        amountKobo,
        email: user.email ?? `${user.id}@${config.PAYMENT_EMAIL_DOMAIN}`,
        returnUrl: returnUrl(client, row!.reference),
        bookingReference: 'wallet top-up',
      });
      return { topUp: topUpView(row!), checkoutUrl };
    } catch (error) {
      await this.db.orm.update(topUps).set({ status: 'failed', failureReason: 'Checkout did not open' }).where(eq(topUps.id, row!.id));
      gatewayFailure(error, 'The payment page did not open.');
    }
  }

  async status(user: UserRow, reference: string): Promise<TopUp> {
    const find = async () => {
      const [row] = await this.db.orm.select().from(topUps).where(and(eq(topUps.reference, reference), eq(topUps.userId, user.id)));
      if (!row) throw notFound('Top-up');
      return row;
    };
    if ((await find()).status === 'pending') {
      await this.check(reference).catch((error) => this.log.warn(`Check of ${reference} failed: ${error.message}`));
    }
    return topUpView(await find());
  }

  /** Safe to repeat, and to call with a reference that is not a top-up. */
  async check(reference: string) {
    const [found] = await this.db.orm.select().from(topUps).where(eq(topUps.reference, reference));
    if (!found || found.status === 'successful') return;
    const result = await this.gateway.charge(reference);
    if (result.status === 'pending') return;
    await this.db.tx(async (tx) => {
      const [row] = await tx.select().from(topUps).where(eq(topUps.id, found.id)).for('update');
      if (row!.status === 'successful') return;
      const right = result.amountKobo === row!.amountKobo && result.currency === 'NGN';
      if (result.status !== 'success' || !right) {
        const failureReason = result.status === 'success' ? 'Amount does not match' : (result.reason ?? 'Payment failed');
        await tx.update(topUps).set({ status: 'failed', failureReason }).where(eq(topUps.id, row!.id));
        if (result.status === 'success' && row!.failureReason !== failureReason) {
          await tx.insert(tickets).values({
            userId: row!.userId,
            category: 'payment',
            priority: 'urgent',
            subject: 'Wrong amount paid for a wallet top-up',
            description: `Top-up ${reference}: expected ${naira(row!.amountKobo)}, the gateway reports ${result.amountKobo / 100} ${result.currency}. Nothing was added to the wallet. Refund it in the gateway's dashboard.`,
          });
        }
        return;
      }
      await tx.update(topUps).set({ status: 'successful', failureReason: null, paidAt: new Date() }).where(eq(topUps.id, row!.id));
      await tx.insert(ledgerEntries).values({ type: 'top_up', amountKobo: row!.amountKobo, reference });
      const wallet = await this.wallets.lock(tx, row!.userId);
      await this.wallets.add(tx, wallet, { type: 'top_up', bucket: 'balance', amountKobo: row!.amountKobo });
      await this.wallets.tell(tx, row!.userId, 'Money added', `${naira(row!.amountKobo)} is in your wallet.`);
    });
  }

  /** The bank is taking a top-up back, so the money must not be spent meanwhile. */
  async chargeback(reference: string) {
    const [row] = await this.db.orm.select().from(topUps).where(eq(topUps.reference, reference));
    if (!row) return;
    await this.db.tx(async (tx) => {
      const wallet = await this.wallets.lock(tx, row.userId);
      if (wallet.status === 'frozen') return;
      await tx.update(wallets).set({ status: 'frozen', statusReason: `Chargeback on top-up ${reference}` }).where(eq(wallets.id, wallet.id));
      await tx.insert(tickets).values({
        userId: row.userId,
        category: 'payment',
        priority: 'urgent',
        subject: 'Chargeback on a wallet top-up',
        description: `The bank opened a dispute on top-up ${reference} of ${naira(row.amountKobo)}. The wallet is frozen. Answer it in the gateway's dashboard; if it is lost, take the money out of the wallet with an adjustment.`,
      });
    });
  }

  async followUp(batch: number) {
    const open = await this.db.orm
      .select()
      .from(topUps)
      .where(and(eq(topUps.status, 'pending'), lt(topUps.createdAt, ago(5 * MINUTE)), gt(topUps.createdAt, ago(2 * DAY))))
      .limit(batch);
    for (const t of open) await this.check(t.reference).catch((error) => this.log.warn(`Check of ${t.reference} failed: ${error.message}`));
    await this.db.orm
      .update(topUps)
      .set({ status: 'failed', failureReason: 'Never paid' })
      .where(and(eq(topUps.status, 'pending'), lt(topUps.createdAt, ago(2 * DAY))));
  }
}
