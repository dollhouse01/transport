import type { TripRow } from '../db/db.js';
import { HOUR, inFuture } from '../common/time.js';

const START_WINDOW = 2 * HOUR;

/** From 2 hours before departure until the trip ends: check-in, starting and SOS. */
export const canBoard = (trip: Pick<TripRow, 'status' | 'departureAt'>) =>
  trip.status === 'in_progress' ||
  (['published', 'full'].includes(trip.status) && trip.departureAt <= inFuture(START_WINDOW));
