import type { IncomingHttpHeaders } from 'node:http';
import { z } from 'zod';
import type { Bank, Kobo } from '../../contract/interride-api.js';
import { ApiException } from '../common/errors.js';
import { config } from '../config.js';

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
  | { kind: 'charge' | 'refund'; paymentReference: string }
  | { kind: 'chargeback'; paymentReference: string; reason: string | null; respondBy: Date | null }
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

export function gatewayFailure(error: unknown, what: string): never {
  if (!(error instanceof GatewayError)) throw error;
  throw new ApiException(502, 'PAYMENT_GATEWAY_ERROR', `${what} Please try again.`);
}

export const client = z.enum(['app', 'web']).optional();

/** Where checkout sends the customer afterwards. */
export function returnUrl(client: 'app' | 'web' | undefined, reference: string): string {
  const base = client === 'web' ? config.WEB_PAYMENT_RETURN_URL : config.PAYMENT_RETURN_URL;
  return `${base}${base.includes('?') ? '&' : '?'}reference=${reference}`;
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
