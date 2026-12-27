/** Same projection as nigeria.json (state outlines from Natural Earth, public domain): x and y inside MAP. */
export const MAP = { width: 975, height: 790 };
const K = Math.cos((9.1 * Math.PI) / 180);
export const project = (lat: number, lng: number) => ({ x: (lng - 2.5) * K * 80, y: (14 - lat) * 80 });

interface Point { lat: number; lng: number }

/** Great-circle distance in kilometres. */
export function distanceKm(a: Point, b: Point) {
  const rad = (d: number) => (d * Math.PI) / 180;
  const h = Math.sin(rad(b.lat - a.lat) / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lng - a.lng) / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(h));
}

/** Too short to see on a map of the whole country. The tracker does not say which trips are local. */
export const isShortRide = (t: { origin: Point; destination: Point }) => distanceKm(t.origin, t.destination) < 100;

/** How much of the way is behind the vehicle, 0 to 100, by straight-line distance to both ends. */
export function progressPercent(origin: Point, destination: Point, at: Point) {
  const behind = distanceKm(origin, at);
  const ahead = distanceKm(at, destination);
  return behind + ahead === 0 ? 0 : Math.round((behind / (behind + ahead)) * 100);
}

export type Signal = "live" | "late" | "lost" | "none";
/** An old position is not live tracking, so the console says how old it is. */
export function signalOf(recordedAt: string | null, now = Date.now()): Signal {
  if (!recordedAt) return "none";
  const minutes = (now - Date.parse(recordedAt)) / 60_000;
  return minutes <= 5 ? "live" : minutes <= 20 ? "late" : "lost";
}

export const mapLink = (p: Point) => `https://www.google.com/maps?q=${p.lat},${p.lng}`;
