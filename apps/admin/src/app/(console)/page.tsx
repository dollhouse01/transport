import Link from "next/link";
import { DailyColumns } from "@/components/chart";
import { Figures, PageHead, Section } from "@/components/ui";
import { count, formatNaira, formatNumber, label, lastDays } from "@/lib/format";
import { requireSession } from "@/lib/session";
import { BOOKING_STATUSES } from "@/lib/statuses";

export default async function OverviewPage() {
  const { api, can } = await requireSession();
  const { from, to } = lastDays(30);
  const [overview, recent] = await Promise.all([api.overview(), api.analytics(from, to)]);
  const { alerts, trips, bookings } = overview;
  const attention = [
    { n: alerts.openSos, text: ["SOS alert open", "SOS alerts open"], href: "/support?category=sos", urgent: true, show: can("tickets.read") },
    { n: alerts.disputedBookings, text: ["booking in dispute", "bookings in dispute"], href: "/bookings?status=disputed", show: true },
    { n: alerts.refundsNeedingReview, text: ["refund to check with the gateway", "refunds to check with the gateway"], href: "/payments?tab=refunds&status=needs_review", show: can("payments.read") },
    { n: alerts.driversToReview, text: ["driver waiting for verification", "drivers waiting for verification"], href: "/drivers?status=pending", show: true },
    { n: alerts.vehiclesToReview, text: ["vehicle waiting for verification", "vehicles waiting for verification"], href: "/vehicles?status=pending", show: can("verification.read") },
    { n: alerts.settlementsReady, text: ["driver payout ready to release", "driver payouts ready to release"], href: "/payments?tab=settlements&status=ready", show: can("payments.read") },
    { n: alerts.openTickets, text: ["support ticket open", "support tickets open"], href: "/support", show: can("tickets.read") },
  ].filter((a) => a.show && a.n > 0);
  return (
    <>
      <PageHead title="Overview" />
      <div className="stack">
        <div className="split">
          <Section title="Needs attention">
            {attention.length ? (
              <ul className="attention">
                {attention.map((a) => (
                  <li key={a.href}><Link href={a.href} className={a.urgent ? "urgent" : undefined}><b>{formatNumber(a.n)}</b><span>{a.text[a.n === 1 ? 0 : 1]}</span><span>Review</span></Link></li>
                ))}
              </ul>
            ) : <p className="empty">Nothing is waiting for you.</p>}
          </Section>
          <Section title="Bookings by status" aside={<Link href="/bookings">All bookings</Link>}>
            <div className="table-wrap">
              <table>
                <tbody>
                  {BOOKING_STATUSES.filter((s) => bookings[s] > 0).map((s) => (
                    <tr key={s}><td><Link href={`/bookings?status=${s}`}>{label(s)}</Link></td><td className="num">{formatNumber(bookings[s])}</td></tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Section>
        </div>
        <Section title="Platform to date">
          <Figures rows={[
            ["Users", formatNumber(overview.users), `${count(overview.verifiedDrivers, "verified driver")}`],
            ["Trips on offer", formatNumber(trips.published + trips.full), `${formatNumber(trips.full)} full`],
            ["On the road now", formatNumber(trips.in_progress), `${formatNumber(trips.completed)} completed so far`],
            ["Collected", formatNaira(overview.collectedKobo), "Payments less refunds"],
            ["Fee revenue", formatNaira(overview.feeRevenueKobo), "Booking fees kept"],
          ]} />
        </Section>
        <section className="card">
          <DailyColumns title="Paid bookings a day, last 30 days" unit="count" data={recent.byDay.map((d) => ({ date: d.date, value: d.paidBookings }))} />
        </section>
      </div>
    </>
  );
}
