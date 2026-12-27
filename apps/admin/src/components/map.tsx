import Link from "next/link";
import type { CSSProperties, ReactNode } from "react";
import { MAP, project } from "@/lib/geo";
import states from "@/lib/nigeria.json";

export interface MapPoint { lat: number; lng: number }

/** Nigeria's states, drawn here so no map service learns where anyone is. */
export function NigeriaMap({ title, focus, children }: { title: string; focus?: MapPoint[]; children: ReactNode }) {
  let view = `0 0 ${MAP.width} ${MAP.height}`;
  let scale = 1;
  if (focus?.length) {
    const points = focus.map((p) => project(p.lat, p.lng));
    const [xs, ys] = [points.map((p) => p.x), points.map((p) => p.y)];
    const [cx, cy] = [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2];
    // Wide enough for both ends and their names, in the same shape as the whole map.
    const [w, h] = [Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)];
    const room = Math.min(220, Math.max(w, h, 6) * 1.2);
    const width = Math.min(MAP.width, Math.max(w + room, ((h + room * 0.55) * MAP.width) / MAP.height));
    scale = width / MAP.width;
    const height = (width * MAP.height) / MAP.width;
    view = `${cx - width / 2} ${cy - height / 2} ${width} ${height}`;
  }
  return (
    <svg className="map" viewBox={view} style={{ "--scale": scale } as CSSProperties} role="group" aria-label={title}>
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
  return <g><circle className="city" cx={x} cy={y} /><text x={x} y={y}>{name}</text></g>;
}

export function MapCar({ at, state, label, href }: { at: MapPoint; state: string; label: string; href?: string }) {
  const { x, y } = project(at.lat, at.lng);
  const mark = <><circle className="target" cx={x} cy={y} /><circle className={`car ${state}`} cx={x} cy={y} /><title>{label}</title></>;
  return href ? <Link href={href} aria-label={label}>{mark}</Link> : <g>{mark}</g>;
}
