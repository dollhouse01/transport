import type { Metadata } from "next";
import Link from "next/link";
import { PageHead, Table, Two } from "@/components/ui";
import type { SearchHit } from "@/lib/api/interride-api";
import { label } from "@/lib/format";
import { readParam, type SearchParams } from "@/lib/query";
import { requireSession } from "@/lib/session";

export const metadata: Metadata = { title: "Search" };

const PATHS: Record<SearchHit["type"], string> = {
  user: "/users", booking: "/bookings", trip: "/trips", vehicle: "/vehicles", company: "/companies", bus: "/buses", terminal: "/terminals", ticket: "/support", payment: "/payments",
};

export default async function SearchPage({ searchParams }: { searchParams: SearchParams }) {
  const { api } = await requireSession();
  const q = (await readParam(searchParams, "q"))?.trim().slice(0, 100) ?? "";
  const hits = q.length < 2 ? [] : await api.search(q);
  return (
    <>
      <PageHead title={q ? `Results for “${q}”` : "Search"} intro="Finds people, booking and payment references, plates, companies, terminals and tickets. The first 20 are shown." />
      <section className="card">
        <Table rows={hits} empty={q.length < 2 ? "Type at least two characters in the search box." : "Nothing matches. Try a phone number, a plate or a reference."} columns={[
          { head: "Record", cell: (h) => <Two title={<Link href={`${PATHS[h.type]}/${h.id}`}>{h.title}</Link>} sub={h.detail} /> },
          { head: "Type", cell: (h) => label(h.type) },
        ]} />
      </section>
    </>
  );
}
