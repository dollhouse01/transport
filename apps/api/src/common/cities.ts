import type { City } from '../../contract/interride-api.js';
import { invalid } from './errors.js';

const CITIES_BY_STATE: Record<string, string[]> = {
  Abia: ['Umuahia', 'Aba'],
  Adamawa: ['Yola', 'Mubi'],
  'Akwa Ibom': ['Uyo', 'Eket', 'Ikot Ekpene'],
  Anambra: ['Awka', 'Onitsha', 'Nnewi'],
  Bauchi: ['Bauchi', 'Azare'],
  Bayelsa: ['Yenagoa'],
  Benue: ['Makurdi', 'Gboko', 'Otukpo'],
  Borno: ['Maiduguri', 'Biu'],
  'Cross River': ['Calabar', 'Ogoja'],
  Delta: ['Asaba', 'Warri', 'Sapele', 'Ughelli'],
  Ebonyi: ['Abakaliki', 'Afikpo'],
  Edo: ['Benin City', 'Auchi', 'Ekpoma'],
  Ekiti: ['Ado-Ekiti', 'Ikere-Ekiti'],
  Enugu: ['Enugu', 'Nsukka'],
  FCT: ['Abuja', 'Gwagwalada'],
  Gombe: ['Gombe'],
  Imo: ['Owerri', 'Orlu', 'Okigwe'],
  Jigawa: ['Dutse', 'Hadejia'],
  Kaduna: ['Kaduna', 'Zaria', 'Kafanchan'],
  Kano: ['Kano'],
  Katsina: ['Katsina', 'Funtua', 'Daura'],
  Kebbi: ['Birnin Kebbi', 'Yauri'],
  Kogi: ['Lokoja', 'Okene', 'Idah'],
  Kwara: ['Ilorin', 'Offa'],
  Lagos: ['Lagos', 'Ikorodu', 'Epe', 'Badagry'],
  Nasarawa: ['Lafia', 'Keffi', 'Akwanga'],
  Niger: ['Minna', 'Bida', 'Suleja', 'Kontagora'],
  Ogun: ['Abeokuta', 'Ijebu Ode', 'Sagamu', 'Ota'],
  Ondo: ['Akure', 'Ondo', 'Owo'],
  Osun: ['Osogbo', 'Ile-Ife', 'Ilesa'],
  Oyo: ['Ibadan', 'Ogbomoso', 'Oyo'],
  Plateau: ['Jos', 'Pankshin', 'Shendam'],
  Rivers: ['Port Harcourt', 'Bonny'],
  Sokoto: ['Sokoto'],
  Taraba: ['Jalingo', 'Wukari'],
  Yobe: ['Damaturu', 'Potiskum'],
  Zamfara: ['Gusau'],
};

const slug = (name: string) => name.toLowerCase().replace(/[^a-z]+/g, '-');

export const CITIES: City[] = Object.entries(CITIES_BY_STATE)
  .flatMap(([state, names]) => names.map((name) => ({ id: slug(name), name, state })))
  .sort((a, b) => a.name.localeCompare(b.name));

const byId = new Map(CITIES.map((c) => [c.id, c]));

export function city(id: string): City {
  // A city taken off the list later must not break old trips.
  return byId.get(id) ?? { id, name: id, state: '' };
}

export function knownCity(id: string, field: string): City {
  const found = byId.get(id);
  if (!found) throw invalid(field, 'Choose a city from the list');
  return found;
}

export const route = (trip: { originCityId: string; destinationCityId: string }) =>
  `${city(trip.originCityId).name} to ${city(trip.destinationCityId).name}`;
