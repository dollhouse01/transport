/** Routes with a page of their own for search engines, and shown on the home page. City ids are the API's. */
export interface PopularRoute { from: string; to: string; fromName: string; toName: string; hours: string; about: string }

const r = (from: string, fromName: string, to: string, toName: string, hours: string, about: string): PopularRoute => ({ from, fromName, to, toName, hours, about });

export const ROUTES: PopularRoute[] = [
  r('abuja', 'Abuja', 'makurdi', 'Makurdi', 'about 5 hours', 'South-east through Keffi, Akwanga and Lafia to the Benue River.'),
  r('lagos', 'Lagos', 'ibadan', 'Ibadan', 'about 2 to 3 hours', 'Up the Lagos–Ibadan Expressway, past Sagamu.'),
  r('abuja', 'Abuja', 'kaduna', 'Kaduna', 'about 3 hours', 'North past Zuma Rock and Suleja on the A2.'),
  r('lagos', 'Lagos', 'benin-city', 'Benin City', 'about 5 to 6 hours', 'East by Ijebu Ode and Ore to Ring Road.'),
  r('enugu', 'Enugu', 'port-harcourt', 'Port Harcourt', 'about 4 hours', 'South through Okigwe and Aba to the Garden City.'),
  r('abuja', 'Abuja', 'jos', 'Jos', 'about 4 hours', 'By Keffi and Akwanga, then up onto the Plateau.'),
  r('makurdi', 'Makurdi', 'abuja', 'Abuja', 'about 5 hours', 'From the Benue River by Lafia, Akwanga and Keffi.'),
  r('ibadan', 'Ibadan', 'lagos', 'Lagos', 'about 2 to 3 hours', 'Down the expressway by Sagamu into Lagos.'),
  r('kaduna', 'Kaduna', 'abuja', 'Abuja', 'about 3 hours', 'South on the A2, with Zuma Rock on the way in.'),
  r('kaduna', 'Kaduna', 'kano', 'Kano', 'about 3 hours', 'North through Zaria to Kano.'),
];
export const slug = (x: { from: string; to: string }) => `${x.from}-to-${x.to}`;
export const findRoute = (s: string | undefined) => ROUTES.find((x) => slug(x) === s);

/** Pages written out as finished HTML by the build. */
export const STATIC_PATHS = ['/', '/how-it-works', '/safety', '/help', '/routes', '/publish', '/legal', ...ROUTES.map((x) => `/routes/${slug(x)}`)];
