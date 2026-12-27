import { Injectable, Logger } from '@nestjs/common';
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import type { Bank, BankAccount, BankAccountRequest, DriverEarnings, Settlement } from '../../contract/interride-api.js';
import { Lifecycle } from '../bookings/lifecycle.js';
import { decryptText, encryptText, readableCode } from '../common/crypto.js';
import { invalid, notFound, wrongState } from '../common/errors.js';
import { naira, Notifier } from '../common/notify.js';
import { DAY, iso, isoOrNull } from '../common/time.js';
import { limitOf, type Paging } from '../common/validation.js';
import { Db, type Tx } from '../db/db.js';
import { bankAccounts, bookings, ledgerEntries, settlements } from '../db/schema.js';
import { Gateway, GatewayError, type MoveResult } from './gateway.js';
import { gatewayFailure } from './payments.service.js';

export type SettlementRow = typeof settlements.$inferSelect;

export const settlementView = (s: SettlementRow, bookingReference: string): Settlement => ({
  id: s.id,
  bookingId: s.bookingId,
  bookingReference,
  amountKobo: s.amountKobo,
  status: s.status,
  note: s.note,
  createdAt: iso(s.createdAt),
  paidAt: isoOrNull(s.paidAt),
});

export const bankAccountView = (a: typeof bankAccounts.$inferSelect): BankAccount => ({
  bankCode: a.bankCode,
  bankName: a.bankName,
  accountNumberMasked: `••••••${a.accountLast4}`,
  accountName: a.accountName,
});

@Injectable()
export class PayoutsService {
  private readonly log = new Logger('Payouts');
  private bankList?: { banks: Bank[]; until: number };

  constructor(
    private readonly db: Db,
    private readonly gateway: Gateway,
    private readonly lifecycle: Lifecycle,
    private readonly notifier: Notifier,
  ) {}

  async banks(): Promise<Bank[]> {
    if (!this.bankList || this.bankList.until < Date.now()) {
      const banks = await this.gateway.banks().catch((error) => gatewayFailure(error, 'The list of banks did not load.'));
      this.bankList = { banks, until: Date.now() + DAY };
    }
    return this.bankList.banks;
  }

  async bankAccount(userId: string): Promise<BankAccount | null> {
    const [row] = await this.db.orm.select().from(bankAccounts).where(eq(bankAccounts.userId, userId));
    return row ? bankAccountView(row) : null;
  }

  async setBankAccount(userId: string, { bankCode, accountNumber }: BankAccountRequest): Promise<BankAccount> {
    const bank = (await this.banks()).find((b) => b.code === bankCode);
    if (!bank) throw invalid('bankCode', 'Choose a bank from the list');
    const accountName = await this.gateway.accountName(bankCode, accountNumber).catch((error) => {
      if (error instanceof GatewayError && error.outcome === 'rejected') {
        throw invalid('accountNumber', 'The bank does not know this account number');
      }
      return gatewayFailure(error, 'The account could not be checked.');
    });
    const values = {
      bankCode,
      bankName: bank.name,
      accountNumberEncrypted: encryptText(accountNumber),
      accountLast4: accountNumber.slice(-4),
      accountName,
      recipientCode: null,
      updatedAt: new Date(),
    };
    const [row] = await this.db.orm
      .insert(bankAccounts)
      .values({ userId, ...values })
      .onConflictDoUpdate({ target: bankAccounts.userId, set: values })
      .returning();
    return bankAccountView(row!);
  }

  async earnings(driverId: string, paging: Paging): Promise<DriverEarnings> {
    const q = this.db.orm;
    const mine = eq(settlements.driverId, driverId);
    const sums = await q
      .select({ status: settlements.status, total: sql<number>`sum(${settlements.amountKobo})`.mapWith(Number) })
      .from(settlements)
      .where(mine)
      .groupBy(settlements.status);
    const total = (...statuses: SettlementRow['status'][]) =>
      sums.filter((s) => statuses.includes(s.status)).reduce((sum, s) => sum + s.total, 0);
    const { limit, offset } = limitOf(paging);
    const rows = await q
      .select({ settlement: settlements, reference: bookings.reference })
      .from(settlements)
      .innerJoin(bookings, eq(bookings.id, settlements.bookingId))
      .where(mine)
      .orderBy(desc(settlements.createdAt))
      .limit(limit)
      .offset(offset);
    return {
      pendingKobo: total('pending'),
      onHoldKobo: total('on_hold'),
      readyKobo: total('ready', 'processing', 'failed'),
      paidKobo: total('paid'),
      settlements: {
        items: rows.map((r) => settlementView(r.settlement, r.reference)),
        total: await q.$count(settlements, mine),
        ...paging,
      },
    };
  }

  private async locked<T>(id: string, work: (tx: Tx, s: SettlementRow) => Promise<T>): Promise<T> {
    const [found] = await this.db.orm
      .select({ tripId: bookings.tripId })
      .from(settlements)
      .innerJoin(bookings, eq(bookings.id, settlements.bookingId))
      .where(eq(settlements.id, id));
    if (!found) throw notFound('Settlement');
    return this.db.withTrip(found.tripId, async (tx) => {
      const [row] = await tx.select().from(settlements).where(eq(settlements.id, id));
      return work(tx, row!);
    });
  }

  async hold(id: string, note: string) {
    await this.locked(id, async (tx, s) => {
      if (!['pending', 'on_hold', 'ready', 'failed'].includes(s.status)) throw wrongState('This payout can no longer be held');
      await tx.update(settlements).set({ status: 'on_hold', manualHold: true, note }).where(eq(settlements.id, id));
    });
  }

  async unhold(id: string) {
    await this.locked(id, async (tx, s) => {
      if (s.status !== 'on_hold') throw wrongState('This payout is not on hold');
      const [booking] = await tx.select().from(bookings).where(eq(bookings.id, s.bookingId));
      if (booking!.status === 'disputed' || booking!.status === 'no_show') {
        throw wrongState('Decide the dispute or no-show on the booking instead');
      }
      const upcoming = ['confirmed', 'checked_in', 'in_progress'].includes(booking!.status);
      await tx.update(settlements).set({ manualHold: false }).where(eq(settlements.id, id));
      await this.lifecycle.setSettlement(tx, booking!, upcoming ? 'pending' : 'ready');
    });
  }

  /** Marks the payout as on its way, then sends it. */
  async release(id: string) {
    await this.locked(id, async (tx, s) => {
      if (!['ready', 'failed'].includes(s.status)) throw wrongState('Only a ready or failed payout can be released');
      const [account] = await tx.select().from(bankAccounts).where(eq(bankAccounts.userId, s.driverId));
      if (!account) throw wrongState('The driver has not added a bank account');
      await tx
        .update(settlements)
        .set({
          status: 'processing',
          transferReference: `po-${readableCode(20).toLowerCase()}`,
          gatewayReference: null,
          failureReason: null,
          checkedAt: new Date(),
        })
        .where(eq(settlements.id, id));
    });
    await this.send(id);
  }

  /** Repeating this is safe: the gateway pays each transfer reference once. */
  private async send(id: string) {
    const q = this.db.orm;
    const [found] = await q
      .select({ s: settlements, account: bankAccounts, reference: bookings.reference })
      .from(settlements)
      .innerJoin(bankAccounts, eq(bankAccounts.userId, settlements.driverId))
      .innerJoin(bookings, eq(bookings.id, settlements.bookingId))
      .where(eq(settlements.id, id));
    const { s, account, reference } = found!;
    try {
      let recipientCode = account.recipientCode;
      if (!recipientCode) {
        recipientCode = await this.gateway.createRecipient({
          name: account.accountName,
          bankCode: account.bankCode,
          accountNumber: decryptText(account.accountNumberEncrypted),
        });
        await q
          .update(bankAccounts)
          .set({ recipientCode })
          // Not if the driver changed the account meanwhile.
          .where(and(eq(bankAccounts.userId, s.driverId), eq(bankAccounts.accountNumberEncrypted, account.accountNumberEncrypted)));
      }
      const result = await this.gateway.transfer({
        reference: s.transferReference!,
        amountKobo: s.amountKobo,
        recipientCode,
        reason: `InterRide ${reference}`,
      });
      await this.apply(id, s.transferReference!, result);
    } catch (error) {
      if (!(error instanceof GatewayError)) throw error;
      this.log.warn(`Payout ${s.transferReference}: ${error.message}`);
      // Otherwise it stays in processing, and the job asks the gateway about it later.
      if (error.outcome === 'rejected') await this.apply(id, s.transferReference!, { id: '', status: 'failed', reason: error.message });
    }
  }

  /** Follows up on a transfer; sends it again under the same reference if it never arrived. */
  async check(transferReference: string) {
    const [s] = await this.db.orm.select().from(settlements).where(eq(settlements.transferReference, transferReference));
    if (!s || !['processing', 'paid'].includes(s.status)) return;
    await this.db.orm.update(settlements).set({ checkedAt: new Date() }).where(eq(settlements.id, s.id));
    const result = await this.gateway.transferStatus(transferReference);
    if (result) await this.apply(s.id, transferReference, result);
    else if (s.status === 'processing') await this.send(s.id);
  }

  private async apply(id: string, transferReference: string, result: MoveResult) {
    await this.locked(id, async (tx, s) => {
      if (s.transferReference !== transferReference) return;
      const ledger = (amountKobo: number, reference: string) =>
        tx.insert(ledgerEntries).values({ type: 'payout', amountKobo, bookingId: s.bookingId, reference });
      if (s.status === 'processing' && result.status === 'done') {
        await tx
          .update(settlements)
          .set({ status: 'paid', paidAt: new Date(), gatewayReference: result.id, failureReason: null })
          .where(eq(settlements.id, id));
        await ledger(-s.amountKobo, transferReference);
        await this.notifier.notify(tx, s.driverId, 'payout_paid', 'You have been paid', `${naira(s.amountKobo)} was sent to your bank.`, {
          bookingId: s.bookingId,
        });
      } else if (['processing', 'paid'].includes(s.status) && result.status === 'failed') {
        await tx
          .update(settlements)
          .set({ status: 'failed', paidAt: null, failureReason: result.reason ?? 'The bank refused it' })
          .where(eq(settlements.id, id));
        // The bank sent back money that had already gone out.
        if (s.status === 'paid') await ledger(s.amountKobo, `${transferReference}-returned`);
      } else if (s.status === 'processing') {
        await tx
          .update(settlements)
          .set({ gatewayReference: result.id || null, failureReason: result.reason ?? null })
          .where(eq(settlements.id, id));
      }
    });
  }

  /** Payouts whose outcome is still open. */
  processing() {
    return this.db.orm.select().from(settlements).where(inArray(settlements.status, ['processing']));
  }
}
