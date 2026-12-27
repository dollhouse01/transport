import { Body, Controller, Get, HttpCode, Param, Post, Query, UseInterceptors } from '@nestjs/common';
import { z } from 'zod';
import type { RedeemRequest, TopUpRequest } from '../../contract/interride-api.js';
import { CurrentUser, type UserRow } from '../common/auth.js';
import { Idempotent } from '../common/idempotency.js';
import { RateLimit } from '../common/rate-limit.js';
import { nairaAmount, pageQuery, type Paging, shape, valid } from '../common/validation.js';
import { client } from '../payments/gateway.js';
import { TopUpsService } from './top-ups.service.js';
import { WalletsService } from './wallets.service.js';

export const promoCode = z
  .string()
  .transform((v) => v.trim().toUpperCase())
  .pipe(z.string().regex(/^[A-Z0-9]{4,20}$/, 'A code has 4 to 20 letters and digits'));
const redeem = shape<RedeemRequest>()(z.object({ code: promoCode }));
const topUp = shape<TopUpRequest>()(z.object({ amountKobo: nairaAmount.min(100_00, 'At least ₦100'), client }));

@Controller('wallet')
export class WalletsController {
  constructor(
    private readonly wallets: WalletsService,
    private readonly topUps: TopUpsService,
  ) {}

  @Get()
  mine(@CurrentUser() user: UserRow, @Query(valid(pageQuery)) paging: Paging) {
    return this.wallets.mine(user, paging);
  }

  @Post('redeem')
  @HttpCode(200)
  @RateLimit(10)
  redeem(@CurrentUser() user: UserRow, @Body(valid(redeem)) body: RedeemRequest) {
    return this.wallets.redeem(user, body.code, { page: 1, pageSize: 20 });
  }

  @Post('top-ups')
  @UseInterceptors(Idempotent)
  topUp(@CurrentUser() user: UserRow, @Body(valid(topUp)) body: TopUpRequest) {
    return this.topUps.start(user, body);
  }

  @Get('top-ups/:reference')
  status(@CurrentUser() user: UserRow, @Param('reference') reference: string) {
    return this.topUps.status(user, reference);
  }
}
