import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Put,
  Query,
  type RawBodyRequest,
  Req,
  Res,
  UseInterceptors,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { z } from 'zod';
import type { BankAccountRequest, InitializePaymentRequest } from '../../contract/interride-api.js';
import { CurrentUser, Public, type UserRow } from '../common/auth.js';
import { ApiException, notFound, wrongState } from '../common/errors.js';
import { Idempotent } from '../common/idempotency.js';
import { naira } from '../common/notify.js';
import { RateLimit } from '../common/rate-limit.js';
import { pageQuery, type Paging, shape, text, uuid, valid } from '../common/validation.js';
import { TopUpsService } from '../wallets/top-ups.service.js';
import { client, Gateway } from './gateway.js';
import { PaymentsService } from './payments.service.js';
import { PayoutsService } from './payouts.service.js';
import { SandboxGateway } from './sandbox.gateway.js';

const initialize = shape<InitializePaymentRequest>()(z.object({ bookingId: uuid, useWallet: z.boolean().optional(), client }));
const bankAccount = shape<BankAccountRequest>()(
  z.object({ bankCode: text(20), accountNumber: z.string().trim().regex(/^\d{10}$/, 'An account number has 10 digits') }),
);

@Controller()
export class PaymentsController {
  constructor(
    private readonly payments: PaymentsService,
    private readonly payouts: PayoutsService,
    private readonly gateway: Gateway,
    private readonly topUps: TopUpsService,
  ) {}

  @Post('payments/initialize')
  @UseInterceptors(Idempotent)
  initialize(@CurrentUser() user: UserRow, @Body(valid(initialize)) body: InitializePaymentRequest) {
    return this.payments.initialize(user, body);
  }

  /** An error here makes the gateway send the event again later, which is what we want. */
  @Public()
  @Post('payments/webhook')
  @HttpCode(200)
  @RateLimit(3000)
  async webhook(@Req() req: RawBodyRequest<Request>) {
    const hint = this.gateway.readWebhook(req.rawBody ?? Buffer.alloc(0), req.headers);
    if (!hint) throw new ApiException(401, 'UNAUTHENTICATED', 'Bad signature');
    // Each of these ignores a reference that is not its own.
    if (hint.kind === 'charge') {
      await this.payments.check(hint.paymentReference);
      await this.topUps.check(hint.paymentReference);
    }
    if (hint.kind === 'refund') await this.payments.checkRefundsOf(hint.paymentReference);
    if (hint.kind === 'chargeback') {
      await this.payments.chargeback(hint);
      await this.topUps.chargeback(hint.paymentReference);
    }
    if (hint.kind === 'transfer') await this.payouts.check(hint.transferReference);
    return { received: true };
  }

  @Get('payments/:reference')
  status(@CurrentUser() user: UserRow, @Param('reference') reference: string) {
    return this.payments.status(user, reference);
  }

  @Get('banks')
  banks() {
    return this.payouts.banks();
  }

  @Get('drivers/bank-account')
  async bankAccount(@CurrentUser() user: UserRow, @Res() res: Response) {
    // Nest sends an empty body for null; the contract promises JSON.
    res.json(await this.payouts.bankAccount(user.id));
  }

  @Put('drivers/bank-account')
  setBankAccount(@CurrentUser() user: UserRow, @Body(valid(bankAccount)) body: BankAccountRequest) {
    return this.payouts.setBankAccount(user.id, body);
  }

  @Get('drivers/earnings')
  earnings(@CurrentUser() user: UserRow, @Query(valid(pageQuery)) paging: Paging) {
    return this.payouts.earnings(user.id, paging);
  }
}

const page = (body: string, head = '') => `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><title>InterRide test checkout</title>${head}
<style>body{font:16px system-ui;max-width:24rem;margin:3rem auto;padding:0 1rem;color:#13231c}
button,a.button{display:block;width:100%;box-sizing:border-box;padding:.9rem;margin:.6rem 0;border-radius:.6rem;border:1px solid #0b6b4b;font:inherit;text-align:center;text-decoration:none;color:#0b6b4b;background:#fff}
button.pay{background:#0b6b4b;color:#fff}</style></head><body>${body}</body></html>`;

/** The page a passenger sees instead of Paystack's when PAYMENT_GATEWAY=sandbox. */
@Public()
@Controller('sandbox/checkout')
export class SandboxController {
  constructor(
    private readonly gateway: Gateway,
    private readonly payments: PaymentsService,
    private readonly topUps: TopUpsService,
  ) {}

  private async charge(reference: string) {
    if (!(this.gateway instanceof SandboxGateway)) throw notFound('Page');
    const charge = await this.gateway.find(reference);
    if (!charge) throw notFound('Payment');
    return { sandbox: this.gateway, charge };
  }

  @Get(':reference')
  async show(@Param('reference') reference: string, @Res() res: Response) {
    const { charge } = await this.charge(reference);
    res.type('html').send(
      page(`<h1>Test checkout</h1><p>No real money moves here.</p><p><strong>${naira(charge.amountKobo)}</strong></p>
<form method="post"><button class="pay" name="outcome" value="success">Pay</button><button name="outcome" value="failed">Fail</button></form>`),
    );
  }

  @Post(':reference')
  @HttpCode(200)
  async finish(@Param('reference') reference: string, @Body() body: { outcome?: string }, @Res() res: Response) {
    const { sandbox, charge } = await this.charge(reference);
    if (charge.status === 'success') throw wrongState('Already paid');
    const paid = body.outcome === 'success';
    await sandbox.finish(charge.reference, paid ? 'success' : 'failed');
    await this.payments.check(charge.reference);
    await this.topUps.check(charge.reference);
    const url = charge.returnUrl.replaceAll('&', '&amp;').replaceAll('"', '&quot;');
    res
      .type('html')
      .send(page(`<h1>${paid ? 'Paid' : 'Payment failed'}</h1><a class="button" href="${url}">Return to InterRide</a>`, `<meta http-equiv="refresh" content="1;url=${url}">`));
  }
}
