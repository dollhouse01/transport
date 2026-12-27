/** Routes with a page of their own for search engines, and shown on the home page. Place ids are the API's. */
export interface PopularRoute { from: string; to: string; fromName: string; toName: string; hours: string; about: string; within: boolean }

const r = (within: boolean) => (from: string, fromName: string, to: string, toName: string, hours: string, about: string): PopularRoute => ({ from, fromName, to, toName, hours, about, within });
const town = r(true), road = r(false);

export const ROUTES: PopularRoute[] = [
  town('kubwa', 'Kubwa', 'wuse', 'Wuse', 'about 45 minutes', 'In along the Kubwa Expressway, past Gwarinpa.'),
  town('nyanya', 'Nyanya', 'wuse', 'Wuse', 'about 45 minutes', 'In from the east, past Karu.'),
  town('mararaba', 'Mararaba', 'wuse', 'Wuse', 'about 1 hour', 'From the Nasarawa side, through Nyanya and Karu.'),
  town('lugbe', 'Lugbe', 'wuse', 'Wuse', 'about 40 minutes', 'Up the Airport Road into town.'),
  town('gwarinpa', 'Gwarinpa', 'wuse', 'Wuse', 'about 30 minutes', 'A short run into town from the estate.'),
  town('suleja', 'Suleja', 'wuse', 'Wuse', 'about 1 hour', 'From the Niger side, by Zuba and Kubwa.'),
  town('gwagwalada', 'Gwagwalada', 'wuse', 'Wuse', 'about 1 hour', 'Along the Airport Road, past Lugbe.'),
  town('karu', 'Karu', 'wuse', 'Wuse', 'about 35 minutes', 'In from the east of the city.'),
  town('wuse', 'Wuse', 'kubwa', 'Kubwa', 'about 45 minutes', 'Home after work, out along the Kubwa Expressway.'),
  town('wuse', 'Wuse', 'nyanya', 'Nyanya', 'about 45 minutes', 'Home after work, east past Karu.'),
  road('abuja', 'Abuja', 'makurdi', 'Makurdi', 'about 5 hours', 'South-east through Keffi, Akwanga and Lafia to the Benue River.'),
  road('abuja', 'Abuja', 'gboko', 'Gboko', 'about 6 to 7 hours', 'By Lafia and Makurdi, then on east to Gboko.'),
  road('abuja', 'Abuja', 'otukpo', 'Otukpo', 'about 6 to 7 hours', 'By Lafia and Makurdi, then south to Otukpo.'),
  road('makurdi', 'Makurdi', 'abuja', 'Abuja', 'about 5 hours', 'From the Benue River by Lafia, Akwanga and Keffi.'),
  road('gboko', 'Gboko', 'abuja', 'Abuja', 'about 6 to 7 hours', 'By Makurdi and Lafia, then west to Abuja.'),
  road('otukpo', 'Otukpo', 'abuja', 'Abuja', 'about 6 to 7 hours', 'North to Makurdi, then by Lafia and Keffi.'),
];
export const slug = (x: { from: string; to: string }) => `${x.from}-to-${x.to}`;
export const findRoute = (s: string | undefined) => ROUTES.find((x) => slug(x) === s);
export const WITHIN = ROUTES.filter((x) => x.within);
export const BENUE = ROUTES.filter((x) => !x.within);
/** The few named in the footer of every page. */
export const FEATURED = [...WITHIN.slice(0, 3), ...BENUE.slice(0, 3)];
export const AREAS = 'Wuse, Kubwa, Gwarinpa, Nyanya, Karu, Mararaba, Lugbe, Gwagwalada and Suleja';

/** Pages written out as finished HTML by the build. */
export const STATIC_PATHS = ['/', '/how-it-works', '/safety', '/help', '/routes', '/publish', '/legal', ...ROUTES.map((x) => `/routes/${slug(x)}`)];
