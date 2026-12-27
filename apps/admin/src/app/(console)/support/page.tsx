import type { Metadata } from "next";
import { TicketTable } from "@/components/tables";
import { Filters, NoAccess, PageHead, Pager } from "@/components/ui";
import { label } from "@/lib/format";
import { readList, readParam, type SearchParams } from "@/lib/query";
import { requireSession } from "@/lib/session";
import { TICKET_CATEGORIES, TICKET_STATUSES } from "@/lib/statuses";

export const metadata: Metadata = { title: "Support" };

export default async function SupportPage({ searchParams }: { searchParams: SearchParams }) {
  const { api, can } = await requireSession();
  if (!can("tickets.read")) return <NoAccess title="Support" />;
  const query = await readList(searchParams, TICKET_STATUSES);
  const wanted = await readParam(searchParams, "category");
  const category = TICKET_CATEGORIES.find((c) => c === wanted);
  const tickets = await api.tickets({ ...query, category });
  return (
    <>
      <PageHead title="Support" intro="Complaints, incidents, disputes and SOS alerts, most urgent first." />
      <section className="card">
        <Filters path="/support" q={query.q} status={query.status} statuses={TICKET_STATUSES} placeholder="Reference, subject or name"
          extra={{ name: "category", all: "Any type", value: category, options: TICKET_CATEGORIES.map((c) => [c, label(c)]) }} />
        <TicketTable rows={tickets.items} empty="No tickets match these filters." />
        <Pager page={tickets} path="/support" noun="ticket" values={{ ...query, category }} />
      </section>
    </>
  );
}
