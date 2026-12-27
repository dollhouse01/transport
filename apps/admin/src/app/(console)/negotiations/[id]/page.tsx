import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Facts, PageHead, Section, Status } from "@/components/ui";
import { formatDateTime, formatNaira } from "@/lib/format";
import { requireSession } from "@/lib/session";

export const metadata: Metadata = { title: "Negotiation" };

export default async function NegotiationPage({ params }: { params: Promise<{ id: string }> }) {
  const { api } = await requireSession();
  const n = await api.negotiation((await params).id);
  if (!n) notFound();
  const below = Math.round((1 - n.currentAmountPerSeatKobo / n.listedFarePerSeatKobo) * 100);
  return (
    <>
      <PageHead title={n.route} intro="Fare negotiation. Offers can't be changed after they are sent." back={{ href: "/negotiations", label: "Negotiations" }} />
      <div className="split">
        <Section title="Offers, per seat">
          <ol className="offers">
            {n.offers.map((o) => (
              <li key={o.id} className={o.by}>
                <Status value={o.status} />
                <small>{o.by === "passenger" ? n.passenger.legalName : n.driver.legalName}, {o.by}</small>
                <div><b>{formatNaira(o.amountPerSeatKobo)}</b></div>
                <small>{o.round === 0 ? "Opening offer" : `Counteroffer ${o.round}`}, {formatDateTime(o.createdAt)}</small>
              </li>
            ))}
          </ol>
        </Section>
        <Section title="Summary">
          <Facts rows={[
            ["Status", <Status key="s" value={n.status} />],
            ["Listed fare", formatNaira(n.listedFarePerSeatKobo)],
            ["Latest offer", `${formatNaira(n.currentAmountPerSeatKobo)}${below > 0 ? `, ${below}% below listed` : ""}`],
            ["Seats", n.seats], ["Counteroffers used", n.countersUsed],
            ["Answer due", n.expiresAt && formatDateTime(n.expiresAt)],
            ["Passenger", <Link key="p" href={`/users/${n.passenger.id}`}>{n.passenger.legalName}</Link>],
            ["Driver", <Link key="d" href={`/users/${n.driver.id}`}>{n.driver.legalName}</Link>],
            ["Trip", <Link key="t" href={`/trips/${n.tripId}`}>{formatDateTime(n.departureAt)}</Link>],
            ["Booking", n.bookingId ? <Link key="b" href={`/bookings/${n.bookingId}`}>Open booking</Link> : "None"],
          ]} />
        </Section>
      </div>
    </>
  );
}
