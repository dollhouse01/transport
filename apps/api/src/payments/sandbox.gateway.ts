import { eq } from 'drizzle-orm';
import { config } from '../config.js';
import type { Db } from '../db/db.js';
import { sandboxCharges } from '../db/schema.js';
import { type ChargeResult, Gateway, GatewayError, type MoveResult } from './gateway.js';

/** Takes no real money. Its checkout page is `SandboxController`; refunds and payouts succeed at once. */
export class SandboxGateway extends Gateway {
  readonly name = 'sandbox';

  constructor(private readonly db: Db) {
    super();
  }

  async startCharge({ reference, amountKobo, returnUrl }: Parameters<Gateway['startCharge']>[0]) {
    await this.db.orm.insert(sandboxCharges).values({ reference, amountKobo, returnUrl });
    return { checkoutUrl: `${config.PUBLIC_URL}/v1/sandbox/checkout/${reference}` };
  }

  async find(reference: string) {
    const [row] = await this.db.orm.select().from(sandboxCharges).where(eq(sandboxCharges.reference, reference));
    return row;
  }

  async finish(reference: string, status: 'success' | 'failed') {
    await this.db.orm.update(sandboxCharges).set({ status }).where(eq(sandboxCharges.reference, reference));
  }

  async charge(reference: string): Promise<ChargeResult> {
    const row = await this.find(reference);
    if (!row) throw new GatewayError('Transaction not found', 'rejected');
    return { status: row.status, amountKobo: row.amountKobo, currency: 'NGN', reason: row.status === 'failed' ? 'Declined' : null };
  }

  async refund({ reference }: { reference: string }): Promise<MoveResult> {
    return { id: reference, status: 'done' };
  }

  async refundStatus(id: string): Promise<MoveResult> {
    return { id, status: 'done' };
  }

  async banks() {
    return [
      { code: '044', name: 'Access Bank' },
      { code: '058', name: 'Guaranty Trust Bank' },
      { code: '057', name: 'Zenith Bank' },
    ];
  }

  async accountName() {
    return 'SANDBOX ACCOUNT';
  }

  async createRecipient() {
    return 'RCP_sandbox';
  }

  async transfer({ reference }: { reference: string }): Promise<MoveResult> {
    return { id: reference, status: 'done' };
  }

  async transferStatus(reference: string): Promise<MoveResult> {
    return { id: reference, status: 'done' };
  }

  readWebhook() {
    return null;
  }
}
