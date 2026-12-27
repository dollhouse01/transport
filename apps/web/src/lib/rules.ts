import type { City, PublicConfig, TripRules, TripScope } from '@/api/contract';

type Placed = Pick<City, 'id' | 'metro'>;
const around = (c: Placed) => c.metro ?? c.id;

/** A short ride in and around one big city has a fee and refund rule of its own. */
export const scopeOf = (from: Placed, to: Placed): TripScope => (around(from) === around(to) ? 'local' : 'intercity');
export const rulesFor = (config: Pick<PublicConfig, 'local'> & TripRules, scope: TripScope): TripRules => (scope === 'local' ? config.local : config);

/** Whether a search for `place` also finds a trip that names `other`. A city stands for its areas; on a long trip, an area also for its city. */
export const covers = (place: Placed, other: Placed, scope: TripScope) =>
  other.id === place.id || other.metro === place.id || (scope === 'intercity' && place.metro === other.id);

export const hoursLabel = (n: number) => `${n} ${n === 1 ? 'hour' : 'hours'}`;
/** The refund rule in words. */
export function refundRule({ fullRefundHoursBefore: hours, lateRefundPercent, feeRefundable }: TripRules['cancellation']) {
  const fee = `The booking fee ${feeRefundable ? 'comes back too' : 'is not refunded'}.`;
  return hours > 0 ? `Cancel ${hoursLabel(hours)} or more before departure and the whole fare comes back. Later than that, ${lateRefundPercent}% of it. ${fee}`
    : `Cancel any time before departure and the whole fare comes back. ${fee}`;
}
