import type { Metadata } from "next";
import Link from "next/link";
import { DailyColumns } from "@/components/chart";
import { Figures, PageHead, Section, Table } from "@/components/ui";
import { formatNaira, formatNumber, formatPercent, lastDays } from "@/lib/format";
import { readParam, type SearchParams } from "@/lib/query";
import { requireSession } from "@/lib/session";

export const metadata: Metadata = { title: "Analytics" };
const RANGES = [7, 30, 90];

export default async function AnalyticsPage({ searchParams }: { searchParams: SearchParams }) {
  const { api } = await requireSession();
  const wanted = Number(await readParam(searchParams, "days"));
  const days = RANGES.includes(wanted) ? wanted : 30;
  const { from, to } = lastDays(days);
  const { kpis: k, byRoute, byDay } = await api.analytics(from, to);
  return (
    <>
      <PageHead title="Analytics" />
      <nav className="tabs" aria-label="Period">
        {RANGES.map((d) => <Link key={d} href={`/analytics?days=${d}`} aria-current={d === days ? "page" : undefined}>Last {d} days</Link>)}
      </nav>
      <div className="stack">
        <Section title="From offer to arrival">
          <Figures rows={[
            ["Negotiations agreed", formatPercent(k.negotiationSuccessPercent), "of all negotiations"],
            ["Agreed and paid", formatPercent(k.bookingConversionPercent), "of accepted negotiations"],
            ["Journeys completed", formatPercent(k.tripCompletionPercent), "of confirmed bookings"],
            ["Cancelled", formatPercent(k.cancellationPercent), "of bookings"],
            ["Travelled again", formatPercent(k.repeatBookingPercent), "of passengers who completed a trip"],
          ]} />
        </Section>
        <Section title="Volume and revenue">
          <Figures rows={[
            ["Published trips", formatNumber(k.publishedTrips)],
            ["Passenger offers", formatNumber(k.passengerOffers)],
            ["Average seat fare", k.averageSeatFareKobo === null ? "–" : formatNaira(Math.round(k.averageSeatFareKobo / 100) * 100), "Booking fee not included"],
            ["Fee revenue", formatNaira(k.platformRevenueKobo)],
            ["Drivers", formatNumber(k.registeredDrivers), `${formatNumber(k.verifiedDrivers)} verified`],
          ]} />
        </Section>
        <section className="card"><DailyColumns title="Paid bookings a day" unit="count" data={byDay.map((d) => ({ date: d.date, value: d.paidBookings }))} /></section>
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
      </div>
    </>
  );
}
