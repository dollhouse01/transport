import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { cancelTrip } from "@/app/actions";
import { ConfirmAction } from "@/components/forms";
import { BookingTable, NegotiationTable } from "@/components/tables";
import { Facts, PageHead, Section, Status } from "@/components/ui";
import { formatAgo, formatDateTime, formatNaira } from "@/lib/format";
import { requireSession } from "@/lib/session";

export const metadata: Metadata = { title: "Trip" };

export default async function TripPage({ params }: { params: Promise<{ id: string }> }) {
  const { api, can } = await requireSession();
  const { id } = await params;
  const trip = await api.trip(id);
  if (!trip) notFound();
  const negotiations = await api.negotiations({ tripId: id, pageSize: 50 });
  const { vehicle: v, lastLocation: at } = trip;
  const cancellable = trip.status === "published" || trip.status === "full";
  return (
    <>
      <PageHead title={`${trip.origin.name} to ${trip.destination.name}`} intro={formatDateTime(trip.departureAt)} back={{ href: "/trips", label: "Trips" }}
        actions={can("support.write") && cancellable && (
          <ConfirmAction action={cancelTrip} values={{ id }} button="Cancel trip" tone="danger" title="Cancel this trip?"
            body="Passengers who paid get everything back, open negotiations close, and everyone affected is told. This can't be undone." reason="Reason. Passengers and the driver will see this." confirm="Cancel trip" />
        )} />
      {trip.cancelReason && <p className="notice bad"><strong>Cancelled.</strong> {trip.cancelReason}</p>}
      <div className="stack">
        <Section title="Journey">
          <Facts rows={[
            ["Status", <Status key="s" value={trip.status} />],
            ["Pickup", trip.pickup.name], ["Drop-off", trip.dropoff.name],
            ["Stops", trip.stops.length ? trip.stops.map((s) => s.place.name).join(", ") : "None"],
            ["Expected arrival", formatDateTime(trip.estimatedArrivalAt)],
            ["Seats taken", `${trip.seatsTotal - trip.seatsAvailable} of ${trip.seatsTotal}`],
            ["Listed fare", `${formatNaira(trip.farePerSeatKobo)} a seat`],
            ["Lowest offer allowed", `${formatNaira(trip.minOfferKobo)} a seat`],
            ["Driver", <Link key="d" href={`/users/${trip.driver.id}`}>{trip.driver.legalName}</Link>],
            ["Vehicle", `${v.make} ${v.model} ${v.year}, ${v.plateNumber}`],
            ["Luggage", trip.luggageAllowance], ["Notes", trip.notes],
            ["Started", trip.startedAt && formatDateTime(trip.startedAt)], ["Completed", trip.completedAt && formatDateTime(trip.completedAt)],
            ...(at ? [["Last known location", <a key="l" href={`https://www.google.com/maps?q=${at.lat},${at.lng}`} target="_blank" rel="noreferrer">{at.lat.toFixed(4)}, {at.lng.toFixed(4)}, {formatAgo(at.recordedAt)}</a>]] as [string, React.ReactNode][] : []),
          ]} />
        </Section>
        <Section title="Bookings"><BookingTable rows={trip.bookings} empty="Nobody has booked this trip yet." /></Section>
        <Section title="Negotiations"><NegotiationTable rows={negotiations.items} empty="Nobody has made an offer on this trip." /></Section>
      </div>
    </>
  );
}
