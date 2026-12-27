import type { Metadata } from "next";
import Link from "next/link";
import { Filters, PageHead, Pager, Status, Table, Two } from "@/components/ui";
import { formatAgo, formatDate } from "@/lib/format";
import { readList, type SearchParams } from "@/lib/query";
import { requireSession } from "@/lib/session";
import { ACCOUNT_STATUSES } from "@/lib/statuses";

export const metadata: Metadata = { title: "Passengers" };

export default async function PassengersPage({ searchParams }: { searchParams: SearchParams }) {
  const { api } = await requireSession();
  const query = await readList(searchParams, ACCOUNT_STATUSES);
  const users = await api.users(query);
  return (
    <>
      <PageHead title="Passengers" intro="Every InterRide account can travel as a passenger, so drivers appear here too." />
      <section className="card">
        <Filters path="/passengers" q={query.q} status={query.status} statuses={ACCOUNT_STATUSES} placeholder="Name, phone or email" />
        <Table rows={users.items} empty="No accounts match these filters." columns={[
          { head: "Name", cell: (u) => <Two title={<Link href={`/users/${u.id}`}>{u.legalName}</Link>} sub={u.phone} /> },
          { head: "Email", cell: (u) => u.email ?? "–" },
          { head: "Account", cell: (u) => <Status value={u.status} /> },
          { head: "Also drives", cell: (u) => (u.driverStatus === "not_submitted" ? "–" : <Status value={u.driverStatus} />) },
          { head: "Joined", cell: (u) => <Two title={formatDate(u.createdAt)} sub={formatAgo(u.createdAt)} /> },
        ]} />
        <Pager page={users} path="/passengers" noun="account" values={query} />
      </section>
    </>
  );
}
