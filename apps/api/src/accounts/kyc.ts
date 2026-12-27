import { Body, Controller, Get, HttpCode, Injectable, Post } from '@nestjs/common';
import { eq, inArray } from 'drizzle-orm';
import { z } from 'zod';
import type { CustomerKyc, SubmitKycRequest, VerificationStatus } from '../../contract/interride-api.js';
import { CurrentUser, type UserRow } from '../common/auth.js';
import { ApiException, invalid, wrongState } from '../common/errors.js';
import { SettingsService } from '../common/settings.js';
import { iso, isoOrNull, lagosDate } from '../common/time.js';
import { shape, text, valid } from '../common/validation.js';
import { Db, type Queries } from '../db/db.js';
import { customerKyc, driverProfiles } from '../db/schema.js';
import { ChecksService } from '../identity/checks.service.js';
import { LivenessService } from '../identity/liveness.js';
import { FilesService } from './files.service.js';
import { identityColumns, identityFields, ninHasElevenDigits } from './identity.js';

type KycRow = typeof customerKyc.$inferSelect;

export const customerKycView = (k: KycRow | undefined, status: VerificationStatus): CustomerKyc => ({
  status,
  reason: k?.reason ?? null,
  dateOfBirth: k?.dateOfBirth ?? null,
  identityType: k?.identityType ?? null,
  identityNumberMasked: k ? `•••••••${k.identityLast4}` : null,
  address: k?.address ?? null,
  submittedAt: k ? iso(k.submittedAt) : null,
  reviewedAt: k ? isoOrNull(k.reviewedAt) : null,
});

/** An approved driver has shown more than a passenger has to. */
export const kycStatusOf = (own: VerificationStatus | null | undefined, driver: VerificationStatus | null | undefined): VerificationStatus =>
  driver === 'approved' ? 'approved' : (own ?? 'not_submitted');

export async function customerKycOf(q: Queries, userId: string): Promise<CustomerKyc> {
  const [row] = await q.select().from(customerKyc).where(eq(customerKyc.userId, userId));
  const [driver] = await q.select({ status: driverProfiles.status }).from(driverProfiles).where(eq(driverProfiles.userId, userId));
  return customerKycView(row, kycStatusOf(row?.status, driver?.status));
}

@Injectable()
export class KycService {
  constructor(
    private readonly db: Db,
    private readonly files: FilesService,
    private readonly settings: SettingsService,
    private readonly checks: ChecksService,
    private readonly liveness: LivenessService,
  ) {}

  mine = (user: UserRow) => customerKycOf(this.db.orm, user.id);

  /** Before an offer or a booking. */
  async requireIfNeeded(q: Queries, userId: string) {
    if (!(await this.settings.get(q)).customerKycRequired) return;
    if ((await customerKycOf(q, userId)).status !== 'approved') {
      throw new ApiException(403, 'KYC_REQUIRED', 'Please verify your identity before you book');
    }
  }

  async submit(user: UserRow, { identityNumber, identityCheckConsent: _agreed, ...input }: SubmitKycRequest): Promise<CustomerKyc> {
    if (input.dateOfBirth >= lagosDate()) throw invalid('dateOfBirth', 'Check this date');
    await this.files.requireOwn(user.id, { identityFileId: input.identityFileId }, ['identity']);
    await this.files.requireOwn(user.id, { selfieFileId: input.selfieFileId }, ['selfie']);
    const liveness = await this.liveness.ofSelfie(user.id, input.selfieFileId, 'customer');
    const values = {
      ...input,
      ...identityColumns(input.identityType, identityNumber),
      identityCheckConsentAt: new Date(),
      status: 'pending' as const,
      reason: null,
      submittedAt: new Date(),
      reviewedAt: null,
      reviewedBy: null,
    };
    return this.db.tx(async (tx) => {
      const saved = await tx
        .insert(customerKyc)
        .values({ userId: user.id, ...values })
        .onConflictDoUpdate({
          target: customerKyc.userId,
          set: values,
          setWhere: inArray(customerKyc.status, ['pending', 'needs_update', 'rejected', 'expired']),
        })
        .returning();
      if (!saved.length) throw wrongState('Your identity is already approved or suspended. Contact support to change it.');
      await this.liveness.record(tx, 'customer', liveness, values.submittedAt);
      tx.afterCommit(() => this.checks.runAutomatically('customer', user.id));
      return customerKycOf(tx, user.id);
    });
  }
}

const submission = shape<SubmitKycRequest>()(
  z
    .object({
      ...identityFields,
      address: text(300, 5),
      identityCheckConsent: z.literal(true, 'Please agree to the identity check'),
    })
    .refine(...ninHasElevenDigits),
);

@Controller('kyc')
export class KycController {
  constructor(private readonly kyc: KycService) {}

  @Get()
  mine(@CurrentUser() user: UserRow) {
    return this.kyc.mine(user);
  }

  @Post()
  @HttpCode(200)
  submit(@CurrentUser() user: UserRow, @Body(valid(submission)) body: SubmitKycRequest) {
    return this.kyc.submit(user, body);
  }
}
