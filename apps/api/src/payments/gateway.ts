import type { IncomingHttpHeaders } from 'node:http';
import type { Bank, Kobo } from '../../contract/interride-api.js';

export interface ChargeResult {
  status: 'pending' | 'success' | 'failed' | 'reversed';
  amountKobo: Kobo;
  currency: string;
  reason: string | null;
}

export interface MoveResult {
  id: string;
  status: 'processing' | 'done' | 'failed' | 'needs_review';
  reason?: string;
}

/** A webhook is only a hint to look: what it says is always checked with the gateway itself. */
export type WebhookHint =
  | { kind: 'charge' | 'refund' | 'chargeback'; paymentReference: string }
  | { kind: 'transfer'; transferReference: string }
  | { kind: 'other' };

export class GatewayError extends Error {
  constructor(
    message: string,
    /** rejected: it certainly did not happen. busy: it did not, try later. unknown: it may have. */
    readonly outcome: 'rejected' | 'busy' | 'unknown',
  ) {
    super(message);
  }
}

export abstract class Gateway {
  abstract readonly name: 'paystack' | 'sandbox';

  abstract startCharge(input: { reference: string; amountKobo: Kobo; email: string; returnUrl: string; bookingReference: string }): Promise<{ checkoutUrl: string }>;
  abstract charge(reference: string): Promise<ChargeResult>;

  abstract refund(input: { reference: string; paymentReference: string; amountKobo: Kobo; reason: string }): Promise<MoveResult>;
  abstract refundStatus(id: string): Promise<MoveResult>;

  abstract banks(): Promise<Bank[]>;
  /** The account holder's name as the bank has it. */
  abstract accountName(bankCode: string, accountNumber: string): Promise<string>;
  abstract createRecipient(input: { name: string; bankCode: string; accountNumber: string }): Promise<string>;
  /** Sending the same reference twice must never pay twice. */
  abstract transfer(input: { reference: string; amountKobo: Kobo; recipientCode: string; reason: string }): Promise<MoveResult>;
  /** Null when the gateway has never heard of this reference. */
  abstract transferStatus(reference: string): Promise<MoveResult | null>;

  /** Null when the signature is wrong. */
  abstract readWebhook(body: Buffer, headers: IncomingHttpHeaders): WebhookHint | null;
}
