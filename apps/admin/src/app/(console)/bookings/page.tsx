import type { Metadata } from "next";
import { BookingTable } from "@/components/tables";
import { ExportLink, Filters, PageHead, Pager } from "@/components/ui";
import { readList, readParam, type SearchParams } from "@/lib/query";
import { requireSession } from "@/lib/session";
import { BOOKING_STATUSES } from "@/lib/statuses";

export const metadata: Metadata = { title: "Bookings" };

export default async function BookingsPage({ searchParams }: { searchParams: SearchParams }) {
  const { api } = await requireSession();
  const query = { ...(await readList(searchParams, BOOKING_STATUSES)), userId: await readParam(searchParams, "userId") };
  const person = query.userId ? await api.user(query.userId) : null;
  const page = await api.bookings(query);
  return (
    <>
      <PageHead title={person ? `Bookings of ${person.legalName}` : "Bookings"} intro="A booking is confirmed only after its payment is verified." back={person ? { href: `/users/${person.id}`, label: person.legalName } : undefined} actions={<ExportLink list="bookings" values={query} />} />
      <section className="card">
        <Filters path="/bookings" q={query.q} status={query.status} statuses={BOOKING_STATUSES} placeholder="Reference, city or name" keep={{ userId: query.userId }} />
        <BookingTable rows={page.items} empty="No bookings match these filters." />
        <Pager page={page} path="/bookings" noun="booking" values={query} />
      </section>
    </>
  );
}
