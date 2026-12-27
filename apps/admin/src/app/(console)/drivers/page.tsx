import type { Metadata } from "next";
import Link from "next/link";
import { Filters, PageHead, Pager, Status, Table, Two } from "@/components/ui";
import { formatAgo, formatDate } from "@/lib/format";
import { readList, type SearchParams } from "@/lib/query";
import { requireSession } from "@/lib/session";
import { VERIFICATION_STATUSES } from "@/lib/statuses";

export const metadata: Metadata = { title: "Drivers" };
const STATUSES = VERIFICATION_STATUSES.filter((s) => s !== "not_submitted");

export default async function DriversPage({ searchParams }: { searchParams: SearchParams }) {
  const { api } = await requireSession();
  const { q, status, page } = await readList(searchParams, STATUSES);
  const drivers = await api.users({ q, page, driverStatus: status, drivers: true });
  return (
    <>
      <PageHead title="Drivers" intro="Everyone who has applied to drive. A driver can publish trips only while both the driver and the vehicle are approved." />
      <section className="card">
        <Filters path="/drivers" q={q} status={status} statuses={STATUSES} placeholder="Name, phone or email" />
        <Table rows={drivers.items} empty="No drivers match these filters." columns={[
          { head: "Driver", cell: (d) => <Two title={<Link href={`/users/${d.id}`}>{d.legalName}</Link>} sub={d.phone} /> },
          { head: "Verification", cell: (d) => <Status value={d.driverStatus} /> },
          { head: "Account", cell: (d) => <Status value={d.status} /> },
          { head: "Rating", num: true, cell: (d) => d.rating?.toFixed(1) ?? "–" },
          { head: "Joined", cell: (d) => <Two title={formatDate(d.createdAt)} sub={formatAgo(d.createdAt)} /> },
        ]} />
        <Pager page={drivers} path="/drivers" noun="driver" values={{ q, status }} />
      </section>
    </>
  );
}
