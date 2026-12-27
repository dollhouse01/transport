import type { Kobo, WalletEntryType } from '@/api/contract';

/** The backend's rule: a card payment is never smaller than this, so the wallet pays a little less instead. */
const SMALLEST_CARD_PAYMENT = 10000;

/** How much of a total the wallet pays, given all it could spend. */
export function walletPart(totalKobo: Kobo, availableKobo: Kobo): Kobo {
  const most = Math.min(totalKobo, availableKobo);
  const card = totalKobo - most;
  return card > 0 && card < SMALLEST_CARD_PAYMENT ? Math.max(0, totalKobo - SMALLEST_CARD_PAYMENT) : most;
}

export const entryLabel: Record<WalletEntryType, string> = {
  top_up: 'Money added', refund: 'Refund', goodwill_credit: 'Credit from Ride2Geda', promo_credit: 'Promotion code', credit_expired: 'Credit expired',
  booking_payment: 'Paid for a booking', booking_released: 'Returned from an unpaid booking', adjustment: 'Correction by Ride2Geda',
};
