import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import type { FeeRule, Kobo, Settings } from '../../contract/interride-api.js';
import { Db, type Queries } from '../db/db.js';
import { settings } from '../db/schema.js';
import { shape } from './validation.js';

/**
 * The fee, payment window and minimum offer come from the InterRide prototype. The offer expiry,
 * cancellation, no-show, completion, wallet and approval values are placeholders until the business decides them.
 */
export const DEFAULT_SETTINGS: Settings = {
  feeType: 'fixed',
  feeFixedKobo: 500_00,
  feePercent: 5,
  maxCounterOffers: 3,
  minOfferPercent: 50,
  offerExpiryMinutes: 120,
  paymentWindowMinutes: 15,
  maxNegotiationsPerTrip: 2,
  cancelFullRefundHoursBefore: 24,
  cancelLateRefundPercent: 50,
  cancelFeeRefundable: false,
  noShowGraceMinutes: 30,
  completionTimeoutHours: 24,
  customerKycRequired: false,
  livenessRequired: false,
  autoNinCheck: true,
  walletTopUpsEnabled: false,
  walletLimitKobo: 50_000_00,
  walletLimitVerifiedKobo: 300_000_00,
  refundApprovalAboveKobo: 50_000_00,
};

const money = z.number().int().min(0).max(10_000_000_00);
const percent = z.number().min(0).max(100);

export const settingsPatch = shape<Partial<Settings>>()(
  z
    .object({
      feeType: z.enum(['fixed', 'percent']),
      feeFixedKobo: z.number().int().min(0).max(100_000_00),
      feePercent: percent,
      maxCounterOffers: z.number().int().min(0).max(10),
      minOfferPercent: percent,
      offerExpiryMinutes: z.number().int().min(5).max(7 * 24 * 60),
      paymentWindowMinutes: z.number().int().min(5).max(24 * 60),
      maxNegotiationsPerTrip: z.number().int().min(1).max(20),
      cancelFullRefundHoursBefore: z.number().int().min(0).max(24 * 30),
      cancelLateRefundPercent: percent,
      cancelFeeRefundable: z.boolean(),
      noShowGraceMinutes: z.number().int().min(0).max(24 * 60),
      completionTimeoutHours: z.number().int().min(1).max(24 * 14),
      customerKycRequired: z.boolean(),
      livenessRequired: z.boolean(),
      autoNinCheck: z.boolean(),
      walletTopUpsEnabled: z.boolean(),
      walletLimitKobo: money,
      walletLimitVerifiedKobo: money,
      refundApprovalAboveKobo: money,
    })
    .partial(),
);

@Injectable()
export class SettingsService {
  constructor(private readonly db: Db) {}

  async get(q: Queries = this.db.orm): Promise<Settings> {
    const [row] = await q.select().from(settings);
    return { ...DEFAULT_SETTINGS, ...row?.values };
  }
}

export const feeRule = (s: Settings): FeeRule =>
  s.feeType === 'fixed' ? { type: 'fixed', amountKobo: s.feeFixedKobo } : { type: 'percent', percent: s.feePercent };

/** Percentages of money are rounded to whole naira. */
export const percentOf = (amount: Kobo, percent: number): Kobo => Math.round((amount * percent) / 100 / 100) * 100;

export const feeFor = (s: Settings, fareTotal: Kobo): Kobo =>
  s.feeType === 'fixed' ? s.feeFixedKobo : percentOf(fareTotal, s.feePercent);

export const minOfferFor = (s: Settings, listedFare: Kobo): Kobo =>
  Math.max(100, Math.min(listedFare, Math.ceil((listedFare * s.minOfferPercent) / 100 / 100) * 100));
