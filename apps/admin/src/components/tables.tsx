import Link from "next/link";
import { Status, Table, Two } from "@/components/ui";
import { formatDateTime, formatNaira } from "@/lib/format";
import type { AdminBooking, AdminNegotiation, AdminTicket, AdminTrip } from "@/lib/api/interride-api";
import { label } from "@/lib/format";

export const BookingTable = ({ rows, empty = "No bookings yet." }: { rows: AdminBooking[]; empty?: string }) => (
  <Table rows={rows} empty={empty} columns={[
    { head: "Booking", cell: (b) => <Two title={<Link className="nowrap" href={`/bookings/${b.id}`}>{b.reference}</Link>} sub={formatDateTime(b.createdAt)} /> },
    { head: "Trip", cell: (b) => <Two title={b.route} sub={`Leaves ${formatDateTime(b.departureAt)}`} /> },
    { head: "Passenger", cell: (b) => b.passenger.legalName },
    { head: "Driver", cell: (b) => b.driver.legalName },
    { head: "Seats", num: true, cell: (b) => b.seats },
    { head: "Total", num: true, cell: (b) => formatNaira(b.totalKobo) },
    { head: "Status", cell: (b) => <Status value={b.status} /> },
  ]} />
);

export const TripTable = ({ rows, empty = "No trips yet." }: { rows: AdminTrip[]; empty?: string }) => (
  <Table rows={rows} empty={empty} columns={[
    { head: "Trip", cell: (t) => <Two title={<Link href={`/trips/${t.id}`}>{t.origin.name} to {t.destination.name}</Link>} sub={formatDateTime(t.departureAt)} /> },
    { head: "Driver", cell: (t) => <Two title={t.driver.legalName} sub={`${t.vehicle.make} ${t.vehicle.model}, ${t.vehicle.plateNumber}`} /> },
    { head: "Seats taken", num: true, cell: (t) => `${t.seatsTotal - t.seatsAvailable} of ${t.seatsTotal}` },
    { head: "Listed fare", num: true, cell: (t) => formatNaira(t.farePerSeatKobo) },
    { head: "Status", cell: (t) => <Status value={t.status} /> },
  ]} />
);

export const NegotiationTable = ({ rows, empty = "No negotiations yet." }: { rows: AdminNegotiation[]; empty?: string }) => (
  <Table rows={rows} empty={empty} columns={[
    { head: "Trip", cell: (n) => <Two title={<Link href={`/negotiations/${n.id}`}>{n.route}</Link>} sub={`Started ${formatDateTime(n.createdAt)}`} /> },
    { head: "Passenger", cell: (n) => n.passenger.legalName },
    { head: "Driver", cell: (n) => n.driver.legalName },
    { head: "Listed", num: true, cell: (n) => formatNaira(n.listedFarePerSeatKobo) },
    { head: "Latest offer", num: true, cell: (n) => formatNaira(n.currentAmountPerSeatKobo) },
    { head: "Counters", num: true, cell: (n) => n.countersUsed },
    { head: "Status", cell: (n) => <Status value={n.status} /> },
  ]} />
);

export const TicketTable = ({ rows, empty = "No tickets." }: { rows: AdminTicket[]; empty?: string }) => (
  <Table rows={rows} empty={empty} columns={[
    { head: "Ticket", cell: (t) => <Two title={<Link href={`/support/${t.id}`}>{t.subject}</Link>} sub={`${t.reference}, ${formatDateTime(t.createdAt)}`} /> },
    { head: "Type", cell: (t) => (t.category === "sos" ? <Status value="sos" /> : label(t.category)) },
    { head: "Priority", cell: (t) => (t.priority === "normal" ? "Normal" : <Status value={t.priority} />) },
    { head: "Reported by", cell: (t) => t.user?.legalName ?? "–" },
    { head: "Assigned to", cell: (t) => t.assignedTo?.name ?? "Nobody" },
    { head: "Status", cell: (t) => <Status value={t.status} /> },
  ]} />
);
