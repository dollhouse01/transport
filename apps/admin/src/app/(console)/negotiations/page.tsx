import type { Metadata } from "next";
import { NegotiationTable } from "@/components/tables";
import { Filters, PageHead, Pager } from "@/components/ui";
import { readList, type SearchParams } from "@/lib/query";
import { requireSession } from "@/lib/session";
import { NEGOTIATION_STATUSES } from "@/lib/statuses";

export const metadata: Metadata = { title: "Negotiations" };

export default async function NegotiationsPage({ searchParams }: { searchParams: SearchParams }) {
  const { api } = await requireSession();
  const query = await readList(searchParams, NEGOTIATION_STATUSES);
  const page = await api.negotiations(query);
  return (
    <>
      <PageHead title="Negotiations" intro="Fares are per seat. Open one to see every offer in order." />
      <section className="card">
        <Filters path="/negotiations" q={query.q} status={query.status} statuses={NEGOTIATION_STATUSES} placeholder="City, passenger or driver" />
        <NegotiationTable rows={page.items} empty="No negotiations match these filters." />
        <Pager page={page} path="/negotiations" noun="negotiation" values={query} />
      </section>
    </>
  );
}
