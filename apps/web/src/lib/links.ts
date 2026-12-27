import type { Notification } from '@/api/contract';

/** The page a notification is about. A trip with no booking is one the person drives. */
export function linkFor({ type, data }: Pick<Notification, 'type' | 'data'>): string | null {
  if (type === 'driver_status_changed' || type === 'vehicle_status_changed') return '/driver';
  if (type === 'payout_paid') return '/driver';
  if (type === 'kyc_status_changed') return '/identity';
  if (type === 'wallet_changed') return '/wallet';
  if (type === 'ticket_updated') return '/help';
  if (data.negotiationId && !data.bookingId) return `/offers/${data.negotiationId}`;
  if (data.bookingId) return `/bookings/${data.bookingId}${type === 'message_received' ? '#messages' : ''}`;
  if (data.tripId) return `/drive/${data.tripId}`;
  return null;
}

/** Where to go after signing in. Only this site's own pages, so a crafted link can't send people elsewhere. */
export const safeNext = (next: string | null) => (next && /^\/(?![/\\])/.test(next) ? next : '/');
