import type { Metadata } from "next";
import Link from "next/link";
import { Filters, NoAccess, PageHead, Pager, Status, Table, Two } from "@/components/ui";
import { formatDate } from "@/lib/format";
import { readList, type SearchParams } from "@/lib/query";
import { requireSession } from "@/lib/session";
import { VERIFICATION_STATUSES } from "@/lib/statuses";

export const metadata: Metadata = { title: "Vehicles" };

export default async function VehiclesPage({ searchParams }: { searchParams: SearchParams }) {
  const { api, can } = await requireSession();
  if (!can("verification.read")) return <NoAccess title="Vehicles" />;
  const query = await readList(searchParams, VERIFICATION_STATUSES);
  const vehicles = await api.vehicles(query);
  return (
    <>
      <PageHead title="Vehicles" intro="Open a vehicle to check its papers. The review is on its owner's page." />
      <section className="card">
        <Filters path="/vehicles" q={query.q} status={query.status} statuses={VERIFICATION_STATUSES} placeholder="Plate, make or owner" />
        <Table rows={vehicles.items} empty="No vehicles match these filters." columns={[
          { head: "Plate", cell: (v) => <Link className="nowrap" href={`/users/${v.owner.id}#${v.id}`}>{v.plateNumber}</Link> },
          { head: "Vehicle", cell: (v) => <Two title={`${v.make} ${v.model} ${v.year}`} sub={v.colour} /> },
          { head: "Seats", num: true, cell: (v) => v.capacity },
          { head: "Owner", cell: (v) => <Two title={v.owner.legalName} sub={v.owner.phone} /> },
          { head: "Status", cell: (v) => <Status value={v.status} /> },
          { head: "Added", cell: (v) => <span className="nowrap">{formatDate(v.createdAt)}</span> },
        ]} />
        <Pager page={vehicles} path="/vehicles" noun="vehicle" values={query} />
      </section>
    </>
  );
}
