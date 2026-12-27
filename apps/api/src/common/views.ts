import { and, count, eq, inArray } from 'drizzle-orm';
import type { Place, PublicDriver, PublicUser, Trip } from '../../contract/interride-api.js';
import type { Queries, TripRow } from '../db/db.js';
import { driverProfiles, trips, users, vehicles } from '../db/schema.js';

import { city, scopeOf } from './cities.js';
import { minOfferFor, rulesFor, type SettingsService } from './settings.js';
import { iso, isoOrNull } from './time.js';

type User = typeof users.$inferSelect;

/** "Musa Abdullahi" becomes "Musa A." */
export function displayName(legalName: string): string {
  const parts = legalName.trim().split(/\s+/);
  return parts.length > 1 ? `${parts[0]} ${parts.at(-1)![0]!.toUpperCase()}.` : parts[0]!;
}

export const ratingOf = (user: Pick<User, 'ratingSum' | 'ratingCount'>) =>
  user.ratingCount ? Math.round((user.ratingSum / user.ratingCount) * 10) / 10 : null;

export const publicUser = (user: User): PublicUser => ({
  id: user.id,
  displayName: displayName(user.legalName),
  photoFileId: user.photoFileId,
  rating: ratingOf(user),
  reviewCount: user.ratingCount,
});

export const byKey = <T, K extends keyof T>(rows: T[], key: K) => new Map(rows.map((r) => [r[key], r]));

/** `inArray` refuses an empty list. */
export const fetchIn = async <T>(ids: string[], load: (ids: string[]) => Promise<T[]>): Promise<T[]> =>
  ids.length ? load([...new Set(ids)]) : [];

export const loadUsers = (q: Queries, ids: string[]) =>
  fetchIn(ids, (list) => q.select().from(users).where(inArray(users.id, list)));

/** Fields shared by the app's view of a trip and the admin's. */
export const tripCore = (t: TripRow, minOfferKobo: number) => ({
  id: t.id,
  status: t.status,
  scope: scopeOf(t),
  origin: city(t.originCityId),
  destination: city(t.destinationCityId),
  pickup: t.pickup as Place,
  dropoff: t.dropoff as Place,
  stops: t.stops,
  departureAt: iso(t.departureAt),
  estimatedArrivalAt: iso(t.estimatedArrivalAt),
  seatsTotal: t.seatsTotal,
  seatsAvailable: t.seatsTotal - t.seatsTaken,
  farePerSeatKobo: t.farePerSeatKobo,
  minOfferKobo,
  luggageAllowance: t.luggageAllowance,
  notes: t.notes,
  startedAt: isoOrNull(t.startedAt),
  completedAt: isoOrNull(t.completedAt),
  cancelledAt: isoOrNull(t.cancelledAt),
  cancelReason: t.cancelReason,
  createdAt: iso(t.createdAt),
});

export async function tripViews(q: Queries, settings: SettingsService, rows: TripRow[]): Promise<Trip[]> {
  const driverIds = rows.map((t) => t.driverId);
  const rules = await settings.get(q);
  const people = byKey(await loadUsers(q, driverIds), 'id');
  const profiles = byKey(
    await fetchIn(driverIds, (ids) => q.select().from(driverProfiles).where(inArray(driverProfiles.userId, ids))),
    'userId',
  );
  const done = byKey(
    await fetchIn(driverIds, (ids) =>
      q
        .select({ driverId: trips.driverId, trips: count() })
        .from(trips)
        .where(and(inArray(trips.driverId, ids), eq(trips.status, 'completed')))
        .groupBy(trips.driverId),
    ),
    'driverId',
  );
  const cars = byKey(
    await fetchIn(rows.map((t) => t.vehicleId), (ids) => q.select().from(vehicles).where(inArray(vehicles.id, ids))),
    'id',
  );
  return rows.map((t) => {
    const approved = profiles.get(t.driverId)?.status === 'approved';
    const car = cars.get(t.vehicleId)!;
    const driver: PublicDriver = {
      ...publicUser(people.get(t.driverId)!),
      completedTrips: done.get(t.driverId)?.trips ?? 0,
      idVerified: approved,
      licenceVerified: approved,
    };
    return {
      ...tripCore(t, minOfferFor(rulesFor(rules, t), t.farePerSeatKobo)),
      driver,
      vehicle: { make: car.make, model: car.model, year: car.year, colour: car.colour, verified: car.status === 'approved' },
    };
  });
}
