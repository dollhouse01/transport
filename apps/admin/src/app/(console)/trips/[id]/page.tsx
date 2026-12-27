import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { cancelTrip } from "@/app/actions";
import { ConfirmAction } from "@/components/forms";
import { Alerts, LastSeen, Progress, TripMap } from "@/components/journey";
import { AutoRefresh } from "@/components/refresh";
import { BookingTable, NegotiationTable } from "@/components/tables";
import { Facts, PageHead, Section, Status, Timeline } from "@/components/ui";
import { formatAgo, formatDateTime, formatNaira } from "@/lib/format";
import { mapLink, signalOf } from "@/lib/geo";
import { readParam, type SearchParams } from "@/lib/query";
import { requireSession } from "@/lib/session";

export const metadata: Metadata = { title: "Trip" };

export default async function TripPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: SearchParams }) {
  const { api, can } = await requireSession();
  const { id } = await params;
  const trip = await api.trip(id);
  if (!trip) notFound();
  // Opening the travelled route is written to the audit log, so it is asked for by hand and not refreshed.
  const withTrail = (await readParam(searchParams, "trail")) === "1";
  const live = trip.status === "in_progress";
  const [negotiations, timeline, tracked, trail] = await Promise.all([
    api.negotiations({ tripId: id, pageSize: 50 }), api.tripTimeline(id), api.tracker().then((all) => all.find((t) => t.tripId === id)), withTrail ? api.trail(id) : [],
  ]);
  const { vehicle: v, lastLocation: at } = trip;
  const signal = signalOf(at?.recordedAt ?? null);
  const cancellable = trip.status === "published" || trip.status === "full";
  return (
    <>
      <PageHead title={`${trip.origin.name} to ${trip.destination.name}`} intro={formatDateTime(trip.departureAt)} back={{ href: "/trips", label: "Trips" }}
        actions={can("support.write") && cancellable && (
          <ConfirmAction action={cancelTrip} values={{ id }} button="Cancel trip" tone="danger" title="Cancel this trip?"
            body="Passengers who paid get everything back, open negotiations close, and everyone affected is told. This can't be undone." reason="Reason. Passengers and the driver will see this." confirm="Cancel trip" />
        )} />
      {trip.cancelReason && <p className="notice bad"><strong>Cancelled.</strong> {trip.cancelReason}</p>}
      {tracked && !withTrail && <AutoRefresh seconds={30} />}
      {tracked?.openSosTicketId && can("tickets.read") && <p className="notice bad"><strong>SOS alert open.</strong> <Link href={`/support/${tracked.openSosTicketId}`}>Open the ticket</Link></p>}
      <div className="stack">
        {tracked && live && (
          <Section title="Live position" aside={<Status value={signal} text={{ live: "Live", late: "Position is some minutes old", lost: "Position is old", none: "No position" }[signal]} />}>
            <div className="split">
              <TripMap trip={tracked} trail={trail} />
              <div className="stack">
              <Facts rows={[
                ["Progress", <Progress key="p" trip={tracked} />], ["Last position", <LastSeen key="l" at={tracked.lastLocation} />], ["Passengers aboard", `${tracked.passengersAboard} of ${tracked.passengersExpected}`],
                ["Expected arrival", formatDateTime(tracked.estimatedArrivalAt)], ["Alerts", <Alerts key="a" trip={tracked} />],
              ]} />
              {withTrail ? <Link href={`/trips/${id}`}>Hide the route travelled</Link> : <span className="two"><Link href={`/trips/${id}?trail=1`}>Show the route travelled</Link><small>Looking at it is written to the audit log.</small></span>}
              </div>
            </div>
          </Section>
        )}
        <Section title="Journey">
          <Facts rows={[
            ["Status", <Status key="s" value={trip.status} />],
            ["Kind", trip.scope === "local" ? "Short ride" : "Long trip"], ["Pickup", trip.pickup.name], ["Drop-off", trip.dropoff.name],
            ["Stops", trip.stops.length ? trip.stops.map((s) => s.place.name).join(", ") : "None"],
            ["Expected arrival", formatDateTime(trip.estimatedArrivalAt)],
            ["Seats taken", `${trip.seatsTotal - trip.seatsAvailable} of ${trip.seatsTotal}`],
            ["Listed fare", `${formatNaira(trip.farePerSeatKobo)} a seat`],
            ["Lowest offer allowed", `${formatNaira(trip.minOfferKobo)} a seat`],
            ["Driver", <Link key="d" href={`/users/${trip.driver.id}`}>{trip.driver.legalName}</Link>],
            ["Vehicle", `${v.make} ${v.model} ${v.year}, ${v.plateNumber}`],
            ["Luggage", trip.luggageAllowance], ["Notes", trip.notes],
            ["Started", trip.startedAt && formatDateTime(trip.startedAt)], ["Completed", trip.completedAt && formatDateTime(trip.completedAt)],
            ...(at && !live ? [["Last known location", <a key="l" href={mapLink(at)} target="_blank" rel="noreferrer">{at.lat.toFixed(4)}, {at.lng.toFixed(4)}, {formatAgo(at.recordedAt)}</a>]] as [string, React.ReactNode][] : []),
          ]} />
        </Section>
        <Section title="Bookings"><BookingTable rows={trip.bookings} empty="Nobody has booked this trip yet." /></Section>
        <Section title="What happened"><Timeline entries={timeline} /></Section>
        <Section title="Negotiations"><NegotiationTable rows={negotiations.items} empty="Nobody has made an offer on this trip." /></Section>
      </div>
    </>
  );
}
