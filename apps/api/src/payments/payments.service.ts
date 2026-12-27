import { Injectable, Logger } from '@nestjs/common';
import { and, desc, eq, inArray, ne } from 'drizzle-orm';
import type { AdminRefundRequest, InitializePaymentRequest, InitializePaymentResponse, Payment, UpdateChargebackRequest } from '../../contract/interride-api.js';
import type { UserRow } from '../common/auth.js';
import { route } from '../common/cities.js';
import { readableCode } from '../common/crypto.js';
import { conflict, invalid, notFound, wrongState } from '../common/errors.js';
import { naira, Notifier } from '../common/notify.js';
import { iso, isoOrNull } from '../common/time.js';
import { config } from '../config.js';
import { Db, type TripRow, type Tx } from '../db/db.js';
import { bookings, chargebacks, ledgerEntries, payments, refunds, settlements } from '../db/schema.js';
import { type BookingRow, HELD_FOR_BANK, HOLDING, Lifecycle, type PaymentRow, UNPAID } from '../bookings/lifecycle.js';
import { WalletsService } from '../wallets/wallets.service.js';
import { type ChargeResult, Gateway, GatewayError, gatewayFailure, type MoveResult, returnUrl, type WebhookHint } from './gateway.js';

export type RefundRow = typeof refunds.$inferSelect;

export const paymentView = (p: PaymentRow): Payment => ({
  id: p.id,
  reference: p.reference,
  bookingId: p.bookingId,
  gateway: p.gateway,
  amountKobo: p.amountKobo,
  currency: 'NGN',
  status: p.status,
  refundedKobo: p.refundedKobo,
  failureReason: p.failureReason,
  paidAt: isoOrNull(p.paidAt),
  createdAt: iso(p.createdAt),
});

/** Refunds that end in the wallet never go near the gateway. */
const staysHere = (r: RefundRow) => r.source === 'wallet' || r.destination === 'wallet';

@Injectable()
export class PaymentsService {
  private readonly log = new Logger('Payments');

  constructor(
    private readonly db: Db,
    private readonly gateway: Gateway,
    private readonly lifecycle: Lifecycle,
    private readonly notifier: Notifier,
    private readonly wallets: WalletsService,
  ) {}

  async initialize(user: UserRow, { bookingId, useWallet, client }: InitializePaymentRequest): Promise<InitializePaymentResponse> {
    const q = this.db.orm;
    const [found] = await q.select().from(bookings).where(and(eq(bookings.id, bookingId), eq(bookings.passengerId, user.id)));
    if (!found) throw notFound('Booking');

    const { payment, booking } = await this.db.withTrip(found.tripId, async (tx, trip) => {
      const booking = await this.booking(tx, bookingId);
      if (!UNPAID.includes(booking.status) || booking.payBefore <= new Date()) {
        throw conflict('PAYMENT_WINDOW_CLOSED', 'This booking can no longer be paid');
      }
      await this.wallets.setBookingPart(tx, booking, useWallet ? await this.wallets.payable(tx, booking) : 0);
      const amountKobo = booking.totalKobo - booking.walletBalanceKobo - booking.walletCreditKobo;
      const reference = `r2g-${readableCode(20).toLowerCase()}`;
      if (amountKobo === 0) {
        const [paid] = await tx
          .insert(payments)
          .values({
            reference,
            bookingId,
            gateway: 'wallet',
            amountKobo: booking.totalKobo,
            status: 'successful',
            paidAt: new Date(),
            countsForBooking: true,
          })
          .returning();
        await this.confirm(tx, trip, booking);
        return { payment: paid!, booking };
      }
      // Reopen a checkout that is still waiting, rather than give the passenger two ways to pay.
      const [waiting] = await tx
        .select()
        .from(payments)
        .where(and(eq(payments.bookingId, bookingId), eq(payments.status, 'pending'), eq(payments.amountKobo, amountKobo)))
        .orderBy(desc(payments.createdAt))
        .limit(1);
      if (waiting?.checkoutUrl) return { payment: waiting, booking };
      const [created] = await tx
        .insert(payments)
        .values({ reference, bookingId, gateway: this.gateway.name, amountKobo })
        .returning();
      await this.lifecycle.setBooking(tx, booking, 'passenger', { status: 'payment_processing' });
      return { payment: created!, booking };
    });
    if (payment.gateway === 'wallet') return { payment: paymentView(payment), checkoutUrl: '' };
    if (payment.checkoutUrl) return { payment: paymentView(payment), checkoutUrl: payment.checkoutUrl };

    try {
      const { checkoutUrl } = await this.gateway.startCharge({
        reference: payment.reference,
        amountKobo: payment.amountKobo,
        email: user.email ?? `${user.id}@${config.PAYMENT_EMAIL_DOMAIN}`,
        returnUrl: returnUrl(client, payment.reference),
        bookingReference: booking.reference,
      });
      await q.update(payments).set({ checkoutUrl }).where(eq(payments.id, payment.id));
      return { payment: paymentView(payment), checkoutUrl };
    } catch (error) {
      await this.apply(payment.reference, { status: 'failed', amountKobo: 0, currency: 'NGN', reason: 'Checkout did not open' });
      this.log.error(`Could not open checkout ${payment.reference}: ${(error as Error).message}`);
      gatewayFailure(error, 'The payment page did not open.');
    }
  }

  async status(user: UserRow, reference: string): Promise<Payment> {
    const q = this.db.orm;
    const mine = and(eq(payments.reference, reference), eq(bookings.passengerId, user.id));
    const find = async () => {
      const [row] = await q.select().from(payments).innerJoin(bookings, eq(bookings.id, payments.bookingId)).where(mine);
      if (!row) throw notFound('Payment');
      return row.payments;
    };
    const payment = await find();
    if (payment.status !== 'pending') return paymentView(payment);
    // The webhook or the job will settle it if the gateway is out of reach now.
    await this.check(reference).catch((error) => this.log.warn(`Check of ${reference} failed: ${error.message}`));
    return paymentView(await find());
  }

  /** Asks the gateway what happened to a payment, and acts on the answer. Safe to repeat. */
  async check(reference: string) {
    const [payment] = await this.db.orm.select().from(payments).where(eq(payments.reference, reference));
    if (!payment || !['pending', 'failed'].includes(payment.status)) return;
    await this.apply(reference, await this.gateway.charge(reference));
  }

  private async apply(reference: string, result: ChargeResult) {
    if (result.status === 'pending') return;
    const [found] = await this.db.orm
      .select({ tripId: bookings.tripId })
      .from(payments)
      .innerJoin(bookings, eq(bookings.id, payments.bookingId))
      .where(eq(payments.reference, reference));
    await this.db.withTrip(found!.tripId, async (tx, trip) => {
      const [payment] = await tx.select().from(payments).where(eq(payments.reference, reference));
      // A failed card can be followed by a good one on the same checkout, so failed is not final.
      if (!payment || !['pending', 'failed'].includes(payment.status)) return;
      const booking = await this.booking(tx, payment.bookingId);
      if (result.status === 'success') await this.succeeded(tx, trip, booking, payment, result);
      else if (result.status !== 'pending') await this.failed(tx, booking, payment, result.status, result.reason ?? 'Payment failed');
    });
  }

  private async failed(tx: Tx, booking: BookingRow, payment: PaymentRow, status: 'failed' | 'reversed', failureReason: string) {
    await tx.update(payments).set({ status, failureReason }).where(eq(payments.id, payment.id));
    // The hold keeps running, so the passenger can try again until it ends.
    if (booking.status !== 'payment_processing') return;
    const pending = await tx.$count(payments, and(eq(payments.bookingId, booking.id), eq(payments.status, 'pending')));
    if (!pending) await this.lifecycle.setBooking(tx, booking, 'system', { status: 'awaiting_payment' }, failureReason);
  }

  private async succeeded(tx: Tx, trip: TripRow, booking: BookingRow, payment: PaymentRow, result: ChargeResult) {
    if (result.amountKobo !== payment.amountKobo || result.currency !== 'NGN') {
      await this.failed(tx, booking, payment, 'failed', 'Amount does not match');
      await this.lifecycle.openTicket(tx, {
        userId: booking.passengerId,
        category: 'payment',
        priority: 'urgent',
        subject: `Wrong amount paid on ${booking.reference}`,
        description: `Payment ${payment.reference}: expected ${naira(payment.amountKobo)}, the gateway reports ${result.amountKobo / 100} ${result.currency}. The booking was not confirmed. Check the gateway's dashboard and refund there.`,
        bookingId: booking.id,
      });
      return;
    }
    await tx.insert(ledgerEntries).values({
      type: 'payment',
      amountKobo: payment.amountKobo,
      bookingId: booking.id,
      reference: payment.reference,
    });
    const confirms = await this.covers(tx, trip, booking, payment);
    const [paid] = await tx
      .update(payments)
      .set({ status: 'successful', failureReason: null, paidAt: new Date(), countsForBooking: confirms })
      .where(eq(payments.id, payment.id))
      .returning();
    if (!confirms) {
      await this.lifecycle.queueRefund(
        tx,
        booking,
        paid!,
        { fareKobo: payment.amountKobo, feeKobo: 0 },
        UNPAID.includes(booking.status)
          ? 'The wallet no longer covers its part'
          : booking.status === 'expired' || booking.status === 'cancelled'
            ? 'Paid after the seats were released'
            : 'Paid twice',
      );
      await this.notifier.notify(tx, booking.passengerId, 'booking_refunded', 'We are refunding your payment', `Your payment for ${route(trip)} arrived after the seats were released, was a second payment, or no longer covers the price.`, {
        bookingId: booking.id,
      });
      const pending = await tx.$count(payments, and(eq(payments.bookingId, booking.id), eq(payments.status, 'pending')));
      if (booking.status === 'payment_processing' && !pending) {
        await this.lifecycle.setBooking(tx, booking, 'system', { status: 'awaiting_payment' }, 'The wallet no longer covers its part');
      }
      return;
    }
    await this.confirm(tx, trip, booking);
  }

  /** The seats are there and the card and the wallet together pay exactly the total. */
  private async covers(tx: Tx, trip: TripRow, booking: BookingRow, payment: PaymentRow): Promise<boolean> {
    const unpaid = UNPAID.includes(booking.status);
    if (!unpaid && booking.status !== 'expired') return false;
    // The passenger may have changed the wallet's part after opening this checkout.
    if (!(await this.wallets.setBookingPart(tx, booking, booking.totalKobo - payment.amountKobo))) return false;
    if (unpaid || (await this.lifecycle.reviveBooking(tx, trip, booking))) return true;
    await this.wallets.setBookingPart(tx, booking, 0);
    return false;
  }

  private async confirm(tx: Tx, trip: TripRow, booking: BookingRow) {
    const confirmed = await this.lifecycle.setBooking(tx, booking, 'system', { status: 'confirmed', confirmedAt: new Date() });
    await tx
      .insert(settlements)
      .values({ bookingId: booking.id, driverId: booking.driverId, amountKobo: booking.fareTotalKobo })
      .onConflictDoNothing();
    const data = { tripId: trip.id, bookingId: booking.id };
    await this.notifier.notify(tx, booking.passengerId, 'booking_confirmed', 'Booking confirmed', `${route(trip)}, reference ${confirmed.reference}.`, data);
    await this.notifier.notify(tx, booking.driverId, 'booking_confirmed', 'Seats booked', `${booking.seats} seat(s) paid for, ${route(trip)}.`, data);
  }

  private async booking(tx: Tx, id: string): Promise<BookingRow> {
    const [row] = await tx.select().from(bookings).where(eq(bookings.id, id));
    if (!row) throw notFound('Booking');
    return row;
  }

  // ── Refunds ──

  /** An admin's refund. Giving back everything before the trip also cancels the booking. */
  async refundByAdmin(
    paymentId: string,
    { amountKobo, reason, to }: AdminRefundRequest,
    /** Runs in the same transaction, so an approval and its refund happen together or not at all. */
    also: (tx: Tx) => Promise<void> = async () => {},
  ) {
    const [found] = await this.db.orm
      .select({ tripId: bookings.tripId })
      .from(payments)
      .innerJoin(bookings, eq(bookings.id, payments.bookingId))
      .where(eq(payments.id, paymentId));
    if (!found) throw notFound('Payment');
    await this.db.withTrip(found.tripId, async (tx, trip) => {
      await also(tx);
      const [payment] = await tx.select().from(payments).where(eq(payments.id, paymentId));
      if (!payment!.countsForBooking) throw wrongState('Nothing on this payment can be refunded');
      const bank = await tx.$count(chargebacks, and(eq(chargebacks.paymentId, paymentId), ne(chargebacks.status, 'won')));
      if (bank) throw wrongState("The passenger's bank is taking this payment back, so a refund would pay twice. Settle the chargeback first.");
      const booking = await this.booking(tx, payment!.bookingId);
      const left = await this.lifecycle.refundable(tx, booking);
      const leftKobo = left.fareKobo + left.feeKobo;
      if (leftKobo <= 0) throw wrongState('This payment is already refunded');
      const amount = amountKobo ?? leftKobo;
      if (amount > leftKobo) throw invalid('amountKobo', `At most ${naira(leftKobo)} can be refunded`);
      // Fare first: the driver has not earned it yet, or finance has decided to take it back.
      const fareKobo = Math.min(amount, left.fareKobo);
      const refund = { fareKobo, feeKobo: amount - fareKobo };
      const [settlement] = await tx.select().from(settlements).where(eq(settlements.bookingId, booking.id));
      if (fareKobo > 0 && settlement && ['processing', 'paid'].includes(settlement.status)) {
        throw wrongState(`The driver has been paid, so at most the ${naira(left.feeKobo)} fee can be refunded here`);
      }
      if (['in_progress', 'disputed'].includes(booking.status) && amount === leftKobo) {
        throw wrongState(booking.status === 'disputed' ? 'Resolve the dispute instead' : 'The journey is under way');
      }
      if (amount === leftKobo && HOLDING.includes(booking.status)) {
        await this.lifecycle.cancelBooking(tx, trip, booking, 'admin', reason, refund, to);
        return;
      }
      await this.lifecycle.queueRefund(tx, booking, payment!, refund, reason, to);
      const after =
        amount === leftKobo && ['completed', 'no_show', 'cancelled'].includes(booking.status)
          ? await this.lifecycle.setBooking(tx, booking, 'admin', { status: 'refund_pending' }, reason)
          : booking;
      if (settlement) await this.lifecycle.setSettlement(tx, after, settlement.status, settlement.note);
    });
  }

  /** Sends one queued refund. It is claimed first, so it can never be sent twice by accident. */
  async sendRefund(id: string) {
    const q = this.db.orm;
    const [refund] = await q
      .update(refunds)
      .set({ status: 'processing', checkedAt: new Date() })
      .where(and(eq(refunds.id, id), eq(refunds.status, 'pending')))
      .returning();
    if (!refund) return;
    if (staysHere(refund)) return this.applyRefund(id, { id: '', status: 'done' });
    const [payment] = await q.select().from(payments).where(eq(payments.id, refund.paymentId));
    let result: MoveResult;
    try {
      result = await this.gateway.refund({
        reference: refund.reference,
        paymentReference: payment!.reference,
        amountKobo: refund.amountKobo,
        reason: refund.reason,
      });
    } catch (error) {
      if (!(error instanceof GatewayError)) throw error;
      if (error.outcome === 'busy') {
        await q.update(refunds).set({ status: 'pending' }).where(eq(refunds.id, id));
        return;
      }
      result = { id: '', status: error.outcome === 'rejected' ? 'failed' : 'needs_review', reason: error.message };
    }
    await this.applyRefund(id, result);
  }

  async checkRefund(refund: RefundRow) {
    await this.db.orm.update(refunds).set({ checkedAt: new Date() }).where(eq(refunds.id, refund.id));
    if (staysHere(refund)) return this.applyRefund(refund.id, { id: '', status: 'done' });
    // Claimed, but the server stopped before the gateway's answer was saved.
    if (!refund.gatewayId) {
      await this.applyRefund(refund.id, { id: '', status: 'needs_review', reason: 'The answer from the gateway was lost' });
      return;
    }
    await this.applyRefund(refund.id, await this.gateway.refundStatus(refund.gatewayId));
  }

  async checkRefundsOf(paymentReference: string) {
    const rows = await this.db.orm
      .select({ refund: refunds })
      .from(refunds)
      .innerJoin(payments, eq(payments.id, refunds.paymentId))
      .where(and(eq(payments.reference, paymentReference), eq(refunds.status, 'processing'), ne(refunds.gatewayId, '')));
    for (const { refund } of rows) await this.checkRefund(refund);
  }

  /** `from` says which states this may change, so an admin's answer and the gateway's cannot collide. */
  async applyRefund(id: string, result: MoveResult, from: RefundRow['status'][] = ['processing']) {
    const [found] = await this.db.orm
      .select({ tripId: bookings.tripId })
      .from(refunds)
      .innerJoin(bookings, eq(bookings.id, refunds.bookingId))
      .where(eq(refunds.id, id));
    await this.db.withTrip(found!.tripId, async (tx, trip) => {
      const [refund] = await tx.select().from(refunds).where(eq(refunds.id, id));
      if (!from.includes(refund!.status)) return;
      const gatewayId = result.id || refund!.gatewayId;
      if (result.status === 'processing') {
        await tx.update(refunds).set({ gatewayId }).where(eq(refunds.id, id));
        return;
      }
      const booking = await this.booking(tx, refund!.bookingId);
      if (result.status !== 'done') {
        await tx.update(refunds).set({ status: result.status, gatewayId, failureReason: result.reason }).where(eq(refunds.id, id));
        await this.lifecycle.openTicket(tx, {
          userId: booking.passengerId,
          category: 'payment',
          priority: 'high',
          subject: `Refund needs attention on ${booking.reference}`,
          description: `Refund ${refund!.reference} of ${naira(refund!.amountKobo)}: ${result.reason ?? result.status}. Check the gateway's dashboard, then resolve the refund.`,
          bookingId: booking.id,
        });
        return;
      }
      await tx.update(refunds).set({ status: 'processed', gatewayId, failureReason: null, processedAt: new Date() }).where(eq(refunds.id, id));
      const toWallet = staysHere(refund!);
      if (toWallet) await this.wallets.refund(tx, booking.passengerId, booking.id, refund!.amountKobo, refund!.creditKobo);
      else {
        await tx.insert(ledgerEntries).values({
          type: 'refund',
          amountKobo: -refund!.amountKobo,
          bookingId: booking.id,
          reference: refund!.reference,
        });
      }
      const [payment] = await tx.select().from(payments).where(eq(payments.id, refund!.paymentId));
      const unfinished = await tx.$count(refunds, and(eq(refunds.paymentId, payment!.id), ne(refunds.status, 'processed')));
      await tx
        .update(payments)
        .set({
          // Beside a card payment, the wallet's own part is not part of this payment's amount.
          refundedKobo: payment!.refundedKobo + (refund!.source === 'gateway' || payment!.gateway === 'wallet' ? refund!.amountKobo : 0),
          status: unfinished ? 'refund_pending' : 'refunded',
        })
        .where(eq(payments.id, payment!.id));
      if (!payment!.countsForBooking) return;
      await this.lifecycle.setBooking(tx, booking, 'system', {
        refundedKobo: booking.refundedKobo + refund!.amountKobo,
        status: booking.status === 'refund_pending' && !unfinished ? 'refunded' : booking.status,
      });
      await this.notifier.notify(tx, booking.passengerId, 'booking_refunded', 'Refund sent', `${naira(refund!.amountKobo)} for ${route(trip)} is ${toWallet ? 'in your wallet' : 'on its way to your bank'}.`, {
        bookingId: booking.id,
      });
    });
  }

  async resolveRefund(id: string, outcome: 'refunded' | 'retry') {
    const [refund] = await this.db.orm.select().from(refunds).where(eq(refunds.id, id));
    if (refund?.failureReason === HELD_FOR_BANK) throw wrongState("This refund waits for the bank's decision. Settle the chargeback first.");
    if (outcome === 'refunded') {
      await this.applyRefund(id, { id: '', status: 'done' }, ['needs_review', 'failed']);
      return;
    }
    await this.db.orm
      .update(refunds)
      // A new reference, because the gateway may remember the old one as failed.
      .set({ status: 'pending', failureReason: null, gatewayId: null, reference: `rf-${readableCode(16).toLowerCase()}` })
      .where(and(eq(refunds.id, id), inArray(refunds.status, ['needs_review', 'failed'])));
  }

  /** The passenger's bank is taking the money back. Keep the driver's share until it is settled. */
  async chargeback({ paymentReference, reason, respondBy }: Extract<WebhookHint, { kind: 'chargeback' }>) {
    const [found] = await this.db.orm
      .select({ booking: bookings, payment: payments })
      .from(payments)
      .innerJoin(bookings, eq(bookings.id, payments.bookingId))
      .where(eq(payments.reference, paymentReference));
    if (!found) return;
    await this.db.withTrip(found.booking.tripId, async (tx) => {
      const added = await tx
        .insert(chargebacks)
        .values({ paymentId: found.payment.id, bookingId: found.booking.id, amountKobo: found.payment.amountKobo, reason, respondBy })
        .onConflictDoNothing()
        .returning();
      if (!added.length) return;
      // Refunds that are not on their way yet wait too, or the passenger could be paid twice.
      await tx
        .update(refunds)
        .set({ status: 'needs_review', failureReason: HELD_FOR_BANK })
        .where(and(eq(refunds.paymentId, found.payment.id), eq(refunds.source, 'gateway'), eq(refunds.status, 'pending')));
      const subject = `Chargeback on ${found.booking.reference}`;
      await tx
        .update(settlements)
        .set({ status: 'on_hold', manualHold: true, note: 'Chargeback' })
        .where(and(eq(settlements.bookingId, found.booking.id), inArray(settlements.status, ['pending', 'ready', 'on_hold'])));
      await this.lifecycle.openTicket(tx, {
        userId: found.booking.passengerId,
        category: 'payment',
        priority: 'urgent',
        subject,
        description: `The bank opened a dispute on payment ${paymentReference}. Answer it in the gateway's dashboard before its deadline.`,
        bookingId: found.booking.id,
      });
    });
  }

  /** What the bank decided, or that the answer has gone in. A lost one leaves the ledger as money out. */
  async settleChargeback(id: string, { status, note }: UpdateChargebackRequest, also: (tx: Tx) => Promise<void>) {
    const [found] = await this.db.orm
      .select({ tripId: bookings.tripId })
      .from(chargebacks)
      .innerJoin(bookings, eq(bookings.id, chargebacks.bookingId))
      .where(eq(chargebacks.id, id));
    if (!found) throw notFound('Chargeback');
    await this.db.withTrip(found.tripId, async (tx) => {
      const [row] = await tx.select().from(chargebacks).where(eq(chargebacks.id, id));
      if (row!.status === 'won' || row!.status === 'lost') throw wrongState('This chargeback is already closed');
      await tx.update(chargebacks).set({ status, ...(note && { note }) }).where(eq(chargebacks.id, id));
      const held = and(eq(refunds.paymentId, row!.paymentId), eq(refunds.status, 'needs_review'), eq(refunds.failureReason, HELD_FOR_BANK));
      if (status === 'won') await tx.update(refunds).set({ status: 'pending', failureReason: null }).where(held);
      if (status === 'lost') {
        // The passenger has the money from the bank, so what we were about to send must never go.
        const dropped = await tx.delete(refunds).where(held).returning();
        const booking = await this.booking(tx, row!.bookingId);
        const open = await tx.$count(refunds, and(eq(refunds.paymentId, row!.paymentId), ne(refunds.status, 'processed')));
        if (dropped.length && !open && booking.status === 'refund_pending') {
          await this.lifecycle.setBooking(tx, booking, 'system', { status: 'refunded' }, 'Taken back by the bank');
          await tx.update(payments).set({ status: 'refunded' }).where(eq(payments.id, row!.paymentId));
        }
        await tx.insert(ledgerEntries).values({ type: 'chargeback', amountKobo: -row!.amountKobo, bookingId: row!.bookingId, reference: `cb-${id}` });
      }
      await also(tx);
    });
  }
}
