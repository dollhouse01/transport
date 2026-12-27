import type { Metadata } from "next";
import Link from "next/link";
import { TripTable } from "@/components/tables";
import { ExportLink, Filters, PageHead, Pager } from "@/components/ui";
import { readList, type SearchParams } from "@/lib/query";
import { requireSession } from "@/lib/session";
import { TRIP_STATUSES } from "@/lib/statuses";

export const metadata: Metadata = { title: "Trips" };

export default async function TripsPage({ searchParams }: { searchParams: SearchParams }) {
  const { api } = await requireSession();
  const query = await readList(searchParams, TRIP_STATUSES);
  const page = await api.trips(query);
  return (
    <>
      <PageHead title="Trips" intro="Every journey drivers have listed, latest departure first." actions={<><Link className="button plain" href="/tracker">Live tracker</Link><ExportLink list="trips" values={query} /></>} />
      <section className="card">
        <Filters path="/trips" q={query.q} status={query.status} statuses={TRIP_STATUSES} placeholder="City, driver or plate" />
        <TripTable rows={page.items} empty="No trips match these filters." />
        <Pager page={page} path="/trips" noun="trip" values={query} />
      </section>
    </>
  );
}
