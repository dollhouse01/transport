import Link from "next/link";
import type { ReactNode } from "react";
import { MAP, project } from "@/lib/geo";
import states from "@/lib/nigeria.json";

export interface MapPoint { lat: number; lng: number }

/** Nigeria's states, drawn here so no map service learns where anyone is. */
export function NigeriaMap({ title, focus, children }: { title: string; focus?: MapPoint[]; children: ReactNode }) {
  let view = `0 0 ${MAP.width} ${MAP.height}`;
  if (focus?.length) {
    const points = focus.map((p) => project(p.lat, p.lng));
    const [xs, ys] = [points.map((p) => p.x), points.map((p) => p.y)];
    const [cx, cy] = [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2];
    // Wide enough for both ends and their names, in the same shape as the whole map.
    const width = Math.min(MAP.width, Math.max(Math.max(...xs) - Math.min(...xs) + 220, ((Math.max(...ys) - Math.min(...ys) + 120) * MAP.width) / MAP.height));
    const height = (width * MAP.height) / MAP.width;
    view = `${cx - width / 2} ${cy - height / 2} ${width} ${height}`;
  }
  return (
    <svg className="map" viewBox={view} role="group" aria-label={title}>
      {states.map((s) => <path key={s.name} className="state" d={s.d}><title>{s.name}</title></path>)}
      {children}
    </svg>
  );
}

export function MapLine({ points, kind }: { points: MapPoint[]; kind: "route" | "trail" }) {
  if (points.length < 2) return null;
  return <polyline className={kind} points={points.map((p) => { const { x, y } = project(p.lat, p.lng); return `${x.toFixed(1)},${y.toFixed(1)}`; }).join(" ")} />;
}

export function MapCity({ name, lat, lng }: MapPoint & { name: string }) {
  const { x, y } = project(lat, lng);
  return <g><circle className="city" cx={x} cy={y} r={4} /><text x={x + 8} y={y + 5}>{name}</text></g>;
}

export function MapCar({ at, state, label, href }: { at: MapPoint; state: string; label: string; href?: string }) {
  const { x, y } = project(at.lat, at.lng);
  const mark = <><circle cx={x} cy={y} r={16} fill="transparent" /><circle className={`car ${state}`} cx={x} cy={y} r={9} /><title>{label}</title></>;
  return href ? <Link href={href} aria-label={label}>{mark}</Link> : <g>{mark}</g>;
}
