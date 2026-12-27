import type { Metadata } from "next";
import Link from "next/link";
import { Alerts, LastSeen, Progress, TripsMap } from "@/components/journey";
import { AutoRefresh } from "@/components/refresh";
import { Figures, PageHead, PersonLink, Section, Status, Table, Two } from "@/components/ui";
import type { TripAlert } from "@/lib/api/interride-api";
import { formatDateTime, formatNumber } from "@/lib/format";
import { requireSession } from "@/lib/session";

export const metadata: Metadata = { title: "Live tracker" };
const URGENCY: TripAlert[] = ["sos", "signal_lost", "overdue", "late_start"];
const urgency = (alerts: TripAlert[]) => Math.min(...alerts.map((a) => URGENCY.indexOf(a)), URGENCY.length);

export default async function TrackerPage() {
  const { api } = await requireSession();
  const trips = (await api.tracker()).sort((a, b) => urgency(a.alerts) - urgency(b.alerts) || a.departureAt.localeCompare(b.departureAt));
  const moving = trips.filter((t) => t.status === "in_progress");
  const waiting = trips.filter((t) => t.status !== "in_progress");
  return (
    <>
      <PageHead title="Live tracker" intro={`Updated ${formatDateTime(new Date().toISOString())}. The page refreshes itself every 20 seconds.`} />
      <AutoRefresh seconds={20} />
      <div className="stack">
        <section className="card">
          <Figures rows={[
            ["On the road", formatNumber(moving.length)], ["Passengers aboard", formatNumber(moving.reduce((n, t) => n + t.passengersAboard, 0))],
            ["Leaving soon or late", formatNumber(waiting.length)], ["With a problem", formatNumber(trips.filter((t) => t.alerts.length).length)],
          ]} />
        </section>
        <section className="card">
          <TripsMap trips={moving} />
          <p className="legend"><Status value="live" text="Position under 5 minutes old" /><Status value="late" text="5 to 20 minutes old" /><Status value="hidden" text="Older" /><Status value="sos" text="SOS" /></p>
        </section>
        <Section title="On the road">
          <Table rows={moving.map((t) => ({ ...t, id: t.tripId }))} empty="Nobody is travelling right now." columns={[
            { head: "Trip", cell: (t) => <Two title={<Link href={`/trips/${t.tripId}`}>{t.route}</Link>} sub={`${t.vehicle}, ${t.plateNumber}`} /> },
            { head: "Driver", cell: (t) => <PersonLink person={t.driver} /> },
            { head: "Aboard", num: true, cell: (t) => `${t.passengersAboard} of ${t.passengersExpected}` },
            { head: "Progress", cell: (t) => <Progress trip={t} /> },
            { head: "Expected", cell: (t) => <span className="nowrap">{formatDateTime(t.estimatedArrivalAt)}</span> },
            { head: "Last position", cell: (t) => <LastSeen at={t.lastLocation} /> },
            { head: "Alerts", cell: (t) => <Alerts trip={t} /> },
          ]} />
        </Section>
        <Section title="Leaving soon or late">
          <Table rows={waiting.map((t) => ({ ...t, id: t.tripId }))} empty="No trip leaves in the next two hours." columns={[
            { head: "Trip", cell: (t) => <Two title={<Link href={`/trips/${t.tripId}`}>{t.route}</Link>} sub={`${t.vehicle}, ${t.plateNumber}`} /> },
            { head: "Driver", cell: (t) => <PersonLink person={t.driver} /> },
            { head: "Expected passengers", num: true, cell: (t) => t.passengersExpected },
            { head: "Leaves", cell: (t) => <span className="nowrap">{formatDateTime(t.departureAt)}</span> },
            { head: "Alerts", cell: (t) => <Alerts trip={t} /> },
          ]} />
        </Section>
      </div>
    </>
  );
}
