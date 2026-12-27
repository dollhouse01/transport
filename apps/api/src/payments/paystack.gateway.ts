import type { IncomingHttpHeaders } from 'node:http';
import type { Bank } from '../../contract/interride-api.js';
import { hmacSha512, sameText } from '../common/crypto.js';
import { MINUTE } from '../common/time.js';
import { type ChargeResult, Gateway, GatewayError, type MoveResult, type WebhookHint } from './gateway.js';

export interface PaystackOptions {
  secretKey: string;
  webhookSecrets: string[];
  baseUrl: string;
}

const REFUND: Record<string, MoveResult['status']> = {
  pending: 'processing',
  processing: 'processing',
  processed: 'done',
  failed: 'failed',
  'needs-attention': 'needs_review',
};
const TRANSFER: Record<string, MoveResult['status']> = {
  success: 'done',
  failed: 'failed',
  reversed: 'failed',
  abandoned: 'failed',
  blocked: 'failed',
  rejected: 'failed',
};

/** https://paystack.com/docs/api */
export class PaystackGateway extends Gateway {
  readonly name = 'paystack';

  constructor(private readonly options: PaystackOptions) {
    super();
  }

  // Replies are read loosely on purpose: Paystack adds fields without notice.
  private async call(method: 'GET' | 'POST', path: string, body?: unknown): Promise<any> {
    let status: number;
    let reply: any;
    try {
      const res = await fetch(`${this.options.baseUrl}${path}`, {
        method,
        headers: { Authorization: `Bearer ${this.options.secretKey}`, 'Content-Type': 'application/json' },
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(20_000),
      });
      status = res.status;
      reply = await res.json();
    } catch (error) {
      throw new GatewayError(`Paystack did not answer: ${(error as Error).message}`, 'unknown');
    }
    if (status === 429) throw new GatewayError('Paystack is busy', 'busy');
    if (status >= 500) throw new GatewayError(reply?.message ?? `Paystack error ${status}`, 'unknown');
    if (status >= 400 || !reply?.status) throw new GatewayError(reply?.message ?? `Paystack error ${status}`, 'rejected');
    return reply.data;
  }

  async startCharge(input: Parameters<Gateway['startCharge']>[0]) {
    const data = await this.call('POST', '/transaction/initialize', {
      reference: input.reference,
      amount: String(input.amountKobo),
      currency: 'NGN',
      email: input.email,
      callback_url: input.returnUrl,
      metadata: JSON.stringify({ booking: input.bookingReference }),
    });
    return { checkoutUrl: data.authorization_url as string };
  }

  async charge(reference: string): Promise<ChargeResult> {
    const data = await this.call('GET', `/transaction/verify/${encodeURIComponent(reference)}`);
    // Others (abandoned, ongoing, processing…) can still turn into a success.
    const status = data.status === 'success' || data.status === 'failed' || data.status === 'reversed' ? data.status : 'pending';
    return { status, amountKobo: data.amount, currency: data.currency, reason: data.gateway_response ?? null };
  }

  async refund(input: Parameters<Gateway['refund']>[0]): Promise<MoveResult> {
    const data = await this.call('POST', '/refund', {
      transaction: input.paymentReference,
      amount: input.amountKobo,
      reference: input.reference,
      merchant_note: input.reason.slice(0, 200),
    });
    return { id: String(data.id), status: REFUND[data.status] ?? 'processing' };
  }

  async refundStatus(id: string): Promise<MoveResult> {
    const data = await this.call('GET', `/refund/${encodeURIComponent(id)}`);
    return { id, status: REFUND[data.status] ?? 'processing' };
  }

  async banks(): Promise<Bank[]> {
    const data: { code: string; name: string }[] = await this.call('GET', '/bank?country=nigeria&currency=NGN&perPage=100');
    return data.map(({ code, name }) => ({ code, name }));
  }

  async accountName(bankCode: string, accountNumber: string) {
    const data = await this.call('GET', `/bank/resolve?account_number=${encodeURIComponent(accountNumber)}&bank_code=${encodeURIComponent(bankCode)}`);
    return data.account_name as string;
  }

  async createRecipient(input: Parameters<Gateway['createRecipient']>[0]) {
    const data = await this.call('POST', '/transferrecipient', {
      type: 'nuban',
      name: input.name,
      account_number: input.accountNumber,
      bank_code: input.bankCode,
      currency: 'NGN',
    });
    return data.recipient_code as string;
  }

  async transfer(input: Parameters<Gateway['transfer']>[0]): Promise<MoveResult> {
    const data = await this.call('POST', '/transfer', {
      source: 'balance',
      amount: input.amountKobo,
      reference: input.reference,
      recipient: input.recipientCode,
      reason: input.reason,
    });
    return this.transferResult(data);
  }

  async transferStatus(reference: string): Promise<MoveResult | null> {
    try {
      return this.transferResult(await this.call('GET', `/transfer/verify/${encodeURIComponent(reference)}`));
    } catch (error) {
      if (error instanceof GatewayError && error.outcome === 'rejected' && /not found/i.test(error.message)) return null;
      throw error;
    }
  }

  private transferResult(data: { transfer_code: string; status: string }): MoveResult {
    return {
      id: data.transfer_code,
      status: TRANSFER[data.status] ?? 'processing',
      reason:
        data.status === 'otp'
          ? 'Paystack is waiting for a code. Turn off "Confirm transfers before sending" in its dashboard.'
          : `Paystack says: ${data.status}`,
    };
  }

  readWebhook(body: Buffer, headers: IncomingHttpHeaders): WebhookHint | null {
    if (!this.signed(body, headers)) return null;
    const { event, data } = JSON.parse(body.toString());
    if (event === 'charge.success') return { kind: 'charge', paymentReference: data.reference };
    if (event === 'charge.dispute.create') {
      const due = new Date(data.dueAt ?? data.due_at ?? NaN);
      return {
        kind: 'chargeback',
        paymentReference: data.transaction.reference,
        reason: data.category ?? data.message ?? null,
        respondBy: Number.isNaN(due.getTime()) ? null : due,
      };
    }
    if (event.startsWith('refund.')) return { kind: 'refund', paymentReference: data.transaction_reference };
    if (event.startsWith('transfer.')) return { kind: 'transfer', transferReference: data.reference };
    return { kind: 'other' };
  }

  /** The current header once a signing secret is set; until then the older one, which Paystack is retiring. */
  private signed(body: Buffer, headers: IncomingHttpHeaders): boolean {
    const { webhookSecrets, secretKey } = this.options;
    if (!webhookSecrets.length) {
      const signature = headers['x-paystack-signature'];
      return typeof signature === 'string' && sameText(signature, hmacSha512(secretKey, body));
    }
    const header = headers['paystack-signature'];
    if (typeof header !== 'string') return false;
    const parts = header.split(',').map((p) => p.trim().split('=', 2) as [string, string]);
    const time = parts.find(([name]) => name === 't')?.[1] ?? '';
    if (!/^\d+$/.test(time) || Math.abs(Date.now() - Number(time) * 1000) > 5 * MINUTE) return false;
    const expected = webhookSecrets.map((s) => hmacSha512(s, Buffer.concat([Buffer.from(`${time}.`), body])));
    return parts
      .filter(([name]) => name === 'v1')
      .some(([, value]) => expected.some((e) => sameText(value.slice(value.lastIndexOf(':') + 1), e)));
  }
}
