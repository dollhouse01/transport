import type { Metadata } from "next";
import { BookingTable } from "@/components/tables";
import { Filters, PageHead, Pager } from "@/components/ui";
import { readList, type SearchParams } from "@/lib/query";
import { requireSession } from "@/lib/session";
import { BOOKING_STATUSES } from "@/lib/statuses";

export const metadata: Metadata = { title: "Bookings" };

export default async function BookingsPage({ searchParams }: { searchParams: SearchParams }) {
  const { api } = await requireSession();
  const query = await readList(searchParams, BOOKING_STATUSES);
  const page = await api.bookings(query);
  return (
    <>
      <PageHead title="Bookings" intro="A booking is confirmed only after its payment is verified." />
      <section className="card">
        <Filters path="/bookings" q={query.q} status={query.status} statuses={BOOKING_STATUSES} placeholder="Reference, city or name" />
        <BookingTable rows={page.items} empty="No bookings match these filters." />
        <Pager page={page} path="/bookings" noun="booking" values={query} />
      </section>
    </>
  );
}
