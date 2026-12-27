import type { City, TripScope } from '../../contract/interride-api.js';
import { invalid } from './errors.js';

/** Name, latitude and longitude, near enough to put a pin on a map. */
const CITIES_BY_STATE: Record<string, [name: string, lat: number, lng: number][]> = {
  Abia: [['Umuahia', 5.53, 7.49], ['Aba', 5.11, 7.37]],
  Adamawa: [['Yola', 9.21, 12.48], ['Mubi', 10.27, 13.27]],
  'Akwa Ibom': [['Uyo', 5.04, 7.93], ['Eket', 4.64, 7.92], ['Ikot Ekpene', 5.18, 7.71]],
  Anambra: [['Awka', 6.21, 7.07], ['Onitsha', 6.15, 6.79], ['Nnewi', 6.02, 6.91]],
  Bauchi: [['Bauchi', 10.31, 9.84], ['Azare', 11.68, 10.19]],
  Bayelsa: [['Yenagoa', 4.92, 6.26]],
  Benue: [['Makurdi', 7.73, 8.54], ['Gboko', 7.32, 9], ['Otukpo', 7.19, 8.13]],
  Borno: [['Maiduguri', 11.83, 13.15], ['Biu', 10.61, 12.19]],
  'Cross River': [['Calabar', 4.98, 8.34], ['Ogoja', 6.65, 8.8]],
  Delta: [['Asaba', 6.2, 6.73], ['Warri', 5.52, 5.75], ['Sapele', 5.89, 5.68], ['Ughelli', 5.49, 6]],
  Ebonyi: [['Abakaliki', 6.32, 8.11], ['Afikpo', 5.89, 7.94]],
  Edo: [['Benin City', 6.34, 5.62], ['Auchi', 7.07, 6.27], ['Ekpoma', 6.74, 6.14]],
  Ekiti: [['Ado-Ekiti', 7.62, 5.22], ['Ikere-Ekiti', 7.5, 5.23]],
  Enugu: [['Enugu', 6.46, 7.55], ['Nsukka', 6.86, 7.4]],
  FCT: [
    ['Abuja', 9.06, 7.49],
    ['Gwagwalada', 8.94, 7.08],
    ['Gwarinpa', 9.11, 7.4],
    ['Karu', 9.02, 7.56],
    ['Kubwa', 9.15, 7.32],
    ['Lugbe', 8.98, 7.37],
    ['Nyanya', 9.03, 7.58],
    ['Wuse', 9.07, 7.47],
  ],
  Gombe: [['Gombe', 10.29, 11.17]],
  Imo: [['Owerri', 5.48, 7.03], ['Orlu', 5.8, 7.04], ['Okigwe', 5.83, 7.35]],
  Jigawa: [['Dutse', 11.76, 9.34], ['Hadejia', 12.45, 10.04]],
  Kaduna: [['Kaduna', 10.52, 7.44], ['Zaria', 11.09, 7.72], ['Kafanchan', 9.58, 8.29]],
  Kano: [['Kano', 12, 8.52]],
  Katsina: [['Katsina', 12.99, 7.6], ['Funtua', 11.52, 7.31], ['Daura', 13.03, 8.32]],
  Kebbi: [['Birnin Kebbi', 12.45, 4.2], ['Yauri', 10.78, 4.78]],
  Kogi: [['Lokoja', 7.8, 6.74], ['Okene', 7.55, 6.24], ['Idah', 7.11, 6.73]],
  Kwara: [['Ilorin', 8.5, 4.55], ['Offa', 8.15, 4.72]],
  Lagos: [['Lagos', 6.52, 3.38], ['Ikorodu', 6.62, 3.51], ['Epe', 6.58, 3.98], ['Badagry', 6.42, 2.88]],
  Nasarawa: [['Lafia', 8.49, 8.52], ['Keffi', 8.85, 7.87], ['Mararaba', 9.03, 7.6], ['Akwanga', 8.91, 8.41]],
  Niger: [['Minna', 9.61, 6.56], ['Bida', 9.08, 6.01], ['Suleja', 9.18, 7.18], ['Kontagora', 10.4, 5.47]],
  Ogun: [['Abeokuta', 7.15, 3.35], ['Ijebu Ode', 6.82, 3.92], ['Sagamu', 6.84, 3.65], ['Ota', 6.69, 3.23]],
  Ondo: [['Akure', 7.25, 5.19], ['Ondo', 7.1, 4.84], ['Owo', 7.2, 5.59]],
  Osun: [['Osogbo', 7.77, 4.56], ['Ile-Ife', 7.49, 4.55], ['Ilesa', 7.63, 4.74]],
  Oyo: [['Ibadan', 7.38, 3.93], ['Ogbomoso', 8.13, 4.24], ['Oyo', 7.85, 3.93]],
  Plateau: [['Jos', 9.9, 8.86], ['Pankshin', 9.33, 9.44], ['Shendam', 8.88, 9.54]],
  Rivers: [['Port Harcourt', 4.82, 7.03], ['Bonny', 4.45, 7.17]],
  Sokoto: [['Sokoto', 13.06, 5.24]],
  Taraba: [['Jalingo', 8.89, 11.36], ['Wukari', 7.87, 9.78]],
  Yobe: [['Damaturu', 11.75, 11.96], ['Potiskum', 11.71, 11.08]],
  Zamfara: [['Gusau', 12.17, 6.66]],
};

/** The areas in and around a big city, whichever state they are in. People ride between them every day. */
const AREAS: Record<string, string[]> = {
  abuja: ['gwagwalada', 'gwarinpa', 'karu', 'kubwa', 'lugbe', 'mararaba', 'nyanya', 'suleja', 'wuse'],
};
const metroOf = new Map(Object.entries(AREAS).flatMap(([metro, areas]) => areas.map((area) => [area, metro] as const)));

const slug = (name: string) => name.toLowerCase().replace(/[^a-z]+/g, '-');

export const CITIES: City[] = Object.entries(CITIES_BY_STATE)
  .flatMap(([state, names]) => names.map(([name, lat, lng]) => ({ id: slug(name), name, state, metro: metroOf.get(slug(name)) ?? null, lat, lng })))
  .sort((a, b) => a.name.localeCompare(b.name));

const byId = new Map(CITIES.map((c) => [c.id, c]));

export function city(id: string): City {
  // A city taken off the list later must not break old trips.
  return byId.get(id) ?? { id, name: id, state: '', metro: null, lat: 0, lng: 0 };
}

export function knownCity(id: string, field: string): City {
  const found = byId.get(id);
  if (!found) throw invalid(field, 'Choose a place from the list');
  return found;
}

export const route = (trip: { originCityId: string; destinationCityId: string }) =>
  `${city(trip.originCityId).name} to ${city(trip.destinationCityId).name}`;

type Route = { originCityId: string; destinationCityId: string };
const around = (id: string) => metroOf.get(id) ?? id;

/** A short ride in and around one city, which has rules of its own. */
export const scopeOf = (trip: Route): TripScope => (around(trip.originCityId) === around(trip.destinationCityId) ? 'local' : 'intercity');

/**
 * What a search for a place also finds. A big city stands for all its areas. On a long trip an area also finds trips
 * that only name the city, because the passenger can agree where to meet; on a short ride the area is what matters.
 */
export function placesMatching(id: string, scope: TripScope): string[] {
  const metro = metroOf.get(id);
  if (metro) return scope === 'local' ? [id] : [id, metro];
  return [id, ...(AREAS[id] ?? [])];
}
