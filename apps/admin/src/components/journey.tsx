import Link from "next/link";
import { MapCar, MapCity, MapLine, NigeriaMap } from "@/components/map";
import { Meter, Status } from "@/components/ui";
import type { TrackedTrip, Trail } from "@/lib/api/interride-api";
import { formatAgo, formatDateTime, label } from "@/lib/format";
import { isShortRide, mapLink, signalOf } from "@/lib/geo";
import type { Stage } from "@/lib/journey";

export const Stages = ({ stages }: { stages: Stage[] }) => (
  <ol className="steps">
    {stages.map((s) => <li key={s.name} className={s.state}>{s.name}<small>{s.at ? formatDateTime(s.at) : s.state === "next" ? "Next" : " "}</small></li>)}
  </ol>
);

/** How the vehicle is drawn: SOS first, then how old its position is. */
export const carState = (t: TrackedTrip) => (t.alerts.includes("sos") ? "sos" : signalOf(t.lastLocation?.recordedAt ?? null));

export const Alerts = ({ trip }: { trip: TrackedTrip }) =>
  trip.alerts.length ? <span className="checks">{trip.alerts.map((a) => <Status key={a} value={a} />)}</span> : <Status value="active" text="No problems" />;

export function LastSeen({ at }: { at: TrackedTrip["lastLocation"] }) {
  if (!at) return "No position yet";
  return <a href={mapLink(at)} target="_blank" rel="noreferrer">{formatAgo(at.recordedAt)}</a>;
}

export const Progress = ({ trip }: { trip: TrackedTrip }) =>
  trip.progressPercent === null ? <span className="muted">{trip.status === "in_progress" ? "Unknown" : "Not started"}</span> : <span className="bar-cell"><Meter percent={trip.progressPercent} name={`${trip.route} progress`} /><span>{trip.progressPercent}%</span></span>;

export function TripMap({ trip, trail }: { trip: TrackedTrip; trail: Trail }) {
  const { origin, destination, lastLocation: at } = trip;
  return (
    <NigeriaMap title={`${trip.route} on a map of Nigeria`} focus={[origin, destination]}>
      <MapLine kind="route" points={[origin, destination]} />
      <MapLine kind="trail" points={trail} />
      <MapCity {...origin} /><MapCity {...destination} />
      {at && <MapCar at={at} state={carState(trip)} label={`${trip.plateNumber}, ${formatAgo(at.recordedAt)}`} />}
    </NigeriaMap>
  );
}

/** Short rides would sit on top of each other on the map of the country, so they get a closer one. */
export function TripsMap({ trips }: { trips: TrackedTrip[] }) {
  const short = trips.filter(isShortRide);
  return (
    <>
      <OneMap title="Trips on the road, on a map of Nigeria" trips={trips.filter((t) => !isShortRide(t))} />
      {short.length > 0 && <><h2 className="spaced">Short rides</h2><OneMap title="Short rides on the road, on a closer map" trips={short} close /></>}
    </>
  );
}

function OneMap({ title, trips, close }: { title: string; trips: TrackedTrip[]; close?: boolean }) {
  const cities = new Map(trips.flatMap((t) => [t.origin, t.destination]).map((c) => [c.name, c]));
  return (
    <NigeriaMap title={title} focus={close ? trips.flatMap((t) => [t.origin, t.destination]) : undefined}>
      {trips.map((t) => <MapLine key={t.tripId} kind="route" points={[t.origin, t.destination]} />)}
      {[...cities.values()].map((c) => <MapCity key={c.name} {...c} />)}
      {/* Drawn last is on top, so an SOS is never hidden under another car. */}
      {[...trips].sort((a, b) => Number(a.alerts.includes("sos")) - Number(b.alerts.includes("sos"))).map((t) => t.lastLocation && (
        <MapCar key={t.tripId} at={t.lastLocation} state={carState(t)} href={`/trips/${t.tripId}`} label={[`${t.route}, ${t.plateNumber}, ${formatAgo(t.lastLocation.recordedAt)}`, ...t.alerts.map(label)].join(", ")} />
      ))}
    </NigeriaMap>
  );
}

export const SosLink = ({ id }: { id: string }) => <Link className="button danger" href={`/support/${id}`}>Open the SOS ticket</Link>;
