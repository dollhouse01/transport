import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import type { FeeRule, Kobo, Settings, TripRules } from '../../contract/interride-api.js';
import { Db, type Queries } from '../db/db.js';
import { settings } from '../db/schema.js';
import { scopeOf } from './cities.js';
import { shape } from './validation.js';

/**
 * The fee, payment window and minimum offer come from the Ride2Geda prototype. The offer expiry,
 * cancellation, no-show, completion, wallet, approval and all `local` values are placeholders until the business decides them.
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
  localFeeType: 'fixed',
  localFeeFixedKobo: 100_00,
  localFeePercent: 5,
  localMinOfferPercent: 50,
  localOfferExpiryMinutes: 30,
  localPaymentWindowMinutes: 10,
  localCancelFullRefundHoursBefore: 1,
  localCancelLateRefundPercent: 50,
  localCancelFeeRefundable: false,
  localNoShowGraceMinutes: 10,
  customerKycRequired: false,
  livenessRequired: false,
  webLiveness: 'passengers',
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
      localFeeType: z.enum(['fixed', 'percent']),
      localFeeFixedKobo: z.number().int().min(0).max(100_000_00),
      localFeePercent: percent,
      localMinOfferPercent: percent,
      localOfferExpiryMinutes: z.number().int().min(5).max(7 * 24 * 60),
      localPaymentWindowMinutes: z.number().int().min(5).max(24 * 60),
      localCancelFullRefundHoursBefore: z.number().int().min(0).max(24 * 30),
      localCancelLateRefundPercent: percent,
      localCancelFeeRefundable: z.boolean(),
      localNoShowGraceMinutes: z.number().int().min(0).max(24 * 60),
      customerKycRequired: z.boolean(),
      livenessRequired: z.boolean(),
      webLiveness: z.enum(['nobody', 'passengers', 'everyone']),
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

/** The rules for one trip. A short ride in and around a city has its own. Read every rule about a trip through this. */
export const rulesFor = (s: Settings, trip: Parameters<typeof scopeOf>[0]): Settings => (scopeOf(trip) === 'local' ? localRules(s) : s);

export const localRules = (s: Settings): Settings => ({
  ...s,
  feeType: s.localFeeType,
  feeFixedKobo: s.localFeeFixedKobo,
  feePercent: s.localFeePercent,
  minOfferPercent: s.localMinOfferPercent,
  offerExpiryMinutes: s.localOfferExpiryMinutes,
  paymentWindowMinutes: s.localPaymentWindowMinutes,
  cancelFullRefundHoursBefore: s.localCancelFullRefundHoursBefore,
  cancelLateRefundPercent: s.localCancelLateRefundPercent,
  cancelFeeRefundable: s.localCancelFeeRefundable,
  noShowGraceMinutes: s.localNoShowGraceMinutes,
});

export const publicRules = (s: Settings): TripRules => ({
  fee: feeRule(s),
  minOfferPercent: s.minOfferPercent,
  offerExpiryMinutes: s.offerExpiryMinutes,
  paymentWindowMinutes: s.paymentWindowMinutes,
  noShowGraceMinutes: s.noShowGraceMinutes,
  cancellation: {
    fullRefundHoursBefore: s.cancelFullRefundHoursBefore,
    lateRefundPercent: s.cancelLateRefundPercent,
    feeRefundable: s.cancelFeeRefundable,
  },
});

const feeRule = (s: Settings): FeeRule =>
  s.feeType === 'fixed' ? { type: 'fixed', amountKobo: s.feeFixedKobo } : { type: 'percent', percent: s.feePercent };

/** Percentages of money are rounded to whole naira. */
export const percentOf = (amount: Kobo, percent: number): Kobo => Math.round((amount * percent) / 100 / 100) * 100;

export const feeFor = (s: Settings, fareTotal: Kobo): Kobo =>
  s.feeType === 'fixed' ? s.feeFixedKobo : percentOf(fareTotal, s.feePercent);

export const minOfferFor = (s: Settings, listedFare: Kobo): Kobo =>
  Math.max(100, Math.min(listedFare, Math.ceil((listedFare * s.minOfferPercent) / 100 / 100) * 100));
