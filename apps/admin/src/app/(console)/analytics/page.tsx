import type { Metadata } from "next";
import Link from "next/link";
import { DailyColumns } from "@/components/chart";
import { Funnel, headlineRows, Heatmap, Retention } from "@/components/insight";
import { Figures, PageHead, PersonLink, Section, Table } from "@/components/ui";
import { formatDate, formatNaira, formatNumber, formatPercent, label, lastDays } from "@/lib/format";
import { readParam, readRange, type SearchParams } from "@/lib/query";
import { requireSession } from "@/lib/session";

export const metadata: Metadata = { title: "Analytics" };
const RANGES = [7, 30, 90];

export default async function AnalyticsPage({ searchParams }: { searchParams: SearchParams }) {
  const { api } = await requireSession();
  const wanted = Number(await readParam(searchParams, "days"));
  const custom = (await readParam(searchParams, "from")) !== undefined;
  const days = custom ? null : RANGES.includes(wanted) ? wanted : 30;
  const { from, to } = days ? lastDays(days) : await readRange(searchParams);
  const [{ kpis: k, byRoute, byDay }, more] = await Promise.all([api.analytics(from, to), api.advancedAnalytics(from, to)]);
  return (
    <>
      <PageHead title="Analytics" intro={`${formatDate(from)} to ${formatDate(to)}, compared with ${formatDate(more.previous.from)} to ${formatDate(more.previous.to)}.`} />
      <div className="tabs with-form">
        <nav aria-label="Period">{RANGES.map((d) => <Link key={d} href={`/analytics?days=${d}`} aria-current={d === days ? "page" : undefined}>Last {d} days</Link>)}</nav>
        <form className="filters" action="/analytics">
          <label>From <input type="date" name="from" defaultValue={from} required /></label><label>To <input type="date" name="to" defaultValue={to} required /></label><button className="button plain">Show</button>
        </form>
      </div>
      <div className="stack">
        <Section title="Compared with the period before"><Figures rows={headlineRows(more.headline)} /></Section>
        <section className="card"><DailyColumns title="Paid bookings a day" unit="count" data={byDay.map((d) => ({ date: d.date, value: d.paidBookings }))} /></section>
        <Section title="From offer to arrival">
          <Funnel steps={[{ name: "Negotiations opened", value: more.funnel.negotiations }, { name: "Fare agreed", value: more.funnel.accepted }, { name: "Paid", value: more.funnel.paid }, { name: "Journey completed", value: more.funnel.completed }]} />
        </Section>
        <Section title="Rates">
          <Figures rows={[
            ["Seats filled", formatPercent(more.seatFillPercent), "on trips that left"],
            ["Average discount", formatPercent(more.averageDiscountPercent), "below the listed fare, when negotiated"],
            ["Average seat fare", k.averageSeatFareKobo === null ? "–" : formatNaira(Math.round(k.averageSeatFareKobo / 100) * 100), "booking fee not included"],
            ["Journeys completed", formatPercent(k.tripCompletionPercent), "of confirmed bookings"],
            ["Cancelled", formatPercent(k.cancellationPercent), "of bookings"],
            ["Travelled again", formatPercent(k.repeatBookingPercent), "of passengers who completed a trip"],
          ]} />
        </Section>
        <section className="card"><Heatmap title="When people pay for bookings, by weekday and hour" data={more.heatmap} /></section>
        <section className="card"><DailyColumns title="Fee revenue a day" unit="naira" data={byDay.map((d) => ({ date: d.date, value: d.feeKobo }))} /></section>
        <Section title="Routes">
          <Table rows={byRoute.map((r) => ({ ...r, id: r.route }))} empty="No trips in this period." columns={[
            { head: "Route", cell: (r) => r.route },
            { head: "Trips", num: true, cell: (r) => formatNumber(r.trips) },
            { head: "Negotiations", num: true, cell: (r) => formatNumber(r.negotiations) },
            { head: "Paid bookings", num: true, cell: (r) => formatNumber(r.paidBookings) },
            { head: "Completed", num: true, cell: (r) => formatNumber(r.completedBookings) },
            { head: "Cancelled", num: true, cell: (r) => formatNumber(r.cancelledBookings) },
            { head: "Fee revenue", num: true, cell: (r) => formatNaira(r.revenueKobo) },
          ]} />
        </Section>
        <div className="halves">
          <Section title="Customers who spent most">
            <Table rows={more.topCustomers.map((c) => ({ ...c, id: c.customer.id }))} empty="Nobody paid in this period." columns={[
              { head: "Customer", cell: (c) => <PersonLink person={c.customer} /> }, { head: "Bookings", num: true, cell: (c) => formatNumber(c.bookings) }, { head: "Spent", num: true, cell: (c) => formatNaira(c.spentKobo) },
            ]} />
          </Section>
          <Section title="Drivers with the most fares">
            <Table rows={more.topDrivers.map((d) => ({ ...d, id: d.driver.id }))} empty="No trip was completed in this period." columns={[
              { head: "Driver", cell: (d) => <PersonLink person={d.driver} /> }, { head: "Trips", num: true, cell: (d) => formatNumber(d.completedTrips) }, { head: "Seats", num: true, cell: (d) => formatNumber(d.seatsSold) },
              { head: "Fares", num: true, cell: (d) => formatNaira(d.faresKobo) }, { head: "Rating", num: true, cell: (d) => d.rating?.toFixed(1) ?? "–" },
            ]} />
          </Section>
        </div>
        <div className="halves">
          <Section title="Who comes back"><Retention rows={more.retention} /></Section>
          <Section title="Who cancelled">
            <Table rows={more.cancellations.map((c) => ({ ...c, id: c.by }))} empty="Nobody cancelled in this period." columns={[{ head: "Cancelled by", cell: (c) => (c.by === "system" ? "Automatic" : label(c.by)) }, { head: "Bookings", num: true, cell: (c) => formatNumber(c.count) }]} />
          </Section>
        </div>
      </div>
    </>
  );
}
